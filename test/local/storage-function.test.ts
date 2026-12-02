// The cloud storage rules in the support function (appwrite/functions/support/src/storage.js), against small fakes
// of Appwrite's tables and of Amazon S3: room is taken atomically, and uploads that never arrive give it back.
import { test } from "node:test";
import assert from "node:assert/strict";

const F: any = await import("../../appwrite/functions/support/src/storage.js" as string);

type Q = { m: string; a?: string; v?: unknown[]; n?: number };
const Query = {
  equal: (a: string, v: unknown): Q => ({ m: "equal", a, v: ([] as unknown[]).concat(v) }),
  lessThan: (a: string, v: unknown): Q => ({ m: "lt", a, v: [v] }),
  greaterThan: (a: string, v: unknown): Q => ({ m: "gt", a, v: [v] }),
  limit: (n: number): Q => ({ m: "limit", n }),
};
const notFound = () => Object.assign(new Error("not found"), { code: 404 });

function world() {
  const tables = new Map<string, Map<string, any>>([["objects", new Map()], ["spaces", new Map()]]);
  const t = (id: string) => tables.get(id)!;
  const match = (row: any, qs: Q[]) =>
    qs.every((q) => (q.m === "equal" ? q.v!.includes(row[q.a!]) : q.m === "lt" ? row[q.a!] < (q.v![0] as any) : q.m === "gt" ? row[q.a!] > (q.v![0] as any) : true));
  let clock = Date.parse("2026-11-30T12:00:00Z");
  const db = {
    async getRow({ tableId, rowId }: any) {
      const r = t(tableId).get(rowId);
      if (!r) throw notFound();
      return { ...r };
    },
    async createRow({ tableId, rowId, data }: any) {
      if (t(tableId).has(rowId)) throw Object.assign(new Error("exists"), { code: 409 });
      const row = { $id: rowId, $createdAt: new Date(clock).toISOString(), ...data };
      t(tableId).set(rowId, row);
      return { ...row };
    },
    async updateRow({ tableId, rowId, data }: any) {
      Object.assign(t(tableId).get(rowId), data);
    },
    async deleteRow({ tableId, rowId }: any) {
      if (!t(tableId).delete(rowId)) throw notFound();
    },
    async deleteRows({ tableId, queries }: any) {
      for (const [id, r] of t(tableId)) if (match(r, queries)) t(tableId).delete(id);
    },
    async listRows({ tableId, queries }: any) {
      const n = queries.find((q: Q) => q.m === "limit")?.n ?? 25;
      return { rows: [...t(tableId).values()].filter((r) => match(r, queries)).slice(0, n).map((r) => ({ ...r })) };
    },
    // Appwrite applies these on the server, one at a time.
    async incrementRowColumn({ tableId, rowId, column, value, max }: any) {
      const r = t(tableId).get(rowId);
      if (max !== undefined && (r[column] ?? 0) + value > max) throw Object.assign(new Error("Value would exceed max"), { code: 400 });
      r[column] = (r[column] ?? 0) + value;
    },
    async decrementRowColumn({ tableId, rowId, column, value, min }: any) {
      const r = t(tableId).get(rowId);
      r[column] = Math.max(min ?? -Infinity, (r[column] ?? 0) - value);
    },
  };
  const objects = new Map<string, number>();
  const get = async (url: string, init: any = {}) => {
    const key = decodeURIComponent(new URL(url).pathname.slice(1));
    if (init.method === "HEAD") return objects.has(key) ? new Response(null, { status: 200, headers: { "content-length": String(objects.get(key)) } }) : new Response(null, { status: 404 });
    if (init.method === "DELETE") return objects.delete(key), new Response(null, { status: 204 });
    return new Response(null, { status: 400 });
  };
  const s3 = { bucket: "b", region: "us-east-2", accessKeyId: "AKIDEXAMPLE", secretAccessKey: "secret", host: "b.s3.us-east-2.amazonaws.com" };
  const deps = { db, users: { listMemberships: async () => ({ memberships: [] }) }, s3, Query, clock: () => clock };
  const call = async (me: any, got: any) => {
    let out: any;
    await F.storage({ res: { json: (body: any, status = 200) => (out = { status, body }) }, error: () => {} }, me, got, null, get, deps);
    return out;
  };
  return { tables, objects, call, tick: (ms: number) => (clock += ms), deps, get, now: () => clock };
}

const me = { $id: "u1", labels: [] as string[] };

test("room is taken when an upload is given its address, so uploads at once cannot pass the cap", async () => {
  const w = world();
  const half = 30_000_000; // two of these are more than Free's 50 MB
  const [a, b] = await Promise.all([w.call(me, { op: "put", sizes: [half] }), w.call(me, { op: "put", sizes: [half] })]);
  assert.deepEqual([a.status, b.status].sort(), [201, 507]);
  assert.equal(w.tables.get("spaces")!.get("u-u1").used, half);
  const usage = await w.call(me, { op: "usage" });
  assert.deepEqual(usage.body, { cap: 50_000_000, used: 0, pending: half });

  // It arrives: still counted once, now as stored.
  const id = (a.status === 201 ? a : b).body.pieces[0].id;
  w.objects.set(`u/u1/${id}`, half);
  assert.deepEqual((await w.call(me, { op: "done", ids: [id] })).body.stored, [id]);
  assert.deepEqual((await w.call(me, { op: "usage" })).body, { cap: 50_000_000, used: half, pending: 0 });

  // Removing it takes the object away at once; its room comes back once its upload address has run out, so a late
  // upload to that address is removed too and never sits uncounted (F46).
  await w.call(me, { op: "remove", ids: [id] });
  assert.equal(w.objects.size, 0);
  assert.equal(w.tables.get("spaces")!.get("u-u1").used, half, "held while the upload address still works");
  w.objects.set(`u/u1/${id}`, half); // someone uses the address again
  w.tick(21 * 60_000);
  await w.call(me, { op: "usage" });
  assert.equal(w.tables.get("spaces")!.get("u-u1").used, 0);
  assert.equal(w.objects.size, 0);
});

test("an upload that never arrives is removed after an hour, object and all, and its room comes back", async () => {
  const w = world();
  const put = await w.call(me, { op: "put", sizes: [40_000_000] });
  const id = put.body.pieces[0].id;
  w.objects.set(`u/u1/${id}`, 1000); // a part that got there
  assert.equal((await w.call(me, { op: "put", sizes: [20_000_000] })).status, 507, "still holding its room");
  w.tick(61 * 60_000);
  const again = await w.call(me, { op: "put", sizes: [20_000_000] });
  assert.equal(again.status, 201, "the stale upload gave its room back");
  assert.equal(w.tables.get("objects")!.has(id), false);
  assert.equal(w.objects.has(`u/u1/${id}`), false, "and its object is gone from S3");
  assert.equal(w.tables.get("spaces")!.get("u-u1").used, 20_000_000);
});

test("a piece that arrives at the wrong size is removed and gives its room back", async () => {
  const w = world();
  const id = (await w.call(me, { op: "put", sizes: [1000] })).body.pieces[0].id;
  w.objects.set(`u/u1/${id}`, 999);
  assert.deepEqual((await w.call(me, { op: "done", ids: [id] })).body.stored, []);
  assert.equal(w.objects.size, 0);
  w.tick(21 * 60_000);
  await w.call(me, { op: "usage" });
  assert.equal(w.tables.get("spaces")!.get("u-u1").used, 0);
  assert.equal(w.objects.size, 0);
});
