// Amazon S3, by plain signed web addresses (AWS Signature Version 4, query-string form). No AWS SDK: this file is
// the whole of what the function needs, so it stays small and easy to check.
//
// The key that signs lives only in this function's settings (AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY). It can reach
// one bucket only (aws/storage-policy.json). The app never sees it: it gets single-use addresses that work for one
// object, for 15 minutes, and for an upload at one exact size.
import crypto from "node:crypto";

const hmac = (key, text) => crypto.createHmac("sha256", key).update(text, "utf8").digest();
const sha256 = (text) => crypto.createHash("sha256").update(text, "utf8").digest("hex");
/** Percent-encoding as AWS wants it: everything but A-Z a-z 0-9 - _ . ~ (and "/" in paths). */
const enc = (s, slash = false) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`).replace(slash ? /%2F/g : /$^/, "/");

/** The bucket and key from the function's settings. Missing settings mean storage is not set up yet. */
export function s3Settings(env = process.env) {
  const bucket = env.TALQAVA_S3_BUCKET;
  const region = env.TALQAVA_S3_REGION || "us-east-2";
  const accessKeyId = env.AWS_ACCESS_KEY_ID;
  const secretAccessKey = env.AWS_SECRET_ACCESS_KEY;
  if (!bucket || !accessKeyId || !secretAccessKey) return null;
  return { bucket, region, accessKeyId, secretAccessKey, host: env.TALQAVA_S3_HOST || `${bucket}.s3.${region}.amazonaws.com` };
}

/**
 * A presigned address. `key` is the object's name in the bucket ("" for the bucket itself), `query` any extra query
 * parameters (they are signed too), `headers` any headers the caller must send exactly (e.g. content-length).
 */
export function presign(s3, { method, key = "", query = {}, headers = {}, expires = 900, now = new Date() }) {
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const day = stamp.slice(0, 8);
  const scope = `${day}/${s3.region}/s3/aws4_request`;
  const signed = { host: s3.host, ...Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v).trim()])) };
  const names = Object.keys(signed).sort();
  const params = {
    ...query,
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${s3.accessKeyId}/${scope}`,
    "X-Amz-Date": stamp,
    "X-Amz-Expires": String(expires),
    "X-Amz-SignedHeaders": names.join(";"),
  };
  const qs = Object.keys(params)
    .sort()
    .map((k) => `${enc(k)}=${enc(String(params[k]))}`)
    .join("&");
  const path = `/${enc(key, true)}`;
  const request = [method, path, qs, names.map((n) => `${n}:${signed[n]}\n`).join(""), names.join(";"), "UNSIGNED-PAYLOAD"].join("\n");
  const toSign = ["AWS4-HMAC-SHA256", stamp, scope, sha256(request)].join("\n");
  const k = hmac(hmac(hmac(hmac(`AWS4${s3.secretAccessKey}`, day), s3.region), "s3"), "aws4_request");
  const signature = crypto.createHmac("sha256", k).update(toSign, "utf8").digest("hex");
  return `https://${s3.host}${path}?${qs}&X-Amz-Signature=${signature}`;
}

/** Calls S3 from the function itself, by a presigned address that is used at once. */
async function call(s3, opts, get = fetch) {
  const res = await get(presign(s3, { ...opts, expires: 60 }), { method: opts.method, signal: AbortSignal.timeout(10_000) });
  return res;
}

/** The size of a stored object, or null when there is none. */
export async function sizeOf(s3, key, get) {
  const res = await call(s3, { method: "HEAD", key }, get);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`S3 answered ${res.status} when checking an object`);
  return Number(res.headers.get("content-length"));
}

export async function removeObject(s3, key, get) {
  const res = await call(s3, { method: "DELETE", key }, get);
  if (!res.ok && res.status !== 404) throw new Error(`S3 answered ${res.status} when removing an object`);
}

/** Every object name under a folder, a page at a time. */
export async function listKeys(s3, prefix, get) {
  const keys = [];
  for (let token = null; ; ) {
    const query = { "list-type": "2", prefix, "max-keys": "1000", ...(token ? { "continuation-token": token } : {}) };
    const res = await call(s3, { method: "GET", query }, get);
    if (!res.ok) throw new Error(`S3 answered ${res.status} when listing objects`);
    const xml = await res.text();
    for (const m of xml.matchAll(/<Key>([^<]+)<\/Key>/g)) keys.push(m[1].replace(/&amp;/g, "&"));
    token = /<IsTruncated>true<\/IsTruncated>/.test(xml) ? /<NextContinuationToken>([^<]+)<\/NextContinuationToken>/.exec(xml)?.[1] ?? null : null;
    if (!token) return keys;
  }
}

/** Removes a whole folder: used when an account is deleted. */
export async function removeFolder(s3, prefix, get) {
  if (!/^[uo]\/[A-Za-z0-9._-]+\/$/.test(prefix)) throw new Error("Only a person's or an organization's own folder can be removed");
  const keys = await listKeys(s3, prefix, get);
  for (const key of keys) await removeObject(s3, key, get);
  return keys.length;
}
