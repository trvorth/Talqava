// Cloud storage for a person or an organization: the bytes go to one private Amazon S3 bucket, this function only
// says yes or no and hands out single-use addresses (s3.js). The app reaches it as { action: "storage", op, ... }.
//
// Where things go: a person's objects under u/<account id>/, an organization's under o/<team id>/. Who may use a
// space comes from the caller's sign-in, never from the request: their own, or a team they have joined.
// What is stored is already encrypted on the computer; nothing here sees a name or a byte of content. The "objects"
// table holds only an id, whose space it is, its size and whether it has arrived. The "spaces" table holds each
// space's running total and, for organizations, the plan and seats (written by billing, never by a caller).
import crypto from "node:crypto";
import { presign, removeFolder, removeObject, s3Settings, sizeOf } from "./s3.js";

const DB = "talqava";

// Appwrite's SDK is loaded when the function runs, so the rules here can be tested against small fakes.
let Query;
let now = () => Date.now();
async function appwrite(asService) {
  const sdk = await import("node-appwrite");
  return { Query: sdk.Query, db: new sdk.TablesDB(asService), users: new sdk.Users(asService), s3: s3Settings() };
}

/** Cloud space per plan, in bytes. Team and Business are per seat. Proposed in the Files requirements (2026-11-30). */
export const SPACE = { free: 50_000_000, plus: 5_000_000_000, pro: 100_000_000_000, team: 100_000_000_000, business: 250_000_000_000 };
/** Largest single object. The app sends big files in pieces of 32 MB, so this is generous. */
export const PIECE_MAX = 64 * 1024 * 1024;
/** Most addresses handed out in one call, so a whole folder costs one execution, not hundreds. */
export const BATCH = 100;
/** Uploads not confirmed in this long stop counting against the space. */
const PENDING_FOR = 60 * 60_000;
/**
 * An upload address works for 15 minutes, as often as it is used. A piece removed before its address runs out keeps
 * its row (state "closing") and its room until then, and is removed again afterwards, so a late upload to that address
 * can never become an object nobody counts (F46).
 */
const ADDRESS_FOR = 20 * 60_000;
async function closeOrForget(space, r, s3, db, get) {
  await removeObject(s3, `${space.prefix}${r.$id}`, get);
  if (now() - Date.parse(r.$createdAt) < ADDRESS_FOR) return db.updateRow({ databaseId: DB, tableId: "objects", rowId: r.$id, data: { state: "closing" } });
  await db.deleteRow({ databaseId: DB, tableId: "objects", rowId: r.$id });
  await giveRoom(space, r.bytes, db);
}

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
  // Anyone signed in can make an Appwrite team, so a team is only an organization with room once Talqava itself has
  // given its space a plan (a row written by billing, never by the person). Until then it has none (F121).
  const row = await db.getRow({ databaseId: DB, tableId: "spaces", rowId: space.key }).catch(() => null);
  if (!row?.plan || !Object.hasOwn(SPACE, row.plan)) return 0;
  const plan = row.plan;
  return SPACE[plan] * (plan === "team" || plan === "business" ? Math.max(1, row?.seats ?? 1) : 1);
}

// A space's "used" counts every byte given room, arrived or not: room is taken when an address is handed out and
// given back when an upload is removed or never arrives. Changes are made by the database itself, one at a time
// (incrementRowColumn with a ceiling), so two uploads at once can never both take the last of the room.
async function spaceRow(space, db) {
  const row = await db.getRow({ databaseId: DB, tableId: "spaces", rowId: space.key }).catch(() => null);
  if (row) return row;
  try {
    return await db.createRow({ databaseId: DB, tableId: "spaces", rowId: space.key, data: { used: 0 }, permissions: [] });
  } catch {
    // made by another call at the same moment
    return db.getRow({ databaseId: DB, tableId: "spaces", rowId: space.key });
  }
}

/** Takes room for bytes, refused (false) if it would go past the cap. */
async function takeRoom(space, bytes, cap, db) {
  await spaceRow(space, db);
  try {
    await db.incrementRowColumn({ databaseId: DB, tableId: "spaces", rowId: space.key, column: "used", value: bytes, max: cap });
    return true;
  } catch (err) {
    if (err?.code === 400 || /max|limit|exceed/i.test(String(err?.message))) return false;
    throw err;
  }
}

async function giveRoom(space, bytes, db) {
  if (bytes > 0) await db.decrementRowColumn({ databaseId: DB, tableId: "spaces", rowId: space.key, column: "used", value: bytes, min: 0 }).catch(() => null);
}

/**
 * Uploads given room more than an hour ago that never arrived: their objects (a part may be there) and rows go,
 * and their room comes back. Run on each put and usage call, a batch at a time, so nothing piles up.
 */
async function sweep(space, s3, db, get) {
  const before = new Date(now() - PENDING_FOR).toISOString();
  const { rows } = await db.listRows({ databaseId: DB, tableId: "objects", queries: [Query.equal("space", space.key), Query.equal("state", "pending"), Query.lessThan("$createdAt", before), Query.limit(BATCH)] });
  // Pieces removed while their upload address still worked: removed again now that it has run out.
  const closing = (await db.listRows({ databaseId: DB, tableId: "objects", queries: [Query.equal("space", space.key), Query.equal("state", "closing"), Query.lessThan("$createdAt", new Date(now() - ADDRESS_FOR).toISOString()), Query.limit(BATCH)] })).rows;
  for (const r of [...rows, ...closing]) {
    await removeObject(s3, `${space.prefix}${r.$id}`, get);
    await db.deleteRow({ databaseId: DB, tableId: "objects", rowId: r.$id });
    await giveRoom(space, r.bytes, db);
  }
  return rows.length + closing.length;
}

async function usedOf(space, db) {
  const row = await db.getRow({ databaseId: DB, tableId: "spaces", rowId: space.key }).catch(() => null);
  const { rows } = await db.listRows({ databaseId: DB, tableId: "objects", queries: [Query.equal("space", space.key), Query.equal("state", "pending"), Query.limit(BATCH * 5)] });
  const pending = rows.reduce((n, r) => n + r.bytes, 0);
  return { stored: Math.max(0, (row?.used ?? 0) - pending), pending };
}

const ids = (list) => (Array.isArray(list) ? list.filter(idOk).slice(0, BATCH) : []);

/** Rows of this space only, so nobody can name another space's object by its id. */
async function mine(space, list, db) {
  const want = ids(list);
  if (!want.length) return [];
  const { rows } = await db.listRows({ databaseId: DB, tableId: "objects", queries: [Query.equal("$id", want), Query.equal("space", space.key), Query.limit(BATCH)] });
  return rows;
}

export async function storage({ res, error }, me, got, asService, get = fetch, deps = null) {
  const { db, users, s3, Query: q, clock } = deps ?? (await appwrite(asService));
  Query = q;
  now = clock ?? (() => Date.now());
  if (!s3) return res.json({ error: "Cloud storage is not set up yet." }, 503);
  let space;
  try {
    space = await spaceFor(me, got.space, users);
  } catch (err) {
    error(String(err?.message ?? err));
    return res.json({ error: "Your organizations could not be checked just now. Try again later." }, 500);
  }
  if (!space) return res.json({ error: "You are not a member of that organization." }, 403);
  try {
    switch (got.op) {
      case "usage": {
        await sweep(space, s3, db, get);
        const [cap, used] = await Promise.all([capOf(space, me, db), usedOf(space, db)]);
        return res.json({ cap, used: used.stored, pending: used.pending });
      }
      case "put": {
        // Ask for room for several pieces at once; all or none.
        const sizes = Array.isArray(got.sizes) ? got.sizes.slice(0, BATCH + 1) : [];
        if (!sizes.length || sizes.length > BATCH) return res.json({ error: `Send between 1 and ${BATCH} pieces at a time.` }, 400);
        if (!sizes.every((n) => Number.isInteger(n) && n > 0 && n <= PIECE_MAX)) return res.json({ error: "A piece is empty or larger than 64 MB." }, 400);
        const kind = KINDS.has(got.kind) ? got.kind : "files";
        await sweep(space, s3, db, get);
        const cap = await capOf(space, me, db);
        const asking = sizes.reduce((a, b) => a + b, 0);
        if (!(await takeRoom(space, asking, cap, db))) return res.json({ error: "There is not enough cloud space left on your plan.", cap, used: (await usedOf(space, db)).stored }, 507);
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
            stored.push(r.$id);
          } else if (size !== null) await closeOrForget(space, r, s3, db, get);
        }
        return res.json({ stored });
      }
      case "get": {
        const rows = (await mine(space, got.ids, db)).filter((r) => r.state === "stored");
        return res.json({ pieces: rows.map((r) => ({ id: r.$id, bytes: r.bytes, url: presign(s3, { method: "GET", key: `${space.prefix}${r.$id}` }) })) });
      }
      case "remove": {
        const rows = (await mine(space, got.ids, db)).filter((r) => r.state !== "closing");
        for (const r of rows) await closeOrForget(space, r, s3, db, get);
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
export async function removePersonSpace(me, asService, get = fetch, deps = null) {
  const { db, s3, Query: q } = deps ?? (await appwrite(asService));
  Query = q;
  const key = `u-${me.$id}`;
  if (s3) await removeFolder(s3, `u/${me.$id}/`, get);
  await db.deleteRows({ databaseId: DB, tableId: "objects", queries: [Query.equal("space", key)] });
  await db.deleteRow({ databaseId: DB, tableId: "spaces", rowId: key }).catch(() => null);
}
