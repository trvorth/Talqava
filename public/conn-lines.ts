// Connections, in words: how things stand, what the team did with a connection lately, and what to connect by what
// the owner wants done.
//
// Everything here takes plain values and gives back words. Nothing touches the page (test/ui/connections.test.ts).
// "When" is said by the caller's own function, so this file stands alone and can be tested without the page.
type Ago = (iso: string) => string;

/** One sentence at the top of Connections: how many there are, and whether any needs the owner. */
export function connSummary(connected: number, broken: number, hasModel: boolean): { lead: string; rest: string } {
  const rest = "Your team uses these, and never sees your passwords.";
  if (!hasModel && !connected) return { lead: "Nothing is connected yet.", rest: "Start with an AI model: your team needs one to do anything." };
  const total = connected + (hasModel ? 1 : 0);
  const count = `${total} connection${total === 1 ? "" : "s"}.`;
  const needs = !hasModel ? " Your team has no AI model yet." : broken ? ` ${broken} need${broken === 1 ? "s" : ""} you.` : "";
  return { lead: `${count}${needs}`, rest: !needs && total ? `All working. ${rest}` : rest };
}

/** What the team may do with a connection, in a few words. */
export const RULE_WORDS: Record<string, string> = { read: "may only read", ask: "asks before each change", auto: "changes without asking" };

/**
 * The line under a connection: who used it this week (or when it was last used), and what the team may do with it.
 * `users` is everyone who has used it with the time of their last use, newest first.
 */
export function useLine(users: { name: string; at: string }[] | undefined, rule: string | undefined, ago: Ago, now: Date = new Date()): string {
  const may = rule ? RULE_WORDS[rule] : "";
  const week = now.getTime() - 7 * 86_400_000;
  const all = users ?? [];
  const lately = all.filter((u) => Date.parse(u.at) > week).map((u) => (u.name === "Your assistant" ? "your assistant" : u.name));
  const who = lately.length > 2 ? `${lately.slice(0, 2).join(", ")} and ${lately.length - 2} more` : lately.join(" and ");
  const used = lately.length ? `Used this week by ${who}` : all.length ? `Last used ${ago(all[0].at)}` : "Not used yet";
  return [used, may].filter(Boolean).join(" · ");
}

/** Something the owner may want their team to be able to do, and the services that can do it. */
export interface Want {
  title: string;
  about: string;
  /** Ids as the list of connections knows them. */
  ids: string[];
}
const WANTS: Want[] = [
  { title: "Read and draft email", about: "Find messages, and draft replies for you to send.", ids: ["service:gmail", "service:outlook"] },
  { title: "See your calendar", about: "Know when you are free; add or move events with your yes.", ids: ["service:googlecalendar", "service:outlook"] },
  { title: "Read your files", about: "Find and read documents and sheets you keep online.", ids: ["service:googledrive", "service:onedrive"] },
  { title: "Post to your team chat", about: "Send updates to a channel you choose.", ids: ["service:slack"] },
  { title: "Update your website", about: "Draft posts and pages for you to publish.", ids: ["wordpress"] },
  { title: "Reach you on your phone", about: "Talk to your assistant from a messaging app.", ids: ["telegram"] },
];

/** The wants that still have something to connect: each with the services on offer, in order. One already covered by a connection is left out. */
export function wants(offered: string[], connected: string[]): Want[] {
  const on = new Set(offered);
  const done = new Set(connected);
  return WANTS.filter((w) => !w.ids.some((id) => done.has(id))).map((w) => ({ ...w, ids: w.ids.filter((id) => on.has(id)) })).filter((w) => w.ids.length);
}
