// What someone signed in may ask of the service: a message to support, or deleting their own account (src/local/account.ts).
//
// Who is asking is never taken from the request: it is whoever the sign-in Appwrite passes along (the JWT) belongs to.
// So the only account this can delete is the caller's own (the owner's decision, 29 November 2026). Backups are
// removed with the caller's own sign-in too, so this function's key needs no permission over files.
import { Account, Client, ID, Messaging, Query, Storage, TablesDB, Users } from "node-appwrite";

const DB = "talqava";
const BUCKET = "backups";
const TOPIC = "support";

const client = () => new Client().setEndpoint(process.env.APPWRITE_FUNCTION_API_ENDPOINT).setProject(process.env.APPWRITE_FUNCTION_PROJECT_ID);

export default async ({ req, res, log, error }) => {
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
  return support({ res, log, error }, me, got, asService);
};

async function support({ res, log, error }, me, got, asService) {
  const message = String(got.message ?? "").trim();
  if (!message) return res.json({ error: "Write a message first." }, 400);
  if (message.length > 20000) return res.json({ error: "That message is too long. Keep it under 20,000 characters." }, 400);
  const subject = String(got.subject ?? "").trim().slice(0, 120);
  const appVersion = String(got.appVersion ?? "").slice(0, 20);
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
    const storage = new Storage(asCaller);
    const db = new TablesDB(asService);
    for (;;) {
      const { files } = await storage.listFiles({ bucketId: BUCKET, queries: [Query.limit(100)] });
      if (!files.length) break;
      for (const file of files) await storage.deleteFile({ bucketId: BUCKET, fileId: file.$id });
    }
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
