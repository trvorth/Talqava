// Tasks as work items: the board, each agent's queue, review and comments.
//
// One section of the web server's answers, in a file of its own. It answers true when the request was its to
// answer, and false to let the server carry on.
import { HttpError } from "../refusals.ts";
import { getConfig } from "../store.ts";
import { loadCrew } from "../crew.ts";
import { orgs } from "../orgs.ts";
import { needsFor } from "../preflight.ts";
import { PRIORITIES, work } from "../work.ts";
import { questStore } from "../quests.ts";
// The summary of a task is still put together in server.ts, where the engine lives; it moves here once it is split.
import { projectOrNull, questSummary } from "../server.ts";
import type { Asked } from "./asked.ts";

// ---------- tasks as work items: the board, each agent's queue, review and comments ----------
export async function workRoutes({ req, res, url, parts, route, body, send, attempt }: Asked): Promise<boolean> {
  const org = orgs.active();
  const [, id, action] = parts;
  if (route === "GET work" && !id) return send(res, 200, { items: work.list(org), priorities: PRIORITIES, pausedAgents: work.pausedAgents(org) });
  if (route === "GET work" && id === "checkin") return send(res, 200, getConfig().checkIn === false ? { since: "", groups: [] } : work.checkIn(org));
  // Pausing agents: one or more by id, or every agent on the chart ("Pause all work").
  if (route === "POST work" && id === "agents" && (action === "pause" || action === "resume")) {
    const ids = body.all === true ? org.members.map((m) => m.bot) : Array.isArray(body.agents) ? body.agents.map(String) : [];
    if (!ids.length) throw new HttpError(400, "Choose an agent.");
    return send(res, 200, await attempt(async () => ({ changed: action === "pause" ? work.pauseAgents(org, ids) : await work.resumeAgents(org, ids), pausedAgents: work.pausedAgents(org) })));
  }
  if (route === "GET work" && id && !action) {
    return send(res, 200, await attempt(() => {
      const item = work.get(org, id);
      const quest = item.quest ? questStore.get(item.quest) : null;
      return { item, comments: work.comments(org, id), subtasks: work.list(org).filter((x) => x.parent === id).reverse(), quest: quest ? questSummary(quest) : null };
    }));
  }
  if (route === "POST work" && !id) {
    // The same checks as before any task: what it cannot do without is caught first, for free.
    const onlyOne = !body.project && body.project !== "" && getConfig().projects.length === 1 ? getConfig().projects[0] : null;
    const project = body.project ? projectOrNull(String(body.project)) : onlyOne;
    if (body.project && !project) throw new HttpError(400, "Connect that repository under Connections → Git first.");
    const bot = loadCrew(project ?? undefined).bots.find((b) => b.id === body.owner);
    if (!bot) throw new HttpError(400, "Choose an agent for the task.");
    const text = String(body.description || body.title || "").trim();
    if (!text) throw new HttpError(400, "Say what the task is.");
    // An AI model chosen for this one task, in place of the agent's own: one of the services connected under AI models.
    const model = String(body.model ?? "").trim();
    if (model && !/^[\w.-]+\/[\w.:@/+-]{1,160}$/.test(model)) throw new HttpError(400, "Choose the AI model from the list.");
    const needs = needsFor({ bot, text, project, model: model || undefined });
    const blocking = needs.filter((n) => !n.canSkip || body.anyway !== true);
    if (blocking.length) return send(res, 200, { needs: blocking, repositories: getConfig().projects });
    return send(res, 200, await attempt(async () => {
      const item = work.create(org, { title: body.title, description: body.description ?? body.title, owner: bot.id, priority: body.priority, parent: body.parent, createdBy: "owner", review: true, project: project ?? null, goal: body.goal, projectId: body.projectId, due: body.due, model: model || undefined });
      await work.schedule();
      const now = work.get(org, item.id);
      const quest = now.quest ? questStore.get(now.quest) : null;
      return { item: now, quest: quest ? questSummary(quest) : null };
    }));
  }
  if (route === "PATCH work" && id) return send(res, 200, await attempt(() => work.update(org, id, body)));
  if (route === "POST work" && id && action === "cancel") return send(res, 200, await attempt(() => work.cancel(org, id)));
  if (route === "POST work" && id && action === "accept") return send(res, 200, await attempt(() => work.accept(org, id)));
  if (route === "POST work" && id && action === "retry") return send(res, 200, await attempt(() => work.retry(org, id)));
  if (route === "POST work" && id && action === "pause") return send(res, 200, await attempt(() => work.pause(org, id)));
  if (route === "POST work" && id && action === "resume") return send(res, 200, await attempt(() => work.resume(org, id)));
  if (route === "POST work" && id && action === "comment") return send(res, 200, await attempt(() => work.comment(org, id, body.text)));
  throw new HttpError(404, "Not found.");
  return false;
}
