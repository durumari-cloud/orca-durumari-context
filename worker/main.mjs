// Durumari Context worker. Panels have no network (FINDINGS (a)); this trusted worker calls the
// Durumari API for them and answers `plugin.request`s declared in src/protocol.ts.
//
// Token: the signed-in Durumari account's access token, from the host method
// `durumari.account.accessToken`. The Durumari app answers it only for this plugin when it is the
// bundled, unmodified copy (src/main/durumari/durumari-trusted-host-call.ts); everywhere else the
// call fails with `unknown_method`. The account token is sent only to the account's own origin,
// never to the `apiBaseUrl` setting.
//
// Stock Orca (no host method): the person signs in through their browser with the desktop app's
// PKCE loopback flow (worker/browser-sign-in.mjs) against the `apiBaseUrl` setting; the refresh
// token stays in the plugin's encrypted secrets (worker/browser-session.mjs).
//
// Development only (setting `devTokenFallback`, off by default): a token pasted in the panel and
// kept in the plugin's encrypted secrets, sent to the `apiBaseUrl` setting.

import {
  DurumariApiError,
  DEFAULT_BASE_URL,
  cleanBaseUrl,
  createDurumariClient
} from './durumari-api.mjs'
import { createBrowserSession } from './browser-session.mjs'
import { SignInError, startBrowserSignIn } from './browser-sign-in.mjs'

export const HOST_TOKEN_METHOD = 'durumari.account.accessToken'
export const DEV_FLAG_SETTING = 'devTokenFallback'
const SECRET_KEY = 'apiToken'
/** Ask the host again this long before the token expires; the host refreshes it then. */
const EXPIRY_SKEW_MS = 60_000

/** @param {unknown} error */
function failure(error) {
  if (error instanceof DurumariApiError) {
    return { ok: false, error: error.code, message: error.serverMessage ?? null }
  }
  return { ok: false, error: 'unexpected', message: null }
}

/** Closes a waiting loopback listener when Orca stops the worker. */
let stopPending = () => undefined

export function deactivate() {
  stopPending()
}

/** @type {import('orca/worker').Activate} */
export default async function activate(orca) {
  /** null until the first call answers; false when this host has no account token method. */
  let accountMethod = null
  /** @type {{ value: string, origin: string, expiresAt: number } | null} */
  let cached = null
  const browser = createBrowserSession(orca)
  /** The browser sign-in waiting for its callback, if any. */
  let pending = null

  async function devFallbackOn() {
    return (await orca.settings.get(DEV_FLAG_SETTING).catch(() => false)) === true
  }

  async function settingBaseUrl() {
    const configured = await orca.settings.get('apiBaseUrl').catch(() => null)
    return cleanBaseUrl(configured ?? DEFAULT_BASE_URL)
  }

  async function accountToken() {
    if (cached && cached.expiresAt - EXPIRY_SKEW_MS > Date.now()) {
      return cached
    }
    cached = null
    if (accountMethod === false) {
      return null
    }
    try {
      const result = await orca.host.call(HOST_TOKEN_METHOD, {})
      accountMethod = true
      const origin = result?.signedIn === true ? cleanBaseUrl(result.origin) : null
      if (origin && typeof result.accessToken === 'string' && result.accessToken) {
        cached = {
          value: result.accessToken,
          origin,
          expiresAt: Number.isFinite(result.expiresAt) ? result.expiresAt : 0
        }
      }
    } catch (error) {
      if (error?.code === 'unknown_method') {
        accountMethod = false
      }
      // `unavailable` (store or network trouble) is not a sign-out: try again next time.
    }
    return cached
  }

  /** The token and where it may go, or null when signed out. */
  async function credentials() {
    const account = await accountToken()
    if (account) {
      return { token: account.value, origin: account.origin, source: 'account' }
    }
    if (accountMethod !== true) {
      const signedInBrowser = await browser.credentials()
      if (signedInBrowser) {
        return { ...signedInBrowser, source: 'browser' }
      }
    }
    if (!(await devFallbackOn())) {
      return null
    }
    const saved = await orca.secrets.get(SECRET_KEY).catch(() => null)
    const origin = await settingBaseUrl()
    return typeof saved === 'string' && saved && origin
      ? { token: saved, origin, source: 'secret' }
      : null
  }

  async function status() {
    const found = await credentials()
    const devTokenFallback = await devFallbackOn()
    const browserSignInAvailable = accountMethod !== true
    return {
      signedIn: Boolean(found),
      source: found?.source ?? null,
      baseUrl:
        found?.origin ??
        (devTokenFallback || browserSignInAvailable ? await settingBaseUrl() : null),
      accountSignInAvailable: accountMethod === true,
      browserSignInAvailable,
      signInUrl: pending?.url ?? null,
      account: found?.source === 'browser' ? ((await browser.info())?.email ?? null) : null,
      devTokenFallback
    }
  }

  /** Runs one API call with the current token; a 401 reports signed_out to the panel. */
  async function withClient(run) {
    if ((await devFallbackOn()) && !(await accountToken()) && !(await settingBaseUrl())) {
      return { ok: false, error: 'invalid_base_url', message: null }
    }
    const found = await credentials()
    if (!found) {
      return { ok: false, error: 'signed_out', message: null }
    }
    try {
      return {
        ok: true,
        ...(await run(createDurumariClient({ baseUrl: found.origin, token: found.token })))
      }
    } catch (error) {
      if (error instanceof DurumariApiError && error.code === 'signed_out') {
        // Ask again next time: the host (or the browser session) refreshes a refused token.
        cached = null
        browser.dropAccessToken()
      }
      orca.log(`durumari-context: ${error instanceof Error ? error.message : String(error)}`)
      return failure(error)
    }
  }

  const text = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '')

  orca.panels.handle('context.status', () => status())

  orca.panels.handle('context.setToken', async (input) => {
    if (!(await devFallbackOn())) {
      return { ok: false, error: 'dev_only', message: null }
    }
    const value = text(input?.token, 4096)
    if (!value) {
      return { ok: false, error: 'empty_token', message: null }
    }
    await orca.secrets.set(SECRET_KEY, value)
    return { ok: true, ...(await status()) }
  })

  orca.panels.handle('context.signIn', async () => {
    await accountToken()
    if (accountMethod === true) {
      return { ok: false, error: 'use_app_account', message: null }
    }
    if (pending) {
      return { ok: true, url: pending.url }
    }
    const origin = await settingBaseUrl()
    if (!origin) {
      return { ok: false, error: 'invalid_base_url', message: null }
    }
    let started
    try {
      started = await startBrowserSignIn({ origin })
    } catch {
      return { ok: false, error: 'sign_in_unavailable', message: null }
    }
    pending = started
    stopPending = () => started.cancel()
    started.result
      .then(async (session) => {
        try {
          await browser.save(origin, session)
        } catch {
          throw new SignInError('secrets_unavailable')
        }
        orca.panels.post('context.signInDone', { ok: true, error: null })
      })
      .catch((error) => {
        const code = error instanceof SignInError ? error.code : 'unexpected'
        orca.log(`durumari-context: browser sign-in ended: ${code}`)
        orca.panels.post('context.signInDone', { ok: false, error: code })
      })
      .finally(() => {
        if (pending === started) {
          pending = null
        }
      })
    return { ok: true, url: started.url }
  })

  orca.panels.handle('context.cancelSignIn', async () => {
    pending?.cancel()
    pending = null
    return { ok: true, ...(await status()) }
  })

  orca.panels.handle('context.signOut', async () => {
    await orca.secrets.delete(SECRET_KEY)
    await browser.signOut()
    return { ok: true, ...(await status()) }
  })

  orca.panels.handle('context.clouds', () =>
    withClient(async (client) => ({ clouds: await client.clouds() }))
  )

  orca.panels.handle('context.spaces', (input) =>
    withClient(async (client) => ({ spaces: await client.spaces(text(input?.cloudId, 64)) }))
  )

  orca.panels.handle('context.list', (input) =>
    withClient((client) => client.contexts(text(input?.spaceId, 64), text(input?.after, 64)))
  )

  orca.panels.handle('context.read', (input) =>
    withClient(async (client) => ({
      document: await client.read(text(input?.spaceId, 64), text(input?.contextId, 64))
    }))
  )

  orca.panels.handle('context.search', async (input) => {
    const query = text(input?.query, 100)
    if (query.length < 2) {
      return { ok: false, error: 'query_too_short', message: null }
    }
    return withClient(async (client) => ({
      hits: await client.search(query, text(input?.cloudId, 36) || undefined)
    }))
  })
}
