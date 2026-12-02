// The Files drive: what Talqava Files adds to the library's real files on this computer (library.ts), so it works as a
// full drive with no account: stars, colours and tags, recently opened, earlier versions, zip downloads, and a
// storage summary. Everything here is on this computer, in the organization's own database and folder.
//
// Marks and versions follow a file by its place in the library. library.ts calls followMove and forget when files
// move or are deleted, so they never point at the wrong file.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { DATA } from "./store.ts";
import { underHold } from "./hold.ts";
import type { Org } from "./orgs.ts";
import { ensureFolders, library, libraryFolder, openOrgDb, syncLibrary } from "./library.ts";

/** Earlier versions kept per file, and for how long. */
export const KEEP_VERSIONS = 20;
export const KEEP_VERSION_DAYS = 90;
/** The colours a file or folder can be marked with. */
export const COLORS = ["red", "orange", "yellow", "green", "blue", "purple", "gray"] as const;
/** A zip download holds at most this much, so it never fills the computer's memory. */
const ZIP_MOST = 500_000_000;
const MAX_FILE = 60_000_000;

export interface Mark {
  path: string;
  starred: boolean;
  color: string;
  tags: string[];
  openedAt: number;
}

export interface Version {
  id: string;
  path: string;
  at: number;
  size: number;
}

const versionsHome = (orgId: string) => path.join(DATA, "organizations", orgId, "Versions");
const likePrefix = (p: string) => `${p.replace(/[\\%_]/g, (c) => `\\${c}`)}/%`;

function db(orgId: string) {
  const d = openOrgDb(orgId);
  d.exec(`
    create table if not exists drive_marks (
      path text primary key,
      starred integer not null default 0,
      color text not null default '',
      tags text not null default '[]',
      opened_at integer not null default 0
    );
    create table if not exists drive_versions (
      id text primary key,
      path text not null,
      at integer not null,
      size integer not null
    );
    create index if not exists drive_versions_path on drive_versions(path, at);
  `);
  return d;
}

const clean = (p: unknown) =>
  String(p ?? "")
    .split(/[\\/]+/)
    .filter((x) => x && x !== "." && x !== "..")
    .join("/");
const cleanTag = (t: unknown) => String(t ?? "").replace(/[\x00-\x1f]/g, "").trim().slice(0, 40);

type MarkRow = { path: string; starred: number; color: string; tags: string; opened_at: number };
const toMark = (r: MarkRow): Mark => ({ path: r.path, starred: r.starred === 1, color: r.color, tags: JSON.parse(r.tags), openedAt: r.opened_at });

export const drive = {
  /** Every mark in the organization, by path. */
  marks(org: Org): Map<string, Mark> {
    return new Map((db(org.id).prepare("select * from drive_marks").all() as unknown as MarkRow[]).map((r) => [r.path, toMark(r)]));
  },

  /** Stars, colours and tags on files and folders. A mark with nothing left on it is forgotten. */
  mark(org: Org, rel: unknown, patch: { starred?: unknown; color?: unknown; tags?: unknown }): Mark {
    const p = clean(rel);
    if (!p) throw new Error("Choose a file or folder.");
    const d = db(org.id);
    const now = d.prepare("select * from drive_marks where path = ?").get(p) as unknown as MarkRow | undefined;
    const m: Mark = now ? toMark(now) : { path: p, starred: false, color: "", tags: [], openedAt: 0 };
    if (patch.starred !== undefined) m.starred = patch.starred === true;
    if (patch.color !== undefined) {
      if (patch.color !== "" && !COLORS.includes(patch.color as (typeof COLORS)[number])) throw new Error("That is not one of the colours.");
      m.color = String(patch.color);
    }
    if (patch.tags !== undefined) {
      if (!Array.isArray(patch.tags)) throw new Error("Tags come as a list.");
      m.tags = [...new Set(patch.tags.map(cleanTag).filter(Boolean))].slice(0, 20);
    }
    if (!m.starred && !m.color && !m.tags.length && !m.openedAt) d.prepare("delete from drive_marks where path = ?").run(p);
    else d.prepare("insert into drive_marks (path, starred, color, tags, opened_at) values (?, ?, ?, ?, ?) on conflict(path) do update set starred = excluded.starred, color = excluded.color, tags = excluded.tags, opened_at = excluded.opened_at").run(p, m.starred ? 1 : 0, m.color, JSON.stringify(m.tags), m.openedAt);
    return m;
  },

  /** Notes that a file was opened, for Recent. */
  opened(org: Org, rel: unknown, at = Date.now()) {
    const p = clean(rel);
    if (!p) return;
    db(org.id).prepare("insert into drive_marks (path, opened_at) values (?, ?) on conflict(path) do update set opened_at = excluded.opened_at").run(p, at);
  },

  /** Every tag in use, with how many files and folders carry it. */
  tags(org: Org): { name: string; count: number }[] {
    const n = new Map<string, number>();
    for (const m of drive.marks(org).values()) for (const t of m.tags) n.set(t, (n.get(t) ?? 0) + 1);
    return [...n].map(([name, count]) => ({ name, count })).sort((a, b) => a.name.localeCompare(b.name));
  },

  /** Called by library.ts when files or a folder move, so marks and versions go with them. */
  followMove(orgId: string, from: string, to: string, folder: boolean) {
    const d = db(orgId);
    for (const table of ["drive_marks", "drive_versions"]) {
      d.prepare(`update ${table} set path = ? where path = ?`).run(to, from);
      if (folder) d.prepare(`update ${table} set path = ? || substr(path, ?) where path like ? escape '\\'`).run(to, from.length + 1, likePrefix(from));
    }
  },

  /** Called by library.ts when files are deleted for good. Marks go; versions go with the file. */
  forget(orgId: string, rel: string) {
    // Something new may have been put in its place since; that keeps its own marks and versions.
    if (fs.existsSync(path.join(libraryFolder(orgId), rel)) || underHold()) return;
    const d = db(orgId);
    d.prepare("delete from drive_marks where path = ? or path like ? escape '\\'").run(rel, likePrefix(rel));
    const gone = d.prepare("select id from drive_versions where path = ? or path like ? escape '\\'").all(rel, likePrefix(rel)) as unknown as { id: string }[];
    for (const v of gone) fs.rmSync(path.join(versionsHome(orgId), v.id), { force: true });
    d.prepare("delete from drive_versions where path = ? or path like ? escape '\\'").run(rel, likePrefix(rel));
  },

  /** Earlier versions of a file, newest first. Old ones past the limits are removed on the way. */
  versions(org: Org, rel: unknown): Version[] {
    const p = clean(rel);
    const d = db(org.id);
    const all = d.prepare("select * from drive_versions where path = ? order by at desc").all(p) as unknown as Version[];
    const cutoff = Date.now() - KEEP_VERSION_DAYS * 86_400_000;
    // Under a legal hold every earlier version is kept, however many or old (F68).
    const keep = all.filter((v, i) => fs.existsSync(path.join(versionsHome(org.id), v.id)) && (underHold() || (i < KEEP_VERSIONS && v.at >= cutoff)));
    for (const v of all) if (!keep.includes(v)) fs.rmSync(path.join(versionsHome(org.id), v.id), { force: true }), d.prepare("delete from drive_versions where id = ?").run(v.id);
    return keep;
  },

  /** How many earlier versions each file has, for the list. */
  versionCounts(org: Org): Map<string, number> {
    return new Map((db(org.id).prepare("select path, count(*) as n from drive_versions group by path").all() as unknown as { path: string; n: number }[]).map((r) => [r.path, r.n]));
  },

  /** Keeps the file as it is now as an earlier version. */
  keepVersion(org: Org, rel: string): Version | null {
    const full = path.join(ensureFolders(org), rel);
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) return null;
    const v: Version = { id: crypto.randomBytes(8).toString("hex"), path: rel, at: Date.now(), size: fs.statSync(full).size };
    fs.mkdirSync(versionsHome(org.id), { recursive: true });
    fs.copyFileSync(full, path.join(versionsHome(org.id), v.id));
    db(org.id).prepare("insert into drive_versions (id, path, at, size) values (?, ?, ?, ?)").run(v.id, v.path, v.at, v.size);
    drive.versions(org, rel);
    return v;
  },

  /** Puts new contents in place of a file, keeping what was there as an earlier version. */
  async replace(org: Org, rel: unknown, data: Buffer): Promise<{ path: string; kept: Version | null }> {
    const p = clean(rel);
    if (!data.length) throw new Error("That file is empty.");
    if (data.length > MAX_FILE) throw new Error("That file is larger than 60 MB.");
    const full = path.join(ensureFolders(org), p);
    if (!fs.existsSync(full)) return { path: (await library.add(org, path.basename(p), data, path.dirname(p) === "." ? "" : path.dirname(p))).path, kept: null };
    const kept = drive.keepVersion(org, p);
    fs.writeFileSync(full, data);
    await syncLibrary(org);
    return { path: p, kept };
  },

  /** Brings back an earlier version. What is there now becomes a version itself, so nothing is lost. */
  async restoreVersion(org: Org, rel: unknown, id: unknown): Promise<{ path: string }> {
    const p = clean(rel);
    const v = drive.versions(org, p).find((x) => x.id === id);
    if (!v) throw new Error("That version is not kept any more.");
    const data = fs.readFileSync(path.join(versionsHome(org.id), v.id));
    await drive.replace(org, p, data);
    return { path: p };
  },

  /** The bytes of an earlier version, to show or save. */
  versionData(org: Org, rel: unknown, id: unknown): Buffer {
    const v = drive.versions(org, rel).find((x) => x.id === id);
    if (!v) throw new Error("That version is not kept any more.");
    return fs.readFileSync(path.join(versionsHome(org.id), v.id));
  },

  /** Files and folders as one zip, kept as they are (no squeezing, so it is fast and safe). */
  zip(org: Org, items: { kind: "file" | "folder"; path: string }[]): Buffer {
    const root = ensureFolders(org);
    const files: { name: string; full: string }[] = [];
    const add = (rel: string) => {
      const full = path.join(root, rel);
      if (!full.startsWith(root + path.sep) || !fs.existsSync(full)) return;
      const stat = fs.statSync(full);
      if (stat.isFile()) files.push({ name: rel, full });
      else if (stat.isDirectory()) for (const n of fs.readdirSync(full)) if (!n.startsWith(".")) add(`${rel}/${n}`);
    };
    for (const i of items) add(clean(i.path));
    if (!files.length) throw new Error("There is nothing to download.");
    // Names inside the zip start at the items chosen, not at the top of the library.
    const base = (() => {
      const parents = items.map((i) => clean(i.path).split("/").slice(0, -1).join("/"));
      return parents.every((p) => p === parents[0]) && parents[0] ? `${parents[0]}/` : "";
    })();
    let total = 0;
    const entries = files.map((f) => {
      const data = fs.readFileSync(f.full);
      total += data.length;
      if (total > ZIP_MOST) throw new Error("That is more than 500 MB. Choose fewer files, or open the folder on this computer.");
      return { name: f.name.startsWith(base) ? f.name.slice(base.length) : f.name, data };
    });
    return makeZip(entries);
  },

  /** What takes up room: by top folder, by kind of file, and the largest files. */
  summary(org: Org) {
    const docs = library.list(org);
    const byFolder = new Map<string, number>();
    const byKind = new Map<string, number>();
    for (const d of docs) {
      const top = d.path.includes("/") ? d.path.slice(0, d.path.indexOf("/")) : "";
      byFolder.set(top, (byFolder.get(top) ?? 0) + d.size);
      byKind.set(d.type || "other", (byKind.get(d.type || "other") ?? 0) + d.size);
    }
    const sorted = (m: Map<string, number>) => [...m].map(([name, bytes]) => ({ name, bytes })).sort((a, b) => b.bytes - a.bytes);
    let versions = 0;
    for (const v of db(org.id).prepare("select size from drive_versions").all() as unknown as { size: number }[]) versions += v.size;
    return { files: docs.length, bytes: docs.reduce((n, d) => n + d.size, 0), versions, byFolder: sorted(byFolder), byKind: sorted(byKind).slice(0, 8), largest: [...docs].sort((a, b) => b.size - a.size).slice(0, 10).map((d) => ({ id: d.id, path: d.path, size: d.size })), duplicates: drive.duplicates(org) };
  },

  /** Files kept more than once: the same contents under different names or folders, largest waste first. */
  duplicates(org: Org): { size: number; paths: string[] }[] {
    const rows = openOrgDb(org.id).prepare("select path, size, hash from documents where size > 0").all() as unknown as { path: string; size: number; hash: string }[];
    const same = new Map<string, { size: number; paths: string[] }>();
    for (const r of rows) {
      const key = `${r.hash}:${r.size}`;
      const g = same.get(key) ?? { size: r.size, paths: [] };
      g.paths.push(r.path);
      same.set(key, g);
    }
    return [...same.values()]
      .filter((g) => g.paths.length > 1)
      .map((g) => ({ size: g.size, paths: g.paths.sort() }))
      .sort((a, b) => b.size * (b.paths.length - 1) - a.size * (a.paths.length - 1))
      .slice(0, 50);
  },
};

/** A plain zip file (stored, not compressed), with UTF-8 names. */
export function makeZip(entries: { name: string; data: Buffer }[]): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  const now = new Date();
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | Math.floor(now.getSeconds() / 2);
  const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  for (const e of entries) {
    const name = Buffer.from(e.name, "utf8");
    const crc = zlib.crc32(e.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(e.data.length, 18);
    local.writeUInt32LE(e.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    const head = Buffer.alloc(46);
    head.writeUInt32LE(0x02014b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(20, 6);
    head.writeUInt16LE(0x0800, 8);
    head.writeUInt16LE(0, 10);
    head.writeUInt16LE(time, 12);
    head.writeUInt16LE(date, 14);
    head.writeUInt32LE(crc, 16);
    head.writeUInt32LE(e.data.length, 20);
    head.writeUInt32LE(e.data.length, 24);
    head.writeUInt16LE(name.length, 28);
    head.writeUInt32LE(offset, 42);
    central.push(head, name);
    parts.push(local, name, e.data);
    offset += 30 + name.length + e.data.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, dir, end]);
}
