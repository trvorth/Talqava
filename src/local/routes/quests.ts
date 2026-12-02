// Tasks in progress: starting, stopping, answering and following a run.
//
// One section of the web server's answers, in a file of its own. It answers true when the request was its to
// answer, and false to let the server carry on.
import { HttpError, refused } from "../refusals.ts";
import { getConfig, publicConfig, conversations } from "../store.ts";
import { loadCrew } from "../crew.ts";
import { orgs } from "../orgs.ts";
import { needsFor } from "../preflight.ts";
import { audit } from "../audit.ts";
import { board } from "../board.ts";
import { changes } from "../twoadmins.ts";
import { fileReport, workspace } from "../workspace.ts";
import { findTemplate } from "../templates.ts";
import { journal, questStore, quests, rootOf } from "../quests.ts";
import type { Quest } from "../quests.ts";
// Still in server.ts, where the engine and the schedule book live.
import { engine, lastWords, projectOrNull, questSummary, receiptOf, requestActor } from "../server.ts";
import type { Asked } from "./asked.ts";

export async function questsRoutes({ req, res, url, parts, route, body, me, send, attempt }: Asked): Promise<boolean> {
  const [, id, action] = parts;
  if (!id && req.method === "GET") return send(res, 200, questStore.together(() => questStore.list().map(questSummary)));
  if (!id && req.method === "POST") {
    // With no repository chosen and exactly one connected, that one is meant: a task about "our repository" should find it.
    const onlyOne = !body.project && body.project !== "" && getConfig().projects.length === 1 ? getConfig().projects[0] : null;
    const project = body.project ? projectOrNull(String(body.project)) : onlyOne;
    if (body.project && !project) throw new HttpError(400, "Connect that repository under Connections → Git first.");
    if (body.template) {
      // A core quest: its own bot unless another was chosen.
      try {
        const template = findTemplate(String(body.template));
        const crew = loadCrew(project ?? undefined).bots;
        const bot = crew.find((b) => b.id === (body.bot || template.bot));
        if (!bot) throw new Error(`${template.name} needs the bot "${body.bot || template.bot}", which is not in the crew.`);
        const given: Record<string, unknown> = body.inputs && typeof body.inputs === "object" ? { ...body.inputs } : {};
        // An input that becomes the check's shell command is the owner's or an administrator's to choose; anyone else
        // gets the template's own (F6, F31). The command that will run is written to the activity log.
        const commandInputs = (template.inputs ?? []).filter((i) => template.check?.command?.includes(`{{${i.id}}}`)).map((i) => i.id);
        if (me && me.role !== "owner" && me.role !== "admin") for (const id of commandInputs) delete given[id];
        const quest = await quests.startTemplate({ template, bot, given, project: project ?? undefined });
        if (template.check?.command) audit({ ...requestActor(req), kind: "task", task: quest.id, action: `Started “${template.name}”, which runs a check command when it ends`, detail: String(quest.template?.inputs ? template.check.command.replace(/\{\{(\w+)\}\}/g, (_, k) => String(quest.template!.inputs![k] ?? "")) : template.check.command).slice(0, 300) });
        return send(res, 200, questSummary(quest));
      } catch (err) {
        throw refused(err);
      }
    }
    const text = String(body.text || "").trim();
    if (!text) throw new HttpError(400, "Say what the quest is.");
    const bot = loadCrew(project ?? undefined).bots.find((b) => b.id === body.bot);
    if (!bot) throw new HttpError(400, "Choose a bot from the crew.");
    // What the task cannot do without is checked first, for free. The person can still start it anyway where that makes sense.
    const needs = needsFor({ bot, text, project });
    const blocking = needs.filter((n) => !n.canSkip || body.anyway !== true);
    if (blocking.length) {
      audit({ actor: "owner", actorName: "You", kind: "task", ok: false, action: `Tried to assign a task to the ${bot.title || bot.name}; not started`, detail: blocking.map((n) => `${n.title}: ${n.detail}`).join(" | ") });
      return send(res, 200, { needs: blocking, repositories: getConfig().projects });
    }
    audit({ actor: "owner", actorName: "You", kind: "task", action: `Assigned a task to the ${bot.title || bot.name}`, detail: String(body.title || text).slice(0, 300) });
    try {
      return send(res, 200, questSummary(await quests.start({ bot, text, title: typeof body.title === "string" && body.title.trim() ? body.title.trim() : undefined, project: project ?? undefined })));
    } catch (err) {
      throw refused(err);
    }
  }
  const quest = id ? questStore.get(id) : null;
  if (!quest) throw new HttpError(404, "Quest not found.");
  const attemptQuest = async <T>(fn: () => Promise<T>) => {
    try {
      return await fn();
    } catch (err) {
      throw new HttpError(409, (err as Error).message);
    }
  };
  // One task: everything about it, its journal, and the shared board of the task tree it belongs to.
  if (!action && req.method === "GET") return send(res, 200, { ...questSummary(quest), journal: journal.read(id), board: board.list(orgs.active(), rootOf(quest)) });
  // The owner approves an agent's plan, or asks for changes; either way the agent carries on.
  if (action === "plan" && req.method === "POST") return send(res, 200, questSummary(await attemptQuest(() => quests.decidePlan(id, body.decision, body.comment))));
  // The owner posts to that board: the agents on the task see it when they next read it or start.
  if (action === "board" && req.method === "POST") {
    try {
      return send(res, 200, board.post(orgs.active(), rootOf(quest), "owner", body.kind, body.text));
    } catch (err) {
      throw refused(err);
    }
  }
  // The receipt covers the whole task: asked for from one of its parts, it is the receipt of the task that part came from.
  if (action === "receipt" && req.method === "GET") return send(res, 200, receiptOf(rootOf(quest)));
  // A finished task's report, saved as a page in the workspace.
  if (action === "file" && req.method === "POST") {
    const text = lastWords(conversations.get(quest.id));
    if (!text) throw new HttpError(400, "This task has no report to save yet.");
    try {
      return send(res, 200, fileReport(orgs.active(), quest.id, String(body.title ?? "").trim() || quest.title, text, body.parent));
    } catch (err) {
      throw refused(err);
    }
  }
  if (action === "stop" && req.method === "POST") {
    quests.stop(id);
    return send(res, 200, { ok: true });
  }
  if (action === "escalate" && req.method === "POST") {
    const cfg = getConfig();
    // Hand it to Claude: the default model if that is Claude, else Claude's strongest.
    const model = typeof body.model === "string" && body.model ? body.model : cfg.model.startsWith("anthropic/") ? cfg.model : "anthropic/claude-opus-5-5";
    if (model.startsWith("anthropic/") && !publicConfig().hasApiKey) throw new HttpError(400, "Connect Anthropic (Claude) under Connections → AI models to hand tasks to Claude.");
    return send(res, 200, await attemptQuest(async () => (await quests.escalate(id, model), { ok: true, model })));
  }
  if (action === "changes" && req.method === "GET") return send(res, 200, await attemptQuest(() => quests.changes(id)));
  if (action === "accept" && req.method === "POST") return send(res, 200, await attemptQuest(() => quests.accept(id)));
  if (action === "undo" && req.method === "POST") return send(res, 200, await attemptQuest(async () => (await quests.undo(id), { ok: true })));
  if (!action && req.method === "DELETE") {
    if (engine.isRunning(id)) throw new HttpError(409, "Stop the quest first.");
    if (quest.copy && !quest.outcome) await attemptQuest(() => quests.undo(id));
    conversations.remove(id);
    questStore.remove(id);
    return send(res, 200, { ok: true });
  }
  return false;
}
