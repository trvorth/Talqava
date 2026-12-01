// Deals: the sales pipeline, as shared records beside the people and companies in Contacts.
//
// A deal is a sale being worked on: what it is, who it is with (a person in Contacts, and so their company), what it
// is worth, when it should close, and how far along it is. Like Contacts, deals are kept by Office itself in the
// organization's database, not by the Sales app, so removing the app keeps them, and agents and later apps
// (invoicing, say) mean the same deal.
import type { DatabaseSync } from "node:sqlite";
import { newId } from "./store.ts";
import { orgs } from "./orgs.ts";
import type { Org } from "./orgs.ts";
import { openOrgDb } from "./library.ts";
import { audit } from "./audit.ts";
import { contacts, onMerge, type By } from "./contacts.ts";
import { defineTool } from "../core/tooling.ts";
import type { Tool } from "../core/types.ts";

// When two people in Contacts are merged, their deals go with the one kept. Before Sales was ever opened there is
// no deals table, and nothing to move.
onMerge((d, from, to) => {
  if (d.prepare("select 1 from sqlite_master where type = 'table' and name = 'deals'").get()) d.prepare("update deals set person = ? where person = ?").run(to, from);
});

/** How far along a deal is, in order. Won and lost are closed. */
export const STAGES = ["lead", "talking", "proposal", "won", "lost"] as const;
export type Stage = (typeof STAGES)[number];
export const STAGE_WORDS: Record<Stage, string> = { lead: "New lead", talking: "Talking", proposal: "Proposal sent", won: "Won", lost: "Lost" };

export interface Deal {
  id: string;
  title: string;
  stage: Stage;
  /** What it is worth, in the business's own currency, in whole units with cents. */
  value: number;
  /** A person in Contacts, or none. Their name and company are filled in when read. */
  person: string | null;
  personName: string;
  companyName: string;
  /** The day it should close by, YYYY-MM-DD, or "". */
  closeBy: string;
  note: string;
  closedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

type Row = Record<string, string | number | null>;
const ready = new WeakSet<DatabaseSync>();
const now = () => new Date().toISOString();
const plain = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v) : "");
const text = (v: unknown, max: number) => plain(v).replace(/\s+/g, " ").trim().slice(0, max);
const OWNER: By = { id: "owner", name: "You" };
const record = (by: By, action: string, detail?: string) => audit({ actor: by.id === "owner" ? "owner" : "agent", actorName: by.name, kind: "contacts", action, detail });

function db(orgId: string): DatabaseSync {
  const d = openOrgDb(orgId);
  if (ready.has(d)) return d;
  d.exec(`
    create table if not exists deals (
      id text primary key,
      title text not null,
      stage text not null,
      value real not null default 0,
      person text,
      close_by text not null default '',
      note text not null default '',
      closed_at text,
      created_at text not null,
      updated_at text not null
    );
    create index if not exists deals_stage on deals (stage, updated_at);
  `);
  ready.add(d);
  return d;
}

/** People's names and companies, by id, from Contacts. */
function names(org: Org): Map<string, { name: string; company: string }> {
  return new Map(contacts.people(org, "").map((p) => [p.id, { name: p.name, company: p.companyName }]));
}
const deal = (r: Row, who: Map<string, { name: string; company: string }>): Deal => {
  const p = r.person ? who.get(String(r.person)) : undefined;
  return { id: String(r.id), title: String(r.title), stage: String(r.stage) as Stage, value: Number(r.value), person: p ? String(r.person) : null, personName: p?.name ?? "", companyName: p?.company ?? "", closeBy: String(r.close_by), note: String(r.note), closedAt: r.closed_at ? String(r.closed_at) : null, createdAt: String(r.created_at), updatedAt: String(r.updated_at) };
};

const stageOf = (v: unknown): Stage | null => (STAGES.includes(v as Stage) ? (v as Stage) : null);
function money(v: unknown): number {
  const n = typeof v === "number" ? v : Number(plain(v).replace(/[^\d.-]/g, ""));
  if (!Number.isFinite(n) || n < 0 || n > 1e12) throw new Error("Type what the deal is worth as a number, e.g. 2500.");
  return Math.round(n * 100) / 100;
}
const day = (v: unknown) => {
  const s = plain(v).trim();
  if (!s) return "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s))) throw new Error("Give the close date as a day, e.g. 2026-12-31.");
  return s;
};

export const deals = {
  list(org: Org): Deal[] {
    const who = names(org);
    return (db(org.id).prepare("select * from deals order by updated_at desc").all() as unknown as Row[]).map((r) => deal(r, who));
  },

  get(org: Org, id: string): Deal {
    const r = db(org.id).prepare("select * from deals where id = ?").get(String(id)) as Row | undefined;
    if (!r) throw new Error("There is no such deal.");
    return deal(r, names(org));
  },

  add(org: Org, input: { title?: unknown; stage?: unknown; value?: unknown; person?: unknown; closeBy?: unknown; note?: unknown }, by: By = OWNER): Deal {
    const title = text(input.title, 160);
    if (!title) throw new Error("Give the deal a name, e.g. “Spring catering for Reyes Bakery”.");
    const person = plain(input.person) ? (contacts.person(org, plain(input.person)), plain(input.person)) : null;
    const stage = stageOf(input.stage) ?? "lead";
    const at = now();
    const id = newId();
    db(org.id)
      .prepare("insert into deals (id, title, stage, value, person, close_by, note, closed_at, created_at, updated_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(id, title, stage, input.value === undefined || input.value === "" ? 0 : money(input.value), person, day(input.closeBy), text(input.note, 2000), stage === "won" || stage === "lost" ? at : null, at, at);
    record(by, `Added the deal “${title}”`, STAGE_WORDS[stage]);
    return this.get(org, id);
  },

  update(org: Org, id: string, input: { title?: unknown; stage?: unknown; value?: unknown; person?: unknown; closeBy?: unknown; note?: unknown }, by: By = OWNER): Deal {
    const was = this.get(org, id);
    const next = { ...was };
    if (input.title !== undefined) next.title = text(input.title, 160) || was.title;
    if (input.stage !== undefined) next.stage = stageOf(input.stage) ?? was.stage;
    if (input.value !== undefined) next.value = input.value === "" ? 0 : money(input.value);
    if (input.person !== undefined) next.person = plain(input.person) ? (contacts.person(org, plain(input.person)), plain(input.person)) : null;
    if (input.closeBy !== undefined) next.closeBy = day(input.closeBy);
    if (input.note !== undefined) next.note = text(input.note, 2000);
    const closed = next.stage === "won" || next.stage === "lost";
    const closedAt = closed ? (was.closedAt && (was.stage === "won" || was.stage === "lost") ? was.closedAt : now()) : null;
    db(org.id).prepare("update deals set title = ?, stage = ?, value = ?, person = ?, close_by = ?, note = ?, closed_at = ?, updated_at = ? where id = ?").run(next.title, next.stage, next.value, next.person, next.closeBy, next.note, closedAt, now(), id);
    record(by, next.stage !== was.stage ? `Moved the deal “${next.title}” to ${STAGE_WORDS[next.stage]}` : `Changed the deal “${next.title}”`);
    return this.get(org, id);
  },

  remove(org: Org, id: string, by: By = OWNER): void {
    const was = this.get(org, id);
    db(org.id).prepare("delete from deals where id = ?").run(id);
    record(by, `Removed the deal “${was.title}”`);
  },
};

const line = (d: Deal) => `[${d.id}] ${d.title} · ${STAGE_WORDS[d.stage]} · ${d.value.toLocaleString("en-US", { maximumFractionDigits: 2 })}${d.personName ? ` · with ${d.personName}${d.companyName ? ` (${d.companyName})` : ""}` : ""}${d.closeBy ? ` · close by ${d.closeBy}` : ""}`;

/** The tool agents use for the sales pipeline. Looking is free; adding or changing a deal waits for the owner's yes. */
export function dealsTool(who: (conversationId: string) => By): Tool {
  return defineTool<{ action: "list" | "add" | "update"; deal?: string; title?: string; stage?: string; value?: number; person?: string; closeBy?: string; note?: string }>({
    name: "deals",
    description:
      "Deals: the sales pipeline. Each deal has a title, a stage (lead, talking, proposal, won, lost), a value, an optional person from Contacts (their id, from the contacts tool) and a close-by day. " +
      '"list" shows the open deals and those closed in the last 30 days. "add" adds a deal; "update" changes one (stage, value, close-by day, note). Adding and changing ask the owner first.',
    properties: {
      action: { type: "string", enum: ["list", "add", "update"] },
      deal: { type: "string", description: "For update: the deal's id, as given by list." },
      title: { type: "string" },
      stage: { type: "string", enum: [...STAGES] },
      value: { type: "number", description: "What it is worth." },
      person: { type: "string", description: "A person's id from the contacts tool." },
      closeBy: { type: "string", description: "YYYY-MM-DD." },
      note: { type: "string" },
    },
    required: ["action"],
    needsApproval: (input) => input.action !== "list",
    async run(input, { conversation }) {
      const org = orgs.active();
      const by = who(conversation.id);
      if (input.action === "list") {
        const month = Date.now() - 30 * 86_400_000;
        const shown = deals.list(org).filter((d) => !d.closedAt || Date.parse(d.closedAt) > month);
        return shown.length ? shown.map(line).join("\n") : "There are no deals yet.";
      }
      if (input.action === "add") return `Added: ${line(deals.add(org, input, by))}`;
      if (!input.deal) throw new Error("Say which deal (its id). Use list to find it.");
      return `Saved: ${line(deals.update(org, String(input.deal), input, by))}`;
    },
  });
}
