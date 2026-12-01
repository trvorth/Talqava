// Usage, as an answer: what was spent, whether that is fine against the limit, and where it went.
//
// Everything here takes figures and gives back words or sums. Nothing touches the page (test/ui/usage.test.ts).
// Money is said by the caller's own formatter, so this file stands alone and can be tested without the page.
type Say = (dollars: number) => string;

/** A calendar month in the report: its name, its length, and how many of its days have passed. */
export interface Month {
  name: string;
  days: number;
  reached: number;
  over: boolean;
}

/** What the month is likely to come to at the pace so far. For a month that is over, what it did come to. */
export function pace(spent: number, month: Month): number {
  if (month.over || month.reached >= month.days) return spent;
  return month.reached > 0 ? (spent / month.reached) * month.days : spent;
}

/** How the spending stands against the monthly limit, as a word and a tone. */
export type Standing = { tone: "ok" | "warn" | "bad"; words: string };
export function standing(spent: number, limit: number | null | undefined, month: Month): Standing | null {
  if (!limit || limit <= 0) return null;
  if (spent >= limit) return { tone: "bad", words: "At your limit: new work waits until you raise it or the month turns" };
  const likely = pace(spent, month);
  if (!month.over && likely >= limit) return { tone: "warn", words: `On course to reach your limit before ${month.name} ends` };
  if (spent >= limit * 0.8) return { tone: "warn", words: "Close to your limit" };
  return { tone: "ok", words: "Well within your limit" };
}

/** The sentence under the amount: how much of what, and the pace. */
export function headline(spent: number, limit: number | null | undefined, month: Month, money: Say): string {
  const when = month.over ? `spent in ${month.name}` : `spent so far in ${month.name}`;
  return limit && limit > 0 ? `${when}, of your ${money(limit)} limit` : `${when}. You have not set a limit.`;
}
export function paceWords(spent: number, month: Month, money: Say): string {
  if (month.over) return `That was ${month.name} as a whole.`;
  if (spent < 0.005) return "Nothing spent yet this month.";
  return `At this pace, about ${money(pace(spent, month))} by the end of the month.`;
}

/** One thing that was asked for, with what it has cost. */
export interface Spent {
  id: string;
  kind: "task" | "chat";
  title: string;
  updatedAt: string;
  cost: number;
  scheduled?: boolean;
}

/** What a thing was: work that repeats by itself, a task handed to the team, or something asked on Home. */
export const kindOf = (s: Spent): "repeating" | "task" | "home" => (s.scheduled ? "repeating" : s.kind === "task" ? "task" : "home");
export const KIND_WORDS = { task: "Tasks you gave", repeating: "Repeating work", home: "Things you asked on Home" } as const;

/** The things last worked on within a stretch of days (by local day, "2026-11-01" to "2026-11-30"), that cost anything. */
export const within = (all: Spent[], from: string, to: string): Spent[] => all.filter((s) => s.cost > 0 && s.updatedAt.slice(0, 10) >= from && s.updatedAt.slice(0, 10) <= to);

/** Spending by what it was on, largest first, leaving out what cost nothing. */
export function byKind(all: Spent[]): { kind: keyof typeof KIND_WORDS; words: string; cost: number }[] {
  const sums = new Map<keyof typeof KIND_WORDS, number>();
  for (const s of all) sums.set(kindOf(s), (sums.get(kindOf(s)) ?? 0) + s.cost);
  return [...sums].map(([kind, cost]) => ({ kind, words: KIND_WORDS[kind], cost })).filter((x) => x.cost > 0).sort((a, b) => b.cost - a.cost);
}

/** The few things that cost the most. */
export const costliest = (all: Spent[], n = 3): Spent[] => [...all].sort((a, b) => b.cost - a.cost).slice(0, n);

/** A bar's width, as a share of the largest, never so thin it cannot be seen. */
export const share = (value: number, most: number): number => (most > 0 ? Math.max(2, Math.round((value / most) * 100)) : 0);

/** How this month compares with the last, and where most of it went: one or two short sentences. */
export function compare(spent: number, month: Month, last: { name: string; total: number } | null, top: string | undefined, money: Say): string {
  const most = top && spent >= 0.005 ? ` The most went to ${top}.` : "";
  if (!last || last.total < 0.005) return most.trim();
  const likely = pace(spent, month);
  const gap = likely - last.total;
  const versus = Math.abs(gap) < Math.max(0.5, last.total * 0.1) ? `About the same as ${last.name} (${money(last.total)}).` : `${money(Math.abs(gap))} ${gap > 0 ? "more" : "less"} than ${last.name} (${money(last.total)}).`;
  return `${versus}${most}`;
}

/**
 * What using a cheaper model for simple steps would have saved this month: about half of what was spent by agents
 * who do their own part (leads and the assistant keep the owner's model). An estimate from list prices, and only
 * offered when it would save at least 50 cents. Null when the setting is already on or there is too little to judge.
 */
export function cheaperSaving(who: { name: string; cost: number }[], keeps: string[], mode: string | undefined): number | null {
  if (mode && mode !== "off") return null;
  const stay = new Set(keeps.map((n) => n.toLowerCase()));
  const movable = who.filter((w) => !stay.has(w.name.toLowerCase())).reduce((sum, w) => sum + w.cost, 0);
  const saved = movable * 0.5;
  return saved >= 0.5 ? saved : null;
}

/** How far a limit has been used, as words and a tone: fine, near (80% and over) or reached. */
export function limitState(spent: number, limit: number | null | undefined): { words: string; tone: "ok" | "warn" | "bad"; share: number } {
  if (!limit || limit <= 0) return { words: "No limit", tone: "ok", share: 0 };
  const share = Math.min(100, Math.round((spent / limit) * 100));
  return spent >= limit ? { words: "Reached: it starts no new work", tone: "bad", share } : spent >= limit * 0.8 ? { words: `${share}% used`, tone: "warn", share } : { words: `${share}% used`, tone: "ok", share };
}
