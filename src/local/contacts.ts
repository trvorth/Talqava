// People and companies: the first shared records, and the Contacts app that shows them.
//
// A shared record is kept by Talqava Office itself, not by one app, so that every app and every agent means the same
// person when they say a name: Contacts is where people and companies are looked at and changed, and later apps
// (mail, meetings, invoices) link to the same rows instead of keeping lists of their own. They live in the
// organization's database, beside its goals and tasks, and are covered by the same backup.
//
// Contacts 2 (docs/contacts.md has the requirements, R1 to R15): several emails, phones, addresses and links per
// person; the owner's own fields; tags and saved lists; search and filters; vCard and CSV in and out; finding twins
// and merging them; a history of every change; and "Recently removed", which keeps what was removed for 30 days.
import type { DatabaseSync } from "node:sqlite";
import { newId } from "./store.ts";
import { orgs } from "./orgs.ts";
import type { Org } from "./orgs.ts";
import { openOrgDb } from "./library.ts";
import { audit } from "./audit.ts";
import { parseCsv } from "./tables.ts";
import { defineTool } from "../core/tooling.ts";
import type { Tool } from "../core/types.ts";
import { readVcards, writeVcard, type Card } from "./vcard.ts";

export type { Card } from "./vcard.ts";

/** One email, phone or link, with what it is (work, home, mobile, LinkedIn…). The first is the main one. */
export interface Detail {
  label: string;
  value: string;
}

export interface Address {
  label: string;
  street: string;
  city: string;
  region: string;
  postcode: string;
  country: string;
}

export const KINDS = ["customer", "lead", "supplier", "partner", "other"] as const;
export type Kind = (typeof KINDS)[number] | "";
export const KIND_WORDS: Record<string, string> = { customer: "Customer", lead: "Lead", supplier: "Supplier", partner: "Partner", other: "Other" };

export interface Company {
  id: string;
  name: string;
  website: string;
  industry: string;
  phone: string;
  email: string;
  address: Address | null;
  about: string;
  tags: string[];
  custom: Record<string, unknown>;
  people: number;
  createdAt: string;
  updatedAt: string;
  removedAt?: string | null;
}

export interface PersonNote {
  id: string;
  text: string;
  /** "owner", or the id of the agent that wrote it. */
  by: string;
  byName: string;
  at: string;
  pinned: boolean;
  editedAt: string | null;
}

export interface Person {
  id: string;
  name: string;
  nickname: string;
  /** What they do there, e.g. "Owner" or "Buyer". */
  role: string;
  department: string;
  company: string | null;
  companyName: string;
  kind: Kind;
  /** YYYY-MM-DD, or --MM-DD when the year is not known. */
  birthday: string;
  /** The main email and phone: the first of each. */
  email: string;
  phone: string;
  emails: Detail[];
  phones: Detail[];
  addresses: Address[];
  links: Detail[];
  tags: string[];
  custom: Record<string, unknown>;
  starred: boolean;
  /** Background: who they are, how we met. Notes are the timeline; this is the summary. */
  about: string;
  /** A small square picture (64 pixels) as a data: address, or "" for none. The large one comes with person(). */
  thumb: string;
  notes: number;
  /** When they were last written about: the newest note, or when they were added. */
  lastTouch: string;
  createdAt: string;
  updatedAt: string;
  removedAt?: string | null;
  mergedInto?: string | null;
}

export interface Tag {
  id: string;
  name: string;
  color: string;
  people: number;
  companies: number;
}

export const FIELD_TYPES = ["text", "longtext", "number", "money", "date", "yesno", "choice", "choices", "link"] as const;
export type FieldType = (typeof FIELD_TYPES)[number];
export interface Field {
  id: string;
  applies: "person" | "company";
  label: string;
  type: FieldType;
  options: string[];
  position: number;
  removedAt: string | null;
}

export interface Filter {
  q?: string;
  kind?: string;
  tags?: string[];
  company?: string;
  /** A city, region or country. */
  place?: string;
  has?: string[];
  /** Added in the last this many days. */
  addedWithin?: number;
  /** Nothing written about them for this many days or more. */
  quietFor?: number;
  /** Written about in the last this many days. */
  touchedWithin?: number;
  starred?: boolean;
  field?: { id: string; value: string };
  sort?: "name" | "company" | "newest" | "quiet";
  /** A saved list: its filter is used, with anything given here on top. */
  list?: string;
}

export interface SavedList {
  id: string;
  name: string;
  filter: Filter;
  people: number;
}

export const LINK_KINDS: Record<string, [string, string]> = {
  reports: ["Reports to", "Manages"],
  assistant: ["Assistant to", "Has as assistant"],
  partner: ["Partner of", "Partner of"],
  referred: ["Referred by", "Referred"],
  family: ["Family of", "Family of"],
  other: ["Knows", "Knows"],
};
export interface Relation {
  id: string;
  /** The other person. */
  person: string;
  name: string;
  /** How this person stands to the other, in words: "Reports to", "Manages"… */
  words: string;
  kind: string;
  note: string;
}

export interface Change {
  field: string;
  from: string;
  to: string;
}
export interface HistoryEntry {
  id: string;
  at: string;
  by: string;
  byName: string;
  action: string;
  changes: Change[];
}

/** Who is making a change: the owner, or an agent by id and job title. */
export interface By {
  id: string;
  name: string;
}
const OWNER: By = { id: "owner", name: "You" };

type Row = Record<string, string | number | null>;
const ready = new WeakSet<DatabaseSync>();
const DAY = 86_400_000;
/** How long something removed is kept before it is gone. */
export const KEEP_REMOVED_DAYS = 30;
const now = () => new Date().toISOString();
const plain = (value: unknown) => (typeof value === "string" || typeof value === "number" ? String(value) : "");
const text = (value: unknown, max: number) => plain(value).replace(/\s+/g, " ").trim().slice(0, max);
const long = (value: unknown, max: number) => plain(value).replace(/\r\n?/g, "\n").trim().slice(0, max);
/** Folded for finding: no capitals, no accents. */
export const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
/** Two names are the same whatever their capitals, accented letters included. */
const same = (a: string, b: string) => fold(a) === fold(b);
const digits = (s: string) => s.replace(/\D/g, "");
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const json = <T>(v: unknown, fallback: T): T => {
  if (typeof v !== "string" || !v) return fallback;
  try {
    return JSON.parse(v) as T;
  } catch {
    return fallback;
  }
};

function db(orgId: string): DatabaseSync {
  const d = openOrgDb(orgId);
  if (ready.has(d)) return d;
  d.exec(`
    create table if not exists companies (
      id text primary key,
      name text not null,
      website text not null default '',
      about text not null default '',
      created_at text not null,
      updated_at text not null
    );
    create table if not exists people (
      id text primary key,
      name text not null,
      email text not null default '',
      phone text not null default '',
      role text not null default '',
      company text,
      created_at text not null,
      updated_at text not null
    );
    create table if not exists people_notes (
      id text primary key,
      person text not null,
      body text not null,
      by text not null,
      by_name text not null,
      at text not null
    );
    create index if not exists people_notes_person on people_notes (person, at);
    create table if not exists contact_tags (id text primary key, name text not null, color text not null default '');
    create table if not exists contact_fields (id text primary key, applies text not null, label text not null, type text not null, options text not null default '[]', position integer not null default 0, removed_at text);
    create table if not exists contact_lists (id text primary key, name text not null, filter text not null default '{}', position integer not null default 0);
    create table if not exists people_links (id text primary key, a text not null, b text not null, kind text not null, note text not null default '', created_at text not null);
    create index if not exists people_links_a on people_links (a);
    create index if not exists people_links_b on people_links (b);
    create table if not exists contact_history (id text primary key, what text not null, owner text not null, at text not null, by text not null, by_name text not null, action text not null, changes text not null default '[]');
    create index if not exists contact_history_owner on contact_history (owner, at);
    create table if not exists contact_not_twins (a text not null, b text not null, primary key (a, b));
  `);
  // Version 1 kept one email and one phone; the columns below came with version 2 and are added to older databases.
  const add = (table: string, cols: Record<string, string>) => {
    const have = new Set((d.prepare(`pragma table_info(${table})`).all() as { name: string }[]).map((c) => c.name));
    for (const [name, type] of Object.entries(cols)) if (!have.has(name)) d.exec(`alter table ${table} add column ${name} ${type}`);
  };
  add("people", {
    nickname: "text not null default ''",
    department: "text not null default ''",
    kind: "text not null default ''",
    birthday: "text not null default ''",
    emails: "text not null default ''",
    phones: "text not null default ''",
    addresses: "text not null default '[]'",
    links: "text not null default '[]'",
    tags: "text not null default '[]'",
    custom: "text not null default '{}'",
    starred: "integer not null default 0",
    about: "text not null default ''",
    photo: "text not null default ''",
    thumb: "text not null default ''",
    removed_at: "text",
    merged_into: "text",
  });
  add("companies", {
    industry: "text not null default ''",
    phone: "text not null default ''",
    email: "text not null default ''",
    address: "text not null default ''",
    tags: "text not null default '[]'",
    custom: "text not null default '{}'",
    removed_at: "text",
  });
  add("people_notes", { pinned: "integer not null default 0", edited_at: "text" });
  // Version 1's single email and phone become the first of each list.
  d.exec(`update people set emails = case when email != '' then json_array(json_object('label', 'work', 'value', email)) else '[]' end where emails = ''`);
  d.exec(`update people set phones = case when phone != '' then json_array(json_object('label', 'mobile', 'value', phone)) else '[]' end where phones = ''`);
  ready.add(d);
  purgeOld(d);
  return d;
}

/** What was removed more than 30 days ago is gone for good: the person, their notes, links and history. */
function purgeOld(d: DatabaseSync) {
  const before = new Date(Date.now() - KEEP_REMOVED_DAYS * DAY).toISOString();
  const gone = (d.prepare("select id from people where removed_at is not null and removed_at < ?").all(before) as { id: string }[]).map((r) => r.id);
  for (const id of gone) forget(d, id);
  for (const { id } of d.prepare("select id from companies where removed_at is not null and removed_at < ?").all(before) as { id: string }[]) {
    d.prepare("delete from contact_history where owner = ?").run(id);
    d.prepare("delete from companies where id = ?").run(id);
  }
  d.prepare("delete from contact_fields where removed_at is not null and removed_at < ?").run(before);
}
function forget(d: DatabaseSync, id: string) {
  d.prepare("delete from people_notes where person = ?").run(id);
  d.prepare("delete from people_links where a = ? or b = ?").run(id, id);
  d.prepare("delete from contact_history where owner = ?").run(id);
  d.prepare("delete from contact_not_twins where a = ? or b = ?").run(id, id);
  d.prepare("delete from people where id = ?").run(id);
}

const PEOPLE = `
  select p.*, coalesce(c.name, '') company_name,
    (select count(*) from people_notes n where n.person = p.id) notes,
    coalesce((select max(at) from people_notes n where n.person = p.id), p.created_at) last_touch,
    (select group_concat(body, ' ') from people_notes n where n.person = p.id) note_words
  from people p left join companies c on c.id = p.company and c.removed_at is null`;

const toPerson = (r: Row): Person => {
  const emails = json<Detail[]>(r.emails, []);
  const phones = json<Detail[]>(r.phones, []);
  return {
    id: String(r.id),
    name: String(r.name),
    nickname: String(r.nickname ?? ""),
    role: String(r.role),
    department: String(r.department ?? ""),
    company: r.company && r.company_name ? String(r.company) : null,
    companyName: String(r.company_name ?? ""),
    kind: String(r.kind ?? "") as Kind,
    birthday: String(r.birthday ?? ""),
    email: emails[0]?.value ?? "",
    phone: phones[0]?.value ?? "",
    emails,
    phones,
    addresses: json<Address[]>(r.addresses, []),
    links: json<Detail[]>(r.links, []),
    tags: json<string[]>(r.tags, []),
    custom: json<Record<string, unknown>>(r.custom, {}),
    starred: Boolean(r.starred),
    about: String(r.about ?? ""),
    thumb: String(r.thumb ?? ""),
    notes: Number(r.notes ?? 0),
    lastTouch: String(r.last_touch),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
    ...(r.removed_at ? { removedAt: String(r.removed_at), mergedInto: r.merged_into ? String(r.merged_into) : null } : {}),
  };
};

const toCompany = (r: Row): Company => ({
  id: String(r.id),
  name: String(r.name),
  website: String(r.website),
  industry: String(r.industry ?? ""),
  phone: String(r.phone ?? ""),
  email: String(r.email ?? ""),
  address: json<Address | null>(r.address, null),
  about: String(r.about),
  tags: json<string[]>(r.tags, []),
  custom: json<Record<string, unknown>>(r.custom, {}),
  people: Number(r.people ?? 0),
  createdAt: String(r.created_at),
  updatedAt: String(r.updated_at),
  ...(r.removed_at ? { removedAt: String(r.removed_at) } : {}),
});

// ---------- the people, kept in memory per organization until something changes ----------
// Searching 10,000 people as each letter is typed needs them at hand: each is read from the database once, with the
// words they can be found by, and read again only after a change.
interface Held {
  people: Person[];
  byId: Map<string, Person>;
  hay: Map<string, string>;
  phones: Map<string, string[]>;
  /** Each email in use, and whose it is. */
  emails: Map<string, string>;
  tagNames: Map<string, string>;
}
const held = new Map<string, Held>();
/** Something that touches many people changed (a company renamed, a tag removed): everyone is read again. */
const changed = (org: Org) => held.delete(org.id);
const byName = (a: Person, b: Person) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) || a.id.localeCompare(b.id);

function index(h: Held, r: Row) {
  const p = toPerson(r);
  h.byId.set(p.id, p);
  const words = [
    p.name, p.nickname, p.role, p.department, p.companyName, KIND_WORDS[p.kind] ?? "", p.about,
    ...p.emails.map((e) => e.value), ...p.phones.map((e) => e.value), ...p.links.map((e) => e.value),
    ...p.addresses.flatMap((a) => [a.street, a.city, a.region, a.postcode, a.country]),
    ...p.tags.map((t) => h.tagNames.get(t) ?? ""),
    ...Object.values(p.custom).flatMap((v) => (Array.isArray(v) ? v.map(String) : [String(v ?? "")])),
    String(r.note_words ?? ""),
  ];
  h.hay.set(p.id, fold(words.join(" ")));
  h.phones.set(p.id, p.phones.map((x) => digits(x.value)).filter((x) => x.length >= 3));
  for (const e of p.emails) h.emails.set(e.value, p.id);
  return p;
}
function unindex(h: Held, id: string) {
  const p = h.byId.get(id);
  if (!p) return;
  h.byId.delete(id);
  h.hay.delete(id);
  h.phones.delete(id);
  for (const e of p.emails) if (h.emails.get(e.value) === id) h.emails.delete(e.value);
  const i = h.people.indexOf(p);
  if (i >= 0) h.people.splice(i, 1);
}

function hold(org: Org): Held {
  const known = held.get(org.id);
  if (known) return known;
  const rows = db(org.id).prepare(`${PEOPLE} where p.removed_at is null`).all() as unknown as Row[];
  const h: Held = { people: [], byId: new Map(), hay: new Map(), phones: new Map(), emails: new Map(), tagNames: new Map(tagRows(org).map((t) => [t.id, t.name])) };
  for (const r of rows) h.people.push(index(h, r));
  h.people.sort(byName);
  held.set(org.id, h);
  return h;
}

/** One person changed: only they are read again, so bringing in thousands stays quick. */
function refresh(org: Org, id: string) {
  const h = held.get(org.id);
  if (!h) return;
  unindex(h, id);
  const r = db(org.id).prepare(`${PEOPLE} where p.id = ?`).get(id) as unknown as Row | undefined;
  if (!r || r.removed_at) return;
  const p = index(h, r);
  let lo = 0;
  let hi = h.people.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (byName(h.people[mid], p) < 0) lo = mid + 1;
    else hi = mid;
  }
  h.people.splice(lo, 0, p);
}

// ---------- history: who changed what ----------
function remember(org: Org, what: "person" | "company", owner: string, by: By, action: string, changes: Change[] = []) {
  db(org.id).prepare("insert into contact_history (id, what, owner, at, by, by_name, action, changes) values (?, ?, ?, ?, ?, ?, ?, ?)").run(newId(), what, owner, now(), by.id, by.name, action, JSON.stringify(changes));
}
const record = (by: By, action: string, detail?: string) => audit({ actor: by.id === "owner" ? "owner" : "agent", actorName: by.name, kind: "contacts", action, detail });
/** A value as the history shows it. */
const shown = (v: unknown): string => {
  if (v == null || v === "") return "";
  if (Array.isArray(v)) return v.map((x) => (typeof x === "object" && x ? Object.values(x as object).filter(Boolean).join(" ") : String(x))).filter(Boolean).join(", ");
  if (typeof v === "object") return Object.values(v as object).filter(Boolean).join(", ");
  if (typeof v === "boolean") return v ? "Yes" : "No";
  return String(v);
};

// ---------- reading what is given ----------
const LABEL = (v: unknown, fallback: string) => text(v, 30).toLowerCase() || fallback;
function details(v: unknown, fallback: string, max: number, check?: (s: string) => string): Detail[] {
  const list = Array.isArray(v) ? v : [];
  const out: Detail[] = [];
  for (const x of list.slice(0, 20)) {
    const raw = typeof x === "string" ? x : (x as Detail | null)?.value;
    let value = text(raw, max);
    if (!value) continue;
    if (check) value = check(value);
    if (out.some((o) => o.value.toLowerCase() === value.toLowerCase())) continue;
    out.push({ label: LABEL(typeof x === "object" && x ? (x as Detail).label : "", fallback), value });
  }
  return out;
}
const checkEmail = (s: string) => {
  const e = s.toLowerCase();
  if (!EMAIL.test(e)) throw new Error(`That email address does not look right: “${s}”.`);
  return e;
};
function addresses(v: unknown): Address[] {
  const list = Array.isArray(v) ? v : [];
  return list
    .slice(0, 10)
    .map((x) => address(x))
    .filter((a): a is Address => a != null);
}
function address(x: unknown): Address | null {
  if (!x || typeof x !== "object") return null;
  const a = x as Record<string, unknown>;
  const out = { label: LABEL(a.label, "work"), street: long(a.street, 300), city: text(a.city, 100), region: text(a.region, 100), postcode: text(a.postcode, 30), country: text(a.country, 100) };
  return out.street || out.city || out.region || out.postcode || out.country ? out : null;
}
function birthday(v: unknown): string {
  const s = text(v, 10);
  if (!s) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s))) return s;
  if (/^--\d{2}-\d{2}$/.test(s)) return s;
  throw new Error("A birthday is a date like 1980-04-23, or --04-23 when the year is not known.");
}
const kind = (v: unknown): Kind => {
  const k = text(v, 20).toLowerCase();
  if (!k) return "";
  if ((KINDS as readonly string[]).includes(k)) return k as Kind;
  const named = KINDS.find((x) => KIND_WORDS[x].toLowerCase() === k);
  if (named) return named;
  throw new Error(`A contact is a customer, lead, supplier, partner or other, not “${k}”.`);
};
/** A picture as a data: address: a PNG, JPEG, GIF or WebP, of at most this many characters. */
function picture(v: unknown, max: number): string {
  const s = typeof v === "string" ? v : "";
  if (!s) return "";
  if (!/^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(s)) throw new Error("A photo has to be a picture (PNG, JPEG, GIF or WebP).");
  if (s.length > max) throw new Error("That photo is too large. Contacts keeps photos small; choose it again in the app and it is made smaller.");
  return s;
}

function customValues(org: Org, applies: "person" | "company", v: unknown, was: Record<string, unknown> = {}): Record<string, unknown> {
  if (v === undefined) return was;
  const given = v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  const defs = new Map(contacts.fields(org, true).filter((f) => f.applies === applies).map((f) => [f.id, f]));
  const out: Record<string, unknown> = { ...was };
  for (const [id, raw] of Object.entries(given)) {
    const f = defs.get(id);
    if (!f) continue;
    const value = fieldValue(f, raw);
    if (value === "" || value == null || (Array.isArray(value) && !value.length)) delete out[id];
    else out[id] = value;
  }
  return out;
}
function fieldValue(f: Field, raw: unknown): unknown {
  if (raw == null || raw === "") return "";
  switch (f.type) {
    case "number":
    case "money": {
      const n = typeof raw === "number" ? raw : Number(plain(raw).replace(/[$€£,\s]/g, ""));
      if (!Number.isFinite(n)) throw new Error(`${f.label} is a number.`);
      return f.type === "money" ? Math.round(n * 100) / 100 : n;
    }
    case "date": {
      const s = text(raw, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s))) throw new Error(`${f.label} is a date like 2026-04-23.`);
      return s;
    }
    case "yesno":
      return raw === true || /^(yes|true|1|y)$/i.test(plain(raw).trim());
    case "choice": {
      const s = text(raw, 100);
      const hit = f.options.find((o) => same(o, s));
      if (!hit) throw new Error(`${f.label} is one of: ${f.options.join(", ")}.`);
      return hit;
    }
    case "choices": {
      const list = Array.isArray(raw) ? raw.map((x) => plain(x)) : plain(raw).split(/[,;]/);
      return list
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s) => {
          const hit = f.options.find((o) => same(o, s));
          if (!hit) throw new Error(`${f.label} takes only: ${f.options.join(", ")}.`);
          return hit;
        });
    }
    case "longtext":
      return long(raw, 4000);
    case "link":
      return text(raw, 500);
    default:
      return text(raw, 300);
  }
}

function tagIds(org: Org, v: unknown): string[] {
  const list = Array.isArray(v) ? v : typeof v === "string" ? v.split(/[,;]/) : [];
  const known = tagRows(org);
  const out: string[] = [];
  for (const raw of list.slice(0, 50)) {
    const s = text(raw, 40);
    if (!s) continue;
    let t = known.find((k) => k.id === s || same(k.name, s));
    if (!t) {
      t = { id: newId(), name: s, color: TAG_COLORS[known.length % TAG_COLORS.length] };
      db(org.id).prepare("insert into contact_tags (id, name, color) values (?, ?, ?)").run(t.id, t.name, t.color);
      held.get(org.id)?.tagNames.set(t.id, t.name);
      known.push(t);
    }
    if (!out.includes(t.id)) out.push(t.id);
  }
  return out;
}
const TAG_COLORS = ["green", "blue", "amber", "red", "purple", "teal", "pink", "grey"];
const tagRows = (org: Org) => db(org.id).prepare("select id, name, color from contact_tags order by name collate nocase").all() as unknown as { id: string; name: string; color: string }[];

/** What a person may be given, when added or changed. Anything left out stays as it was. */
export interface PersonInput {
  name?: unknown;
  nickname?: unknown;
  role?: unknown;
  department?: unknown;
  company?: unknown;
  kind?: unknown;
  birthday?: unknown;
  email?: unknown;
  phone?: unknown;
  emails?: unknown;
  phones?: unknown;
  addresses?: unknown;
  links?: unknown;
  tags?: unknown;
  custom?: unknown;
  starred?: unknown;
  about?: unknown;
  photo?: unknown;
  thumb?: unknown;
}

/** The fields a person has, for history and merging, with the words the owner sees. */
const PERSON_FIELDS: [keyof Person, string][] = [
  ["name", "Name"], ["nickname", "Nickname"], ["role", "Job"], ["department", "Department"], ["companyName", "Company"], ["kind", "Kind"], ["birthday", "Birthday"],
  ["emails", "Emails"], ["phones", "Phones"], ["addresses", "Addresses"], ["links", "Links"], ["tags", "Tags"], ["starred", "Starred"], ["about", "About"],
];

function emailsOf(input: PersonInput, was?: Person): Detail[] {
  // "email" alone (as version 1 and agents send it) changes the main email and keeps the others.
  if (input.emails !== undefined) return details(input.emails, "work", 200, checkEmail);
  if (input.email !== undefined) {
    const one = text(input.email, 200);
    const rest = (was?.emails ?? []).slice(1);
    return one ? details([{ label: was?.emails[0]?.label ?? "work", value: one }, ...rest], "work", 200, checkEmail) : rest;
  }
  return was?.emails ?? [];
}
function phonesOf(input: PersonInput, was?: Person): Detail[] {
  if (input.phones !== undefined) return details(input.phones, "mobile", 40);
  if (input.phone !== undefined) {
    const one = text(input.phone, 40);
    const rest = (was?.phones ?? []).slice(1);
    return one ? details([{ label: was?.phones[0]?.label ?? "mobile", value: one }, ...rest], "mobile", 40) : rest;
  }
  return was?.phones ?? [];
}

/** Someone else, not removed, who already has one of these emails. */
function emailTwin(org: Org, emails: Detail[], not = ""): Person | undefined {
  const h = hold(org);
  for (const e of emails) {
    const id = h.emails.get(e.value);
    if (id && id !== not) return h.byId.get(id);
  }
  return undefined;
}

function matchesFilter(org: Org, p: Person, f: Filter, h: Held): boolean {
  if (f.q && phoneLike(f.q)) {
    // A number is found whatever its spaces, dashes or brackets, and with or without the 0 dialled at home.
    const d = digits(f.q);
    const bare = d.replace(/^0+/, "");
    if ((h.phones.get(p.id) ?? []).some((x) => x.includes(d) || (bare.length >= 3 && x.includes(bare)))) return matchesFilter(org, p, { ...f, q: undefined }, h);
  }
  if (f.q) {
    const hay = h.hay.get(p.id) ?? "";
    for (const w of fold(f.q).split(/\s+/).filter(Boolean)) {
      if (hay.includes(w)) continue;
      // A phone number is found whatever its spaces, dashes or brackets.
      const d = digits(w);
      if (d.length >= 3 && d.length >= w.replace(/[\s()+.-]/g, "").length && (h.phones.get(p.id) ?? []).some((x) => x.includes(d))) continue;
      return false;
    }
  }
  if (f.kind && p.kind !== f.kind) return false;
  if (f.tags?.length && !f.tags.every((t) => p.tags.includes(t))) return false;
  if (f.company && p.company !== f.company && !same(p.companyName, f.company)) return false;
  if (f.place) {
    const want = fold(f.place);
    if (!p.addresses.some((a) => [a.city, a.region, a.country, a.postcode].some((x) => x && fold(x) === want))) return false;
  }
  for (const has of f.has ?? []) {
    if (has === "email" && !p.emails.length) return false;
    if (has === "noemail" && p.emails.length) return false;
    if (has === "phone" && !p.phones.length) return false;
    if (has === "nophone" && p.phones.length) return false;
    if (has === "address" && !p.addresses.length) return false;
    if (has === "photo" && !p.thumb) return false;
  }
  const t = Date.now();
  if (f.addedWithin && Date.parse(p.createdAt) < t - f.addedWithin * DAY) return false;
  if (f.quietFor && Date.parse(p.lastTouch) > t - f.quietFor * DAY) return false;
  if (f.touchedWithin && (!p.notes || Date.parse(p.lastTouch) < t - f.touchedWithin * DAY)) return false;
  if (f.starred && !p.starred) return false;
  if (f.field?.id) {
    const v = p.custom[f.field.id];
    const want = fold(String(f.field.value ?? ""));
    if (v == null || v === "") return false;
    if (want) {
      const vals = Array.isArray(v) ? v.map(String) : [typeof v === "boolean" ? (v ? "yes" : "no") : String(v)];
      if (!vals.some((x) => fold(x).includes(want))) return false;
    }
  }
  return true;
}

/** A filter as given by an app or an agent, kept to what a filter can hold. */
export function cleanFilter(v: unknown): Filter {
  const x = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const n = (k: string) => (Number.isFinite(Number(x[k])) && Number(x[k]) > 0 ? Math.min(36_500, Math.floor(Number(x[k]))) : undefined);
  const f: Filter = {};
  if (x.q) f.q = text(x.q, 200);
  if (x.kind) f.kind = text(x.kind, 20);
  if (Array.isArray(x.tags) && x.tags.length) f.tags = x.tags.slice(0, 20).map((t) => text(t, 40)).filter(Boolean);
  if (x.company) f.company = text(x.company, 120);
  if (x.place) f.place = text(x.place, 100);
  if (Array.isArray(x.has) && x.has.length) f.has = x.has.slice(0, 6).map((t) => text(t, 10));
  for (const k of ["addedWithin", "quietFor", "touchedWithin"] as const) if (n(k)) f[k] = n(k);
  if (x.starred) f.starred = true;
  if (x.field && typeof x.field === "object" && (x.field as Record<string, unknown>).id) f.field = { id: text((x.field as Record<string, unknown>).id, 40), value: text((x.field as Record<string, unknown>).value, 100) };
  if (["name", "company", "newest", "quiet"].includes(String(x.sort))) f.sort = x.sort as Filter["sort"];
  if (x.list) f.list = text(x.list, 40);
  return f;
}

const phoneLike = (q: string) => /^[\d\s()+.-]+$/.test(q.trim()) && digits(q).length >= 3;

const sorters: Record<string, (a: Person, b: Person) => number> = {
  name: (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
  company: (a, b) => (a.companyName || "￿").localeCompare(b.companyName || "￿", undefined, { sensitivity: "base" }) || a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
  newest: (a, b) => b.createdAt.localeCompare(a.createdAt),
  quiet: (a, b) => a.lastTouch.localeCompare(b.lastTouch),
};

/** The selection a bulk change or an export works on: some people by id, or everyone a filter finds. */
export interface Selection {
  ids?: string[];
  filter?: Filter;
}

export const contacts = {
  /** Everyone, or everyone a few words find. Version 1's call; find() takes filters too. */
  people(org: Org, query = ""): Person[] {
    return this.find(org, { q: query }, 0, 1e9).people;
  },

  /** People a filter finds, sorted, a page at a time; total says how many in all. */
  find(org: Org, filter: Filter = {}, offset = 0, limit = 200): { total: number; people: Person[] } {
    const h = hold(org);
    let f = cleanFilter(filter);
    if (f.list) {
      const saved = this.lists(org).find((l) => l.id === f.list);
      if (saved) f = { ...saved.filter, ...f, list: undefined };
    }
    const found = h.people.filter((p) => matchesFilter(org, p, f, h));
    if (f.sort && f.sort !== "name") found.sort(sorters[f.sort]);
    const from = Math.max(0, Math.floor(Number(offset)) || 0);
    return { total: found.length, people: found.slice(from, from + Math.max(1, Math.floor(Number(limit)) || 200)) };
  },

  /** People nobody has written about for this many days: who to get back in touch with. */
  quiet(org: Org, days: number): Person[] {
    // Between a day and a hundred years: anything else is not a length of time.
    const span = Math.min(36_500, Math.max(1, Math.floor(Number(days)) || 30));
    return this.find(org, { quietFor: span, sort: "quiet" }, 0, 1e9).people;
  },

  /** One person, with their large photo, notes, links to other people, history and their company. */
  person(org: Org, id: string): { person: Person & { photo: string }; notes: PersonNote[]; relations: Relation[]; history: HistoryEntry[]; company: Company | null } {
    const r = db(org.id).prepare(`${PEOPLE} where p.id = ?`).get(String(id)) as unknown as Row | undefined;
    if (!r || r.removed_at) throw new Error("There is no such person in Contacts.");
    const notes = (db(org.id).prepare("select * from people_notes where person = ? order by pinned desc, at desc").all(String(id)) as unknown as Row[]).map((n) => ({ id: String(n.id), text: String(n.body), by: String(n.by), byName: String(n.by_name), at: String(n.at), pinned: Boolean(n.pinned), editedAt: n.edited_at ? String(n.edited_at) : null }));
    const p = toPerson(r);
    return { person: { ...p, photo: String(r.photo ?? "") }, notes, relations: this.relations(org, p.id), history: this.history(org, p.id), company: p.company ? (this.company(org, p.company) ?? null) : null };
  },

  history(org: Org, owner: string, limit = 100): HistoryEntry[] {
    return (db(org.id).prepare("select * from contact_history where owner = ? order by at desc limit ?").all(String(owner), limit) as unknown as Row[]).map((r) => ({ id: String(r.id), at: String(r.at), by: String(r.by), byName: String(r.by_name), action: String(r.action), changes: json<Change[]>(r.changes, []) }));
  },

  companies(org: Org): Company[] {
    return (db(org.id).prepare("select c.*, (select count(*) from people p where p.company = c.id and p.removed_at is null) people from companies c where c.removed_at is null order by c.name collate nocase").all() as unknown as Row[]).map(toCompany);
  },

  company(org: Org, id: string): Company | undefined {
    return this.companies(org).find((c) => c.id === String(id));
  },

  /** A company with its people and its history. */
  companyPage(org: Org, id: string): { company: Company; people: Person[]; history: HistoryEntry[] } {
    const c = this.company(org, id);
    if (!c) throw new Error("There is no such company in Contacts.");
    return { company: c, people: hold(org).people.filter((p) => p.company === c.id), history: this.history(org, c.id) };
  },

  /** The company with this id or this name; a new name makes a new company. Empty means none. */
  companyFor(org: Org, value: unknown, by: By = OWNER, quiet = false): string | null {
    const wanted = text(value, 120);
    if (!wanted) return null;
    const all = db(org.id).prepare("select id, name from companies where removed_at is null").all() as { id: string; name: string }[];
    const known = all.find((c) => c.id === wanted || same(c.name, wanted));
    if (known) return known.id;
    const id = newId();
    db(org.id).prepare("insert into companies (id, name, created_at, updated_at) values (?, ?, ?, ?)").run(id, wanted, now(), now());
    remember(org, "company", id, by, "Added");
    if (!quiet) record(by, `Added the company “${wanted}” to Contacts`);
    return id;
  },

  addCompany(org: Org, input: Record<string, unknown>, by: By = OWNER): Company {
    const name = text(input.name, 120);
    if (!name) throw new Error("Give the company's name.");
    if (this.companies(org).some((c) => same(c.name, name))) throw new Error(`There is already a company called ${name}.`);
    const id = this.companyFor(org, name, by)!;
    return this.updateCompany(org, id, { ...input, name }, by, false);
  },

  /** quiet: one of many brought in from a file, logged once for the whole file instead of once each. */
  addPerson(org: Org, input: PersonInput, by: By = OWNER, quiet = false): Person {
    const name = text(input.name, 120);
    if (!name) throw new Error("Give the person's name.");
    const emails = emailsOf(input);
    // The same email is the same person: nobody is added twice.
    const twin = emailTwin(org, emails);
    if (twin) throw new Error(`${twin.name} is already in Contacts with that email address.`);
    const phones = phonesOf(input);
    const id = newId();
    const at = now();
    db(org.id)
      .prepare("insert into people (id, name, nickname, email, phone, role, department, company, kind, birthday, emails, phones, addresses, links, tags, custom, starred, about, photo, thumb, created_at, updated_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(
        id, name, text(input.nickname, 60), emails[0]?.value ?? "", phones[0]?.value ?? "", text(input.role, 80), text(input.department, 80), this.companyFor(org, input.company, by, quiet), kind(input.kind), birthday(input.birthday),
        JSON.stringify(emails), JSON.stringify(phones), JSON.stringify(addresses(input.addresses)), JSON.stringify(details(input.links, "website", 500)), JSON.stringify(tagIds(org, input.tags)),
        JSON.stringify(customValues(org, "person", input.custom ?? {})), input.starred ? 1 : 0, long(input.about, 4000), picture(input.photo, 120_000), picture(input.thumb, 16_000), at, at,
      );
    remember(org, "person", id, by, quiet ? "Added from a file" : "Added");
    if (!quiet) record(by, `Added ${name} to Contacts`);
    hold(org);
    refresh(org, id);
    return hold(org).byId.get(id)!;
  },

  updatePerson(org: Org, id: string, input: PersonInput, by: By = OWNER, quiet = false): Person {
    const was = this.person(org, id).person;
    const name = input.name === undefined ? was.name : text(input.name, 120);
    if (!name) throw new Error("A person needs a name.");
    const emails = emailsOf(input, was);
    if (emailTwin(org, emails, was.id)) throw new Error("Someone else in Contacts already has that email address.");
    const phones = phonesOf(input, was);
    const pick = <T>(k: keyof PersonInput, read: (v: unknown) => T, old: T): T => (input[k] === undefined ? old : read(input[k]));
    const next = {
      name,
      nickname: pick("nickname", (v) => text(v, 60), was.nickname),
      role: pick("role", (v) => text(v, 80), was.role),
      department: pick("department", (v) => text(v, 80), was.department),
      company: input.company === undefined ? was.company : this.companyFor(org, input.company, by),
      kind: pick("kind", kind, was.kind),
      birthday: pick("birthday", birthday, was.birthday),
      emails,
      phones,
      addresses: pick("addresses", addresses, was.addresses),
      links: pick("links", (v) => details(v, "website", 500), was.links),
      tags: pick("tags", (v) => tagIds(org, v), was.tags),
      custom: customValues(org, "person", input.custom, was.custom),
      starred: pick("starred", Boolean, was.starred),
      about: pick("about", (v) => long(v, 4000), was.about),
      photo: pick("photo", (v) => picture(v, 120_000), was.photo),
      thumb: pick("thumb", (v) => picture(v, 16_000), was.thumb),
    };
    // The history keeps what changed, field by field, in the owner's words.
    const tagName = new Map(tagRows(org).map((t) => [t.id, t.name]));
    const companyName = next.company === was.company ? was.companyName : String((db(org.id).prepare("select name from companies where id = ?").get(next.company ?? "") as { name?: string } | undefined)?.name ?? "");
    const after: Record<string, unknown> = { ...next, companyName, tags: next.tags.map((t) => tagName.get(t) ?? ""), kind: KIND_WORDS[next.kind] ?? "" };
    const before: Record<string, unknown> = { ...was, tags: was.tags.map((t) => tagName.get(t) ?? ""), kind: KIND_WORDS[was.kind] ?? "" };
    const changes: Change[] = PERSON_FIELDS.map(([k, label]) => ({ field: label, from: shown(before[k]), to: shown(after[k]) })).filter((c) => c.from !== c.to);
    const fieldNames = new Map(this.fields(org, true).map((f) => [f.id, f.label]));
    for (const fid of new Set([...Object.keys(was.custom), ...Object.keys(next.custom)])) {
      const c = { field: fieldNames.get(fid) ?? "A field", from: shown(was.custom[fid]), to: shown(next.custom[fid]) };
      if (c.from !== c.to) changes.push(c);
    }
    if (next.photo !== was.photo) changes.push({ field: "Photo", from: was.photo ? "A photo" : "", to: next.photo ? "A new photo" : "" });
    if (!changes.length) return hold(org).byId.get(was.id)!;
    db(org.id)
      .prepare("update people set name = ?, nickname = ?, email = ?, phone = ?, role = ?, department = ?, company = ?, kind = ?, birthday = ?, emails = ?, phones = ?, addresses = ?, links = ?, tags = ?, custom = ?, starred = ?, about = ?, photo = ?, thumb = ?, updated_at = ? where id = ?")
      .run(
        next.name, next.nickname, emails[0]?.value ?? "", phones[0]?.value ?? "", next.role, next.department, next.company, next.kind, next.birthday, JSON.stringify(emails), JSON.stringify(phones), JSON.stringify(next.addresses),
        JSON.stringify(next.links), JSON.stringify(next.tags), JSON.stringify(next.custom), next.starred ? 1 : 0, next.about, next.photo, next.thumb, now(), was.id,
      );
    remember(org, "person", was.id, by, quiet ? "Filled in from a file" : "Changed", changes);
    if (!quiet) record(by, `Changed ${name} in Contacts`);
    refresh(org, was.id);
    return hold(org).byId.get(was.id)!;
  },

  /** Moves a person to Recently removed, where they wait 30 days with their notes and links. */
  removePerson(org: Org, id: string, by: By = OWNER): void {
    const was = this.person(org, id).person;
    db(org.id).prepare("update people set removed_at = ? where id = ?").run(now(), was.id);
    remember(org, "person", was.id, by, "Removed");
    record(by, `Removed ${was.name} from Contacts`);
    refresh(org, was.id);
  },

  addNote(org: Org, id: string, body: unknown, by: By = OWNER, quiet = false): PersonNote {
    const who = this.person(org, id).person;
    const words = plain(body).trim().slice(0, 4000);
    if (!words) throw new Error("Write the note first.");
    const note = { id: newId(), text: words, by: by.id, byName: by.name, at: now(), pinned: false, editedAt: null };
    db(org.id).prepare("insert into people_notes (id, person, body, by, by_name, at) values (?, ?, ?, ?, ?, ?)").run(note.id, who.id, note.text, note.by, note.byName, note.at);
    if (!quiet) record(by, `Wrote a note about ${who.name}`);
    refresh(org, who.id);
    return note;
  },

  /** Changes a note's words, or pins it to the top of the person's notes. */
  updateNote(org: Org, noteId: string, input: { text?: unknown; pinned?: unknown }, by: By = OWNER): PersonNote {
    const d = db(org.id);
    const n = d.prepare("select * from people_notes where id = ?").get(String(noteId)) as unknown as Row | undefined;
    if (!n) throw new Error("There is no such note.");
    const who = this.person(org, String(n.person)).person;
    if (input.text !== undefined) {
      const words = plain(input.text).trim().slice(0, 4000);
      if (!words) throw new Error("A note needs some words. Remove it instead.");
      if (words !== n.body) d.prepare("update people_notes set body = ?, edited_at = ? where id = ?").run(words, now(), n.id);
      record(by, `Changed a note about ${who.name}`);
    }
    if (input.pinned !== undefined) d.prepare("update people_notes set pinned = ? where id = ?").run(input.pinned ? 1 : 0, n.id);
    refresh(org, who.id);
    return this.person(org, who.id).notes.find((x) => x.id === n.id)!;
  },

  removeNote(org: Org, noteId: string, by: By = OWNER): void {
    const d = db(org.id);
    const n = d.prepare("select person from people_notes where id = ?").get(String(noteId)) as { person: string } | undefined;
    if (!n) throw new Error("There is no such note.");
    const who = this.person(org, n.person).person;
    d.prepare("delete from people_notes where id = ?").run(String(noteId));
    remember(org, "person", who.id, by, "Removed a note");
    record(by, `Removed a note about ${who.name}`);
    refresh(org, who.id);
  },

  updateCompany(org: Org, id: string, input: Record<string, unknown>, by: By = OWNER, log = true): Company {
    const was = this.company(org, id);
    if (!was) throw new Error("There is no such company in Contacts.");
    const name = input.name === undefined ? was.name : text(input.name, 120);
    if (!name) throw new Error("A company needs a name.");
    if (this.companies(org).some((c) => c.id !== was.id && same(c.name, name))) throw new Error(`There is already a company called ${name}.`);
    const email = input.email === undefined ? was.email : text(input.email, 200).toLowerCase();
    if (email && !EMAIL.test(email)) throw new Error("That email address does not look right.");
    const next = {
      name,
      website: input.website === undefined ? was.website : text(input.website, 200),
      industry: input.industry === undefined ? was.industry : text(input.industry, 80),
      phone: input.phone === undefined ? was.phone : text(input.phone, 40),
      email,
      address: input.address === undefined ? was.address : address(input.address),
      about: input.about === undefined ? was.about : long(input.about, 2000),
      tags: input.tags === undefined ? was.tags : tagIds(org, input.tags),
      custom: customValues(org, "company", input.custom, was.custom),
    };
    const tagName = new Map(tagRows(org).map((t) => [t.id, t.name]));
    const words: [keyof typeof next, string][] = [["name", "Name"], ["website", "Website"], ["industry", "Industry"], ["phone", "Phone"], ["email", "Email"], ["address", "Address"], ["about", "About"], ["tags", "Tags"]];
    const fix = (o: typeof next) => ({ ...o, tags: o.tags.map((t) => tagName.get(t) ?? "") });
    const changes: Change[] = words.map(([k, label]) => ({ field: label, from: shown(fix(was as typeof next)[k]), to: shown(fix(next)[k]) })).filter((c) => c.from !== c.to);
    const fieldNames = new Map(this.fields(org, true).map((f) => [f.id, f.label]));
    for (const fid of new Set([...Object.keys(was.custom), ...Object.keys(next.custom)])) {
      const c = { field: fieldNames.get(fid) ?? "A field", from: shown(was.custom[fid]), to: shown(next.custom[fid]) };
      if (c.from !== c.to) changes.push(c);
    }
    db(org.id)
      .prepare("update companies set name = ?, website = ?, industry = ?, phone = ?, email = ?, address = ?, about = ?, tags = ?, custom = ?, updated_at = ? where id = ?")
      .run(next.name, next.website, next.industry, next.phone, next.email, next.address ? JSON.stringify(next.address) : "", next.about, JSON.stringify(next.tags), JSON.stringify(next.custom), now(), was.id);
    if (log && changes.length) {
      remember(org, "company", was.id, by, "Changed", changes);
      record(by, `Changed the company “${name}” in Contacts`);
    }
    changed(org);
    return this.company(org, was.id)!;
  },

  /** Moves a company to Recently removed. Its people stay, without a company, and get it back if it is put back. */
  removeCompany(org: Org, id: string, by: By = OWNER): void {
    const was = this.company(org, id);
    if (!was) throw new Error("There is no such company in Contacts.");
    db(org.id).prepare("update companies set removed_at = ? where id = ?").run(now(), was.id);
    remember(org, "company", was.id, by, "Removed");
    record(by, `Removed the company “${was.name}” from Contacts`);
    changed(org);
  },

  // ---------- Recently removed ----------
  removed(org: Org): { people: Person[]; companies: Company[] } {
    const d = db(org.id);
    return {
      people: (d.prepare(`${PEOPLE} where p.removed_at is not null order by p.removed_at desc`).all() as unknown as Row[]).map(toPerson),
      companies: (d.prepare("select c.*, 0 people from companies c where c.removed_at is not null order by c.removed_at desc").all() as unknown as Row[]).map(toCompany),
    };
  },

  /** Puts a removed person or company back. An email someone else has taken since is left off, and said so. */
  restore(org: Org, what: "person" | "company", id: string, by: By = OWNER): { name: string; dropped: string[] } {
    const d = db(org.id);
    if (what === "company") {
      const r = d.prepare("select name from companies where id = ? and removed_at is not null").get(String(id)) as { name: string } | undefined;
      if (!r) throw new Error("That company is not in Recently removed.");
      if (this.companies(org).some((c) => same(c.name, r.name))) throw new Error(`There is already a company called ${r.name}. Rename that one first.`);
      d.prepare("update companies set removed_at = null where id = ?").run(String(id));
      remember(org, "company", String(id), by, "Put back");
      record(by, `Put the company “${r.name}” back in Contacts`);
      changed(org);
      return { name: r.name, dropped: [] };
    }
    const r = d.prepare("select * from people where id = ? and removed_at is not null").get(String(id)) as unknown as Row | undefined;
    if (!r) throw new Error("That person is not in Recently removed.");
    const p = toPerson(r);
    const taken = new Set(hold(org).people.flatMap((x) => x.emails.map((e) => e.value)));
    const keep = p.emails.filter((e) => !taken.has(e.value));
    const dropped = p.emails.filter((e) => taken.has(e.value)).map((e) => e.value);
    d.prepare("update people set removed_at = null, merged_into = null, emails = ?, email = ? where id = ?").run(JSON.stringify(keep), keep[0]?.value ?? "", p.id);
    remember(org, "person", p.id, by, "Put back", dropped.length ? [{ field: "Emails", from: dropped.join(", "), to: "" }] : []);
    record(by, `Put ${p.name} back in Contacts`);
    refresh(org, p.id);
    return { name: p.name, dropped };
  },

  /** Removes for good, now, something already in Recently removed. */
  forget(org: Org, what: "person" | "company", id: string, by: By = OWNER): void {
    const d = db(org.id);
    const table = what === "company" ? "companies" : "people";
    const r = d.prepare(`select name from ${table} where id = ? and removed_at is not null`).get(String(id)) as { name: string } | undefined;
    if (!r) throw new Error("That is not in Recently removed.");
    if (what === "company") (d.prepare("update people set company = null where company = ?").run(String(id)), d.prepare("delete from contact_history where owner = ?").run(String(id)), d.prepare("delete from companies where id = ?").run(String(id)));
    else forget(d, String(id));
    record(by, `Removed ${r.name} from Contacts for good`);
    changed(org);
  },

  // ---------- tags ----------
  tags(org: Org): Tag[] {
    const h = hold(org);
    const comps = this.companies(org);
    return tagRows(org).map((t) => ({ ...t, people: h.people.filter((p) => p.tags.includes(t.id)).length, companies: comps.filter((c) => c.tags.includes(t.id)).length }));
  },
  addTag(org: Org, name: unknown, color?: unknown): Tag {
    const n = text(name, 40);
    if (!n) throw new Error("Give the tag a name.");
    if (tagRows(org).some((t) => same(t.name, n))) throw new Error(`There is already a tag called ${n}.`);
    const id = tagIds(org, [n])[0];
    if (color !== undefined) this.updateTag(org, id, { color });
    changed(org);
    return this.tags(org).find((t) => t.id === id)!;
  },
  updateTag(org: Org, id: string, input: { name?: unknown; color?: unknown }): Tag {
    const t = tagRows(org).find((x) => x.id === String(id));
    if (!t) throw new Error("There is no such tag.");
    const name = input.name === undefined ? t.name : text(input.name, 40);
    if (!name) throw new Error("A tag needs a name.");
    if (tagRows(org).some((x) => x.id !== t.id && same(x.name, name))) throw new Error(`There is already a tag called ${name}.`);
    const color = input.color === undefined ? t.color : TAG_COLORS.includes(String(input.color)) ? String(input.color) : t.color;
    db(org.id).prepare("update contact_tags set name = ?, color = ? where id = ?").run(name, color, t.id);
    changed(org);
    return this.tags(org).find((x) => x.id === t.id)!;
  },
  /** Removes a tag from everyone and everything that has it. The people stay. */
  removeTag(org: Org, id: string, by: By = OWNER): void {
    const d = db(org.id);
    const t = tagRows(org).find((x) => x.id === String(id));
    if (!t) throw new Error("There is no such tag.");
    for (const table of ["people", "companies"]) {
      for (const r of d.prepare(`select id, tags from ${table} where tags like ?`).all(`%"${t.id}"%`) as { id: string; tags: string }[]) {
        d.prepare(`update ${table} set tags = ? where id = ?`).run(JSON.stringify(json<string[]>(r.tags, []).filter((x) => x !== t.id)), r.id);
      }
    }
    d.prepare("delete from contact_tags where id = ?").run(t.id);
    record(by, `Removed the tag “${t.name}” from Contacts`);
    changed(org);
  },

  // ---------- the owner's own fields ----------
  fields(org: Org, withRemoved = false): Field[] {
    return (db(org.id).prepare(`select * from contact_fields ${withRemoved ? "" : "where removed_at is null"} order by applies, position, label collate nocase`).all() as unknown as Row[]).map((r) => ({ id: String(r.id), applies: r.applies === "company" ? "company" : "person", label: String(r.label), type: String(r.type) as FieldType, options: json<string[]>(r.options, []), position: Number(r.position), removedAt: r.removed_at ? String(r.removed_at) : null }));
  },
  addField(org: Org, input: { applies?: unknown; label?: unknown; type?: unknown; options?: unknown }): Field {
    const applies = input.applies === "company" ? "company" : "person";
    const label = text(input.label, 60);
    if (!label) throw new Error("Give the field a name.");
    const type = (FIELD_TYPES as readonly string[]).includes(String(input.type)) ? (String(input.type) as FieldType) : "text";
    if (this.fields(org).some((f) => f.applies === applies && same(f.label, label))) throw new Error(`There is already a field called ${label}.`);
    const options = fieldOptions(type, input.options);
    const id = newId();
    const position = this.fields(org).filter((f) => f.applies === applies).length;
    db(org.id).prepare("insert into contact_fields (id, applies, label, type, options, position) values (?, ?, ?, ?, ?, ?)").run(id, applies, label, type, JSON.stringify(options), position);
    record(OWNER, `Added the field “${label}” to Contacts`);
    changed(org);
    return this.fields(org).find((f) => f.id === id)!;
  },
  updateField(org: Org, id: string, input: { label?: unknown; options?: unknown; position?: unknown }): Field {
    const f = this.fields(org).find((x) => x.id === String(id));
    if (!f) throw new Error("There is no such field.");
    const label = input.label === undefined ? f.label : text(input.label, 60);
    if (!label) throw new Error("A field needs a name.");
    if (this.fields(org).some((x) => x.id !== f.id && x.applies === f.applies && same(x.label, label))) throw new Error(`There is already a field called ${label}.`);
    const options = input.options === undefined ? f.options : fieldOptions(f.type, input.options);
    const position = input.position === undefined ? f.position : Math.max(0, Math.floor(Number(input.position)) || 0);
    db(org.id).prepare("update contact_fields set label = ?, options = ?, position = ? where id = ?").run(label, JSON.stringify(options), position, f.id);
    changed(org);
    return this.fields(org).find((x) => x.id === f.id)!;
  },
  /** Hides a field. Its values are kept for 30 days, and come back if the field is put back. */
  removeField(org: Org, id: string): void {
    const f = this.fields(org).find((x) => x.id === String(id));
    if (!f) throw new Error("There is no such field.");
    db(org.id).prepare("update contact_fields set removed_at = ? where id = ?").run(now(), f.id);
    record(OWNER, `Removed the field “${f.label}” from Contacts`);
    changed(org);
  },
  restoreField(org: Org, id: string): Field {
    const f = this.fields(org, true).find((x) => x.id === String(id) && x.removedAt);
    if (!f) throw new Error("That field is not removed.");
    db(org.id).prepare("update contact_fields set removed_at = null where id = ?").run(f.id);
    changed(org);
    return this.fields(org).find((x) => x.id === f.id)!;
  },

  // ---------- saved lists ----------
  lists(org: Org): SavedList[] {
    const rows = db(org.id).prepare("select * from contact_lists order by position, name collate nocase").all() as unknown as Row[];
    return rows.map((r) => {
      const filter = cleanFilter(json(r.filter, {}));
      delete filter.list;
      return { id: String(r.id), name: String(r.name), filter, people: this.find(org, filter, 0, 1).total };
    });
  },
  saveList(org: Org, name: unknown, filter: unknown, id?: string): SavedList {
    const n = text(name, 60);
    if (!n) throw new Error("Give the list a name.");
    const f = cleanFilter(filter);
    delete f.list;
    const d = db(org.id);
    if (this.lists(org).some((l) => l.id !== id && same(l.name, n))) throw new Error(`There is already a list called ${n}.`);
    if (id) {
      if (!this.lists(org).some((l) => l.id === id)) throw new Error("There is no such list.");
      d.prepare("update contact_lists set name = ?, filter = ? where id = ?").run(n, JSON.stringify(f), id);
    } else {
      id = newId();
      d.prepare("insert into contact_lists (id, name, filter, position) values (?, ?, ?, ?)").run(id, n, JSON.stringify(f), this.lists(org).length);
    }
    return this.lists(org).find((l) => l.id === id)!;
  },
  removeList(org: Org, id: string): void {
    db(org.id).prepare("delete from contact_lists where id = ?").run(String(id));
  },

  // ---------- how people know each other ----------
  relations(org: Org, id: string): Relation[] {
    const h = hold(org);
    const rows = db(org.id).prepare("select * from people_links where a = ? or b = ? order by created_at").all(String(id), String(id)) as unknown as Row[];
    return rows
      .map((r) => {
        const mine = r.a === id;
        const other = String(mine ? r.b : r.a);
        const words = LINK_KINDS[String(r.kind)] ?? LINK_KINDS.other;
        return { id: String(r.id), person: other, name: h.byId.get(other)?.name ?? "", words: mine ? words[0] : words[1], kind: String(r.kind), note: String(r.note) };
      })
      .filter((r) => r.name);
  },
  /** Says how one person stands to another: a reports to b, a is assistant to b, a was referred by b… */
  relate(org: Org, a: string, b: string, how: unknown, note: unknown = "", by: By = OWNER): Relation[] {
    const one = this.person(org, a).person;
    const two = this.person(org, b).person;
    if (one.id === two.id) throw new Error("A person cannot be linked to themselves.");
    const k = String(how);
    if (!Object.hasOwn(LINK_KINDS, k)) throw new Error(`How they know each other is one of: ${Object.keys(LINK_KINDS).join(", ")}.`);
    const d = db(org.id);
    if (d.prepare("select 1 from people_links where ((a = ? and b = ?) or (a = ? and b = ?)) and kind = ?").get(one.id, two.id, two.id, one.id, k)) throw new Error("They are already linked that way.");
    d.prepare("insert into people_links (id, a, b, kind, note, created_at) values (?, ?, ?, ?, ?, ?)").run(newId(), one.id, two.id, k, text(note, 200), now());
    remember(org, "person", one.id, by, `Linked to ${two.name}`, [{ field: LINK_KINDS[k][0], from: "", to: two.name }]);
    remember(org, "person", two.id, by, `Linked to ${one.name}`, [{ field: LINK_KINDS[k][1], from: "", to: one.name }]);
    return this.relations(org, one.id);
  },
  unrelate(org: Org, linkId: string, by: By = OWNER): void {
    const d = db(org.id);
    const r = d.prepare("select * from people_links where id = ?").get(String(linkId)) as unknown as Row | undefined;
    if (!r) throw new Error("There is no such link.");
    d.prepare("delete from people_links where id = ?").run(String(linkId));
    const h = hold(org);
    remember(org, "person", String(r.a), by, `Unlinked from ${h.byId.get(String(r.b))?.name ?? "someone"}`);
    remember(org, "person", String(r.b), by, `Unlinked from ${h.byId.get(String(r.a))?.name ?? "someone"}`);
  },

  // ---------- many at once ----------
  /** The people a selection names: some by id, or everyone a filter finds. */
  selected(org: Org, sel: Selection): Person[] {
    if (Array.isArray(sel?.ids)) {
      const h = hold(org);
      return sel.ids.slice(0, 50_000).map((i) => h.byId.get(String(i))).filter((p): p is Person => Boolean(p));
    }
    return this.find(org, sel?.filter ?? {}, 0, 1e9).people;
  },

  /** One change to many people: add or take off a tag, set the kind, star, or remove. */
  bulk(org: Org, sel: Selection, change: { tag?: unknown; untag?: unknown; kind?: unknown; starred?: unknown; remove?: unknown }, by: By = OWNER): { changed: number } {
    const people = this.selected(org, sel);
    const d = db(org.id);
    const tag = change.tag ? tagIds(org, [change.tag])[0] : null;
    const untag = change.untag ? (tagRows(org).find((t) => t.id === change.untag || same(t.name, String(change.untag)))?.id ?? null) : null;
    const k = change.kind !== undefined ? kind(change.kind) : undefined;
    let n = 0;
    d.exec("begin");
    try {
      for (const p of people) {
        if (change.remove) {
          d.prepare("update people set removed_at = ? where id = ?").run(now(), p.id);
          remember(org, "person", p.id, by, "Removed");
          n++;
          continue;
        }
        let tags = p.tags;
        if (tag && !tags.includes(tag)) tags = [...tags, tag];
        if (untag) tags = tags.filter((t) => t !== untag);
        const nextKind = k === undefined ? p.kind : k;
        const star = change.starred === undefined ? p.starred : Boolean(change.starred);
        if (tags === p.tags && nextKind === p.kind && star === p.starred) continue;
        d.prepare("update people set tags = ?, kind = ?, starred = ?, updated_at = ? where id = ?").run(JSON.stringify(tags), nextKind, star ? 1 : 0, now(), p.id);
        remember(org, "person", p.id, by, "Changed with others");
        n++;
      }
      d.exec("commit");
    } catch (err) {
      d.exec("rollback");
      throw err;
    }
    record(by, `${change.remove ? "Removed" : "Changed"} ${n} ${n === 1 ? "person" : "people"} in Contacts at once`);
    changed(org);
    return { changed: n };
  },

  // ---------- twins ----------
  /** People who are likely the same person: the same email, the same phone, or nearly the same name. */
  twins(org: Org, limit = 200): { a: Person; b: Person; why: string }[] {
    const h = hold(org);
    const d = db(org.id);
    const notTwins = new Set((d.prepare("select a, b from contact_not_twins").all() as { a: string; b: string }[]).map((r) => `${r.a} ${r.b}`));
    const seen = new Set<string>();
    const out: { a: Person; b: Person; why: string }[] = [];
    const pair = (a: Person, b: Person, why: string) => {
      const [x, y] = a.id < b.id ? [a, b] : [b, a];
      const key = `${x.id} ${y.id}`;
      if (seen.has(key) || notTwins.has(key)) return;
      seen.add(key);
      out.push({ a: x, b: y, why });
    };
    const group = (keyOf: (p: Person) => string[], why: string) => {
      const by = new Map<string, Person[]>();
      for (const p of h.people) for (const k of keyOf(p)) if (k) by.set(k, [...(by.get(k) ?? []), p]);
      for (const list of by.values()) for (let i = 0; i < list.length && out.length < limit; i++) for (let j = i + 1; j < list.length && j < i + 20; j++) pair(list[i], list[j], why);
    };
    group((p) => p.emails.map((e) => e.value), "The same email address");
    // The last nine digits, so +1 555 010 0100 and (555) 010-0100 are one number.
    group((p) => p.phones.map((x) => digits(x.value)).filter((x) => x.length >= 7).map((x) => x.slice(-9)), "The same phone number");
    group((p) => [nameKey(p.name)], "The same name");
    // Nearly the same name at the same company: "Jon Smith" and "John Smith" at Smith & Co.
    const atCompany = new Map<string, Person[]>();
    for (const p of h.people) if (p.company) atCompany.set(p.company, [...(atCompany.get(p.company) ?? []), p]);
    for (const list of atCompany.values()) {
      if (list.length > 500) continue;
      for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) if (near(nameKey(list[i].name), nameKey(list[j].name))) pair(list[i], list[j], "Nearly the same name, at the same company");
    }
    return out.slice(0, limit);
  },
  /** The owner says these two are different people: they are not suggested again. */
  notTwins(org: Org, a: string, b: string): void {
    const [x, y] = [String(a), String(b)].sort();
    db(org.id).prepare("insert or ignore into contact_not_twins (a, b) values (?, ?)").run(x, y);
  },

  /**
   * Makes two people one. `keep` stays; `gone` goes to Recently removed, marked as merged. For each single field,
   * `pick` says which one's value to keep ("gone"); otherwise the kept one's wins, or the other's where it is empty.
   * Emails, phones, addresses, links, tags, notes, links to other people, history and anything else that points to
   * the one that goes (Sales deals) all move to the one kept.
   */
  merge(org: Org, keep: string, gone: string, pick: Record<string, unknown> = {}, by: By = OWNER): Person {
    const a = this.person(org, keep).person;
    const b = this.person(org, gone).person;
    if (a.id === b.id) throw new Error("Choose two different people to merge.");
    const d = db(org.id);
    const one = <K extends keyof Person>(k: K): Person[K] => (pick[k] === "gone" ? b[k] : a[k] === "" || a[k] == null ? b[k] : a[k]);
    const union = <T>(x: T[], y: T[], key: (t: T) => string) => [...x, ...y.filter((t) => !x.some((s) => key(s) === key(t)))];
    const merged = {
      name: one("name"), nickname: one("nickname"), role: one("role"), department: one("department"), company: pick.company === "gone" ? b.company : (a.company ?? b.company), kind: one("kind"), birthday: one("birthday"), about: pick.about === "gone" ? b.about : [a.about, b.about].filter(Boolean).join(a.about && b.about ? "\n\n" : ""),
      emails: union(a.emails, b.emails, (e) => e.value), phones: union(a.phones, b.phones, (e) => digits(e.value)), addresses: union(a.addresses, b.addresses, (x) => fold(`${x.street} ${x.city} ${x.postcode}`)), links: union(a.links, b.links, (e) => e.value.toLowerCase()),
      tags: [...new Set([...a.tags, ...b.tags])], custom: { ...b.custom, ...a.custom }, starred: a.starred || b.starred, photo: pick.photo === "gone" ? b.photo : a.photo || b.photo, thumb: pick.photo === "gone" ? b.thumb : a.photo ? a.thumb : b.thumb,
    };
    d.exec("begin");
    try {
      // The one that goes gives up its emails first, so nobody is said to have them twice.
      d.prepare("update people set emails = '[]', email = '', removed_at = ?, merged_into = ? where id = ?").run(now(), a.id, b.id);
      d.prepare("update people set name = ?, nickname = ?, email = ?, phone = ?, role = ?, department = ?, company = ?, kind = ?, birthday = ?, emails = ?, phones = ?, addresses = ?, links = ?, tags = ?, custom = ?, starred = ?, about = ?, photo = ?, thumb = ?, updated_at = ? where id = ?").run(
        merged.name, merged.nickname, merged.emails[0]?.value ?? "", merged.phones[0]?.value ?? "", merged.role, merged.department, merged.company, merged.kind, merged.birthday, JSON.stringify(merged.emails), JSON.stringify(merged.phones),
        JSON.stringify(merged.addresses), JSON.stringify(merged.links), JSON.stringify(merged.tags), JSON.stringify(merged.custom), merged.starred ? 1 : 0, merged.about, merged.photo, merged.thumb, now(), a.id,
      );
      d.prepare("update people_notes set person = ? where person = ?").run(a.id, b.id);
      d.prepare("update people_links set a = ? where a = ?").run(a.id, b.id);
      d.prepare("update people_links set b = ? where b = ?").run(a.id, b.id);
      d.prepare("delete from people_links where a = b").run();
      for (const hook of mergeHooks) hook(d, b.id, a.id);
      d.exec("commit");
    } catch (err) {
      d.exec("rollback");
      throw err;
    }
    remember(org, "person", a.id, by, `Merged with ${b.name}`, [{ field: "Merged", from: b.name, to: merged.name }]);
    remember(org, "person", b.id, by, `Merged into ${merged.name}`);
    record(by, `Merged ${b.name} into ${merged.name} in Contacts`);
    refresh(org, b.id);
    refresh(org, a.id);
    return hold(org).byId.get(a.id)!;
  },

  // ---------- bringing in and sending out ----------
  /** What a file would bring in, before anything is saved: the columns and where they go, a few people, and twins. */
  preview(org: Org, textIn: unknown, mapping?: unknown): ImportPreview {
    const read = readFile(org, plain(textIn), mapping);
    const known = new Set(hold(org).people.flatMap((p) => p.emails.map((e) => e.value)));
    const twins = read.cards.filter((c) => c.emails.some((e) => known.has(e.value.toLowerCase()))).length;
    return { format: read.format, columns: read.columns, total: read.cards.length + read.noName, noName: read.noName, twins, sample: read.cards.slice(0, 5), fields: importFields(org) };
  },

  /**
   * Brings in people from a CSV or vCard file. A person whose email is already in Contacts is left out ("skip"), or
   * has what they lack filled in ("fill"). A line with no name is left out and counted. An email that does not look
   * right is dropped and the person is still brought in.
   */
  importFile(org: Org, textIn: unknown, options: { mapping?: unknown; twins?: unknown; tag?: unknown } = {}, by: By = OWNER): ImportResult {
    const read = readFile(org, plain(textIn), options.mapping);
    const out: ImportResult = { added: 0, filled: 0, skipped: read.noName, noName: read.noName, already: 0, badEmail: 0, problems: [] };
    const tag = options.tag ? tagIds(org, [options.tag])[0] : null;
    const d = db(org.id);
    d.exec("begin");
    try {
    for (const c of read.cards) {
      const emails = c.emails.filter((e) => (EMAIL.test(e.value.toLowerCase()) ? true : (out.badEmail++, false)));
      const twin = emailTwin(org, details(emails, "work", 200, (s) => s.toLowerCase()));
      const input = { ...c, emails, tags: [...c.tags, ...(tag ? [tag] : [])] };
      try {
        if (twin) {
          out.already++;
          if (options.twins !== "fill") {
            out.skipped++;
            continue;
          }
          this.updatePerson(org, twin.id, fillIn(org, twin, input), by, true);
          out.filled++;
          continue;
        }
        const p = this.addPerson(org, input, by, true);
        if (c.note) this.addNote(org, p.id, c.note, by, true);
        out.added++;
      } catch (err) {
        out.skipped++;
        if (out.problems.length < 20) out.problems.push(`${c.name}: ${(err as Error).message}`);
      }
    }
      d.exec("commit");
    } catch (err) {
      d.exec("rollback");
      changed(org);
      throw err;
    }
    record(by, `Brought ${out.added} ${out.added === 1 ? "person" : "people"} into Contacts from a file${out.filled ? `, and filled in ${out.filled}` : ""}`);
    return out;
  },

  /** Version 1's import: a CSV, people already here left out. */
  importCsv(org: Org, csv: unknown): { added: number; skipped: number; noName: number; already: number; badEmail: number } {
    const text = plain(csv);
    if (/^\s*BEGIN:VCARD/i.test(text)) throw new Error("That is a vCard file. Bring it in as a vCard.");
    const rows = parseCsv(text);
    if (rows.length < 2) throw new Error("That file has no people in it. The first line should name the columns: name, email, phone, company.");
    const r = this.importFile(org, text, { twins: "skip" });
    return { added: r.added, skipped: r.skipped, noName: r.noName, already: r.already, badEmail: r.badEmail };
  },

  exportCsv(org: Org, sel: Selection = {}): string {
    const people = this.selected(org, sel);
    const tagName = new Map(tagRows(org).map((t) => [t.id, t.name]));
    const fields = this.fields(org).filter((f) => f.applies === "person");
    const most = (k: "emails" | "phones" | "addresses" | "links") => Math.max(1, ...people.map((p) => p[k].length));
    const [ne, np, na, nl] = [most("emails"), most("phones"), Math.min(3, most("addresses")), most("links")];
    const head = ["Name", "Nickname", "Job title", "Department", "Company", "Kind", "Birthday"];
    for (let i = 1; i <= ne; i++) head.push(`Email ${i} label`, `Email ${i}`);
    for (let i = 1; i <= np; i++) head.push(`Phone ${i} label`, `Phone ${i}`);
    for (let i = 1; i <= na; i++) head.push(`Address ${i} label`, `Address ${i} street`, `Address ${i} city`, `Address ${i} region`, `Address ${i} postcode`, `Address ${i} country`);
    for (let i = 1; i <= nl; i++) head.push(`Link ${i} label`, `Link ${i}`);
    head.push("Tags", "Starred", "About", ...fields.map((f) => f.label), "Added");
    const rows = people.map((p) => {
      const r: unknown[] = [p.name, p.nickname, p.role, p.department, p.companyName, KIND_WORDS[p.kind] ?? "", p.birthday];
      for (let i = 0; i < ne; i++) r.push(p.emails[i]?.label ?? "", p.emails[i]?.value ?? "");
      for (let i = 0; i < np; i++) r.push(p.phones[i]?.label ?? "", p.phones[i]?.value ?? "");
      for (let i = 0; i < na; i++) {
        const a = p.addresses[i];
        r.push(a?.label ?? "", a?.street ?? "", a?.city ?? "", a?.region ?? "", a?.postcode ?? "", a?.country ?? "");
      }
      for (let i = 0; i < nl; i++) r.push(p.links[i]?.label ?? "", p.links[i]?.value ?? "");
      r.push(p.tags.map((t) => tagName.get(t)).filter(Boolean).join("; "), p.starred ? "Yes" : "", p.about, ...fields.map((f) => shown(p.custom[f.id])), p.createdAt.slice(0, 10));
      return r;
    });
    return [head, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
  },

  exportVcard(org: Org, sel: Selection = {}): string {
    const tagName = new Map(tagRows(org).map((t) => [t.id, t.name]));
    const d = db(org.id);
    return this.selected(org, sel)
      .map((p) => {
        const photo = String((d.prepare("select photo from people where id = ?").get(p.id) as { photo: string } | undefined)?.photo ?? "");
        return writeVcard({ ...p, photo, tagNames: p.tags.map((t) => tagName.get(t) ?? "").filter(Boolean), kindWord: KIND_WORDS[p.kind] ?? "" });
      })
      .join("");
  },
};

/** A CSV cell. A value a spreadsheet would run as a formula gets a leading apostrophe. */
function csvCell(v: unknown): string {
  let t = v == null ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(t)) t = `'${t}`;
  return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}

function fieldOptions(type: FieldType, v: unknown): string[] {
  if (type !== "choice" && type !== "choices") return [];
  const list = (Array.isArray(v) ? v : plain(v).split(/[,\n]/)).map((x) => text(x, 60)).filter(Boolean);
  const out = [...new Map(list.map((x) => [fold(x), x])).values()].slice(0, 100);
  if (!out.length) throw new Error("Give the choices, one per line.");
  return out;
}

/** A name for matching: no capitals, accents, dots or commas, words in order (so "Reyes, Dana" is "Dana Reyes"). */
function nameKey(name: string): string {
  const words = fold(name).replace(/[.,'’"()-]/g, " ").split(/\s+/).filter(Boolean);
  return words.length > 1 ? [...words].sort().join(" ") : "";
}
/** Two names one or two letters apart (and long enough for that to mean something). */
function near(a: string, b: string): boolean {
  if (!a || !b || a === b) return a === b && Boolean(a);
  if (Math.abs(a.length - b.length) > 2 || Math.min(a.length, b.length) < 6) return false;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length] <= 2;
}

/** What an import adds to someone already here: only what they lack, and new emails, phones, addresses and tags. */
function fillIn(org: Org, p: Person, c: Card & { tags: string[] }): PersonInput {
  const out: PersonInput = {};
  for (const k of ["nickname", "role", "department", "birthday", "about"] as const) if (!p[k] && c[k]) out[k] = c[k];
  if (!p.company && c.company) out.company = c.company;
  if (!p.kind && c.kind) out.kind = c.kind;
  const more = <T>(have: T[], add: T[], key: (t: T) => string) => (add.some((t) => !have.some((h) => key(h) === key(t))) ? [...have, ...add.filter((t) => !have.some((h) => key(h) === key(t)))] : undefined);
  out.emails = more(p.emails, c.emails, (e) => e.value.toLowerCase());
  out.phones = more(p.phones, c.phones, (e) => digits(e.value));
  out.addresses = more(p.addresses, c.addresses, (a) => fold(`${a.street} ${a.city}`));
  out.links = more(p.links, c.links, (e) => e.value.toLowerCase());
  const tags = tagIds(org, c.tags);
  if (tags.some((t) => !p.tags.includes(t))) out.tags = [...new Set([...p.tags, ...tags])];
  const custom = Object.fromEntries(Object.entries(c.custom).filter(([k]) => p.custom[k] == null || p.custom[k] === ""));
  if (Object.keys(custom).length) out.custom = custom;
  if (!p.thumb && c.photo) out.photo = c.photo;
  return out;
}

export interface ImportPreview {
  format: "csv" | "vcard";
  /** For a CSV: each column, what it was taken to be (a field from `fields`, or "" for left out), and a value from it. */
  columns: { head: string; field: string; sample: string }[];
  total: number;
  noName: number;
  /** People in the file whose email is already in Contacts. */
  twins: number;
  sample: Card[];
  fields: { id: string; label: string }[];
}
export interface ImportResult {
  added: number;
  filled: number;
  skipped: number;
  noName: number;
  already: number;
  badEmail: number;
  problems: string[];
}

/** Where a CSV column can go. Several columns may go to emails, phones, links or tags. */
function importFields(org: Org): { id: string; label: string }[] {
  return [
    ["name", "Name"], ["first", "First name"], ["middle", "Middle name"], ["last", "Last name"], ["nickname", "Nickname"], ["role", "Job title"], ["department", "Department"], ["company", "Company"], ["kind", "Kind"], ["birthday", "Birthday"],
    ["email:work", "Email (work)"], ["email:home", "Email (home)"], ["email:other", "Email (other)"],
    ["phone:mobile", "Phone (mobile)"], ["phone:work", "Phone (work)"], ["phone:home", "Phone (home)"], ["phone:other", "Phone (other)"],
    ["street", "Street"], ["city", "City"], ["region", "State or region"], ["postcode", "Postcode or ZIP"], ["country", "Country"],
    ["link:website", "Website"], ["link:linkedin", "LinkedIn"], ["tags", "Tags"], ["note", "A note"], ["about", "About"],
    ...contacts.fields(org).filter((f) => f.applies === "person").map((f) => [`custom:${f.id}`, f.label]),
  ].map(([id, label]) => ({ id, label }));
}

/**
 * The usual column names of Google Contacts, Outlook, Apple, HubSpot and spreadsheets, and where each goes. Exact
 * names only (after capitals, dashes and underscores are evened out): "job title" is a job but "title" alone may be
 * "Mr.", so it is taken only when no better column is there.
 */
const HEADS: [string, string[]][] = [
  ["name", ["name", "full name", "fullname", "display name", "contact name", "contact"]],
  ["first", ["first name", "firstname", "given name", "first"]],
  ["middle", ["middle name", "additional name"]],
  ["last", ["last name", "lastname", "family name", "surname", "last"]],
  ["nickname", ["nickname", "nick name"]],
  ["role", ["job title", "role", "position", "organization 1 title", "organization title", "title"]],
  ["department", ["department", "organization 1 department", "organization department"]],
  ["company", ["company", "company name", "organization", "organisation", "organization 1 name", "organization name", "business"]],
  ["birthday", ["birthday", "birth date", "date of birth", "dob"]],
  ["kind", ["kind", "type", "contact type", "lifecycle stage"]],
  ["email:work", ["email", "e mail", "email address", "e mail address", "e mail 1 value", "email 1 value", "primary email", "work email", "business email", "email 1", "e mail 1"]],
  ["email:home", ["home email", "personal email", "e mail 2 address", "e mail 2 value", "email 2 value", "email 2", "e mail 2"]],
  ["email:other", ["other email", "e mail 3 address", "e mail 3 value", "email 3 value", "email 3", "e mail 3"]],
  ["phone:mobile", ["phone", "phone number", "mobile", "mobile phone", "cell", "cell phone", "telephone", "tel", "phone 1 value", "phone 1"]],
  ["phone:work", ["business phone", "work phone", "company main phone", "phone 2 value", "phone 2", "office phone"]],
  ["phone:home", ["home phone", "phone 3 value", "phone 3"]],
  ["phone:other", ["other phone", "primary phone", "phone 4 value"]],
  ["street", ["street", "address", "address line", "street address", "business street", "home street", "address 1 street", "address 1 formatted"]],
  ["city", ["city", "town", "business city", "home city", "address 1 city"]],
  ["region", ["state", "region", "province", "county", "business state", "home state", "address 1 region", "state/province"]],
  ["postcode", ["postcode", "post code", "postal code", "zip", "zip code", "business postal code", "home postal code", "address 1 postal code"]],
  ["country", ["country", "country/region", "business country/region", "home country/region", "address 1 country"]],
  ["link:website", ["website", "web page", "web site", "url", "website 1 value", "business web page"]],
  ["link:linkedin", ["linkedin", "linkedin url", "linkedin profile"]],
  ["tags", ["tags", "tag", "labels", "groups", "categories", "group membership"]],
  ["about", ["about", "background", "description", "notes", "note"]],
];
const evenHead = (h: string) => h.trim().toLowerCase().replace(/[_]+/g, " ").replace(/\s*-\s*/g, " ").replace(/\s+/g, " ");

function readFile(org: Org, textIn: string, mapping?: unknown): { format: "csv" | "vcard"; cards: Card[]; noName: number; columns: ImportPreview["columns"] } {
  const t = textIn.replace(/^﻿/, "");
  if (!t.trim()) throw new Error("That file is empty.");
  if (/^\s*BEGIN:VCARD/i.test(t)) {
    const all = readVcards(t);
    const fields = new Set(contacts.fields(org).filter((f) => f.applies === "person").map((f) => f.id));
    const cards = all.filter((c) => c.name).map((c) => ({ ...c, custom: Object.fromEntries(Object.entries(c.custom).filter(([k]) => fields.has(k))) }));
    if (!all.length) throw new Error("That vCard file has no cards in it.");
    return { format: "vcard", cards, noName: all.length - cards.length, columns: [] };
  }
  const rows = parseCsv(t);
  if (rows.length < 2) throw new Error("That file has no people in it. The first line should name the columns: name, email, phone, company.");
  const heads = rows[0].map(evenHead);
  const allowed = new Set(importFields(org).map((f) => f.id));
  let map: string[];
  if (Array.isArray(mapping)) map = heads.map((_, i) => (allowed.has(String(mapping[i] ?? "")) ? String(mapping[i]) : ""));
  else {
    map = heads.map(() => "");
    // Each field takes the first column called by its best name; "title" only when there is no "job title".
    for (const [field, names] of HEADS) {
      for (const n of names) {
        const i = heads.findIndex((h, j) => h === n && !map[j]);
        if (i < 0) continue;
        if (field.startsWith("email") || field.startsWith("phone") || field.startsWith("link") || field === "tags") {
          map[i] = field;
          continue;
        }
        if (!map.includes(field)) map[i] = field;
        break;
      }
    }
    // A custom field is matched by its own name.
    for (const f of contacts.fields(org).filter((x) => x.applies === "person")) {
      const i = heads.findIndex((h, j) => h === evenHead(f.label) && !map[j]);
      if (i >= 0) map[i] = `custom:${f.id}`;
    }
  }
  if (!map.includes("name") && !map.includes("first") && !map.includes("last")) throw new Error("That file has no column called name. The first line should name the columns: name, email, phone, company.");
  const fields = new Map(contacts.fields(org).map((f) => [f.id, f]));
  const cards: Card[] = [];
  let noName = 0;
  for (const r of rows.slice(1)) {
    const c: Card = { name: "", nickname: "", role: "", department: "", company: "", kind: "", birthday: "", emails: [], phones: [], addresses: [], links: [], tags: [], custom: {}, about: "", note: "", photo: "" };
    const parts: Record<string, string> = {};
    const place: Partial<Address> = {};
    map.forEach((field, i) => {
      const v = (r[i] ?? "").trim();
      if (!field || !v) return;
      const [base, label] = field.split(":");
      if (base === "email" || base === "phone" || base === "link") (c[`${base}s` as "emails" | "phones" | "links"] as Detail[]).push({ label, value: v });
      else if (base === "custom") {
        const f = fields.get(label);
        if (f) {
          try {
            c.custom[f.id] = fieldValue(f, v);
          } catch {
            /* a value that does not fit the field is left out */
          }
        }
      } else if (base === "tags") c.tags.push(...v.split(/\s*[,;]\s*|\s+:::\s+/).map((x) => x.replace(/^\*\s*/, "")).filter((x) => x && !/^my ?contacts$/i.test(x)));
      else if (["street", "city", "region", "postcode", "country"].includes(base)) place[base as "city"] = v;
      else if (["first", "middle", "last"].includes(base)) parts[base] = v;
      else if (base === "kind") c.kind = KINDS.find((k) => k === v.toLowerCase() || KIND_WORDS[k].toLowerCase() === v.toLowerCase()) ?? "";
      else if (base === "birthday") c.birthday = /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : "";
      else (c as unknown as Record<string, string>)[base] = v;
    });
    if (!c.name) c.name = [parts.first, parts.middle, parts.last].filter(Boolean).join(" ");
    c.name = text(c.name, 120);
    const a = address({ label: "work", ...place });
    if (a) c.addresses.push(a);
    // A phone or email column may hold several, as Google writes them: "a@x.com ::: b@y.com".
    for (const k of ["emails", "phones"] as const) c[k] = c[k].flatMap((d) => d.value.split(/\s+:::\s+/).map((value) => ({ label: d.label, value })));
    if (!c.name) {
      noName++;
      continue;
    }
    cards.push(c);
  }
  const columns = rows[0].map((head, i) => ({ head, field: map[i], sample: rows.slice(1).find((r) => r[i]?.trim())?.[i]?.trim().slice(0, 60) ?? "" }));
  return { format: "csv", cards, noName, columns };
}

// Other records that point at a person (Sales deals) follow them when they are merged into someone else.
const mergeHooks: ((d: DatabaseSync, from: string, to: string) => void)[] = [];
export const onMerge = (hook: (d: DatabaseSync, from: string, to: string) => void) => void mergeHooks.push(hook);

// ---------- for agents ----------
const line = (p: Person, tagName?: Map<string, string>) =>
  `[${p.id}] ${p.name}${p.role || p.companyName ? ` (${[p.role, p.companyName].filter(Boolean).join(", ")})` : ""}${p.kind ? ` · ${KIND_WORDS[p.kind]}` : ""}${p.email ? ` · ${p.email}` : ""}${p.phone ? ` · ${p.phone}` : ""}${tagName && p.tags.length ? ` · tags: ${p.tags.map((t) => tagName.get(t)).filter(Boolean).join(", ")}` : ""} · last written about ${p.lastTouch.slice(0, 10)}`;

/**
 * The tool agents use in Contacts. Looking is free; adding, changing, tagging or writing a note waits for the
 * owner's yes, like anything else that changes the owner's records. `who` says which agent is calling.
 */
export function contactsTool(who: (conversationId: string) => By): Tool {
  return defineTool<{ action: "find" | "read" | "quiet" | "add" | "update" | "note" | "tag"; query?: string; kind?: string; tag?: string; place?: string; days?: number; person?: string; name?: string; email?: string; phone?: string; role?: string; company?: string; text?: string; about?: string }>({
    name: "contacts",
    description:
      "Contacts: the organization's people and companies (customers, leads, suppliers, partners). " +
      "\"find\" lists people matching a few words (name, company, email, phone, city, tag, notes); leave query empty for everyone; kind, tag and place narrow it. \"read\" shows one person with every detail and the notes about them. " +
      "\"quiet\" lists people nobody has written about for a number of days, oldest first: who to get back in touch with. " +
      "\"add\" adds a person, \"update\" changes one, \"tag\" puts a tag on one, and \"note\" writes a note about one (what was said, what was agreed, what to do next). " +
      "Adding, changing, tagging and writing a note ask the owner first. Find someone before adding them, so nobody is added twice.",
    properties: {
      action: { type: "string", enum: ["find", "read", "quiet", "add", "update", "note", "tag"] },
      query: { type: "string", description: "For find: words to look for." },
      kind: { type: "string", description: "For find, add and update: customer, lead, supplier, partner or other." },
      tag: { type: "string", description: "For find: only people with this tag. For tag: the tag to put on." },
      place: { type: "string", description: "For find: a city, state or country." },
      days: { type: "number", description: "For quiet: how many days without a note. 30 if left out." },
      person: { type: "string", description: "For read, update, tag and note: the person's id, as given by find." },
      name: { type: "string", description: "For add and update: the person's name." },
      email: { type: "string", description: "For add and update: their main email." },
      phone: { type: "string", description: "For add and update: their main phone." },
      role: { type: "string", description: "For add and update: what they do, e.g. Owner or Buyer." },
      company: { type: "string", description: "For add and update: the company's name. A new name adds the company." },
      about: { type: "string", description: "For add and update: background on who they are." },
      text: { type: "string", description: "For note: the note itself." },
    },
    required: ["action"],
    needsApproval: (input) => ["add", "update", "note", "tag"].includes(input.action),
    async run(input, { conversation }) {
      const org = orgs.active();
      const by = who(conversation.id);
      const tagName = new Map(contacts.tags(org).map((t) => [t.id, t.name]));
      if (input.action === "find") {
        const tag = input.tag ? contacts.tags(org).find((t) => same(t.name, input.tag!)) : null;
        if (input.tag && !tag) return `There is no tag called “${input.tag}” in Contacts.`;
        const { total, people } = contacts.find(org, { q: String(input.query ?? ""), kind: input.kind ? kind(input.kind) : undefined, tags: tag ? [tag.id] : undefined, place: input.place }, 0, 50);
        if (!total) return input.query ? `Nobody in Contacts matches “${input.query}”.` : "Nobody in Contacts matches that.";
        return `${total} ${total === 1 ? "person" : "people"}${total > 50 ? ", the first 50 shown" : ""}:\n${people.map((p) => line(p, tagName)).join("\n")}`;
      }
      if (input.action === "quiet") {
        const days = Math.max(1, Math.floor(Number(input.days) || 30));
        const found = contacts.quiet(org, days);
        return found.length ? `${found.length} with nothing written for ${days} days or more, oldest first:\n${found.slice(0, 50).map((p) => line(p, tagName)).join("\n")}` : `Everyone in Contacts has been written about in the last ${days} days.`;
      }
      if (input.action === "add") return `Added to Contacts: ${line(contacts.addPerson(org, input, by), tagName)}`;
      const id = String(input.person ?? "");
      if (!id) throw new Error("Say which person (their id). Use find to look them up.");
      if (input.action === "read") {
        const { person: p, notes, relations } = contacts.person(org, id);
        const fields = new Map(contacts.fields(org).map((f) => [f.id, f.label]));
        const more = [
          ...p.emails.slice(1).map((e) => `Email (${e.label}): ${e.value}`),
          ...p.phones.slice(1).map((e) => `Phone (${e.label}): ${e.value}`),
          ...p.addresses.map((a) => `Address (${a.label}): ${[a.street, a.city, a.region, a.postcode, a.country].filter(Boolean).join(", ")}`),
          ...p.links.map((e) => `${e.label}: ${e.value}`),
          ...(p.birthday ? [`Birthday: ${p.birthday}`] : []),
          ...Object.entries(p.custom).filter(([k]) => fields.has(k)).map(([k, v]) => `${fields.get(k)}: ${shown(v)}`),
          ...relations.map((r) => `${r.words} ${r.name}`),
          ...(p.about ? [`About: ${p.about}`] : []),
        ];
        return `${line(p, tagName)}${more.length ? `\n${more.join("\n")}` : ""}\n\n${notes.length ? notes.map((n) => `${n.at.slice(0, 10)}, ${n.byName}: ${n.text}`).join("\n") : "(No notes yet.)"}`;
      }
      if (input.action === "update") return `Saved: ${line(contacts.updatePerson(org, id, { name: input.name, email: input.email, phone: input.phone, role: input.role, company: input.company, kind: input.kind, about: input.about }, by), tagName)}`;
      if (input.action === "tag") {
        if (!input.tag) throw new Error("Say which tag.");
        const p = contacts.person(org, id).person;
        contacts.updatePerson(org, id, { tags: [...p.tags, input.tag] }, by);
        return `${p.name} is tagged ${input.tag}.`;
      }
      contacts.addNote(org, id, input.text, by);
      return "The note is saved on their record.";
    },
  });
}
