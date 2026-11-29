// Security, for one owner on their own computer: where things stand in a sentence, the protections that apply to
// one person with their control on the same line, the agents' rules, and backups. What only matters for a team
// (sign-in for each person, a second step, who may see what) is one fold away, not a list of things that are "off".
//
// A screen in a file of its own. It takes the page's building blocks from app.ts, which shows this screen in turn;
// nothing here runs until the page has started.
import { api, attempt, fill, go, h, state, toast, ui } from "/app.js";
import { backupSection, guaranteesCard, guardrailsSection, securityOpsSection, sentSection } from "/workspace.js";

/** One protection, as the server reports it. */
interface Protection {
  id: string;
  name: string;
  state: "on" | "partly" | "off";
  words: string;
  next?: string;
}

/** What a protection is called while it is not on yet: what switching it on would do, not a claim that it is on. */
const TO_DO: Record<string, string> = { masking: "Hide personal details from AI services", changes: "Agents always ask before they change things", web: "Hold agents to websites you approve", caps: "A limit on spending", stored: "Backups", audit: "The record of who did what" };

/** Protections that only mean something once several people use Talqava. */
const FOR_A_TEAM = new Set(["people", "second-step", "sensitivity"]);
const TABS: [string, string][] = [["overview", "Your protections"], ["agents", "Rules for agents"], ["backups", "Backups"]];

/** Pauses every agent at once: the one thing needed in a hurry, so it is always in view. */
const stopAll = (where: HTMLElement) => confirm("Pause every agent now?\n\nWork in progress stops where it is and can be resumed from Tasks. Nothing is lost.") && attempt(async () => (await api("POST", "work/agents/pause", { all: true }), toast("Every agent is paused. Resume them from Tasks.")), where);

/** The page for one owner. `addPeople` is the form that turns on sign-in for several people. */
export function ownerSecurity(col: HTMLElement, addPeople: Node | null) {
  if (!TABS.some(([id]) => id === ui.securityTab)) ui.securityTab = "overview";
  const body = h("div", { class: "secbody" });
  const bar = h("div", { class: "row wrap simplechips", role: "tablist", "aria-label": "Parts of Security" });
  const show = () => {
    fill(bar, TABS.map(([id, label]) => h("button", { class: `chip ${ui.securityTab === id ? "on" : ""}`, role: "tab", "aria-selected": String(ui.securityTab === id), onclick: () => ((ui.securityTab = id), show()) }, label)));
    if (ui.securityTab === "agents") return fill(body, guardrailsSection(true), guaranteesCard());
    if (ui.securityTab === "backups") return fill(body, backupSection(true));
    protections();
  };
  const save = (patch: Record<string, unknown>, done: string) => attempt(async () => (await api("PUT", "settings", patch), (state.config = await api("GET", "state")), toast(done), show()), col);

  async function protections() {
    fill(body, h("p", { class: "note" }, "Looking at your settings…"));
    let o: { protections: Protection[] };
    try {
      o = await api("GET", "security-center");
    } catch (err) {
      return fill(body, h("div", { class: "banner error" }, (err as Error).message));
    }
    if (state.view !== "security" || ui.securityTab !== "overview") return;
    const mine = o.protections.filter((x) => !FOR_A_TEAM.has(x.id));
    const team = o.protections.filter((x) => FOR_A_TEAM.has(x.id));
    const limit = h("input", { type: "number", min: "0.5", step: "0.5", value: "5", class: "seclimit", "aria-label": "Most one task may spend, in dollars" });
    /** What puts a protection right, on the same line. */
    const control = (x: Protection): Node | null => {
      if (x.id === "changes") return h("button", { class: "small", onclick: () => save({ guardrails: { changes: "ask" } }, "From now on every change asks you first.") }, "Always ask me first");
      if (x.id === "caps") return h("span", { class: "row seclimitrow" }, h("span", { class: "note small" }, "$"), limit, h("button", { class: "small", onclick: () => (Number(limit.value) > 0 ? save({ guardrails: { maxTaskSpend: Number(limit.value) } }, `No task may spend more than $${Number(limit.value)}.`) : limit.focus()) }, "Set limit"));
      if (x.id === "stored") return h("button", { class: "small", onclick: () => ((ui.securityTab = "backups"), show()) }, "Set up backups");
      if (x.id === "masking") return h("button", { class: "small", onclick: () => save({ privacy: "mask" }, "Personal details are now hidden from AI services.") }, "Turn on");
      if (x.id === "web") return h("button", { class: "small", onclick: () => ((ui.securityTab = "agents"), show()) }, "Choose websites");
      if (x.id === "audit") return h("button", { class: "small", onclick: () => go("audit") }, "Open the Activity log");
      return null;
    };
    const row = (x: Protection, withControl: boolean) => h("div", { class: "secline" }, h("div", { class: "seclinewords" }, h("b", {}, withControl ? (TO_DO[x.id] ?? x.name) : x.name), h("span", { class: "note" }, x.words)), withControl ? control(x) : h("span", { class: "chip on" }, x.state === "on" ? "On" : "Partly"));
    const on = mine.filter((x) => x.state === "on");
    const todo = mine.filter((x) => x.state !== "on");
    const report = () =>
      attempt(async () => {
        const f = await api("GET", "security-center/report");
        const a = h("a", { href: URL.createObjectURL(new Blob([f.text], { type: "text/markdown" })), download: f.name });
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      }, col);
    fill(
      body,
      on.length ? [h("h2", { class: "simplelabel" }, "On"), h("div", { class: "simplecard" }, on.map((x) => row(x, false)))] : null,
      todo.length ? [h("h2", { class: "simplelabel needs" }, "Worth switching on"), h("div", { class: "simplecard" }, todo.map((x) => row(x, true)))] : h("p", { class: "note simplecalm" }, "Everything that applies to one owner is on."),
      h(
        "details",
        { class: "connmore secteam" },
        h("summary", {}, "If more people will use Talqava: sign-in for each person, a second step, and who may see what"),
        h("div", { class: "simplecard" }, team.map((x) => h("div", { class: "secline" }, h("div", { class: "seclinewords" }, h("b", {}, x.name), h("span", { class: "note" }, x.words))))),
        addPeople,
      ),
      h("details", { class: "connmore" }, h("summary", {}, "Alerts, reviews and what was sent out"), securityOpsSection(true), sentSection()),
      h("p", { class: "note small" }, h("button", { class: "plain link", onclick: report }, "Save a security report"), ", a list of every setting in force. It supports an audit; it is not a certificate."),
    );
  }

  fill(
    col,
    h("div", { class: "row sechead" }, h("h1", { class: "grow" }, "Security"), h("button", { class: "small secstop", onclick: () => stopAll(col) }, "Stop all agents")),
    h("div", { class: "simplecard secstatus" }, h("span", { class: "simpletick", "aria-hidden": "true" }, "✓"), h("div", {}, h("b", {}, "You are the only person using Talqava on this computer"), h("span", { class: "note" }, "That is safe as long as only you use it. Nothing leaves this computer except what your agents send to the services you connected."))),
    bar,
    body,
  );
  show();
}
