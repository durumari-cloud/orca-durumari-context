// The panel <-> worker contract, declared once: src/panel.tsx and worker/main.mjs both follow it.
export type Failure = { ok: false; error: string; message: string | null }
export type Status = {
  signedIn: boolean
  source: 'account' | 'browser' | 'secret' | null
  baseUrl: string | null
  /** The Durumari app passes its own signed-in account (bundled copy only). */
  accountSignInAvailable: boolean
  /** Stock Orca: the panel offers sign-in through the browser (PKCE loopback). */
  browserSignInAvailable: boolean
  /** The page of a browser sign-in that is waiting for its callback. */
  signInUrl: string | null
  /** The account email of a browser sign-in, when the server sent one. */
  account: string | null
  /** Development only (setting `devTokenFallback`): the panel may take a pasted token. */
  devTokenFallback: boolean
}
export type CloudRow = {
  id: string
  name: string
  personal: boolean
  defaultSpaceId: string | null
}
export type SpaceRow = { id: string; name: string; isDefault: boolean }
export type ContextRow = {
  id: string
  title: string
  summary: string
  kind: string
  updatedAt: string
}
export type SearchHit = {
  id: string
  title: string
  excerpt: string
  spaceId: string
  spaceName: string
  cloudId: string
  cloudName: string
}
export type ContextDocument = {
  id: string
  title: string
  revision: number | null
  markdown: string
  complete: boolean
}

declare module 'orca' {
  // oxlint-disable-next-line typescript/consistent-type-definitions -- declaration merging needs an interface
  interface PluginPanelEvents {
    /** A browser sign-in finished: signed in, or why not (access_denied, expired, ...). */
    'context.signInDone': { ok: boolean; error: string | null }
  }

  // oxlint-disable-next-line typescript/consistent-type-definitions -- declaration merging needs an interface
  interface PluginRequests {
    'context.status': { input: Record<string, never>; output: Status }
    'context.setToken': { input: { token: string }; output: ({ ok: true } & Status) | Failure }
    'context.signIn': {
      input: Record<string, never>
      output: { ok: true; url: string } | Failure
    }
    'context.cancelSignIn': { input: Record<string, never>; output: { ok: true } & Status }
    'context.signOut': { input: Record<string, never>; output: { ok: true } & Status }
    'context.clouds': {
      input: Record<string, never>
      output: { ok: true; clouds: CloudRow[] } | Failure
    }
    'context.spaces': {
      input: { cloudId: string }
      output: { ok: true; spaces: SpaceRow[] } | Failure
    }
    'context.list': {
      input: { spaceId: string; after?: string }
      output: { ok: true; items: ContextRow[]; nextAfter: string | null } | Failure
    }
    'context.read': {
      input: { spaceId: string; contextId: string }
      output: { ok: true; document: ContextDocument } | Failure
    }
    'context.search': {
      input: { query: string; cloudId?: string }
      output: { ok: true; hits: SearchHit[] } | Failure
    }
  }
}
