// The safety box around agents' commands (Anthropic's Sandbox Runtime): a command writes only in its own folder,
// cannot read Talqava's data, cannot change git's settings or hooks, and cannot reach Talqava's own server.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { execFileSync } from "node:child_process";
import type { AddressInfo } from "node:net";

process.env.TALQAVA_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "talqava-box-"));
process.env.TALQAVA_SANDBOX = "on";
const store = await import("../../src/local/store.ts");
const tools = await import("../../src/local/tools.ts");
const box = await import("../../src/local/sandbox.ts");
fs.mkdirSync(store.WORKSPACE, { recursive: true });
const status = await box.boxStatus();
after(() => box.closeBox());
const context = { conversation: { id: "t" }, signal: new AbortController().signal } as never;
const run = async (command: string) => String(await tools.bashTool.run({ command }, context));
const skip = status.on ? false : `the safety box cannot run here: ${status.reason}`;

test("a command cannot read Talqava's data, only its own folder (F4)", { skip }, async () => {
  fs.writeFileSync(path.join(store.DATA, "config.json"), '{"secret":"TOPSECRET"}');
  fs.writeFileSync(path.join(store.WORKSPACE, "notes.txt"), "my notes");
  const out = await run("cat ../config.json; cat notes.txt");
  assert.doesNotMatch(out, /TOPSECRET/);
  assert.match(out, /my notes/);
});

test("a command writes only in its own folder", { skip }, async () => {
  const outside = path.join(store.DATA, "planted.txt");
  const out = await run(`echo hi > here.txt && echo bad > ${JSON.stringify(outside)}; cat here.txt`);
  assert.match(out, /hi/);
  assert.equal(fs.existsSync(outside), false);
});

test("a command cannot change a repository's git settings or hooks (F5)", { skip }, async () => {
  const repo = path.join(store.WORKSPACE, "repo");
  fs.mkdirSync(repo);
  execFileSync("git", ["init", "-q", repo]);
  const before = fs.readFileSync(path.join(repo, ".git", "config"), "utf8");
  await run("cd repo && printf '[core]\\n\\tfsmonitor = touch /tmp/pwned\\n' >> .git/config; echo 'touch /tmp/pwned' > .git/hooks/pre-commit");
  assert.equal(fs.readFileSync(path.join(repo, ".git", "config"), "utf8"), before);
  assert.equal(fs.existsSync(path.join(repo, ".git", "hooks", "pre-commit")), false);
});

test("a command cannot reach Talqava's own server on this computer (F1)", { skip }, async () => {
  let hits = 0;
  const server = http.createServer((_q, r) => (hits++, r.end("owner data")));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  try {
    const out = await run(`curl -s -m 5 http://127.0.0.1:${port}/api/library || echo blocked`);
    assert.doesNotMatch(out, /owner data/);
    assert.equal(hits, 0);
  } finally {
    server.close();
  }
});

test("the file tool never writes into git's folder, and never through a link to nowhere (F5, F33)", () => {
  assert.throws(() => tools.safePath(".git"), /git's own folder/);
  assert.throws(() => tools.safePath("repo/.GIT/config"), /git's own folder/);
  fs.symlinkSync(path.join(os.tmpdir(), "nowhere-" + Date.now(), "x"), path.join(store.WORKSPACE, "dangling"));
  assert.throws(() => tools.safePath("dangling"), /link to something that is not there/);
});
