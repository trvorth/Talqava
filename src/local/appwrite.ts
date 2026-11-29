// Talqava's accounts service: an Appwrite project, set up from the files in appwrite/.
//
// The optional account (account.ts) and the record that the terms were agreed to (terms.ts) both go here. This file
// holds only where the service is and how a request to it is addressed; what is sent is decided by those two files.
// TALQAVA_ACCOUNT_URL and TALQAVA_ACCOUNT_PROJECT point at another Appwrite set up the same way.
import { setting } from "../core/index.ts";

type Fetch = typeof fetch;

/** Talqava's own accounts service: an Appwrite Cloud project in New York. Its ID is public, like the address. */
export const DEFAULT_URL = "https://nyc.cloud.appwrite.io/v1";
export const DEFAULT_PROJECT = "6b0c9eb9003662dc21cf";

export const ACCOUNT_URL = () => (setting("ACCOUNT_URL") || DEFAULT_URL).replace(/\/+$/, "");
export const ACCOUNT_PROJECT = () => setting("ACCOUNT_PROJECT") || DEFAULT_PROJECT;
export const accountsOff = () => ACCOUNT_URL() === "off" || !/^https?:\/\//.test(ACCOUNT_URL());

/** The cookie Appwrite keeps a session in. The app keeps its value in the settings and sends it back itself. */
export const sessionCookie = () => `a_session_${ACCOUNT_PROJECT()}`;

/** The headers every request carries, and the owner's session when there is one. */
export function serviceHeaders(project: string, session?: string): Record<string, string> {
  const headers: Record<string, string> = { accept: "application/json", "x-appwrite-project": project };
  if (session) {
    const name = `a_session_${project}`;
    headers.cookie = `${name}=${encodeURIComponent(session)}`;
    headers["x-fallback-cookies"] = JSON.stringify({ [name]: session });
  }
  return headers;
}

/** Runs one of the service's functions and waits for its answer. Throws only when the service cannot be reached. */
export async function runServiceFunction(base: string, project: string, id: string, body: unknown, opts: { session?: string; timeout?: number } = {}, get: Fetch = fetch) {
  const res = await get(`${base.replace(/\/+$/, "")}/functions/${id}/executions`, {
    method: "POST",
    headers: { ...serviceHeaders(project, opts.session), "content-type": "application/json" },
    body: JSON.stringify({ body: JSON.stringify(body), async: false, method: "POST", path: "/" }),
    signal: AbortSignal.timeout(opts.timeout ?? 20_000),
    redirect: "error",
  });
  const ran = res.ok ? ((await res.json().catch(() => null)) as { status?: string; responseStatusCode?: number; responseBody?: string } | null) : null;
  let said: { error?: string } | null = null;
  try {
    said = JSON.parse(ran?.responseBody ?? "") as { error?: string };
  } catch {}
  return { reached: res.status, ok: Boolean(ran && ran.status === "completed" && (ran.responseStatusCode ?? 500) < 300), error: said?.error, response: res };
}
