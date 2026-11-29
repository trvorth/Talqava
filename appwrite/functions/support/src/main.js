// The signed-in owner's account services, in one Appwrite function (the free plan allows two; the other is "terms").
// Its ID is "support" for that reason. It does three jobs:
//
//   - a message to support ({ action: "support" }): filed under the account it came from, with that account's email
//     so the team can answer, readable only by the team, and emailed to the "support" topic once an email provider
//     is set up in Messaging;
//   - deleting the account ({ action: "delete-account" }): removes every off-site backup and its row, every support
//     message, unlinks the terms records, then deletes the user. The email is typed again in the app and checked here;
//   - after every file added to or removed from the backups bucket (an event, not a call): removes a file that is not
//     a Talqava backup, and keeps each account to its newest 3 backups within 50 MB.
//
// Only signed-in people may call it (execute: users); the app is src/local/account.ts.
import { Client, ID, Messaging, Query, Storage, TablesDB, Users } from "node-appwrite";

const DB = "talqava";
const BUCKET = "backups";
const KEEP = 3;
const CAP = 50_000_000;
const MAGIC = "TALQAVA-BACKUP-1\n";
const TOPIC = "support";

const clientFor = (req) => new Client().setEndpoint(process.env.APPWRITE_FUNCTION_API_ENDPOINT).setProject(process.env.APPWRITE_FUNCTION_PROJECT_ID).setKey(req.headers["x-appwrite-key"]);
const parse = (req) => {
  try {
    return typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body ?? {};
  } catch {
    return null;
  }
};

export default async (ctx) => {
  const { req, res } = ctx;
  if (req.headers["x-appwrite-event"]) return backupEvent(ctx);
  const got = parse(req);
  if (!got) return res.json({ error: "That request could not be read." }, 400);
  if (got.action === "support") return support(ctx, got);
  if (got.action === "delete-account") return deleteAccount(ctx, got);
  return res.json({ error: "Not found." }, 404);
};

async function support({ req, res, log, error }, got) {
  const userId = req.headers["x-appwrite-user-id"];
  if (!userId) return res.json({ error: "Sign in to your Talqava account first, in Settings." }, 401);
  const message = String(got.message ?? "").trim();
  if (!message) return res.json({ error: "Write a message first." }, 400);
  if (message.length > 20000) return res.json({ error: "That message is too long. Keep it under 20,000 characters." }, 400);
  const subject = String(got.subject ?? "").trim().slice(0, 120);
  const appVersion = String(got.appVersion ?? "").slice(0, 20);

  const client = clientFor(req);
  let email;
  try {
    email = (await new Users(client).get({ userId })).email;
    await new TablesDB(client).createRow({ databaseId: DB, tableId: "support", rowId: ID.unique(), data: { userId, email, subject, message, appVersion }, permissions: [] });
  } catch (err) {
    error(String(err?.message ?? err));
    return res.json({ error: "The message could not be sent just now. Try again later." }, 500);
  }
  try {
    await new Messaging(client).createEmail({ messageId: ID.unique(), subject: `Support: ${subject || "a message from the app"}`, content: `From ${email} (Talqava ${appVersion || "unknown version"}):\n\n${message}`, topics: [TOPIC], replyToEmail: email });
  } catch (err) {
    // The message is kept either way; the team reads it in the console until email is set up.
    log(`Not emailed: ${String(err?.message ?? err)}`);
  }
  return res.json({ ok: true }, 201);
}

/** Every row of a table for one account, a page at a time. */
async function rowsOf(db, tableId, userId) {
  const all = [];
  for (let cursor = null; ; ) {
    const page = await db.listRows({ databaseId: DB, tableId, queries: [Query.equal("userId", userId), Query.limit(100), ...(cursor ? [Query.cursorAfter(cursor)] : [])] });
    all.push(...page.rows);
    if (page.rows.length < 100) return all;
    cursor = page.rows.at(-1).$id;
  }
}

async function deleteAccount({ req, res, error }, got) {
  const userId = req.headers["x-appwrite-user-id"];
  if (!userId) return res.json({ error: "Sign in to your Talqava account first, in Settings." }, 401);
  const client = clientFor(req);
  const users = new Users(client);
  const db = new TablesDB(client);
  const storage = new Storage(client);
  try {
    const user = await users.get({ userId });
    if (String(got.confirm ?? "").trim().toLowerCase() !== user.email.toLowerCase()) return res.json({ error: "Type your account's email address to delete it." }, 400);
    for (const row of await rowsOf(db, "backups", userId)) {
      await storage.deleteFile({ bucketId: BUCKET, fileId: row.fileId }).catch(() => {});
      await db.deleteRow({ databaseId: DB, tableId: "backups", rowId: row.$id });
    }
    await db.deleteRows({ databaseId: DB, tableId: "support", queries: [Query.equal("userId", userId)] });
    await db.updateRows({ databaseId: DB, tableId: "terms", data: { userId: null }, queries: [Query.equal("userId", userId)] });
    await users.delete({ userId });
  } catch (err) {
    error(String(err?.message ?? err));
    return res.json({ error: "The account could not be deleted just now. Nothing on your computer changed; try again later." }, 500);
  }
  return res.json({ ok: true });
}

/** The account a file belongs to, from the permission the app gave it. */
const ownerOf = (file) => (file.$permissions ?? []).map((p) => /^read\("user:([A-Za-z0-9._-]+)"\)$/.exec(p)?.[1]).find(Boolean) ?? null;

async function backupEvent({ req, res, log, error }) {
  const sent = parse(req) ?? {};
  if (!sent.$id || sent.bucketId !== BUCKET) return res.json({ skipped: true });
  const endpoint = process.env.APPWRITE_FUNCTION_API_ENDPOINT;
  const project = process.env.APPWRITE_FUNCTION_PROJECT_ID;
  const key = req.headers["x-appwrite-key"];
  const client = clientFor(req);
  const storage = new Storage(client);
  const db = new TablesDB(client);
  // What the event says is only a hint: the file is looked up again, so a forged call can do no more than a real one.
  const file = await storage.getFile({ bucketId: BUCKET, fileId: sent.$id }).catch(() => null);
  if (!file) {
    // The backup was removed (by its owner, or by this function): its row goes too.
    await db.deleteRow({ databaseId: DB, tableId: "backups", rowId: sent.$id }).catch(() => {});
    return res.json({ forgotten: true });
  }
  if (file.chunksTotal && file.chunksUploaded !== file.chunksTotal) return res.json({ skipped: "not finished" });
  const remove = (reason) => (log(`Removed ${file.$id}: ${reason}`), storage.deleteFile({ bucketId: BUCKET, fileId: file.$id }).catch(() => {}));

  const owner = ownerOf(file);
  if (!owner) return (await remove("no owner"), res.json({ removed: true }));
  // Only the first bytes are needed to tell a Talqava backup.
  try {
    const head = await fetch(`${endpoint}/storage/buckets/${BUCKET}/files/${file.$id}/download`, { headers: { "x-appwrite-project": project, "x-appwrite-key": key, range: `bytes=0-${MAGIC.length - 1}` } });
    const start = Buffer.from(await head.arrayBuffer()).subarray(0, MAGIC.length).toString("latin1");
    if (start !== MAGIC) return (await remove("not a Talqava backup"), res.json({ removed: true }));
  } catch (err) {
    error(`Could not check ${file.$id}: ${String(err?.message ?? err)}`);
  }

  try {
    await db.upsertRow({ databaseId: DB, tableId: "backups", rowId: file.$id, data: { userId: owner, fileId: file.$id, bytes: file.sizeOriginal, receivedAt: file.$createdAt }, permissions: [] });
    const rows = (await db.listRows({ databaseId: DB, tableId: "backups", queries: [Query.equal("userId", owner), Query.orderDesc("receivedAt"), Query.limit(100)] })).rows;
    let used = 0;
    let kept = 0;
    for (const row of rows) {
      if (kept < KEEP && used + row.bytes <= CAP) {
        kept += 1;
        used += row.bytes;
        continue;
      }
      await storage.deleteFile({ bucketId: BUCKET, fileId: row.fileId }).catch(() => {});
      await db.deleteRow({ databaseId: DB, tableId: "backups", rowId: row.$id });
    }
    return res.json({ kept, used });
  } catch (err) {
    error(String(err?.message ?? err));
    return res.json({ error: "Could not trim backups." }, 500);
  }
}
