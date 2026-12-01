// Apps in Talqava Office: the signed catalog, adding, updating and removing apps, and what an app may ask for.
//
// Office comes with no apps. The owner adds each one from the app catalog: a list signed with a key only Talqava
// holds (app-keys.ts), naming each app's package and its SHA-256. A package is signed too, and is checked again
// every time it is read from this computer, so an app changed on disk stops opening rather than running changed.
//
// Two catalogs are read: the one that comes with Office (app-catalog/, so apps can be added with no internet and no
// account), and the one kept by Talqava's service, through the backend adapter, which carries newer versions. The
// newest version of each app wins. Either way the signature is what is trusted, never where the file came from.
//
// What an app holds is never kept with the app. Contacts' people stay in Office's own records, and an app's own
// small store is in data/app-data/. Updating replaces the package only; removing deletes the package only. Adding
// the app again brings everything back.
//
// An app whose screens are its own ("frame") runs in a sealed frame with no way out but messages to Office's page,
// which passes them to call() here. call() refuses anything the app's manifest did not ask for when it was added.
import fs from "node:fs";
import { listOfficeTemplates, useOfficeTemplate } from "./office-templates.ts";
import path from "node:path";
import crypto from "node:crypto";
import { setting } from "../core/index.ts";
import { compareVersions, PERMISSIONS, type Manifest, type Permission } from "../../app-sdk/src/manifest.ts";
import { openCatalog, openPackage, type AppPackage, type Catalog, type CatalogEntry } from "../../app-sdk/src/signing.ts";
import { TRUSTED_APP_KEYS } from "./app-keys.ts";
import { backend } from "./backend.ts";
import { contacts, cleanFilter, KINDS, KIND_WORDS, LINK_KINDS, type Selection } from "./contacts.ts";
import { STAGES, STAGE_WORDS, deals } from "./deals.ts";
import { workspace, type Page, type PageInfo } from "./workspace.ts";
import { library, syncLibrary, type LibraryDoc, type LibraryFolder } from "./library.ts";
import { emptyFile, writeFile } from "../../public/sheet-engine.js";
import type { Access } from "./library.ts";
import { drive, type Mark } from "./drive.ts";
import { HttpError } from "./refusals.ts";
import { orgs } from "./orgs.ts";
import { APPS_DIR, DATA, ROOT, appInstalled, getConfig, readJson, saveConfig, writeJson } from "./store.ts";

/** A refusal about apps, with the status the server sends it with. */
export class AppError extends HttpError {}

/** The catalog that comes with Office. */
export const BUNDLED = () => path.resolve(setting("APP_CATALOG_DIR") || path.join(ROOT, "app-catalog"));
/** This version of Office, for apps that need a newer one. */
const OFFICE_VERSION: string = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).version;
/** Apps whose screens Office still draws, while they move out of it. Only these may say screens: "office". */
const OFFICE_SCREENS = new Set(["files", "sheets", "slides", "projects"]);
/** How long the service's catalog is kept before it is asked for again. */
const ONLINE_FOR = 6 * 60 * 60_000;
/** An app's own store: at most this many bytes. */
const STORE_LIMIT = 1_000_000;

const trusted = () => TRUSTED_APP_KEYS;
const appDir = (id: string) => path.join(APPS_DIR(), id);
const packageFile = (id: string) => path.join(appDir(id), "package.tqapp");
const validId = (id: unknown): id is string => typeof id === "string" && /^[a-z][a-z0-9-]{1,30}$/.test(id);

// ---------- the catalogs ----------
interface Listed extends CatalogEntry {
  from: "office" | "online";
}

let bundledKept: { stamp: string; catalog: Catalog } | null = null;
/** The catalog that comes with Office, checked. A copy that does not check out lists nothing. */
function bundledCatalog(): Catalog | null {
  const file = path.join(BUNDLED(), "catalog.json");
  let stamp = "";
  try {
    const st = fs.statSync(file);
    stamp = `${st.mtimeMs}:${st.size}`;
  } catch {
    return null;
  }
  if (bundledKept?.stamp === stamp) return bundledKept.catalog;
  try {
    bundledKept = { stamp, catalog: openCatalog(fs.readFileSync(file), trusted()) };
  } catch (err) {
    console.error(`The app catalog that comes with Talqava cannot be used: ${(err as Error).message}`);
    bundledKept = { stamp, catalog: { format: 1, kind: "catalog", issued: "", apps: [] } };
  }
  return bundledKept.catalog;
}

let online: { at: number; catalog: Catalog | null; asking: Promise<void> | null } = { at: 0, catalog: null, asking: null };
const onlineOff = () => setting("APP_CATALOG") === "off" || backend.off();

/** Asks the service for its catalog, at most every few hours. A refusal or a bad signature leaves the last good one. */
export function refreshOnline(force = false): Promise<void> {
  if (onlineOff()) return Promise.resolve();
  if (!force && Date.now() - online.at < ONLINE_FOR) return online.asking ?? Promise.resolve();
  online.at = Date.now();
  online.asking = backend
    .getAppCatalog()
    .then((raw) => void (online.catalog = openCatalog(raw, trusted())))
    .catch(() => {})
    .finally(() => (online.asking = null));
  return online.asking;
}
/** For the tests: forget the service's catalog. */
export const forgetOnline = () => (online = { at: 0, catalog: null, asking: null });

/** Every app that can be added: the newest version of each, from either catalog. */
export function listed(): Listed[] {
  const best = new Map<string, Listed>();
  const take = (c: Catalog | null, from: Listed["from"]) => {
    for (const e of c?.apps ?? []) {
      if (e.manifest.screens === "office" && !OFFICE_SCREENS.has(e.manifest.id)) continue;
      const had = best.get(e.manifest.id);
      // A tie goes to the copy that comes with Office: it needs no download.
      if (!had || compareVersions(e.manifest.version, had.manifest.version) > 0) best.set(e.manifest.id, { ...e, from });
    }
  };
  take(bundledCatalog(), "office");
  take(online.catalog, "online");
  return [...best.values()].sort((a, b) => a.manifest.name.localeCompare(b.manifest.name));
}

// ---------- what is added ----------
const packagesKept = new Map<string, { stamp: string; pkg: AppPackage }>();

/** An added app's package, checked against its signature. Null when it is not here or no longer checks out. */
export function installed(id: string): AppPackage | null {
  if (!validId(id) || !appInstalled(id)) return null;
  const file = packageFile(id);
  const st = fs.statSync(file);
  const stamp = `${st.mtimeMs}:${st.size}`;
  const had = packagesKept.get(id);
  if (had?.stamp === stamp) return had.pkg;
  try {
    const pkg = openPackage(fs.readFileSync(file), trusted(), { id });
    packagesKept.set(id, { stamp, pkg });
    return pkg;
  } catch (err) {
    console.error(`The ${id} app on this computer cannot be used: ${(err as Error).message}`);
    packagesKept.delete(id);
    return null;
  }
}

/** The words for an app's permissions, for the Add dialog. */
export const permissionWords = (m: Manifest) => m.permissions.map((p) => PERMISSIONS[p]);

/** What the Apps page shows: every app added or listed, what it may use, and whether a newer version is out. */
export function appsList() {
  const added = getConfig().apps ?? [];
  const catalog = listed();
  const ids = [...new Set([...added.filter((id) => installed(id)), ...catalog.map((e) => e.manifest.id)])];
  return {
    office: OFFICE_VERSION,
    apps: ids.map((id) => {
      const pkg = added.includes(id) ? installed(id) : null;
      const offer = catalog.find((e) => e.manifest.id === id) ?? null;
      const m = pkg?.manifest ?? offer!.manifest;
      const newer = pkg && offer && compareVersions(offer.manifest.version, pkg.manifest.version) > 0 ? offer.manifest : null;
      return {
        ...m,
        added: Boolean(pkg),
        mayUse: permissionWords(m),
        update: newer ? { version: newer.version, mayUse: permissionWords(newer), asksMore: newer.permissions.filter((p) => !m.permissions.includes(p)).map((p) => PERMISSIONS[p]) } : null,
        needsNewerOffice: Boolean(m.office && compareVersions(OFFICE_VERSION, m.office) < 0),
      };
    }),
  };
}

/** The signed package for a catalog entry: from Office's own folder, or fetched through the backend adapter. */
async function fetchPackage(e: Listed): Promise<Buffer> {
  if (e.from === "office") return fs.readFileSync(path.join(BUNDLED(), path.basename(e.package.file)));
  try {
    return await backend.getAppPackage(e.package.file);
  } catch (err) {
    throw new AppError(502, `${e.manifest.name} could not be fetched: ${(err as Error).message}`);
  }
}

/** Puts a checked package in place, all at once, so a half-written one is never read. */
function putInPlace(id: string, raw: Buffer) {
  fs.mkdirSync(appDir(id), { recursive: true });
  const tmp = `${packageFile(id)}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, raw, { mode: 0o600 });
  fs.renameSync(tmp, packageFile(id));
  packagesKept.delete(id);
}

/**
 * Adds an app, or brings it to the newest version. Nothing is put in place until the package is checked against
 * its signature and against the catalog's SHA-256 for it. What the app holds is untouched either way.
 */
export async function addApp(id: unknown): Promise<Manifest> {
  if (!validId(id)) throw new AppError(400, "There is no such app.");
  await refreshOnline();
  const e = listed().find((x) => x.manifest.id === id);
  if (!e) throw new AppError(404, "That app is not in the app catalog.");
  if (e.manifest.office && compareVersions(OFFICE_VERSION, e.manifest.office) < 0) throw new AppError(409, `${e.manifest.name} needs a newer Talqava. Update Talqava, then add it.`);
  const had = getConfig().apps?.includes(id) ? installed(id) : null;
  if (!had || compareVersions(e.manifest.version, had.manifest.version) > 0) {
    const raw = await fetchPackage(e);
    try {
      openPackage(raw, trusted(), { id, version: e.manifest.version, sha256: e.package.sha256 });
    } catch (err) {
      throw new AppError(422, `${e.manifest.name} was not added: ${(err as Error).message}`);
    }
    putInPlace(id, raw);
  }
  const apps = getConfig().apps ?? [];
  if (!apps.includes(id)) saveConfig({ apps: [...apps, id] });
  return installed(id)!.manifest;
}

/** Removes an app: its package goes, and everything it holds stays, ready for when it is added again. */
export function removeApp(id: unknown) {
  if (!validId(id)) throw new AppError(400, "There is no such app.");
  saveConfig({ apps: (getConfig().apps ?? []).filter((x) => x !== id) });
  fs.rmSync(appDir(id), { recursive: true, force: true });
  packagesKept.delete(id);
  return { ok: true };
}

/**
 * Apps the owner added before apps came from the catalog (or whose package went missing) are put in place from the
 * catalog that comes with Office, once, when Office starts. Nobody loses an app they were using.
 */
export function ensureAdded() {
  const want = (getConfig().apps ?? []).filter((id) => !installed(id));
  for (const id of want) {
    const e = listed().find((x) => x.manifest.id === id && x.from === "office");
    if (!e) continue;
    try {
      const raw = fs.readFileSync(path.join(BUNDLED(), path.basename(e.package.file)));
      openPackage(raw, trusted(), { id, version: e.manifest.version, sha256: e.package.sha256 });
      putInPlace(id, raw);
    } catch (err) {
      console.error(`Could not put the ${id} app back: ${(err as Error).message}`);
    }
  }
}

// ---------- an app's own page ----------
const escapeAttr = (s: string) => s.replace(/[&"<>]/g, (ch) => `&#${ch.charCodeAt(0)};`);

/**
 * An app's page, ready for its sealed frame: its scripts and styles put inline, and rules that let it run only the
 * scripts in its package, reach no address at all, and sit only inside Office's own page.
 */
export function appPage(id: string): { html: string; headers: Record<string, string> } {
  const pkg = getConfig().apps?.includes(id) ? installed(id) : null;
  if (!pkg?.manifest.entry) throw new AppError(404, "That app is not added.");
  const file = (name: string) => (Object.hasOwn(pkg.files, name) ? Buffer.from(pkg.files[name], "base64").toString("utf8") : null);
  const dir = path.posix.dirname(pkg.manifest.entry!);
  const at = (ref: string) => path.posix.normalize(path.posix.join(dir === "." ? "" : dir, ref));
  const hashes: string[] = [];
  let html = file(pkg.manifest.entry!)!;
  // Only the package's own files are put in; anything pointing elsewhere is dropped, and could not load anyway.
  // A script or style that could end its own tag early is refused rather than rewritten: what runs is exactly what
  // was signed. talqava pack never makes one, so only a hand-made package meets this.
  const fits = (text: string, tag: string) => {
    if (new RegExp(`</${tag}|<!--`, "i").test(text)) throw new AppError(422, `This app's ${tag === "script" ? "code" : "styles"} cannot be put in its page.`);
    return text;
  };
  // Each tag that names a file is put back as that file's text. This is not a filter: the page's rules below are what
  // stop anything that is not the package's own, so a tag left over from elsewhere runs nothing.
  const swap = (text: string, tag: RegExp, put: (ref: string) => string) => {
    let out = "";
    let from = 0;
    for (const m of text.matchAll(tag)) (out += text.slice(from, m.index) + put(m[1])), (from = m.index + m[0].length);
    return out + text.slice(from);
  };
  html = swap(html, /<script\b[^>]*\bsrc="([^"]+)"[^>]*>\s*<\/script>/gi, (ref) => {
    const js = /^[\w./-]+$/.test(ref) ? file(at(ref)) : null;
    return js == null ? "" : `<script>${fits(js, "script")}</script>`;
  });
  html = swap(html, /<link\b[^>]*\brel="stylesheet"[^>]*\bhref="([^"]+)"[^>]*>/gi, (ref) => {
    const css = /^[\w./-]+$/.test(ref) ? file(at(ref)) : null;
    return css == null ? "" : `<style>${fits(css, "style")}</style>`;
  });
  // Every script now in the page is allowed by its SHA-256: the app's own files, and any it wrote into the page.
  for (const m of html.matchAll(/<script>([\s\S]*?)<\/script>/gi)) {
    const h = `'sha256-${crypto.createHash("sha256").update(m[1]).digest("base64")}'`;
    if (!hashes.includes(h)) hashes.push(h);
  }
  const csp = [`default-src 'none'`, `script-src ${hashes.join(" ") || "'none'"}`, `style-src 'unsafe-inline'`, `img-src data: blob:`, `font-src data:`, `media-src data: blob:`, `form-action 'none'`, `base-uri 'none'`, `frame-ancestors 'self'`].join("; ");
  html = html.replace(/<head>/i, `<head><meta name="referrer" content="no-referrer"><meta name="talqava-app" content="${escapeAttr(`${pkg.manifest.id} ${pkg.manifest.version}`)}">`);
  return { html, headers: { "content-type": "text/html; charset=utf-8", "content-security-policy": csp, "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "cross-origin-resource-policy": "same-origin" } };
}

// ---------- what an app may ask for ----------
const storeFile = (id: string) => path.join(DATA, "app-data", `${id}.json`);
const str = (v: unknown, most = 200) => (typeof v === "string" ? v.slice(0, most) : "");
/** What an app hands over as an object (a person, a filter, a change); anything else counts as empty. */
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
/** A whole file's text, brought in by an app. */
const big = (v: unknown) => (typeof v === "string" ? v.slice(0, 24_000_000) : "");
/** Some people by id, or everyone a filter finds. */
const selection = (v: unknown): Selection => {
  const x = obj(v);
  return Array.isArray(x.ids) ? { ids: x.ids.slice(0, 50_000).map((i) => str(i, 64)) } : { filter: cleanFilter(x.filter) };
};

// What an app is told about a file: enough to list, find and edit it. Who may see it is changed in Office itself.
const readers = ({ access: a }: { access: Access }) => (a.private ? "Private" : a.everyone ? "Every agent" : [...a.departments, ...(a.agents.length ? [`${a.agents.length} agent${a.agents.length === 1 ? "" : "s"}`] : [])].join(", ") || "Every agent");
const fileInfo = (p: PageInfo) => ({ id: p.id, kind: p.kind, title: p.title, summary: p.summary, folder: p.folder, tags: p.tags, pinned: p.pinned, remindAt: p.remindAt, private: p.access.private, readers: readers(p), protected: p.protected, parent: p.parent, icon: p.icon, position: p.position, attached: p.attached, comments: p.comments, suggestions: p.suggestions, createdAt: p.createdAt, updatedAt: p.updatedAt, updatedBy: p.updatedBy });
const fileText = (p: Page) => ({ ...fileInfo(p), markdown: p.markdown, rev: p.rev, files: p.files.map((f) => ({ id: f.id, name: f.name, type: f.type, size: f.size })) });
// The library: files from the computer. Opening one in the computer's own apps, and who may use it, stay with Office.
const marked = (m?: Mark) => ({ starred: m?.starred ?? false, color: m?.color ?? "", tags: m?.tags ?? [], openedAt: m?.openedAt ?? 0 });
const libFile = (d: LibraryDoc, m?: Mark, versions = 0) => ({ id: d.id, path: d.path, name: d.name, type: d.type, size: d.size, modified: d.modified, readable: d.readable, problem: d.problem, private: d.access.private, readers: readers(d), level: d.level, versions, ...marked(m) });
const libFolder = (f: LibraryFolder, m?: Mark) => ({ path: f.path, name: f.name, files: f.files, folders: f.folders, private: f.access.private, readers: readers(f), ...marked(m) });
const libItems = (v: unknown) => (Array.isArray(v) ? v : []).slice(0, 500).map((i: any) => ({ kind: i?.kind === "folder" ? ("folder" as const) : ("file" as const), path: str(i?.path, 1000) }));
/** The kinds of file an app may make. Sheets and slides come as their screens move. */
const MAKES = new Set(["note", "doc", "page", "sheet", "deck"]);
/** What a new sheet or deck holds before anything is typed. */
const STARTS: Record<string, string> = { sheet: writeFile(emptyFile()), deck: "# Title of the presentation\n\nA line about what it covers\n" };
const filePatch = (p: unknown) => {
  const x = (p ?? {}) as Record<string, unknown>;
  return Object.fromEntries((["title", "folder", "tags", "pinned", "remindAt", "parent", "icon", "position"] as const).filter((k) => x[k] !== undefined).map((k) => [k, x[k]]));
};

/** Each call an app can make, and the permission it needs. Calls on the app's own store need none. */
const CALLS: Record<string, { needs: Permission | null; run: (id: string, args: unknown[]) => unknown }> = {
  // Contacts: people, companies, and everything about them (src/local/contacts.ts). Writing is logged there.
  "contacts.list": { needs: "contacts.read", run: (_, [q]) => ((org) => ({ people: contacts.people(org, str(q)), companies: contacts.companies(org) }))(orgs.active()) },
  "contacts.find": { needs: "contacts.read", run: (_, [f, offset, limit]) => contacts.find(orgs.active(), cleanFilter(f), Number(offset) || 0, Math.min(5000, Number(limit) || 200)) },
  "contacts.overview": {
    needs: "contacts.read",
    run: () => {
      const org = orgs.active();
      return { total: contacts.find(org, {}, 0, 1).total, companies: contacts.companies(org), tags: contacts.tags(org), fields: contacts.fields(org, true), lists: contacts.lists(org), kinds: KINDS.map((id) => ({ id, name: KIND_WORDS[id] })), links: Object.entries(LINK_KINDS).map(([id, [one, two]]) => ({ id, one, two })), removed: ((r) => r.people.length + r.companies.length)(contacts.removed(org)) };
    },
  },
  "contacts.person": { needs: "contacts.read", run: (_, [pid]) => contacts.person(orgs.active(), str(pid)) },
  "contacts.addPerson": { needs: "contacts.write", run: (_, [p]) => contacts.addPerson(orgs.active(), obj(p)) },
  "contacts.updatePerson": { needs: "contacts.write", run: (_, [pid, p]) => contacts.updatePerson(orgs.active(), str(pid), obj(p)) },
  "contacts.removePerson": { needs: "contacts.write", run: (_, [pid]) => (contacts.removePerson(orgs.active(), str(pid)), { ok: true }) },
  "contacts.addNote": { needs: "contacts.write", run: (_, [pid, text]) => contacts.addNote(orgs.active(), str(pid), text) },
  "contacts.updateNote": { needs: "contacts.write", run: (_, [nid, p]) => contacts.updateNote(orgs.active(), str(nid), obj(p)) },
  "contacts.removeNote": { needs: "contacts.write", run: (_, [nid]) => (contacts.removeNote(orgs.active(), str(nid)), { ok: true }) },
  "contacts.importCsv": { needs: "contacts.write", run: (_, [csv]) => contacts.importCsv(orgs.active(), big(csv)) },
  "contacts.preview": { needs: "contacts.read", run: (_, [text, mapping]) => contacts.preview(orgs.active(), big(text), mapping) },
  "contacts.importFile": { needs: "contacts.write", run: (_, [text, o]) => contacts.importFile(orgs.active(), big(text), obj(o)) },
  "contacts.exportCsv": { needs: "contacts.read", run: (_, [sel]) => contacts.exportCsv(orgs.active(), selection(sel)) },
  "contacts.exportVcard": { needs: "contacts.read", run: (_, [sel]) => contacts.exportVcard(orgs.active(), selection(sel)) },
  "contacts.company": { needs: "contacts.read", run: (_, [cid]) => contacts.companyPage(orgs.active(), str(cid)) },
  "contacts.addCompany": { needs: "contacts.write", run: (_, [c]) => contacts.addCompany(orgs.active(), obj(c)) },
  "contacts.updateCompany": { needs: "contacts.write", run: (_, [cid, c]) => contacts.updateCompany(orgs.active(), str(cid), obj(c)) },
  "contacts.removeCompany": { needs: "contacts.write", run: (_, [cid]) => (contacts.removeCompany(orgs.active(), str(cid)), { ok: true }) },
  "contacts.removed": { needs: "contacts.read", run: () => contacts.removed(orgs.active()) },
  "contacts.restore": { needs: "contacts.write", run: (_, [what, rid]) => contacts.restore(orgs.active(), what === "company" ? "company" : "person", str(rid)) },
  "contacts.forget": { needs: "contacts.write", run: (_, [what, rid]) => (contacts.forget(orgs.active(), what === "company" ? "company" : "person", str(rid)), { ok: true }) },
  "contacts.addTag": { needs: "contacts.write", run: (_, [name, color]) => contacts.addTag(orgs.active(), name, color) },
  "contacts.updateTag": { needs: "contacts.write", run: (_, [tid, p]) => contacts.updateTag(orgs.active(), str(tid), obj(p)) },
  "contacts.removeTag": { needs: "contacts.write", run: (_, [tid]) => (contacts.removeTag(orgs.active(), str(tid)), { ok: true }) },
  "contacts.addField": { needs: "contacts.write", run: (_, [f]) => contacts.addField(orgs.active(), obj(f)) },
  "contacts.updateField": { needs: "contacts.write", run: (_, [fid, p]) => contacts.updateField(orgs.active(), str(fid), obj(p)) },
  "contacts.removeField": { needs: "contacts.write", run: (_, [fid]) => (contacts.removeField(orgs.active(), str(fid)), { ok: true }) },
  "contacts.restoreField": { needs: "contacts.write", run: (_, [fid]) => contacts.restoreField(orgs.active(), str(fid)) },
  "contacts.saveList": { needs: "contacts.write", run: (_, [name, f, lid]) => contacts.saveList(orgs.active(), name, f, lid ? str(lid) : undefined) },
  "contacts.removeList": { needs: "contacts.write", run: (_, [lid]) => (contacts.removeList(orgs.active(), str(lid)), { ok: true }) },
  "contacts.relate": { needs: "contacts.write", run: (_, [a, b, how, note]) => contacts.relate(orgs.active(), str(a), str(b), how, note) },
  "contacts.unrelate": { needs: "contacts.write", run: (_, [lid]) => (contacts.unrelate(orgs.active(), str(lid)), { ok: true }) },
  "contacts.bulk": { needs: "contacts.write", run: (_, [sel, change]) => contacts.bulk(orgs.active(), selection(sel), obj(change)) },
  "contacts.twins": { needs: "contacts.read", run: () => contacts.twins(orgs.active()) },
  "contacts.notTwins": { needs: "contacts.write", run: (_, [a, b]) => (contacts.notTwins(orgs.active(), str(a), str(b)), { ok: true }) },
  "contacts.merge": { needs: "contacts.write", run: (_, [keep, gone, pick]) => contacts.merge(orgs.active(), str(keep), str(gone), obj(pick)) },
  "sales.list": { needs: "sales.read", run: () => ({ deals: deals.list(orgs.active()), stages: STAGES.map((id) => ({ id, name: STAGE_WORDS[id] })) }) },
  "sales.add": { needs: "sales.write", run: (_, [d]) => deals.add(orgs.active(), (d ?? {}) as object) },
  "sales.update": { needs: "sales.write", run: (_, [id, d]) => deals.update(orgs.active(), str(id), (d ?? {}) as object) },
  "sales.remove": { needs: "sales.write", run: (_, [id]) => (deals.remove(orgs.active(), str(id)), { ok: true }) },
  "files.list": {
    needs: "files.read",
    run: (_, [kind]) => {
      const org = orgs.active();
      // Workspace pages are the Workspace's tree, in its order; the rest are Office's files, newest first.
      if (kind === "page") return { files: workspace.tree(org).filter((p) => p.kind === "page").map(fileInfo), folders: [], notebooks: [], tags: [] };
      const o = workspace.office(org);
      return { files: o.files.filter((f) => !kind || f.kind === kind).map(fileInfo), folders: o.folders, notebooks: o.notebooks, tags: o.tags };
    },
  },
  "files.get": { needs: "files.read", run: (_, [fid]) => fileText(workspace.get(orgs.active(), str(fid))) },
  "files.add": {
    needs: "files.write",
    run: (_, [f]) => {
      const x = (f ?? {}) as Record<string, unknown>;
      if (!MAKES.has(String(x.kind))) throw new AppError(400, "An app can make a note, a document, a sheet, a deck of slides or a workspace page.");
      return fileText(workspace.create(orgs.active(), null, { kind: x.kind, title: x.title, folder: x.folder, tags: x.tags, markdown: typeof x.markdown === "string" ? x.markdown : STARTS[String(x.kind)], ...(x.kind === "page" ? { parent: x.parent, icon: x.icon } : {}) }));
    },
  },
  "files.save": { needs: "files.write", run: (_, [fid, markdown, baseRev]) => fileText(workspace.save(orgs.active(), str(fid), typeof markdown === "string" ? markdown : "", baseRev ?? undefined)) },
  "files.update": { needs: "files.write", run: (_, [fid, p]) => fileText(workspace.update(orgs.active(), str(fid), filePatch(p))) },
  "files.remove": { needs: "files.write", run: (_, [fid]) => (workspace.archive(orgs.active(), str(fid)), { ok: true }) },
  // An agent's change waiting for the owner: what it would make the file, and the owner's answer to it.
  "files.suggestions": { needs: "files.read", run: (_, [fid]) => workspace.suggestions(orgs.active(), str(fid, 64)).map((g) => ({ id: g.id, author: g.authorName, note: g.note, markdown: g.markdown, createdAt: g.createdAt, stale: g.stale })) },
  "files.decide": { needs: "files.write", run: (_, [sid, decision, replace]) => fileText(workspace.decide(orgs.active(), str(sid, 64), decision === "accept" ? "accept" : "decline", replace === true).page) },
  "files.templates": { needs: "files.read", run: () => workspace.templates() },
  "files.addTemplate": { needs: "files.write", run: (_, [tid]) => fileText(workspace.addTemplate(orgs.active(), str(tid, 80))) },
  /** Words inside documents, notes, pages, sheets and decks, as Office's own search finds them. */
  "files.search": { needs: "files.read", run: (_, [q]) => workspace.search(orgs.active(), null, str(q, 200), 40) },
  /** Ready-made documents, sheets and decks, and making a new file from one. */
  "files.officeTemplates": { needs: "files.read", run: () => listOfficeTemplates() },
  "files.useOfficeTemplate": { needs: "files.write", run: (_, [tid]) => fileText(useOfficeTemplate(orgs.active(), str(tid, 80))) },
  "files.clip": { needs: "files.write", run: async (_, [url]) => fileText(await workspace.clip(orgs.active(), str(url, 2000))) },
  "library.list": {
    needs: "files.read",
    run: async () => {
      const org = orgs.active();
      await syncLibrary(org).catch(() => {});
      const marks = drive.marks(org);
      const versions = drive.versionCounts(org);
      return { files: library.list(org).map((d) => libFile(d, marks.get(d.path), versions.get(d.path))), folders: library.folders(org).map((f) => libFolder(f, marks.get(f.path))), deleted: library.deleted(org).length, tags: drive.tags(org) };
    },
  },
  // The drive: stars, colours, tags, recent, earlier versions, Deleted, search and what takes up room (drive.ts).
  "library.mark": { needs: "files.write", run: (_, [p, patch]) => drive.mark(orgs.active(), str(p, 1000), obj(patch)) },
  "library.opened": { needs: "files.read", run: (_, [p]) => (drive.opened(orgs.active(), str(p, 1000)), { ok: true }) },
  "library.versions": { needs: "files.read", run: (_, [p]) => drive.versions(orgs.active(), str(p, 1000)) },
  "library.restoreVersion": { needs: "files.write", run: (_, [p, vid]) => drive.restoreVersion(orgs.active(), str(p, 1000), str(vid, 40)) },
  "library.search": {
    needs: "files.read",
    run: async (_, [q]) => {
      const org = orgs.active();
      await syncLibrary(org).catch(() => {});
      return library.search(org, null, str(q, 200), 30);
    },
  },
  "library.summary": { needs: "files.read", run: () => drive.summary(orgs.active()) },
  "library.deleted": { needs: "files.read", run: () => library.deleted(orgs.active()) },
  "library.restore": { needs: "files.write", run: (_, [tid]) => library.restore(orgs.active(), str(tid, 40)) },
  "library.purge": { needs: "files.write", run: (_, [tid]) => library.purge(orgs.active(), tid === "all" ? "all" : str(tid, 40)) },
  "library.text": { needs: "files.read", run: (_, [id]) => library.read(orgs.active(), null, Number(id), 1, 60_000) },
  "library.makeFolder": { needs: "files.write", run: (_, [parent, name]) => library.makeFolder(orgs.active(), str(parent, 1000), str(name)) },
  "library.move": { needs: "files.write", run: (_, [items, to, name]) => library.move(orgs.active(), libItems(items), str(to, 1000), name === undefined || name === null ? undefined : str(name)) },
  "library.copy": { needs: "files.write", run: (_, [items, to]) => library.copy(orgs.active(), libItems(items), str(to, 1000)) },
  "library.remove": { needs: "files.write", run: async (_, [items]) => (await library.remove(orgs.active(), libItems(items)), { ok: true }) },
  "storage.get": { needs: null, run: (id, [key]) => readJson<Record<string, unknown>>(storeFile(id), {})[str(key, 100)] ?? null },
  "storage.set": {
    needs: null,
    run: (id, [key, value]) => {
      const all = { ...readJson<Record<string, unknown>>(storeFile(id), {}), [str(key, 100)]: value };
      if (JSON.stringify(all).length > STORE_LIMIT) throw new AppError(413, "This app's own store is full.");
      fs.mkdirSync(path.dirname(storeFile(id)), { recursive: true });
      writeJson(storeFile(id), all);
      return { ok: true };
    },
  },
  "storage.remove": {
    needs: null,
    run: (id, [key]) => {
      const all = readJson<Record<string, unknown>>(storeFile(id), {});
      delete all[str(key, 100)];
      if (fs.existsSync(storeFile(id))) writeJson(storeFile(id), all);
      return { ok: true };
    },
  },
};

/** Whether an added app may do something its page offers (handing work to the team, say). */
export function appMay(id: string, permission: Permission) {
  const pkg = getConfig().apps?.includes(id) ? installed(id) : null;
  return Boolean(pkg?.manifest.permissions.includes(permission));
}

/** Runs one call from an app's page, if the app is added and its manifest asked for what the call needs. */
export async function appCall(id: string, name: unknown, args: unknown) {
  const pkg = getConfig().apps?.includes(id) ? installed(id) : null;
  if (!pkg) throw new AppError(404, "That app is not added.");
  const c = typeof name === "string" && Object.hasOwn(CALLS, name) ? CALLS[name] : null;
  if (!c) throw new AppError(400, `Talqava has no "${str(name, 60)}" for apps.`);
  if (c.needs && !pkg.manifest.permissions.includes(c.needs)) throw new AppError(403, `${pkg.manifest.name} did not ask to ${PERMISSIONS[c.needs].replace(/^./, (ch) => ch.toLowerCase())}, so it may not.`);
  return c.run(id, Array.isArray(args) ? args.slice(0, 5) : []);
}
