// Tasks and the team, in words: where everything stands, who suits a task, and how far a task has got.
//
// Everything here takes plain values and gives back words or sums. Nothing touches the page (test/ui/tasks.test.ts).
// Money is said by the caller's own formatter, so this file stands alone and can be tested without the page.
type Say = (dollars: number) => string;

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** One sentence on where the tasks stand. What needs the owner comes first. */
export function tasksSummary(needs: number, going: number, done: number): { lead: string; rest: string } {
  const lead = needs ? `${needs} ${needs === 1 ? "needs" : "need"} you.` : "Nothing needs you.";
  const parts = [going ? `${going} ${going === 1 ? "is" : "are"} being worked on` : "", done ? `${done} ${done === 1 ? "was" : "were"} done this week` : ""].filter(Boolean);
  return { lead, rest: parts.length ? `${parts.join(", and ").replace(/^./, (c) => c.toUpperCase())}.` : "Nothing is being worked on." };
}

/** One sentence on where the team stands. */
export function teamSummary(people: number, working: number, waiting: number, free: number): { lead: string; rest: string } {
  const parts = [working ? `${working} ${working === 1 ? "is" : "are"} working` : "", waiting ? `${waiting} ${waiting === 1 ? "is" : "are"} waiting for you` : "", free ? `${free} ${free === 1 ? "is" : "are"} free` : ""].filter(Boolean);
  const rest = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : (parts[0] ?? "");
  return { lead: `${count(people, "person", "people")}.`, rest: rest ? `${rest.replace(/^./, (c) => c.toUpperCase())}.` : "" };
}

/** Someone who could be given a task: their job in a few words, what their instructions say, and how much is ahead of them. */
export interface Person {
  id: string;
  title: string;
  department: string;
  about: string;
  /** Tasks they are doing or have waiting. */
  busy: number;
  /** True for someone others report to. */
  lead?: boolean;
}

const SMALL = new Set("about after again also before being could every from have into just make need needs over please should some than that them then there these they this those what when where which will with would your their ours mine does done each tell send sent find give take want".split(" "));
/** The words of a text that say what it is about, each cut back to its stem so "invoices" meets "invoice". */
export function stems(text: string): string[] {
  const words = text.toLowerCase().match(/[a-z]{4,}/g) ?? [];
  return [...new Set(words.filter((w) => !SMALL.has(w)).map((w) => w.replace(/(ies)$/, "y").replace(/(ing|ers|er|es|ed|s)$/, "").replace(/e$/, "")).filter((w) => w.length >= 3))];
}

/**
 * Who suits a task, from the words of the task and each person's job. A word in someone's title counts most, then
 * their department, then their instructions. Between equals, whoever has less to do. When nobody's job mentions it,
 * it goes to a lead (who can hand it on), and the reason says so. It is a suggestion: the owner can always change it.
 */
export function pickWho(text: string, people: Person[]): { id: string; why: string; matched: string[] } | null {
  if (!people.length) return null;
  const wanted = stems(text);
  const original = new Map<string, string>();
  for (const w of text.toLowerCase().match(/[a-z]{4,}/g) ?? []) for (const s of stems(w)) if (!original.has(s)) original.set(s, w);
  const scored = people.map((p) => {
    const title = new Set(stems(p.title));
    const department = new Set(stems(p.department));
    const about = new Set(stems(p.about));
    const matched = wanted.filter((w) => title.has(w) || department.has(w) || about.has(w));
    const score = wanted.reduce((sum, w) => sum + (title.has(w) ? 3 : 0) + (department.has(w) ? 2 : 0) + (about.has(w) ? 1 : 0), 0);
    return { p, score, matched };
  });
  const best = scored.slice().sort((a, b) => b.score - a.score || a.p.busy - b.p.busy)[0];
  const ahead = (p: Person) => (p.busy ? `It has ${count(p.busy, "task", "tasks")} ahead of this one.` : "It is free now.");
  if (best.score > 0) {
    const words = best.matched.slice(0, 3).map((s) => original.get(s) ?? s);
    const list = words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words.at(-1)}` : words[0];
    return { id: best.p.id, why: `Its job covers ${list}. ${ahead(best.p)}`, matched: words };
  }
  const lead = people.filter((p) => p.lead).sort((a, b) => a.busy - b.busy)[0] ?? people.slice().sort((a, b) => a.busy - b.busy)[0];
  return { id: lead.id, why: `Nobody's job mentions this, so it goes to ${lead.lead ? "a lead, who can hand it on" : "whoever has the least to do"}. ${ahead(lead)}`, matched: [] };
}

/** How many steps this person's finished tasks usually took: the middle one, once there are at least three to go by. */
export function usualSteps(finished: number[]): number | null {
  const real = finished.filter((n) => n > 0).sort((a, b) => a - b);
  return real.length >= 3 ? real[Math.floor(real.length / 2)] : null;
}

/**
 * How far a task being worked on has got, as a share for the bar and a few words. With parts handed on, it is the
 * parts that are back. Otherwise it is steps taken against what this person's tasks usually take, said with "about"
 * because it is an estimate; with nothing to go by yet, only the step is said and the bar shows no share.
 */
export function progress(steps: number, usual: number | null, parts: { total: number; open: number }): { share: number | null; words: string } {
  if (parts.total > 0 && parts.open > 0) {
    const back = parts.total - parts.open;
    return { share: Math.round((back / parts.total) * 100), words: `waiting on ${count(parts.open, "part", "parts")} from the team` };
  }
  if (steps <= 0) return { share: 0, words: "just started" };
  if (!usual) return { share: null, words: `step ${steps}` };
  if (steps >= usual) return { share: 92, words: `step ${steps}, longer than its usual ${usual}` };
  return { share: Math.max(6, Math.round((steps / usual) * 100)), words: `step ${steps} of about ${usual}` };
}

/** Where a task stands on its way from asked to done: four steps, each past, now or ahead. */
export type Stage = { words: string; at: "was" | "now" | "ahead" };
export function track(status: string, who: string, reviewed = true): Stage[] {
  const at = status === "todo" || status === "paused" ? 0 : status === "working" || status === "waiting" || status === "blocked" ? 1 : status === "review" ? 2 : status === "done" ? 4 : -1;
  const names = ["You asked", status === "todo" || status === "paused" ? `${who} works` : status === "waiting" ? `${who} asks you` : status === "blocked" ? `${who} is stuck` : at > 1 ? `${who} worked` : `${who} is working`, "Your review", "Done"];
  const shown = reviewed ? names : [names[0], names[1], names[3]];
  const place = reviewed ? at : at >= 2 ? at - 1 : at;
  return shown.map((words, i) => ({ words, at: place < 0 ? "ahead" : i < place || (i === 0 && place === 0) ? "was" : i === place ? "now" : "ahead" }));
}

/** What a task like this usually costs, from what this person's finished tasks cost. Null with fewer than three to go by. */
export function usualCost(costs: number[], money: Say): string | null {
  const real = costs.filter((c) => c >= 0.005).sort((a, b) => a - b);
  if (real.length < 3) return null;
  const low = real[Math.floor((real.length - 1) * 0.25)];
  const high = real[Math.ceil((real.length - 1) * 0.75)];
  return low === high || money(low) === money(high) ? `Usually about ${money(low)}, from its last ${real.length} tasks.` : `Usually ${money(low)} to ${money(high)}, from its last ${real.length} tasks.`;
}

/** A due day in words, and whether it has passed. Days are local ("2026-12-04"). */
export function dueWords(due: string | null | undefined, today: string): { words: string; late: boolean } | null {
  if (!due) return null;
  const days = Math.round((Date.parse(`${due}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86400_000);
  if (days < 0) return { words: `Was due ${days === -1 ? "yesterday" : `${-days} days ago`}`, late: true };
  if (days === 0) return { words: "Due today", late: false };
  if (days === 1) return { words: "Due tomorrow", late: false };
  const date = new Date(`${due}T12:00:00Z`);
  if (days < 7) return { words: `Due ${date.toLocaleDateString("en-GB", { weekday: "long", timeZone: "UTC" })}`, late: false };
  return { words: `Due ${date.toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" })}`, late: false };
}
