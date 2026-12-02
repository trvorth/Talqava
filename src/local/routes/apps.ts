// Apps: what can be added from the app catalog, adding, updating and removing, and the calls an app's page makes.
//
// One section of the web server's answers, in a file of its own. It answers true when the request was its to
// answer, and false to let the server carry on. A refusal keeps its own status (AppError carries it).
import { addApp, appCall, appPage, appsList, ensureAdded, refreshOnline, removeApp } from "../apps.ts";
import { getConfig } from "../store.ts";
import type { Asked } from "./asked.ts";

export async function appsRoutes({ res, parts, route, body, send, attempt }: Asked): Promise<boolean> {
  const [, id, sub] = parts;
  if (route === "GET apps" && !id) return send(res, 200, (await refreshOnline(), appsList()));
  // Adding an app, or bringing it up to the newest version: the same step.
  if (route === "POST apps" && id && !sub) return send(res, 200, await attempt(async () => ({ added: await addApp(id), ...appsList() })));
  if (route === "DELETE apps" && id && !sub) return send(res, 200, await attempt(() => (removeApp(id), appsList())));
  if (route === "POST apps" && id && sub === "call") return send(res, 200, await attempt(async () => ({ value: (await appCall(id, body.call, body.args)) ?? null })));
  return false;
}

/** Changes an app makes to files, in the activity log's words. Saving as the owner types is left out, as in Office. */
const FILE_CALLS: Record<string, [string, string]> = { "files.add": ["workspace", "Made a file"], "files.decide": ["workspace", "Answered a suggested change to a file"], "files.update": ["workspace", "Changed a note's or document's settings"], "files.remove": ["workspace", "Deleted a page"], "files.clip": ["workspace", "Saved a web page as a note"], "files.addTemplate": ["workspace", "Added ready-made workspace pages"], "files.useOfficeTemplate": ["workspace", "Made a file from a template"], "library.makeFolder": ["library", "Made a folder in the library"], "library.move": ["library", "Moved or renamed something in the library"], "library.remove": ["library", "Deleted from the library"], "library.purge": ["library", "Deleted for good from the library"], "library.restore": ["library", "Brought back from the library's deleted items"], "library.restoreVersion": ["library", "Went back to an earlier version in the library"], "library.copy": ["library", "Copied something in the library"], "library.mark": ["library", "Marked something in the library"] };
/** The activity log's words for a change to apps. An app's own calls are logged by what they change (Contacts, say). */
export const describeApps = (method: string, id: string, action?: string, body?: { call?: unknown }) =>
  action === "call" ? (typeof body?.call === "string" && Object.hasOwn(FILE_CALLS, body.call) ? { kind: FILE_CALLS[body.call][0], action: `${FILE_CALLS[body.call][1]}, in ${id}` } : null) : { kind: "settings", action: method === "DELETE" ? `Removed the ${id} app; what it holds is kept` : `Added or updated the ${id} app` };

/** An app's own page, for its sealed frame on the Apps screens (apps.ts says what it may do). True once answered. */
export function appFrame(urlPath: string, send: (status: number, page: string, headers: Record<string, string>) => void): boolean {
  const framed = /^\/app-frame\/([a-z][a-z0-9-]{1,30})$/.exec(urlPath);
  if (!framed) return false;
  const page = appPage(framed[1]);
  send(200, page.html, page.headers);
  return true;
}

/** When Office starts: apps added before they came from the catalog are put in place, and the service's catalog is read. */
export function startApps() {
  getConfig();
  ensureAdded();
  void refreshOnline();
}
