// Contacts: people and companies, the first shared records.
//
// One section of the web server's answers, in a file of its own. It answers true when the request was its to
// answer, and false to let the server carry on.
import { contacts } from "../contacts.ts";
import { orgs } from "../orgs.ts";
import { people } from "../people.ts";
import type { Asked } from "./asked.ts";

// ---------- Contacts: people and companies, the first shared records ----------
export async function contactsRoutes({ req, res, url, parts, route, body, send, attempt }: Asked): Promise<boolean> {
  const org = orgs.active();
  const [, kind, id, sub] = parts;
  if (route === "GET contacts" && !kind) return send(res, 200, await attempt(() => ({ people: contacts.people(org, url.searchParams.get("q") ?? ""), companies: contacts.companies(org) })));
  if (route === "POST contacts" && kind === "import") return send(res, 200, await attempt(() => contacts.importCsv(org, body.csv)));
  if (kind === "people") {
    if (route === "POST contacts" && !id) return send(res, 200, await attempt(() => contacts.addPerson(org, body)));
    if (route === "GET contacts" && id) return send(res, 200, await attempt(() => contacts.person(org, id)));
    if (route === "PATCH contacts" && id) return send(res, 200, await attempt(() => contacts.updatePerson(org, id, body)));
    if (route === "DELETE contacts" && id) return send(res, 200, await attempt(() => (contacts.removePerson(org, id), { ok: true })));
    if (route === "POST contacts" && id && sub === "notes") return send(res, 200, await attempt(() => contacts.addNote(org, id, body.text)));
  }
  if (kind === "companies" && id) {
    if (route === "PATCH contacts") return send(res, 200, await attempt(() => contacts.updateCompany(org, id, body as Record<string, unknown>)));
    if (route === "DELETE contacts") return send(res, 200, await attempt(() => (contacts.removeCompany(org, id), { ok: true })));
  }
  return false;
}
