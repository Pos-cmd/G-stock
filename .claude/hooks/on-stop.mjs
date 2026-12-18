#!/usr/bin/env node
// Stop hook: runs scripts/check.sh when the work tree changed since the last
// passing run. Exit 2 sends the failures back to Claude, which keeps working.
// After 3 failed attempts in a row, Claude may stop and the user is told.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const MAX_ATTEMPTS = 3;
const TIMEOUT_MS = 9 * 60 * 1000;

const readInput = () => {
  try {
    return JSON.parse(readFileSync(0, "utf-8"));
  } catch {
    return {};
  }
};
const input = readInput();
const root = process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
const script = path.join(root, "scripts", "check.sh");
if (!existsSync(script)) {
  process.exit(0);
}

const git = (...args) =>
  spawnSync("git", ["-C", root, ...args], {
    encoding: "utf-8",
    maxBuffer: 256 * 1024 * 1024,
  }).stdout ?? "";

const status = git("status", "--porcelain");
const head = git("rev-parse", "HEAD").trim();

// Nothing to check: clean tree on a commit already in the main line.
const mainRef = git("rev-parse", "--abbrev-ref", "origin/HEAD").trim() || "origin/main";
const onMainLine =
  spawnSync("git", ["-C", root, "merge-base", "--is-ancestor", "HEAD", mainRef]).status === 0;
if (status.trim() === "" && onMainLine) {
  process.exit(0);
}

const hash = createHash("sha256").update(head).update(status).update(git("diff", "HEAD"));
for (const file of git("ls-files", "--others", "--exclude-standard", "-z").split("\0")) {
  if (!file) {
    continue;
  }
  try {
    const filePath = path.join(root, file);
    if (statSync(filePath).size < 5 * 1024 * 1024) {
      hash.update(file).update(readFileSync(filePath));
    }
  } catch {
    // Deleted between listing and reading.
  }
}
const fingerprint = hash.digest("hex");

const stateDir = path.join(tmpdir(), "claude-check");
mkdirSync(stateDir, { recursive: true });
const stateFile = path.join(
  stateDir,
  `${createHash("sha256").update(root).digest("hex").slice(0, 16)}.json`,
);
let state = {};
try {
  state = JSON.parse(readFileSync(stateFile, "utf-8"));
} catch {
  state = {};
}
const save = () => writeFileSync(stateFile, JSON.stringify(state));

if (state.passed === fingerprint) {
  process.exit(0);
}

const gitBash = "C:/Program Files/Git/bin/bash.exe";
const bash =
  process.env.CLAUDE_CODE_GIT_BASH_PATH ||
  (process.platform === "win32" && existsSync(gitBash) ? gitBash : "bash");
const run = spawnSync(bash, [script], {
  cwd: root,
  encoding: "utf-8",
  env: { ...process.env, CLAUDE_PROJECT_DIR: root },
  maxBuffer: 64 * 1024 * 1024,
  timeout: TIMEOUT_MS,
});

if (run.error && run.error.code !== "ETIMEDOUT") {
  // The hook itself is broken: never trap Claude because of it.
  process.stdout.write(
    JSON.stringify({
      systemMessage: `Stop hook could not run scripts/check.sh: ${run.error.message}`,
    }),
  );
  process.exit(0);
}

if (run.status === 0) {
  state = { passed: fingerprint };
  save();
  process.exit(0);
}

const session = input.session_id || "unknown";
const failures = { ...state.failures };
const attempt = (failures[session] ?? 0) + 1;

if (attempt >= MAX_ATTEMPTS) {
  state.failures = Object.fromEntries(Object.entries(failures).filter(([key]) => key !== session));
  save();
  process.stdout.write(
    JSON.stringify({
      systemMessage: `scripts/check.sh still fails after ${MAX_ATTEMPTS} attempts; Claude was allowed to stop. Run it before merging.`,
    }),
  );
  process.exit(0);
}

failures[session] = attempt;
state.failures = failures;
save();

const output = `${run.stdout ?? ""}${run.stderr ?? ""}`
  .trimEnd()
  .split("\n")
  .slice(-150)
  .join("\n");
const reason = run.error ? `timed out after ${TIMEOUT_MS / 60_000} min` : `exit ${run.status}`;
process.stderr.write(
  `scripts/check.sh failed (${reason}, attempt ${attempt}/${MAX_ATTEMPTS}). Fix what fails below, then stop again. If it cannot be fixed now, say so plainly to the user.\n\n${output}\n`,
);
process.exit(2);
