// An app's own screens, in a sealed frame, and the one way it talks to Office.
//
// The frame is sandboxed with scripts only: no same origin, no pop-ups (full screen is allowed, for presenting), no top-level navigation, no forms, and its
// page's rules let it reach no address at all (src/local/apps.ts). The server refuses requests from it outright. What
// is left is postMessage to this page, which answers here. Office's own questions (a toast, a yes or no, a new task)
// are shown by this page; everything else goes to the server's apps/<id>/call, which checks the app's permissions.
import { activeOrg, api, fill, go, h, libDialog, state, toast, ui } from "/app.js";
import { newTaskDialog } from "/tasks.js";
import { frameApp, openPage } from "/workspace.js";
import { kindShown } from "/apps.js";
import { libraryView } from "/speech.js";

/** Office's colours that apps are given, so they follow light, dark and the owner's palette. */
const THEME_VARS = ["--bg", "--panel", "--raised", "--field", "--line", "--line2", "--text", "--soft", "--muted", "--accent", "--accent-ink", "--accent-glow", "--on-accent", "--warn", "--bad", "--bad-ink", "--r-s", "--r-m", "--r-l"];
const theme = () => {
  const css = getComputedStyle(document.documentElement);
  return Object.fromEntries(THEME_VARS.map((v) => [v, css.getPropertyValue(v).trim()]).filter(([, x]) => x));
};
const scheme = () => (document.documentElement.dataset.theme === "light" ? "light" : "dark");

/** Pages an app may open in Office. */
const OPENABLE = new Set(["apps", "tasks", "sessions", "office", "contacts", "settings", "help", "docs", "notes", "workspace", "library", "sheets", "slides"]);

/** The calls this page answers itself. Each one is checked against the app's permissions where it needs one. */
async function answerHere(app: any, name: string, args: any[]) {
  if (name === "ui.toast") return void toast(String(args[0] ?? "").slice(0, 300));
  if (name === "ui.confirm") {
    const a = args[0] ?? {};
    return Boolean(await libDialog(String(a.title ?? "").slice(0, 120) || app.name, h("p", {}, String(a.text ?? "").slice(0, 600)), [[String(a.yes ?? "OK").slice(0, 40), true, true]]));
  }
  if (name === "ui.open") {
    const page = String(args[0] ?? "");
    if (!OPENABLE.has(page)) throw new Error("Office has no such page.");
    return void go(page);
  }
  if (name === "ui.save") {
    // Only plain text kinds of file, named plainly, so an app cannot hand over a program to run.
    const a = args[0] ?? {};
    const type = ({ "text/csv": "text/csv", "text/vcard": "text/vcard", "text/plain": "text/plain", "application/json": "application/json" } as Record<string, string>)[String(a.type)] ?? "text/plain";
    const name = String(a.name ?? "").replace(/[^\w .()-]+/g, "").trim().slice(0, 100) || "file.txt";
    if (!/\.(csv|vcf|txt|json)$/i.test(name)) throw new Error("Apps can save CSV, vCard, text and JSON files.");
    const text = String(a.text ?? "");
    if (text.length > 50_000_000) throw new Error("That file is too large to save.");
    const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
    const link = h("a", { href: url, download: name }) as HTMLAnchorElement;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return void toast(`Saved ${name} to your downloads.`);
  }
  if (name === "ui.print") {
    // The app hands over a page to print. It is shown in a frame that runs no scripts and fetches nothing, so the
    // page can only be printed (or saved as a PDF from the print box).
    const a = args[0] ?? {};
    const html = String(a.html ?? "");
    if (html.length > 20_000_000) throw new Error("That is too much to print at once.");
    const frame = h("iframe", { sandbox: "allow-modals allow-same-origin", style: "position:fixed;width:0;height:0;border:0;left:-9999px", title: "Printing" }) as HTMLIFrameElement;
    frame.srcdoc = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:"><title>${String(a.title ?? "Print").replace(/[<>&"]/g, "").slice(0, 120)}</title></head><body>${html}</body></html>`;
    document.body.append(frame);
    await new Promise((done) => frame.addEventListener("load", done, { once: true }));
    frame.contentWindow?.focus();
    frame.contentWindow?.print();
    setTimeout(() => frame.remove(), 60_000);
    return;
  }
  const may = (p: string, what: string) => {
    if (!app.permissions.includes(p)) throw new Error(`${app.name} did not ask to ${what}, so it may not.`);
  };
  if (name === "ui.openFile") {
    may("files.read", "see your files");
    const id = String(args[0] ?? "").slice(0, 64);
    // A library file opens in Office's own library, where the owner opens it on this computer or says who may use it.
    // Asked "app", it opens where files are usually worked on: the app that draws its kind, or Office.
    const inApp = args[1] === "app";
    if (id.startsWith("library:")) {
      if (inApp && frameApp("library")) return void ((ui.appOpen = id), (ui.libFull = false), state.view === "library" ? libraryView() : go("library"));
      return void ((ui.libPreview = Number(id.slice(8))), (ui.libFull = true), state.view === "library" ? libraryView() : go("library"));
    }
    // Otherwise it was asked for by the app itself, so it opens in Office's full editor, not back in the app.
    return void openPage(id, !inApp);
  }
  // Word, Excel and PowerPoint files come in through Office's own import, and go out as a download.
  if (name === "files.importOffice") {
    may("files.write", "add files");
    const [file, fileName] = args;
    if (!(file instanceof Blob)) throw new Error("Choose a file to bring in.");
    const res = await fetch(`/api/workspace/import-file?name=${encodeURIComponent(String(fileName ?? "file").slice(0, 200))}`, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: file });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.error ?? "That file could not be brought in.");
    return { id: out.id, kind: out.kind, title: out.title };
  }
  if (name === "files.exportOffice") {
    may("files.read", "see your files");
    const id = String(args[0] ?? "").slice(0, 64);
    const kind = String(args[1] ?? "");
    if (!["xlsx", "pptx", "docx"].includes(kind)) throw new Error("Files go out as .xlsx, .pptx or .docx.");
    const res = await fetch(`/api/workspace/pages/${encodeURIComponent(id)}/${kind}`);
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? "That file could not be saved.");
    const fileName = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? `file.${kind}`;
    const url = URL.createObjectURL(await res.blob());
    const link = h("a", { href: url, download: fileName }) as HTMLAnchorElement;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return void toast(`Saved ${fileName} to your downloads.`);
  }
  // Files from the computer go to the library through Office's own upload, and come back to be shown as they are.
  if (name === "library.upload") {
    may("files.write", "add files to your library");
    const [file, rel, folder, replace] = args;
    if (!(file instanceof Blob)) throw new Error("Choose a file to add.");
    // replace: put it in place of the file with that name, which is kept as an earlier version.
    const res = await fetch(`/api/library/upload?name=${encodeURIComponent(String(rel ?? "file").slice(0, 500))}&folder=${encodeURIComponent(String(folder ?? "").slice(0, 1000))}${replace === true ? "&replace=1" : ""}`, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: file });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.error ?? "That file could not be added.");
    return out;
  }
  if (name === "library.raw") {
    may("files.read", "see your files");
    const res = await fetch(`/api/library/${Number(args[0])}/raw`);
    if (!res.ok) throw new Error("That file could not be shown.");
    if (Number(res.headers.get("content-length")) > 40_000_000) throw new Error("That file is too large to show here. Open it on this computer.");
    return await res.blob();
  }
  if (name === "library.download") {
    // Files and folders, saved where the browser saves downloads: one file as it is, more as a zip.
    may("files.read", "see your files");
    const chosen = (Array.isArray(args[0]) ? args[0] : []).slice(0, 500).map((i: any) => ({ kind: i?.kind === "folder" ? "folder" : "file", path: String(i?.path ?? "").slice(0, 1000) }));
    if (!chosen.length) throw new Error("Choose something to download.");
    const res = await fetch("/api/library/download", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ items: chosen }) });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? "That could not be downloaded.");
    const fileName = decodeURIComponent(res.headers.get("x-file-name") ?? "Files.zip");
    const url = URL.createObjectURL(await res.blob());
    const link = h("a", { href: url, download: fileName }) as HTMLAnchorElement;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return void toast(`Saved ${fileName} to your downloads.`);
  }
  if (name === "library.show") {
    // Shows a library folder, or one file selected, in the computer's own file browser.
    may("files.read", "see your files");
    const a = args[0] ?? {};
    await api("POST", "library/open", a.id != null ? { id: Number(a.id) } : { path: String(a.path ?? "").slice(0, 1000) });
    return;
  }
  if (name === "library.launch") {
    // Opens a file in this computer's own app for it. Only kinds of file that hold no program, so an app cannot start one.
    may("files.read", "see your files");
    const doc = ((await api("GET", "library")).documents ?? []).find((d: any) => d.id === Number(args[0]));
    if (!doc) throw new Error("That file is not in the library any more.");
    if (!LAUNCHABLE.has(String(doc.type).toLowerCase())) throw new Error("Talqava opens documents, pictures, music and videos this way. Open this kind of file from your computer's own file browser.");
    await api("POST", "library/launch", { id: doc.id });
    return;
  }
  if (name === "library.pick") return pickFiles(app, args[0] ?? {});
  if (name === "team.ask") {
    if (!app.permissions.includes("team.ask")) throw new Error(`${app.name} did not ask to hand work to your team, so it may not.`);
    if (!activeOrg().members.length) throw new Error("There is nobody on your team yet. Add someone under Team first.");
    const t = args[0] ?? {};
    // The owner sees the task and sends it, or not: an app only fills in the box.
    return void newTaskDialog({ name: String(t.name ?? "").slice(0, 120), text: String(t.text ?? "").slice(0, 4000) });
  }
  return undefined;
}
/** Kinds of file opened in the computer's own apps on an app's behalf: documents and media, never programs or scripts. */
const LAUNCHABLE = new Set(["pdf", "txt", "md", "csv", "tsv", "rtf", "doc", "docx", "odt", "xls", "xlsx", "ods", "ppt", "pptx", "odp", "key", "pages", "numbers", "png", "jpg", "jpeg", "gif", "webp", "heic", "tif", "tiff", "bmp", "svg", "mp3", "m4a", "wav", "aac", "flac", "ogg", "mp4", "mov", "m4v", "webm", "avi", "epub"]);

/**
 * The file picker other apps use: Office shows the owner's library, the owner chooses, and only what was chosen goes
 * to the app, each file with its contents. No permission is needed, since nothing is handed over without a choice.
 */
async function pickFiles(app: any, opts: any) {
  const many = opts.multiple === true;
  const kinds = Array.isArray(opts.types) ? opts.types.map((t: unknown) => String(t).toLowerCase().replace(/^\./, "")).slice(0, 40) : [];
  const docs = ((await api("GET", "library")).documents ?? []).filter((d: any) => !kinds.length || kinds.includes(String(d.type).toLowerCase()));
  const chosen = new Set<number>();
  const find = h("input", { type: "search", placeholder: "Find by name or folder", "aria-label": "Find a file" }) as HTMLInputElement;
  const listEl = h("div", { class: "pickerlist", role: many ? "group" : "radiogroup", "aria-label": "Files" });
  const draw = () => {
    const q = find.value.trim().toLowerCase();
    const shown = docs.filter((d: any) => !q || d.path.toLowerCase().includes(q)).sort((a: any, b: any) => a.path.localeCompare(b.path)).slice(0, 300);
    fill(
      listEl,
      shown.length
        ? shown.map((d: any) => {
            const box = h("input", { type: many ? "checkbox" : "radio", name: "pick", checked: chosen.has(d.id) }) as HTMLInputElement;
            box.addEventListener("change", () => (many ? (box.checked ? chosen.add(d.id) : chosen.delete(d.id)) : (chosen.clear(), chosen.add(d.id))));
            return h("label", { class: "row pickrow" }, box, h("span", { class: "grow" }, d.name, h("span", { class: "note small" }, ` ${d.path.includes("/") ? d.path.slice(0, d.path.lastIndexOf("/")) : ""}`)));
          })
        : h("p", { class: "note" }, docs.length ? "Nothing by that name." : "There are no files in your library yet."),
    );
  };
  find.addEventListener("input", draw);
  draw();
  const ok = await libDialog(`${app.name} asks for ${many ? "files" : "a file"}`, h("div", { class: "form" }, h("p", { class: "note" }, `Choose from your library. Only what you choose goes to ${app.name}.`), find, listEl), [[many ? "Give these" : "Give this one", () => chosen.size > 0, true]]);
  if (!ok) return [];
  const out: any[] = [];
  for (const id of [...chosen].slice(0, 20)) {
    const d = docs.find((x: any) => x.id === id);
    const res = await fetch(`/api/library/${id}/raw`);
    if (!res.ok) continue;
    if (Number(res.headers.get("content-length")) > 40_000_000) throw new Error(`“${d.name}” is larger than 40 MB, too large to hand to an app.`);
    out.push({ id, name: d.name, path: d.path, type: d.type, size: d.size, file: await res.blob() });
  }
  return out;
}

/** Calls that remove something for good. Office asks the owner itself, so an app can never skip the question. */
function forever(app: any, name: string, args: any[]): [string, string] | null {
  if (name === "library.purge") return args[0] === "all" ? ["Empty Deleted?", `${app.name} wants to remove everything in your library's Deleted for good. This cannot be undone.`] : ["Remove for good?", `${app.name} wants to remove a file or folder from your library's Deleted for good. This cannot be undone.`];
  if (name === "contacts.forget") return [`Remove this ${args[0] === "company" ? "company" : "person"} for good?`, `${app.name} wants to remove them from Recently removed for good. This cannot be undone.`];
  return null;
}
const HERE = new Set(["ui.toast", "ui.confirm", "ui.open", "ui.openFile", "ui.save", "ui.print", "files.importOffice", "files.exportOffice", "library.upload", "library.raw", "library.download", "library.show", "library.launch", "library.pick", "team.ask"]);

/** Opens an added app in the page body. screen says which of its screens, for an app with several (Files). */
export function appFrameView(app: any, screen = "", open: string | null = null) {
  ui.body.className = "body appframebody";
  ui.log = null;
  const frame = h("iframe", { class: "appframe", title: app.full ?? app.name, sandbox: "allow-scripts", allow: "fullscreen", referrerpolicy: "no-referrer", src: `/app-frame/${app.id}` }) as HTMLIFrameElement;
  fill(ui.body, frame);
  const post = (m: unknown) => frame.contentWindow?.postMessage(m, "*");
  const hello = () => post({ talqava: 1, event: "hello", theme: theme(), scheme: scheme(), info: { app: app.id, screen, open, version: app.version, permissions: app.permissions, hasTeam: Boolean(activeOrg().members.length), kinds: ["doc", "note", "page", "sheet", "deck"].filter(kindShown) } });
  const onMessage = async (e: MessageEvent) => {
    // Only this frame's own page is listened to; its origin is "null", so the window itself is what is checked.
    if (e.source !== frame.contentWindow) return;
    const m = e.data;
    if (!m || m.talqava !== 1) return;
    if (m.event === "loaded") return hello();
    if (typeof m.id !== "number" || typeof m.call !== "string") return;
    const args = Array.isArray(m.args) ? m.args : [];
    try {
      const ask = forever(app, m.call, args);
      if (ask && !(await libDialog(ask[0], h("p", {}, ask[1]), [["Remove for good", true, true]]))) throw new Error("Not removed.");
      const value = HERE.has(m.call) ? await answerHere(app, m.call, args) : (await api("POST", `apps/${app.id}/call`, { call: m.call, args })).value;
      post({ talqava: 1, id: m.id, ok: true, value: value ?? null });
    } catch (err) {
      post({ talqava: 1, id: m.id, ok: false, error: (err as Error).message });
    }
  };
  // The theme follows the owner's choice while the app is open.
  const retheme = () => post({ talqava: 1, event: "theme", theme: theme(), scheme: scheme() });
  const watch = new MutationObserver(retheme);
  watch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-palette", "style"] });
  window.addEventListener("message", onMessage);
  window.addEventListener("talqava-theme", retheme);
  // Everything is let go once another page is opened.
  const view = state.view;
  const stop = new MutationObserver(() => {
    if (frame.isConnected && state.view === view) return;
    window.removeEventListener("message", onMessage);
    window.removeEventListener("talqava-theme", retheme);
    watch.disconnect();
    stop.disconnect();
  });
  stop.observe(ui.body, { childList: true });
}
