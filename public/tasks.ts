// Tasks: the list, the board, and one task's panel.
//
// A screen in a file of its own. It takes the page's building blocks from app.ts, which shows this screen in turn;
// nothing here runs until the page has started.
import { activeOrg, api, attempt, botStyle, fill, go, h, icon, keycap, lab, libDialog, needsDialog, renderAreaTabs, state, toast, ui } from "/app.js";
import { dueWords, pickWho, progress, tasksSummary, track, usualCost, usualSteps } from "/task-lines.js";
import type { Person } from "/task-lines.js";

import { openNeed } from "/sessions.js";
import { settingsView } from "/settings.js";
import { drawGoals, goalDialog } from "/goals.js";
import { renderMarkdown } from "/markdown.js";
import { ago, money, ordinal, shortWhen } from "/words.js";

// Every task of the organization, as lasting work: To do (waiting its turn in its agent's queue), Working, Needs you,
// To review and Done. Each agent works its queue one task at a time, most important first. A task opens in a panel
// with what was asked, the latest report, sub-tasks and comments; the owner accepts work or sends it back.
const TASK_COLUMNS = [
  ["todo", "To do", "Waiting their turn, or paused"],
  ["working", "Working", "Being done now"],
  ["needs", "Needs you", "Waiting for your answer, or stuck"],
  ["review", "To review", "Finished: accept it, or send it back"],
  ["done", "Done", "The last two weeks, unless you show older work"],
];
const PRIORITY_WORDS = { urgent: "Urgent", high: "High", normal: "Normal", low: "Low" };
export const TASK_STATUS_WORDS = { todo: "To do", working: "Working", waiting: "Needs you", blocked: "Stuck", review: "To review", done: "Done", cancelled: "Cancelled", paused: "Paused" };
const columnOf = (t) => (t.status === "waiting" || t.status === "blocked" ? "needs" : t.status === "paused" ? "todo" : t.status);

/** The Tasks page's heading, with the Board / Goals switch. */
/** Settings › What you use: how often each page was opened on this computer. Counted here, sent nowhere. */
export function usesCard() {
  let uses: any = {};
  try {
    uses = JSON.parse(localStorage.getItem("talqava.uses") ?? "{}");
  } catch {}
  const NAMES_OF = { sessions: "Home", chat: "A session", tasks: "Tasks", jobs: "Repeating work", projects: "Projects", project: "A project", people: "Team", home: "Work in progress", team: "Who reports to whom", memory: "Memory", skills: "Skills", market: "Add someone", apps: "Apps", contacts: "Contacts", office: "Files", docs: "Documents", notes: "Notes", workspace: "Workspace pages", library: "Library", sheets: "Sheets", slides: "Slides", inbox: "Inbox", integrations: "Connections", security: "Security", audit: "Activity log", usage: "Usage", settings: "Settings", quest: "A task's page", bot: "An agent's page", setup: "Team set-up" };
  const rows = Object.entries(uses.pages ?? {}).filter(([v]) => NAMES_OF[v]).sort((a: any, b: any) => b[1] - a[1]);
  const most = Math.max(1, ...rows.map(([, n]: any) => n));
  const never = Object.keys(NAMES_OF).filter((v) => !(uses.pages ?? {})[v] && !["chat", "quest", "bot", "project", "setup"].includes(v)).map((v) => NAMES_OF[v]);
  return h(
    "div",
    { class: "card usescard" },
    h("p", { class: "note small" }, `How often each page has been opened on this computer${uses.since ? ` since ${new Date(uses.since).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}` : ""}. It is counted here and sent nowhere; it is for deciding what can be put away.`),
    rows.length ? h("div", { class: "useslist" }, rows.map(([v, n]: any) => h("div", { class: "usesrow" }, h("span", { class: "usesname" }, NAMES_OF[v]), h("span", { class: "usesbar", "aria-hidden": "true" }, h("i", { style: `width:${(n / most) * 100}%` })), h("span", { class: "usescount" }, String(n))))) : h("p", { class: "note small" }, "Nothing counted yet."),
    never.length ? h("p", { class: "note small" }, `Not opened yet: ${never.join(", ")}.`) : null,
    h("div", {}, h("button", { class: "plain link small", onclick: () => (localStorage.removeItem("talqava.uses"), settingsView()) }, "Start counting again")),
  );
}

/** Draws the Tasks page the way it is being looked at: the list (to begin with), the board, or the goals. */
function drawTasks() {
  const mode = ui.tasksMode ?? "list";
  // The list is a reading column, the same width as the Team page; the board and the goals use the whole window.
  ui.tasksCol?.classList.toggle("narrow", mode === "list");
  return mode === "goals" ? drawGoals() : mode === "board" ? drawBoard() : drawTaskList();
}

/** Today as a local day, "2026-11-29". */
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);

export function tasksHead() {
  const mode = ui.tasksMode ?? "list";
  const tab = (id: any, label: any) => h("button", { class: mode === id ? "on" : "", role: "tab", "aria-selected": String(mode === id), onclick: () => ((ui.tasksMode = id), drawTasks()) }, label);
  const tasks = ui.tasks ?? [];
  const week = Date.now() - 7 * 86400_000;
  const stand = tasksSummary(tasks.filter((t: any) => ["review", "waiting", "blocked"].includes(t.status)).length, tasks.filter((t: any) => ["working", "todo", "paused"].includes(t.status)).length, tasks.filter((t: any) => t.status === "done" && Date.parse(t.updatedAt) > week).length);
  return h(
    "div",
    { class: "tasks-head" },
    h(
      "div",
      { class: "grow" },
      h("h1", {}, "Tasks"),
      mode === "list"
        ? h("p", { class: "lead" }, tasks.length ? [h("b", {}, stand.lead), ` ${stand.rest}`] : "Work you hand to your team. They do it in the background and bring it back for you to accept.")
        : h("p", { class: "lead" }, mode === "goals" ? "What the work is for: measurable goals for your organization and each group, and the projects that move them forward. Agents are told the goal their task serves." : "Every task in your organization. Each agent works through its own queue, one task at a time, most important first. Finished work comes back to you to accept or send back."),
    ),
    h("div", { class: "segmented tasks-mode", role: "tablist", "aria-label": "View" }, tab("list", "List"), tab("board", "Board"), lab("goals") || (ui.goals ?? []).length ? tab("goals", "Goals") : null),
    // On the list, the box below is where work is given; the board and the goals keep a button.
    mode === "goals" ? h("button", { class: "primary", onclick: () => goalDialog() }, "+ Goal") : mode === "board" ? h("button", { class: "primary", onclick: () => newTaskDialog() }, "Give a task") : null,
  );
}

/**
 * The box where work is asked for: say what is needed, and Talqava suggests who should do it and says why. Before the
 * task is given, the owner sees who will do it, whether it asks before it acts, and what such work usually costs.
 * With `owner`, the task is for that person and nobody is suggested. Priority, project and the rest are under
 * "More choices", which opens the full form with what was typed.
 */
export function askBox({ owner = "", placeholder = "Give your team something to do", onCreated = null, brief = null }: { owner?: string; placeholder?: string; onCreated?: ((item: any) => void) | null; brief?: ((said: string) => { title: string; description: string }) | null } = {}) {
  const org = activeOrg();
  const crew = new Map<any, any>((state.crew?.bots ?? []).map((b: any) => [b.id, b]));
  const tasks = ui.tasks ?? [];
  const leads = new Set<any>(org.members.map((m: any) => m.manager).filter(Boolean));
  const people: Person[] = org.members.map((m: any) => ({ id: m.bot, title: m.title, department: m.department ?? "", about: `${m.duties ?? ""} ${crew.get(m.bot)?.instructions ?? ""}`, busy: tasks.filter((t: any) => t.owner === m.bot && (t.status === "working" || t.status === "todo")).length, lead: leads.has(m.bot) }));
  const nameOf = (id: string) => org.members.find((m: any) => m.bot === id)?.title ?? crew.get(id)?.name ?? "";
  const text = h("textarea", { class: "asktext", rows: 2, placeholder, "aria-label": placeholder });
  const who = h("select", { class: "askwho", "aria-label": "Who does it" }, h("option", { value: "" }, "Talqava picks who"), org.members.map((m: any) => h("option", { value: m.bot }, m.title)));
  const due = h("input", { type: "date", class: "askdue", min: today(), "aria-label": "Wanted by (optional)", title: "Wanted by (optional)" });
  const facts = h("div", { class: "simplecard askfacts", hidden: true });
  /** The model the agent would use if none is chosen for this task: its own, else the team's. */
  const usualOf = () => {
    const id = owner || who.value;
    const own = id ? crew.get(id)?.model : "";
    return own ? (own.includes("/") ? own : `anthropic/${own}`) : state.config?.model ?? "";
  };
  const model = modelPicker(usualOf);
  const giving = h("button", { class: "primary" }, "Give the task");
  const box = h("div", { class: "askwrap" });
  /** Who the task goes to: the person chosen, or the one whose job suits what was typed. */
  const pick = () => {
    const id = owner || who.value;
    if (id) return { id, why: ((n: any) => (n ? `It has ${n} task${n === 1 ? "" : "s"} ahead of this one.` : "It is free now."))(people.find((x: any) => x.id === id)?.busy ?? 0), chosen: true };
    const best = pickWho(text.value, people);
    return best ? { ...best, chosen: false } : null;
  };
  const draw = () => {
    text.style.height = "auto";
    text.style.height = `${Math.min(220, Math.max(48, text.scrollHeight))}px`;
    const to = text.value.trim().length >= 12 ? pick() : null;
    if (!to) return (facts.hidden = true);
    const bot = crew.get(to.id);
    const asks = (bot?.approvals ?? "ask") !== "auto";
    const cost = usualCost(tasks.filter((t: any) => t.owner === to.id && t.status === "done").map((t: any) => t.cost), money);
    fill(
      facts,
      h("div", { class: "secline" }, bot ? keycap(bot, 36, "", bot.type) : null, h("div", { class: "seclinewords" }, h("b", {}, to.chosen ? `${nameOf(to.id)} will do it` : `${nameOf(to.id)} is the best fit`), h("span", { class: "note" }, to.why)), owner ? null : h("button", { class: "small", onclick: () => (who.focus(), (who as any).showPicker?.()) }, "Someone else")),
      h("div", { class: "secline" }, h("div", { class: "seclinewords" }, h("b", {}, asks ? "It asks before it sends or changes anything" : "It does not ask before it acts"), h("span", { class: "note" }, [asks ? "Each such step waits for your yes." : "You let this agent run without asking, on its own page.", cost ?? "Too few finished tasks yet to say what this usually costs."].join(" ")))),
    );
    facts.hidden = false;
  };
  const give = () => {
    const said = text.value.trim();
    if (!said) return text.focus();
    const to = pick();
    if (!to) return go("people");
    attempt(async () => {
      giving.disabled = true;
      try {
        const reply = await createTask({ ...(brief ? brief(said) : { description: said }), owner: to.id, due: due.value || undefined, model: model.select.value || undefined, project: state.project || undefined });
        if (!reply?.item) return;
        const on = model.select.value;
        text.value = "";
        due.value = "";
        model.select.value = "";
        toast(`Given to the ${nameOf(to.id)}${on ? `, on ${modelLabel(on)}` : ""}.`);
        onCreated ? onCreated(reply.item) : openTask(reply.item.id);
      } finally {
        giving.disabled = false;
      }
    }, box);
  };
  text.addEventListener("input", draw);
  text.addEventListener("keydown", (e: any) => (e.metaKey || e.ctrlKey) && e.key === "Enter" && give());
  who.addEventListener("change", () => (draw(), model.redraw()));
  giving.addEventListener("click", give);
  fill(
    box,
    h("div", { class: "askbox" }, text, h("div", { class: "row wrap askfoot" }, owner ? null : who, h("label", { class: "askduelabel" }, "Wanted by", due), h("label", { class: "askduelabel" }, "AI model", model.select), h("span", { class: "grow" }), h("button", { class: "plain small", onclick: () => newTaskDialog({ owner: owner || who.value, text: text.value.trim(), model: model.select.value, onCreated }) }, "More choices"), giving)),
    facts,
  );
  return box;
}

/** A model's name as the owner knows it: "Claude Sonnet 5.5" or "OpenAI, gpt-5". */
export function modelLabel(ref: string) {
  const c = state.config;
  const slash = ref.indexOf("/");
  const provider = c?.providers?.find((p: any) => p.id === ref.slice(0, slash));
  const name = ref.slice(slash + 1);
  return provider?.kind === "anthropic" ? (c.models ?? []).find((m: any) => m.id === name)?.label?.replace(/ \(.*\)$/, "") || `Claude, ${name}` : `${provider?.name || ref.slice(0, slash)}, ${name}`;
}

/**
 * A choice of AI model for one task: the agent's usual model first, then every model of every AI service connected
 * under Connections › AI models (the owner's own keys). The list fills in as each service answers.
 */
export function modelPicker(usual: () => string) {
  const c = state.config;
  const select = h("select", { class: "askmodel", "aria-label": "AI model", title: "Which AI model does this task" });
  let refs: string[] = [];
  const draw = () => {
    const had = select.value;
    const mine = usual();
    fill(select, h("option", { value: "" }, `Usual model${mine ? ` (${modelLabel(mine)})` : ""}`), [...new Set<string>([c.model, ...refs])].filter((r) => r && r !== mine).map((ref) => h("option", { value: ref }, modelLabel(ref))));
    select.value = [...select.options].some((o: any) => o.value === had) ? had : "";
  };
  draw();
  Promise.all(
    (c.providers ?? []).map(async (p: any) => {
      if (p.kind === "anthropic") return c.hasApiKey ? (c.models ?? []).map((m: any) => `${p.id}/${m.id}`) : [];
      if (!p.hasKey && !p.baseUrl) return [];
      const listed = await api("GET", `providers/${encodeURIComponent(p.id)}/models`).catch(() => ({ models: [] }));
      return (listed.models ?? []).map((m: string) => `${p.id}/${m}`);
    }),
  ).then((lists) => {
    refs = lists.flat();
    draw();
  });
  return { select, redraw: draw };
}

/** Opens the board at one task. */
export function openTask(id) {
  ui.taskOpen = id;
  if (state.view !== "tasks") go("tasks");
  else tasksView();
}

export async function tasksView() {
  ui.body.className = "body";
  ui.log = null;
  ui.tasksCol ??= null;
  const col = h("div", { class: "tasks" });
  ui.tasksCol = col;
  const panel = h("aside", { class: "taskpanel", hidden: true, "aria-label": "Task" });
  ui.taskPanel = panel;
  fill(ui.body, h("main", { class: "center wide" }, col), panel);
  await refreshTasks(true);
}

/** Loads the tasks and draws the board; `full` also redraws an open task's panel. */
export async function refreshTasks(full = false) {
  let data;
  let planned;
  try {
    [data, planned] = await Promise.all([api("GET", "work"), api("GET", "goals")]);
  } catch (err) {
    return ui.tasksCol && fill(ui.tasksCol, h("div", { class: "banner error" }, (err as Error).message));
  }
  if (state.view !== "tasks" || !ui.tasksCol) return;
  const signature = JSON.stringify([data.items.map((t: any) => [t.id, t.status, t.detail, t.queue, t.priority, t.title, t.comments, t.owner, t.subtasks.open, t.goal, t.projectId, t.pausedAt, t.attention?.words]), planned, data.pausedAgents]);
  if (!full && signature === ui.tasksSignature) return;
  ui.tasksSignature = signature;
  ui.tasks = data.items;
  ui.pausedAgents = data.pausedAgents ?? [];
  ui.goals = planned.goals;
  ui.projects = planned.projects;
  // A project with tasks in it is in use, so its tab stays even while Projects is set aside.
  const used = (planned.projects ?? []).some((x: any) => x.tasks?.total > 0);
  if (used !== Boolean(state.projectsInUse)) (state.projectsInUse = used), renderAreaTabs();
  if (ui.tasksMode === "goals") return drawGoals();
  drawTasks();
  // The open task's panel follows along, unless the owner is typing in it.
  if (ui.taskOpen && (full || !ui.taskPanel.contains(document.activeElement))) drawTaskPanel(ui.taskOpen);
  else if (!ui.taskOpen) ui.taskPanel.hidden = true;
}

/**
 * Tasks as one list: the box where work is given, then what needs the owner (with the button that deals with it),
 * what is being worked on (with how far each has got), and what was done this week. The board shows the same tasks
 * in columns.
 */
function drawTaskList() {
  const col = ui.tasksCol;
  const tasks = ui.tasks ?? [];
  const org = activeOrg();
  if (!org.members.length) return fill(col, tasksHead(), h("div", { class: "card quiet firsttask" }, h("b", {}, "Nobody on your team yet."), h("p", { class: "note" }, "A task is work you hand to someone on your team. Add someone first, then give them something to do."), h("div", { class: "row" }, h("button", { class: "primary", onclick: () => go("people") }, "Open your team"))));
  // What is being typed in the box stays while the list redraws around it.
  const ask = col.querySelector(".askwrap") ?? askBox();
  if (!tasks.length) return fill(col, tasksHead(), ask, h("p", { class: "note simplecalm" }, "No tasks yet. Say what you need in the box above: Talqava suggests who should do it, and the work comes back here for you to accept."));
  const crew = new Map<any, any>((state.crew?.bots ?? []).map((b: any) => [b.id, b]));
  const open = (t: any) => ((ui.taskOpen = t.id), drawTaskList(), drawTaskPanel(t.id));
  const tile = (t: any, mood: any) => ((bot: any) => (bot ? keycap(bot, 36, mood, bot.type) : h("span", { class: "simpletile", "aria-hidden": "true" }, icon("tasks"))))(crew.get(t.owner));
  const week = Date.now() - 7 * 86400_000;
  const day = today();
  const usual = new Map<any, number | null>();
  const usualOf = (owner: any) => (usual.has(owner) ? usual.get(owner)! : (usual.set(owner, usualSteps(tasks.filter((x: any) => x.owner === owner && (x.status === "done" || x.status === "review")).map((x: any) => x.steps ?? 0))), usual.get(owner)!));
  const dueOf = (t: any) => ((d: any) => (d ? [" · ", h("span", { class: d.late ? "duelate" : "" }, d.words)] : null))(dueWords(t.due, day));
  const needs = tasks.filter((t: any) => t.status === "review" || t.status === "waiting" || t.status === "blocked");
  const going = tasks.filter((t: any) => t.status === "working" || t.status === "todo" || t.status === "paused").sort((a: any, b: any) => Number(b.status === "working") - Number(a.status === "working"));
  const done = tasks.filter((t: any) => t.status === "done" && Date.parse(t.updatedAt) > week).sort((a: any, b: any) => b.updatedAt.localeCompare(a.updatedAt));
  const costOf = (t: any) => (t.cost >= 0.005 ? h("span", { class: "simplestate" }, money(t.cost)) : null);
  const needRow = (t: any) => {
    const [words, button] = t.status === "review" ? [`${t.ownerName} finished ${ago(t.updatedAt)}. Read it, then accept it or send it back.`, "Read and accept"] : t.status === "blocked" ? [`${t.ownerName} is stuck${t.detail ? `: ${t.detail}` : "."}`, "Have a look"] : [`${t.ownerName} asks${t.detail ? `: ${t.detail}` : " for your answer."}`, "Answer"];
    return h("div", { class: `simplerow needs ${ui.taskOpen === t.id ? "on" : ""}` }, h("button", { class: "plain simplerowmain", onclick: () => open(t), title: t.title }, tile(t, t.status === "blocked" ? "stuck" : "waiting"), h("span", { class: "simplewords" }, h("b", {}, t.title), h("span", { class: "note small" }, words, dueOf(t)))), costOf(t), h("button", { class: t.status === "review" ? "small primary" : "small", onclick: () => (t.status !== "review" && t.quest ? openNeed({ quest: t.quest }) : open(t)) }, button));
  };
  const goingRow = (t: any) => {
    const working = t.status === "working";
    const far = working ? progress(t.steps ?? 0, usualOf(t.owner), t.subtasks) : null;
    const words = far ? far.words : t.status === "paused" ? "paused" : t.queue > 1 ? `number ${t.queue} on their list` : "next on their list";
    const state = working ? "Working" : t.status === "paused" ? "Paused" : t.queue > 1 ? "Waiting" : "Next";
    return h(
      "div",
      { class: `simplerow ${ui.taskOpen === t.id ? "on" : ""}` },
      h("button", { class: "plain simplerowmain", onclick: () => open(t), title: t.title }, tile(t, working ? "working" : ""), h("span", { class: "simplewords" }, h("b", {}, t.title), h("span", { class: "note small" }, `${t.ownerName}, ${words}`, dueOf(t))), far ? h("span", { class: `taskbar ${far.share === null ? "unknown" : ""}`, role: "img", "aria-label": far.words }, h("i", { style: `width:${far.share ?? 100}%` })) : h("span", { class: "taskbar", "aria-hidden": "true" }), h("span", { class: `simplestate taskstate ${working ? "ok" : ""}` }, state)),
    );
  };
  const doneRow = (t: any) => h("div", { class: "simplerow" }, h("button", { class: "plain simplerowmain done", onclick: () => open(t), title: t.title }, h("span", { class: "simpletick", "aria-hidden": "true" }, "✓"), h("span", { class: "simplewords" }, h("span", {}, t.title), h("span", { class: "note small" }, `${t.ownerName}, accepted ${ago(t.updatedAt)}`)), costOf(t)));
  const group = (label, list, row, cls = "") => h("section", { class: "simplegroup" }, h("h2", { class: `simplelabel ${cls}` }, label, " ", h("span", { class: "simplecount" }, String(list.length)), cls === "needs" ? h("button", { class: "plain link small labellink", title: "The Inbox holds these too, with approvals and anything else waiting for you", onclick: () => go("inbox") }, "Also in your Inbox") : null), h("div", { class: "simplecard" }, list.length ? list.map(row) : h("p", { class: "note small simpleempty" }, "Nothing.")));
  const few = ui.taskDoneAll ? done : done.slice(0, 3);
  fill(
    col,
    tasksHead(),
    ask,
    (ui.pausedAgents ?? []).length ? pauseBar(org, "") : null,
    h(
      "div",
      { class: "simplelist simpletasks" },
      needs.length ? group("Needs you", needs, needRow, "needs") : null,
      group("Being worked on", going, goingRow),
      done.length ? h("section", { class: "simplegroup" }, h("h2", { class: "simplelabel" }, "Done this week ", h("span", { class: "simplecount" }, String(done.length))), h("div", { class: "simplecard" }, few.map(doneRow), done.length > 3 ? h("button", { class: "plain link small simplemore", onclick: () => ((ui.taskDoneAll = !ui.taskDoneAll), drawTaskList()) }, ui.taskDoneAll ? "Show fewer" : `Show the other ${done.length - 3}`) : null)) : null,
      (ui.pausedAgents ?? []).length ? null : pauseBar(org, ""),
      h("p", { class: "note small" }, "Prefer columns, or looking for an older task? ", h("button", { class: "plain link", onclick: () => ((ui.tasksMode = "board"), drawTasks()) }, "Show as a board"), ", where you can also search."),
    ),
  );
}

export function drawBoard() {
  const col = ui.tasksCol;
  const org = activeOrg();
  const crew = new Map<any, any>((state.crew?.bots ?? []).map((b) => [b.id, b]));
  ui.taskFilter ??= { who: "", q: "", cancelled: false, plan: "" };
  const f = ui.taskFilter;
  const twoWeeks = Date.now() - 14 * 86400_000;
  const inPlan = (t) => !f.plan || (f.plan.startsWith("goal:") ? t.goal === f.plan.slice(5) : t.projectId === f.plan.slice(8));
  // Done work older than two weeks is folded away, unless the owner asks for it or is searching (search finds any age).
  const shown = ui.tasks.filter((t) => (!f.look || t.attention) && (!f.who || t.owner === f.who) && inPlan(t) && (!f.q || `${t.number} ${t.title} ${t.ownerName}`.toLowerCase().includes(f.q.toLowerCase())) && (t.status !== "done" || f.older || f.q || Date.parse(t.updatedAt) > twoWeeks));
  const older = ui.tasks.filter((t) => t.status === "done" && Date.parse(t.updatedAt) <= twoWeeks).length;
  const plan = h(
    "select",
    { "aria-label": "Goal or project", onchange: (e) => ((f.plan = e.target.value), drawBoard()) },
    h("option", { value: "" }, "All goals and projects"),
    (ui.goals ?? []).filter((g) => g.status === "active").map((g) => h("option", { value: `goal:${g.id}`, selected: f.plan === `goal:${g.id}` }, `Goal: ${g.title}`)),
    (ui.projects ?? []).filter((p) => p.status !== "done").map((p) => h("option", { value: `project:${p.id}`, selected: f.plan === `project:${p.id}` }, `Project: ${p.title}`)),
  );
  const search = h("input", { type: "search", value: f.q, placeholder: "Find a task", "aria-label": "Find a task" });
  search.addEventListener("input", () => ((f.q = search.value), drawBoard(), document.querySelector<HTMLElement>(".tasks input[type=search]")?.focus()));
  const who = h("select", { "aria-label": "Whose tasks", onchange: (e) => ((f.who = e.target.value), drawBoard()) }, h("option", { value: "" }, "Everyone"), org.members.map((m) => h("option", { value: m.bot, selected: f.who === m.bot }, m.title)));
  const counts = Object.fromEntries(TASK_COLUMNS.map(([key]) => [key, shown.filter((t) => columnOf(t) === key).length]));
  const card = (t) => {
    const bot = crew.get(t.owner);
    return h(
      "button",
      { class: `taskcard pri-${t.priority} ${ui.taskOpen === t.id ? "on" : ""} ${t.status === "paused" ? "paused" : ""}`, style: bot ? botStyle(bot) : "", onclick: () => ((ui.taskOpen = t.id), drawBoard(), drawTaskPanel(t.id)) },
      h("div", { class: "taskcardtop" }, h("span", { class: "tasknum" }, `#${t.number}`), t.priority !== "normal" ? h("span", { class: `taskpri ${t.priority}` }, PRIORITY_WORDS[t.priority]) : null, t.status === "todo" && t.queue ? h("span", { class: "taskqueue" }, ordinal(t.queue)) : t.status === "paused" ? h("span", { class: "taskqueue" }, "Paused") : null),
      h("b", { class: "tasktitle" }, t.title),
      t.detail ? h("span", { class: `taskdetail ${t.status === "blocked" ? "bad" : ""}` }, t.detail) : null,
      t.attention ? h("span", { class: "taskattn", title: t.attention.words }, t.attention.kind === "stalled" ? "May be stuck" : "Waiting a long time") : null,
      t.projectName || t.goalTitle ? h("span", { class: "taskplan", title: t.goalTitle ? `Serves the goal: ${t.goalTitle}` : "" }, t.projectName ? `◇ ${t.projectName}` : `◎ ${t.goalTitle}`) : null,
      h("div", { class: "taskmeta" }, bot ? keycap(bot, 18, t.status === "working" ? "working" : "", bot.type) : null, h("span", { class: "grow" }, t.ownerName), t.subtasks.total ? h("span", { title: "Sub-tasks still open" }, `◫ ${t.subtasks.open}/${t.subtasks.total}`) : null, t.comments ? h("span", { title: "Comments" }, `💬 ${t.comments}`) : null, t.cost >= 0.01 ? h("span", {}, money(t.cost)) : null),
    );
  };
  if (!(ui.tasks ?? []).length)
    return fill(
      col,
      tasksHead(),
      h("div", { class: "card quiet firsttask" }, h("b", {}, "No tasks yet."), h("p", { class: "note" }, "A task is work you hand to someone on your team: they do it in the background and bring it back for you to accept."), h("div", { class: "row" }, h("button", { class: "primary", onclick: () => newTaskDialog() }, "Give the first task"))),
    );
  fill(
    col,
    tasksHead(),
    h("div", { class: "row tasks-tools" }, search, who, plan, h("label", { class: "power" }, h("input", { type: "checkbox", checked: f.cancelled, onchange: (e) => ((f.cancelled = e.target.checked), drawBoard()) }), "Show cancelled"), older ? h("label", { class: "power" }, h("input", { type: "checkbox", checked: Boolean(f.older), onchange: (e) => ((f.older = e.target.checked), drawBoard()) }), `Show older done work (${older})`) : null),
    todayStrip(f),
    pauseBar(org, f.who),
    h(
      "div",
      { class: "taskboard" },
      TASK_COLUMNS.map(([key, label, hint]) => {
        const items = shown.filter((t) => columnOf(t) === key).sort((a, b) => (key === "todo" ? ["urgent", "high", "normal", "low"].indexOf(a.priority) - ["urgent", "high", "normal", "low"].indexOf(b.priority) || a.number - b.number : b.updatedAt.localeCompare(a.updatedAt)));
        return h("section", { class: `taskcol col-${key}` }, h("header", {}, h("b", {}, label), h("span", { class: "count" }, counts[key]), h("span", { class: "note small taskcolhint" }, hint)), items.length ? items.map(card) : h("p", { class: "note small taskempty" }, key === "todo" ? "Nothing waiting." : key === "needs" ? "Nothing needs you." : "None."));
      }),
    ),
    f.cancelled ? h("div", { class: "taskcancelled" }, h("h3", {}, "Cancelled"), ui.tasks.filter((t) => t.status === "cancelled").map(card)) : null,
  );
}

/** At a glance: what is being worked on, what needs the owner, what deserves a look, and what finished today. */
function todayStrip(f) {
  const tasks = ui.tasks ?? [];
  const today = new Date().toDateString();
  const count = (test) => tasks.filter(test).length;
  const look = count((t) => t.attention);
  const tile = (n, label, hint, cls = "", onclick: any = null) => h(onclick ? "button" : "div", { class: `todaytile ${cls} ${onclick ? "plain" : ""}`, title: hint, ...(onclick ? { onclick, "aria-pressed": String(Boolean(f.look)) } : {}) }, h("b", {}, String(n)), h("span", {}, label));
  return h(
    "div",
    { class: "todaystrip", role: "group", "aria-label": "At a glance" },
    tile(count((t) => t.status === "working"), "Working now", "Tasks an agent is doing right now"),
    tile(count((t) => t.status === "waiting" || t.status === "blocked"), "Need you", "Waiting for your answer, or stuck"),
    tile(look, f.look ? "Need a look (showing only these)" : "Need a look", "No progress for a while, or waiting a long time. Click to show only these.", look ? `warn ${f.look ? "on" : ""}` : "", look || f.look ? () => ((f.look = !f.look), drawBoard()) : null),
    tile(count((t) => t.status === "review"), "To review", "Finished: accept it, or send it back"),
    tile(count((t) => t.status === "done" && new Date(t.updatedAt).toDateString() === today), "Done today", "Accepted or finished today"),
  );
}

/**
 * Staying in charge: which agents are paused (with Resume), and buttons to pause the agent being looked at or all
 * work. Pausing stops work under way at a clean point; it leaves a hand-over note and carries on from it when resumed.
 */
function pauseBar(org, who) {
  const paused = ui.pausedAgents ?? [];
  const pausedIds = new Set<any>(paused.map((a) => a.bot));
  const everyone = org.members.length > 0 && org.members.every((m) => pausedIds.has(m.bot));
  const send = (action, body) => attempt(async () => (await api("POST", `work/agents/${action}`, body), await refreshTasks(true)), ui.tasksCol);
  const whoName = who ? org.members.find((m) => m.bot === who)?.title : "";
  return h(
    "div",
    { class: "pausebar" },
    paused.length
      ? h("div", { class: "banner grow" }, everyone ? "All work is paused. Nothing new starts until you resume." : `Paused: ${paused.map((a) => `the ${a.name}`).join(", ")}. Their tasks wait until you resume them.`)
      : null,
    who && !everyone
      ? pausedIds.has(who)
        ? h("button", { class: "small primary", onclick: () => send("resume", { agents: [who] }) }, `Resume the ${whoName}`)
        : h("button", { class: "small", onclick: () => confirm(`Pause the ${whoName}?\n\nWhat it is doing stops at a clean point and leaves a hand-over note. It starts nothing new until you resume it.`) && send("pause", { agents: [who] }) }, `Pause the ${whoName}`)
      : null,
    paused.length ? h("button", { class: "small primary", onclick: () => send("resume", { all: true }) }, everyone ? "Resume all work" : "Resume all") : null,
    !everyone && org.members.length
      ? h("button", { class: "small", onclick: () => confirm("Pause all work?\n\nEvery agent stops what it is doing at a clean point and leaves a hand-over note. Nothing new starts until you resume. Chats with Talqava still work.") && send("pause", { all: true }) }, "Pause all work")
      : null,
  );
}

async function drawTaskPanel(id) {
  const panel = ui.taskPanel;
  if (!panel) return;
  let data;
  try {
    data = await api("GET", `work/${id}`);
  } catch (err) {
    ui.taskOpen = null;
    panel.hidden = true;
    return;
  }
  if (ui.taskOpen !== id) return;
  const { item: t, comments, subtasks, quest } = data;
  const org = activeOrg();
  const crew = new Map<any, any>((state.crew?.bots ?? []).map((b) => [b.id, b]));
  const act = (fn) => attempt(async () => (await fn(), await refreshTasks(true)), panel);
  const patch = (body) => act(() => api("PATCH", `work/${id}`, body));
  const title = h("input", { class: "tasktitlebox", value: t.title, maxlength: 140, "aria-label": "Task title" });
  title.addEventListener("change", () => title.value.trim() && title.value.trim() !== t.title && patch({ title: title.value.trim() }));
  const priority = h("select", { "aria-label": "Priority", onchange: (e) => patch({ priority: e.target.value }) }, ["urgent", "high", "normal", "low"].map((p) => h("option", { value: p, selected: t.priority === p }, PRIORITY_WORDS[p])));
  const ownerBot = crew.get(t.owner);
  // A task not started can go to anyone; a stopped one can be given to someone else, who picks up from its hand-over note.
  const owner =
    t.status === "todo"
      ? h("select", { "aria-label": "Assigned to", onchange: (e) => patch({ owner: e.target.value }) }, org.members.map((m) => h("option", { value: m.bot, selected: m.bot === t.owner }, m.title)))
      : t.status === "blocked" || t.status === "paused"
        ? h(
            "div",
            {},
            h("span", { class: "row" }, ownerBot ? keycap(ownerBot, 20, "stuck", ownerBot.type) : null, t.ownerName),
            h(
              "select",
              {
                "aria-label": "Give it to someone else",
                onchange: (e) => e.target.value && confirm(`Give task #${t.number} to the ${org.members.find((m) => m.bot === e.target.value)?.title}?\n\nThey start a fresh run from the hand-over note it left.`) ? patch({ owner: e.target.value }) : (e.target.value = ""),
              },
              h("option", { value: "" }, "Give it to someone else…"),
              org.members.filter((m) => m.bot !== t.owner).map((m) => h("option", { value: m.bot }, m.title)),
            ),
          )
        : h("span", { class: "row" }, ownerBot ? keycap(ownerBot, 20, "", ownerBot.type) : null, t.ownerName);
  const parent = t.parent ? ui.tasks?.find((x) => x.id === t.parent) : null;
  const comment = h("textarea", { rows: 3, placeholder: t.status === "review" ? "What should change? Sending it back wakes the agent." : "Write a note for the agent…", "aria-label": "Note for the agent" }, ui.taskDraft?.id === id ? ui.taskDraft.text : "");
  // A comment being written is kept while the panel redraws (a change of priority redraws it), and cleared when sent.
  comment.addEventListener("input", () => (ui.taskDraft = { id, text: comment.value }));
  const sendComment = () => comment.value.trim() && act(async () => (await api("POST", `work/${id}/comment`, { text: comment.value }), (comment.value = ""), (ui.taskDraft = null)));
  comment.addEventListener("keydown", (e) => (e.metaKey || e.ctrlKey) && e.key === "Enter" && sendComment());
  const reportText = quest?.said;
  const open = t.status !== "done" && t.status !== "cancelled";
  const big = (label, run) => h("button", { class: "primary small", onclick: run }, label);
  // One button for what the task needs now; everything else is under More.
  const plan = t.status === "waiting" && /plan/i.test(t.detail ?? "") && t.quest;
  const main =
    t.status === "review"
      ? big("Accept", () => act(() => api("POST", `work/${id}/accept`)))
      : plan
        ? big("Review its plan", () => go("quest", t.quest))
        : t.status === "waiting" && t.quest
          ? big("Answer it", () => go("quest", t.quest))
          : t.status === "blocked"
            ? big("Try again", () => act(() => api("POST", `work/${id}/retry`)))
            : t.pausedAt
              ? big("Resume", () => act(() => api("POST", `work/${id}/resume`)))
              : t.status === "paused"
                ? big(`Resume the ${t.ownerName}`, () => act(() => api("POST", "work/agents/resume", { agents: [t.owner] })))
                : null;
  const more = h("details", { class: "automenu taskmenu" }, h("summary", { "aria-label": "More for this task", title: "More" }, "⋯"));
  const pick = (label, run, cls = "") => h("button", { class: `plain ${cls}`, onclick: () => (more.removeAttribute("open"), run()) }, label);
  const choices = [
    // Stuck, waiting or paused work can still be good enough: the owner can take it as it is.
    ["blocked", "waiting", "paused"].includes(t.status) ? pick("Accept as it is", () => confirm(`Accept task #${t.number} as it is?\n\nIt is closed with the work done so far${t.status === "waiting" ? ", and what it was waiting for is dropped" : ""}.`) && act(() => api("POST", `work/${id}/accept`))) : null,
    // Pausing stops it at a clean point (it leaves a hand-over note) and keeps it from starting. Resume carries on.
    !t.pausedAt && !["done", "cancelled", "review"].includes(t.status) ? pick(t.subtasks.open ? "Pause it and its sub-tasks" : "Pause", () => act(() => api("POST", `work/${id}/pause`))) : null,
    open ? pick("Add a sub-task", () => newTaskDialog({ parent: t })) : null,
    open ? pick("Cancel task", () => confirm(`Cancel task #${t.number}${t.subtasks.open ? ` and its ${t.subtasks.open} open sub-task${t.subtasks.open === 1 ? "" : "s"}` : ""}? Work done so far is kept.`) && act(() => api("POST", `work/${id}/cancel`)), "danger") : null,
  ].filter(Boolean);
  if (choices.length) more.append(h("div", { class: "automenulist" }, choices));
  // Goals are shown where they are in use; a project where there is one to choose.
  const showGoal = lab("goals") || Boolean(t.goal || t.goalTitle);
  const showProject = (ui.projects ?? []).length > 0;
  const dueBox = h("input", { type: "date", value: t.due ?? "", "aria-label": "Wanted by", onchange: (e) => patch({ due: e.target.value || null }) });
  const dueSaid = dueWords(t.due, today());
  const stages = t.status === "cancelled" ? [] : track(t.status, t.ownerName, t.review);
  const openNotes = t.status === "review" || comments.length > 0 || Boolean(ui.taskDraft?.id === id && ui.taskDraft.text);
  fill(
    panel,
    h("div", { class: "taskpanelhead" }, h("span", { class: `taskstatus st-${t.status}` }, t.status === "review" ? "Ready for you to read" : TASK_STATUS_WORDS[t.status]), h("span", { class: "tasknum" }, `#${t.number}`), h("span", { class: "grow" }), t.cost >= 0.005 ? h("span", { class: "note small taskcost" }, money(t.cost)) : null, choices.length ? more : null, h("button", { class: "plain small", "aria-label": "Close", onclick: () => ((ui.taskOpen = null), (panel.hidden = true), drawTasks()) }, "✕")),
    title,
    stages.length ? h("div", { class: "tasktrack", role: "img", "aria-label": `Where it stands: ${stages.find((x) => x.at === "now")?.words ?? "done"}` }, stages.map((x) => h("div", { class: x.at }, x.words))) : null,
    h("p", { class: "note taskline" }, [`Asked ${ago(t.createdAt)}`, t.status === "working" ? progress(t.steps ?? 0, usualSteps((ui.tasks ?? []).filter((x) => x.owner === t.owner && (x.status === "done" || x.status === "review")).map((x) => x.steps ?? 0)), t.subtasks).words : ""].filter(Boolean).join(", "), dueSaid ? [" · ", h("span", { class: dueSaid.late && open ? "duelate" : "" }, dueSaid.words)] : null),
    t.detail ? h("div", { class: `banner ${t.status === "blocked" ? "error" : ""}` }, t.detail) : null,
    t.attention ? h("div", { class: "banner" }, t.attention.words) : null,
    reportText ? [h("div", { class: "label" }, t.status === "working" ? `Latest from ${t.ownerName}` : `What ${t.ownerName} did`), h("div", { class: "md taskreport" }, renderMarkdown(reportText))] : null,
    main || t.quest ? h("div", { class: "taskactions row wrap" }, main, t.status === "review" ? h("button", { class: "small", onclick: () => (((panel.querySelector(".tasknotes") as HTMLDetailsElement).open = true), comment.focus()) }, "Send back with a note") : null, t.quest && !(main && /plan|Answer/.test(main.textContent)) ? h("button", { class: "plain small", onclick: () => go("quest", t.quest) }, "See it step by step") : null) : null,
    t.description && t.description !== t.title ? h("details", { class: "taskmore", open: !reportText }, h("summary", {}, "What you asked"), h("div", { class: "md taskdesc" }, renderMarkdown(t.description))) : null,
    subtasks.length
      ? h(
          "details",
          { class: "taskmore", open: subtasks.some((x) => x.status !== "done" && x.status !== "cancelled") },
          h("summary", {}, `Parts handed on (${subtasks.filter((x) => x.status !== "done" && x.status !== "cancelled").length} open)`),
          h("div", { class: "tasksubs" }, subtasks.map((x) => h("button", { class: "plain tasksub", onclick: () => openTask(x.id) }, h("span", { class: `taskdot st-${x.status}`, title: TASK_STATUS_WORDS[x.status] }), h("span", { class: "grow" }, `#${x.number} ${x.title}`), h("span", { class: "note small" }, x.ownerName)))),
        )
      : null,
    t.status !== "cancelled" || comments.length
      ? h(
          "details",
          { class: "taskmore tasknotes", open: openNotes },
          h("summary", {}, `Notes${comments.length ? ` (${comments.length})` : ""}`),
          h("div", { class: "taskcomments" }, comments.map((c) => h("div", { class: `taskcomment ${c.author === "owner" ? "mine" : ""}` }, h("div", { class: "note small" }, `${c.authorName}, ${shortWhen(c.at)}${c.author === "owner" && !c.delivered ? ", goes to the agent when its current step ends" : ""}`), h("div", {}, c.text)))),
          t.status !== "cancelled" ? [comment, h("div", { class: "row" }, h("button", { class: "small", onclick: sendComment }, t.status === "review" ? "Send back with this note" : "Send the note"))] : null,
        )
      : null,
    h(
      "details",
      { class: "taskmore", open: t.status === "todo" },
      h("summary", {}, "Details"),
      h(
        "dl",
        { class: "taskfacts" },
        h("dt", {}, "Assigned to"),
        h("dd", {}, owner),
        h("dt", {}, "Priority"),
        h("dd", {}, open ? priority : PRIORITY_WORDS[t.priority]),
        h("dt", {}, "Wanted by"),
        h("dd", {}, open ? dueBox : (dueSaid?.words ?? "No day set")),
        t.status === "todo" && t.queue ? [h("dt", {}, "Queue"), h("dd", {}, t.queue === 1 ? "Next, when the agent is free" : `${ordinal(t.queue)} for the ${t.ownerName}`)] : null,
        parent ? [h("dt", {}, "Part of"), h("dd", {}, h("button", { class: "plain link", onclick: () => openTask(parent.id) }, `#${parent.number} ${parent.title}`))] : null,
        showProject ? [h("dt", {}, "Project"), h("dd", {}, h("select", { "aria-label": "Project", onchange: (e) => patch({ projectId: e.target.value || null }) }, h("option", { value: "" }, "None"), (ui.projects ?? []).filter((p) => p.status !== "done" || p.id === t.projectId).map((p) => h("option", { value: p.id, selected: p.id === t.projectId }, p.title))))] : null,
        showGoal ? [h("dt", {}, "Goal"), h("dd", {}, t.projectId ? h("span", { class: "note" }, t.goalTitle ? `${t.goalTitle} (through its project)` : "Its project has no goal") : h("select", { "aria-label": "Goal", onchange: (e) => patch({ goal: e.target.value || null }) }, h("option", { value: "" }, "None"), (ui.goals ?? []).filter((g) => g.status === "active" || g.id === t.goal).map((g) => h("option", { value: g.id, selected: g.id === t.goal }, g.title))))] : null,
        h("dt", {}, "Created"),
        h("dd", {}, `${shortWhen(t.createdAt)} by ${t.createdByName}`),
      ),
    ),
  );
  panel.hidden = false;
}

/** A new task: what is wanted, who does it, how important it is. Under `parent` when given. */
export async function newTaskDialog({ parent = null, owner = "", text = "", goal = "", projectId = "", name = "", model: chosenModel = "", onCreated = null }: any = {}) {
  const org = activeOrg();
  if (!org.members.length) return go("team");
  if (!ui.goals) await api("GET", "goals").then((p) => ((ui.goals = p.goals), (ui.projects = p.projects))).catch(() => {});
  // Goals are offered where they are in use (switched on under Labs, or the one this task was started from).
  const goalsShown = (ui.goals ?? []).filter((g) => g.status === "active" && (lab("goals") || g.id === goal));
  const serves = h(
    "select",
    { "aria-label": "Serves" },
    h("option", { value: "" }, parent ? "The same as its parent task" : "Nothing"),
    (ui.projects ?? []).filter((p) => p.status === "active").map((p) => h("option", { value: `project:${p.id}`, selected: p.id === projectId }, `Project: ${p.title}`)),
    goalsShown.map((g) => h("option", { value: `goal:${g.id}`, selected: g.id === goal && !projectId }, `Goal: ${g.title}`)),
  );
  const serving = goalsShown.length || (ui.projects ?? []).some((p) => p.status === "active");
  const title = h("input", { maxlength: 140, placeholder: "e.g. Find ten wholesale bakeries near us", "aria-label": "Task", value: name });
  const details = h("textarea", { rows: 5, placeholder: "What should be done, what good looks like, anything they need to know (optional)", "aria-label": "Details" }, text);
  const who = h("select", { "aria-label": "Assign to" }, org.members.map((m) => h("option", { value: m.bot, selected: m.bot === (owner || parent?.owner) }, `${m.title}, ${m.department}`)));
  const crewModel = (id: string) => (state.crew?.bots ?? []).find((b: any) => b.id === id)?.model ?? "";
  const model = modelPicker(() => ((m) => (m ? (m.includes("/") ? m : `anthropic/${m}`) : state.config?.model ?? ""))(crewModel(who.value)));
  model.select.value = chosenModel;
  if (chosenModel && model.select.value !== chosenModel) model.select.append(h("option", { value: chosenModel, selected: true }, modelLabel(chosenModel)));
  who.addEventListener("change", () => model.redraw());
  const priority = h("select", { "aria-label": "Priority" }, ["urgent", "high", "normal", "low"].map((p) => h("option", { value: p, selected: p === (parent?.priority ?? "normal") }, PRIORITY_WORDS[p])));
  const got = await libDialog(
    parent ? `New sub-task of #${parent.number}` : "New task",
    h("div", { class: "composeform" }, h("label", {}, "Task", title), h("label", {}, "Details", details), h("label", {}, "Assign to", who), h("label", {}, "AI model", model.select), h("details", { class: "taskmore", open: Boolean(projectId || goal) }, h("summary", {}, "More options"), h("label", {}, "Priority", priority), serving ? h("label", {}, "Serves", serves) : null), h("p", { class: "note small" }, "It goes into the agent's queue and starts when the agent is free, most important first. You'll review the result.")),
    [["Create task", () => ({ title: title.value.trim(), description: details.value.trim(), owner: who.value, model: model.select.value || undefined, priority: priority.value, ...(serves.value.startsWith("project:") ? { projectId: serves.value.slice(8) } : serves.value.startsWith("goal:") ? { goal: serves.value.slice(5) } : {}) }), true]],
  );
  if (!got || !(got.title || got.description)) return;
  await attempt(async () => {
    const reply = await createTask({ ...got, parent: parent?.id, project: state.project || undefined });
    if (reply?.item) onCreated ? onCreated(reply.item) : openTask(reply.item.id);
  });
}

/** Creates a task, with the same up-front checks as before; returns { item, quest } or null when the owner backed out. */
export async function createTask(payload) {
  const reply = await api("POST", "work", payload);
  if (!reply.needs) return reply;
  const choice = await needsDialog(reply.needs, reply.repositories ?? []);
  if (!choice) return null;
  // A service to connect first: the task is kept, and starts by itself once the service is connected.
  if (choice.connect) {
    ui.afterConnect = { service: choice.connect, payload: { ...payload, anyway: true } };
    ui.integration = `service:${choice.connect}`;
    go("integrations");
    return null;
  }
  if (choice.project) return createTask({ ...payload, project: choice.project });
  if (choice.anyway) return createTask({ ...payload, anyway: true });
  return null;
}
