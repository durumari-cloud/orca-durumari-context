# Durumari Context for Orca

A sidebar panel for [Durumari](https://app.durumari.cloud) Context: pick a cloud (구름) and space
(공간), list its documents, search across your clouds, and open a document (its sections rendered
as Markdown). Korean or English, following Orca's UI language. It only reads; it never changes your
documents.

## Sign in

- **Orca (community catalog):** press **Sign in with browser** in the panel. Your browser opens the
  Durumari sign-in page; sign in there with any method you use and approve. The panel then loads
  your clouds. This is the desktop app's PKCE loopback sign-in: the plugin listens on
  `http://127.0.0.1:<random port>/auth/callback` for the few minutes the sign-in takes, never sees
  your password, and ships no client secret. It keeps the refresh token in the plugin's encrypted
  secrets (Orca protects them with the OS key store) and the 15-minute access token only in memory.
  The session appears in your Durumari session list; **Sign out** in the panel ends it there too.
- **Durumari app:** the bundled copy uses the account you signed in to under Settings > Account
  (host method `durumari.account.accessToken`, which only the Durumari app offers, and only to its
  bundled copy). No second sign-in.

The setting **Durumari server** (default `https://app.durumari.cloud`) chooses the server you sign
in to; a self-hosted server works the same way. Only `https` is accepted, or plain `http` on this
machine.

## What it does on your computer

It is a full-access plugin (`trusted-worker`): its worker runs as a Node process. That worker only
sends HTTPS requests to the Durumari server you chose (`/v1/desktop/auth/*` to sign in,
`/api/v1/clouds`, `/api/v1/clouds/{id}/projects`, `/api/v2/projects/{p}/contexts[/{c}]` and
`/api/v2/search` to read), and opens the loopback listener above only while a sign-in waits. It
asks for `settings:own` (the server setting) and `secrets:own` (the sign-in). No analytics, no
tracking.

## Develop

- `src/panel.tsx`: components panel, no build step. Panels have no network.
- `worker/main.mjs`: answers the panel's `plugin.request`s (`src/protocol.ts`).
- `worker/browser-sign-in.mjs`, `worker/browser-session.mjs`: the browser sign-in and its session.
- `worker/durumari-api.mjs`: the read API client.

The source lives in the Durumari app repository (`durumari/plugins/durumari-context`), where
`node durumari/scripts/run-plugin-tests.mjs` runs the panel and worker tests against a mock server
and `node durumari/scripts/export-orca-plugin.mjs --out <dir>` writes this published copy.

Development only: with the setting `devTokenFallback` on (off by default), the panel also takes a
pasted access token for the server setting.

License: MIT.
