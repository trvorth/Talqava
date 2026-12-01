// How Talqava Office says things: times, money and what an agent did, in plain words.
//
// Everything here takes values and gives back words. Nothing touches the page, so each function is tested on its own
// (test/ui/words.test.ts) and can be used by any screen.

/** A full date and time, for the few places that need one. */
export const when = (iso: string | null | undefined, now: Date = new Date()): string => {
  if (!iso) return "never";
  const d = new Date(iso);
  const time = d.toLocaleTimeString("en-GB", { hour: "numeric", minute: "2-digit", hour12: true }).replace(/\s/g, " ");
  const days = Math.round((new Date(d.toDateString()).getTime() - new Date(now.toDateString()).getTime()) / 86_400_000);
  if (days === 0) return `today, ${time}`;
  if (days === 1) return `tomorrow, ${time}`;
  if (days === -1) return `yesterday, ${time}`;
  return `${d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", ...(d.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) })}, ${time}`;
};

/** Two letters for a name with no picture of its own: "Gm" for Gmail, "GC" for Google Calendar. */
export const initials = (name: string): string => {
  const words = name.replace(/\(.*?\)/g, "").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "?";
  return words.length > 1 ? (words[0][0] + words[1][0]).toUpperCase() : words[0][0].toUpperCase() + (words[0][1] ?? "").toLowerCase();
};

/** When something happened, as a person would say it: "just now", "10 minutes ago", "yesterday", "on Tuesday", "12 Nov". */
export const ago = (iso: string | null | undefined, now: Date = new Date()): string => {
  if (!iso) return "";
  const then = new Date(iso);
  const mins = Math.round((now.getTime() - then.getTime()) / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} minute${mins === 1 ? "" : "s"} ago`;
  const days = Math.round((new Date(now.toDateString()).getTime() - new Date(then.toDateString()).getTime()) / 86_400_000);
  if (days === 0) return `${Math.round(mins / 60)} hour${Math.round(mins / 60) === 1 ? "" : "s"} ago`;
  if (days === 1) return "yesterday";
  if (days < 7) return `on ${then.toLocaleDateString("en-GB", { weekday: "long" })}`;
  return then.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(then.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) });
};

/** The time for something today, the day for anything older. */
export const shortWhen = (iso: string | null | undefined): string => {
  if (!iso) return "";
  const d = new Date(iso);
  const today = new Date().toDateString() === d.toDateString();
  return today ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
};

/** A day as "12 Nov". */
export const officeDay = (iso: string): string => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });

/** Money as it is said: two places; a third only below one cent, where two would read as nothing. */
export const money = (n: number): string => `$${n < 0.01 && n > 0 ? n.toFixed(3) : n.toFixed(2)}`;

/** The last part of a path: the file's own name. */
export const basename = (p: unknown): string => String(p).split(/[\\/]/).filter(Boolean).pop() || String(p);

/** Where a task stands in an agent's queue. */
export const ordinal = (n: number): string => (n === 1 ? "Next" : `${n}${n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th"} in queue`);

/** "Due 3 Mar, in 12 days", "Due today", "3 days overdue (1 Mar)", or "" with no day set. */
export function dueWords(due: string | null | undefined, now: number = Date.now()): string {
  if (!due) return "";
  const days = Math.round((Date.parse(`${due}T12:00:00`) - now) / 86400_000);
  const day = new Date(`${due}T12:00:00`).toLocaleDateString([], { day: "numeric", month: "short", year: days > 300 ? "numeric" : undefined });
  return days < 0 ? `${-days} day${days === -1 ? "" : "s"} overdue (${day})` : days === 0 ? "Due today" : `Due ${day}, in ${days} day${days === 1 ? "" : "s"}`;
}

/** What repeating work costs, worked out by the server: from its past runs, an estimate, free, or not known. */
export interface CostEstimate {
  from: "free" | "unknown" | "history" | "estimate" | string;
  perRun: number | null;
  perMonth: number;
}
export function costWords(c: CostEstimate | null | undefined, { short = false } = {}): string {
  if (!c || c.from === "free") return short ? "Free" : "Free: uses no AI model";
  if (c.perRun === null || c.from === "unknown") return short ? "Not known" : "Uses your AI model; its price is not listed, so the cost is not known";
  const month = c.perRun * c.perMonth;
  if (short) return `about ${money(month)} a month`;
  return `About ${money(c.perRun)} each time, about ${money(month)} a month ${c.from === "history" ? "(from its past runs)" : "(estimate)"}`;
}

/** What bringing in a list did, in a sentence: how many came in, and why any were left out. */
export function importWords(r: { added: number; noName?: number; already?: number; badEmail?: number }): string {
  const left = [r.noName ? `${r.noName} had no name` : "", r.already ? `${r.already} ${r.already === 1 ? "was" : "were"} already here` : ""].filter(Boolean);
  const mail = r.badEmail ? ` ${r.badEmail} email address${r.badEmail === 1 ? " did" : "es did"} not look right and ${r.badEmail === 1 ? "was" : "were"} left blank.` : "";
  return `${r.added} added${left.length ? `; left out: ${left.join(", ")}` : ""}.${mail}`;
}

/** Short names for an agent's built-in tools. */
export const NAMES: Record<string, string> = { bash: "Command", str_replace_based_edit_tool: "Files", web_search: "Web search", web_fetch: "Read page", http_request: "Web service", memory: "Memory", skill: "Skill", schedule: "Schedule", browser: "Browser", conversation_search: "Search chats", code_execution: "Calculation", assign_task: "Handed off" };

/**
 * One step of the work, said so that anyone understands it: what was done, never the command or the address in full.
 * The exact command stays one click away, inside the step, for whoever wants it.
 */
export function plainStep(name: string, input: Record<string, any> = {}): string {
  const file = (path: unknown) => String(path ?? "").split("/").filter(Boolean).pop() || "a file";
  const site = (url: unknown) => {
    try {
      return new URL(String(url)).hostname.replace(/^www\./, "");
    } catch {
      return "";
    }
  };
  const quote = (text: unknown, n = 70) => ((t) => (t ? `“${t.length > n ? `${t.slice(0, n)}…` : t}”` : ""))(String(text ?? "").replace(/\s+/g, " ").trim());
  if (name === "bash") return input.command ? "Ran a command on this computer" : "Restarted its command line";
  if (name === "str_replace_based_edit_tool") return input.command === "view" ? `Read ${file(input.path)}` : input.command === "create" ? `Wrote ${file(input.path)}` : `Changed ${file(input.path)}`;
  if (name === "web_search") return `Searched the web for ${quote(input.query) || "something"}`;
  if (name === "web_fetch") return `Read a page on ${site(input.url) || "the web"}`;
  if (name === "http_request") return /^(GET|HEAD)$/i.test(String(input.method ?? "GET")) ? `Read from ${site(input.url) || "a web service"}` : `Sent data to ${site(input.url) || "a web service"}`;
  if (name === "browser") return site(input.url) ? `Opened ${site(input.url)} in the browser` : "Used the browser";
  if (name === "conversation_search") return `Looked through past chats for ${quote(input.query) || "something"}`;
  if (name === "assign_task") return `Gave a task to ${input.to || "someone on the team"}`;
  if (name === "contacts") return input.action === "add" ? `Added ${input.name || "someone"} to Contacts` : input.action === "update" ? "Changed someone in Contacts" : input.action === "note" ? "Wrote a note about someone in Contacts" : input.action === "quiet" ? "Looked for people not contacted lately" : "Looked in Contacts";
  if (name === "deals") return input.action === "add" ? `Added the deal ${quote(input.title, 60) || "to Sales"}`.trim() : input.action === "update" ? "Changed a deal in Sales" : "Looked at the sales pipeline";
  if (name === "memory") return "Looked at what it remembers";
  if (name === "skill") return input.action === "save" || input.action === "create" ? `Saved a skill ${quote(input.name, 40)}`.trim() : `Read a skill ${quote(input.name, 40)}`.trim();
  if (name === "schedule") return "Looked at or changed a repeating job";
  if (name === "code_execution") return "Worked something out";
  if (name === "find_tools") return "Looked for the right tool";
  // A connected service's step is named "<service>__<what it does>".
  const [service, action] = String(name).split("__");
  if (action) return `${service.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase())}: ${action.replace(/_/g, " ")}`;
  return `Used ${NAMES[name] || String(name).replace(/_/g, " ")}`;
}
