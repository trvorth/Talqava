// The optional Talqava account: signing in by emailed code, off-site backups and writing to support (see account.ts).
//
// One section of the web server's answers, in a file of its own. It answers true when the request was its to
// answer, and false to let the server carry on.
import { HttpError } from "../refusals.ts";
import { audit } from "../audit.ts";
import { accountDetails, accountState, cancelSignIn, checkSignIn, deleteAccount, fetchBackup, offsiteBackups, removeOffsiteBackup, renameAccount, sendBackup, setOffsite, signOut, startSignIn, writeToSupport } from "../account.ts";
import type { Asked } from "./asked.ts";

export { nightly } from "../account.ts";
// Sharing organizations needs the account, so its answers are reached through here (see sharing.ts).
export { sharingRoutes } from "./sharing.ts";

export async function accountRoutes({ req, res, parts, body, send, attempt }: Asked): Promise<boolean> {
  const [, what, id, act] = parts;
  const m = req.method ?? "GET";
  // account.ts writes its own entries in the Activity log; the waiting sign-in is asked after every few seconds.
  (req as { skipAudit?: boolean }).skipAudit = true;
  // The changes account.ts does not record itself are recorded here once they work (F103). "owner" names the signed-in
  // person when people are set up.
  const logged = async <T>(action: string, fn: () => T | Promise<T>, detail?: string) => {
    const out = await fn();
    audit({ actor: "owner", actorName: "You", kind: "security", action, ...(detail ? { detail } : {}) });
    return out;
  };
  if (m === "GET" && !what) return send(res, 200, accountState());
  if (m === "GET" && what === "details") return send(res, 200, await attempt(() => accountDetails()));
  if (m === "POST" && what === "sign-in" && !id) return send(res, 200, await attempt(() => logged("Asked for a sign-in code for the Talqava account", () => startSignIn(body.email))));
  if (m === "POST" && what === "sign-in" && id === "check") return send(res, 200, await attempt(() => checkSignIn(body.code)));
  if (m === "POST" && what === "sign-in" && id === "cancel") return send(res, 200, cancelSignIn());
  if (m === "POST" && what === "sign-out") return send(res, 200, await attempt(() => signOut()));
  if (m === "PATCH" && !what) return send(res, 200, await attempt(() => logged("Renamed the Talqava account", () => renameAccount(body.name))));
  if (m === "POST" && what === "delete") return send(res, 200, await attempt(() => deleteAccount(body.confirm)));
  if (m === "PUT" && what === "offsite") return send(res, 200, await attempt(() => logged(body.on ? "Turned off-site backups on" : "Turned off-site backups off", () => setOffsite(body.on))));
  if (what === "backups") {
    if (m === "GET" && !id) return send(res, 200, await attempt(() => offsiteBackups()));
    if (m === "POST" && !id) return send(res, 200, await attempt(() => sendBackup(body.name)));
    if (m === "POST" && id && act === "fetch") return send(res, 200, await attempt(() => fetchBackup(id)));
    if (m === "DELETE" && id) return send(res, 200, await attempt(() => logged("Deleted an off-site backup", () => removeOffsiteBackup(id), id)));
  }
  if (m === "POST" && what === "support") return send(res, 200, await attempt(() => logged("Wrote to Talqava support", () => writeToSupport(body))));
  throw new HttpError(404, "Not found.");
}
