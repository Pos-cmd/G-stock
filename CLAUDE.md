# G-stock

Commercial management for an importer-reseller in Lomé: purchases in China
(RMB), paid in USD, sold in F CFA; stock by batch with cost price, cash and
credit sales, receivables, supplier purchases, PDFs. A local Nuxt server with a
SQLite file, also packaged as a Tauri desktop app (`apps/desktop`). Interface,
README and commit messages are in French. `PRODUCT.md`, `DESIGN.md` and
`IMPROVEMENTS.md` hold the product, design and backlog notes.

## The user's real data

- `local.db` at the repo root is the user's real business data, and their own
  dev server (:3001) and production server (:3000) run on it. Never seed, test
  against, migrate by hand, reset or delete it; inspect a copy. The installed
  desktop app keeps its data in `%APPDATA%\G-stock`: never launch the release
  exe for tests.
- Their running dev server applies a new migration within seconds of it landing
  in `packages/db/src/migrations`, and drizzle never re-runs an edited one:
  finish the migration (SQL and snapshot) before it lands there, make it safe
  for existing rows, then confirm with a second `drizzle-kit generate`
  ("No schema changes"). `--hints '<json>'` answers rename prompts.
- Test on the demo base (see the `verify` skill). A feature that adds data
  extends `packages/api/scripts/seed-demo.ts`; new random draws stay off the
  main `random()` stream so the demo's story does not change.

## Code

- Services take an Executor and hold the logic; oRPC routers stay thin
  (packages core, db, api, auth). Unit tests: `pnpm --dir packages/<name> run test`.
- Formatting is `vp fmt` (oxfmt, 100 columns), linting `vp lint` (oxlint).
  Never run `ultracite fix` here: it formats at 80 columns and applies unrelated
  autofixes. Many committed files are not yet `vp fmt`-clean: format a file only
  if it passed `vp fmt --check` before your change, so the diff stays readable.
  New files are formatted for you after Write.
- Fast checks run by themselves when you stop (`scripts/check.sh`).
  `pnpm run check` runs `nuxt prepare`, which kills a running dev server,
  the user's included: warn them before running it.
- Rust builds go to the shared `C:/cargo-target`; prefer `cargo sweep --time 7`
  over `cargo clean`, which wipes it for every Rust project.
- `pnpm desktop:publish` creates a public GitHub release: only on the user's
  explicit go, with the version commit pushed.
