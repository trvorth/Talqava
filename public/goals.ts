// Goals, and the projects that serve them.
//
// A screen in a file of its own. It takes the page's building blocks from app.ts, which shows this screen in turn;
// nothing here runs until the page has started.
import { activeOrg, api, attempt, fill, go, h, libDialog, loadSpaces, state, ui } from "/app.js";
import { PROJECT_STATUS_WORDS, projectView, projectsView } from "/projects.js";
import { drawBoard, newTaskDialog, refreshTasks, tasksHead } from "/tasks.js";
import { dueWords } from "/words.js";

/** "12 of 40 customers" for a goal with a target, or "" without one. */
const goalProgress = (g) => (g.target != null ? `${g.current ?? 0} of ${g.target}${g.unit ? ` ${g.unit}` : ""}` : "");

export function drawGoals() {
  const col = ui.tasksCol;
  if (!col) return;
  const org = activeOrg();
  const all = ui.goals ?? [];
  const projects = ui.projects ?? [];
  ui.goalsShowAll ??= false;
  const shown = all.filter((g) => ui.goalsShowAll || g.status === "active");
  const sections = [[null, "The whole organization"], ...(org.groups ?? []).map((g) => [g.id, g.name])];
  const act = (fn) => attempt(async () => (await fn(), await refreshTasks(true)), col);
  const bar = (value, max, cls = "") => h("span", { class: `goalbar ${cls}`, role: "progressbar", "aria-valuenow": String(value), "aria-valuemax": String(max) }, h("i", { style: `width:${max ? Math.min(100, Math.max(0, (value / max) * 100)) : 0}%` }));
  const card = (g) => {
    const mine = projects.filter((p) => p.goal === g.id);
    const now = h("input", { type: "number", value: g.current ?? "", step: "any", "aria-label": `Where “${g.title}” stands now`, class: "goalnow" });
    now.addEventListener("change", () => act(() => api("PATCH", `goals/${g.id}`, { current: now.value === "" ? null : Number(now.value) })));
    const late = g.due && g.status === "active" && Date.parse(`${g.due}T23:59:59`) < Date.now();
    return h(
      "section",
      { class: `card goalcard st-${g.status}` },
      h("div", { class: "row" }, h("span", { class: "goalmark", "aria-hidden": "true" }, g.status === "achieved" ? "✓" : "◎"), h("b", { class: "grow goaltitle" }, g.title), g.status !== "active" ? h("span", { class: "pill" }, g.status === "achieved" ? "Achieved" : "Dropped") : null, h("button", { class: "plain small", onclick: () => goalDialog(g) }, "Edit")),
      g.target != null
        ? h("div", { class: "goalnumber" }, bar(g.current ?? 0, g.target, (g.current ?? 0) >= g.target ? "full" : ""), h("div", { class: "row" }, h("span", { class: "grow" }, h("b", {}, goalProgress(g))), g.status === "active" ? h("label", { class: "note small goalupdate" }, "Now at", now) : null))
        : null,
      h("div", { class: "row note small" }, g.due ? h("span", { class: late ? "bad" : "" }, dueWords(g.due)) : null, h("span", { class: "grow" }), h("span", {}, g.tasks.total ? `${g.tasks.done} of ${g.tasks.total} task${g.tasks.total === 1 ? "" : "s"} done` : "No tasks yet")),
      g.tasks.total ? bar(g.tasks.done, g.tasks.total, "tasks") : null,
      mine.length
        ? h(
            "div",
            { class: "goalprojects" },
            mine.map((p) =>
              h(
                "div",
                { class: `goalproject st-${p.status}` },
                h("span", { class: "grow" }, h("b", {}, `◇ ${p.title}`), h("span", { class: "note small" }, [p.leadName ? `Led by ${p.leadName}` : "No lead", p.tasks.total ? `${p.tasks.done} of ${p.tasks.total} tasks done` : "No tasks yet", p.status !== "active" ? (p.status === "done" ? "Done" : "Paused") : null].filter(Boolean).join(", "))),
                h("button", { class: "plain small", onclick: () => (((ui.taskFilter ??= { who: "", q: "", cancelled: false, plan: "" }).plan = `project:${p.id}`), (ui.tasksMode = "board"), drawBoard()) }, "Tasks"),
                h("button", { class: "plain small", onclick: () => newTaskDialog({ projectId: p.id, owner: p.lead || "" }) }, "+ Task"),
                h("button", { class: "plain small", onclick: () => go("project", p.id) }, "Open"),
              ),
            ),
          )
        : null,
      g.status === "active"
        ? h(
            "div",
            { class: "row goalactions" },
            h("button", { class: "small", onclick: () => projectDialog({ goal: g }) }, "+ Project"),
            h("button", { class: "small", onclick: () => newTaskDialog({ goal: g.id }) }, "+ Task"),
            g.tasks.total ? h("button", { class: "plain small", onclick: () => (((ui.taskFilter ??= { who: "", q: "", cancelled: false, plan: "" }).plan = `goal:${g.id}`), (ui.tasksMode = "board"), drawBoard()) }, "See its tasks") : null,
            h("span", { class: "grow" }),
            h("button", { class: "plain small", onclick: () => act(() => api("PATCH", `goals/${g.id}`, { status: "achieved" })) }, "Mark achieved"),
          )
        : h("div", { class: "row goalactions" }, h("button", { class: "plain small", onclick: () => act(() => api("PATCH", `goals/${g.id}`, { status: "active" })) }, "Make it active again")),
    );
  };
  const loose = projects.filter((p) => !p.goal);
  fill(
    col,
    tasksHead(),
    org.mission ? h("div", { class: "card goalmission" }, h("span", { class: "label" }, "Mission"), h("div", {}, org.mission)) : h("div", { class: "banner" }, "Your organization has no mission yet. ", h("button", { class: "plain link", onclick: () => go("team") }, "Write one on the Organization page"), " so every goal and task can trace back to it."),
    all.length
      ? sections.map(([gid, name]) => {
          const here = shown.filter((g) => (g.group ?? null) === gid);
          return here.length ? h("div", { class: "goalsection" }, h("h3", {}, name), h("div", { class: "goalgrid" }, here.map(card))) : null;
        })
      : h(
          "div",
          { class: "card goalempty" },
          h("b", {}, "Set your first goal"),
          h("p", { class: "note" }, "A goal is something you can measure, with a date: “40 wholesale customers by March”, “$20,000 in December sales”, “Every order delivered on time this month”. Your agents are told the goal each task serves, and leads put what moves it forward first."),
          h("button", { class: "primary", onclick: () => goalDialog() }, "+ Goal"),
        ),
    loose.length ? h("div", { class: "goalsection" }, h("h3", {}, "Projects without a goal"), h("div", { class: "goalprojects" }, loose.map((p) => h("div", { class: "goalproject" }, h("span", { class: "grow" }, h("b", {}, `◇ ${p.title}`), h("span", { class: "note small" }, p.leadName ? `Led by ${p.leadName}` : "No lead")), h("button", { class: "plain small", onclick: () => projectDialog({ project: p }) }, "Edit"))))) : null,
    all.some((g) => g.status !== "active") ? h("label", { class: "power" }, h("input", { type: "checkbox", checked: ui.goalsShowAll, onchange: (e) => ((ui.goalsShowAll = e.target.checked), drawGoals()) }), "Show achieved and dropped goals") : null,
  );
}

/** Adds a goal, or edits one (`g`). */
export async function goalDialog(g: any = null) {
  const org = activeOrg();
  const title = h("input", { value: g?.title ?? "", maxlength: 160, placeholder: "e.g. 40 wholesale customers", "aria-label": "Goal" });
  const target = h("input", { type: "number", step: "any", value: g?.target ?? "", placeholder: "e.g. 40", "aria-label": "Target" });
  const current = h("input", { type: "number", step: "any", value: g?.current ?? "", placeholder: "e.g. 12", "aria-label": "Now at" });
  const unit = h("input", { value: g?.unit ?? "", maxlength: 30, placeholder: "e.g. customers", "aria-label": "Counted in" });
  const due = h("input", { type: "date", value: g?.due ?? "", "aria-label": "By" });
  const group = h("select", { "aria-label": "For" }, h("option", { value: "" }, "The whole organization"), (org.groups ?? []).map((x) => h("option", { value: x.id, selected: g?.group === x.id }, x.name)));
  const extra = g ? h("div", { class: "row" }, h("button", { class: "small", type: "button", onclick: () => (dialogChoice = "drop") }, g.status === "dropped" ? "Make it active" : "Drop this goal"), h("button", { class: "small danger", type: "button", onclick: () => (dialogChoice = "remove") }, "Remove")) : null;
  let dialogChoice: any = null;
  const body = h("div", { class: "composeform" }, h("label", {}, "Goal", title), h("div", { class: "row" }, h("label", { class: "grow" }, "Target", target), h("label", { class: "grow" }, "Now at", current), h("label", { class: "grow" }, "Counted in", unit)), h("div", { class: "row" }, h("label", { class: "grow" }, "By", due), h("label", { class: "grow" }, "For", group)), h("p", { class: "note small" }, "Make it measurable if you can: a number to reach and a date. Agents are told the goal each task serves."), extra);
  if (extra) extra.addEventListener("click", (e) => e.target.closest("button") && body.closest("dialog")?.querySelector(".row.end button.primary")?.click());
  const got = await libDialog(g ? "Edit the goal" : "New goal", body, [[g ? "Save" : "Set the goal", () => ({ title: title.value.trim(), target: target.value === "" ? null : Number(target.value), current: current.value === "" ? null : Number(current.value), unit: unit.value.trim(), due: due.value || null, group: group.value || null }), true]]);
  if (!got) return;
  await attempt(async () => {
    if (g && dialogChoice === "remove") {
      if (!confirm(`Remove the goal “${g.title}”? Its projects and tasks stay, without it.`)) return;
      await api("DELETE", `goals/${g.id}`);
    } else if (g && dialogChoice === "drop") await api("PATCH", `goals/${g.id}`, { ...got, status: g.status === "dropped" ? "active" : "dropped" });
    else if (g) await api("PATCH", `goals/${g.id}`, got);
    else await api("POST", "goals", got);
    ui.tasksMode = "goals";
    await refreshTasks(true);
  }, ui.tasksCol);
}

/** Adds a project under a goal, or edits one. */
export async function projectDialog({ project = null, goal = null }: any = {}) {
  const org = activeOrg();
  const title = h("input", { value: project?.title ?? "", maxlength: 160, placeholder: "e.g. Wholesale outreach in the north of town", "aria-label": "Project" });
  const about = h("textarea", { rows: 3, placeholder: "What it covers (optional)", "aria-label": "About" }, project?.description ?? "");
  const forGoal = h("select", { "aria-label": "Goal" }, h("option", { value: "" }, "No goal"), (ui.goals ?? []).filter((x) => x.status === "active" || x.id === project?.goal).map((x) => h("option", { value: x.id, selected: (project?.goal ?? goal?.id) === x.id }, x.title)));
  const lead = h("select", { "aria-label": "Lead" }, h("option", { value: "" }, "No lead"), org.members.map((m) => h("option", { value: m.bot, selected: project?.lead === m.bot }, m.title)));
  const status = h("select", { "aria-label": "Status" }, (project ? ["planning", "active", "paused", "done"] : ["active", "planning"]).map((s) => h("option", { value: s, selected: (project?.status ?? "active") === s }, PROJECT_STATUS_WORDS[s])));
  const doneWhen = h("textarea", { rows: 2, placeholder: "e.g. Ten shops stock the new line and reorder once", "aria-label": "Done when" }, project?.doneWhen ?? "");
  const due = h("input", { type: "date", value: project?.due ?? "", "aria-label": "Due" });
  const got = await libDialog(project ? "Edit the project" : "New project", h("div", { class: "composeform" }, h("label", {}, "Project", title), h("label", {}, "About", about), h("label", {}, "Done when", doneWhen), h("div", { class: "row" }, h("label", { class: "grow" }, "Due", due), h("label", { class: "grow" }, "Status", status)), h("div", { class: "row" }, h("label", { class: "grow" }, "Goal", forGoal), h("label", { class: "grow" }, "Led by", lead)), h("p", { class: "note small" }, "A project is one folder for a body of work: its tasks, its chats and its own memory. Tasks in it serve its goal, and its lead is the natural owner of its tasks.")), [[project ? "Save" : "Start the project", () => ({ title: title.value.trim(), description: about.value.trim(), doneWhen: doneWhen.value.trim(), due: due.value || null, goal: forGoal.value || null, lead: lead.value || null, status: status.value }), true]]);
  if (!got) return;
  await attempt(async () => {
    const saved = project ? await api("PATCH", `projects/${project.id}`, got) : await api("POST", "projects", got);
    ui.projects = null;
    await loadSpaces().catch(() => {});
    if (state.view === "projects") return projectsView();
    if (state.view === "project") return projectView();
    if (!project && state.view !== "tasks") return go("project", saved.id);
    ui.tasksMode = "goals";
    await refreshTasks(true);
  }, ui.tasksCol ?? ui.body);
}
