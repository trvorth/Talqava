// Add someone and the catalogue: ready-made agents, teams and kits.
//
// One section of the web server's answers, in a file of its own. It answers true when the request was its to
// answer, and false to let the server carry on.
import { HttpError, refused } from "../refusals.ts";
import { loadCrew } from "../crew.ts";
import { addMarketBot, addTeam, installStatus, loadMarketplace, loadTeams, previewMarketBot, previewTeam, undoMarketUpdate, updateMarketBot } from "../marketplace.ts";
import { orgs } from "../orgs.ts";
import { addFromCatalogue, addedAs, catalogueList, previewCatalogue } from "../catalogue.ts";
import { listOfficeTemplates } from "../office-templates.ts";
import { marketAllowed } from "../guardrails.ts";
import { changes } from "../twoadmins.ts";
import { installKit, listKits, previewKit, runPlaybook, undoKit } from "../kits.ts";
import { workspace } from "../workspace.ts";
// Still in server.ts, where the engine and the schedule book live.
import { botModel, jobs, notApproved } from "../server.ts";
import type { Asked } from "./asked.ts";

export async function marketplaceRoutes({ req, res, url, parts, route, body, send, attempt }: Asked): Promise<boolean> {
  // The public catalogue: agents other people shared, tested there before listing. Fetched from GitHub only when
  // the owner asks to see it; each agent's file is checked again here before it is shown in full or added.
  if (parts[1] === "catalogue") {
    const listing = parts[2] && parts[3] ? `${parts[2]}/${parts[3]}` : "";
    const plainly = async <T>(fn: () => Promise<T>): Promise<T> => {
      try {
        return await fn();
      } catch (err) {
        throw refused(err);
      }
    };
    if (req.method === "GET" && !parts[2]) {
      const list = await plainly(() => catalogueList(url.searchParams.get("again") === "1"));
      return send(res, 200, { ...list, listings: list.listings.map((l) => ({ ...l, onTeam: addedAs(l.id) })) });
    }
    if (req.method === "GET" && listing && parts[4] === "preview") return send(res, 200, await plainly(() => previewCatalogue(listing)));
    if (req.method === "POST" && listing && parts[4] === "add") {
      if (!marketAllowed(`catalogue:${listing}`)) return send(res, 403, notApproved(`catalogue:${listing}`));
      const { bot, already } = await plainly(() => addFromCatalogue(listing));
      return send(res, 200, { ...bot, already, modelInfo: botModel(bot) });
    }
    return false;
  }
  // Ready-made bots to add to the team. The instructions of each are shown in full before it is added.
  if (req.method === "GET" && !parts[1]) {
    const market = loadMarketplace();
    const crew = loadCrew().bots;
    const bots = market.bots.map((entry) => {
      const install = installStatus(entry, crew.find((b) => b.id === entry.bot.id));
      return { ...entry.bot, listing: entry.listing, added: install.state !== "available", install };
    });
    let packs: ReturnType<typeof workspace.packs> = [];
    try {
      packs = workspace.packs(orgs.active());
    } catch {
      packs = [];
    }
    let kits: ReturnType<typeof listKits> = [];
    try {
      kits = listKits(orgs.active());
    } catch {
      kits = [];
    }
    return send(res, 200, { bots, teams: loadTeams(), packs, kits, officeTemplates: listOfficeTemplates(), problems: market.problems, updates: bots.filter((b) => b.install.state === "update").length });
  }
  const plainly = <T>(fn: () => T): T => {
    try {
      return fn();
    } catch (err) {
      throw refused(err);
    }
  };
  // Company templates and playbooks: preview, install, undo, and (for a playbook) run it now.
  if (parts[1] === "kits" && parts[2]) {
    const org = orgs.active();
    const attempt = async <T>(fn: () => T | Promise<T>): Promise<T> => {
      try {
        return await fn();
      } catch (err) {
        throw refused(err);
      }
    };
    if (req.method === "GET" && parts[3] === "preview") return send(res, 200, plainly(() => previewKit(org, parts[2])));
    if (req.method === "POST" && parts[3] === "install") {
      if (!marketAllowed(`kit:${parts[2]}`)) return send(res, 403, notApproved(`kit:${parts[2]}`));
      return send(res, 200, await attempt(async () => { return installKit(org.id, parts[2], jobs); }));
    }
    if (req.method === "POST" && parts[3] === "undo") return send(res, 200, await attempt(() => undoKit(org.id, parts[2], jobs)));
    if (req.method === "POST" && parts[3] === "run") return send(res, 200, await attempt(async () => runPlaybook(org.id, parts[2])));
  }
  // A page pack: its pages are added to the workspace under one page, which can be deleted again to undo it.
  if (req.method === "POST" && parts[1] === "packs" && parts[3] === "add") return send(res, 200, plainly(() => workspace.addTemplate(orgs.active(), parts[2])));
  // Before you install: what adding an agent or a team would do, in plain terms. Nothing changes.
  if (req.method === "GET" && parts[1] === "teams" && parts[3] === "preview") return send(res, 200, plainly(() => previewTeam(parts[2])));
  if (req.method === "GET" && parts[2] === "preview") return send(res, 200, plainly(() => previewMarketBot(parts[1])));
  if (req.method === "POST" && parts[2] === "update") return send(res, 200, plainly(() => updateMarketBot(parts[1])));
  if (req.method === "POST" && parts[2] === "undo-update") return send(res, 200, plainly(() => undoMarketUpdate(parts[1])));
  if (req.method === "POST" && parts[1] === "teams" && parts[3] === "add") {
    if (!marketAllowed(`team:${parts[2]}`)) return send(res, 403, notApproved(`team:${parts[2]}`));
    try {
      return send(res, 200, { added: addTeam(parts[2]).map((b) => b.id) });
    } catch (err) {
      throw new HttpError(404, (err as Error).message);
    }
  }
  if (req.method === "POST" && parts[2] === "add") {
    if (!marketAllowed(parts[1])) return send(res, 403, notApproved(parts[1]));
    try {
      const bot = addMarketBot(parts[1]);
      return send(res, 200, { ...bot, modelInfo: botModel(bot) });
    } catch (err) {
      throw new HttpError(404, (err as Error).message);
    }
  }
  return false;
}
