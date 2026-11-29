// A message to Talqava's support, written from Settings by someone signed in (src/local/account.ts).
//
// It is filed under the account it came from, with that account's email so the team can answer, and readable only by
// the team. When an email provider is set up in Messaging, the team's "support" topic is emailed a copy.
import { Client, ID, Messaging, TablesDB, Users } from "node-appwrite";

const DB = "talqava";
const TABLE = "support";
const TOPIC = "support";

export default async ({ req, res, log, error }) => {
  const userId = req.headers["x-appwrite-user-id"];
  if (!userId) return res.json({ error: "Sign in to your Talqava account first, in Settings." }, 401);
  let got;
  try {
    got = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body ?? {};
  } catch {
    return res.json({ error: "That message could not be read." }, 400);
  }
  const message = String(got.message ?? "").trim();
  if (!message) return res.json({ error: "Write a message first." }, 400);
  if (message.length > 20000) return res.json({ error: "That message is too long. Keep it under 20,000 characters." }, 400);
  const subject = String(got.subject ?? "").trim().slice(0, 120);
  const appVersion = String(got.appVersion ?? "").slice(0, 20);

  const client = new Client().setEndpoint(process.env.APPWRITE_FUNCTION_API_ENDPOINT).setProject(process.env.APPWRITE_FUNCTION_PROJECT_ID).setKey(req.headers["x-appwrite-key"]);
  let email;
  try {
    email = (await new Users(client).get({ userId })).email;
    await new TablesDB(client).createRow({ databaseId: DB, tableId: TABLE, rowId: ID.unique(), data: { userId, email, subject, message, appVersion }, permissions: [] });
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
};
