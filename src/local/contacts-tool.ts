// Contacts for agents: the contacts tool (R14 in docs/contacts.md). Kept apart from contacts.ts so neither grows
// too large.
import { orgs } from "./orgs.ts";
import { defineTool } from "../core/tooling.ts";
import type { Tool } from "../core/types.ts";
import { contacts, kind, KIND_WORDS, same, shown, type By, type Person } from "./contacts.ts";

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

