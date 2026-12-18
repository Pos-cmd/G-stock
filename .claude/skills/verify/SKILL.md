---
name: verify
description: Confirm a G-stock change works by running the app on the demo database and driving it in a headless browser, never on the user's real data. Use after changing behaviour a user can see, before calling the work done.
---

# Verify a change in the running app

The user's real data is `local.db` at the repo root; their own dev server runs
on :3001 (IPv6 `[::1]`) and their production server on :3000. Never use, stop
or reach them: `localhost:3001` in a browser lands on THEIR server.

1. Demo base: `pnpm demo:seed` (demo.db, ~2 min; stop `dev:demo` first), then
   `pnpm dev:demo` on :3003 (`NUXT_IGNORE_LOCK=1` is set for you). Sign in as
   `demo@g-stock.local` / `demo-gstock` (manager) or `afi@g-stock.local`.
   For a throwaway base instead: `DATABASE_URL="file:C:/…/scratch.db"` (a
   Windows path; a `/c/…` path silently creates nothing) and check it appears.
2. Before the server's first minute, point the `backup_folder` and
   `documents_folder` settings at the scratchpad, or backups and PDFs land in
   the user's Documents folder.
3. Browser: Playwright's Chromium
   (`%LOCALAPPDATA%/ms-playwright/chromium-*/chrome-win64/chrome.exe`) or Edge,
   `--headless=new --remote-debugging-port=9333 --user-data-dir=<Windows path>`,
   driven by a small Node script over CDP. Sign in with
   `POST /api/auth/sign-in/email`, pass the `better-auth.session_token` cookie
   with `Network.setCookie`, set localStorage `gstock-tour-done` so the welcome
   tour does not swallow clicks.

For each change:

- Exercise the changed screen with demo data and read the page text.
- Try one thing that should fail (invalid quantity, missing right) and check
  it fails cleanly.
- Show the output or a screenshot, not a summary.

Gotchas:

- Wait on page text, not fixed sleeps: first loads take 15–90 s. Card titles
  are CSS-uppercased in `innerText`; fr-FR numbers use U+202F spaces.
- Reka/Nuxt UI selects need CDP `Input.dispatchMouseEvent`; a "." in a number
  field needs `windowsVirtualKeyCode` 110.
- Write CDP scripts to a scratchpad `.mjs` file (no backticks in `node -e`),
  log with `fs.writeSync(1, …)`, prefix with `MSYS_NO_PATHCONV=1`.
- Close the browser over CDP (`Browser.close`).
- `pnpm run check` runs `nuxt prepare`, which kills running dev servers:
  restart yours.
- Desktop app: never the release exe (real `%APPDATA%\G-stock`). Use the debug
  exe `C:/cargo-target/debug/gstock-desktop.exe` with `GSTOCK_DATA_DIR` set to
  a scratch folder holding a copy of demo.db named `gstock.db`, and
  `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9334`. Stop it
  with `taskkill //F //IM gstock-desktop.exe`.
