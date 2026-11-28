// The inbox: what waits on the owner, updates, and the archive.
//
// One section of the web server's answers, in a file of its own. It answers true when the request was its to
// answer, and false to let the server carry on.
import { HttpError } from "../refusals.ts";
import path from "node:path";
import { DATA, writeJson } from "../store.ts";
import { readJson } from "../store.ts";
import type { Asked } from "./asked.ts";

// The inbox: what the person has read, saved, archived or deleted, and the names they gave their agents.
// Messages themselves come from the tasks; only these marks are kept here.
export async function inboxRoutes({ req, res, url, parts, route, body, send, attempt }: Asked): Promise<boolean> {
  type Mark = { readAt?: string; starred?: boolean; archived?: boolean; deletedAt?: string; purged?: boolean };
  const file = path.join(DATA, "inbox.json");
  const box = { messages: {} as Record<string, Mark>, names: {} as Record<string, string>, ...readJson<{ messages?: Record<string, Mark>; names?: Record<string, string> }>(file, {}) };
  const save = () => writeJson(file, box);
  const ids = (list: unknown) => (Array.isArray(list) ? list : []).map(String).filter((id) => /^[a-z]+:[\w:.-]{1,120}$/.test(id)).slice(0, 500);
  if (route === "GET inbox") return send(res, 200, box);
  if (route === "PATCH inbox") {
    const now = new Date().toISOString();
    for (const id of ids(body.ids)) {
      const m = (box.messages[id] ??= {});
      if (body.read === true) m.readAt = now;
      if (body.read === false) delete m.readAt;
      if (typeof body.starred === "boolean") m.starred = body.starred || undefined;
      if (typeof body.archived === "boolean") m.archived = body.archived || undefined;
      if (body.deleted === true) m.deletedAt = now;
      if (body.deleted === false) delete m.deletedAt, delete m.purged;
      if (body.purge === true && m.deletedAt) m.purged = true;
    }
    // Deleted messages are kept 30 days, then hidden for good.
    for (const m of Object.values(box.messages) as Mark[]) if (m.deletedAt && Date.now() - new Date(m.deletedAt).getTime() > 30 * 24 * 3600 * 1000) m.purged = true;
    save();
    return send(res, 200, box);
  }
  if (route === "PUT inbox" && parts[1] === "names" && parts[2]) {
    const bot = decodeURIComponent(parts[2]);
    if (!/^[\w.-]{1,80}$/.test(bot)) throw new HttpError(400, "No such agent.");
    const name = String(body.name ?? "").replace(/\s+/g, " ").trim().slice(0, 40);
    if (name) box.names[bot] = name;
    else delete box.names[bot];
    save();
    return send(res, 200, box);
  }
  return false;
}
