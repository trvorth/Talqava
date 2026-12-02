// What someone signed in may ask of the service: a message to support, deleting their own account (src/local/account.ts),
// or cloud storage on Amazon S3 (storage.js; Appwrite Free allows two functions, so storage lives here).
// It also runs by itself: when a backup arrives or goes, to keep each account within its plan (keepToPlan), and
// when one arrives, to remove uploads that never finished, anyone's (clearUnfinished). On a paid Appwrite plan it can
// do that on a schedule as well.
//
// Who is asking is never taken from the request: it is whoever the sign-in Appwrite passes along (the JWT) belongs to.
// So the only account this can delete is the caller's own (the owner's decision, 29 November 2026). Backups are
// removed with the caller's own sign-in too. The key's permission over files is for those two alone.
import { Account, Client, ID, Messaging, Query, Storage, TablesDB, Users } from "node-appwrite";
import { removePersonSpace, storage as cloudStorage } from "./storage.js";

const DB = "talqava";
const BUCKET = "backups";
const TOPIC = "support";

/** What each plan may keep off-site. An account is on a plan when it has the plan's label, which only we can give it. */
export const PLANS = { free: { cap: 50_000_000, keep: 3 }, plus: { cap: 5_000_000_000, keep: 30 } };

const client = () => new Client().setEndpoint(process.env.APPWRITE_FUNCTION_API_ENDPOINT).setProject(process.env.APPWRITE_FUNCTION_PROJECT_ID);

export default async ({ req, res, log, error }) => {
  // A caller pretending to be an event or the clock gains nothing: both look everything up themselves and only apply the rules.
  if (req.headers["x-appwrite-event"]) {
    const done = await keepToPlan({ req, res, log, error });
    // Only when one arrives: removing one is an event too, and must not start this again.
    if (String(req.headers["x-appwrite-event"]).endsWith(".create")) await clearUnfinished({ req, res, error });
    return done;
  }
  if (req.headers["x-appwrite-trigger"] === "schedule") return clearUnfinished({ req, res, error });
  const jwt = req.headers["x-appwrite-user-jwt"];
  const signIn = () => res.json({ error: "Sign in to your Talqava account first, in Settings." }, 401);
  if (!jwt) return signIn();
  let got;
  try {
    got = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body ?? {};
  } catch {
    return res.json({ error: "That request could not be read." }, 400);
  }
  const asCaller = client().setJWT(jwt);
  const asService = client().setKey(req.headers["x-appwrite-key"]);
  let me;
  try {
    me = await new Account(asCaller).get();
  } catch {
    return signIn();
  }
  if (got.action === "delete-account") return deleteAccount({ res, error }, me, got, asCaller, asService);
  if (got.action === "storage") return cloudStorage({ res, error }, me, got, asService);
  return support({ res, log, error }, me, got, asService);
};

async function support({ res, log, error }, me, got, asService) {
  const message = String(got.message ?? "").trim();
  if (!message) return res.json({ error: "Write a message first." }, 400);
  if (message.length > 20000) return res.json({ error: "That message is too long. Keep it under 20,000 characters." }, 400);
  const subject = String(got.subject ?? "").trim().slice(0, 120);
  const appVersion = String(got.appVersion ?? "").slice(0, 20);
  // At most five messages an hour and twenty a day from one account, so nobody can flood the table or the inbox (F65).
  try {
    const since = (hours) => new Date(Date.now() - hours * 3_600_000).toISOString();
    const count = async (hours) => (await new TablesDB(asService).listRows({ databaseId: DB, tableId: "support", queries: [Query.equal("userId", me.$id), Query.greaterThan("$createdAt", since(hours)), Query.limit(25)] })).rows.length;
    if ((await count(1)) >= 5 || (await count(24)) >= 20) return res.json({ error: "You have sent several messages recently. We read every one; please wait a while before sending another." }, 429);
  } catch (err) {
    error(String(err?.message ?? err));
  }
  try {
    await new TablesDB(asService).createRow({ databaseId: DB, tableId: "support", rowId: ID.unique(), data: { userId: me.$id, email: me.email, subject, message, appVersion }, permissions: [] });
  } catch (err) {
    error(String(err?.message ?? err));
    return res.json({ error: "The message could not be sent just now. Try again later." }, 500);
  }
  try {
    await new Messaging(asService).createEmail({ messageId: ID.unique(), subject: `Support: ${subject || "a message from the app"}`, content: `From ${me.email} (Talqava ${appVersion || "unknown version"}):\n\n${message}`, topics: [TOPIC], replyToEmail: me.email });
  } catch (err) {
    // The message is kept either way; the team reads it in the console until email is set up.
    log(`Not emailed: ${String(err?.message ?? err)}`);
  }
  return res.json({ ok: true }, 201);
}

/** Backups first, the account last: if a step fails, the account is still there and the owner can try again. */
async function deleteAccount({ res, error }, me, got, asCaller, asService) {
  if (got.confirm !== "DELETE") return res.json({ error: "Type DELETE to delete your account." }, 400);
  try {
    // Only the person's own backups: a file someone else shared with every user is not theirs to delete, and must not
    // stop the deletion either (F45). The service looks through every file; each one owned by this person goes.
    const storage = new Storage(asService);
    const db = new TablesDB(asService);
    const mine = [];
    for (let cursor = null; ; ) {
      const { files } = await storage.listFiles({ bucketId: BUCKET, queries: [Query.limit(100), ...(cursor ? [Query.cursorAfter(cursor)] : [])] });
      mine.push(...files.filter((f) => ownerOf(f) === me.$id));
      if (files.length < 100) break;
      cursor = files.at(-1).$id;
    }
    for (const file of mine) await storage.deleteFile({ bucketId: BUCKET, fileId: file.$id });
    await db.deleteRows({ databaseId: DB, tableId: "backups", queries: [Query.equal("userId", me.$id)] });
    // Everything the person keeps on Amazon S3: their whole folder there, and its rows here.
    await removePersonSpace(me, asService);
    await db.deleteRows({ databaseId: DB, tableId: "support", queries: [Query.equal("userId", me.$id)] });
    // The records that the terms were agreed to are kept, but no longer filed under anyone.
    await db.updateRows({ databaseId: DB, tableId: "terms", data: { userId: null }, queries: [Query.equal("userId", me.$id)] });
    await new Users(asService).delete({ userId: me.$id });
  } catch (err) {
    error(String(err?.message ?? err));
    return res.json({ error: "Your account could not be fully deleted just now. Some of what is kept for it may already be gone; try again." }, 500);
  }
  return res.json({ ok: true });
}

/** Who a file belongs to: the one person its permissions name. The service lets people name only themselves. */
function ownerOf(file) {
  const named = new Set((file.$permissions ?? []).map((p) => /^read\("user:([A-Za-z0-9._-]+)"\)$/.exec(p)?.[1]).filter(Boolean));
  return named.size === 1 ? [...named][0] : null;
}

/** An account's plan, from its labels. Whoever has none is on the free one; with several, the roomiest counts. */
async function planOf(users, userId) {
  const user = await users.get({ userId }).catch((err) => {
    if (err?.code === 404) return null;
    throw err;
  });
  return (user?.labels ?? []).filter((l) => Object.hasOwn(PLANS, l)).map((l) => PLANS[l]).reduce((best, p) => (p.cap > best.cap ? p : best), PLANS.free);
}

/**
 * Runs when a backup arrives or goes. Notes it in the "backups" table under its owner, then removes what is over the
 * plan, oldest arrivals first. Anything unclear (the service not answering) removes nothing.
 */
async function keepToPlan({ req, res, log, error }) {
  const service = client().setKey(req.headers["x-appwrite-key"]);
  const storage = new Storage(service);
  const db = new TablesDB(service);
  const gone = (err) => {
    if (err?.code !== 404) throw err;
    return null;
  };
  const remove = (fileId) => storage.deleteFile({ bucketId: BUCKET, fileId }).catch(gone);
  const forget = (rowId) => db.deleteRow({ databaseId: DB, tableId: "backups", rowId }).catch(gone);
  try {
    const sent = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body ?? {};
    if (typeof sent.$id !== "string" || sent.bucketId !== BUCKET) return res.json({ skipped: true });
    const file = await storage.getFile({ bucketId: BUCKET, fileId: sent.$id }).catch(gone);
    if (!file) return (await forget(sent.$id), res.json({ forgotten: true }));
    if (file.chunksTotal && file.chunksUploaded !== file.chunksTotal) return res.json({ skipped: "not finished" });
    const owner = ownerOf(file);
    // A file that names no owner could not be counted against anyone's plan.
    if (!owner) return (log(`Removed ${file.$id}: it names no owner`), await remove(file.$id), res.json({ removed: 1 }));
    // A backup is its owner's alone: one that also lets anyone else read, change or delete it is removed (F45).
    if ((file.$permissions ?? []).some((p) => !p.endsWith(`("user:${owner}")`))) return (log(`Removed ${file.$id}: it was shared beyond its owner`), await remove(file.$id), res.json({ removed: 1 }));
    await db.upsertRow({ databaseId: DB, tableId: "backups", rowId: file.$id, data: { userId: owner, fileId: file.$id, bytes: file.sizeOriginal, receivedAt: file.$createdAt }, permissions: [] });
    const plan = await planOf(new Users(service), owner);
    const { rows } = await db.listRows({ databaseId: DB, tableId: "backups", queries: [Query.equal("userId", owner), Query.orderDesc("receivedAt"), Query.limit(500)] });
    let used = 0;
    let kept = 0;
    let removed = 0;
    for (const row of rows) {
      if (kept < plan.keep && used + row.bytes <= plan.cap) {
        kept += 1;
        used += row.bytes;
        continue;
      }
      await remove(row.fileId);
      await forget(row.$id);
      removed += 1;
    }
    return res.json({ kept, used, removed });
  } catch (err) {
    error(String(err?.message ?? err));
    return res.json({ error: "The backups could not be checked." }, 500);
  }
}

/**
 * Removes uploads that began over two hours ago and never finished (the app's slowest upload takes less than one), and
 * any account's unfinished uploads beyond its newest two, however new, so one account cannot hold many (F122).
 */
async function clearUnfinished({ req, res, error }) {
  const storage = new Storage(client().setKey(req.headers["x-appwrite-key"]));
  const ago = (hours) => new Date(Date.now() - hours * 3_600_000).toISOString();
  let removed = 0;
  try {
    const unfinished = [];
    for (let cursor = null; ; ) {
      const { files } = await storage.listFiles({ bucketId: BUCKET, queries: [Query.greaterThan("chunksTotal", 1), Query.greaterThan("$createdAt", ago(24 * 30)), Query.orderDesc("$createdAt"), Query.limit(100), ...(cursor ? [Query.cursorAfter(cursor)] : [])] });
      unfinished.push(...files.filter((f) => f.chunksUploaded < f.chunksTotal));
      if (files.length < 100) break;
      cursor = files.at(-1).$id;
    }
    const seen = new Map();
    const old = ago(2);
    const extra = unfinished.filter((f) => {
      const n = (seen.get(ownerOf(f) ?? "") ?? 0) + 1;
      seen.set(ownerOf(f) ?? "", n);
      return f.$createdAt < old || n > 2 || !ownerOf(f);
    });
    unfinished.length = 0;
    unfinished.push(...extra);
    // One that cannot be removed now is tried again next time; it does not hold up the others.
    for (const f of unfinished) await storage.deleteFile({ bucketId: BUCKET, fileId: f.$id }).then(() => removed++, (err) => error(String(err?.message ?? err)));
    return res.json({ removed });
  } catch (err) {
    error(String(err?.message ?? err));
    return res.json({ error: "Unfinished uploads could not be checked." }, 500);
  }
}
