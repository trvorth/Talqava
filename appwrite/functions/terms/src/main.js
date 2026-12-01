// The record that the Terms of Use were agreed to, sent by the app (src/local/terms.ts).
//
// Anyone may call it: the record holds no name, email or content, only a random number for the copy of Talqava, the
// date on the terms, when they were agreed to and the app's version. When the caller is signed in to a Talqava
// account, every record from that copy of Talqava is filed under the account.
import crypto from "node:crypto";
import { Client, Query, TablesDB } from "node-appwrite";

const DB = "talqava";
const TABLE = "terms";

const clean = (v, max, pattern) => (typeof v === "string" && v.length <= max && pattern.test(v) ? v : null);

export default async ({ req, res, error }) => {
  let got;
  try {
    got = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body ?? {};
  } catch {
    return res.json({ error: "That record could not be read." }, 400);
  }
  const record = {
    installId: clean(got.installId, 36, /^[0-9a-f-]{36}$/),
    termsEffective: clean(got.termsEffective, 40, /^[0-9A-Za-z ]+$/),
    agreedAt: clean(got.agreedAt, 40, /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/),
    appVersion: clean(got.appVersion ?? "", 20, /^[0-9A-Za-z.+-]*$/) ?? "",
  };
  if (!record.installId || !record.termsEffective || !record.agreedAt) return res.json({ error: "That record is missing something." }, 400);
  const userId = clean(req.headers["x-appwrite-user-id"] ?? "", 36, /^[A-Za-z0-9._-]*$/) || null;

  const client = new Client().setEndpoint(process.env.APPWRITE_FUNCTION_API_ENDPOINT).setProject(process.env.APPWRITE_FUNCTION_PROJECT_ID).setKey(req.headers["x-appwrite-key"]);
  const db = new TablesDB(client);
  // The same agreement sent twice is one row.
  const rowId = crypto.createHash("sha256").update(`${record.installId}|${record.termsEffective}|${record.agreedAt}`).digest("hex").slice(0, 36);
  try {
    await db.upsertRow({ databaseId: DB, tableId: TABLE, rowId, data: { ...record, ...(userId ? { userId } : {}) }, permissions: [] });
    if (userId) await db.updateRows({ databaseId: DB, tableId: TABLE, data: { userId }, queries: [Query.equal("installId", record.installId)] });
  } catch (err) {
    error(String(err?.message ?? err));
    return res.json({ error: "The record could not be kept just now." }, 500);
  }
  return res.json({ ok: true }, 201);
};
