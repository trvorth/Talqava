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
  ["agents", "Your agents"],
  ["you", "You"],
  ["failed", "Did not work"],
  ["cost", "Cost money"],
] as const;
export type Filter = (typeof FILTERS)[number][0];

export function matches(e: Entry, filter: Filter): boolean {
  if (filter === "agents") return e.actor !== "owner" && e.actor !== "system";
  if (filter === "you") return e.actor === "owner";
  if (filter === "failed") return failed(e);
  if (filter === "cost") return Boolean(e.cost && e.cost > 0);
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
