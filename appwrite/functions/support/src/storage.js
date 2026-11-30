// Cloud storage for a person or an organization: the bytes go to one private Amazon S3 bucket, this function only
// says yes or no and hands out single-use addresses (s3.js). The app reaches it as { action: "storage", op, ... }.
//
// Where things go: a person's objects under u/<account id>/, an organization's under o/<team id>/. Who may use a
// space comes from the caller's sign-in, never from the request: their own, or a team they have joined.
// What is stored is already encrypted on the computer; nothing here sees a name or a byte of content. The "objects"
// table holds only an id, whose space it is, its size and whether it has arrived. The "spaces" table holds each
// space's running total and, for organizations, the plan and seats (written by billing, never by a caller).
import crypto from "node:crypto";
import { Query, TablesDB, Users } from "node-appwrite";
import { presign, removeFolder, removeObject, s3Settings, sizeOf } from "./s3.js";

const DB = "talqava";

/** Cloud space per plan, in bytes. Team and Business are per seat. Proposed in the Files requirements (2026-11-30). */
export const SPACE = { free: 50_000_000, plus: 5_000_000_000, pro: 100_000_000_000, team: 100_000_000_000, business: 250_000_000_000 };
/** Largest single object. The app sends big files in pieces of 32 MB, so this is generous. */
export const PIECE_MAX = 64 * 1024 * 1024;
/** Most addresses handed out in one call, so a whole folder costs one execution, not hundreds. */
export const BATCH = 100;
/** Uploads not confirmed in this long stop counting against the space. */
const PENDING_FOR = 60 * 60_000;

const KINDS = new Set(["files", "contacts", "backup", "sync"]);
const idOk = (s) => typeof s === "string" && /^[a-f0-9]{24}$/.test(s);

/** The space a request is about, checked against who is asking. */
export async function spaceFor(me, asked, users) {
  if (!asked || asked === "me") return { key: `u-${me.$id}`, prefix: `u/${me.$id}/`, owner: "person" };
  if (typeof asked !== "string" || !/^[A-Za-z0-9._-]{1,36}$/.test(asked)) return null;
  const { memberships } = await users.listMemberships({ userId: me.$id, queries: [Query.equal("teamId", asked), Query.limit(1)] });
  if (!memberships.some((m) => m.teamId === asked && m.confirm)) return null;
  return { key: `o-${asked}`, prefix: `o/${asked}/`, owner: "org" };
}

/** How much room a space has: a person's from their plan label, an organization's from its row in "spaces". */
async function capOf(space, me, db) {
  if (space.owner === "person") {
    const best = (me.labels ?? []).filter((l) => Object.hasOwn(SPACE, l) && l !== "team" && l !== "business").map((l) => SPACE[l]);
    return Math.max(SPACE.free, ...best);
  }
  const row = await db.getRow({ databaseId: DB, tableId: "spaces", rowId: space.key }).catch(() => null);
  const plan = row?.plan && Object.hasOwn(SPACE, row.plan) ? row.plan : "free";
  return SPACE[plan] * (plan === "team" || plan === "business" ? Math.max(1, row?.seats ?? 1) : 1);
}

async function usedOf(space, db) {
  const row = await db.getRow({ databaseId: DB, tableId: "spaces", rowId: space.key }).catch(() => null);
  const since = new Date(Date.now() - PENDING_FOR).toISOString();
  const { rows } = await db.listRows({ databaseId: DB, tableId: "objects", queries: [Query.equal("space", space.key), Query.equal("state", "pending"), Query.greaterThan("$createdAt", since), Query.limit(BATCH * 5)] });
  return { stored: row?.used ?? 0, pending: rows.reduce((n, r) => n + r.bytes, 0) };
}

async function addUsed(space, bytes, db) {
  const row = await db.getRow({ databaseId: DB, tableId: "spaces", rowId: space.key }).catch(() => null);
  const used = Math.max(0, (row?.used ?? 0) + bytes);
  await db.upsertRow({ databaseId: DB, tableId: "spaces", rowId: space.key, data: { used }, permissions: [] });
}

const ids = (list) => (Array.isArray(list) ? list.filter(idOk).slice(0, BATCH) : []);

/** Rows of this space only, so nobody can name another space's object by its id. */
async function mine(space, list, db) {
  const want = ids(list);
  if (!want.length) return [];
  const { rows } = await db.listRows({ databaseId: DB, tableId: "objects", queries: [Query.equal("$id", want), Query.equal("space", space.key), Query.limit(BATCH)] });
  return rows;
}

export async function storage({ res, error }, me, got, asService, get = fetch) {
  const s3 = s3Settings();
  if (!s3) return res.json({ error: "Cloud storage is not set up yet." }, 503);
  const db = new TablesDB(asService);
  let space;
  try {
    space = await spaceFor(me, got.space, new Users(asService));
  } catch (err) {
    error(String(err?.message ?? err));
    return res.json({ error: "Your organizations could not be checked just now. Try again later." }, 500);
  }
  if (!space) return res.json({ error: "You are not a member of that organization." }, 403);
  try {
    switch (got.op) {
      case "usage": {
        const [cap, used] = await Promise.all([capOf(space, me, db), usedOf(space, db)]);
        return res.json({ cap, used: used.stored, pending: used.pending });
      }
      case "put": {
        // Ask for room for several pieces at once; all or none.
        const sizes = Array.isArray(got.sizes) ? got.sizes.slice(0, BATCH + 1) : [];
        if (!sizes.length || sizes.length > BATCH) return res.json({ error: `Send between 1 and ${BATCH} pieces at a time.` }, 400);
        if (!sizes.every((n) => Number.isInteger(n) && n > 0 && n <= PIECE_MAX)) return res.json({ error: "A piece is empty or larger than 64 MB." }, 400);
        const kind = KINDS.has(got.kind) ? got.kind : "files";
        const [cap, used] = await Promise.all([capOf(space, me, db), usedOf(space, db)]);
        const asking = sizes.reduce((a, b) => a + b, 0);
        if (used.stored + used.pending + asking > cap) return res.json({ error: "There is not enough cloud space left on your plan.", cap, used: used.stored }, 507);
        const out = [];
        for (const bytes of sizes) {
          const id = crypto.randomBytes(12).toString("hex");
          await db.createRow({ databaseId: DB, tableId: "objects", rowId: id, data: { space: space.key, bytes, state: "pending", kind }, permissions: [] });
          out.push({ id, url: presign(s3, { method: "PUT", key: `${space.prefix}${id}`, headers: { "content-length": bytes } }), headers: { "content-length": String(bytes) } });
        }
        return res.json({ pieces: out }, 201);
      }
      case "done": {
        // Counts a piece only once it is really there, at the size it was given room for.
        const rows = (await mine(space, got.ids, db)).filter((r) => r.state === "pending");
        const stored = [];
        for (const r of rows) {
          const size = await sizeOf(s3, `${space.prefix}${r.$id}`, get);
          if (size === r.bytes) {
            await db.updateRow({ databaseId: DB, tableId: "objects", rowId: r.$id, data: { state: "stored" } });
            await addUsed(space, r.bytes, db);
            stored.push(r.$id);
          } else if (size !== null) {
            await removeObject(s3, `${space.prefix}${r.$id}`, get);
            await db.deleteRow({ databaseId: DB, tableId: "objects", rowId: r.$id });
          }
        }
        return res.json({ stored });
      }
      case "get": {
        const rows = (await mine(space, got.ids, db)).filter((r) => r.state === "stored");
        return res.json({ pieces: rows.map((r) => ({ id: r.$id, bytes: r.bytes, url: presign(s3, { method: "GET", key: `${space.prefix}${r.$id}` }) })) });
      }
      case "remove": {
        const rows = await mine(space, got.ids, db);
        for (const r of rows) {
          await removeObject(s3, `${space.prefix}${r.$id}`, get);
          await db.deleteRow({ databaseId: DB, tableId: "objects", rowId: r.$id });
          if (r.state === "stored") await addUsed(space, -r.bytes, db);
        }
        return res.json({ removed: rows.map((r) => r.$id) });
      }
      default:
        return res.json({ error: "That is not something cloud storage does." }, 400);
    }
  } catch (err) {
    error(String(err?.message ?? err));
    return res.json({ error: "Cloud storage could not do that just now. Try again later." }, 500);
  }
}

/** When an account is deleted: its own folder on S3, then its rows. Organization folders stay with the organization. */
export async function removePersonSpace(me, asService, get = fetch) {
  const s3 = s3Settings();
  const key = `u-${me.$id}`;
  if (s3) await removeFolder(s3, `u/${me.$id}/`, get);
  const db = new TablesDB(asService);
  await db.deleteRows({ databaseId: DB, tableId: "objects", queries: [Query.equal("space", key)] });
  await db.deleteRow({ databaseId: DB, tableId: "spaces", rowId: key }).catch(() => null);
}
