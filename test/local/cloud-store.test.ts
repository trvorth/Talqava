// Cloud storage: files sealed on this computer and kept in pieces in a cloud space, through the backend adapter.
// The service is played by a small fake that behaves like appwrite/functions/support/src/storage.js and Amazon S3.
// The signing itself is checked against Amazon's own published example.
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";

delete process.env.TALQAVA_ACCOUNT_URL;
const C = await import("../../src/local/cloud-store.ts");
// The function is plain JavaScript that runs on the accounts service; its signing is checked here.
const S3: any = await import("../../appwrite/functions/support/src/s3.js" as string);

const session = { token: "t0ken", userId: "user1" };
const key = crypto.randomBytes(32);

/** The support function's storage actions and the bucket, in memory. */
function fakeCloud(cap = 1_000_000) {
  const objects = new Map<string, { space: string; bytes: number; state: "pending" | "stored"; data?: Buffer }>();
  const seen: { url: string; method: string; headers: Record<string, string>; body?: string }[] = [];
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const ran = (status: number, body: unknown) => json(201, { status: "completed", responseStatusCode: status, responseBody: JSON.stringify(body) });
  const host = "talqava-user-data.s3.us-east-2.amazonaws.com";
  let lose: string | null = null;
  const get = (async (url: string, init: RequestInit = {}) => {
    const headers = Object.fromEntries(Object.entries((init.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
    const method = init.method ?? "GET";
    seen.push({ url, method, headers, body: typeof init.body === "string" ? init.body : undefined });
    if (new URL(url).host === host) {
      assert.equal(headers.cookie, undefined, "the session never goes to the store");
      const id = new URL(url).pathname.split("/").pop()!;
      const o = objects.get(id);
      if (!o) return new Response(null, { status: 404 });
      if (method === "PUT") {
        const data = Buffer.from(init.body as Uint8Array);
        assert.equal(String(data.length), headers["content-length"]);
        if (id !== lose) o.data = data;
        return new Response(null, { status: 200 });
      }
      return o.data ? new Response(new Uint8Array(o.data)) : new Response(null, { status: 404 });
    }
    assert.match(url, /\/functions\/support\/executions$/);
    const got = JSON.parse(JSON.parse(init.body as string).body);
    assert.equal(got.action, "storage");
    const space = got.space === "me" ? "u-user1" : got.space === "org1" ? "o-org1" : null;
    if (!space) return ran(403, { error: "You are not a member of that organization." });
    const prefix = space.replace("-", "/") + "/";
    const used = [...objects.values()].filter((o) => o.space === space).reduce((n, o) => n + o.bytes, 0);
    const mine = (ids: string[]) => ids.filter((id) => objects.get(id)?.space === space);
    switch (got.op) {
      case "usage":
        return ran(200, { cap, used, pending: 0 });
      case "put": {
        const asking = got.sizes.reduce((a: number, b: number) => a + b, 0);
        if (used + asking > cap) return ran(507, { error: "There is not enough cloud space left on your plan." });
        return ran(201, {
          pieces: got.sizes.map((bytes: number) => {
            const id = crypto.randomBytes(12).toString("hex");
            objects.set(id, { space, bytes, state: "pending" });
            return { id, url: `https://${host}/${prefix}${id}?X-Amz-Signature=x`, headers: { "content-length": String(bytes) } };
          }),
        });
      }
      case "done":
        return ran(200, { stored: mine(got.ids).filter((id) => objects.get(id)!.data?.length === objects.get(id)!.bytes) });
      case "get":
        return ran(200, { pieces: mine(got.ids).map((id) => ({ id, url: `https://${host}/${prefix}${id}?X-Amz-Signature=x`, headers: {} })) });
      case "remove":
        for (const id of mine(got.ids)) objects.delete(id);
        return ran(200, { removed: got.ids });
    }
    return ran(400, { error: "?" });
  }) as typeof fetch;
  return { get, objects, seen, loseNext: (id: string | null) => (lose = id) };
}

test("a file goes up sealed in pieces and comes back the same", async () => {
  const cloud = fakeCloud();
  const data = crypto.randomBytes(2500);
  const receipt = await C.putFile(session, "me", "files", key, data, cloud.get, 1000);
  assert.equal(receipt.pieces.length, 3);
  assert.equal(receipt.bytes, 2500);
  for (const o of cloud.objects.values()) {
    assert.equal(o.space, "u-user1");
    assert.equal(o.data!.includes(data.subarray(0, 64)), false, "nothing readable is stored");
  }
  assert.deepEqual(await C.getFile(session, key, receipt, cloud.get), data);
  await C.removeFile(session, receipt, cloud.get);
  assert.equal(cloud.objects.size, 0);
});

test("the wrong key, or swapped pieces, are refused", async () => {
  const cloud = fakeCloud();
  const receipt = await C.putFile(session, "me", "files", key, crypto.randomBytes(2000), cloud.get, 1000);
  await assert.rejects(C.getFile(session, crypto.randomBytes(32), receipt, cloud.get), /could not be opened/);
  await assert.rejects(C.getFile(session, key, { ...receipt, pieces: [...receipt.pieces].reverse() }, cloud.get), /could not be opened/);
});

test("a full plan refuses, and a piece that never arrived is cleaned up", async () => {
  const full = fakeCloud(100);
  await assert.rejects(C.putFile(session, "me", "files", key, crypto.randomBytes(500), full.get), /not enough cloud space/);
  const cloud = fakeCloud();
  const orig = cloud.get;
  let first = true;
  const lossy = (async (url: string, init?: RequestInit) => {
    if (first && init?.method === "PUT") {
      first = false;
      cloud.loseNext(new URL(url).pathname.split("/").pop()!);
    }
    return orig(url, init);
  }) as typeof fetch;
  await assert.rejects(C.putFile(session, "me", "files", key, crypto.randomBytes(500), lossy), /did not keep every piece/);
  assert.equal(cloud.objects.size, 0);
});

test("an organization's space is used only by its members", async () => {
  const cloud = fakeCloud();
  const r = await C.putFile(session, "org1", "contacts", key, Buffer.from("hello"), cloud.get);
  assert.equal([...cloud.objects.values()][0].space, "o-org1");
  assert.deepEqual(await C.getFile(session, key, r, cloud.get), Buffer.from("hello"));
  await assert.rejects(C.putFile(session, "org2", "files", key, Buffer.from("x"), cloud.get), /not a member/);
});

test("addresses that are not the store's own are never used", async () => {
  const { backend } = await import("../../src/local/backend.ts");
  await assert.rejects(backend.sendPiece({ id: "a", url: "https://evil.example/x", headers: {} }, Buffer.from("x")), /not its own/);
});

test("signing matches Amazon's published example", () => {
  const url = S3.presign(
    { bucket: "examplebucket", region: "us-east-1", accessKeyId: "AKIAIOSFODNN7EXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", host: "examplebucket.s3.amazonaws.com" },
    { method: "GET", key: "test.txt", expires: 86400, now: new Date("2013-05-24T00:00:00Z") },
  );
  assert.match(url, /X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404$/);
});

test("an upload address pins the exact size, and only own folders can be emptied", async () => {
  const s3 = { bucket: "b", region: "us-east-2", accessKeyId: "AK", secretAccessKey: "SK", host: "b.s3.us-east-2.amazonaws.com" };
  assert.match(S3.presign(s3, { method: "PUT", key: "u/user1/abc", headers: { "content-length": 10 } }), /X-Amz-SignedHeaders=content-length%3Bhost/);
  await assert.rejects(S3.removeFolder(s3, "", fetch), /own folder/);
  await assert.rejects(S3.removeFolder(s3, "u/", fetch), /own folder/);
  assert.equal(S3.s3Settings({}), null);
});
