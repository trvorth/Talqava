// A branch and a separate working copy for each quest that may change code,
// so the user's own working copy and branches are never touched. Accepting
// keeps the quest's branch with one commit; undoing removes every trace.
import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";

export interface QuestCopy {
  /** The user's repository. */
  repo: string;
  /** The quest's own working copy. */
  worktree: string;
  branch: string;
  /** The commit the quest started from. */
  base: string;
}

const MAX_DIFF = 400_000;

// Git allows one command at a time to write a working copy's index. Two parts
// of the app can want the same copy at once (listing a task's changes while
// its result is being checked), so commands on one folder take turns.
const turns = new Map<string, Promise<unknown>>();

function git(cwd: string, args: string[], options: { allowFail?: boolean; env?: Record<string, string> } = {}): Promise<string> {
  const mine = (turns.get(cwd) ?? Promise.resolve()).then(
    () => runGit(cwd, args, options),
    () => runGit(cwd, args, options),
  );
  const settled = mine.catch(() => {});
  turns.set(cwd, settled);
  settled.then(() => turns.get(cwd) === settled && turns.delete(cwd));
  return mine;
}

// Talqava's own git commands never run a program that a repository's files could name: no hooks, no file-system
// monitor, no outside diff or text-conversion programs (F5). Keys and the password stay out of git's environment.
const SAFE = ["-c", "core.quotepath=off", "-c", "core.fsmonitor=false", "-c", `core.hooksPath=${process.platform === "win32" ? "NUL" : "/dev/null"}`, "-c", "diff.external=", "-c", "core.pager=cat"];

/** The environment git runs with: the app's own, without its keys and password. */
function gitEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: "0", ...extra };
  for (const key of Object.keys(env)) if (/^(ANTHROPIC_|OPENAI_|OPENROUTER_|TALQAVA_PASSWORD|AWS_SECRET|GITHUB_TOKEN|GH_TOKEN)/.test(key)) delete env[key];
  return env;
}

/**
 * The git folder of a quest's working copy, found from the user's repository (which the agent cannot change), never
 * from the copy's own .git file (which it could). Git commands in the copy are pointed at it explicitly.
 */
async function copyGitDir(copy: QuestCopy): Promise<string | null> {
  const top = (await git(copy.repo, ["rev-parse", "--path-format=absolute", "--git-common-dir"], { allowFail: true })).trim();
  const common = path.join(top || path.join(copy.repo, ".git"), "worktrees");
  if (!fs.existsSync(common)) return null;
  const want = path.resolve(copy.worktree, ".git");
  for (const name of fs.readdirSync(common)) {
    try {
      const at = fs.readFileSync(path.join(common, name, "gitdir"), "utf8").trim();
      if (path.resolve(at) === want) return path.join(common, name);
    } catch {}
  }
  return null;
}

/** Runs git in a quest's working copy with its git folder given explicitly, so a planted .git file is never followed. */
async function inCopy(copy: QuestCopy, args: string[], options: { allowFail?: boolean } = {}): Promise<string> {
  const dir = await copyGitDir(copy);
  if (!dir) throw new Error("This task's working copy is no longer linked to its repository.");
  return git(copy.worktree, args, { ...options, env: { GIT_DIR: dir, GIT_WORK_TREE: copy.worktree } });
}

function runGit(cwd: string, args: string[], { allowFail = false, env = {} as Record<string, string> } = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile("git", [...SAFE, ...args], { cwd, maxBuffer: 20_000_000, env: gitEnv(env) }, (err, stdout, stderr) => {
      if (err && !allowFail) reject(new Error(`git ${args[0]} failed: ${(stderr || err.message).trim()}`));
      else resolve(stdout);
    });
  });
}

/** The top folder of the repository at this path, or null if it is not one. */
export async function repoRoot(folder: string): Promise<string | null> {
  if (!fs.existsSync(folder)) return null;
  const top = (await git(folder, ["rev-parse", "--show-toplevel"], { allowFail: true })).trim();
  return top || null;
}

export async function currentBranch(repo: string): Promise<string> {
  return (await git(repo, ["rev-parse", "--abbrev-ref", "HEAD"], { allowFail: true })).trim() || "(no commits yet)";
}

/** Makes the quest's branch and working copy, starting from the repository's last commit. */
export async function prepareCopy(repo: string, questId: string, home: string): Promise<QuestCopy> {
  const base = (await git(repo, ["rev-parse", "HEAD"], { allowFail: true })).trim();
  if (!base) throw new Error("This repository has no commits yet. Make a first commit, then send the quest again.");
  const branch = `talqava/quest-${questId.slice(0, 8)}`;
  const worktree = path.join(home, questId);
  fs.mkdirSync(home, { recursive: true });
  await git(repo, ["worktree", "add", "-b", branch, worktree, base]);
  return { repo, worktree, branch, base };
}

export interface Changes {
  files: { path: string; added: number; removed: number }[];
  diff: string;
  truncated: boolean;
}

/** Everything the quest changed since it started, new files included. */
export async function changes(copy: QuestCopy): Promise<Changes> {
  if (!fs.existsSync(copy.worktree)) return { files: [], diff: "", truncated: false };
  // The quest's working copy has its own index, so staging there touches nothing of the user's.
  await inCopy(copy, ["add", "-A"]);
  const numstat = await inCopy(copy, ["diff", "--cached", "--no-ext-diff", "--no-textconv", "--numstat", copy.base]);
  const files = numstat
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [added, removed, ...rest] = line.split("\t");
      return { path: rest.join("\t"), added: Number(added) || 0, removed: Number(removed) || 0 };
    });
  const diff = await inCopy(copy, ["diff", "--cached", "--no-ext-diff", "--no-textconv", copy.base]);
  return { files, diff: diff.slice(0, MAX_DIFF), truncated: diff.length > MAX_DIFF };
}

async function removeCopy(copy: QuestCopy) {
  if (fs.existsSync(copy.worktree)) {
    // Put the copy's link back as git made it, in case it was rewritten, so git recognizes the copy and removes it.
    const dir = await copyGitDir(copy);
    if (dir) {
      fs.rmSync(path.join(copy.worktree, ".git"), { recursive: true, force: true });
      fs.writeFileSync(path.join(copy.worktree, ".git"), `gitdir: ${dir}\n`);
    }
    await git(copy.repo, ["worktree", "remove", "--force", copy.worktree]);
  }
  await git(copy.repo, ["worktree", "prune"], { allowFail: true });
}

/** Keeps the changes as one commit on the quest's branch and removes the working copy. Returns null when nothing changed. */
export async function acceptCopy(copy: QuestCopy, message: string): Promise<string | null> {
  const { files } = await changes(copy);
  if (!files.length) {
    await undoCopy(copy);
    return null;
  }
  // Use the user's own name for the commit when git knows it.
  const named = (await inCopy(copy, ["config", "user.email"], { allowFail: true })).trim();
  const identity = named ? [] : ["-c", "user.name=Talqava", "-c", "user.email=talqava@localhost"];
  await inCopy(copy, [...identity, "commit", "-q", "--no-verify", "-m", message]);
  await removeCopy(copy);
  return copy.branch;
}

/** Removes the quest's working copy and branch, as if the quest had never changed anything. */
export async function undoCopy(copy: QuestCopy) {
  await removeCopy(copy);
  await git(copy.repo, ["branch", "-D", copy.branch], { allowFail: true });
}
