// People and companies: the first shared records, and the Contacts app that shows them.
//
// A shared record is kept by Talqava Office itself, not by one app, so that every app and every agent means the same
// person when they say a name: Contacts is where people and companies are looked at and changed, and later apps
// (mail, meetings, invoices) link to the same rows instead of keeping lists of their own. They live in the
// organization's database, beside its goals and tasks, and are covered by the same backup.
import type { DatabaseSync } from "node:sqlite";
import { newId } from "./store.ts";
import { orgs } from "./orgs.ts";
import type { Org } from "./orgs.ts";
import { openOrgDb } from "./library.ts";
import { audit } from "./audit.ts";
import { parseCsv } from "./tables.ts";
import { defineTool } from "../core/tooling.ts";
import type { Tool } from "../core/types.ts";

export interface Company {
  id: string;
  name: string;
  website: string;
  about: string;
  people: number;
  createdAt: string;
  updatedAt: string;
}

export interface PersonNote {
  id: string;
  text: string;
  /** "owner", or the id of the agent that wrote it. */
  by: string;
  byName: string;
  at: string;
}

export interface Person {
  id: string;
  name: string;
  email: string;
  phone: string;
  /** What they do there, e.g. "Owner" or "Buyer". */
  role: string;
  company: string | null;
  companyName: string;
  notes: number;
  /** When they were last written about: the newest note, or when they were added. */
  lastTouch: string;
  createdAt: string;
  updatedAt: string;
}

type Row = Record<string, string | number | null>;
const ready = new WeakSet<DatabaseSync>();
const now = () => new Date().toISOString();
const plain = (value: unknown) => (typeof value === "string" || typeof value === "number" ? String(value) : "");
const text = (value: unknown, max: number) => plain(value).replace(/\s+/g, " ").trim().slice(0, max);
/** Two names are the same whatever their capitals, accented letters included. */
const same = (a: string, b: string) => a.toLocaleLowerCase() === b.toLocaleLowerCase();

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
  `);
  ready.add(d);
  return d;
}

const PEOPLE = `
  select p.*, coalesce(c.name, '') company_name,
    (select count(*) from people_notes n where n.person = p.id) notes,
    coalesce((select max(at) from people_notes n where n.person = p.id), p.created_at) last_touch
  from people p left join companies c on c.id = p.company`;

const person = (r: Row): Person => ({
  id: String(r.id),
  name: String(r.name),
  email: String(r.email),
  phone: String(r.phone),
  role: String(r.role),
  company: r.company ? String(r.company) : null,
  companyName: String(r.company_name ?? ""),
  notes: Number(r.notes ?? 0),
  lastTouch: String(r.last_touch),
  createdAt: String(r.created_at),
  updatedAt: String(r.updated_at),
});

const company = (r: Row): Company => ({ id: String(r.id), name: String(r.name), website: String(r.website), about: String(r.about), people: Number(r.people ?? 0), createdAt: String(r.created_at), updatedAt: String(r.updated_at) });

/** Who is making a change: the owner, or an agent by id and job title. */
export interface By {
  id: string;
  name: string;
}
const OWNER: By = { id: "owner", name: "You" };
const record = (by: By, action: string, detail?: string) => audit({ actor: by.id === "owner" ? "owner" : "agent", actorName: by.name, kind: "contacts", action, detail });

export const contacts = {
  people(org: Org, query = ""): Person[] {
    const all = (db(org.id).prepare(`${PEOPLE} order by p.name collate nocase`).all() as unknown as Row[]).map(person);
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return words.length ? all.filter((p) => ((hay) => words.every((w) => hay.includes(w)))(`${p.name} ${p.email} ${p.phone} ${p.role} ${p.companyName}`.toLowerCase())) : all;
  },

  /** People nobody has written about for this many days: who to get back in touch with. */
  quiet(org: Org, days: number): Person[] {
    // Between a day and a hundred years: anything else is not a length of time.
    const span = Math.min(36_500, Math.max(1, Math.floor(Number(days)) || 30));
    const before = new Date(Date.now() - span * 86400_000).toISOString();
    return this.people(org).filter((p) => p.lastTouch < before).sort((a, b) => a.lastTouch.localeCompare(b.lastTouch));
  },

  person(org: Org, id: string): { person: Person; notes: PersonNote[] } {
    const r = db(org.id).prepare(`${PEOPLE} where p.id = ?`).get(String(id)) as unknown as Row | undefined;
    if (!r) throw new Error("There is no such person in Contacts.");
    const notes = (db(org.id).prepare("select * from people_notes where person = ? order by at desc").all(String(id)) as unknown as Row[]).map((n) => ({ id: String(n.id), text: String(n.body), by: String(n.by), byName: String(n.by_name), at: String(n.at) }));
    return { person: person(r), notes };
  },

  companies(org: Org): Company[] {
    return (db(org.id).prepare("select c.*, (select count(*) from people p where p.company = c.id) people from companies c order by c.name collate nocase").all() as unknown as Row[]).map(company);
  },

  /** The company with this id or this name; a new name makes a new company. Empty means none. */
  companyFor(org: Org, value: unknown, by: By = OWNER): string | null {
    const wanted = text(value, 120);
    if (!wanted) return null;
    const d = db(org.id);
    const known = this.companies(org).find((c) => c.id === wanted || same(c.name, wanted));
    if (known) return known.id;
    const id = newId();
    d.prepare("insert into companies (id, name, created_at, updated_at) values (?, ?, ?, ?)").run(id, wanted, now(), now());
    record(by, `Added the company “${wanted}” to Contacts`);
    return id;
  },

  addPerson(org: Org, input: { name?: unknown; email?: unknown; phone?: unknown; role?: unknown; company?: unknown }, by: By = OWNER): Person {
    const name = text(input.name, 120);
    if (!name) throw new Error("Give the person's name.");
    const email = text(input.email, 200).toLowerCase();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("That email address does not look right.");
    const d = db(org.id);
    // The same email is the same person: nobody is added twice.
    if (email) {
      const twin = d.prepare("select id, name from people where email = ?").get(email) as unknown as { id: string; name: string } | undefined;
      if (twin) throw new Error(`${twin.name} is already in Contacts with that email address.`);
    }
    const id = newId();
    d.prepare("insert into people (id, name, email, phone, role, company, created_at, updated_at) values (?, ?, ?, ?, ?, ?, ?, ?)").run(id, name, email, text(input.phone, 40), text(input.role, 80), this.companyFor(org, input.company, by), now(), now());
    record(by, `Added ${name} to Contacts`);
    return this.person(org, id).person;
  },

  updatePerson(org: Org, id: string, input: { name?: unknown; email?: unknown; phone?: unknown; role?: unknown; company?: unknown }, by: By = OWNER): Person {
    const was = this.person(org, id).person;
    const name = input.name === undefined ? was.name : text(input.name, 120);
    if (!name) throw new Error("A person needs a name.");
    const email = input.email === undefined ? was.email : text(input.email, 200).toLowerCase();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("That email address does not look right.");
    const d = db(org.id);
    if (email && email !== was.email && d.prepare("select 1 from people where email = ? and id != ?").get(email, was.id)) throw new Error("Someone else in Contacts already has that email address.");
    d.prepare("update people set name = ?, email = ?, phone = ?, role = ?, company = ?, updated_at = ? where id = ?").run(
      name, email, input.phone === undefined ? was.phone : text(input.phone, 40), input.role === undefined ? was.role : text(input.role, 80), input.company === undefined ? was.company : this.companyFor(org, input.company, by), now(), was.id,
    );
    record(by, `Changed ${name} in Contacts`);
    return this.person(org, id).person;
  },

  removePerson(org: Org, id: string, by: By = OWNER): void {
    const was = this.person(org, id).person;
    const d = db(org.id);
    d.prepare("delete from people_notes where person = ?").run(was.id);
    d.prepare("delete from people where id = ?").run(was.id);
    record(by, `Removed ${was.name} from Contacts`);
  },

  addNote(org: Org, id: string, body: unknown, by: By = OWNER): PersonNote {
    const who = this.person(org, id).person;
    const words = plain(body).trim().slice(0, 4000);
    if (!words) throw new Error("Write the note first.");
    const note = { id: newId(), text: words, by: by.id, byName: by.name, at: now() };
    db(org.id).prepare("insert into people_notes (id, person, body, by, by_name, at) values (?, ?, ?, ?, ?, ?)").run(note.id, who.id, note.text, note.by, note.byName, note.at);
    record(by, `Wrote a note about ${who.name}`);
    return note;
  },

  updateCompany(org: Org, id: string, input: { name?: unknown; website?: unknown; about?: unknown }): Company {
    const was = this.companies(org).find((c) => c.id === String(id));
    if (!was) throw new Error("There is no such company in Contacts.");
    const name = input.name === undefined ? was.name : text(input.name, 120);
    if (!name) throw new Error("A company needs a name.");
    if (this.companies(org).some((c) => c.id !== was.id && same(c.name, name))) throw new Error(`There is already a company called ${name}.`);
    db(org.id).prepare("update companies set name = ?, website = ?, about = ?, updated_at = ? where id = ?").run(name, input.website === undefined ? was.website : text(input.website, 200), input.about === undefined ? was.about : plain(input.about).trim().slice(0, 2000), now(), was.id);
    record(OWNER, `Changed the company “${name}” in Contacts`);
    return this.companies(org).find((c) => c.id === was.id)!;
  },

  /** Removes a company. Its people stay, without a company. */
  removeCompany(org: Org, id: string): void {
    const was = this.companies(org).find((c) => c.id === String(id));
    if (!was) throw new Error("There is no such company in Contacts.");
    const d = db(org.id);
    d.prepare("update people set company = null where company = ?").run(was.id);
    d.prepare("delete from companies where id = ?").run(was.id);
    record(OWNER, `Removed the company “${was.name}” from Contacts`);
  },

  /**
   * Brings in people from a list saved as text (CSV; commas, semicolons or tabs). The first line names the columns;
   * the usual names for a name, email, phone, company and job are recognised in any order, as spreadsheets and
   * address books write them. A line with no name, or with an email already in Contacts, is left out and counted.
   * An email that does not look right is dropped and the person is still brought in.
   */
  importCsv(org: Org, csv: unknown): { added: number; skipped: number; noName: number; already: number; badEmail: number } {
    const rows = parseCsv(plain(csv));
    if (rows.length < 2) throw new Error("That file has no people in it. The first line should name the columns: name, email, phone, company.");
    const head = rows[0].map((h) => h.trim().toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " "));
    // The first of these names that a column is called exactly: "job title" before "title", so "Mr." is not a job.
    const at = (...names: string[]) => names.map((n) => head.indexOf(n)).find((i) => i >= 0) ?? -1;
    const col = {
      name: at("name", "full name", "fullname", "display name", "contact name", "contact"),
      first: at("first name", "firstname", "given name", "first"),
      last: at("last name", "lastname", "family name", "surname", "last"),
      email: at("email", "e mail", "email address", "e mail address", "e mail 1 value", "email 1 value", "primary email"),
      phone: at("phone", "phone number", "mobile", "mobile phone", "telephone", "tel", "phone 1 value", "business phone"),
      company: at("company", "company name", "organization", "organisation", "organization name", "organization 1 name", "business"),
      role: at("job title", "role", "position", "organization 1 title", "title"),
    };
    if (col.name < 0 && col.first < 0) throw new Error("That file has no column called name. The first line should name the columns: name, email, phone, company.");
    const known = new Set(this.people(org).map((p) => p.email).filter(Boolean));
    const count = { added: 0, skipped: 0, noName: 0, already: 0, badEmail: 0 };
    for (const r of rows.slice(1)) {
      const pick = (i: number) => (i >= 0 ? (r[i] ?? "") : "");
      const name = text(col.name >= 0 ? pick(col.name) : `${pick(col.first)} ${pick(col.last)}`, 120);
      let email = text(pick(col.email), 200).toLowerCase();
      if (!name) {
        count.noName++;
        continue;
      }
      if (email && known.has(email)) {
        count.already++;
        continue;
      }
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) (email = ""), count.badEmail++;
      this.addPerson(org, { name, email, phone: pick(col.phone), company: pick(col.company), role: pick(col.role) });
      if (email) known.add(email);
      count.added++;
    }
    count.skipped = count.noName + count.already;
    return count;
  },
};

const line = (p: Person) => `[${p.id}] ${p.name}${p.role || p.companyName ? ` (${[p.role, p.companyName].filter(Boolean).join(", ")})` : ""}${p.email ? ` · ${p.email}` : ""}${p.phone ? ` · ${p.phone}` : ""} · last written about ${p.lastTouch.slice(0, 10)}`;

/**
 * The tool agents use in Contacts. Looking is free; adding, changing or writing a note waits for the owner's yes,
 * like anything else that changes the owner's records. `who` says which agent is calling.
 */
export function contactsTool(who: (conversationId: string) => By): Tool {
  return defineTool<{ action: "find" | "read" | "quiet" | "add" | "update" | "note"; query?: string; days?: number; person?: string; name?: string; email?: string; phone?: string; role?: string; company?: string; text?: string }>({
    name: "contacts",
    description:
      "Contacts: the organization's people and companies (customers, leads, suppliers). " +
      "\"find\" lists people matching a few words (name, company, email); leave query empty for everyone. \"read\" shows one person with the notes about them. " +
      "\"quiet\" lists people nobody has written about for a number of days, oldest first: who to get back in touch with. " +
      "\"add\" adds a person, \"update\" changes one, and \"note\" writes a note about one (what was said, what was agreed, what to do next). " +
      "Adding, changing and writing a note ask the owner first. Find someone before adding them, so nobody is added twice.",
    properties: {
      action: { type: "string", enum: ["find", "read", "quiet", "add", "update", "note"] },
      query: { type: "string", description: "For find: words to look for." },
      days: { type: "number", description: "For quiet: how many days without a note. 30 if left out." },
      person: { type: "string", description: "For read, update and note: the person's id, as given by find." },
      name: { type: "string", description: "For add and update: the person's name." },
      email: { type: "string", description: "For add and update." },
      phone: { type: "string", description: "For add and update." },
      role: { type: "string", description: "For add and update: what they do, e.g. Owner or Buyer." },
      company: { type: "string", description: "For add and update: the company's name. A new name adds the company." },
      text: { type: "string", description: "For note: the note itself." },
    },
    required: ["action"],
    needsApproval: (input) => input.action === "add" || input.action === "update" || input.action === "note",
    async run(input, { conversation }) {
      const org = orgs.active();
      const by = who(conversation.id);
      if (input.action === "find") {
        const found = contacts.people(org, String(input.query ?? ""));
        if (!found.length) return input.query ? `Nobody in Contacts matches “${input.query}”.` : "Contacts is empty.";
        return `${found.length} ${found.length === 1 ? "person" : "people"}${found.length > 50 ? ", the first 50 shown" : ""}:\n${found.slice(0, 50).map(line).join("\n")}`;
      }
      if (input.action === "quiet") {
        const days = Math.max(1, Math.floor(Number(input.days) || 30));
        const found = contacts.quiet(org, days);
        return found.length ? `${found.length} with nothing written for ${days} days or more, oldest first:\n${found.slice(0, 50).map(line).join("\n")}` : `Everyone in Contacts has been written about in the last ${days} days.`;
      }
      if (input.action === "add") return `Added to Contacts: ${line(contacts.addPerson(org, input, by))}`;
      const id = String(input.person ?? "");
      if (!id) throw new Error("Say which person (their id). Use find to look them up.");
      if (input.action === "read") {
        const { person: p, notes } = contacts.person(org, id);
        return `${line(p)}\n\n${notes.length ? notes.map((n) => `${n.at.slice(0, 10)}, ${n.byName}: ${n.text}`).join("\n") : "(No notes yet.)"}`;
      }
      if (input.action === "update") return `Saved: ${line(contacts.updatePerson(org, id, { name: input.name, email: input.email, phone: input.phone, role: input.role, company: input.company }, by))}`;
      contacts.addNote(org, id, input.text, by);
      return "The note is saved on their record.";
    },
  });
}
