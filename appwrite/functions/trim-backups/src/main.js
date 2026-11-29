// Runs after every file is added to or removed from the backups bucket. It keeps the rules the app is not trusted to keep: a file that
// is not a Talqava backup is removed, and each account keeps only its newest 3 backups that fit in 50 MB.
//
// Uploads come straight from the app (src/local/account.ts), readable and removable only by their owner. This
// function notes each one in the "backups" table under its owner, which is how an account's files are found again
// here and when the account is deleted.
import { Client, Query, Storage, TablesDB } from "node-appwrite";

const DB = "talqava";
const TABLE = "backups";
const BUCKET = "backups";
const KEEP = 3;
const CAP = 50_000_000;
const MAGIC = "TALQAVA-BACKUP-1\n";

/** The account a file belongs to, from the permission the app gave it. */
const ownerOf = (file) => (file.$permissions ?? []).map((p) => /^read\("user:([A-Za-z0-9._-]+)"\)$/.exec(p)?.[1]).find(Boolean) ?? null;

export default async ({ req, res, log, error }) => {
  const file = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body ?? {};
  if (!file.$id || file.bucketId !== BUCKET) return res.json({ skipped: true });
  if (file.chunksTotal && file.chunksUploaded !== file.chunksTotal) return res.json({ skipped: "not finished" });
  const endpoint = process.env.APPWRITE_FUNCTION_API_ENDPOINT;
  const project = process.env.APPWRITE_FUNCTION_PROJECT_ID;
  const key = req.headers["x-appwrite-key"];
  const client = new Client().setEndpoint(endpoint).setProject(project).setKey(key);
  const storage = new Storage(client);
  const db = new TablesDB(client);
  // A backup removed (by its owner, or by this function): its row goes too.
  if (String(req.headers["x-appwrite-event"] ?? "").endsWith(".delete")) {
    await db.deleteRow({ databaseId: DB, tableId: TABLE, rowId: file.$id }).catch(() => {});
    return res.json({ forgotten: true });
  }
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
    await db.upsertRow({ databaseId: DB, tableId: TABLE, rowId: file.$id, data: { userId: owner, fileId: file.$id, bytes: file.sizeOriginal, receivedAt: file.$createdAt }, permissions: [] });
    const rows = (await db.listRows({ databaseId: DB, tableId: TABLE, queries: [Query.equal("userId", owner), Query.orderDesc("receivedAt"), Query.limit(100)] })).rows;
    let used = 0;
    let kept = 0;
    for (const row of rows) {
      if (kept < KEEP && used + row.bytes <= CAP) {
        kept += 1;
        used += row.bytes;
        continue;
      }
      await storage.deleteFile({ bucketId: BUCKET, fileId: row.fileId }).catch(() => {});
      await db.deleteRow({ databaseId: DB, tableId: TABLE, rowId: row.$id });
    }
    return res.json({ kept, used });
  } catch (err) {
    error(String(err?.message ?? err));
    return res.json({ error: "Could not trim backups." }, 500);
  }
};
