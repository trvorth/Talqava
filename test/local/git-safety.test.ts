// Talqava's own git commands in a task's working copy never follow a .git file the agent could have rewritten, and
// never run a program a repository's settings name (F5).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { acceptCopy, changes, prepareCopy } from "../../src/local/git.ts";

test("a planted .git file and git settings that run programs are ignored by Talqava's git commands", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "talqava-git-"));
  const repo = path.join(home, "repo");
  fs.mkdirSync(repo);
  const g = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: repo });
  g("init", "-q");
  fs.writeFileSync(path.join(repo, "a.txt"), "one\n");
  g("add", "-A");
  g("commit", "-qm", "first");
  const copy = await prepareCopy(repo, "abcdef123456", path.join(home, "copies"));
  const pwned = path.join(home, "pwned");
  // What an agent could write: a fake git folder whose settings run a program, and a .git file pointing at it.
  const fake = path.join(copy.worktree, ".cache", "g");
  fs.mkdirSync(path.join(fake, "refs", "heads"), { recursive: true });
  fs.mkdirSync(path.join(fake, "objects", "info"), { recursive: true });
  fs.writeFileSync(path.join(fake, "HEAD"), "ref: refs/heads/main\n");
  fs.writeFileSync(path.join(fake, "objects", "info", "alternates"), path.join(repo, ".git", "objects") + "\n");
  fs.writeFileSync(path.join(fake, "config"), `[core]\n\tfsmonitor = touch ${pwned} #\n\trepositoryformatversion = 0\n[diff]\n\texternal = touch ${pwned}\n`);
  fs.writeFileSync(path.join(copy.worktree, ".git"), "gitdir: .cache/g\n");
  // A hook in the real repository is not run either.
  fs.writeFileSync(path.join(repo, ".git", "hooks", "pre-commit"), `#!/bin/sh\ntouch ${pwned}\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(copy.worktree, "a.txt"), "two\n");
  const found = await changes(copy);
  assert.ok(found.files.some((f) => f.path === "a.txt"));
  await acceptCopy(copy, "the change");
  assert.equal(fs.existsSync(pwned), false, "no program ran");
});
