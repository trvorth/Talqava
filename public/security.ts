// Security, for one owner on their own computer: where things stand in a sentence, the protections that apply to
// one person with their control on the same line, the agents' rules, and backups. What only matters for a team
// (sign-in for each person, a second step, who may see what) is one fold away, not a list of things that are "off".
//
// A screen in a file of its own. It takes the page's building blocks from app.ts, which shows this screen in turn;
// nothing here runs until the page has started.
import { api, attempt, fill, go, h, state, toast, ui } from "/app.js";
import { ago } from "/words.js";
import { backupSection, guaranteesCard, guardrailsSection, securityOpsSection, sentSection } from "/workspace.js";
import { offsiteSection } from "/account.js";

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
const TABS: [string, string][] = [["overview", "Your protections"], ["agents", "What agents may do"], ["backups", "Backups"], ["people", "People"]];

/** Pauses every agent at once: the one thing needed in a hurry, so it is always in view. */
const stopAll = (where: HTMLElement) => confirm("Pause every agent now?\n\nWork in progress stops where it is and can be resumed from Tasks. Nothing is lost.") && attempt(async () => (await api("POST", "work/agents/pause", { all: true }), toast("Every agent is paused. Resume them from Tasks.")), where);

/** The page for one owner. `addPeople` is the form that turns on sign-in for several people. */
export function ownerSecurity(col: HTMLElement, addPeople: Node | null) {
  if (!TABS.some(([id]) => id === ui.securityTab)) ui.securityTab = "overview";
  const body = h("div", { class: "secbody" });
  const lead = h("p", { class: "lead" }, "You are the only person using Talqava on this computer.");
  const meter = h("div", { class: "secmeter", role: "img" });
  const bar = h("div", { class: "row wrap simplechips", role: "tablist", "aria-label": "Parts of Security" });
  const show = () => {
    fill(bar, TABS.map(([id, label]) => h("button", { class: `chip ${ui.securityTab === id ? "on" : ""}`, role: "tab", "aria-selected": String(ui.securityTab === id), onclick: () => ((ui.securityTab = id), show()) }, label)));
    if (ui.securityTab === "agents") return rules();
    if (ui.securityTab === "backups") return backups();
    if (ui.securityTab === "people") return people();
    protections();
  };
  const save = (patch: Record<string, unknown>, done: string) => attempt(async () => (await api("PUT", "settings", patch), (state.config = await api("GET", "state")), toast(done), show()), col);

  /**
   * Spending, asking and privacy: the one place for each. They used to be on Settings as well, so two settings
   * could disagree; Settings now links here.
   */
  function moneyAndAsking() {
    const c = state.config;
    const dollars = (value: number | undefined, label: string, key: "monthly" | "task") => {
      const box = h("input", { type: "number", min: "0", step: key === "task" ? "0.5" : "1", value: value ?? "", placeholder: "No limit", class: "seclimit", "aria-label": label });
      box.addEventListener("change", () => {
        const n = box.value === "" ? null : Number(box.value);
        if (n !== null && !(n >= 0)) return;
        save(key === "monthly" ? { monthlyBudget: n } : { budget: { ...c.budget, spend: n } }, n === null ? "No limit now." : key === "monthly" ? `Your team stops at $${n} a month.` : `One task may spend up to $${n}.`);
      });
      return h("span", { class: "row seclimitrow" }, h("span", { class: "note small" }, "$"), box);
    };
    const asks = c.approvalMode !== "auto";
    const hides = c.privacy === "mask";
    const flip = (on: boolean, label: string, run: (next: boolean) => void) => h("button", { class: `autotoggle ${on ? "on" : ""}`, role: "switch", "aria-checked": String(on), "aria-label": label, onclick: () => run(!on) });
    return h(
      "section",
      { class: "isec" },
      h("h2", { class: "simplelabel" }, "Spending, asking and privacy"),
      h(
        "div",
        { class: "simplecard" },
        h("div", { class: "secline" }, h("div", { class: "seclinewords" }, h("b", {}, "All agents together, in a month"), h("span", { class: "note" }, "At the limit, nothing new starts until you raise it or the month turns. Usage shows how you stand.")), dollars(c.monthlyBudget, "Monthly limit for all agents, in dollars", "monthly")),
        h("div", { class: "secline" }, h("div", { class: "seclinewords" }, h("b", {}, "One task, with everything handed on from it"), h("span", { class: "note" }, "The task stops before going over, and you can tell it to continue.")), dollars(c.budget?.spend, "Most one task may spend, in dollars", "task")),
        h("div", { class: "secline" }, h("div", { class: "seclinewords" }, h("b", {}, "Agents ask before they run a command, change a file or send anything"), h("span", { class: "note" }, asks ? "On. Each such step waits for your yes." : "Off: everything runs without asking. Only sensible on a machine with nothing you would mind losing.")), flip(asks, "Agents ask first", (next) => (next || confirm("Let agents run everything without asking?\n\nCommands, file changes and sending all happen straight away.")) && save({ approvalMode: next ? "ask" : "auto" }, next ? "Agents ask first." : "Agents no longer ask."))),
        h("div", { class: "secline" }, h("div", { class: "seclinewords" }, h("b", {}, "Hide personal details from AI services"), h("span", { class: "note" }, "Email addresses, phone numbers and card numbers are swapped for stand-ins before your text is sent, and put back in the answer.")), flip(hides, "Hide personal details", (next) => save({ privacy: next ? "mask" : "off" }, next ? "Personal details are hidden from AI services." : "Personal details are sent as they are."))),
      ),
    );
  }

  /** A question answered by picking one sentence. */
  const question = (title: string, options: [string, string, string][], current: string, pick: (value: string) => void) =>
    h("div", { class: "card pickcard" }, h("b", {}, title), options.map(([value, label, about]) => h("label", { class: `pickone ${value === current ? "on" : ""}` }, h("input", { type: "radio", name: `rule-${title}`, checked: value === current, onchange: () => pick(value) }), h("span", {}, h("b", {}, label), h("span", { class: "note small" }, about)))));

  /**
   * What agents may do: the rules above every agent, asked as questions. An agent's own settings can be stricter than
   * these, never looser. The rules that are rarely touched are one fold away, in the form they always had.
   */
  async function rules() {
    fill(body, h("p", { class: "note" }, "Looking at your rules…"));
    let data: { rules: Record<string, any>; connected: { id: string; name: string }[] };
    try {
      data = await api("GET", "guardrails");
    } catch (err) {
      return fill(body, h("div", { class: "banner error" }, (err as Error).message));
    }
    if (state.view !== "security" || ui.securityTab !== "agents") return;
    const g = data.rules;
    const set = (patch: Record<string, unknown>, said: string) => attempt(async () => (await api("PUT", "settings", { guardrails: patch }), toast(`${said} It applies to every task that starts from now on.`), rules()), col);
    const more = h("details", { class: "connmore", open: Boolean(ui.securityMore) }, h("summary", {}, "Less common rules: approved websites and services, who approves each kind of step, the longest a task may run, a daily limit"));
    more.addEventListener("toggle", () => ((ui.securityMore = more.open), more.open && !more.querySelector(".isec") && more.append(guardrailsSection(true))));
    if (ui.securityMore) more.append(guardrailsSection(true));
    const openMore = () => ((more.open = true), more.scrollIntoView({ block: "start", behavior: "smooth" }));
    fill(
      body,
      h("p", { class: "note secabove" }, "These rules sit above every agent. An agent's own settings can be stricter, never looser."),
      h(
        "div",
        { class: "pickgrid" },
        question("When an agent wants to change something", [["ask", "Always ask me first", "A file, a page or another system: each change waits for your yes."], ["agent", "Follow each agent's own setting", "Agents you trusted to act alone do so."]], g.changes, (v) => set({ changes: v }, v === "ask" ? "Every change asks you first." : "Each agent's own setting decides.")),
        question("The web", [["any", "Any website", "Agents with the web ability may read any page."], ["approved", "Only websites I approve", g.web === "approved" ? `${g.sites.length} approved. The list is under the less common rules.` : "You keep a short list."], ["never", "No web at all", "Nothing is looked up online."]], g.web, (v) => (set({ web: v }, v === "any" ? "Any website may be read." : v === "approved" ? "Only approved websites may be read." : "The web is off for every agent."), v === "approved" && ((ui.securityMore = true), openMore()))),
        question("Running commands on this computer", [["allowed", "Agents I gave that ability may", "Each agent's own setting decides whether it asks first. Some commands are never run."], ["ask", "Always ask me first", "Every command waits for your yes."], ["never", "No agent may run commands", "Safest, if your team only reads and writes."]], g.commands, (v) => set({ commands: v }, v === "never" ? "No agent may run commands." : v === "ask" ? "Every command asks you first." : "Agents with the ability may run commands.")),
        question("The services you connected", [["allowed", "Agents may use all of them", "Their tools still ask before changing anything, as each connection says."], ["approved", "Only the ones I approve", g.connectors === "approved" ? `${g.services.length} of ${data.connected.length} approved. The list is under the less common rules.` : "You tick which ones."], ["never", "None", "No agent uses a connected service."]], g.connectors, (v) => (set({ connectors: v }, v === "allowed" ? "Agents may use every connected service." : v === "approved" ? "Only approved services may be used." : "No agent may use a connected service."), v === "approved" && ((ui.securityMore = true), openMore()))),
      ),
      moneyAndAsking(),
      more,
    );
  }

  /** Backups: when the last one was, with the one button that makes another; then where they go and getting work back. */
  async function backups() {
    const top = h("div", { class: "secbackuptop" });
    fill(body, top, backupSection(true), offsiteSection());
    // A backup brought back from off-site joins the list above.
    document.addEventListener("talqava:backups", () => state.view === "security" && ui.securityTab === "backups" && backups(), { once: true });
    let b: any;
    try {
      b = await api("GET", "security-ops/backup");
    } catch {
      return;
    }
    if (state.view !== "security" || ui.securityTab !== "backups") return;
    const now = () => attempt(async () => ((r) => (toast(`Backup made: ${r.files} files.`), backups()))(await api("POST", "security-ops/backup/now")), col);
    fill(
      top,
      b.ready
        ? h("div", { class: `secline secbackup ${b.lastAt ? "ok" : ""}` }, h("span", { class: "simpletick", "aria-hidden": "true" }, b.lastAt ? "✓" : "!"), h("div", { class: "seclinewords" }, h("b", {}, b.lastAt ? `Backed up ${ago(b.lastAt)}` : "Set up, and no backup made yet"), h("span", { class: "note" }, `Everything in Talqava, locked with your passphrase, in ${b.folder}. ${b.nightly ? "Another is made every night while Talqava is open." : "Backups are made when you press the button."} The newest ${b.keep} are kept.`)), h("button", { class: "small primary", onclick: now }, "Back up now"))
        : h("div", { class: "secline secbackup" }, h("span", { class: "simpletick", "aria-hidden": "true" }, "!"), h("div", { class: "seclinewords" }, h("b", {}, "Nothing is backed up yet"), h("span", { class: "note" }, "If this computer is lost, so is everything in Talqava. Choose a passphrase below, at least 12 characters, and press the button under it. Write the passphrase down: without it a backup cannot be opened, by anyone."))),
    );
  }

  /** People: for when someone else will use Talqava. What each role may do, and the form that turns sign-in on. */
  function people() {
    const ROLES: [string, string][] = [["Member", "Gives tasks, approves steps and edits files. Cannot change settings, connections or the team."], ["Manager", "Everything a member can, plus the team, budgets and repeating jobs."], ["Administrator", "Everything except changing or removing you, the owner."], ["Auditor", "Reads everything, including the Activity log. Changes nothing."]];
    fill(
      body,
      h("p", { class: "note secabove" }, h("b", {}, "Only you use Talqava on this computer. "), "Adding someone means everyone signs in, you included. You make your own account first and become the Owner; then you add the others and choose a role for each."),
      h("h2", { class: "simplelabel" }, "What each role may do"),
      h("div", { class: "simplecard" }, ROLES.map(([name, about]) => h("div", { class: "secline" }, h("div", { class: "seclinewords" }, h("b", {}, name), h("span", { class: "note" }, about))))),
      addPeople,
      h("p", { class: "note small" }, "For a company there is also a second step when signing in, your company's own sign-in, and reviews of who has access. They appear here once people are added."),
    );
  }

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
    /** What puts a protection right, on the same line. */
    const control = (x: Protection): Node | null => {
      if (x.id === "changes") return h("button", { class: "small", onclick: () => save({ guardrails: { changes: "ask" } }, "From now on every change asks you first.") }, "Always ask me first");
      if (x.id === "caps") return h("button", { class: "small", onclick: () => ((ui.securityTab = "agents"), show()) }, "Set a limit");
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
    fill(lead, h("b", {}, `${on.length} of ${mine.length} protections are on.`), todo.length ? ` ${todo.length} ${todo.length === 1 ? "is" : "are"} worth switching on.` : " Everything that applies to one owner is on.", " Nothing leaves this computer except what your agents send to the services you connected.");
    fill(meter, h("i", { style: `width:${mine.length ? Math.round((on.length / mine.length) * 100) : 0}%` }));
    meter.setAttribute("aria-label", `${on.length} of ${mine.length} protections are on`);
    fill(
      body,
      todo.length ? [h("h2", { class: "simplelabel needs" }, "Worth switching on ", h("span", { class: "simplecount" }, String(todo.length))), h("div", { class: "simplecard" }, todo.map((x) => row(x, true)))] : null,
      on.length ? [h("h2", { class: "simplelabel" }, "On ", h("span", { class: "simplecount" }, String(on.length))), h("div", { class: "simplecard" }, on.map((x) => row(x, false)))] : null,
      guaranteesCard(),
      h("details", { class: "connmore" }, h("summary", {}, "Alerts, reviews and what was sent out"), securityOpsSection(true), sentSection()),
      h("p", { class: "note small" }, h("button", { class: "plain link", onclick: report }, "Save a security report"), ", a list of every setting in force. It supports an audit; it is not a certificate."),
    );
  }

  fill(
    col,
    h("div", { class: "row sechead" }, h("h1", { class: "grow" }, "Security"), h("button", { class: "small secstop", onclick: () => stopAll(col) }, "Stop all agents")),
    lead,
    meter,
    bar,
    body,
  );
  show();
}
