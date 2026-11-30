// Projects: a card for each piece of work, and one project's page.
//
// A screen in a file of its own. It takes the page's building blocks from app.ts, which shows this screen in turn;
// nothing here runs until the page has started.
import { api, attempt, fill, go, h, icon, lab, loadSpaces, setSpace, state, ui } from "/app.js";
import { TASK_STATUS_WORDS, newTaskDialog, openTask } from "/tasks.js";
import { openPage } from "/workspace.js";
import { kindShown } from "/apps.js";
import { projectDialog } from "/goals.js";
import { ago, dueWords, money, officeDay } from "/words.js";

export const PROJECT_STATUS_WORDS = { planning: "Planning", active: "Active", paused: "Paused", done: "Done" };
const HEALTH_WORDS = { "on-track": ["On track", "ok"], "at-risk": ["At risk", "warnline"], "off-track": ["Off track", "badline"] };
const healthTag = (p) => (p.health ? h("span", { class: `tag ${HEALTH_WORDS[p.health][1]}`, title: p.healthWhy || "Nothing is late or stuck" }, HEALTH_WORDS[p.health][0]) : null);

/** Every project as a card, grouped by status. */
export async function projectsView() {
  ui.body.className = "body";
  ui.log = null;
  const col = h("div", { class: "col page simplepage wide" });
  fill(ui.body, h("main", { class: "center" }, col));
  let data;
  try {
    data = await api("GET", "projects");
  } catch (err) {
    return fill(col, h("div", { class: "banner error" }, (err as Error).message));
  }
  if (state.view !== "projects") return;
  ui.goals = data.goals;
  ui.projects = data.projects;
  loadSpaces().catch(() => {});
  // One card for each project: what it is for, how far along it is, what it has cost, and whether it needs the owner.
  const card = (p) => {
    const total = p.tasks.total;
    const done = p.status === "done";
    const stands = p.needsYou
      ? [h("span", { class: "simplestate wait" }, "Needs you:"), ` ${p.needsYou} thing${p.needsYou === 1 ? "" : "s"} to answer or review.`]
      : done
        ? [h("b", {}, "Finished."), " Kept here for looking back."]
        : p.status === "paused"
          ? [h("b", {}, "Paused."), " Nothing is being worked on."]
          : p.health === "off-track" || p.health === "at-risk"
            ? [h("span", { class: `simplestate ${p.health === "off-track" ? "bad" : "wait"}` }, p.health === "off-track" ? "Behind:" : "At risk:"), ` ${p.healthWhy || "something is late or stuck"}.`]
            : total
              ? [h("span", { class: "simplestate ok" }, "On track."), " Nothing needs you."]
              : [h("b", {}, "Not started."), " Give it a first task."];
    return h(
      "article",
      { class: `card projcard st-${p.status}` },
      h("div", { class: "projcardhead" }, h("h2", {}, p.title), h("p", { class: "note small" }, p.goalTitle ? `Goal: ${p.goalTitle}` : p.description ? String(p.description).split("\n")[0].slice(0, 140) : "No goal written down yet.")),
      h("div", { class: "projprogress" }, h("span", { class: "projbar", role: "img", "aria-label": total ? `${p.tasks.done} of ${total} tasks done` : "No tasks yet" }, h("i", { style: `width:${total ? (p.tasks.done / total) * 100 : 0}%` })), h("span", { class: "projfigures" }, [total ? `${p.tasks.done} of ${total} task${total === 1 ? "" : "s"} done` : "No tasks yet", p.cost >= 0.005 ? `${money(p.cost)} ${done ? "in all" : "so far"}` : null, p.due ? `due ${new Date(`${p.due}T12:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}` : null].filter(Boolean).join(", "))),
      h("p", { class: "note small projstands" }, stands),
      h("div", { class: "row projcardend" }, h("span", { class: "note small grow" }, (p.team ?? []).slice(0, 3).join(", ") || (p.leadName ? p.leadName : "Nobody on it yet")), h("button", { class: "small", onclick: () => go("project", p.id) }, "Open")),
    );
  };
  const open = data.projects.filter((p) => p.status !== "done").sort((x, y) => Number(Boolean(y.needsYou)) - Number(Boolean(x.needsYou)));
  const finished = data.projects.filter((p) => p.status === "done");
  const start = h("button", { class: "plain projstart", onclick: () => projectDialog() }, icon("new"), h("b", {}, "Start a project"), h("span", { class: "note small" }, "Say what you want to get done. Its tasks, files and chats are then kept together."));
  fill(
    col,
    h("div", { class: "row wrap simplehead" }, h("div", { class: "grow" }, h("h1", {}, "Projects"), h("p", { class: "lead" }, "A project keeps the tasks, files and chats for one piece of work together.")), h("button", { class: "primary", onclick: () => projectDialog() }, "New project")),
    h("div", { class: "projgrid" }, open.map(card), start),
    finished.length ? h("button", { class: "plain link small", onclick: () => ((ui.projectsDone = !ui.projectsDone), projectsView()) }, ui.projectsDone ? "Hide finished projects" : `Show ${finished.length} finished project${finished.length === 1 ? "" : "s"}`) : null,
    ui.projectsDone && finished.length ? h("div", { class: "projgrid" }, finished.map(card)) : null,
    data.goals.length || lab("goals") ? h("p", { class: "note small" }, "Goals, and which projects serve them, are under ", h("button", { class: "plain link", onclick: () => ((ui.tasksMode = "goals"), go("tasks")) }, "Tasks › Goals"), ".") : null,
  );
}

/** One project: its header, then Overview, Tasks and Chats. */
export async function projectView() {
  ui.body.className = "body";
  ui.log = null;
  const col = h("div", { class: "projectspage" });
  fill(ui.body, h("main", { class: "center" }, col));
  const id = state.projectId;
  let data;
  try {
    [data] = await Promise.all([api("GET", `projects/${id}`), ui.goals ? null : api("GET", "goals").then((g) => ((ui.goals = g.goals), (ui.projects = g.projects)))]);
  } catch (err) {
    return fill(col, h("button", { class: "plain back", onclick: () => go("projects") }, "← All projects"), h("div", { class: "banner error" }, (err as Error).message));
  }
  if (state.view !== "project" || state.projectId !== id) return;
  const p = data.project;
  const again = () => projectView();
  const act = (fn) => attempt(async () => (await fn(), (ui.projects = null), await again()), col);
  const status = h("select", { "aria-label": "Status", onchange: (e) => act(() => api("PATCH", `projects/${p.id}`, { status: e.target.value })) }, Object.entries(PROJECT_STATUS_WORDS).map(([v, words]) => h("option", { value: v, selected: p.status === v }, words)));
  const taskRow = (t) => h("button", { class: "plain projectrow", onclick: () => openTask(t.id) }, h("span", { class: `taskdot st-${t.status}`, title: TASK_STATUS_WORDS[t.status] }), h("span", { class: "grow" }, `#${t.number} ${t.title}`), h("span", { class: "note small" }, `${t.ownerName}, ${TASK_STATUS_WORDS[t.status]}`));
  const needs = data.tasks.filter((t) => ["review", "waiting", "blocked"].includes(t.status));
  const startChat = () =>
    attempt(async () => {
      const { space } = await api("POST", `projects/${p.id}/chat`);
      await loadSpaces();
      setSpace(space);
      go("chat");
    }, col);
  const openChat = (c) =>
    attempt(async () => {
      await loadSpaces();
      setSpace(p.space);
      go("chat", c.id);
    }, col);
  const remove = () => confirm(`Remove the project “${p.title}”?\n\nIts ${data.tasks.length} task${data.tasks.length === 1 ? "" : "s"} stay, without a project. Its chats move to General, and the project's own memory is deleted.`) && attempt(async () => (await api("DELETE", `projects/${p.id}`), (ui.projects = null), await loadSpaces().catch(() => {}), go("projects")), col);
  const overview = () => [
    p.description || p.doneWhen ? h("section", { class: "card" }, p.description ? [h("div", { class: "label" }, "What it covers"), h("p", {}, p.description)] : null, p.doneWhen ? [h("div", { class: "label" }, "Done when"), h("p", {}, p.doneWhen)] : null) : h("p", { class: "note" }, "Press Edit to say what this project covers and when it is done. It helps your agents aim at it."),
    needs.length ? h("section", { class: "card" }, h("div", { class: "label needs" }, `Needs you (${needs.length})`), needs.map(taskRow)) : null,
  ];
  const tasks = () => {
    const order = ["working", "review", "waiting", "blocked", "todo", "paused", "done"];
    const sorted = [...data.tasks].sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status) || a.number - b.number);
    return [
      h("div", { class: "row" }, h("span", { class: "grow note" }, p.tasks.total ? `${p.tasks.done} of ${p.tasks.total} done` : "No tasks yet. Add the first one."), data.tasks.length ? h("button", { class: "small", onclick: () => (((ui.taskFilter ??= { who: "", q: "", cancelled: false, plan: "" }).plan = `project:${p.id}`), (ui.tasksMode = "board"), go("tasks")) }, "Open on the board") : null, h("button", { class: "small primary", onclick: () => newTaskDialog({ projectId: p.id, owner: p.lead || "" }) }, "+ Task")),
      sorted.length ? h("section", { class: "card" }, sorted.map(taskRow)) : null,
    ];
  };
  const FILE_KIND = { doc: "Document", sheet: "Sheet", deck: "Slides", note: "Note", page: "Workspace page" };
  const newFile = (kind) =>
    attempt(async () => {
      const made = kind === "sheet" ? await api("POST", "workspace/sheets", { title: `${p.title}: sheet` }) : await api("POST", "workspace/pages", { kind, title: kind === "deck" ? `${p.title}: slides` : "Untitled", project: p.id, ...(kind === "deck" ? { markdown: `# ${p.title}\n\nA line about what it covers\n` } : {}) });
      if (kind === "sheet") await api("PATCH", `workspace/pages/${made.id}`, { project: p.id });
      ui.ws ??= { collapsed: new Set<any>() };
      ui.ws.focusTitle = true;
      openPage(made.id);
    }, col);
  const files = () => [
    h("div", { class: "row wrap" }, h("span", { class: "grow note" }, "Agents working on this project are told about its files."), ["doc", "note", ...["sheet", "deck"].filter(kindShown)].map((k) => h("button", { class: "small", onclick: () => newFile(k) }, `+ ${FILE_KIND[k]}`))),
    (data.files ?? []).length ? h("section", { class: "card" }, data.files.map((f) => h("button", { class: "plain projectrow", onclick: () => openPage(f.id) }, h("span", { class: "grow" }, f.title), h("span", { class: "note small" }, `${FILE_KIND[f.kind] ?? "File"}, ${f.updatedBy}, ${officeDay(f.updatedAt)}`)))) : null,
  ];
  const chats = () => [
    h("div", { class: "row" }, h("span", { class: "grow note" }, "Sessions here share the project's own memory, kept apart from other projects."), h("button", { class: "small", onclick: startChat }, "Ask in this project")),
    data.chats.length ? h("section", { class: "card" }, data.chats.map((c) => h("button", { class: "plain projectrow", onclick: () => openChat(c) }, h("span", { class: "grow" }, c.title || "New session"), h("span", { class: "note small" }, ago(c.updatedAt))))) : null,
  ];
  fill(
    col,
    h("button", { class: "plain back", onclick: () => go("projects") }, "← All projects"),
    h("div", { class: "row wrap projecthead" }, h("div", { class: "grow" }, h("h1", {}, p.title), h("div", { class: "note" }, [p.leadName ? `Led by ${p.leadName}` : "", p.goalTitle ? `Serves: ${p.goalTitle}` : "", p.due ? dueWords(p.due) : "", p.team.length ? `${p.team.join(", ")} on it` : "", p.healthWhy].filter(Boolean).join(", ") || "Nobody is on it yet. Agents join when they take one of its tasks.")), healthTag(p), status, h("button", { class: "small", onclick: () => projectDialog({ project: p }) }, "Edit")),
    overview(),
    h("h2", { class: "simplelabel" }, "Tasks"),
    tasks(),
    h("h2", { class: "simplelabel" }, "Files"),
    files(),
    h("h2", { class: "simplelabel" }, "Sessions"),
    chats(),
    h("div", { class: "projectend" }, h("button", { class: "plain small danger", onclick: remove }, "Remove this project")),
  );
}
