// Durumari Context panel: clouds -> spaces -> documents, search, and one document as Markdown.
// The panel has no network of its own; every read goes through the worker (worker/main.mjs).
import {
  atom,
  Button,
  Callout,
  EmptyState,
  env,
  Heading,
  IconButton,
  Input,
  Link,
  List,
  ListItem,
  Markdown,
  plugin,
  read,
  Row,
  Select,
  set,
  shell,
  Spinner,
  Stack,
  Text,
  type PanelContext
} from 'orca'
import { errorText, stringsFor } from './i18n'
import type {
  CloudRow,
  ContextDocument,
  ContextRow,
  Failure,
  SearchHit,
  SpaceRow,
  Status
} from './protocol'

const status = atom<Status | null>(null)
const problem = atom<Failure | null>(null)
const busy = atom(false)
/** True once the cloud list has been read for this sign-in, so an empty list means "no clouds", not "not loaded yet". */
const cloudsLoaded = atom(false)
const clouds = atom<CloudRow[]>([])
const spaces = atom<SpaceRow[]>([])
const documents = atom<ContextRow[]>([])
const nextAfter = atom<string | null>(null)
/** Remembered across runs so the panel reopens where the person left it. */
const cloudId = atom('cloudId', '', { persist: 'plugin' })
const spaceId = atom('spaceId', '', { persist: 'plugin' })
const query = atom('')
const hits = atom<SearchHit[] | null>(null)
const openDocument = atom<ContextDocument | null>(null)
const tokenDraft = atom('')

function failed<T extends { ok: boolean }>(result: T | Failure): result is Failure {
  if (!result.ok) {
    set(problem, result as Failure)
    if ((result as Failure).error === 'signed_out') {
      void refreshStatus()
    }
    return true
  }
  set(problem, null)
  return false
}

async function busyWhile<T>(work: () => Promise<T>): Promise<T> {
  set(busy, true)
  try {
    return await work()
  } finally {
    set(busy, false)
  }
}

async function refreshStatus(): Promise<Status> {
  const next = await plugin.request('context.status', {})
  set(status, next)
  return next
}

async function loadDocuments(space: string): Promise<void> {
  set(documents, [])
  set(nextAfter, null)
  if (!space) {
    return
  }
  const result = await plugin.request('context.list', { spaceId: space })
  if (!failed(result)) {
    set(documents, result.items)
    set(nextAfter, result.nextAfter)
  }
}

async function loadMore(): Promise<void> {
  const after = read(nextAfter)
  if (!after) {
    return
  }
  const result = await plugin.request('context.list', { spaceId: read(spaceId), after })
  if (!failed(result)) {
    set(documents, [...read(documents), ...result.items])
    set(nextAfter, result.nextAfter)
  }
}

async function chooseSpace(space: string): Promise<void> {
  set(spaceId, space)
  set(openDocument, null)
  await busyWhile(() => loadDocuments(space))
}

async function chooseCloud(cloud: string): Promise<void> {
  set(problem, null)
  set(cloudId, cloud)
  set(spaces, [])
  set(hits, null)
  if (!cloud) {
    return chooseSpace('')
  }
  const result = await busyWhile(() => plugin.request('context.spaces', { cloudId: cloud }))
  if (failed(result)) {
    return
  }
  set(spaces, result.spaces)
  const kept = result.spaces.find((s) => s.id === read(spaceId))
  const preferred =
    kept ??
    result.spaces.find((s) => s.isDefault) ??
    (result.spaces.length === 1 ? result.spaces[0] : undefined)
  await chooseSpace(preferred?.id ?? '')
}

async function reload(): Promise<void> {
  const current = await busyWhile(refreshStatus)
  if (!current.signedIn) {
    return
  }
  const result = await busyWhile(() => plugin.request('context.clouds', {}))
  if (failed(result)) {
    return
  }
  set(clouds, result.clouds)
  set(cloudsLoaded, true)
  const kept = result.clouds.find((c) => c.id === read(cloudId)) ?? result.clouds[0]
  await chooseCloud(kept?.id ?? '')
}

async function open(space: string, contextId: string): Promise<void> {
  const result = await busyWhile(() =>
    plugin.request('context.read', { spaceId: space, contextId })
  )
  if (!failed(result)) {
    set(openDocument, result.document)
  }
}

async function search(value: string): Promise<void> {
  const text = value.trim()
  if (!text) {
    set(hits, null)
    return
  }
  const result = await busyWhile(() =>
    plugin.request('context.search', { query: text, cloudId: read(cloudId) || undefined })
  )
  if (!failed(result)) {
    set(hits, result.hits)
  }
}

/** While a browser sign-in waits, ask for status now and then: it keeps the worker running
 *  (Orca may stop an idle worker, which would close the loopback listener) and catches a
 *  finished sign-in even if its post was missed. */
const SIGN_IN_POLL_MS = 3000

async function startSignIn(): Promise<void> {
  const result = await plugin.request('context.signIn', {})
  if (failed(result)) {
    return
  }
  const current = read(status)
  if (current) {
    set(status, { ...current, signInUrl: result.url })
  }
  // The press on "Sign in with browser" grants one gesture; if the worker took too long for it,
  // the "Open the sign-in page" link below still works.
  await shell.openExternal(result.url).catch(() => undefined)
}

async function cancelSignIn(): Promise<void> {
  set(status, await plugin.request('context.cancelSignIn', {}).then(({ ok: _ok, ...next }) => next))
}

async function signInFinished(ok: boolean, error: string | null): Promise<void> {
  if (ok) {
    set(problem, null)
    await reload()
    return
  }
  set(problem, { ok: false, error: error ?? 'unexpected', message: null })
  await refreshStatus()
}

async function saveToken(): Promise<void> {
  const result = await plugin.request('context.setToken', { token: read(tokenDraft) })
  if (failed(result)) {
    return
  }
  set(tokenDraft, '')
  await reload()
}

async function signOut(): Promise<void> {
  await plugin.request('context.signOut', {})
  set(clouds, [])
  set(cloudsLoaded, false)
  set(spaces, [])
  set(documents, [])
  set(hits, null)
  set(openDocument, null)
  await refreshStatus()
}

export function setup(ctx: PanelContext): () => void {
  ctx.subscriptions.push(
    plugin.on('context.signInDone', ({ ok, error }) => void signInFinished(ok, error))
  )
  const poll = setInterval(() => {
    const current = read(status)
    if (current?.signInUrl && !current.signedIn) {
      void refreshStatus()
        .then((next) => (next.signedIn ? reload() : undefined))
        .catch(() => undefined)
    }
  }, SIGN_IN_POLL_MS)
  void reload().catch(() => undefined)
  return () => clearInterval(poll)
}

function SignedOut({ current }: { current: Status }) {
  const t = stringsFor(env.locale)
  return (
    <Stack gap="sm">
      <Callout tone="accent" title={t.signedOutTitle}>
        <Text>
          {current.devTokenFallback
            ? t.signedOutToken
            : current.browserSignInAvailable
              ? current.signInUrl
                ? t.signInWaiting
                : t.signedOutBrowser
              : t.signedOutAccount}
        </Text>
      </Callout>
      {!current.browserSignInAvailable || current.devTokenFallback ? null : current.signInUrl ? (
        <Row gap="sm">
          <Link href={current.signInUrl}>{t.signInOpenAgain}</Link>
          <Button variant="ghost" size="sm" onPress={() => void cancelSignIn()}>
            {t.signInCancel}
          </Button>
        </Row>
      ) : (
        <Button icon="open-external" onPress={() => void startSignIn()}>
          {t.signInBrowser}
        </Button>
      )}
      {!current.devTokenFallback ? null : (
        <Row gap="xs">
          <Input
            label={t.tokenLabel}
            type="password"
            value={read(tokenDraft)}
            onChange={(value) => set(tokenDraft, value)}
            onSubmit={() => void saveToken()}
          />
          <Button onPress={() => void saveToken()} disabled={!read(tokenDraft).trim()}>
            {t.tokenSave}
          </Button>
        </Row>
      )}
    </Stack>
  )
}

function DocumentView({ doc }: { doc: ContextDocument }) {
  const t = stringsFor(env.locale)
  return (
    <Stack gap="sm">
      <Row justify="between">
        <Button variant="ghost" icon="collapse" onPress={() => set(openDocument, null)}>
          {t.back}
        </Button>
        {doc.revision === null ? null : (
          <Text muted size="xs">
            {t.revision} {doc.revision}
          </Text>
        )}
      </Row>
      <Heading>{doc.title}</Heading>
      {doc.complete ? null : (
        <Text muted size="xs">
          {t.partial}
        </Text>
      )}
      <Markdown content={doc.markdown} />
    </Stack>
  )
}

function Browser() {
  const t = stringsFor(env.locale)
  const found = read(hits)
  const docs = read(documents)
  return (
    <Stack gap="sm">
      <Input
        label={t.searchLabel}
        labelHidden
        type="search"
        placeholder={t.searchPlaceholder}
        value={read(query)}
        onChange={(value) => {
          set(query, value)
          if (!value.trim()) {
            set(hits, null)
          }
        }}
        onSubmit={(value) => void search(value)}
      />
      {found === null ? null : found.length === 0 ? (
        <Text muted>{t.noResults}</Text>
      ) : (
        <List label={t.results}>
          {found.map((hit) => (
            <ListItem
              key={`hit-${hit.spaceId}-${hit.id}`}
              title={hit.title}
              description={`${hit.cloudName} / ${hit.spaceName}${hit.excerpt ? ` · ${hit.excerpt}` : ''}`}
              icon="file"
              onPress={() => void open(hit.spaceId, hit.id)}
            />
          ))}
        </List>
      )}
      {read(cloudsLoaded) && read(clouds).length === 0 && !read(busy) && !read(problem) ? (
        <EmptyState title={t.noClouds} icon="file" />
      ) : null}
      <Select
        label={t.cloud}
        placeholder={t.choose}
        value={read(cloudId)}
        options={read(clouds).map((c) => ({ value: c.id, label: c.name }))}
        onChange={(value) => void chooseCloud(value)}
      />
      <Select
        label={t.space}
        placeholder={t.choose}
        value={read(spaceId)}
        options={read(spaces).map((s) => ({ value: s.id, label: s.name }))}
        disabled={read(spaces).length === 0}
        onChange={(value) => void chooseSpace(value)}
      />
      {read(spaceId) && docs.length === 0 && !read(busy) ? (
        <EmptyState title={t.noDocuments} icon="file" />
      ) : docs.length > 0 ? (
        <List label={t.documents}>
          {docs.map((doc) => (
            <ListItem
              key={`doc-${doc.id}`}
              title={doc.title}
              description={doc.summary}
              icon="file"
              onPress={() => void open(read(spaceId), doc.id)}
            />
          ))}
        </List>
      ) : null}
      {read(nextAfter) ? (
        <Button variant="ghost" onPress={() => void loadMore()}>
          {t.loadMore}
        </Button>
      ) : null}
    </Stack>
  )
}

export default function Panel() {
  const t = stringsFor(env.locale)
  const current = read(status)
  const issue = read(problem)
  const doc = read(openDocument)
  return (
    <Stack gap="md">
      <Row justify="between">
        <Heading>{t.title}</Heading>
        <Row gap="xs">
          {read(busy) ? <Spinner label={t.loading} labelHidden /> : null}
          <IconButton icon="refresh" label={t.refresh} onPress={() => void reload()} />
        </Row>
      </Row>
      {issue && issue.error !== 'signed_out' ? (
        <Callout tone="danger" title={issue.error === 'network' ? t.errorTitle : t.errorTitleGeneric}>
          <Text>{errorText(t, issue.error, issue.message)}</Text>
        </Callout>
      ) : null}
      {current === null ? null : !current.signedIn ? (
        <SignedOut current={current} />
      ) : doc ? (
        <DocumentView doc={doc} />
      ) : (
        <Browser />
      )}
      {current?.source === 'secret' ? (
        <Button variant="ghost" size="sm" onPress={() => void signOut()}>
          {t.signOut}
        </Button>
      ) : null}
      {current?.source === 'browser' ? (
        <Row justify="between">
          <Text muted size="xs">
            {current.account ? t.signedInAs.replace('{account}', current.account) : ''}
          </Text>
          <Button variant="ghost" size="sm" onPress={() => void signOut()}>
            {t.signOutBrowser}
          </Button>
        </Row>
      ) : null}
    </Stack>
  )
}
