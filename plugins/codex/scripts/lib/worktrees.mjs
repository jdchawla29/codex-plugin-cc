import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const WORKTREE_HOME_ENV = "CODEX_COMPANION_WORKTREE_HOME";

export function resolveWorktreeHome(env = process.env) {
  return path.resolve(env?.[WORKTREE_HOME_ENV] || path.join(os.homedir(), ".codex-app", "worktrees"));
}

function git(repoRoot, args) {
  return execFileSync("git", ["-C", repoRoot, ...args], { encoding: "utf8" }).trim();
}

function slugify(value) {
  const slug = String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  if (!slug) {
    throw new Error(`Invalid worktree name: ${value}`);
  }
  return slug;
}

function defaultBaseRef(repoRoot) {
  try {
    git(repoRoot, ["rev-parse", "--verify", "--quiet", "origin/main"]);
    return "origin/main";
  } catch {
    return "HEAD";
  }
}

function copyWorktreeIncludes(repoRoot, worktreePath) {
  const includeFile = path.join(repoRoot, ".worktreeinclude");
  if (!fs.existsSync(includeFile)) {
    return [];
  }
  const copied = [];
  const patterns = fs
    .readFileSync(includeFile, "utf8")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));
  for (const pattern of patterns) {
    let matches = [];
    try {
      matches = fs.globSync(pattern, { cwd: repoRoot });
    } catch {
      matches = fs.existsSync(path.join(repoRoot, pattern)) ? [pattern] : [];
    }
    for (const relative of matches) {
      const source = path.join(repoRoot, relative);
      const target = path.join(worktreePath, relative);
      if (!fs.existsSync(source) || fs.existsSync(target)) {
        continue;
      }
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.cpSync(source, target, { recursive: true });
      copied.push(relative);
    }
  }
  return copied;
}

export function ensureTaskWorktree(repoRoot, name, { ref = null } = {}) {
  const repoName = path.basename(repoRoot);
  const slug = slugify(name);
  const worktreePath = path.join(resolveWorktreeHome(), slug, repoName);

  if (fs.existsSync(worktreePath)) {
    const gitFile = path.join(worktreePath, ".git");
    if (!fs.existsSync(gitFile)) {
      throw new Error(`Worktree path ${worktreePath} exists but is not a git worktree.`);
    }
    return { path: worktreePath, created: false, baseRef: null, copiedIncludes: [] };
  }

  const baseRef = ref || defaultBaseRef(repoRoot);
  fs.mkdirSync(path.dirname(worktreePath), { recursive: true });
  git(repoRoot, ["worktree", "add", "--detach", worktreePath, baseRef]);
  const copiedIncludes = copyWorktreeIncludes(repoRoot, worktreePath);
  return { path: worktreePath, created: true, baseRef, copiedIncludes };
}

export function listTaskWorktrees(repoRoot) {
  const repoName = path.basename(repoRoot);
  const home = resolveWorktreeHome();
  if (!fs.existsSync(home)) {
    return [];
  }
  return fs
    .readdirSync(home, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && fs.existsSync(path.join(home, entry.name, repoName)))
    .map((entry) => {
      const worktreePath = path.join(home, entry.name, repoName);
      let head = null;
      try {
        head = git(worktreePath, ["rev-parse", "--short", "HEAD"]);
      } catch {
        head = null;
      }
      return { name: entry.name, path: worktreePath, head };
    });
}
