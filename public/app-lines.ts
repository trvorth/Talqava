// Apps and Files, in words: how many files there are, what happened in an app lately, and what a file is.
//
// Everything here takes plain values and gives back words. Nothing touches the page (test/ui/apps.test.ts).
// "When" is said by the caller's own function, so this file stands alone and can be tested without the page.
type Ago = (iso: string) => string;

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** One sentence at the top of Files: how many there are, and whether a change from the team waits for the owner. */
export function filesSummary(total: number, waiting: number): { lead: string; rest: string } {
  if (!total) return { lead: "No files yet.", rest: "What you and your team write, and the files you bring from your computer, are kept here. Everything stays on this computer." };
  const wait = waiting ? `${waiting} ${waiting === 1 ? "has" : "have"} a change from your team waiting for you. ` : "";
  return { lead: `${count(total, "file", "files")}.`, rest: `${wait}Everything stays on this computer.` };
}

/** A file as the lists know it. */
export interface FileLine {
  title: string;
  /** "file" for one brought from the computer; anything else was written in Talqava. */
  kind: string;
  when: string;
  by?: string;
}

/** What sort of file it is, for its picture: a PDF, a sheet of numbers, a picture, or writing. */
export function fileSort(f: FileLine): "pdf" | "numbers" | "picture" | "writing" {
  if (f.kind === "sheet") return "numbers";
  if (f.kind !== "file") return "writing";
  const ext = f.title.toLowerCase().split(".").pop() ?? "";
  return ext === "pdf" ? "pdf" : ["xls", "xlsx", "csv", "numbers"].includes(ext) ? "numbers" : ["png", "jpg", "jpeg", "gif", "webp", "heic", "svg"].includes(ext) ? "picture" : "writing";
}

/** The line under a file's name: where it came from, and who changed it last. */
export function fileWords(f: FileLine, ago: Ago): string {
  const from = f.kind === "file" ? "From your computer" : "Written here";
  const who = f.by ? `${f.by === "You" || f.by === "you" ? "you" : f.by} changed it ${ago(f.when)}` : f.kind === "file" ? `added ${ago(f.when)}` : `changed ${ago(f.when)}`;
  return `${from} · ${who}`;
}

/** What happened in Files lately, as up to three lines for its card on the Apps page. */
export function filesNews(files: FileLine[], waiting: number, ago: Ago, now: Date = new Date()): string[] {
  if (!files.length) return ["Nothing here yet."];
  const week = now.getTime() - 7 * 86_400_000;
  const fresh = files.filter((f) => Date.parse(f.when) > week).length;
  const latest = files.slice().sort((a, b) => b.when.localeCompare(a.when))[0];
  return [
    `${count(files.length, "file", "files")}. ${fresh ? `${fresh} changed this week.` : "None changed this week."}`,
    `${latest.by && !/^you$/i.test(latest.by) ? `${latest.by} changed` : "You changed"} “${latest.title}” ${ago(latest.when)}.`,
    waiting ? `${count(waiting, "suggested change is", "suggested changes are")} waiting for you.` : "",
  ].filter(Boolean);
}

/** A person as the lists know them. */
export interface PersonLine {
  name: string;
  createdAt: string;
  lastTouch?: string | null;
  notes?: number;
}

/** One sentence at the top of Contacts. */
export function contactsSummary(people: PersonLine[], companies: number, now: Date = new Date()): { lead: string; rest: string } {
  if (!people.length) return { lead: "Nobody here yet.", rest: "Add the people your business deals with: customers, leads and suppliers." };
  const week = now.getTime() - 7 * 86_400_000;
  const added = people.filter((p) => Date.parse(p.createdAt) > week).length;
  const lead = companies ? `${count(people.length, "person", "people")} at ${count(companies, "company", "companies")}.` : `${count(people.length, "person", "people")}.`;
  return { lead, rest: added ? `${added} ${added === 1 ? "was" : "were"} added this week.` : "Nobody was added this week." };
}

/** What happened in Contacts lately, as up to three lines for its card on the Apps page. */
export function contactsNews(people: PersonLine[], companies: number, ago: Ago, now: Date = new Date()): string[] {
  if (!people.length) return ["Nobody here yet."];
  const sum = contactsSummary(people, companies, now);
  const noted = people.filter((p) => p.notes && p.lastTouch).sort((a, b) => String(b.lastTouch).localeCompare(String(a.lastTouch)))[0];
  return [sum.lead, noted ? `Last note: ${noted.name}, ${ago(String(noted.lastTouch))}.` : "", sum.rest].filter(Boolean);
}

// ---------- The public catalogue on Add someone ----------

/** Who made a catalogue agent, for the line under its name. */
export const madeBy = (listing: { madeByTalqava?: boolean; by?: string }): string => (listing.madeByTalqava ? "Made by Talqava" : `Shared by ${listing.by || "someone"}`);

/** One sentence on what the catalogue's list holds, and whether it is fresh. */
export function catalogueLine(list: { listings: unknown[]; kept?: boolean }): string {
  const n = list.listings.length;
  if (!n) return "The catalogue has no agents yet.";
  const count = `${n} agent${n === 1 ? "" : "s"}, free`;
  return list.kept ? `${count}. GitHub could not be reached, so this is the list from last time.` : `${count}. Each one was tested before it was listed.`;
}

/** The Terms of Use in four lines, for the screen that asks the owner to agree. The full terms are what counts. */
export const termsPoints = () => [
  "Talqava is free and comes as it is, with no warranty and no promise of support.",
  "You pay your own AI and service costs. The budgets in Talqava are estimates and may not stop the spending.",
  "You are responsible for what your agents do. Check their work before you rely on it.",
  "Your data stays on this computer, and we have no copy. Keep your own backups. We only receive a record, with nothing about you, that you agreed.",
];

/** The sentence above those lines: a first agreement, or the terms changed since the owner last agreed. */
export const termsLead = (terms: { effective?: string; changed?: boolean }) =>
  terms.changed
    ? `The Terms of Use were updated${terms.effective ? ` on ${terms.effective}` : ""}. Please read them and agree to carry on. In short:`
    : "Using Talqava Office means agreeing to its terms. In short:";
