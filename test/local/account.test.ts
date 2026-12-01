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

/** A pretend Appwrite project: what it was asked, and what it keeps. It behaves like the setup in appwrite/. */
function fakeSite() {
  const asked: { method: string; url: string; headers: Record<string, string>; body?: unknown }[] = [];
  const kept: { $id: string; name: string; sizeOriginal: number; signature: string; $createdAt: string; data: Buffer }[] = [];
  const partial = new Map<string, Buffer[]>();
  let prefs: Record<string, unknown> = {};
  let name = "";
  const secret = "s3ss10n" + "a".repeat(40);
  const code = "123456";
  let signedIn = true;
  let failDelete = false;
  let failUploads = 0;
  let labels: string[] = [];
  const json = (status: number, body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
  const err = (status: number, type: string) => json(status, { message: type, code: status, type });
  const get = (async (url: string, init: RequestInit = {}) => {
    const headers = Object.fromEntries(Object.entries((init.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
    const method = init.method ?? "GET";
    const body = typeof init.body === "string" ? JSON.parse(init.body) : init.body;
    asked.push({ method, url, headers, body });
    if (headers["x-appwrite-project"] !== "6b0c9eb9003662dc21cf") return err(404, "project_not_found");
    const route = new URL(url).pathname.replace(/^\/v1/, "");
    if (route === "/functions/terms/executions") return json(201, { status: "completed", responseStatusCode: 201, responseBody: "{}" });
    if (route === "/account/tokens/email") return json(201, { $id: "tok", userId: "user1", secret: "", expire: new Date(Date.now() + 900_000).toISOString(), phrase: "Brave Owl" });
    if (route === "/account/sessions/token") {
      if (body.userId !== "user1" || body.secret !== code) return err(401, "user_invalid_token");
      signedIn = true;
      return json(201, { $id: "sess1", userId: "user1", secret: "" }, { "set-cookie": `a_session_6b0c9eb9003662dc21cf=${secret}; expires=Wed, 01 Jan 2031 00:00:00 GMT; path=/; secure; httponly` });
    }
    if (!signedIn || !String(headers.cookie ?? "").includes(`a_session_6b0c9eb9003662dc21cf=${secret}`)) return err(401, "general_unauthorized_scope");
    if (route === "/account" && method === "GET") return json(200, { $id: "user1", email: "owner@example.com", name, registration: "2026-11-29T00:00:00Z", labels });
    if (route === "/account/name") return ((name = body.name), json(200, {}));
    if (route === "/account/prefs" && method === "GET") return json(200, prefs);
    if (route === "/account/prefs") return ((prefs = body.prefs), json(200, prefs));
    if (route === "/account/sessions") return json(200, { sessions: [{ $id: "sess1", $createdAt: "2026-11-29T00:00:00Z", $updatedAt: "2026-11-30T00:00:00Z", current: true, clientName: "Node", osName: "macOS" }] });
    if (route === "/account/sessions/current") return ((signedIn = false), new Response(null, { status: 204 }));
    if (route === "/functions/support/executions" && JSON.parse(body.body).action === "delete-account") {
      if (failDelete) return json(201, { status: "completed", responseStatusCode: 500, responseBody: JSON.stringify({ error: "Your account could not be fully deleted just now." }) });
      signedIn = false;
      return json(201, { status: "completed", responseStatusCode: 200, responseBody: "{}" });
    }
    if (route === "/functions/support/executions") return json(201, { status: "completed", responseStatusCode: 201, responseBody: "{}" });
    if (route === "/storage/buckets/backups/files" && method === "GET") return json(200, { total: kept.length, files: kept.map(({ data, ...f }) => ({ ...f, chunksTotal: 1, chunksUploaded: 1 })) });
    if (route === "/storage/buckets/backups/files" && method === "POST") {
      if (failUploads-- > 0) return err(504, "general_timeout");
      const form = init.body as FormData;
      const piece = Buffer.from(await (form.get("file") as Blob).arrayBuffer());
      const id = String(form.get("fileId"));
      const range = headers["content-range"];
      let data = piece;
      if (range) {
        const [, start, end, total] = /bytes (\d+)-(\d+)\/(\d+)/.exec(range)!.map(Number);
        if (start > 0 && headers["x-appwrite-id"] !== id) return err(400, "storage_invalid_content_range");
        const pieces = [...(partial.get(id) ?? []), piece];
        partial.set(id, pieces);
        if (end + 1 < total) return json(201, { $id: id, chunksTotal: Math.ceil(total / (5 * 1024 * 1024)), chunksUploaded: pieces.length });
        data = Buffer.concat(pieces);
      }
      if (!data.subarray(0, 17).equals(Buffer.from("TALQAVA-BACKUP-1\n"))) return err(400, "storage_file_type_unsupported");
      assert.deepEqual(form.getAll("permissions[]"), ['read("user:user1")', 'delete("user:user1")'], "only the owner may read or remove it");
      kept.push({ $id: id, name: (form.get("file") as File).name, sizeOriginal: data.length, signature: range ? "multipart-etag-4" : crypto.createHash("md5").update(data).digest("hex"), $createdAt: new Date().toISOString(), data });
      // The service keeps the newest arrivals, as its function does.
      while (kept.length > 3) kept.shift();
      return json(201, { $id: id });
    }
    const one = /^\/storage\/buckets\/backups\/files\/([^/]+)(\/download)?$/.exec(route);
    if (one) {
      const b = kept.find((x) => x.$id === one[1]);
      if (!b) return err(404, "storage_file_not_found");
      if (method === "DELETE") return (kept.splice(kept.indexOf(b), 1), new Response(null, { status: 204 }));
      return new Response(new Uint8Array(b.data), { status: 200, headers: { "content-type": "application/octet-stream" } });
    }
    return err(404, "general_route_not_found");
  }) as typeof fetch;
  return { get, asked, kept, code, secret, prefs: () => prefs, revoke: () => (signedIn = false), failDelete: (on: boolean) => (failDelete = on), label: (l: string[]) => (labels = l), failUploads: (n: number) => (failUploads = n) };
}

/** Signs in on the pretend service, the way the owner does: email, then the code. */
async function signIn(site: ReturnType<typeof fakeSite>) {
  await A.startSignIn("owner@example.com", site.get);
  await A.checkSignIn(site.code, site.get);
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
  assert.equal(s.site, "Talqava's accounts service");
  await assert.rejects(A.offsiteBackups(site.get), /Sign in to your Talqava account first/);
  await assert.rejects(A.sendBackup(undefined, site.get), /Sign in to your Talqava account first/);
  await A.nightlyOffsite(site.get);
  assert.equal(site.asked.length, 0, "nothing left this computer");
});

test("signing in takes the emailed code, then keeps the session here and only here", async () => {
  const site = fakeSite();
  await assert.rejects(A.startSignIn("not an email", site.get), /Give an email address/);
  const started = await A.startSignIn(" Owner@Example.com ", site.get);
  assert.deepEqual(started.waiting, { email: "owner@example.com", phrase: "Brave Owl" });
  assert.equal(site.asked[0].url, "https://nyc.cloud.appwrite.io/v1/account/tokens/email");
  assert.deepEqual(site.asked[0].body, { userId: "unique()", email: "owner@example.com", phrase: true }, "only the email is sent");
  await assert.rejects(A.checkSignIn("12", site.get), /6-digit code/);
  await assert.rejects(A.checkSignIn("654321", site.get), /That code is not right/);
  assert.equal(A.accountState().signedIn, false);
  assert.ok(A.accountState().waiting, "a wrong code can be typed again");
  const done = await A.checkSignIn("123 456", site.get);
  assert.equal(done.signedIn, true);
  assert.equal(done.email, "owner@example.com");
  assert.equal(done.waiting, null);
  assert.equal(store.getConfig().account?.token, site.secret);
  assert.equal(store.getConfig().account?.userId, "user1");
  assert.equal(JSON.stringify(store.publicConfig()).includes(site.secret), false, "the page never sees the session");
  assert.deepEqual(site.prefs(), { devices: { sess1: A.deviceName() } }, "this computer's name is kept for the device list");
  await A.renameAccount("Owner", site.get);
  const details = await A.accountDetails(site.get);
  assert.equal(details.name, "Owner");
  assert.equal(details.devices[0].this, true);
  assert.equal(details.devices[0].device, A.deviceName());
  assert.deepEqual(details.space, { used: 0, cap: 50_000_000, keep: 3 });
});

test("a backup goes off-site exactly as it is on disk, encrypted, and comes back the same", async () => {
  const site = fakeSite();
  await signIn(site);
  B.setBackup({ passphrase: "correct horse battery staple" });
  const made = B.makeBackup(new Date("2026-11-28T02:00:00Z"));
  const sent = await A.sendBackup(undefined, site.get);
  assert.equal(sent.name, path.basename(made.file));
  assert.equal(site.kept.length, 1);
  assert.ok(site.kept[0].data.equals(fs.readFileSync(made.file)), "the same bytes as the file here");
  assert.equal(site.kept[0].data.includes("Acme owes 400"), false, "the service gets only the encrypted file");
  assert.equal(sent.backups[0].madeAt, "2026-11-28T02:00:00.000Z");
  assert.equal((await A.sendBackup(undefined, site.get)).already, true, "sending the same one again changes nothing");
  assert.equal(site.kept.length, 1);

  // Brought back: the same file in the backup folder is left as it is; once gone, it is written again and opens.
  assert.equal((await A.fetchBackup(site.kept[0].$id, site.get)).already, true);
  fs.rmSync(made.file);
  const back = await A.fetchBackup(site.kept[0].$id, site.get);
  assert.equal(back.name, path.basename(made.file));
  assert.equal(B.openBackup(made.file, "correct horse battery staple").get("organizations/one/notes.txt")!().toString(), "Acme owes 400.");
  assert.equal(B.testRestore("correct horse battery staple").files > 0, true);

  // Damaged on the way: nothing is saved.
  site.kept[0].data = Buffer.concat([site.kept[0].data.subarray(0, -1), Buffer.from([site.kept[0].data.at(-1)! ^ 1])]);
  fs.rmSync(made.file);
  await assert.rejects(A.fetchBackup(site.kept[0].$id, site.get), /damaged on the way/);
  assert.equal(fs.existsSync(made.file), false);
  await assert.rejects(A.fetchBackup("../../etc", site.get), /not one of your off-site backups/);
});

test("a large backup goes in 5 MB pieces, and only the newest 3 are kept", async () => {
  const site = fakeSite();
  await signIn(site);
  const dir = B.backupFolder();
  const big = Buffer.concat([Buffer.from("TALQAVA-BACKUP-1\n"), crypto.randomBytes(12 * 1024 * 1024)]);
  fs.writeFileSync(path.join(dir, "talqava-2026-11-20-02-00.tqbackup"), big);
  await A.sendBackup("talqava-2026-11-20-02-00.tqbackup", site.get);
  const pieces = site.asked.filter((a) => a.method === "POST" && a.url.endsWith("/storage/buckets/backups/files"));
  assert.equal(pieces.length, 3);
  assert.equal(pieces[0].headers["content-range"], `bytes 0-${5 * 1024 * 1024 - 1}/${big.length}`);
  assert.equal(pieces[1].headers["x-appwrite-id"], (pieces[0].body as FormData).get("fileId"));
  assert.ok(site.kept.at(-1)!.data.equals(big), "put back together exactly");
  assert.equal((await A.sendBackup("talqava-2026-11-20-02-00.tqbackup", site.get)).already, true, "known by its own checksum, not the service's");
  fs.rmSync(path.join(dir, "talqava-2026-11-20-02-00.tqbackup"));
  assert.equal((await A.fetchBackup(site.kept.at(-1)!.$id, site.get)).name, "talqava-2026-11-20-02-00.tqbackup", "a large one comes back, under its own name");
  assert.ok(fs.readFileSync(path.join(dir, "talqava-2026-11-20-02-00.tqbackup")).equals(big));
  site.failUploads(2);
  for (const day of ["21", "22", "23"]) {
    fs.writeFileSync(path.join(dir, `talqava-2026-11-${day}-02-00.tqbackup`), Buffer.concat([Buffer.from("TALQAVA-BACKUP-1\n"), Buffer.from(day)]));
    await A.sendBackup(`talqava-2026-11-${day}-02-00.tqbackup`, site.get);
  }
  const left = await A.offsiteBackups(site.get);
  assert.equal(left.backups.length, 3);
  assert.equal(left.backups.some((b) => b.name === "talqava-2026-11-20-02-00.tqbackup"), false, "the oldest went");
  for (const day of ["20", "21", "22", "23"]) fs.rmSync(path.join(dir, `talqava-2026-11-${day}-02-00.tqbackup`), { force: true });
  for (const b of left.backups) await A.removeOffsiteBackup(b.id, site.get);
  assert.equal(site.kept.length, 0);
});

test("an account's plan comes from its label; an unknown one is free", async () => {
  const site = fakeSite();
  await signIn(site);
  site.label(["plus"]);
  assert.deepEqual((await A.offsiteBackups(site.get)).space, { used: 0, cap: 5_000_000_000, keep: 30 });
  assert.match(site.asked.map((a) => decodeURIComponent(a.url)).join(" "), /"limit","values":\[100\]/, "all 30 are listed, not the first page");
  site.label(["toString"]);
  assert.equal((await A.offsiteBackups(site.get)).space.keep, 3);
});

test("nightly backups go off-site only when turned on, and once each", async () => {
  const site = fakeSite();
  await signIn(site);
  B.makeBackup(new Date("2026-11-29T02:00:00Z"));
  await A.nightlyOffsite(site.get);
  assert.equal(site.kept.length, 0, "off by default");
  A.setOffsite(true);
  await A.nightlyOffsite(site.get);
  await A.nightlyOffsite(site.get);
  assert.equal(site.kept.length, 1);
  assert.equal(site.asked.filter((a) => a.method === "POST" && a.url.endsWith("/storage/buckets/backups/files")).length, 1);
});

test("support messages go through the service's support function, signed in", async () => {
  const site = fakeSite();
  await signIn(site);
  await assert.rejects(A.writeToSupport({ message: " " }, site.get), /Write a message first/);
  assert.equal((await A.writeToSupport({ subject: "Hello", message: "It works." }, site.get)).email, "owner@example.com");
  const sent = site.asked.at(-1)!;
  assert.match(sent.url, /\/functions\/support\/executions$/);
  assert.deepEqual(Object.keys(JSON.parse((sent.body as { body: string }).body)).sort(), ["appVersion", "message", "subject"], "the account it came from is known to the service; the app does not say");
});

test("signing out or deleting the account forgets the session; a revoked session is forgotten too", async () => {
  const site = fakeSite();
  await signIn(site);
  await assert.rejects(A.deleteAccount("delete", site.get), /Type DELETE/);
  site.failDelete(true);
  await assert.rejects(A.deleteAccount("DELETE", site.get), /could not be fully deleted/);
  assert.equal(A.accountState().signedIn, true, "still signed in, to try again");
  site.failDelete(false);
  await A.deleteAccount("DELETE", site.get);
  assert.equal(store.getConfig().account, undefined);
  const sent = JSON.parse((site.asked.at(-1)!.body as { body: string }).body);
  assert.deepEqual(sent, { action: "delete-account", confirm: "DELETE" }, "the request names no account: the service deletes the caller's own");

  await signIn(site);
  site.revoke();
  await assert.rejects(A.offsiteBackups(site.get), /You were signed out/);
  assert.equal(A.accountState().signedIn, false);

  await signIn(site);
  await A.signOut(site.get);
  assert.equal(A.accountState().signedIn, false);
  assert.ok(site.asked.some((a) => a.method === "DELETE" && a.url.endsWith("/account/sessions/current")));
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
