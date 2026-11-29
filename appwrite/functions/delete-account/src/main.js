// Deletes the caller's Talqava account and everything kept for it (src/local/account.ts, Settings › Delete my account).
//
// The account's email is typed again in the app as a check, and checked again here. Removed: every off-site backup
// and its row, every support message, then the account itself with its sessions and preferences. Records that the
// terms were agreed to are kept, as the Privacy Policy says, but no longer filed under anyone.
import { Client, Query, Storage, TablesDB, Users } from "node-appwrite";

const DB = "talqava";
const BUCKET = "backups";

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

export default async ({ req, res, error }) => {
  const userId = req.headers["x-appwrite-user-id"];
  if (!userId) return res.json({ error: "Sign in to your Talqava account first, in Settings." }, 401);
  let got;
  try {
    got = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body ?? {};
  } catch {
    got = {};
  }
  const client = new Client().setEndpoint(process.env.APPWRITE_FUNCTION_API_ENDPOINT).setProject(process.env.APPWRITE_FUNCTION_PROJECT_ID).setKey(req.headers["x-appwrite-key"]);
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
};
