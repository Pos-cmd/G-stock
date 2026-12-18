#!/usr/bin/env bash
# Fast checks, run by the Stop hook (.claude/hooks/on-stop.mjs) whenever the
# work tree changed, and by hand. Only what changed since main is checked.
# Not here: `pnpm run check`, whose `nuxt prepare` kills a running dev server
# (the user's included); run it before a PR, knowingly.
set -uo pipefail
cd "${CLAUDE_PROJECT_DIR:-$(git rev-parse --show-toplevel)}" || exit 2

base=$(git merge-base HEAD origin/main 2>/dev/null || git rev-parse HEAD)
mapfile -t changed < <(
  { git diff --name-only --diff-filter=ACMR "$base"; git ls-files --others --exclude-standard; } |
    sort -u | while IFS= read -r f; do [ -f "$f" ] && printf '%s\n' "$f"; done
)
mapfile -t added < <(
  { git diff --name-only --diff-filter=A "$base"; git ls-files --others --exclude-standard; } | sort -u
)

failures=()
step() {
  local name=$1
  shift
  echo "== $name" >&2
  "$@" >&2 || failures+=("$name")
}

code=()
for f in "${changed[@]}"; do
  [[ $f =~ \.(ts|tsx|js|mjs|cjs|vue)$ ]] && code+=("$f")
done
[ ${#code[@]} -gt 0 ] && step "lint (vp lint)" pnpm exec vp lint "${code[@]}"

# New files must follow vp fmt; many committed files predate it, so they are not checked.
fresh=()
for f in "${added[@]}"; do
  [[ -f $f && $f =~ \.(ts|tsx|js|mjs|vue|json|css)$ ]] && fresh+=("$f")
done
[ ${#fresh[@]} -gt 0 ] && step "format of new files (vp fmt)" pnpm exec vp fmt --check "${fresh[@]}"

declare -A seen=()
for f in "${code[@]}"; do
  dir=$(printf '%s' "$f" | grep -oE '^packages/[^/]+') || continue
  [ -n "${seen[$dir]:-}" ] && continue
  seen[$dir]=1
  step "types ($dir)" pnpm --dir "$dir" run check-types
  grep -q '"test"' "$dir/package.json" && step "tests ($dir)" pnpm --dir "$dir" run test
done

if [ ${#failures[@]} -gt 0 ]; then
  echo "Failed: ${failures[*]}" >&2
  exit 1
fi
echo "All fast checks passed"
