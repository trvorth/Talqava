// The Activity log, as lines a person can read: which records are the app's own technical notes, how a record is
// said as a sentence, which day it belongs under, and which records in a row are one thing done several times.
//
// Everything here takes records and gives back words or groups. Nothing touches the page (test/ui/activity.test.ts).

/** One record of the activity log, as the server gives it. */
export interface Entry {
  at: string;
  actor: string;
  actorName: string;
  kind: string;
  action: string;
  detail?: string;
  task?: string;
  cost?: number;
  ok?: boolean;
}

/**
 * A technical record: the app's own note of a request ("POST contacts / people"), kept for an auditor. The same
 * thing is nearly always recorded in plain words beside it, so these are left out of the list unless asked for.
 */
export const isTechnical = (e: Entry): boolean => e.kind === "other" || /^(GET|POST|PUT|PATCH|DELETE) /.test(e.action);

/** Whether a record is the app being opened: true, but not news. */
export const isOpening = (e: Entry): boolean => e.action === "Started the app";

/** Whether something did not work. */
export const failed = (e: Entry): boolean => e.ok === false || e.kind === "problem";

/** The ways to narrow the list. */
export const FILTERS = [
  ["all", "Everything"],
  ["agents", "Your team"],
  ["you", "You"],
  ["failed", "Did not work"],
  ["changed", "Sent or changed something"],
] as const;
export type Filter = (typeof FILTERS)[number][0];

// The first words of a record that mean something left the business or was altered.
const CHANGING = /^(Sent|Changed|Deleted|Removed|Published|Posted|Updated|Wrote|Created|Saved|Added|Moved|Renamed|Paid|Replied)\b/;
/** Whether an agent sent or changed something. What the owner does by hand is not counted: this is for what the team did. */
export const changes = (e: Entry): boolean => e.actor !== "owner" && e.actor !== "system" && CHANGING.test(e.action.trim());

export function matches(e: Entry, filter: Filter): boolean {
  if (filter === "agents") return e.actor !== "owner" && e.actor !== "system";
  if (filter === "you") return e.actor === "owner";
  if (filter === "failed") return failed(e);
  if (filter === "changed") return changes(e);
  return true;
}

// The first word of an action that says who did it can take a subject in front: "Added …" becomes "You added …".
const PAST = /^(?:[A-Z][a-z]+ed|Wrote|Set|Sent|Gave|Made|Ran|Took|Put|Kept|Chose|Left|Read|Began|Said|Got|Built|Drew|Found|Sold|Paid|Told|Brought|Withdrew|Undid|Forgot)\b/;

/** A record as a sentence: who did what. A record that already reads as a sentence is left as it is. */
export function sentence(e: Entry): string {
  const action = e.action.trim();
  if (!PAST.test(action)) return action;
  const rest = action[0].toLowerCase() + action.slice(1);
  if (e.actor === "owner") return `You ${rest}`;
  if (e.actor === "system") return action;
  const name = e.actorName || "An agent";
  return `${/^(Your|The|An?) /.test(name) ? name : `The ${name}`} ${rest}`;
}

/** The detail under a line, when it is words. A detail that is the app's own data (JSON) is kept for the opened record. */
export function plainDetail(e: Entry): string {
  const d = (e.detail ?? "").trim();
  if (!d || /^[[{]/.test(d) || /"\w+":/.test(d)) return "";
  return d.length > 140 ? `${d.slice(0, 140)}…` : d;
}

/** The heading a day is listed under: Today, Yesterday, the weekday within a week, then the date. */
export function dayLabel(iso: string, now: Date = new Date()): string {
  const then = new Date(iso);
  const days = Math.round((new Date(now.toDateString()).getTime() - new Date(then.toDateString()).getTime()) / 86_400_000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return then.toLocaleDateString("en-GB", { weekday: "long" });
  return then.toLocaleDateString("en-GB", { day: "numeric", month: "long", ...(then.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) });
}

/** The time of day, to the minute. */
export const clock = (iso: string): string => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** One line of the list: a record, with any others that were the same thing done again straight after. */
export interface Line {
  first: Entry;
  /** Every record this line stands for, the first included, newest first. */
  all: Entry[];
  cost: number;
  failed: boolean;
}

// What makes two records "the same thing again": who, what kind, and the verb they start with.
const verb = (e: Entry) => e.action.trim().split(/\s+/)[0] ?? "";

/**
 * Folds records that are one thing done several times into one line: the same person, the same kind of thing, the
 * same first word, within two minutes of each other. Adding three people is one line, not three. A record that
 * failed is never folded away: it keeps a line of its own.
 */
export function fold(entries: Entry[]): Line[] {
  const lines: Line[] = [];
  for (const e of entries) {
    const last = lines.at(-1);
    const prev = last?.all.at(-1);
    const together = last && prev && !failed(e) && !last.failed && prev.actor === e.actor && prev.kind === e.kind && verb(prev) === verb(e) && Math.abs(Date.parse(prev.at) - Date.parse(e.at)) <= 120_000;
    if (together) {
      last.all.push(e);
      last.cost += e.cost ?? 0;
    } else lines.push({ first: e, all: [e], cost: e.cost ?? 0, failed: failed(e) });
  }
  return lines;
}

/** A folded line's words: the first record, and how many more like it. */
export const lineWords = (line: Line): string => (line.all.length > 1 ? `${sentence(line.first)}, and ${line.all.length - 1} more like it` : sentence(line.first));

/** Lines under the day they happened, newest day first, in the order given. */
export function byDay(lines: Line[], now: Date = new Date()): { day: string; lines: Line[] }[] {
  const days: { day: string; lines: Line[] }[] = [];
  for (const line of lines) {
    const day = dayLabel(line.first.at, now);
    if (days.at(-1)?.day === day) days.at(-1)!.lines.push(line);
    else days.push({ day, lines: [line] });
  }
  return days;
}

/** A piece of work: every record of one task on one day, or a line of records with no task. */
export interface Piece {
  /** The newest record. */
  first: Entry;
  /** Every record, newest first. */
  all: Entry[];
  cost: number;
  /** How many of its records did not work. */
  failed: number;
  /** The task the records belong to, when they belong to one. */
  task?: string;
}

/**
 * Gathers records into pieces of work. The records of one task on one day become one piece, however many other
 * things happened in between, so twenty steps are one entry and not twenty lines. Records with no task are folded
 * as before (the same thing done several times is one line). Pieces are in the order of their newest record.
 */
export function pieces(entries: Entry[], now: Date = new Date()): Piece[] {
  const out: Piece[] = [];
  const byTask = new Map<string, Piece>();
  const loose: Entry[] = [];
  const flush = () => {
    for (const line of fold(loose.splice(0))) out.push({ first: line.first, all: line.all, cost: line.cost, failed: line.failed ? 1 : 0 });
  };
  for (const e of entries) {
    if (!e.task || e.actor === "owner") {
      loose.push(e);
      continue;
    }
    const key = `${e.task}|${dayLabel(e.at, now)}`;
    const piece = byTask.get(key);
    if (piece) {
      piece.all.push(e);
      piece.cost += e.cost ?? 0;
      piece.failed += failed(e) ? 1 : 0;
      continue;
    }
    flush();
    const made: Piece = { first: e, all: [e], cost: e.cost ?? 0, failed: failed(e) ? 1 : 0, task: e.task };
    byTask.set(key, made);
    out.push(made);
  }
  flush();
  return out;
}

const COUNTED: [RegExp, string][] = [[/^Read\b/, "read"], [/^Searched\b/, "searched"], [/^(Wrote|Created|Saved)\b/, "wrote"], [/^Drafted\b/, "drafted"], [/^(Sent|Replied|Posted|Published)\b/, "sent"], [/^(Changed|Updated|Moved|Renamed)\b/, "changed"], [/^(Deleted|Removed)\b/, "deleted"], [/^Asked\b/, "asked you"]];
/** What a piece of work came to, in a few words: how many steps, and how many of them read, wrote, sent and so on. */
export function tally(piece: Piece): string {
  const counts = new Map<string, number>();
  for (const e of piece.all) for (const [test, word] of COUNTED) if (test.test(e.action.trim())) counts.set(word, (counts.get(word) ?? 0) + 1);
  const did = COUNTED.map(([, word]) => word).filter((word, i, all) => all.indexOf(word) === i && counts.has(word)).map((word) => `${word} ${counts.get(word)} time${counts.get(word) === 1 ? "" : "s"}`);
  return [`${piece.all.length} step${piece.all.length === 1 ? "" : "s"}`, ...did.slice(0, 3)].join(" · ");
}

/** A piece of work as a heading: who worked on what. A piece with no task reads as its line does. */
export function pieceWords(piece: Piece, title?: string): string {
  if (!piece.task || piece.all.length === 1) return lineWords({ first: piece.first, all: piece.all, cost: piece.cost, failed: piece.failed > 0 });
  const name = piece.first.actorName || "An agent";
  const who = /^(Your|The|An?) /.test(name) ? name : `The ${name}`;
  return title ? `${who} worked on “${title}”` : `${who} worked on a task`;
}

/** One sentence on a day: how many pieces of work, how many steps, what it cost, and how much did not work. */
export function daySummary(day: Piece[], money: (n: number) => string): { lead: string; rest: string } {
  if (!day.length) return { lead: "Nothing yet today.", rest: "" };
  const steps = day.reduce((n, p) => n + p.all.length, 0);
  const cost = day.reduce((n, p) => n + p.cost, 0);
  const bad = day.reduce((n, p) => n + p.failed, 0);
  const lead = `Today: ${day.length} piece${day.length === 1 ? "" : "s"} of work, ${steps} step${steps === 1 ? "" : "s"}${cost >= 0.005 ? `, ${money(cost)}` : ""}.`;
  return { lead, rest: bad ? `${bad} thing${bad === 1 ? "" : "s"} did not work.` : "Everything worked." };
}

/** Whether the work carried on after a record that did not work: later records of the same task, as a sentence. */
export function carriedOn(e: Entry, all: Entry[]): string {
  if (!e.task) return "";
  const after = all.filter((x) => x.task === e.task && x.at > e.at && !failed(x)).length;
  return after ? `Yes: ${after} more step${after === 1 ? "" : "s"} followed in the same task.` : "No: nothing followed it in that task.";
}

/** The owner's yes for a record: an approval of theirs for the same task in the ten minutes before it, if there was one. */
export function approvalFor(e: Entry, all: Entry[]): Entry | null {
  if (!e.task || e.actor === "owner") return null;
  const from = Date.parse(e.at) - 600_000;
  return all.filter((x) => x.actor === "owner" && x.kind === "approval" && x.task === e.task && Date.parse(x.at) >= from && x.at <= e.at).sort((a, b) => b.at.localeCompare(a.at))[0] ?? null;
}

/** What names a record, for remembering that the owner said a failure does not matter. */
export const keyOf = (e: Entry): string => `${e.at}|${e.actor}|${e.action}`;

/** The months a copy can be saved for: this one and the five before it, newest first, as ["2026-11", "November 2026"]. */
export function months(now: Date = new Date()): [string, string][] {
  return [0, 1, 2, 3, 4, 5].map((back) => {
    const d = new Date(now.getFullYear(), now.getMonth() - back, 1);
    return [`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`, d.toLocaleDateString("en-GB", { month: "long", year: "numeric" })] as [string, string];
  });
}
