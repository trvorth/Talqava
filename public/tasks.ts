// Tasks: the list, the board, and one task's panel.
//
// A screen in a file of its own. It takes the page's building blocks from app.ts, which shows this screen in turn;
// nothing here runs until the page has started.
import { activeOrg, api, attempt, botStyle, fill, go, h, icon, keycap, lab, libDialog, needsDialog, renderAreaTabs, state, ui } from "/app.js";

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
  return mode === "goals" ? drawGoals() : mode === "board" ? drawBoard() : drawTaskList();
}

export function tasksHead() {
  const mode = ui.tasksMode ?? "list";
  const tab = (id, label) => h("button", { class: mode === id ? "on" : "", role: "tab", "aria-selected": String(mode === id), onclick: () => ((ui.tasksMode = id), drawTasks()) }, label);
  return h(
    "div",
    { class: "tasks-head" },
    h("div", { class: "grow" }, h("h1", {}, "Tasks"), h("p", { class: "lead" }, mode === "goals" ? "What the work is for: measurable goals for your organization and each group, and the projects that move them forward. Agents are told the goal their task serves." : mode === "list" ? "Work you handed to your team. What needs you is always at the top." : "Every task in your organization. Each agent works through its own queue, one task at a time, most important first. Finished work comes back to you to accept or send back.")),
    h("div", { class: "segmented tasks-mode", role: "tablist", "aria-label": "View" }, tab("list", "List"), tab("board", "Board"), lab("goals") || (ui.goals ?? []).length ? tab("goals", "Goals") : null),
    mode === "goals" ? h("button", { class: "primary", onclick: () => goalDialog() }, "+ Goal") : h("button", { class: "primary", onclick: () => newTaskDialog() }, "Give a task"),
  );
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
  const signature = JSON.stringify([data.items.map((t) => [t.id, t.status, t.detail, t.queue, t.priority, t.title, t.comments, t.owner, t.subtasks.open, t.goal, t.projectId, t.pausedAt, t.attention?.words]), planned, data.pausedAgents]);
  if (!full && signature === ui.tasksSignature) return;
  ui.tasksSignature = signature;
  ui.tasks = data.items;
  ui.pausedAgents = data.pausedAgents ?? [];
  ui.goals = planned.goals;
  ui.projects = planned.projects;
  // A project with tasks in it is in use, so its tab stays even while Projects is set aside.
  const used = (planned.projects ?? []).some((x) => x.tasks?.total > 0);
  if (used !== Boolean(state.projectsInUse)) (state.projectsInUse = used), renderAreaTabs();
  if (ui.tasksMode === "goals") return drawGoals();
  drawTasks();
  // The open task's panel follows along, unless the owner is typing in it.
  if (ui.taskOpen && (full || !ui.taskPanel.contains(document.activeElement))) drawTaskPanel(ui.taskOpen);
  else if (!ui.taskOpen) ui.taskPanel.hidden = true;
}

/**
 * Tasks as one list, in three groups: what needs the owner (with the button that deals with it), what is being
 * worked on, and what was done this week. The board shows the same tasks in columns.
 */
function drawTaskList() {
  const col = ui.tasksCol;
  const tasks = ui.tasks ?? [];
  if (!tasks.length) return fill(col, tasksHead(), h("div", { class: "card quiet firsttask" }, h("b", {}, "No tasks yet."), h("p", { class: "note" }, "A task is work you hand to someone on your team: they do it in the background and bring it back for you to accept."), h("div", { class: "row" }, h("button", { class: "primary", onclick: () => newTaskDialog() }, "Give the first task"))));
  const crew = new Map<any, any>((state.crew?.bots ?? []).map((b) => [b.id, b]));
  const open = (t) => ((ui.taskOpen = t.id), drawTaskList(), drawTaskPanel(t.id));
  const tile = (t, mood) => ((bot) => (bot ? keycap(bot, 36, mood, bot.type) : h("span", { class: "simpletile", "aria-hidden": "true" }, icon("tasks"))))(crew.get(t.owner));
  const week = Date.now() - 7 * 86400_000;
  const needs = tasks.filter((t) => t.status === "review" || t.status === "waiting" || t.status === "blocked");
  const going = tasks.filter((t) => t.status === "working" || t.status === "todo" || t.status === "paused").sort((a, b) => Number(b.status === "working") - Number(a.status === "working"));
  const done = tasks.filter((t) => t.status === "done" && Date.parse(t.updatedAt) > week).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const needRow = (t) => {
    const [words, button] = t.status === "review" ? [`${t.ownerName} finished it. Accept it, or send it back with a comment.`, "Read and accept"] : t.status === "blocked" ? [`${t.ownerName} is stuck${t.detail ? `: ${t.detail}` : "."}`, "Have a look"] : [`${t.ownerName} asks${t.detail ? `: ${t.detail}` : " for your answer."}`, "Answer"];
    return h("div", { class: `simplerow needs ${ui.taskOpen === t.id ? "on" : ""}` }, h("button", { class: "plain simplerowmain", onclick: () => open(t), title: t.title }, tile(t, t.status === "blocked" ? "stuck" : "waiting"), h("span", { class: "simplewords" }, h("b", {}, t.title), h("span", { class: "note small" }, words))), h("button", { class: "small", onclick: () => (t.quest ? openNeed({ quest: t.quest }) : open(t)) }, button));
  };
  const goingRow = (t) => {
    const [words, tone] = t.status === "working" ? ["Working now", "ok"] : t.status === "paused" ? ["Paused", ""] : ["Waiting its turn", ""];
    return h("div", { class: `simplerow ${ui.taskOpen === t.id ? "on" : ""}` }, h("button", { class: "plain simplerowmain", onclick: () => open(t), title: t.title }, tile(t, t.status === "working" ? "working" : ""), h("span", { class: "simplewords" }, h("b", {}, t.title), h("span", { class: "note small" }, `${t.ownerName}, ${t.status === "working" ? `started ${ago(t.updatedAt)}` : t.status === "paused" ? "paused" : t.queue > 1 ? `number ${t.queue} on their list` : "next on their list"}`)), h("span", { class: `simplestate ${tone}` }, words)));
  };
  const doneRow = (t) => h("div", { class: "simplerow" }, h("button", { class: "plain simplerowmain done", onclick: () => open(t), title: t.title }, h("span", { class: "simpletick", "aria-hidden": "true" }, "✓"), h("span", { class: "simplewords" }, h("span", {}, t.title)), h("span", { class: "simplestate" }, [t.ownerName, t.cost >= 0.005 ? money(t.cost) : ""].filter(Boolean).join(", "))));
  const group = (label, list, row, cls = "", more: any = null) => h("section", { class: "simplegroup" }, h("h2", { class: `simplelabel ${cls}` }, `${label} (${list.length})`), h("div", { class: "simplecard" }, list.length ? list.map(row) : h("p", { class: "note small simpleempty" }, "Nothing."), more));
  const few = ui.taskDoneAll ? done : done.slice(0, 3);
  fill(
    col,
    tasksHead(),
    pauseBar(activeOrg(), ""),
    h(
      "div",
      { class: "simplelist simpletasks" },
      needs.length ? group("Needs you", needs, needRow, "needs") : h("p", { class: "note simplecalm" }, "Nothing needs you right now."),
      group("Being worked on", going, goingRow),
      done.length ? h("section", { class: "simplegroup" }, h("h2", { class: "simplelabel" }, `Done this week (${done.length})`), h("div", { class: "simplecard" }, few.map(doneRow), done.length > 3 ? h("button", { class: "plain link small simplemore", onclick: () => ((ui.taskDoneAll = !ui.taskDoneAll), drawTaskList()) }, ui.taskDoneAll ? "Show fewer" : `Show the other ${done.length - 3}`) : null)) : null,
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
  const comment = h("textarea", { rows: 3, placeholder: t.status === "review" ? "What should change? Sending it back wakes the agent." : "Write a note for the agent…", "aria-label": "Comment" }, ui.taskDraft?.id === id ? ui.taskDraft.text : "");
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
  fill(
    panel,
    h("div", { class: "taskpanelhead" }, h("span", { class: `taskstatus st-${t.status}` }, TASK_STATUS_WORDS[t.status]), h("span", { class: "tasknum" }, `#${t.number}`), h("span", { class: "grow" }), choices.length ? more : null, h("button", { class: "plain small", "aria-label": "Close", onclick: () => ((ui.taskOpen = null), (panel.hidden = true), drawTasks()) }, "✕")),
    title,
    // Who has it, since when, and what it has cost, as one line.
    h("p", { class: "note taskline" }, [t.ownerName, `asked ${ago(t.createdAt)}`, t.cost >= 0.001 ? `${money(t.cost)} so far` : ""].filter(Boolean).join(", ")),
    t.detail ? h("div", { class: `banner ${t.status === "blocked" ? "error" : ""}` }, t.detail) : null,
    t.attention ? h("div", { class: "banner" }, t.attention.words) : null,
    main || t.quest ? h("div", { class: "taskactions row wrap" }, main, t.quest && !(main && /plan|Answer/.test(main.textContent)) ? h("button", { class: "small", onclick: () => go("quest", t.quest) }, "Open the work") : null) : null,
    t.description && t.description !== t.title ? [h("div", { class: "label" }, "What was asked"), h("div", { class: "md taskdesc" }, renderMarkdown(t.description))] : null,
    reportText ? [h("div", { class: "label" }, t.status === "working" ? "Latest from the agent" : "Its report"), h("div", { class: "md taskreport" }, renderMarkdown(reportText))] : null,
    subtasks.length
      ? [
          h("div", { class: "label" }, `Sub-tasks (${subtasks.filter((s) => s.status !== "done" && s.status !== "cancelled").length} open)`),
          h("div", { class: "tasksubs" }, subtasks.map((s) => h("button", { class: "plain tasksub", onclick: () => openTask(s.id) }, h("span", { class: `taskdot st-${s.status}`, title: TASK_STATUS_WORDS[s.status] }), h("span", { class: "grow" }, `#${s.number} ${s.title}`), h("span", { class: "note small" }, s.ownerName)))),
        ]
      : null,
    h("div", { class: "label" }, `Comments${comments.length ? ` (${comments.length})` : ""}`),
    h("div", { class: "taskcomments" }, comments.map((c) => h("div", { class: `taskcomment ${c.author === "owner" ? "mine" : ""}` }, h("div", { class: "note small" }, `${c.authorName}, ${shortWhen(c.at)}${c.author === "owner" && !c.delivered ? ", goes to the agent when its current step ends" : ""}`), h("div", {}, c.text)))),
    t.status !== "cancelled" ? [comment, h("div", { class: "row" }, h("button", { class: main ? "small" : "small primary", onclick: sendComment }, t.status === "review" ? "Send back with this comment" : "Comment"))] : null,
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
export async function newTaskDialog({ parent = null, owner = "", text = "", goal = "", projectId = "", name = "", onCreated = null }: any = {}) {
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
  const priority = h("select", { "aria-label": "Priority" }, ["urgent", "high", "normal", "low"].map((p) => h("option", { value: p, selected: p === (parent?.priority ?? "normal") }, PRIORITY_WORDS[p])));
  const got = await libDialog(
    parent ? `New sub-task of #${parent.number}` : "New task",
    h("div", { class: "composeform" }, h("label", {}, "Task", title), h("label", {}, "Details", details), h("label", {}, "Assign to", who), h("details", { class: "taskmore", open: Boolean(projectId || goal) }, h("summary", {}, "More options"), h("label", {}, "Priority", priority), serving ? h("label", {}, "Serves", serves) : null), h("p", { class: "note small" }, "It goes into the agent's queue and starts when the agent is free, most important first. You'll review the result.")),
    [["Create task", () => ({ title: title.value.trim(), description: details.value.trim(), owner: who.value, priority: priority.value, ...(serves.value.startsWith("project:") ? { projectId: serves.value.slice(8) } : serves.value.startsWith("goal:") ? { goal: serves.value.slice(5) } : {}) }), true]],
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
