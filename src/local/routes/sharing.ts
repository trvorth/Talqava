// Shared organizations: keys on this computer, sharing the active organization, its people and its recovery (see
// cloud/link.ts).
//
// One section of the web server's answers, in a file of its own. It answers true when the request was its to
// answer, and false to let the server carry on.
import { HttpError } from "../refusals.ts";
import { orgs } from "../orgs.ts";
import { changeRole, handOrganizationTo, invitePerson, joinOrganization, newRecoveryKit, recoverOrganization, removePerson, resetKeys, setTalqavaRecovery, setUpKeys, shareOrganization, sharingState, syncOrganization, unlink, unlockKeys } from "../cloud/link.ts";
import type { Asked } from "./asked.ts";

export async function sharingRoutes({ req, res, parts, body, send, attempt }: Asked): Promise<boolean> {
  const [, what, id, act] = parts;
  const m = req.method ?? "GET";
  const org = () => orgs.active().id;
  if (m === "GET" && !what) return send(res, 200, await attempt(() => sharingState()));
  if (what === "keys" && m === "POST") {
    if (id === "set-up") return send(res, 200, await attempt(() => setUpKeys(String(body.passphrase ?? ""))));
    if (id === "unlock") return send(res, 200, await attempt(() => unlockKeys(String(body.passphrase ?? ""))));
    if (id === "reset") {
      if (body.confirm !== "RESET") throw new HttpError(400, "Type RESET to make new keys.");
      return send(res, 200, await attempt(() => resetKeys(String(body.passphrase ?? ""))));
    }
  }
  if (m === "POST" && what === "share") return send(res, 200, await attempt(() => shareOrganization(org(), { recovery: body.recovery !== false })));
  if (m === "POST" && what === "sync") return send(res, 200, await attempt(() => syncOrganization(org())));
  if (m === "POST" && what === "join" && id) return send(res, 200, await attempt(() => joinOrganization(id)));
  if (m === "POST" && what === "unlink") return send(res, 200, (unlink(org()), { ok: true }));
  if (what === "people") {
    if (m === "POST" && !id) return send(res, 200, await attempt(() => invitePerson(org(), body.email, body.role)));
    if (m === "PUT" && id && act === "role") return send(res, 200, await attempt(async () => (await changeRole(org(), id, body.role), { ok: true })));
    if (m === "POST" && id && act === "hand-over") return send(res, 200, await attempt(async () => (await handOrganizationTo(org(), id), { ok: true })));
    if (m === "DELETE" && id) return send(res, 200, await attempt(async () => (await removePerson(org(), id), { ok: true })));
  }
  if (m === "POST" && what === "recovery-kit") return send(res, 200, await attempt(() => newRecoveryKit(org())));
  if (m === "POST" && what === "recover") return send(res, 200, await attempt(() => recoverOrganization(org(), body.code)));
  if (m === "PUT" && what === "talqava-recovery") return send(res, 200, await attempt(async () => (await setTalqavaRecovery(org(), body.on), { ok: true })));
  throw new HttpError(404, "Not found.");
}
