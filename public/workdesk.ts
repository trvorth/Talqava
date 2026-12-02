// Work in progress: the older control room, kept under Labs.
//
// A screen in a file of its own. It takes the page's building blocks from app.ts, which shows this screen in turn;
// nothing here runs until the page has started.
import { activeOrg, api, attempt, botStyle, fill, go, h, inboxItems, isLive, keycap, lab, loadCrew, loadOrgs, loadQuests, modelChip, mood, ownTasks, paletteHint, remember, renderTop, roleOf, standing, startTask, state, ui, updateCard } from "/app.js";
import { stepWords } from "/messages.js";
import { openTask } from "/tasks.js";
import { teamSummary } from "/task-lines.js";
import { openNeed } from "/sessions.js";
import { NAMES, ago, basename, money, plainStep, shortWhen } from "/words.js";

export function homeView() {
  ui.body.className = "body three";
  ui.crewCol = h("aside", { class: "side", "aria-label": "Agents" });
  ui.board = h("main", { class: "center" });
  ui.logCol = h("aside", { class: "logcol", "aria-label": "Completed work" });
  fill(ui.body, ui.crewCol, ui.board, ui.logCol);
  renderHome();
}

export function renderHome() {
  if (state.view !== "home" || !ui.board) return;
  renderCrewColumn();
  renderBoard();
  renderLog();
}

/** The agents the work page is about: the members of the organization that is selected, or everyone when it has none. */
function orgBots() {
  const bots = state.crew?.bots ?? [];
  const members = new Set<any>(activeOrg().members.map((m) => m.bot));
  const mine = bots.filter((b) => members.has(b.id));
  return mine.length ? mine : bots;
}

/**
 * Team › People: one sentence on where the team stands, then a card for each person, grouped by who leads whom. A
 * card names the task that person is on, what they got done this week and what they cost this month, with the one
 * button that fits: read what they finished, answer them, or give them a task.
 */
export async function peopleView() {
  ui.body.className = "body";
  ui.log = null;
  const col = h("div", { class: "col page simplepage wide" });
  fill(ui.body, h("main", { class: "center" }, col));
  const draw = () => {
    const bots = orgBots();
    const org = activeOrg();
    const week = Date.now() - 7 * 86400_000;
    const tasks: any[] = ui.tasks ?? [];
    const paused = new Set<any>((ui.pausedAgents ?? []).map((a: any) => a.bot));
    /** What a person is on now: something waiting for the owner first, then what they are working on. */
    const standOf = (bot: any) => {
      const mine = tasks.filter((t: any) => t.owner === bot.id);
      const needs = mine.find((t: any) => t.status === "review") ?? mine.find((t: any) => t.status === "waiting" || t.status === "blocked");
      const working = mine.find((t: any) => t.status === "working");
      const last = mine.filter((t: any) => t.status === "done").sort((a: any, b: any) => b.updatedAt.localeCompare(a.updatedAt))[0];
      return { needs, working, last, done: mine.filter((t: any) => t.status === "done" && Date.parse(t.updatedAt) > week).length };
    };
    const card = (bot: any) => {
      const role = roleOf(bot.id);
      const { needs, working, last, done } = standOf(bot);
      const stopped = bot.month?.state === "stopped";
      const leads = org.members.some((m: any) => m.manager === bot.id);
      const now = paused.has(bot.id)
        ? [h("b", {}, "Paused."), " Its tasks wait until you resume it."]
        : needs
          ? [h("span", { class: "simplestate wait" }, "Waiting for you"), needs.status === "review" ? ` to read “${needs.title}”` : needs.status === "blocked" ? `: stuck on “${needs.title}”` : ` to answer on “${needs.title}”`]
          : working
            ? [h("span", { class: "simplestate ok" }, "Working on"), ` ${working.title}`]
            : stopped
              ? [h("span", { class: "simplestate bad" }, "At its monthly limit."), " It starts no new work until you raise it."]
              : [h("b", {}, "Free."), last ? ` Last did “${last.title}”, ${ago(last.updatedAt)}.` : " Give it something to do."];
      const button = needs
        ? h("button", { class: "small", onclick: () => (needs.status === "waiting" && needs.quest ? openNeed({ quest: needs.quest }) : openTask(needs.id)) }, needs.status === "review" ? "Read it" : needs.status === "waiting" ? "Answer" : "Have a look")
        : h("button", { class: "small", onclick: () => go("bot", bot.id) }, "Give a task");
      const spent = bot.month?.spent ?? 0;
      return h(
        "article",
        { class: `card personcard ${needs ? "needs" : ""}` },
        h("button", { class: "plain personhead", onclick: () => go("bot", bot.id), title: "Open this agent's page: its work, what it may do and its limits" }, keycap(bot, 44, needs ? "waiting" : working ? "working" : "", bot.type), h("span", { class: "personname" }, h("b", {}, role?.title || bot.title || bot.name), h("span", { class: "persondept" }, leads ? `Leads ${departmentOf(bot.id)}` : departmentOf(bot.id)))),
        h("p", { class: "note small personnow" }, now),
        h("div", { class: "row personend" }, h("span", { class: "projfigures grow" }, `${done} done this week${spent >= 0.005 ? ` · ${money(spent)} this month` : ""}`), button),
      );
    };
    const stands = bots.map(standOf);
    const sum = teamSummary(bots.length, stands.filter((x: any) => !x.needs && x.working).length, stands.filter((x: any) => x.needs).length, stands.filter((x: any) => !x.needs && !x.working).length);
    const groups = byDepartment(bots);
    const leadOf = (name: any) => org.members.find((m: any) => m.department === name && org.members.some((x: any) => x.manager === m.bot && x.department === name))?.title;
    fill(
      col,
      h("div", { class: "row wrap simplehead" }, h("div", { class: "grow" }, h("h1", {}, "Your team"), h("p", { class: "lead" }, bots.length ? [h("b", {}, sum.lead), ` ${sum.rest}`] : "Your team is the agents who do the work, each with one job.")), h("button", { class: "primary", onclick: () => go("market") }, "Add someone")),
      bots.length
        ? groups.map(([name, members], i) => [
            groups.length > 1 ? h("h2", { class: "simplelabel persongroup" }, name, leadOf(name) ? h("span", { class: "simplecount" }, ` led by ${leadOf(name)}`) : null) : null,
            h("div", { class: "persongrid" }, members.map(card), i === groups.length - 1 ? h("button", { class: "plain personadd", onclick: () => go("market") }, h("b", {}, "Add someone"), h("span", { class: "note small" }, "Pick a job, such as a researcher or a proposal writer.")) : null),
          ])
        : h("div", { class: "card quiet firsttask" }, h("b", {}, "Nobody on your team yet."), h("p", { class: "note" }, "Say what your business does and Talqava suggests who you need, or add people one at a time."), h("div", { class: "row wrap" }, h("button", { class: "primary", onclick: () => ((ui.setup = { step: "mission" }), go("setup")) }, "Set up your team"))),
      bots.length ? h("p", { class: "note small" }, h("button", { class: "plain link", onclick: () => go("team") }, "See who reports to whom"), lab("desk") ? [" · ", h("button", { class: "plain link", onclick: () => go("home") }, "See the work in progress")] : null) : null,
    );
  };
  draw();
  const work = api("GET", "work").then((data) => ((ui.tasks = data.items), (ui.pausedAgents = data.pausedAgents ?? []))).catch(() => {});
  await Promise.all([work, loadCrew().catch(() => {}), state.orgs ? null : loadOrgs().catch(() => {})]);
  if (state.view === "people") draw();
}

/** Bots by department in the selected organization, departments in name order. */
function byDepartment(bots) {
  const groups = new Map<any, any>();
  for (const bot of bots) groups.set(departmentOf(bot.id), [...(groups.get(departmentOf(bot.id)) ?? []), bot]);
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b));
}

/** Bots by team group, groups in name order. */
export function byGroup(bots) {
  const groups = new Map<any, any>();
  for (const bot of bots) groups.set(bot.group || "Other", [...(groups.get(bot.group || "Other") ?? []), bot]);
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b));
}

function renderCrewColumn() {
  const all = state.crew?.bots ?? [];
  const bots = orgBots();
  const org = activeOrg();
  const orgs = state.orgs?.orgs ?? [];
  const orgPick = h("select", { class: "orgpick", "aria-label": "Organization", onchange: (e) => attempt(async () => (await api("PATCH", `orgs/${e.target.value}`, { active: true }), await loadOrgs(), (state.selectedBot = null), renderHome())) }, orgs.map((o) => h("option", { value: o.id, selected: o.id === org.id }, o.name)));
  const live = new Map<any, any>(state.quests.filter(isLive).map((q) => [q.bot.id, q]));
  const fromRepo = bots.some((b) => b.source === "project");
  const member = (bot) => {
    const q = live.get(bot.id);
    const status = q ? (q.status === "waiting" ? "◌ Waiting on you" : `● Working, step ${q.steps || 1}`) : bot.month?.state === "stopped" ? "■ At its monthly budget" : "Available";
    return h(
      "button",
      {
        class: `member ${bot.id === state.selectedBot ? "on" : ""}`,
        style: botStyle(bot),
        title: bot.instructions,
        onclick: () => {
          state.selectedBot = bot.id;
          state.selectedTeam = null;
          remember("talqava.bot", bot.id);
          if (ui.palette) ui.palette.placeholder = paletteHint();
          if (q) go("quest", q.id);
          else renderHome();
        },
        ondblclick: () => go("bot", bot.id),
      },
      keycap(bot, 36, mood(q), bot.type),
      h("span", { class: "who" }, h("b", {}, bot.name), ((t) => (t && t.toLowerCase() !== bot.name.toLowerCase() ? h("span", { class: "type" }, t) : null))(roleOf(bot.id)?.title ?? bot.title), h("span", { class: `status ${q?.status === "waiting" ? "wait" : ""}` }, ((n) => (n && !q ? `${status}, ${n} done this week` : status))(state.quests.filter((x) => x.bot.id === bot.id && !isLive(x) && within(x.updatedAt, WEEK)).length))),
      // The model is only worth a mention here when the bot has none it can use.
      bot.modelInfo?.kind ? null : modelChip(bot.modelInfo),
      h("span", { class: "plain edit", role: "button", onclick: (e) => (e.stopPropagation(), go("bot", bot.id)) }, "Edit"),
    );
  };
  fill(ui.crewCol, 
    orgs.length > 1 ? h("label", { class: "sidelabel" }, "Organization", orgPick) : null,
    h("div", { class: "side-head" }, h("h2", { class: "label" }, `${orgs.length > 1 ? "" : `${org.name || "Organization"}, `}${bots.length} agent${bots.length === 1 ? "" : "s"}, ${new Set<any>(bots.map((b) => departmentOf(b.id))).size} department${new Set<any>(bots.map((b) => departmentOf(b.id))).size === 1 ? "" : "s"}`), h("button", { class: "plain small", onclick: () => go("team"), title: "The org chart, departments and budgets" }, "Chart")),
    fromRepo ? h("div", { class: "note small", style: "padding: 0 8px" }, ".crew/ in this repo") : null,
    ...byDepartment(bots).flatMap(([group, members]) => [h("div", { class: "grouplabel" }, `${group} (${members.length})`), ...members.map(member)]),
    all.length > bots.length ? h("p", { class: "note small", style: "padding: 6px 8px 0" }, `${all.length - bots.length} more agent${all.length - bots.length === 1 ? " is" : "s are"} on your team but not in this organization. `, h("button", { class: "plain link", onclick: () => go("team") }, "Add them on the chart")) : null,
    state.crew?.problems?.length ? h("div", { class: "banner error small" }, state.crew.problems.map((p) => h("div", {}, p.problem))) : null,
    h("button", { class: "hatch", onclick: () => go("market") }, "+ Add someone"),
    h("button", { class: "hatch", onclick: () => go("bot", "new") }, "+ Create an agent"),
    navFooter(),
  );
}

export const cap = (text) => String(text).charAt(0).toUpperCase() + String(text).slice(1);

/** Pages are reached from the rail on the left, so the side columns carry no links of their own. */
export function navFooter(_extra0?) {
  return null;
}

// Tasks worth suggesting to each department, so the box is never a blank page.
export const TASK_IDEAS = {
  Sales: ["Research 10 prospects that fit our ideal customer, and say why each fits", "Draft a follow-up for a prospect who has gone quiet", "Prepare me for a sales call: what to ask and the likely objections"],
  Marketing: ["Write this month's customer newsletter from my notes", "Draft three social posts announcing our latest news", "Rewrite our homepage introduction so it is clearer"],
  Finance: ["Summarise income and costs from the file I share, against last month", "List overdue invoices and draft a reminder for each", "Build a 13-week cash forecast from my figures"],
  Operations: ["Write down how we do a recurring job as a step-by-step checklist", "Give me a weekly report of what is overdue and who it is waiting on", "Compare three suppliers on price, terms and delivery"],
  Research: ["Compare our top three competitors on price and features, with sources", "Find out what rules apply to our business in our area", "What do customers say they dislike about products like ours?"],
  "Customer Support": ["Draft replies to the customer questions I paste", "Group this week's complaints by cause and suggest fixes", "Write an onboarding plan for a new customer"],
  People: ["Write a job description and interview scorecard for a role", "Draft an onboarding checklist for a new hire", "Screen the applications I share against the scorecard"],
  Legal: ["Summarise this contract: who must do what, by when, and the risks", "List our contracts and when each renews", "Check this plan against our own policies"],
  Leadership: ["Turn this goal into a plan across departments, with owners and dates", "Report where each department stands against its targets", "List the decisions that are waiting on me"],
  Product: ["Write the problem, the evidence and success measure for an idea", "Turn this request into acceptance criteria", "Rank these ideas and say what each displaces"],
  Engineering: ["Fix a bug I describe and run the tests", "Add tests for a file", "Review this change against the plan"],
  Communications: ["Draft an announcement from my notes", "Edit this draft and keep my voice", "Turn these points into an email I can send"],
};
const WEEK = 7 * 24 * 3600 * 1000;
export const within = (iso, ms) => Date.now() - new Date(iso).getTime() < ms;
export const departmentOf = (botId) => roleOf(botId)?.department ?? state.crew?.bots.find((b) => b.id === botId)?.group ?? "Other";
/** How long ago something started, in a word or two. */
const elapsed = (iso) => {
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  return mins < 1 ? "just now" : mins < 60 ? `${mins} min` : mins < 1440 ? `${Math.round(mins / 60)} h` : `${Math.round(mins / 1440)} d`;
};

/**
 * The work page: assign work, see what needs the person, follow what is under
 * way down the chain of hand-offs, and read how each department is doing.
 * Ordered by what the person should do next, not by what the software has.
 */
function renderBoard() {
  const quests = state.quests ?? [];
  const bots = orgBots();
  const active = quests.filter(isLive);
  const selectedAgent = bots.find((b) => b.id === state.selectedBot) ?? bots[0];
  const { needs } = inboxItems();
  const week = quests.filter((q) => !isLive(q) && within(q.updatedAt, WEEK));
  const succeeded = week.filter((q) => q.status === "done" && !(q.check && !q.check.passed));
  const weekAll = quests.filter((q) => within(q.updatedAt, WEEK));
  const spent = weekAll.reduce((n, q) => n + (q.cost || 0), 0);
  const stat = (label, value, note, loud?) => h("div", { class: "stat" }, h("span", { class: "label" }, label), h("b", { class: loud ? "loud" : "" }, value), note ? h("span", { class: "statnote" }, note) : null);

  // ----- assign a task: to a whole team (through its manager, who splits it up) or to one agent -----
  const orgMembers = activeOrg().members.filter((m) => bots.some((b) => b.id === m.bot));
  const underOf = (id) => {
    const all = new Set<any>([id]);
    for (let grew = true; grew; ) {
      grew = false;
      for (const m of orgMembers) if (m.manager && all.has(m.manager) && !all.has(m.bot)) (all.add(m.bot), (grew = true));
    }
    return all.size - 1;
  };
  const teams = orgMembers
    .filter((m) => orgMembers.some((x) => x.manager === m.bot))
    .map((m) => ({ lead: m.bot, name: m.department && m.department !== "Leadership" ? `${m.department} team` : `Everyone under the ${bots.find((b) => b.id === m.bot)?.name}`, size: underOf(m.bot) + 1 }))
    .sort((a, b) => b.size - a.size);
  const team = teams.find((t) => t.lead === state.selectedTeam) ?? null;
  const selected = team ? bots.find((b) => b.id === team.lead) : selectedAgent;
  const who = h(
    "select",
    {
      "aria-label": "Assign to",
      onchange: (e) => {
        const value = e.target.value;
        if (value.startsWith("team:")) state.selectedTeam = value.slice(5);
        else (state.selectedTeam = null), (state.selectedBot = value), remember("talqava.bot", value);
        state.draftTask = what.value;
        renderHome();
      },
    },
    teams.length ? h("optgroup", { label: "Teams" }, teams.map((t) => h("option", { value: `team:${t.lead}`, selected: t.lead === team?.lead }, `${t.name}, ${t.size} agents`))) : null,
    byDepartment(bots).map(([group, members]) => h("optgroup", { label: `${group}, one agent` }, members.map((b) => h("option", { value: b.id, selected: !team && b.id === selected?.id }, b.name)))),
  );
  const what = h("textarea", { rows: 2, placeholder: team ? `What should the ${team.name} do? Say what a good result looks like.` : selected ? `What should the ${selected.name} do? Say what a good result looks like.` : "What needs doing?", "aria-label": "The task" }, state.draftTask ?? "");
  what.addEventListener("input", () => (state.draftTask = what.value));
  const assign = h("button", { class: "primary" }, team ? "Assign to the team" : "Assign task");
  // The repository the task is about, where any are connected. With one connected and none chosen, the task gets that one.
  const repos = state.config?.projects ?? [];
  const repoPick = repos.length
    ? h("label", { class: "repoline" }, "Repository", h("select", { "aria-label": "Repository for this task", onchange: (e) => ((state.project = e.target.value), remember("talqava.project", state.project), loadCrew().then(() => (renderTop(), renderHome()))) }, repos.length > 1 || state.project ? h("option", { value: "", selected: !state.project }, repos.length === 1 ? "None" : "None chosen") : null, repos.map((p) => h("option", { value: p, selected: p === state.project || (repos.length === 1 && !state.project) }, basename(p)))))
    : null;
  const send = () =>
    Promise.resolve(attempt(async () => {
      const text = what.value.trim();
      if (!selected || text.length < 3) return what.focus();
      assign.disabled = true;
      // A team's task goes to its manager, with the instruction to share it out and bring back one result.
      const forTeam = team ? `${text}\n\n[This task is for your whole team (the ${team.name}), not for you alone. Split it into parts and hand each part to the right member of your team with assign_task. When their reports come back, check them, put them together, and give one combined result. Do only the parts that nobody on your team can do.]` : text;
      const started = await startTask({ bot: selected.id, text: forTeam, title: team ? `${team.name}: ${text}` : undefined, project: state.project || undefined });
      if (!started) return;
      state.draftTask = "";
      await loadQuests();
      renderHome();
    }, ui.board)).finally(() => (assign.disabled = false));
  assign.addEventListener("click", send);
  what.addEventListener("keydown", (e) => (e.metaKey || e.ctrlKey) && e.key === "Enter" && send());
  const ideas = selected ? (TASK_IDEAS[departmentOf(selected.id)] ?? TASK_IDEAS[selected.group] ?? []) : [];
  const leads = selected && activeOrg().members.some((m) => m.manager === selected.id);
  const composer = h(
    "section",
    { class: "card assignbox", style: selected ? botStyle(selected) : "" },
    h("div", { class: "assignrow" }, selected ? keycap(selected, 40, "", selected.type) : null, h("div", { class: "grow" }, h("div", { class: "row" }, h("span", { class: "label", style: "margin: 0" }, "Assign a task to"), who, team ? h("span", { class: "note small" }, `A whole team: the ${selected.name} shares the work out across ${team.size - 1} agent${team.size === 2 ? "" : "s"} and brings back one result`) : selected ? h("span", { class: "note small" }, `One agent, ${departmentOf(selected.id)}${leads ? ", can hand parts to its team" : ""}`) : null), what)),
    repoPick ? h("div", { class: "assignmeta" }, repoPick, h("span", { class: "note small" }, repos.length === 1 && !state.project ? "Your connected repository is used automatically." : state.project ? "Agents that change files work in their own copy; you review before anything is kept." : "Choose one if the task is about your code.")) : null,
    h("div", { class: "assignfoot" }, h("div", { class: "ideachips" }, ideas.map((idea) => h("button", { type: "button", class: "ideachip", title: "Use this as a starting point", onclick: () => ((what.value = idea), (state.draftTask = idea), what.focus()) }, idea))), assign),
  );

  // ----- what is under way, as chains of hand-offs -----
  const childrenOf = (id) => active.filter((q) => q.parent?.id === id);
  const roots = active.filter((q) => !q.parent || !active.some((p) => p.id === q.parent.id));
  const flow = (q, depth = 0) => {
    const approval = q.approvals?.[0];
    const pct = q.budget?.steps ? Math.min(100, Math.round(((q.steps || 0) / q.budget.steps) * 100)) : null;
    const doing = approval ? `Wants to use ${NAMES[approval.name] || approval.name}` : q.checking ? "Checking the result" : q.activity ? plainStep(q.activity.name, q.activity.input) : "Thinking";
    const kindWord = q.kind === "question" ? "Question" : q.kind === "decision" ? "Decision" : /^Request: /.test(q.title) ? "Request" : null;
    return [
      h(
        "button",
        { class: `flowrow ${approval ? "wait" : ""}`, style: `${botStyle(q.bot)}; --depth: ${depth}`, onclick: () => go("quest", q.id) },
        depth ? h("span", { class: "flowelbow", "aria-hidden": "true" }) : null,
        keycap(q.bot, 30, mood(q), q.bot.type),
        h("span", { class: "flowmain" }, h("b", {}, kindWord ? h("span", { class: "chip" }, kindWord) : null, q.title.replace(/^(Question|Request|Decision needed): /, "")), h("span", { class: "flowsub" }, `${q.bot.name}, ${departmentOf(q.bot.id)}${q.parent ? `, from ${q.parent.by}` : ""}, ${doing}`), q.said ? h("span", { class: "flowsaid" }, q.said.replace(/\s+/g, " ").slice(0, 200)) : null),
        h("span", { class: "flowmeta" }, pct != null ? h("span", { class: "track", title: `Step ${q.steps || 0} of up to ${q.budget.steps}` }, h("span", { style: `width: ${pct}%; background: var(--bot)` })) : null, h("span", { title: q.chain && q.chain.tasks > 1 ? `This task alone: ${money(q.cost || 0)}. With the ${q.chain.tasks - 1} it handed on: ${money(q.chain.cost)}, of a shared budget of ${money(q.chain.budget)}.` : "" }, q.chain && q.chain.tasks > 1 ? `${elapsed(q.createdAt)}, ${money(q.chain.cost)} with ${q.chain.tasks - 1} handed on` : `${elapsed(q.createdAt)}, ${money(q.cost || 0)}`)),
      ),
      ...childrenOf(q.id).flatMap((c) => flow(c, depth + 1)),
    ];
  };

  // ----- how each department is doing this week -----
  const depts = new Map<any, any>();
  const row = (name) => depts.get(name) ?? depts.set(name, { name, agents: 0, active: 0, waiting: 0, done: 0, failed: 0, spent: 0 }).get(name);
  for (const b of bots) row(departmentOf(b.id)).agents++;
  for (const q of active) (q.approvals?.length ? row(departmentOf(q.bot.id)).waiting++ : row(departmentOf(q.bot.id)).active++);
  for (const q of week) (succeeded.includes(q) ? row(departmentOf(q.bot.id)).done++ : row(departmentOf(q.bot.id)).failed++);
  for (const q of weekAll) row(departmentOf(q.bot.id)).spent += q.cost || 0;
  const rows = [...depts.values()].sort((a, b) => b.active + b.waiting + b.done + b.failed - (a.active + a.waiting + a.done + a.failed) || a.name.localeCompare(b.name));
  const busiest = Math.max(1, ...rows.map((r) => r.active + r.waiting + r.done + r.failed));
  const idle = rows.filter((r) => r.active + r.waiting + r.done + r.failed === 0).map((r) => r.name);
  const stuck = rows.filter((r) => r.waiting > 0 && r.waiting >= r.active).map((r) => r.name);
  const insight = !weekAll.length
    ? "No work yet this week. Assign a first task above: pick an agent and use one of the suggestions."
    : [stuck.length ? `${stuck.join(", ")} ${stuck.length === 1 ? "is" : "are"} waiting on you more than working: clear the approvals to unblock ${stuck.length === 1 ? "it" : "them"}.` : "", idle.length && idle.length < rows.length ? `No work this week in ${idle.slice(0, 4).join(", ")}${idle.length > 4 ? ` and ${idle.length - 4} more` : ""}.` : "", week.length - succeeded.length ? `${week.length - succeeded.length} task${week.length - succeeded.length === 1 ? "" : "s"} did not finish cleanly: open ${week.length - succeeded.length === 1 ? "it" : "them"} under Completed work.` : ""].filter(Boolean).join(" ") || "Work is flowing: nothing is blocked on you.";

  // Before any work has been given, the page is who is on the team and the box to give them something: no rows of zeros.
  const quietBoard = !needs.length && !active.length && !weekAll.length;
  fill(ui.board, 
    h("div", { class: "board-head" }, h("div", {}, h("h1", {}, "Agents"), h("p", { class: "lead" }, "Assign work, clear what is waiting on you, and see how each department is doing."))),
    composer,
    quietBoard ? null : h(
      "section",
      { class: "stats" },
      stat("Waiting on you", String(needs.length), needs.length ? "Approvals, reviews and failures" : "Nothing blocked", needs.length > 0),
      stat("In progress", String(active.length), active.length ? `${new Set<any>(active.map((q) => q.bot.id)).size} agent${new Set<any>(active.map((q) => q.bot.id)).size === 1 ? "" : "s"} working` : "No tasks under way"),
      stat("Finished this week", String(week.length), week.length ? `${Math.round((succeeded.length / week.length) * 100)}% finished cleanly` : "None yet"),
      stat("Spent this week", money(spent), weekAll.length ? `${money(spent / weekAll.length)} a task on average` : "Estimated from list prices"),
    ),
    needs.length
      ? h("section", { class: "worksec" }, h("div", { class: "row" }, h("h2", { class: "grow" }, "Waiting on you"), h("button", { class: "plain small", onclick: () => go("inbox") }, "Open the Inbox")), h("div", { class: "cards" }, needs.filter((n) => n.kind === "approval").map((n) => questCard(n.q))), h("div", { class: "needlist" }, needs.filter((n) => n.kind !== "approval").map(needRow)))
      : null,
    quietBoard ? null : h(
      "section",
      { class: "worksec" },
      h("div", { class: "row" }, h("h2", { class: "grow" }, "Under way"), active.length ? h("span", { class: "note small" }, "Indented tasks were handed on by the one above") : null),
      active.length ? h("div", { class: "flow" }, roots.flatMap((q) => flow(q))) : h("div", { class: "card quiet" }, h("b", {}, "Nothing under way."), h("span", { class: "note" }, " Assign a task above. A lead will split it across its team, and each hand-off shows here beneath it.")),
    ),
    ((results) =>
      results.length
        ? h("section", { class: "worksec" }, h("div", { class: "row" }, h("h2", { class: "grow" }, "Latest results"), h("button", { class: "plain small", onclick: () => go("inbox") }, "All updates")), h("div", { class: "updates" }, results.map((q) => updateCard(q, { compact: true }))))
        : null)(ownTasks().filter((q) => !isLive(q)).slice(0, 3)),
    quietBoard ? null : h(
      "section",
      { class: "worksec" },
      h("div", { class: "row" }, h("h2", { class: "grow" }, `Departments this week: ${activeOrg().name || "your organization"}`), h("button", { class: "plain small", onclick: () => go("team") }, "Organization")),
      h("p", { class: "note insight" }, insight),
      h(
        "div",
        { class: "depttable", role: "table" },
        h("div", { class: "dhead", role: "row" }, ...["Department", "Agents", "Working", "Waiting on you", "Finished", "Not clean", "Spent", "Load"].map((x) => h("span", { role: "columnheader" }, x))),
        rows.map((r) =>
          h("div", { class: "drow", role: "row" }, h("b", {}, r.name), h("span", {}, String(r.agents)), h("span", {}, String(r.active)), h("span", { class: r.waiting ? "loud" : "" }, String(r.waiting)), h("span", {}, String(r.done)), h("span", { class: r.failed ? "warn" : "" }, String(r.failed)), h("span", {}, money(r.spent)), h("span", { class: "track" }, h("span", { style: `width: ${Math.round(((r.active + r.waiting + r.done + r.failed) / busiest) * 100)}%; background: var(--accent)` }))),
        ),
      ),
    ),
    coreQuests(),
  );
}

/** One thing that needs the person, other than an approval: a review, a failed check, a failure, a budget reached. */
export function needRow(n) {
  if (!n.q) {
    const words = n.kind === "auto" ? [`${n.j.name}: its last run ${n.j.last.outcome === "skipped" ? "was left out" : "did not work"}`, n.j.last.words, () => ((ui.autoTab = "runs"), go("jobs"))] : n.kind === "chat" ? [n.c.title || "A chat", "A chat is waiting for your approval", () => go("chat", n.c.id)] : n.kind === "monthly" ? [`${n.bot.title || n.bot.name}: its own monthly budget is used up`, "It starts no new work until you raise it on its page", () => go("bot", n.bot.id)] : ["All agents: the monthly budget for all agents is used up", "No agent starts new work until you raise it under Usage, Limits", () => ((ui.usagePart = "limits"), go("usage"))];
    return h("button", { class: "needrow", onclick: words[2] }, h("span", { class: "flowmain" }, h("b", {}, words[0]), h("span", { class: "flowsub" }, words[1])), h("span", { class: "pill loud" }, "Open"));
  }
  const why = { review: "Changes ready for your review", check: "Finished, but its check failed", failed: n.q.note ? `Failed: ${n.q.note}` : "Failed", budget: "Stopped at its budget: say “continue” to keep going" }[n.kind] ?? "";
  return h("button", { class: "needrow", style: botStyle(n.q.bot), onclick: () => go("quest", n.q.id) }, keycap(n.q.bot, 30, mood(n.q), n.q.bot.type), h("span", { class: "flowmain" }, h("b", {}, n.q.title), h("span", { class: "flowsub" }, `${n.q.bot.name}, ${departmentOf(n.q.bot.id)}, ${why}`)), h("span", { class: "pill loud" }, n.kind === "review" ? "Review" : "Open"));
}

/** The ready-made quests, each with the bot that goes and how its result is checked. */
function coreQuests() {
  // Ready-made tasks that work on code are offered only where code is worked on: with Git switched on, or a repository connected.
  const code = lab("git") || (state.config?.projects ?? []).length > 0;
  const templates = (state.templates ?? []).filter((t) => code || (t.repository ?? "none") === "none");
  if (!templates.length) return null;
  const bots = state.crew?.bots ?? [];
  const checkWords = (c) =>
    [c.command && "runs the tests", c.changed && c.changed !== "any" && `${c.changed} changes`, c.covers && "covers everything", c.links && `${c.links}+ sources`].filter(Boolean).join(", ");
  return h(
    "section",
    { class: "core worksec" },
    h("div", { class: "row" }, h("h2", { class: "grow" }, "Ready-made tasks"), h("span", { class: "note small" }, "Each result is checked before it counts as done")),
    h(
      "div",
      { class: "core-grid" },
      templates.map((t) => {
        const bot = bots.find((b) => b.id === t.bot);
        return h(
          "button",
          { class: `core-card ${state.coreOpen === t.id ? "on" : ""}`, onclick: () => openCoreQuest(state.coreOpen === t.id ? null : t.id) },
          h("span", { class: "row" }, bot ? keycap(bot, 28, "", bot.type) : null, h("b", {}, t.name)),
          h("span", { class: "note small" }, t.summary),
          h("span", { class: "mono small muted" }, `${bot ? bot.name : t.bot}, check: ${checkWords(t.check) || "your review"}`),
        );
      }),
    ),
    state.coreOpen ? coreForm(templates.find((t) => t.id === state.coreOpen)) : null,
  );
}

export function openCoreQuest(id) {
  state.coreOpen = id;
  renderHome();
  setTimeout(() => ui.board?.querySelector(".core-form input, .core-form button.primary")?.focus(), 0);
}

function coreForm(t) {
  if (!t) return null;
  const fields = t.inputs.map((input) => [input, h("input", { id: `core-${input.id}`, placeholder: input.placeholder || "", value: input.default || "" })]);
  const where =
    t.repository === "none"
      ? "Works without a repository."
      : state.project
        ? `On ${basename(state.project)}, in its own branch and copy.`
        : t.repository === "required"
          ? "Needs a repository: choose one in the box at the top left first."
          : "No repository chosen: give the GitHub repository below.";
  const start = h("button", { class: "primary" }, "Start");
  start.addEventListener("click", () =>
    attempt(async () => {
      start.disabled = true;
      start.textContent = "Gathering…";
      try {
        const inputs = Object.fromEntries(fields.map(([input, el]) => [input.id, el.value]));
        const quest = await api("POST", "quests", { template: t.id, inputs, project: state.project || undefined });
        state.coreOpen = null;
        await loadQuests();
        go("quest", quest.id);
      } finally {
        start.disabled = false;
        start.textContent = "Start";
      }
    }, ui.board),
  );
  return h(
    "div",
    { class: "card core-form" },
    h("b", {}, t.name),
    h("p", { class: "note" }, where),
    fields.map(([input, el]) => h("label", { class: "field", for: `core-${input.id}` }, `${input.label}${input.required ? "" : " (optional)"}`, el)),
    h("div", { class: "row" }, start, h("button", { onclick: () => openCoreQuest(null) }, "Cancel")),
  );
}

function questCard(q) {
  const decide = (approval, decision) => (e) => {
    e.stopPropagation();
    attempt(async () => {
      await api("POST", `conversations/${q.id}/approvals/${approval.id}`, { decision });
      await loadQuests();
      renderHome();
    }, ui.board);
  };
  const approval = q.approvals[0];
  const doing = q.activity ? plainStep(q.activity.name, q.activity.input) : "Thinking";
  const showOutput = q.activity && q.status === "running" && (q.activity.name === "bash" ? `$ ${q.activity.input?.command ?? ""}\n${q.activity.output}` : q.activity.output);
  return h(
    "article",
    { class: `qcard ${q.status}`, style: botStyle(q.bot), onclick: () => go("quest", q.id), tabindex: "0", onkeydown: (e) => e.key === "Enter" && go("quest", q.id) },
    q.status === "running" ? h("div", { class: "scanline", "aria-hidden": "true" }, h("span")) : null,
    h("div", { class: "head" }, h("b", {}, q.title), keycap(q.bot, 28, mood(q), q.bot.type)),
    approval
      ? h("div", { class: "now wait" }, `◌ ${q.bot.name} asks: ${stepWords(approval).ask}`)
      : h("div", { class: "now" }, `● ${q.bot.name}, step ${q.steps || 1}${q.budget?.steps ? ` of up to ${q.budget.steps}` : ""}, ${doing}`),
    approval?.detail ? h("p", { class: "askcardwhat" }, approval.detail) : null,
    approval ? h("pre", {}, approval.name === "bash" ? approval.input.command : JSON.stringify(approval.input, null, 2)) : showOutput ? h("pre", {}, showOutput.trim()) : null,
    approval?.reason || (q.readOutside && q.status === "running")
      ? h("div", { class: "caution" }, `Read outside content, so any change ${q.bot.name} wants to make now needs your approval.`)
      : null,
    approval
      ? h(
          "div",
          { class: "row" },
          h("button", { class: "primary", onclick: decide(approval, "allow") }, "Allow"),
          h("button", { onclick: decide(approval, "deny") }, "Don't allow"),
          approval.reason || approval.rememberable === false ? null : h("button", { class: "plain link small", onclick: decide(approval, "always") }, "Always, for this task"),
        )
      : null,
    h(
      "div",
      { class: "foot" },
      q.branch ? h("span", { class: "mono" }, q.branch) : null,
      h("span", {}, q.model?.kind === "anthropic" ? "Claude" : q.model?.free ? "Local model, free" : q.model?.label || ""),
      q.cost >= 0.001 || q.budget?.spend ? h("span", {}, `${money(q.cost || 0)}${q.budget?.spend ? ` of ${money(q.budget.spend)}` : ""}`) : null,
    ),
  );
}

function renderLog() {
  const done = state.quests.filter((q) => !isLive(q));
  // The column of finished work appears with the first finished task.
  ui.logCol.hidden = !done.length;
  ui.body.classList.toggle("nolog", !done.length);
  fill(ui.logCol, 
    h("h2", { class: "label" }, "Completed work"),
    done.length
      ? done.slice(0, 40).map((q) => {
          const [label, tone] = standing(q);
          const detail = q.status === "failed" && q.note ? q.note : q.resumedAt ? "picked up after a restart" : q.branch ? q.branch : "";
          return h(
            "button",
            { class: "logitem", style: botStyle(q.bot), onclick: () => go("quest", q.id) },
            h("div", { class: "head" }, h("b", {}, q.title), h("span", { class: `pill ${tone}` }, label)),
            h("div", { class: "meta" }, [q.bot.name, shortWhen(q.updatedAt), q.chain && q.chain.tasks > 1 ? `${money(q.chain.cost)} for ${q.chain.tasks} tasks` : q.cost >= 0.005 ? money(q.cost) : "", detail].filter(Boolean).join(", ")),
          );
        })
      : h("p", { class: "note" }, "Finished tasks appear here, with what became of them."),
  );
}
