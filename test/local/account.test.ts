// The optional Talqava account: signing in by email link, off-site backups, and nothing changing for anyone who
// never signs in. talqava.com is played by a small fake that behaves like the Talqava Accounts plugin.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "talqava-account-"));
process.env.TALQAVA_DATA_DIR = path.join(dir, "data");
delete process.env.TALQAVA_ACCOUNT_URL;
let A: typeof import("../../src/local/account.ts");
let B: typeof import("../../src/local/backup.ts");
let store: typeof import("../../src/local/store.ts");

/** A pretend talqava.com: what it was asked, and what it keeps. */
function fakeSite() {
  const asked: { method: string; url: string; headers: Record<string, string>; body?: Uint8Array | string }[] = [];
  const kept: { id: number; name: string; bytes: number; sha256: string; madeAt: string; receivedAt: string; data: Buffer }[] = [];
  let approved = false;
  let nextId = 1;
  const token = "tqa_" + "a".repeat(64);
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const space = () => ({ used: kept.reduce((n, b) => n + b.bytes, 0), cap: 50_000_000, keep: 3 });
  const list = () => kept.map(({ data, ...b }) => b).reverse();
  const get = (async (url: string, init: RequestInit = {}) => {
    const headers = Object.fromEntries(Object.entries((init.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
    asked.push({ method: init.method ?? "GET", url, headers, body: init.body as never });
    const route = new URL(url).pathname.replace("/wp-json/talqava/v1", "");
    const body = typeof init.body === "string" ? JSON.parse(init.body) : null;
    if (route === "/account/sign-in") return json(201, { session: "s".repeat(64), code: "ABC-234", expiresIn: 900 });
    if (route === "/account/sign-in/wait") return approved ? json(200, { token, account: { email: "owner@example.com", name: "" } }) : json(200, { waiting: true });
    if (headers["x-talqava-token"] !== token) return json(401, { code: "talqava_signed_out", message: "Sign in again: this sign-in has ended." });
    if (route === "/account" && init.method === "GET") return json(200, { email: "owner@example.com", name: "Owner", since: "2026-11-29T00:00:00Z", backups: space(), devices: [{ device: "Test Mac", since: "2026-11-29T00:00:00Z", lastUsed: "2026-11-29T00:00:00Z", this: true }] });
    if (route === "/account/sign-out") return json(200, { ok: true });
    if (route === "/account" && init.method === "DELETE") return body.confirm === "owner@example.com" ? (kept.splice(0), json(200, { ok: true })) : json(400, { error: "Type the account's email address to delete it." });
    if (route === "/account/backups" && init.method === "GET") return json(200, { backups: list(), account: { backups: space() } });
    if (route === "/account/backups" && init.method === "POST") {
      const data = Buffer.from(init.body as Uint8Array);
      if (!data.subarray(0, 17).equals(Buffer.from("TALQAVA-BACKUP-1\n"))) return json(415, { error: "That is not a Talqava backup file." });
      const sha256 = crypto.createHash("sha256").update(data).digest("hex");
      if (kept.some((b) => b.sha256 === sha256)) return json(200, { backups: list(), account: { backups: space() }, already: true });
      kept.push({ id: nextId++, name: headers["x-talqava-backup-name"], bytes: data.length, sha256, madeAt: headers["x-talqava-made-at"], receivedAt: new Date().toISOString(), data });
      return json(201, { backups: list(), account: { backups: space() } });
    }
    const one = /^\/account\/backups\/(\d+)$/.exec(route);
    if (one) {
      const b = kept.find((x) => x.id === Number(one[1]));
      if (!b) return json(404, { error: "That backup is not kept any more." });
      if (init.method === "DELETE") return (kept.splice(kept.indexOf(b), 1), json(200, { backups: list(), account: { backups: space() } }));
      return new Response(new Uint8Array(b.data), { status: 200, headers: { "content-type": "application/octet-stream" } });
    }
    if (route === "/account/support") return json(201, { ok: true });
    return json(404, { error: "Not found" });
  }) as typeof fetch;
  return { get, asked, kept, approve: () => (approved = true), token };
}

before(async () => {
  store = await import("../../src/local/store.ts");
  store.initStore?.();
  store.getConfig();
  B = await import("../../src/local/backup.ts");
  A = await import("../../src/local/account.ts");
  fs.mkdirSync(path.join(process.env.TALQAVA_DATA_DIR!, "organizations", "one"), { recursive: true });
  fs.writeFileSync(path.join(process.env.TALQAVA_DATA_DIR!, "organizations", "one", "notes.txt"), "Acme owes 400.");
});

test("without an account nothing is sent, and calls that need one say so", async () => {
  const site = fakeSite();
  const s = A.accountState();
  assert.equal(s.signedIn, false);
  assert.equal(s.site, "talqava.com");
  await assert.rejects(A.offsiteBackups(site.get), /Sign in to your Talqava account first/);
  await assert.rejects(A.sendBackup(undefined, site.get), /Sign in to your Talqava account first/);
  await A.nightlyOffsite(site.get);
  assert.equal(site.asked.length, 0, "nothing left this computer");
});

test("signing in waits for the email link, then keeps a token here and only here", async () => {
  const site = fakeSite();
  await assert.rejects(A.startSignIn("not an email", site.get), /Give an email address/);
  const started = await A.startSignIn(" Owner@Example.com ", site.get);
  assert.deepEqual(started.waiting, { email: "owner@example.com", code: "ABC-234" });
  assert.equal(site.asked[0].url, "https://talqava.com/wp-json/talqava/v1/account/sign-in");
  const sent = JSON.parse(String(site.asked[0].body));
  assert.deepEqual(Object.keys(sent).sort(), ["device", "email"], "only the email and this computer's name are sent");
  assert.equal((await A.checkSignIn(site.get)).signedIn, false, "still waiting until the link's button is pressed");
  site.approve();
  const done = await A.checkSignIn(site.get);
  assert.equal(done.signedIn, true);
  assert.equal(done.email, "owner@example.com");
  assert.equal(done.waiting, null);
  assert.equal(store.getConfig().account?.token, site.token);
  assert.equal(JSON.stringify(store.publicConfig()).includes(site.token), false, "the page never sees the token");
  const details = await A.accountDetails(site.get);
  assert.equal(details.name, "Owner");
  assert.equal(details.devices[0].this, true);
});

test("a backup goes off-site exactly as it is on disk, encrypted, and comes back the same", async () => {
  const site = fakeSite();
  site.approve();
  await A.startSignIn("owner@example.com", site.get);
  await A.checkSignIn(site.get);
  B.setBackup({ passphrase: "correct horse battery staple" });
  const made = B.makeBackup(new Date("2026-11-28T02:00:00Z"));
  const sent = await A.sendBackup(undefined, site.get);
  assert.equal(sent.name, path.basename(made.file));
  assert.equal(site.kept.length, 1);
  assert.ok(site.kept[0].data.equals(fs.readFileSync(made.file)), "the same bytes as the file here");
  assert.equal(site.kept[0].data.includes("Acme owes 400"), false, "talqava.com gets only the encrypted file");
  assert.equal((await A.sendBackup(undefined, site.get)).already, true, "sending the same one again changes nothing");

  // Brought back: the same file in the backup folder is left as it is; once gone, it is written again and opens.
  assert.equal((await A.fetchBackup(site.kept[0].id, site.get)).already, true);
  fs.rmSync(made.file);
  const back = await A.fetchBackup(site.kept[0].id, site.get);
  assert.equal(back.name, path.basename(made.file));
  assert.equal(B.openBackup(made.file, "correct horse battery staple").get("organizations/one/notes.txt")!().toString(), "Acme owes 400.");
  assert.equal(B.testRestore("correct horse battery staple").files > 0, true);

  // Damaged on the way: nothing is saved.
  site.kept[0].sha256 = "0".repeat(64);
  fs.rmSync(made.file);
  await assert.rejects(A.fetchBackup(site.kept[0].id, site.get), /damaged on the way/);
  assert.equal(fs.existsSync(made.file), false);
});

test("nightly backups go off-site only when turned on, and once each", async () => {
  const site = fakeSite();
  site.approve();
  await A.startSignIn("owner@example.com", site.get);
  await A.checkSignIn(site.get);
  B.makeBackup(new Date("2026-11-29T02:00:00Z"));
  await A.nightlyOffsite(site.get);
  assert.equal(site.kept.length, 0, "off by default");
  A.setOffsite(true);
  await A.nightlyOffsite(site.get);
  await A.nightlyOffsite(site.get);
  assert.equal(site.kept.length, 1);
  assert.equal(site.asked.filter((a) => a.method === "POST" && a.url.endsWith("/account/backups")).length, 1);
});

test("signing out or deleting the account forgets the token; a revoked token is forgotten too", async () => {
  const site = fakeSite();
  site.approve();
  await A.startSignIn("owner@example.com", site.get);
  await A.checkSignIn(site.get);
  await assert.rejects(A.deleteAccount("someone@else.com", site.get), /Type your account's email/);
  await A.deleteAccount("OWNER@example.com", site.get);
  assert.equal(store.getConfig().account, undefined);

  await A.startSignIn("owner@example.com", site.get);
  await A.checkSignIn(site.get);
  store.saveConfig({ account: { ...store.getConfig().account!, token: "tqa_revoked" } });
  await assert.rejects(A.offsiteBackups(site.get), /You were signed out/);
  assert.equal(A.accountState().signedIn, false);

  await A.startSignIn("owner@example.com", site.get);
  await A.checkSignIn(site.get);
  await A.signOut(site.get);
  assert.equal(A.accountState().signedIn, false);
});

test("accounts can be turned off, and then nothing is sent", async () => {
  const site = fakeSite();
  process.env.TALQAVA_ACCOUNT_URL = "off";
  try {
    assert.equal(A.accountState().off, true);
    await assert.rejects(A.startSignIn("owner@example.com", site.get), /turned off/);
    assert.equal(site.asked.length, 0);
  } finally {
    delete process.env.TALQAVA_ACCOUNT_URL;
  }
});
