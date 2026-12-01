// Home and the Inbox, in words: the greeting, how things stand, what to try, and what kind of thing is waiting.
//
// Everything here takes plain values and gives back words. Nothing touches the page (test/ui/home.test.ts).
// Money is said by the caller's own formatter, so this file stands alone and can be tested without the page.
type Say = (dollars: number) => string;

/** A greeting for the time of day, by name when there is one. */
export function greeting(hour: number, name = ""): string {
  const part = hour < 5 ? "Good evening" : hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  return name ? `${part}, ${name}` : part;
}

/** One sentence on how things stand: what needs the owner first, then what the team is on and what today has cost. */
export function homeSummary(needs: number, working: number, spentToday: number, money: Say): { lead: string; rest: string } {
  const lead = needs ? `${needs} thing${needs === 1 ? "" : "s"} need${needs === 1 ? "s" : ""} you.` : "Nothing needs you.";
  const on = working ? `Your team is working on ${working} thing${working === 1 ? "" : "s"}` : "Your team is free";
  const spent = spentToday >= 0.005 ? `${working ? ", and has" : ", and"} spent ${money(spentToday)} today` : "";
  return { lead, rest: `${on}${spent}.` };
}

/**
 * A few things to ask, chosen by what is set up: nothing about email without email connected, nothing about the
 * team without a team. A fixed list, so it is instant and costs nothing.
 */
export function suggestions(has: { team: boolean; mail: boolean; calendar: boolean; tasks: boolean }): string[] {
  const out: string[] = [];
  if (has.team && has.tasks) out.push("What did my team do yesterday?");
  if (has.mail) out.push("Which emails still need a reply from me?");
  if (has.calendar) out.push("What is on this week?");
  if (has.team && !has.tasks) out.push("What could my team take off my plate?");
  out.push("Draft a polite reminder for an unpaid invoice", "Summarise a document I paste in", "Help me plan my week");
  return out.slice(0, 4);
}

/** What kind of thing is waiting, said one of a few ways, and whether it is a decision or something to put right. */
export type Kind = { words: string; tone: "yes" | "fix"; button: string };
const KINDS: Record<string, Kind> = {
  approval: { words: "Needs your yes", tone: "yes", button: "Look and decide" },
  chat: { words: "Needs your yes", tone: "yes", button: "Look and decide" },
  plan: { words: "A plan to approve", tone: "yes", button: "Read the plan" },
  asking: { words: "A question", tone: "yes", button: "Answer" },
  taskreview: { words: "Finished work", tone: "yes", button: "Read it" },
  review: { words: "Changes to review", tone: "yes", button: "Read them" },
  pagechange: { words: "A suggested change", tone: "yes", button: "Look and decide" },
  rowchange: { words: "A suggested change", tone: "yes", button: "Look and decide" },
  proposal: { words: "A suggested position", tone: "yes", button: "Look and decide" },
  reminder: { words: "A reminder", tone: "yes", button: "Open" },
  monthlynear: { words: "A limit is near", tone: "fix", button: "See the limits" },
  totalnear: { words: "A limit is near", tone: "fix", button: "See the limits" },
};
const FIX: Kind = { words: "Needs fixing", tone: "fix", button: "Have a look" };
/** Anything else that waits (a task that could not finish, a limit reached, a service that stopped) needs fixing. */
export const kindOfWaiting = (kind: string): Kind => KINDS[kind] ?? FIX;

/** One sentence at the top of the Inbox: how much is waiting, and since when. */
export function inboxSummary(waiting: number, oldest: string | null, now: Date = new Date()): { lead: string; rest: string } {
  if (!waiting) return { lead: "Nothing is waiting for you.", rest: "" };
  const lead = `${waiting} thing${waiting === 1 ? " is" : "s are"} waiting for you.`;
  if (!oldest) return { lead, rest: "" };
  const then = new Date(oldest);
  const days = Math.round((new Date(now.toDateString()).getTime() - new Date(then.toDateString()).getTime()) / 86_400_000);
  const since = days <= 0 ? (then.getHours() < 12 ? "this morning" : then.getHours() < 18 ? "this afternoon" : "this evening") : days === 1 ? "yesterday" : `${days} days ago`;
  return { lead, rest: waiting === 1 ? `It has waited since ${since}.` : `The oldest has waited since ${since}.` };
}

/** Which day a thing belongs under in a list by day. */
export function dayGroup(iso: string, now: Date = new Date()): "Today" | "Yesterday" | "Earlier this week" | "Older" {
  const days = Math.round((new Date(now.toDateString()).getTime() - new Date(new Date(iso).toDateString()).getTime()) / 86_400_000);
  return days <= 0 ? "Today" : days === 1 ? "Yesterday" : days < 7 ? "Earlier this week" : "Older";
}
