#!/usr/bin/env node
// PostToolUse hook (Write|Edit): formats a file Claude just created with
// `vp fmt`, the repository's formatter. Files already in git are left alone:
// many predate vp fmt, and reformatting them would bury the real change.
// (Ultracite's fixer used to run here: it formats at 80 columns and applied
// unrelated autofixes.)
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

let input = {};
try {
  input = JSON.parse(readFileSync(0, "utf8"));
} catch {
  process.exit(0);
}
const file = input.tool_input?.file_path;
const root = process.env.CLAUDE_PROJECT_DIR || input.cwd;
if (!(file && root) || !/\.(ts|tsx|js|mjs|vue|json|css)$/.test(file)) {
  process.exit(0);
}
const git = (...args) => spawnSync("git", ["-C", root, ...args], { stdio: "ignore" }).status;
const tracked = git("ls-files", "--error-unmatch", "--", file) === 0;
const ignored = git("check-ignore", "-q", "--", file) === 0;
if (tracked || ignored) {
  process.exit(0);
}
spawnSync(`pnpm exec vp fmt "${file}"`, { cwd: root, shell: true, stdio: "ignore" });
