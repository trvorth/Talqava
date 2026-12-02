// The team: organizations, their members and groups.
//
// One section of the web server's answers, in a file of its own. It answers true when the request was its to
// answer, and false to let the server carry on.
import { HttpError } from "../refusals.ts";
import { setting } from "../../core/index.ts";
import { memory } from "../store.ts";
import { addPack, buildStructure } from "../marketplace.ts";
import { assignRule, requestRule, orgs } from "../orgs.ts";
import { orgMemory } from "../orgmemory.ts";
import { removeLibrary } from "../library.ts";
import { acceptSuggestion, suggestPositions } from "../suggest.ts";
import { accessGraph, accessGraphs } from "../access.ts";
import { marketAllowed } from "../guardrails.ts";
import { ASSIGN_RULES, INDUSTRIES, REQUEST_RULES, STRUCTURES, seatsFor } from "../structures.ts";
import { groupSpend } from "../spend.ts";
import { decide, listProposals } from "../proposals.ts";
import { exportOrg, importOrg } from "../portable.ts";
import { work } from "../work.ts";
// Still in server.ts, where the engine and the schedule book live.
import { chartSize, jobs, notApproved } from "../server.ts";
import type { Asked } from "./asked.ts";

// Organizations: bots in roles, with titles, departments and managers.
export async function orgsRoutes({ req, res, url, parts, route, body, send, attempt }: Asked): Promise<boolean> {
  const [, orgId, sub, memberId] = parts;
  if (route === "GET orgs" && !orgId) {
    const listed = orgs.list();
    // Each organization comes with the rule its structure sets; the structures themselves are sent once.
    return send(res, 200, { ...listed, orgs: listed.orgs.map((o) => ({ ...o, assignRule: assignRule(o), requestRule: requestRule(o), groupSpend: groupSpend(o.id), proposals: listProposals(o.id).filter((p) => p.status === "open") })),
      structures: STRUCTURES,
      assignRules: ASSIGN_RULES,
      requestRules: REQUEST_RULES,
      // For each kind of business, the agents each structure would seat, so the page can say what setting one up adds.
      industries: INDUSTRIES.map((i) => ({ id: i.id, name: i.name, examples: i.examples, recommended: i.recommended, why: i.why, seats: Object.fromEntries(STRUCTURES.map((x) => [x.id, seatsFor(x.id, i).map((seat) => seat.bot)])), sizes: Object.fromEntries(STRUCTURES.map((x) => [x.id, chartSize(seatsFor(x.id, i))])) })),
    });
  }
  // Every route under an organization's id is for one that exists: a made-up id never opens or creates its files (F52).
  if (orgId && orgId !== "import" && orgId !== "active" && !orgs.list().orgs.some((o) => o.id === orgId)) throw new HttpError(404, "There is no such organization.");
  // An organization as one readable file, and a file imported as a new organization.
  if (route === "POST orgs" && orgId === "import") return send(res, 200, await attempt(() => importOrg(body.text)));
  if (route === "GET orgs" && sub === "export") return send(res, 200, await attempt(() => exportOrg(orgId)));
  if (route === "POST orgs" && !orgId) return send(res, 200, await attempt(() => orgs.create(body.name, body.mission, body.structure)));
  if (route === "POST orgs" && sub === "build") return send(res, 200, await attempt(() => buildStructure(orgId, String(body.structure ?? ""), body.industry === undefined ? undefined : String(body.industry), body.exact !== false)));
  if (route === "POST orgs" && sub === "reset") {
    // Start over, at the owner's request: an empty chart, or an empty chart with the organization's example copied onto it.
    return send(res, 200, await attempt(() => {
      const org = orgs.list().orgs.find((o) => o.id === orgId);
      if (!org) throw new Error("No such organization.");
      orgs.clear(orgId);
      if (body.mode === "empty") return orgs.active();
      return buildStructure(orgId, org.structure);
    }));
  }
  // The app no longer redraws an owner's chart from a structure: lines are only ever drawn by the owner.
  if (route === "POST orgs" && sub === "arrange") throw new HttpError(410, "The chart is no longer redrawn from a structure. Drag positions to set who reports to whom.");
  if (route === "POST orgs" && sub === "suggest") return send(res, 200, await attempt(() => suggestPositions(orgId, body.mission, Number(body.limit) || 6)));
  if (route === "POST orgs" && sub === "accept") return send(res, 200, await attempt(() => acceptSuggestion(orgId, body)));
  // A ready-made team dropped where the owner put it: under a position, into a group, or under the owner.
  if (route === "POST orgs" && sub === "pack" && !marketAllowed(`team:${String(body.team ?? "")}`)) return send(res, 403, notApproved(`team:${String(body.team ?? "")}`));
  if (route === "POST orgs" && sub === "pack") return send(res, 200, await attempt(() => addPack(orgId, String(body.team ?? ""), { under: body.under, group: body.group })));
  // Positions the agents proposed, and the owner's answer to one.
  if (route === "GET orgs" && sub === "proposals") return send(res, 200, listProposals(orgId));
  // The access graph: what each agent, and the assistant, may read, change, hand work to and ask.
  if (route === "GET orgs" && sub === "access") {
    const org = orgs.list().orgs.find((o) => o.id === orgId);
    if (!org) throw new HttpError(404, "There is no such organization.");
    return send(res, 200, await attempt(() => (memberId ? accessGraph(org, decodeURIComponent(memberId)) : accessGraphs(org))));
  }
  if (route === "POST orgs" && sub === "proposals" && parts[3]) return send(res, 200, await attempt(() => decide(orgId, parts[3], body.decision, body.answer)));
  if (route === "PUT orgs" && sub === "chart") return send(res, 200, await attempt(() => orgs.replaceChart(orgId, body)));
  if (route === "POST orgs" && sub === "groups") return send(res, 200, await attempt(() => orgs.addGroup(orgId, body)));
  if (route === "PATCH orgs" && sub === "groups" && memberId) return send(res, 200, await attempt(() => orgs.updateGroup(orgId, memberId, body)));
  if (route === "DELETE orgs" && sub === "groups" && memberId) return send(res, 200, await attempt(() => orgs.removeGroup(orgId, memberId, url.searchParams.get("moveTo") ?? body.moveTo)));
  if (route === "POST orgs" && sub === "members" && memberId && parts[4] === "agent") {
    return send(res, 200, await attempt(async () => {
      const org = orgs.swapAgent(orgId, memberId, body.to);
      // A routine belongs to the position, not to the agent in it: it carries on with whoever fills the position now.
      const to = String(body.to ?? "");
      for (const job of await jobs.list()) if (job.owner === memberId && (job.org ?? orgId) === orgId && to) await jobs.edit(job.id, { owner: to, org: orgId });
      return org;
    }));
  }
  if (route === "GET orgs" && sub === "memory") return send(res, 200, orgMemory.list(orgId));
  if (route === "POST orgs" && sub === "memory") {
    return send(res, 200, await attempt(() => {
      const shelf = body.shelf === "dept" || body.shelf === "agent" ? body.shelf : "org";
      return orgMemory.add({ org: orgId, shelf, key: String(body.key ?? ""), text: body.text, by: "You" });
    }));
  }
  if (route === "PATCH orgs" && sub === "memory" && memberId) return send(res, 200, await attempt(() => orgMemory.update(orgId, memberId, body.text)));
  if (route === "DELETE orgs" && sub === "memory" && memberId) return send(res, 200, await attempt(() => (orgMemory.remove(orgId, memberId), { ok: true })));
  if (route === "PATCH orgs" && orgId && !sub) {
    return send(res, 200, await attempt(() => {
      if (body.active) orgs.setActive(orgId);
      return orgs.update(orgId, { name: body.name, mission: body.mission, structure: body.structure, philosophy: body.philosophy, assign: body.assign, industry: body.industry, approvalLimit: body.approvalLimit });
    }));
  }
  if (route === "DELETE orgs" && orgId && !sub) return send(res, 200, await attempt(() => (orgs.remove(orgId), orgMemory.purge(orgId), removeLibrary(orgId), { ok: true })));
  if (route === "PUT orgs" && sub === "members") return send(res, 200, await attempt(() => orgs.setMember(orgId, body)));
  if (route === "DELETE orgs" && sub === "members" && memberId) return send(res, 200, await attempt(() => orgs.removeMember(orgId, memberId)));
  if (route === "DELETE orgs" && sub === "teams" && memberId) return send(res, 200, await attempt(() => orgs.removeTeam(orgId, memberId)));
  return false;
}
