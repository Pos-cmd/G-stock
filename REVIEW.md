# Review

Failure in this repo means the user's real business data is wrong or lost: a
cost price or margin miscalculated, stock or a customer's debt that no longer
adds up, a currency conversion applied twice, or a migration that damages
existing rows in `local.db`. Always Important:

- A migration that is not safe for existing rows, or that edits one already
  shipped (drizzle never re-runs it).
- Money or quantities as floats where the code uses integers, or a rounding
  change outside the core services.
- Logic in an oRPC router instead of a service taking an Executor.
- Anything that writes to `local.db` or `%APPDATA%\G-stock` from tests or scripts.
- A secret or signing key in the diff.

Every finding names a file and a line as evidence. When a pattern is wrong in
one place, list every place it occurs. Look hardest at purchases, receptions
and batch costs (`packages/api/src/services`): every margin depends on them.

Skip `pnpm-lock.yaml`, migration snapshots, generated files, and what CI or
`scripts/check.sh` already checks. Do not ask to reformat existing files.
Style and naming are Nits: report five of those at most.
