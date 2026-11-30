// A shared organization's pages and memory, kept in step between computers.
//
// Each row is a record: a page (its title, place, settings and text) or a memory entry. Before a round,
// this computer's rows are compared with the records as the last round left them, and what differs goes out; after
// the round, what others changed is written into the database. Which rows were here at the end of the last round is
// kept too, so a row missing now was deleted here, and not one that never arrived.
//
// Some things stay on each computer: a page locked to its owner (private) never leaves it, and whether a page is
// pinned or has a reminder is each person's own. Page history, suggestions, comments and attached files are not shared
// yet. A page someone else deletes is moved to Deleted here, as the app's own delete does.
import type { DatabaseSync } from "node:sqlite";
import { openOrgDb } from "../library.ts";
import { orgMemory } from "../orgmemory.ts";
import { reindexPage, workspaceDb } from "../workspace.ts";
import type { SyncEngine } from "./sync.ts";

export const DATABASE_TEXT: Record<string, string[]> = { page: ["markdown"], memory: ["text"] };
/** Columns of a page that are each person's own. */
const PAGE_OWN = new Set(["id", "pinned", "remind_at"]);

const q = (name: string) => `"${name.replace(/"/g, '""')}"`;
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const columnsOf = (d: DatabaseSync, table: string) => (d.prepare(`pragma table_info(${table})`).all() as unknown as { name: string }[]).map((c) => c.name);
const isPrivate = (access: unknown) => {
  try {
    return Boolean(access && JSON.parse(String(access)).private);
  } catch {
    return false;
  }
};

interface Source {
  kind: string;
  rows: () => { id: string; fields: Record<string, unknown> }[];
}

function sources(orgId: string): Source[] {
  const pages = workspaceDb(orgId);
  orgMemory.list(orgId); // makes the memory table on a computer that has never used it
  const memory = openOrgDb(orgId);
  const pageColumns = columnsOf(pages, "pages").filter((c) => !PAGE_OWN.has(c));
  const shared = () => (pages.prepare("select * from pages").all() as unknown as Record<string, unknown>[]).filter((r) => !isPrivate(r.access));
  return [
    {
      kind: "page",
      rows: () => {
        const text = new Map((pages.prepare("select page, markdown from page_content").all() as unknown as { page: string; markdown: string }[]).map((r) => [r.page, r.markdown]));
        return shared().map((r) => ({ id: String(r.id), fields: { ...Object.fromEntries(pageColumns.map((c) => [c, r[c] ?? null])), markdown: text.get(String(r.id)) ?? "" } }));
      },
    },
    { kind: "memory", rows: () => (memory.prepare("select id, shelf, key, text, by, kind, created_at, updated_at from memory").all() as unknown as Record<string, unknown>[]).map((r) => ({ id: String(r.id), fields: { ...r, id: undefined } })) },
  ];
}

/** The rows this computer had at the end of the last round, by kind. */
export type SeenRows = Record<string, string[]>;

/** Queues what changed in pages and memory on this computer since the last round. */
export function sendDatabase(engine: SyncEngine<unknown>, orgId: string, seen: SeenRows): number {
  let changes = 0;
  for (const s of sources(orgId)) {
    const here = s.rows();
    const ids = new Set(here.map((r) => r.id));
    for (const r of here) {
      const known = engine.get(s.kind, r.id) ?? {};
      const patch: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(r.fields)) if (v !== undefined && !same(known[k], v)) patch[k] = v;
      if (Object.keys(patch).length) {
        engine.change(s.kind, r.id, patch);
        changes++;
      }
    }
    // Here at the end of the last round and gone now: deleted here (or made private).
    const before = new Set(seen[s.kind] ?? []);
    for (const r of engine.list(s.kind))
      if (!ids.has(r.id) && before.has(r.id)) {
        engine.remove(s.kind, r.id);
        changes++;
      }
  }
  return changes;
}

/** Writes what others changed into this computer's pages and memory, and notes which rows are here now. */
export function receiveDatabase(engine: SyncEngine<unknown>, orgId: string, seen: SeenRows): { changed: number; problems: { what: string; problem: string }[] } {
  const d = workspaceDb(orgId);
  orgMemory.list(orgId);
  const problems: { what: string; problem: string }[] = [];
  let changed = 0;
  const pageColumns = new Set(columnsOf(d, "pages").filter((c) => !PAGE_OWN.has(c)));
  const memoryColumns = new Set(columnsOf(d, "memory").filter((c) => c !== "id"));
  const local = new Map((d.prepare("select * from pages").all() as unknown as Record<string, unknown>[]).map((r) => [String(r.id), r]));
  const touched = new Set<string>();
  const upsert = (table: string, key: string, id: string, fields: Record<string, unknown>, allowed: Set<string>) => {
    const cols = Object.keys(fields).filter((c) => allowed.has(c));
    const exists = d.prepare(`select 1 from ${table} where ${q(key)} = ?`).get(id);
    if (exists) {
      if (cols.length) d.prepare(`update ${table} set ${cols.map((c) => `${q(c)} = ?`).join(", ")} where ${q(key)} = ?`).run(...cols.map((c) => fields[c] as never), id);
    } else d.prepare(`insert into ${table} (${[key, ...cols].map(q).join(", ")}) values (${[key, ...cols].map(() => "?").join(", ")})`).run(id, ...cols.map((c) => fields[c] as never));
  };
  const attempt = (what: string, fn: () => boolean) => {
    try {
      if (fn()) changed++;
    } catch (err) {
      problems.push({ what, problem: (err as Error).message });
    }
  };

  const pages = new Map(engine.list("page").map((r) => [r.id, r.fields]));
  for (const [id, fields] of pages)
    attempt(`page ${id}`, () => {
      const mine = local.get(id);
      // A page made private here stays here, whatever arrives for it.
      if (mine && isPrivate(mine.access)) return false;
      let did = false;
      if (!mine || ![...pageColumns].every((c) => !(c in fields) || same(fields[c], mine[c]))) {
        upsert("pages", "id", id, fields, pageColumns);
        did = true;
      }
      const was = d.prepare("select markdown, rev from page_content where page = ?").get(id) as { markdown: string; rev: number } | undefined;
      const markdown = String(fields.markdown ?? "");
      if ("markdown" in fields && was?.markdown !== markdown) {
        // Someone else's edit is the next revision here, so it shows in the page's history.
        const rev = (was?.rev ?? 0) + 1;
        d.prepare("insert into page_content (page, markdown, rev) values (?, ?, ?) on conflict(page) do update set markdown = excluded.markdown, rev = excluded.rev").run(id, markdown, rev);
        d.prepare("insert into page_revisions (page, rev, markdown, title, author, task, at) values (?, ?, ?, ?, ?, null, ?)").run(id, rev, markdown, String(fields.title ?? mine?.title ?? ""), String(fields.updated_by ?? "Someone else"), new Date().toISOString());
        did = true;
      }
      if (did) touched.add(id);
      return did;
    });
  // Deleted elsewhere: moved to Deleted here, as the app's own delete does.
  for (const [id, mine] of local)
    if (!pages.has(id) && !isPrivate(mine.access) && !mine.archived && engine.everHad("page", id))
      attempt(`page ${id}`, () => (d.prepare("update pages set archived = 1, updated_at = ? where id = ?").run(new Date().toISOString(), id), true));
  for (const id of touched) {
    const page = d.prepare("select title from pages where id = ?").get(id) as { title: string } | undefined;
    const text = d.prepare("select markdown from page_content where page = ?").get(id) as { markdown: string } | undefined;
    if (page) reindexPage(d, id, page.title, text?.markdown ?? "");
  }

  const entries = engine.list("memory");
  const ids = new Set(entries.map((r) => r.id));
  for (const r of entries)
    attempt(`memory ${r.id}`, () => {
      const mine = d.prepare("select * from memory where id = ?").get(r.id) as Record<string, unknown> | undefined;
      if (mine && [...memoryColumns].every((c) => !(c in r.fields) || same(r.fields[c], mine[c]))) return false;
      upsert("memory", "id", r.id, r.fields, memoryColumns);
      return true;
    });
  for (const { id } of d.prepare("select id from memory").all() as unknown as { id: string }[])
    if (!ids.has(id) && engine.everHad("memory", id)) attempt(`memory ${id}`, () => (d.prepare("delete from memory where id = ?").run(id), true));
  for (const s of sources(orgId)) seen[s.kind] = s.rows().map((r) => r.id);
  return { changed, problems };
}
