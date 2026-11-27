// The browser sign-in's session: the refresh token lives in the plugin's encrypted secrets
// (`secrets:own`, Orca keeps them with the OS keychain), the 15-minute access token only in
// memory. Refresh tokens rotate on every refresh, so one refresh runs at a time and the new token
// is saved before it is used.

import { postAuth, SignInError, sessionFrom } from './browser-sign-in.mjs'

export const SESSION_SECRET = 'browserSession'
/** Refresh this long before the access token expires. */
const EXPIRY_SKEW_MS = 60_000

/**
 * @param {{ secrets: { get(k: string): Promise<unknown>, set(k: string, v: string): Promise<unknown>, delete(k: string): Promise<unknown> } }} orca
 * @param {{ fetch?: typeof globalThis.fetch, now?: () => number }} [options]
 */
export function createBrowserSession(orca, { fetch = globalThis.fetch, now = Date.now } = {}) {
  /** @type {{ origin: string, accessToken: string, expiresAt: number } | null} */
  let access = null
  /** @type {Promise<{ token: string, origin: string } | null> | null} */
  let refreshing = null

  async function saved() {
    const raw = await orca.secrets.get(SESSION_SECRET).catch(() => null)
    if (typeof raw !== 'string' || !raw) {
      return null
    }
    try {
      const value = JSON.parse(raw)
      return typeof value?.origin === 'string' && typeof value?.refreshToken === 'string'
        ? { origin: value.origin, refreshToken: value.refreshToken, email: value.email ?? null }
        : null
    } catch {
      return null
    }
  }

  async function store(origin, session) {
    await orca.secrets.set(
      SESSION_SECRET,
      JSON.stringify({ origin, refreshToken: session.refreshToken, email: session.email })
    )
    access = { origin, accessToken: session.accessToken, expiresAt: session.expiresAt }
  }

  async function forget() {
    access = null
    await orca.secrets.delete(SESSION_SECRET).catch(() => undefined)
  }

  async function refresh() {
    const current = await saved()
    if (!current) {
      return null
    }
    try {
      const body = await postAuth(fetch, current.origin, '/v1/desktop/auth/refresh', {
        refreshToken: current.refreshToken
      })
      const session = sessionFrom(body)
      await store(current.origin, { ...session, email: session.email ?? current.email })
      return { token: session.accessToken, origin: current.origin }
    } catch (error) {
      // Only this answer means the session is over (signed out elsewhere, revoked, expired).
      if (error instanceof SignInError && error.code === 'invalid_refresh_token') {
        await forget()
      }
      // Network trouble or a busy server is not a sign-out: try again on the next call.
      return null
    }
  }

  return {
    /** Saves a session that a browser sign-in just opened for `origin`. */
    save: store,

    /** `{ token, origin }` for an API call, refreshing when needed; null when signed out. */
    async credentials() {
      if (access && access.expiresAt - EXPIRY_SKEW_MS > now()) {
        return { token: access.accessToken, origin: access.origin }
      }
      refreshing ??= refresh().finally(() => {
        refreshing = null
      })
      return refreshing
    },

    /** The server refused the access token: drop it so the next call refreshes. */
    dropAccessToken() {
      access = null
    },

    /** Whether a session is saved, and for which origin and account. */
    async info() {
      const current = await saved()
      return current ? { origin: current.origin, email: current.email } : null
    },

    /** Ends the desktop session on the server (best effort) and forgets it here. */
    async signOut() {
      const current = await saved()
      const bearer = access?.accessToken
      await forget()
      if (current) {
        await postAuth(
          fetch,
          current.origin,
          '/v1/desktop/auth/logout',
          { refreshToken: current.refreshToken },
          bearer
        ).catch(() => undefined)
      }
    }
  }
}
