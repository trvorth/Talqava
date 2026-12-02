// Goals and projects: what the work is for.
//
// One section of the web server's answers, in a file of its own. It answers true when the request was its to
// answer, and false to let the server carry on.
import { HttpError } from "../refusals.ts";
import { orgs } from "../orgs.ts";
import { projects } from "../projects.ts";
import { actingFor, goals } from "../goals.ts";
import { requestActor } from "../server.ts";
import type { Asked } from "./asked.ts";

// The library: documents the person shares with their agents, kept in the organization's database.
// ---------- goals and projects: what the work is for ----------
export async function goalsRoutes({ req, res, url, parts, route, body: given, send, attempt: tryIt }: Asked): Promise<boolean> {
  const org = orgs.active();
  // A project's chat folder and whether it is logged are for Talqava itself to set, never a request (F86); and the
  // activity log names the person who asked.
  const { quiet: _q, space: _s, ...body } = given as Record<string, unknown>;
  const attempt: typeof tryIt = (fn) => tryIt(() => actingFor(requestActor(req), fn as () => never));
  const [kind, id] = parts;
  if (req.method === "GET" && !id) return send(res, 200, { goals: goals.list(org), projects: projects.list(org) });
  // One project: its card, its tasks and its chats. Its chat folder is made the first time a chat is started in it.
  if (kind === "projects" && req.method === "GET" && id) return send(res, 200, await attempt(() => projects.page(org, id)));
  if (kind === "projects" && req.method === "POST" && id && parts[2] === "chat") return send(res, 200, await attempt(() => ({ space: projects.space(org, id) })));
  if (kind === "goals") {
    if (req.method === "POST" && !id) return send(res, 200, await attempt(() => goals.create(org, body)));
    if (req.method === "PATCH" && id) return send(res, 200, await attempt(() => goals.update(org, id, body)));
    if (req.method === "DELETE" && id) return send(res, 200, await attempt(() => goals.remove(org, id)));
  } else {
    if (req.method === "POST" && !id) return send(res, 200, await attempt(() => goals.createProject(org, body)));
    if (req.method === "PATCH" && id) return send(res, 200, await attempt(() => projects.update(org, id, body)));
    if (req.method === "DELETE" && id) return send(res, 200, await attempt(() => projects.remove(org, id)));
  }
  throw new HttpError(404, "Not found.");
  return false;
}
