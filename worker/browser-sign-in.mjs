// Browser sign-in for Orca builds without the Durumari app's account (stock Orca from the
// community catalog). It is the desktop app's own PKCE loopback flow (server:
// backend/src/durumari/identity/desktop-auth-api.md in the platform repository):
//
//   1. listen on http://127.0.0.1:<free port>/auth/callback (this machine only);
//   2. the person opens <origin>/v1/desktop/auth/authorize?... in their browser, signs in to
//      Durumari there and approves;
//   3. the browser comes back to the loopback address with a one-time code, which is exchanged
//      at POST <origin>/v1/desktop/auth/session with the PKCE verifier, nonce and state.
//
// No client secret exists or ships: `durumari-desktop` is a public PKCE client. The plugin never
// sees the person's password; it gets a desktop session (15-minute access token, rotating refresh
// token) that shows in their Durumari session list and can be revoked there.

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:http'

export const CLIENT_ID = 'durumari-desktop'
/** The server keeps a sign-in request for 10 minutes; stop listening then too. */
export const SIGN_IN_TTL_MS = 10 * 60_000
const REQUEST_TIMEOUT_MS = 20_000
const CALLBACK_PATH = '/auth/callback'

const base64Url = (bytes) => Buffer.from(bytes).toString('base64url')

/** A fresh PKCE verifier (43 base64url characters), its S256 challenge, a nonce and a state. */
export function newProof() {
  const verifier = base64Url(randomBytes(32))
  return {
    verifier,
    challenge: base64Url(createHash('sha256').update(verifier).digest()),
    nonce: base64Url(randomBytes(24)),
    state: base64Url(randomBytes(24))
  }
}

function sameText(a, b) {
  const x = Buffer.from(String(a))
  const y = Buffer.from(String(b))
  return x.length === y.length && timingSafeEqual(x, y)
}

export class SignInError extends Error {
  /** @param {string} code */
  constructor(code) {
    super(code)
    this.code = code
  }
}

/** The answer the browser sees on the loopback page. Plain text, nothing from the query echoed. */
function answerPage(res, status, title) {
  const body = `<!doctype html><meta charset="utf-8"><title>Durumari</title><body style="font:16px system-ui;margin:3em">${title}</body>`
  res.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'",
    'referrer-policy': 'no-referrer'
  })
  res.end(body)
}

/** POST JSON to the server's desktop auth API; answers the parsed body or throws SignInError. */
export async function postAuth(fetch, origin, path, body, bearer) {
  let response
  try {
    response = await fetch(new URL(path, `${origin}/`), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        ...(bearer ? { authorization: `Bearer ${bearer}` } : {})
      },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    })
  } catch {
    throw new SignInError('network')
  }
  let parsed = null
  try {
    parsed = await response.json()
  } catch {
    parsed = null
  }
  if (!response.ok) {
    const code =
      parsed && typeof parsed.error === 'string' ? parsed.error : `http_${response.status}`
    throw new SignInError(code)
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new SignInError('invalid_response')
  }
  return parsed
}

/** The session fields the plugin keeps from a session/refresh answer. */
export function sessionFrom(body) {
  const ok =
    typeof body?.accessToken === 'string' &&
    body.accessToken &&
    typeof body.refreshToken === 'string' &&
    body.refreshToken
  if (!ok) {
    throw new SignInError('invalid_response')
  }
  return {
    accessToken: body.accessToken,
    refreshToken: body.refreshToken,
    expiresAt: Number.isFinite(body.expiresAt) ? body.expiresAt : 0,
    email: typeof body.cloud?.email === 'string' ? body.cloud.email : null
  }
}

/**
 * Starts one browser sign-in against `origin`. Resolves once the loopback server listens with
 * `{ url, result, cancel }`: `url` is the page to open in the browser, `result` settles with the
 * session (or rejects with a SignInError: access_denied, expired, cancelled, invalid_grant...).
 *
 * @param {{ origin: string, fetch?: typeof globalThis.fetch, ttlMs?: number }} options
 */
export async function startBrowserSignIn({
  origin,
  fetch = globalThis.fetch,
  ttlMs = SIGN_IN_TTL_MS
}) {
  const proof = newProof()
  let settle
  const result = new Promise((resolve, reject) => {
    settle = { resolve, reject }
  })
  // Callers may never await `result` (cancelled before anyone looked): keep that quiet.
  result.catch(() => undefined)
  let finished = false
  let redirectUri = ''

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    if (req.method !== 'GET' || url.pathname !== CALLBACK_PATH || finished) {
      answerPage(res, 404, 'Not found.')
      return
    }
    const q = url.searchParams
    // Only the browser we sent carries our state; anything else is ignored and we keep waiting.
    if (!sameText(q.get('state') ?? '', proof.state)) {
      answerPage(
        res,
        400,
        'This sign-in link is not the one Orca opened. Start again from the panel.'
      )
      return
    }
    const error = q.get('error')
    const code = q.get('code')
    if (error || !code) {
      answerPage(res, 200, 'Sign-in was cancelled. You can close this tab.')
      finish(
        new SignInError(error === 'access_denied' ? 'access_denied' : error || 'invalid_request')
      )
      return
    }
    finished = true
    postAuth(fetch, origin, '/v1/desktop/auth/session', {
      code,
      codeVerifier: proof.verifier,
      nonce: proof.nonce,
      redirectUri,
      state: proof.state
    })
      .then((body) => {
        const session = sessionFrom(body)
        answerPage(res, 200, 'Signed in to Durumari. You can close this tab and go back to Orca.')
        finish(null, session)
      })
      .catch((failure) => {
        answerPage(res, 200, 'Sign-in did not finish. Go back to Orca and try again.')
        finish(failure instanceof SignInError ? failure : new SignInError('unexpected'))
      })
  })

  const timer = setTimeout(() => finish(new SignInError('expired')), ttlMs)
  timer.unref?.()

  function finish(error, session) {
    finished = true
    clearTimeout(timer)
    server.closeAllConnections?.()
    server.close()
    if (error) {
      settle.reject(error)
    } else {
      settle.resolve(session)
    }
  }

  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  redirectUri = `http://127.0.0.1:${server.address().port}${CALLBACK_PATH}`

  const authorize = new URL('/v1/desktop/auth/authorize', `${origin}/`)
  authorize.search = new URLSearchParams({
    client_id: CLIENT_ID,
    response_type: 'code',
    redirect_uri: redirectUri,
    code_challenge: proof.challenge,
    code_challenge_method: 'S256',
    state: proof.state,
    nonce: proof.nonce
  }).toString()

  return {
    url: authorize.toString(),
    result,
    cancel: () => {
      if (!finished) {
        finish(new SignInError('cancelled'))
      }
    }
  }
}
