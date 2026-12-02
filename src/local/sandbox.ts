// The safety box around commands an agent runs. A command can write only in its own working folder (and the
// computer's temporary folder), cannot read Talqava's data (keys, people, settings) or the owner's private folders,
// cannot change a repository's git settings or hooks, and reaches the network only through a guard that refuses this
// computer and private networks and follows the organization's approved sites.
//
// The box itself is Anthropic's Sandbox Runtime (Apache-2.0, https://github.com/anthropic-experimental/sandbox-runtime),
// used as a package without changes. It uses what the operating system already has: sandbox-exec on macOS,
// bubblewrap on Linux. Where it cannot run (Windows for now, or Linux without bubblewrap), commands run as before,
// still behind approvals and the never-run list, and the output says so plainly.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DATA } from "./store.ts";
import { guardrails, siteAllowed } from "./guardrails.ts";

type Manager = {
  isSupportedPlatform(): boolean;
  checkDependencies(): { errors: string[]; warnings: string[] };
  initialize(config: unknown, ask?: (target: { host: string; port?: number }) => Promise<boolean>): Promise<void>;
  wrapWithSandbox(command: string, binShell?: string, custom?: unknown, signal?: AbortSignal): Promise<string>;
  cleanupAfterCommand?(): void;
  reset(): Promise<void>;
};

let ready: Promise<{ manager: Manager } | { reason: string }> | null = null;

/**
 * Off with the TALQAVA_SANDBOX=off setting, for a computer where the box cannot work. Under the test runner it is off
 * unless a test turns it on (TALQAVA_SANDBOX=on), because the box's network guard keeps the process open.
 */
const wanted = () => {
  const setting = (process.env.TALQAVA_SANDBOX ?? "").toLowerCase();
  return setting === "on" || (setting !== "off" && !process.env.NODE_TEST_CONTEXT);
};

/** Private folders of the owner that a command never needs to read. */
const PRIVATE_HOME = [".ssh", ".aws", ".gnupg", ".config/gcloud", ".azure", ".kube", ".docker", ".netrc", ".npmrc", ".pypirc", ".git-credentials"];

async function start(): Promise<{ manager: Manager } | { reason: string }> {
  if (!wanted()) return { reason: "the safety box is turned off on this computer" };
  let manager: Manager;
  try {
    manager = (await import("@anthropic-ai/sandbox-runtime" as string)).SandboxManager as Manager;
  } catch {
    return { reason: "the safety box is not installed" };
  }
  if (!manager.isSupportedPlatform()) return { reason: `the safety box does not run on ${process.platform} yet` };
  const deps = manager.checkDependencies();
  if (deps.errors.length) return { reason: `the safety box needs ${deps.errors.join("; ")}` };
  try {
    await manager.initialize(
      // Every address is decided by the question below, which reads the organization's rules each time. The proxy then
      // refuses loopback, this computer's own addresses, private networks' metadata services and the like on its own.
      { network: { allowedDomains: [], deniedDomains: [] }, filesystem: { denyRead: [], allowWrite: [], denyWrite: [] } },
      async ({ host }) => {
        const g = guardrails();
        if (g.web === "never") return false;
        if (g.web === "approved") return siteAllowed(`https://${host}/`, g.sites);
        return true;
      },
    );
  } catch (err) {
    return { reason: `the safety box could not start (${(err as Error).message})` };
  }
  return { manager };
}

/**
 * Git's own settings under a folder: each repository's .git/config and .git/hooks, and a worktree's .git file. Written
 * by a command, they could make git (Talqava's or the owner's) run a program later, so they stay read-only (F5).
 */
export function gitSettings(root: string, depth = 4): string[] {
  const found: string[] = [];
  let seen = 0;
  const walk = (dir: string, level: number) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (++seen > 20_000) return;
      const at = path.join(dir, entry.name);
      if (entry.name === ".git") {
        if (entry.isDirectory()) found.push(path.join(at, "config"), path.join(at, "hooks"));
        else found.push(at);
      } else if (entry.isDirectory() && !entry.isSymbolicLink() && level < depth && entry.name !== "node_modules") walk(at, level + 1);
    }
  };
  walk(root, 0);
  return found;
}

/** The box's rules for one command working in `root`. */
export function boxRules(root: string) {
  const home = os.homedir();
  return {
    filesystem: {
      // Talqava's data (settings, keys, people, the activity log) is not readable, except the command's own folder.
      denyRead: [DATA, ...PRIVATE_HOME.map((p) => path.join(home, p))],
      allowRead: [root],
      allowWrite: [root, os.tmpdir()],
      // The box also protects shell start-up files and editor settings on its own.
      denyWrite: gitSettings(root),
    },
  };
}

/**
 * The command to run, wrapped in the safety box when it can be. `note` is set when the command runs without the box,
 * so the person reading the output knows.
 */
export async function inBox(command: string, root: string, signal?: AbortSignal): Promise<{ command: string; note?: string; done(): void }> {
  ready ??= start();
  const box = await ready;
  if ("reason" in box) return { command, note: `[ran without the safety box: ${box.reason}]`, done() {} };
  const wrapped = await box.manager.wrapWithSandbox(command, undefined, boxRules(root), signal);
  return { command: wrapped, done: () => box.manager.cleanupAfterCommand?.() };
}

/** Whether commands run in the box on this computer, and if not, why. For the Security page. */
export async function boxStatus(): Promise<{ on: boolean; reason?: string }> {
  ready ??= start();
  const box = await ready;
  return "reason" in box ? { on: false, reason: box.reason } : { on: true };
}

/** Stops the box's network guard, so the process can end. For tests and shutdown. */
export async function closeBox(): Promise<void> {
  const box = ready && (await ready);
  ready = null;
  if (box && "manager" in box) await box.manager.reset();
}
