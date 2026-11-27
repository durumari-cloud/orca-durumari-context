// Durumari read API client used by the worker. Plain fetch, no dependencies, so it also runs in
// tests against durumari/dev/mock-auth-server.mjs.
//
// Endpoints (shapes from the server's openapi.json and cloud_context/service.py):
//   GET /api/v1/clouds                         -> { items: WorkspaceView[] }
//   GET /api/v1/clouds/{id}/projects           -> { items: ProjectView[] }      (spaces)
//   GET /api/v2/projects/{p}/contexts          -> { items, next_after, truncated }
//   GET /api/v2/projects/{p}/contexts/{c}      -> { id, title, revision, sections, next_after }
//   GET /api/v2/search?q&cloud&types=context   -> { groups: [{ type, items, has_more }] }

export const DEFAULT_BASE_URL = 'https://app.durumari.cloud'
/** The panel's Markdown component draws at most 64 KiB. */
export const MARKDOWN_LIMIT = 60 * 1024
const READ_PAGE_LIMIT = 8
const REQUEST_TIMEOUT_MS = 20_000

export class DurumariApiError extends Error {
  /** @param {string} code @param {number} status @param {string} [serverMessage] */
  constructor(code, status, serverMessage) {
    super(code)
    this.code = code
    this.status = status
    this.serverMessage = serverMessage
  }
}

/** https origins only; plain http only on loopback (development against the mock server). */
export function cleanBaseUrl(value) {
  if (typeof value !== 'string' || !value.trim()) {
    return DEFAULT_BASE_URL
  }
  try {
    const url = new URL(value.trim())
    const loopback = url.hostname === '127.0.0.1' || url.hostname === 'localhost'
    if (url.protocol === 'https:' || (url.protocol === 'http:' && loopback)) {
      return url.origin
    }
  } catch {
    // fall through
  }
  return null
}

const str = (value) => (typeof value === 'string' ? value : '')

/** One document's sections as Markdown, capped to what the panel can draw. */
export function sectionsToMarkdown(sections) {
  const parts = []
  for (const section of Array.isArray(sections) ? sections : []) {
    const title = str(section?.title).trim()
    const text = str(section?.text)
    parts.push(title ? `## ${title}\n\n${text}` : text)
  }
  const markdown = parts.join('\n\n').trim()
  if (Buffer.byteLength(markdown, 'utf8') <= MARKDOWN_LIMIT) {
    return { markdown, cut: false }
  }
  let cut = markdown.slice(0, MARKDOWN_LIMIT)
  while (Buffer.byteLength(cut, 'utf8') > MARKDOWN_LIMIT) {
    cut = cut.slice(0, -1024)
  }
  return { markdown: cut, cut: true }
}

/**
 * @param {{ baseUrl: string, token: string, fetch?: typeof globalThis.fetch }} options
 */
export function createDurumariClient({ baseUrl, token, fetch = globalThis.fetch }) {
  async function get(path, query = {}) {
    const url = new URL(path, `${baseUrl}/`)
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== null && value !== '') {
        url.searchParams.set(key, String(value))
      }
    }
    let response
    try {
      response = await fetch(url, {
        headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
      })
    } catch {
      throw new DurumariApiError('network', 0)
    }
    let body = null
    try {
      body = await response.json()
    } catch {
      body = null
    }
    if (!response.ok) {
      const error = body && typeof body === 'object' ? body.error : undefined
      const code =
        response.status === 401
          ? 'signed_out'
          : typeof error === 'string'
            ? error
            : typeof error?.code === 'string'
              ? error.code
              : `http_${response.status}`
      throw new DurumariApiError(code, response.status, str(error?.message) || undefined)
    }
    if (!body || typeof body !== 'object') {
      throw new DurumariApiError('invalid_response', response.status)
    }
    return body
  }

  const items = (body) => (Array.isArray(body.items) ? body.items : [])

  return {
    async clouds() {
      return items(await get('/api/v1/clouds')).map((c) => ({
        id: str(c.id),
        name: str(c.name),
        personal: c.is_personal === true,
        defaultSpaceId: str(c.default_project_id) || null
      }))
    },
    async spaces(cloudId) {
      const body = await get(`/api/v1/clouds/${encodeURIComponent(cloudId)}/projects`)
      return items(body).map((p) => ({
        id: str(p.id),
        name: str(p.name),
        isDefault: p.is_default === true
      }))
    },
    async contexts(spaceId, after = '') {
      const body = await get(`/api/v2/projects/${encodeURIComponent(spaceId)}/contexts`, {
        after,
        limit: 50,
        order: 'updated_desc',
        budget_tokens: 8000
      })
      return {
        items: items(body).map((c) => ({
          id: str(c.id),
          title: str(c.title),
          summary: str(c.summary),
          kind: str(c.kind),
          updatedAt: str(c.updated_at)
        })),
        nextAfter: typeof body.next_after === 'string' && body.next_after ? body.next_after : null
      }
    },
    async read(spaceId, contextId) {
      const path = `/api/v2/projects/${encodeURIComponent(spaceId)}/contexts/${encodeURIComponent(contextId)}`
      const first = await get(path, { budget_tokens: 16000 })
      const sections = [...(Array.isArray(first.sections) ? first.sections : [])]
      let after = first.next_after
      let pages = 1
      while (typeof after === 'string' && after && pages < READ_PAGE_LIMIT) {
        const page = await get(path, { budget_tokens: 16000, after })
        for (const section of Array.isArray(page.sections) ? page.sections : []) {
          const last = sections.at(-1)
          // A long section continues on the next page under the same id.
          if (last && last.id === section.id) {
            sections[sections.length - 1] = { ...last, text: str(last.text) + str(section.text) }
          } else {
            sections.push(section)
          }
        }
        after = page.next_after
        pages += 1
      }
      const { markdown, cut } = sectionsToMarkdown(sections)
      return {
        id: str(first.id),
        title: str(first.title),
        revision: typeof first.revision === 'number' ? first.revision : null,
        markdown,
        complete: !cut && !(typeof after === 'string' && after)
      }
    },
    async search(query, cloudId) {
      const body = await get('/api/v2/search', {
        q: query,
        cloud: cloudId || undefined,
        types: 'context',
        limit: 20
      })
      const groups = Array.isArray(body.groups) ? body.groups : []
      return groups
        .filter((g) => g?.type === 'context')
        .flatMap((g) => (Array.isArray(g.items) ? g.items : []))
        .map((hit) => ({
          id: str(hit.id),
          title: str(hit.title),
          excerpt: str(hit.excerpt),
          spaceId: str(hit.project_id),
          spaceName: str(hit.project_name),
          cloudId: str(hit.cloud_id),
          cloudName: str(hit.cloud_name)
        }))
    }
  }
}
