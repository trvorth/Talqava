// Contacts: bringing people in from a file and sending them out (R9, R10 in docs/contacts.md).
//
// CSV from Google Contacts, Outlook, Apple, HubSpot or a spreadsheet, and vCard 2.1, 3 and 4 (vcard.ts). A preview
// shows what a file would bring in before anything is saved. Kept apart from contacts.ts so neither grows too large.
import type { Org } from "./orgs.ts";
import { parseCsv } from "./tables.ts";
import { readVcards, writeVcard, type Card } from "./vcard.ts";
import { contacts, address, changed, db, details, digits, EMAIL, emailTwin, fieldValue, fold, hold, KIND_WORDS, KINDS, OWNER, plain, record, shown, tagIds, tagRows, text, type Address, type By, type Detail, type Person, type PersonInput, type Selection } from "./contacts.ts";

/** What a file would bring in, before anything is saved: the columns and where they go, a few people, and twins. */
export function preview(org: Org, textIn: unknown, mapping?: unknown): ImportPreview {
  const read = readFile(org, plain(textIn), mapping);
  const known = new Set(hold(org).people.flatMap((p) => p.emails.map((e) => e.value)));
  const twins = read.cards.filter((c) => c.emails.some((e) => known.has(e.value.toLowerCase()))).length;
  return { format: read.format, columns: read.columns, total: read.cards.length + read.noName, noName: read.noName, twins, sample: read.cards.slice(0, 5), fields: importFields(org) };
}

/**
 * Brings in people from a CSV or vCard file. A person whose email is already in Contacts is left out ("skip"), or
 * has what they lack filled in ("fill"). A line with no name is left out and counted. An email that does not look
 * right is dropped and the person is still brought in.
 */
export function importFile(org: Org, textIn: unknown, options: { mapping?: unknown; twins?: unknown; tag?: unknown } = {}, by: By = OWNER): ImportResult {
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
        contacts.updatePerson(org, twin.id, fillIn(org, twin, input), by, true);
        out.filled++;
        continue;
      }
      const p = contacts.addPerson(org, input, by, true);
      if (c.note) contacts.addNote(org, p.id, c.note, by, true);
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
}

/** Version 1's import: a CSV, people already here left out. */
export function importCsv(org: Org, csv: unknown): { added: number; skipped: number; noName: number; already: number; badEmail: number } {
  const text = plain(csv);
  if (/^\s*BEGIN:VCARD/i.test(text)) throw new Error("That is a vCard file. Bring it in as a vCard.");
  const rows = parseCsv(text);
  if (rows.length < 2) throw new Error("That file has no people in it. The first line should name the columns: name, email, phone, company.");
  const r = contacts.importFile(org, text, { twins: "skip" });
  return { added: r.added, skipped: r.skipped, noName: r.noName, already: r.already, badEmail: r.badEmail };
}

export function exportCsv(org: Org, sel: Selection = {}): string {
  const people = contacts.selected(org, sel);
  const tagName = new Map(tagRows(org).map((t) => [t.id, t.name]));
  const fields = contacts.fields(org).filter((f) => f.applies === "person");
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
}

export function exportVcard(org: Org, sel: Selection = {}): string {
  const tagName = new Map(tagRows(org).map((t) => [t.id, t.name]));
  const d = db(org.id);
  return contacts.selected(org, sel)
    .map((p) => {
      const photo = String((d.prepare("select photo from people where id = ?").get(p.id) as { photo: string } | undefined)?.photo ?? "");
      return writeVcard({ ...p, photo, tagNames: p.tags.map((t) => tagName.get(t) ?? "").filter(Boolean), kindWord: KIND_WORDS[p.kind] ?? "" });
    })
    .join("");
}

/** A CSV cell. A value a spreadsheet would run as a formula gets a leading apostrophe. */
function csvCell(v: unknown): string {
  let t = v == null ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(t)) t = `'${t}`;
  return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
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
  // A contacts file has a few dozen columns; a crafted one can't make every row walk a million of them (finding F51).
  const rows = parseCsv(t).slice(0, 100_001).map((row) => row.slice(0, 300));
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
  const used = map.flatMap((field, i) => (field ? [[field, i] as const] : []));
  for (const r of rows.slice(1)) {
    const c: Card = { name: "", nickname: "", role: "", department: "", company: "", kind: "", birthday: "", emails: [], phones: [], addresses: [], links: [], tags: [], custom: {}, about: "", note: "", photo: "" };
    const parts: Record<string, string> = {};
    const place: Partial<Address> = {};
    used.forEach(([field, i]) => {
      const v = (r[i] ?? "").trim();
      if (!v) return;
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
  // One pass over the rows for every column's first value.
  const samples: string[] = rows[0].map(() => "");
  let missing = samples.length;
  for (let k = 1; k < rows.length && missing; k++)
    rows[k].forEach((v, i) => {
      if (i < samples.length && !samples[i] && v?.trim()) (samples[i] = v.trim().slice(0, 60)), missing--;
    });
  const columns = rows[0].map((head, i) => ({ head, field: map[i], sample: samples[i] }));
  return { format: "csv", cards, noName, columns };
}
