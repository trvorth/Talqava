// The organization: who reports to whom, groups, and the chart views.
//
// A screen in a file of its own. It takes the page's building blocks from app.ts, which shows this screen in turn;
// nothing here runs until the page has started.
import { activeOrg, api, attempt, botStyle, fill, go, h, heroVideo, isLive, keycap, lab, libDialog, loadCrew, loadOrgs, mood, state, ui } from "/app.js";

import { chatWith } from "/sessions.js";
import { answerProposal } from "/mailbox.js";
import { loadMarket } from "/marketplace.js";
import { money } from "/words.js";

// The bots in roles: an org chart with the person at the top, departments, and
// what each bot may spend this month. Work follows the chart: a bot with
// reports hands tasks to them and gets their reports back.
/** What a role answers for: its targets, what it decides itself, and what it must take to its lead. Nothing when its file says none. */
export function governanceBox(bot) {
  const g = bot?.governance;
  if (!lab("org")) return null;
  if (!g || !(g.kpis?.length || g.decides?.length || g.escalates?.length)) return null;
  const col = (label, items) => (items?.length ? h("div", { class: "gcol" }, h("div", { class: "label" }, label), h("ul", {}, items.map((x) => h("li", {}, x)))) : null);
  return h("div", { class: "govern" }, col("Measured on", g.kpis), col("Decides itself", g.decides), col("Must escalate", g.escalates));
}


/**
 * The access graph: for each agent, and the assistant, what it may read, change, hand work to and ask, drawn from
 * the rules that decide it (powers, the chart, library and workspace access, connectors, keys, approvals, budgets).
 * Anything not shown here, the agent is refused.
 */
function orgAccessPanel(org) {
  const box = h("div", { class: "accesspanel" }, h("p", { class: "note" }, "Working out what each agent can reach…"));
  const find = h("input", { type: "search", placeholder: "Find an agent", "aria-label": "Find an agent" });
  const list = (items, none) => (items.length ? items.join(", ") : none);
  const row = (label, value, tone = "") => h("div", { class: `arow ${tone}` }, h("span", { class: "alabel" }, label), h("span", { class: "grow" }, value));
  let graphs: any[] = [];
  const draw = () => {
    const q = find.value.trim().toLowerCase();
    const shown = graphs.filter((g) => !q || `${g.agent.title} ${g.agent.department ?? ""}`.toLowerCase().includes(q));
    fill(
      cards,
      shown.map((g, i) => {
        const bot = state.crew?.bots.find((b) => b.id === g.agent.id);
        const general = g.agent.id === "@general";
        const changing = g.powers.filter((p) => p.changes).length;
        return h(
          "details",
          { class: "card acard", open: graphs.length <= 4 || (i === 0 && !q) },
          h(
            "summary",
            {},
            bot ? keycap(bot, 32, "") : h("span", { class: "sysavatar", "aria-hidden": "true" }, "T"),
            h("span", { class: "grow" }, h("b", {}, g.agent.title), g.agent.department ? h("span", { class: "note small" }, `, ${g.agent.department}`) : null),
            h("span", { class: `tag ${g.approvals === "ask" ? "ok" : "warnline"}` }, g.approvals === "ask" ? "Asks before changes" : "Runs without asking"),
          ),
          row("Can", list(g.powers.map((p) => p.words), "Only talk"), changing && g.approvals !== "ask" ? "warnline" : ""),
          row("Hands work to", list(g.tasks, "Nobody: it does its work itself")),
          g.requests.length ? row("Requests work from", list(g.requests, "")) : null,
          row("Takes decisions to", g.escalatesTo === "you" ? "You" : `The ${g.escalatesTo}`),
          row("Asks questions", g.asks ? "Anyone in the organization, up to 3 per task, never back up its own chain" : "Nobody"),
          row("Library", `${g.library.documents} document${g.library.documents === 1 ? "" : "s"}${g.library.folders.length ? ` in ${list(g.library.folders.slice(0, 6), "")}${g.library.folders.length > 6 ? ` and ${g.library.folders.length - 6} more folders` : ""}` : ""}${g.library.hidden ? `, ${g.library.hidden} hidden from it` : ""}`),
          row("Workspace pages", `Reads ${g.workspace.read}${g.workspace.changeDirectly.length ? `, changes directly: ${list(g.workspace.changeDirectly.slice(0, 5), "")}${g.workspace.changeDirectly.length > 5 ? "…" : ""}` : ", changes none directly, only suggests"}${g.workspace.hidden ? `, ${g.workspace.hidden} hidden from it` : ""}`),
          g.connectors.length ? row("Connected services", list(g.connectors, "")) : null,
          g.keys.length ? row("Keys it may use", g.keys.map((k) => `${k.name} (only sent to ${k.host})`).join(", ")) : null,
          row("Limits", [g.budget.perTask != null ? `${money(g.budget.perTask)} a task` : null, g.budget.steps != null ? `${g.budget.steps} steps` : null, g.budget.monthly != null ? `${money(g.budget.monthly)} a month` : "no monthly limit", "30 minutes a run"].filter(Boolean).join(", ")),
          general
            ? h(
                "label",
                { class: "arow pickrow" },
                h("input", {
                  type: "checkbox",
                  checked: state.config.assistantSeesGroups !== false,
                  onchange: (e) => attempt(async () => ((state.config = await api("PUT", "settings", { assistantSeesGroups: e.target.checked })), load()), box),
                }),
                h("span", {}, "The assistant may read documents and pages limited to some groups. It works for you; Private items stay hidden from it either way."),
              )
            : null,
          bot ? h("div", { class: "row" }, h("button", { class: "small", onclick: () => go("bot", bot.id) }, "Change its powers and limits")) : null,
        );
      }),
    );
  };
  const cards = h("div", { class: "acards" });
  const load = () =>
    api("GET", `orgs/${org.id}/access`)
      .then((g) => {
        graphs = g;
        fill(
          box,
          h("p", { class: "note" }, "What each agent can reach, all in one place: what it can do, who it can hand work to and ask, which documents and pages it can read or change, and its limits. Anything not listed here, the agent is refused. Change it on the agent's page, or with library and page access."),
          find,
          cards,
        );
        draw();
      })
      .catch((err) => fill(box, h("div", { class: "banner error" }, err.message)));
  find.addEventListener("input", draw);
  load();
  return box;
}

export async function teamView() {
  ui.body.className = "body";
  ui.log = null;
  ui.orgx ??= { view: "groups", sel: null, undo: [], note: "" };
  const col = h("div", { class: "orgx" });
  fill(ui.body, h("main", { class: "center wide" }, col));
  await Promise.all([loadCrew(), loadOrgs()]);
  if (state.view !== "team") return;
  ui.orgxCol = col;
  if (!state.market) loadMarket().then(() => state.view === "team" && renderOrg()).catch(() => {});
  renderOrg();
}

/** Takes a copy of the chart as it is, so the change about to be made can be undone. */
const chartSnapshot = (org) => ({ orgId: org.id, members: structuredClone(org.members), groups: structuredClone(org.groups ?? []) });

/** Makes one change to the chart: remembers how it was first (for undo), saves, and redraws. */
/** Makes a change to the chart that Undo can take back. `onUndo` restores anything else the change affected. */
async function orgChange(label, fn, onUndo?) {
  const org = activeOrg();
  const before = chartSnapshot(org);
  await attempt(async () => {
    await fn();
    ui.orgx.undo.push({ ...before, label, onUndo });
    ui.orgx.undo = ui.orgx.undo.slice(-40);
    ui.orgx.note = label;
    ui.orgx.noteUndoes = true; // a note about a change offers Undo; any other note is information only
    await loadOrgs();
    renderOrg();
  }, ui.orgxCol);
}

async function orgUndo() {
  const last = ui.orgx.undo.pop();
  if (!last) return;
  await attempt(async () => {
    await api("PUT", `orgs/${last.orgId}/chart`, { members: last.members, groups: last.groups });
    last.onUndo?.();
    ui.orgx.note = `Undone: ${last.label}`;
    await loadOrgs();
    renderOrg();
  }, ui.orgxCol);
}

// Cmd-Z (Ctrl-Z) undoes the last change on the Organization page, unless the cursor is in a text box.
document.addEventListener("keydown", (e) => {
  if (state.view !== "team" || !(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "z" || e.shiftKey) return;
  if (/^(input|textarea|select)$/i.test(document.activeElement?.tagName ?? "")) return;
  e.preventDefault();
  orgUndo();
});

function renderOrg() {
  const col = ui.orgxCol;
  if (!col || state.view !== "team") return;
  const o = ui.orgx;
  const org = activeOrg();
  const bots = state.crew?.bots ?? [];
  const byId = new Map<any, any>(bots.map((b) => [b.id, b]));
  const members = org.members.filter((m) => byId.has(m.bot));
  const groups = org.groups ?? [];
  const memberOf_ = (id) => members.find((m) => m.bot === id);
  const groupOfMember = (m) => groups.find((g) => g.name === m.department);
  const live = new Map<any, any>((state.quests ?? []).filter(isLive).map((q) => [q.bot.id, q]));
  const outside = bots.filter((b) => !members.some((m) => m.bot === b.id));
  const below = (id) => {
    const out: any[] = [];
    for (let wave = members.filter((m) => m.manager === id); wave.length; wave = members.filter((m) => m.manager && wave.some((w) => w.bot === m.manager))) out.push(...wave);
    return out;
  };
  const nameOf = (id) => (id ? (memberOf_(id)?.title ?? byId.get(id)?.name ?? id) : "you");
  const set = (bot, patch, label) => orgChange(label, () => api("PUT", `orgs/${org.id}/members`, { bot, ...patch }));
  const select = (sel, { byKey = false } = {}) => {
    o.sel = o.sel && sel && o.sel.kind === sel.kind && o.sel.id === sel.id ? null : sel;
    // Opened with the keyboard, its panel takes the focus, so every change can be made without a mouse.
    o.focusPanel = byKey && Boolean(o.sel);
    renderOrg();
  };
  /** Enter or Space presses a card, a group's heading or a row of the Add list, as it would a button. */
  const press = (fn) => (e) => (e.key === "Enter" || e.key === " ") && e.target === e.currentTarget && (e.preventDefault(), fn());

  // ----- drag and drop: a position onto a position (reports to it; with Option held, a dotted line), onto a group (joins it), onto You -----
  const drag = (payload) => ({
    draggable: "true",
    ondragstart: (e) => ((o.drag = payload), e.dataTransfer.setData("text/plain", payload.id ?? ""), (e.dataTransfer.effectAllowed = "move"), e.currentTarget.classList.add("dragging"), col.classList.add("dragging-on")),
    ondragend: (e) => ((o.drag = null), e.currentTarget.classList.remove("dragging"), col.classList.remove("dragging-on")),
  });
  const addDropped = async (d) => {
    // Something from the add bar becomes a position first, reporting to you.
    if (d.kind === "agent") return d.id;
    if (d.kind === "market") {
      await api("POST", `marketplace/${d.id}/add`);
      await loadCrew();
      state.market = null;
      return d.id;
    }
    if (d.kind === "team") {
      await api("POST", `marketplace/teams/${d.id}/add`);
      await loadCrew();
      state.market = null;
      return d.lead;
    }
    return d.id;
  };
  const dropOn = (target, e?) => {
    const d = o.drag;
    o.drag = null;
    col.classList.remove("dragging-on");
    if (!d) return;
    const dotted = e?.altKey;
    // A ready-made team is a pack: its lead goes under the position it was dropped on (or into the group, or under you),
    // and its members come with it, in one step that Undo takes back.
    if (d.kind === "team") {
      if (target.kind === "position" && dotted) return ((o.note = "A team joins with reporting lines. Drop it without Option to put it under this position."), renderOrg());
      const where = target.kind === "position" ? { under: target.id } : target.kind === "group" ? { group: target.name } : {};
      const label = `Added the ${d.name ?? "team"} ${target.kind === "position" ? `under ${nameOf(target.id)}` : target.kind === "group" ? `into ${target.name}` : "reporting to you"}`;
      return orgChange(label, async () => (await api("POST", `orgs/${org.id}/pack`, { team: d.id, ...where }), await loadCrew(), (state.market = null)));
    }
    if (target.kind === "position") {
      if (d.kind === "position" && d.id === target.id) return;
      if (d.kind === "position" && below(d.id).some((m) => m.bot === target.id)) return ((o.note = `${nameOf(d.id)} is above ${nameOf(target.id)}, so it cannot report to it.`), renderOrg());
      return orgChange(dotted ? `${nameOf(d.id)} also works with ${nameOf(target.id)}` : `${d.kind === "position" ? nameOf(d.id) : "A new position"} now reports to ${nameOf(target.id)}, in ${memberOf_(target.id)?.department ?? "its group"}`, async () => {
        const bot = await addDropped(d);
        // Dropped on someone: it reports to them and joins their group (a dotted line changes neither).
        await api("PUT", `orgs/${org.id}/members`, dotted ? { bot, also: target.id } : { bot, manager: target.id, department: memberOf_(target.id)?.department });
      });
    }
    if (target.kind === "you") return orgChange(`${d.kind === "position" ? nameOf(d.id) : "A new position"} reports to you`, async () => api("PUT", `orgs/${org.id}/members`, { bot: await addDropped(d), manager: null }));
    if (target.kind === "group") return orgChange(`${d.kind === "position" ? nameOf(d.id) : "A new position"} joins ${target.name}`, async () => api("PUT", `orgs/${org.id}/members`, { bot: await addDropped(d), department: target.name }));
  };
  const drop = (target) => ({
    ondragover: (e) => {
      if (!o.drag) return;
      e.preventDefault();
      e.stopPropagation();
      e.currentTarget.classList.add("dropover");
    },
    ondragleave: (e) => e.currentTarget.classList.remove("dropover"),
    ondrop: (e) => (e.preventDefault(), e.stopPropagation(), e.currentTarget.classList.remove("dropover"), dropOn(target, e)),
  });

  // ----- a position, as a card -----
  const card = (m, { showGroup = false, depth = 0 } = {}) => {
    const bot = byId.get(m.bot);
    const q = live.get(m.bot);
    const g = groupOfMember(m);
    const leads = g?.lead === m.bot;
    const outsideBoss = m.manager && memberOf_(m.manager)?.department !== m.department;
    return h(
      "div",
      { class: `poscard ${o.sel?.kind === "position" && o.sel.id === m.bot ? "on" : ""} ${leads ? "lead" : ""}`, style: `${botStyle(bot)}; margin-left: ${depth * 22}px`, role: "button", tabindex: "0", title: "Click to edit: who it reports to, a dotted line, its group. Or drag onto someone to report to them (hold Option while dropping for a dotted line).", "aria-label": `${m.title}, ${m.department}, reports to ${nameOf(m.manager)}. Press Enter to change it.`, "aria-expanded": String(o.sel?.kind === "position" && o.sel.id === m.bot), onclick: () => select({ kind: "position", id: m.bot }), onkeydown: press(() => select({ kind: "position", id: m.bot }, { byKey: true })), ...drag({ kind: "position", id: m.bot }), ...drop({ kind: "position", id: m.bot }) },
      keycap(bot, 30, mood(q), bot.type),
      h(
        "span",
        { class: "posmain" },
        h("b", {}, m.title, leads ? h("span", { class: "leadtag" }, "Lead") : null),
        h("span", { class: "possub" }, [bot.name !== m.title ? bot.name : null, showGroup && m.department ? m.department : null, outsideBoss || (showGroup && m.manager) ? `reports to ${nameOf(m.manager)}` : !m.manager && depth === 0 ? "reports to you" : null, m.also ? `also works with ${nameOf(m.also)}` : null].filter(Boolean).join(", ")),
      ),
      q ? h("span", { class: "pill loud" }, q.status === "waiting" ? "Needs you" : "Working") : bot.month?.state === "stopped" ? h("span", { class: "pill loud" }, "At budget") : null,
    );
  };

  // ----- the groups view: each group a frame, its lead on top and the lines inside it -----
  const groupTree = (g) => {
    const inIt = members.filter((m) => m.department === g.name);
    const roots = inIt.filter((m) => !m.manager || !inIt.some((x) => x.bot === m.manager)).sort((a, b) => Number(b.bot === g.lead) - Number(a.bot === g.lead) || a.title.localeCompare(b.title));
    const out: any[] = [];
    const walk = (m, depth) => {
      out.push(card(m, { depth }));
      for (const r of inIt.filter((x) => x.manager === m.bot).sort((a, b) => a.title.localeCompare(b.title))) walk(r, depth + 1);
    };
    roots.forEach((m) => walk(m, 0));
    return out;
  };
  /** ok, warned (80% used) or stopped (used up: its positions start no new work this month). */
  const groupState = (g) => (g.budget == null ? "ok" : (org.groupSpend?.[g.id] ?? 0) >= g.budget ? "stopped" : (org.groupSpend?.[g.id] ?? 0) >= g.budget * 0.8 ? "warned" : "ok");
  const frame = (g) => {
    const inIt = members.filter((m) => m.department === g.name);
    const spend = org.groupSpend?.[g.id] ?? 0;
    const st = groupState(g);
    return h(
      "section",
      { class: `groupframe ${o.sel?.kind === "group" && o.sel.id === g.id ? "on" : ""} ${st}`, ...drop({ kind: "group", name: g.name }) },
      h(
        "header",
        { role: "button", tabindex: "0", title: "Click to edit the group", "aria-label": `The ${g.name} group, ${inIt.length} position${inIt.length === 1 ? "" : "s"}. Press Enter to change it.`, "aria-expanded": String(o.sel?.kind === "group" && o.sel.id === g.id), onclick: () => select({ kind: "group", id: g.id }), onkeydown: press(() => select({ kind: "group", id: g.id }, { byKey: true })) },
        h("div", { class: "grow" }, h("h2", {}, g.name), h("div", { class: "note small" }, [`${inIt.length} position${inIt.length === 1 ? "" : "s"}`, g.lead ? `led by ${nameOf(g.lead)}` : "no lead yet", g.budget != null ? `${money(spend)} of ${money(g.budget)} this month${st === "stopped" ? ", used up" : ""}` : spend >= 0.01 ? `${money(spend)} this month` : null].filter(Boolean).join(", ")), g.goal ? h("div", { class: "groupgoal" }, g.goal) : null),
        inIt.length ? h("button", { class: "plain small", title: "Its lead shares the work out and brings back one result", onclick: (e) => (e.stopPropagation(), (state.selectedTeam = g.lead ?? inIt[0].bot), go("home")) }, "Give a task") : null,
      ),
      h("div", { class: "groupbody" }, inIt.length ? groupTree(g) : h("p", { class: "note small dropnote" }, "Drag positions here.")),
    );
  };
  const youBar = () => {
    const direct = members.filter((m) => !m.manager).length;
    return h(
      "section",
      { class: "youbar", ...drop({ kind: "you" }) },
      h("span", { class: "youmark", "aria-hidden": "true" }, "You"),
      h("div", { class: "grow" }, h("b", {}, "You, the owner"), h("div", { class: "note small" }, `${direct} position${direct === 1 ? "" : "s"} report${direct === 1 ? "s" : ""} to you directly. Drop a position here to have it report to you.`)),
    );
  };
  const groupsView = () => h("div", { class: "orgboard" }, youBar(), h("div", { class: "frames" }, groups.map(frame), h("button", { class: "groupframe newgroup", onclick: () => newGroup() }, h("span", { class: "plus", "aria-hidden": "true" }, "+"), h("b", {}, "New group"), h("span", { class: "note small" }, "A team or department, with a lead"))));

  // ----- the chart view: the whole tree, from you -----
  const chartView = () => {
    const branch = (m) => h("li", {}, card(m, { showGroup: true }), ((kids) => (kids.length ? h("ul", {}, kids.map(branch)) : null))(members.filter((x) => x.manager === m.bot).sort((a, b) => a.title.localeCompare(b.title))));
    const tops = members.filter((m) => !m.manager).sort((a, b) => a.department.localeCompare(b.department) || a.title.localeCompare(b.title));
    return h("div", { class: "treewrap" }, h("ul", { class: "tree" }, h("li", {}, h("div", { class: "poscard you", ...drop({ kind: "you" }) }, h("span", { class: "youmark", "aria-hidden": "true" }, "You"), h("span", { class: "posmain" }, h("b", {}, "You"), h("span", { class: "possub" }, "the owner"))), tops.length ? h("ul", {}, tops.map(branch)) : null)));
  };

  // ----- the list view: one row per position, every field editable in place -----
  const listView = () =>
    h(
      "div",
      { class: "poslist" },
      h("div", { class: "posrow head" }, h("span", {}, "Position"), h("span", {}, "Group"), h("span", {}, "Reports to"), h("span", {}, "Also works with"), h("span", {}, "Budget")),
      [...members]
        .sort((a, b) => a.department.localeCompare(b.department) || a.title.localeCompare(b.title))
        .map((m) => {
          const bot = byId.get(m.bot);
          const above = new Set<any>([m.bot, ...below(m.bot).map((x) => x.bot)]);
          return h(
            "div",
            { class: "posrow" },
            h("button", { class: "plain poslink", onclick: () => select({ kind: "position", id: m.bot }) }, keycap(bot, 22, "", bot.type), h("span", {}, h("b", {}, m.title), bot.name !== m.title ? h("span", { class: "note small" }, `, ${bot.name}`) : null)),
            h("select", { "aria-label": `${m.title}'s group`, onchange: (e) => set(m.bot, { department: e.target.value }, `${m.title} joins ${e.target.value}`) }, groups.map((g) => h("option", { value: g.name, selected: g.name === m.department }, g.name))),
            h("select", { "aria-label": `Who ${m.title} reports to`, onchange: (e) => set(m.bot, { manager: e.target.value || null }, `${m.title} reports to ${nameOf(e.target.value || null)}`) }, h("option", { value: "", selected: !m.manager }, "You"), members.filter((x) => !above.has(x.bot)).map((x) => h("option", { value: x.bot, selected: x.bot === m.manager }, x.title))),
            h("select", { "aria-label": `Who ${m.title} also works with`, onchange: (e) => set(m.bot, { also: e.target.value || null }, e.target.value ? `${m.title} also works with ${nameOf(e.target.value)}` : `${m.title} has no dotted line`) }, h("option", { value: "", selected: !m.also }, "Nobody"), members.filter((x) => x.bot !== m.bot && x.bot !== m.manager).map((x) => h("option", { value: x.bot, selected: x.bot === m.also }, x.title))),
            h("span", { class: "mono small" }, bot.month?.limit != null ? `${money(bot.month.spent ?? 0)} / ${money(bot.month.limit)}` : "no limit"),
          );
        }),
    );

  // ----- the side panel: what is selected, every field editable -----
  const positionPanel = (m) => {
    const bot = byId.get(m.bot);
    const above = new Set<any>([m.bot, ...below(m.bot).map((x) => x.bot)]);
    const g = groupOfMember(m);
    const canHand = [...below(m.bot), ...members.filter((x) => x.also === m.bot)];
    const mine = new Set<any>(canHand.map((x) => x.bot));
    const canRequest = members.filter((x) => x.bot !== m.bot && !mine.has(x.bot) && x.department !== m.department && groups.find((gg) => gg.name === x.department)?.lead === x.bot);
    // Repeating work this position does. It stays with the position when a different agent fills it.
    const routinesBox = h("div", { class: "panelrules" }, h("div", { class: "label" }, "Automations"));
    api("GET", "jobs")
      .then((all) => {
        const mine = all.filter((j) => j.owner === m.bot);
        if (!routinesBox.isConnected) return;
        routinesBox.append(
          ...(mine.length ? mine.map((j) => h("p", {}, h("b", {}, j.name), `, ${j.plain}${j.enabled ? "" : ", paused"}`)) : [h("p", { class: "note small" }, "No repeating work yet.")]),
          h("div", { class: "row" }, h("button", { class: "plain small", onclick: () => ((ui.routineFor = m.bot), go("jobs")) }, "+ Automation"), mine.length ? h("button", { class: "plain small", onclick: () => go("jobs") }, "See all automations") : null),
        );
      })
      .catch(() => {});
    const title = h("input", { value: m.title, maxlength: 50, "aria-label": "Title" });
    const resp = h("textarea", { rows: 3, maxlength: 400, placeholder: "What this position is responsible for, in a sentence or two. The agent is told.", "aria-label": "Responsibilities" }, m.responsibilities ?? "");
    const saveText = () => {
      const patch: any = {};
      if (title.value.trim() && title.value.trim() !== m.title) patch.title = title.value.trim();
      if (resp.value.trim() !== (m.responsibilities ?? "")) patch.responsibilities = resp.value.trim();
      if (Object.keys(patch).length) set(m.bot, patch, `Changed ${m.title}`);
    };
    title.addEventListener("change", saveText);
    resp.addEventListener("change", saveText);
    const marketBots = (state.market ?? []).filter((b) => !byId.has(b.id));
    const swap = h(
      "select",
      { "aria-label": "Put another agent in this position" },
      h("option", { value: "" }, "Put another agent in this position…"),
      outside.length ? h("optgroup", { label: "Your agents not on the chart" }, outside.map((b) => h("option", { value: `own:${b.id}` }, b.name))) : null,
      marketBots.length ? h("optgroup", { label: "From the marketplace" }, marketBots.map((b) => h("option", { value: `market:${b.id}` }, `${b.name}, ${b.listing.category}`))) : null,
    );
    swap.addEventListener("change", () => {
      const [kind, id] = swap.value.split(":");
      if (!id) return;
      orgChange(`${byId.get(id)?.name ?? "Another agent"} took the ${m.title} position`, async () => {
        if (kind === "market") {
          await api("POST", `marketplace/${id}/add`);
          await loadCrew();
          state.market = null;
          // Adding an agent puts it on the chart; it is taken off again so it can step into this position.
          await api("DELETE", `orgs/${org.id}/members/${id}`).catch(() => {});
        }
        await api("POST", `orgs/${org.id}/members/${m.bot}/agent`, { to: id });
        o.sel = { kind: "position", id };
      });
    });
    return [
      h("div", { class: "panelhead", style: botStyle(bot) }, keycap(bot, 44, mood(live.get(m.bot)), bot.type), h("div", { class: "grow" }, h("b", {}, m.title), h("div", { class: "note small" }, `Filled by ${bot.name}`)), h("button", { class: "plain small", "aria-label": "Close", onclick: () => select(null) }, "✕")),
      h("label", {}, "Title", title),
      h("label", {}, "Responsible for", resp),
      h("label", {}, "Group", h("select", { onchange: (e) => set(m.bot, { department: e.target.value }, `${m.title} joins ${e.target.value}`) }, groups.map((gg) => h("option", { value: gg.name, selected: gg.name === m.department }, gg.name)))),
      h("label", {}, "Reports to", h("select", { onchange: (e) => set(m.bot, { manager: e.target.value || null }, `${m.title} reports to ${nameOf(e.target.value || null)}`) }, h("option", { value: "", selected: !m.manager }, "You"), members.filter((x) => !above.has(x.bot)).map((x) => h("option", { value: x.bot, selected: x.bot === m.manager }, x.title)))),
      h("label", {}, "Dotted line: also works with", h("select", { onchange: (e) => set(m.bot, { also: e.target.value || null }, e.target.value ? `${m.title} also works with ${nameOf(e.target.value)}` : `${m.title} has no dotted line`) }, h("option", { value: "", selected: !m.also }, "Nobody"), members.filter((x) => x.bot !== m.bot && x.bot !== m.manager).map((x) => h("option", { value: x.bot, selected: x.bot === m.also }, x.title)))),
      h("p", { class: "note small" }, "A dotted line is a second working relationship, for example a marketer who also works with Sales. It changes neither who this position reports to nor its group."),
      h("div", { class: "panelrules" }, h("div", { class: "label" }, "How work moves for this position"), h("p", {}, canHand.length ? `Can hand work to: ${canHand.map((x) => x.title).join(", ")}.` : "Hands no work out: nobody is below it."), canRequest.length ? h("p", {}, `Can request work from: ${canRequest.map((x) => x.title).join(", ")}.`) : null, h("p", {}, m.manager ? `Takes decisions up to: ${nameOf(m.manager)}.` : "Takes decisions up to: you."), g?.lead === m.bot ? h("p", {}, `Leads ${g.name}: work for the group comes here first.`) : null),
      h("div", { class: "panelline" }, h("span", { class: "grow" }, "Monthly budget"), h("b", {}, bot.month?.limit != null ? `${money(bot.month.spent ?? 0)} of ${money(bot.month.limit)}` : "No limit"), h("button", { class: "plain small", onclick: () => go("bot", bot.id) }, "Change")),
      h("div", { class: "panelline" }, h("span", { class: "grow" }, "Model"), h("b", {}, bot.model ? bot.model.split("/").pop() : "Your main model"), h("button", { class: "plain small", onclick: () => go("bot", bot.id) }, "Change")),
      swap,
      routinesBox,
      h("div", { class: "row wrap" }, h("button", { class: "primary small", onclick: () => ((state.selectedTeam = members.some((x) => x.manager === m.bot) ? m.bot : null), (state.selectedBot = m.bot), go("home")) }, "Give a task"), h("button", { class: "small", onclick: () => chatWith(bot) }, "Chat"), h("button", { class: "plain small danger", onclick: () => confirm(`Take ${m.title} off the chart?\n\nAnyone reporting to it moves up to ${nameOf(m.manager)}. ${bot.name} stays on your team and can be added back. You can undo this.`) && orgChange(`Took ${m.title} off the chart`, async () => (await api("DELETE", `orgs/${org.id}/members/${m.bot}`), (o.sel = null))) }, "Take off the chart")),
    ];
  };
  const groupPanel = (g) => {
    const inIt = members.filter((m) => m.department === g.name);
    const name = h("input", { value: g.name, maxlength: 30, "aria-label": "Group name" });
    const goal = h("textarea", { rows: 2, maxlength: 300, placeholder: "What this group is for, in a sentence. Its positions are told.", "aria-label": "Goal" }, g.goal ?? "");
    const budget = h("input", { type: "number", min: "0", step: "5", value: g.budget ?? "", placeholder: "No limit", "aria-label": "Monthly budget in dollars" });
    const patch = (body, label) => orgChange(label, () => api("PATCH", `orgs/${org.id}/groups/${g.id}`, body));
    name.addEventListener("change", () => name.value.trim() && name.value.trim() !== g.name && patch({ name: name.value.trim() }, `Renamed ${g.name} to ${name.value.trim()}`));
    goal.addEventListener("change", () => patch({ goal: goal.value.trim() }, `Changed ${g.name}'s purpose`));
    budget.addEventListener("change", () => patch({ budget: budget.value === "" ? null : Number(budget.value) }, `Changed ${g.name}'s budget`));
    // The group's model: the team's model, one of the backups, or one typed in. Agents with a model of their own keep it.
    const known = [...new Set<any>([state.config.model, ...(state.config.backups ?? []), g.model].filter(Boolean))];
    const groupModel = h(
      "select",
      { "aria-label": "Group's model", onchange: (e) => patch({ model: e.target.value === state.config.model ? null : e.target.value }, e.target.value === state.config.model ? `${g.name} uses the team's model` : `${g.name} uses ${e.target.value.split("/").pop()}`) },
      known.map((ref) => h("option", { value: ref, selected: (g.model ?? state.config.model) === ref }, ref === state.config.model ? `The team's model (${ref.split("/").pop()})` : ref.split("/").pop())),
    );
    const others = groups.filter((x) => x.id !== g.id);
    const moveTo = h("select", { "aria-label": "Move its positions to" }, others.map((x) => h("option", { value: x.id }, x.name)));
    return [
      h("div", { class: "panelhead" }, h("span", { class: "groupmark", "aria-hidden": "true" }, g.name.slice(0, 1).toUpperCase()), h("div", { class: "grow" }, h("b", {}, g.name), h("div", { class: "note small" }, `${inIt.length} position${inIt.length === 1 ? "" : "s"}`)), h("button", { class: "plain small", "aria-label": "Close", onclick: () => select(null) }, "✕")),
      h("label", {}, "Name", name),
      h("label", {}, "Lead", h("select", { onchange: (e) => patch({ lead: e.target.value || null }, e.target.value ? `${nameOf(e.target.value)} leads ${g.name}` : `${g.name} has no lead`) }, h("option", { value: "", selected: !g.lead }, "Nobody yet"), members.map((m) => h("option", { value: m.bot, selected: m.bot === g.lead }, `${m.title}${m.department !== g.name ? ` (moves here)` : ""}`)))),
      h("p", { class: "note small" }, g.leadChosen ? "You chose this lead." : "Picked from the chart: the position at the top of the group. Choose one to keep it."),
      h("label", {}, "Purpose", goal),
      h("label", {}, "Model for its positions", groupModel),
      h("p", { class: "note small" }, "For example, a strong model for leadership and a cheaper one for a whole department. An agent with a model of its own keeps it. Add more choices as backup models under Connections → AI models."),
      h("label", {}, "Monthly budget, all its positions together ($)", budget),
      h("p", { class: `note small ${groupState(g) === "stopped" ? "loudnote" : ""}` }, [
        `Spent this month: ${money(org.groupSpend?.[g.id] ?? 0)}.`,
        groupState(g) === "stopped" ? " Used up: its positions start no new work until you raise it or the month turns." : groupState(g) === "warned" ? " Over 80% used." : "",
        " Work counts towards the group its agent was in when the task started.",
      ].join("")),
      h("div", { class: "row wrap" }, inIt.length ? h("button", { class: "primary small", onclick: () => ((state.selectedTeam = g.lead ?? inIt[0].bot), (state.selectedBot = g.lead ?? inIt[0].bot), go("home")) }, "Give this group a task") : null),
      h(
        "div",
        { class: "panelline danger-zone" },
        inIt.length && others.length ? [h("span", { class: "grow note small" }, "Remove the group, moving its positions to"), moveTo] : h("span", { class: "grow note small" }, inIt.length ? "A group with positions can be removed once there is another group to move them to." : "Remove this empty group."),
        h("button", { class: "plain small danger", disabled: inIt.length > 0 && !others.length, onclick: () => confirm(`Remove the group ${g.name}?${inIt.length ? ` Its ${inIt.length} position${inIt.length === 1 ? "" : "s"} move to ${others.find((x) => x.id === moveTo.value)?.name}.` : ""} You can undo this.`) && orgChange(`Removed the group ${g.name}`, async () => (await api("DELETE", `orgs/${org.id}/groups/${g.id}${inIt.length ? `?moveTo=${encodeURIComponent(moveTo.value)}` : ""}`), (o.sel = null))) }, "Remove"),
      ),
    ];
  };
  const panel = () => {
    if (o.sel?.kind === "position") {
      const m = memberOf_(o.sel.id);
      return m ? h("aside", { class: "orgpanel2", tabindex: "-1", "aria-label": `Change the position ${m.title}` }, positionPanel(m)) : null;
    }
    if (o.sel?.kind === "group") {
      const g = groups.find((x) => x.id === o.sel.id);
      return g ? h("aside", { class: "orgpanel2", tabindex: "-1", "aria-label": `Change the group ${g.name}` }, groupPanel(g)) : null;
    }
    return null;
  };

  // ----- the add bar: blank positions, the person's agents, the marketplace, ready-made teams, new groups -----
  const addFind = h("input", { type: "search", placeholder: "Find a role or a team", value: o.find ?? "", "aria-label": "Find a role or a team" });
  const addList = h("div", { class: "addlist" });
  const drawAdd = () => {
    const needle = addFind.value.trim().toLowerCase();
    o.find = addFind.value;
    const match = (t) => !needle || t.toLowerCase().includes(needle);
    const item = (bot, payload, sub) => h("div", { class: "additem", style: botStyle(bot), ...drag(payload), role: "button", tabindex: "0", title: "Drag onto the chart, or click to add it reporting to you", "aria-label": `Add ${bot.name} to the chart, reporting to you`, onclick: () => ((o.drag = payload), dropOn({ kind: "you" })), onkeydown: press(() => ((o.drag = payload), dropOn({ kind: "you" }))) }, keycap(bot, 24, "", bot.type), h("span", { class: "posmain" }, h("b", {}, bot.name), h("span", { class: "possub" }, sub)));
    const teams = (state.marketTeams ?? []).filter((t) => match(`${t.name} ${t.summary}`));
    const market = (state.market ?? []).filter((b) => !byId.has(b.id) && match(`${b.name} ${b.listing.category} ${b.listing.summary}`));
    const marketById = new Map<any, any>((state.market ?? []).map((b) => [b.id, b]));
    fill(
      addList,
      outside.filter((b) => match(`${b.name} ${b.group}`)).length ? [h("div", { class: "label" }, "Your agents, not on the chart"), outside.filter((b) => match(`${b.name} ${b.group}`)).map((b) => item(b, { kind: "agent", id: b.id }, b.group))] : null,
      teams.length
        ? [
            h("div", { class: "label" }, "Ready-made teams"),
            teams.map((t) => {
              const lead = marketById.get(t.bots[0]);
              return h("div", { class: "additem team", ...drag({ kind: "team", id: t.id, lead: t.bots[0], name: t.name }), role: "button", tabindex: "0", title: "Drag onto the position it should report to, or into a group, or click to add it under you", "aria-label": `Add the ${t.name} to the chart, under you`, onclick: () => ((o.drag = { kind: "team", id: t.id, lead: t.bots[0], name: t.name }), dropOn({ kind: "you" })), onkeydown: press(() => ((o.drag = { kind: "team", id: t.id, lead: t.bots[0], name: t.name }), dropOn({ kind: "you" }))) }, lead ? keycap(lead, 24, "", lead.type) : null, h("span", { class: "posmain" }, h("b", {}, t.name), h("span", { class: "possub" }, `${t.bots.length} positions, led by ${lead?.name ?? "its lead"}`)));
            }),
          ]
        : null,
      market.length ? [h("div", { class: "label" }, needle ? "From the marketplace" : "From the marketplace (search for more)"), market.slice(0, needle ? 30 : 10).map((b) => item(b, { kind: "market", id: b.id }, b.listing.category))] : null,
      !state.market ? h("p", { class: "note small" }, "Loading the marketplace…") : null,
    );
  };
  addFind.addEventListener("input", drawAdd);
  drawAdd();

  // ----- what it costs, and what needs fixing -----
  const limits = members.map((m) => byId.get(m.bot)?.month?.limit).filter((x) => x != null);
  const unlimited = members.length - limits.length;
  const problems = [
    ...groups.filter((g) => !g.lead && members.some((m) => m.department === g.name)).map((g) => [`${g.name} has no lead, so requests from other groups have nowhere to go.`, "Choose a lead", () => select({ kind: "group", id: g.id })]),
    ...members.filter((m) => !groups.some((g) => g.name === m.department)).map((m) => [`${m.title} is not in a group.`, "Choose a group", () => select({ kind: "position", id: m.bot })]),
  ];

  // ----- suggested positions: proposals from the mission, each accepted or skipped by the owner -----
  const suggestNow = async (mission?) => {
    o.suggesting = true;
    o.suggestOpen = true;
    renderOrg();
    try {
      if (mission !== undefined && mission.trim() !== (org.mission ?? "")) {
        await api("PATCH", `orgs/${org.id}`, { mission: mission.trim() });
        await loadOrgs();
      }
      o.suggest = await api("POST", `orgs/${org.id}/suggest`, { mission: mission ?? org.mission });
      o.suggestFor = org.id;
    } catch (err) {
      o.suggest = { error: (err as Error).message, positions: [] };
    }
    o.suggesting = false;
    renderOrg();
  };
  const accept = (p) => {
    const at = o.suggest.positions.indexOf(p);
    return orgChange(
      `Added ${p.title}${p.reportsTo ? `, reporting to ${nameOf(p.reportsTo)}` : ""}`,
      async () => {
        await api("POST", `orgs/${org.id}/accept`, { bot: p.bot, group: p.group, reportsTo: p.reportsTo });
        await loadCrew();
        o.suggest.positions = o.suggest.positions.filter((x) => x !== p);
      },
      // Undoing it puts the suggestion back where it was in the list.
      () => o.suggest && !o.suggest.positions.includes(p) && o.suggest.positions.splice(Math.max(0, at), 0, p),
    );
  };
  const skip = (p) => ((o.suggest.positions = o.suggest.positions.filter((x) => x !== p)), renderOrg());
  const suggestions = () => {
    if (!o.suggestOpen || o.suggestFor !== org.id && !o.suggesting) return null;
    const sg = o.suggest;
    const market = new Map<any, any>((state.market ?? []).map((b) => [b.id, b]));
    return h(
      "section",
      { class: "suggestbox" },
      h("div", { class: "row" }, h("b", { class: "grow" }, "Suggested positions"), h("button", { class: "plain small", "aria-label": "Close suggestions", onclick: () => ((o.suggestOpen = false), renderOrg()) }, "✕")),
      o.suggesting
        ? h("p", { class: "note" }, h("i", { class: "dot", "aria-hidden": "true" }), " Reading your mission and the roles available…")
        : sg?.error
          ? h("div", { class: "banner error" }, sg.error)
          : [
              sg?.intro ? h("p", { class: "note" }, sg.intro) : null,
              sg?.positions?.length
                ? [
                    h(
                      "div",
                      { class: "suggestlist" },
                      sg.positions.map((p) => {
                        const bot = market.get(p.bot) ?? byId.get(p.bot);
                        return h(
                          "div",
                          { class: "suggestcard", style: bot ? botStyle(bot) : "" },
                          bot ? keycap(bot, 30, "", bot.type) : null,
                          h("span", { class: "posmain" }, h("b", {}, p.title), h("span", { class: "possub" }, [p.group, p.reportsTo ? `reports to ${sg.positions.find((x) => x.bot === p.reportsTo)?.title ?? nameOf(p.reportsTo)}` : "reports to you"].join(", ")), h("span", { class: "suggestwhy" }, p.why)),
                          h("div", { class: "suggestacts" }, h("button", { class: "primary small", onclick: () => accept(p) }, "Accept"), h("button", { class: "plain small", onclick: () => skip(p) }, "Skip")),
                        );
                      }),
                    ),
                    h("div", { class: "row" }, h("span", { class: "note small grow" }, `${sg.source === "model" ? `Suggested by your model${sg.cost ? ` for ${money(sg.cost)}` : ""}` : "Matched to the words in your mission"}. Nothing is added until you accept it.`), h("button", { class: "small", onclick: () => suggestNow() }, "Suggest others")),
                  ]
                : h("p", { class: "note" }, "That's every suggestion. Add more from the left whenever you need them."),
            ],
    );
  };
  // An empty organization: only the owner. The mission comes first, then positions, one at a time, by the owner's choice.
  const startPanel = () => {
    const mission = h("input", { value: org.mission ?? "", maxlength: 300, placeholder: "e.g. We sell handmade furniture online and deliver across the UK.", "aria-label": "Mission" });
    mission.addEventListener("keydown", (e) => e.key === "Enter" && mission.value.trim() && suggestNow(mission.value));
    return h(
      "section",
      { class: "startpanel hero", ...drop({ kind: "you" }) },
      heroVideo(),
      h("div", { class: "startyou" }, h("span", { class: "youmark", "aria-hidden": "true" }, "You"), h("div", {}, h("b", {}, "Right now it's just you."), h("p", { class: "note" }, "Build your organization one position at a time. Nothing is added unless you choose it."))),
      h("div", { class: "startstep" }, h("span", { class: "wiznum" }, "1"), h("div", { class: "grow" }, h("b", {}, "What is your organization for?"), h("p", { class: "note small" }, "One sentence. Every agent is told it, and it shapes the suggestions."), h("div", { class: "row" }, mission, h("button", { class: "primary", onclick: () => (mission.value.trim() ? suggestNow(mission.value) : mission.focus()) }, "Suggest positions")))),
      h("div", { class: "startstep" }, h("span", { class: "wiznum" }, "2"), h("div", { class: "grow" }, h("b", {}, "Add positions your way"), h("ul", { class: "startways" }, h("li", {}, "Accept or skip the suggestions"), h("li", {}, "Drag a role or a ready-made team from the left onto this panel"), h("li", {}, h("span", {}, "Or "), h("button", { class: "plain link", onclick: () => orgSettings() }, "copy an example"), h("span", {}, ", then make it yours"))))),
    );
  };

  const proposals = () =>
    org.proposals?.length
      ? h(
          "section",
          { class: "suggestbox proposalbox" },
          h("b", {}, `${org.proposals.length === 1 ? "A position your agents propose" : `${org.proposals.length} positions your agents propose`}`),
          h(
            "div",
            { class: "suggestlist" },
            org.proposals.map((p) => {
              const bot = (state.market ?? []).find((b) => b.id === p.bot) ?? byId.get(p.bot);
              const box = h(
                "div",
                { class: "suggestcard", style: bot ? botStyle(bot) : "" },
                bot ? keycap(bot, 30, "", bot.type) : null,
                h("span", { class: "posmain" }, h("b", {}, p.title), h("span", { class: "possub" }, `${p.group}, reports to ${p.reportsTo ? nameOf(p.reportsTo) : "you"}, proposed by ${nameOf(p.by)}`), h("span", { class: "suggestwhy" }, p.why)),
                h("div", { class: "suggestacts" }, h("button", { class: "primary small", onclick: () => answerProposal(org, p, "approve", box).then(renderOrg) }, "Approve"), h("button", { class: "plain small", onclick: () => answerProposal(org, p, "decline", box).then(renderOrg) }, "Decline")),
              );
              return box;
            }),
          ),
        )
      : null;

  const side = panel();
  // One view to begin with: the groups. The chart, the list, access and the organization's memory are set aside.
  const views = lab("chart") ? [["groups", "Groups"], ["chart", "Chart"], ["list", "List"], ["access", "Access"], ["memory", "Memory"]] : [["groups", "Groups"]];
  if (!views.some(([id]) => id === o.view)) o.view = "groups";
  fill(
    col,
    h(
      "div",
      { class: "orghead" },
      h("div", { class: "grow" }, h("p", { class: "note small personcrumb" }, h("button", { class: "plain link", onclick: () => go("people") }, "Your team"), " › Who reports to whom"), h("div", { class: "row" }, h("h1", {}, org.name), state.orgs.orgs.length > 1 ? h("select", { class: "orgpick", "aria-label": "Organization", onchange: (e) => attempt(async () => (await api("PATCH", `orgs/${e.target.value}`, { active: true }), await loadOrgs(), (o.sel = null), (o.undo = []), renderOrg()), col) }, state.orgs.orgs.map((x) => h("option", { value: x.id, selected: x.id === org.id }, x.name))) : null), h("p", { class: "lead" }, org.mission || "Add your mission under Settings: every agent is told it.")),
      h("button", { class: "small", onclick: () => orgSettings() }, "Settings"),
    ),
    h(
      "div",
      { class: "orgstrip" },
      h("span", {}, h("b", {}, String(members.length)), ` position${members.length === 1 ? "" : "s"}`),
      h("span", {}, h("b", {}, String(groups.length)), ` group${groups.length === 1 ? "" : "s"}`),
      h("span", { title: "The monthly budgets set for each agent, added up" }, limits.length ? [h("b", {}, money(limits.reduce((a, b) => a + b, 0))), " a month at most"] : "No monthly limits set", unlimited && limits.length ? h("span", { class: "note small" }, ` (+${unlimited} without a limit)`) : null),
      h("span", { class: "grow" }),
      views.length < 2 ? null : h("div", { class: "viewswitch", role: "group", "aria-label": "View" }, views.map(([id, label]) => h("button", { class: o.view === id ? "on" : "", "aria-pressed": String(o.view === id), onclick: () => ((o.view = id), renderOrg()) }, label))),
      members.length ? h("button", { class: "small", title: "Positions that would help your mission, to accept or skip", onclick: () => (org.mission ? suggestNow() : orgSettings()) }, "Suggest positions") : null,
      h("button", { class: "small", disabled: !o.undo.length, title: o.undo.length ? `Undo: ${o.undo.at(-1).label} (Cmd-Z)` : "Nothing to undo", onclick: () => orgUndo() }, "Undo"),
      h("button", { class: "plain small", title: "Every change is recorded in the activity log", onclick: () => ((ui.audit = { kind: "organization", actor: "", since: "30", q: "" }), go("audit")) }, "History"),
    ),
    // Always there, so screen readers announce each change as it is made.
    h("div", { class: o.note ? "banner" : "", role: "status", "aria-live": "polite" }, o.note ? [o.note, o.undo.length && o.noteUndoes ? h("button", { class: "plain small", onclick: () => orgUndo() }, "Undo") : null] : null),
    problems.length ? h("div", { class: "orgproblems" }, problems.map(([text, fix, fn]) => h("div", { class: "orgproblem" }, h("span", { class: "grow" }, text), h("button", { class: "small", onclick: fn }, fix)))) : null,
    o.view === "access"
      ? orgAccessPanel(org)
      : o.view === "memory"
      ? orgMemoryPanel(org, groups)
      : h(
          "div",
          { class: `orgwork ${side ? "withpanel" : ""}` },
          h("aside", { class: "addbar" }, h("div", { class: "row" }, h("b", { class: "grow" }, "Add"), h("button", { class: "small", onclick: () => newGroup() }, "+ Group")), addFind, h("p", { class: "note small" }, "Drag onto a position to report to it, onto a group to join it, or onto You. Click a position on the chart to change its reporting line or add a dotted line."), addList),
          h("div", { class: "orgcanvas" }, proposals(), suggestions(), members.length ? (o.view === "chart" ? chartView() : o.view === "list" ? listView() : groupsView()) : startPanel()),
          side,
        ),
  );
  o.note = "";
  o.noteUndoes = false;
  // Opened from the keyboard: the panel takes the focus, so its fields are the next thing reached.
  if (o.focusPanel) {
    o.focusPanel = false;
    col.querySelector(".orgpanel2")?.focus();
  }

  // ----- dialogs -----
  async function newGroup() {
    const name = h("input", { placeholder: "e.g. Sales, Customer care, Product", maxlength: 30, "aria-label": "Group name" });
    const lead = h("select", { "aria-label": "Lead" }, h("option", { value: "" }, "Choose later"), members.map((m) => h("option", { value: m.bot }, m.title)));
    const goal = h("input", { placeholder: "What it is for (optional)", maxlength: 300, "aria-label": "Purpose" });
    const got = await libDialog("New group", h("div", { class: "composeform" }, h("label", {}, "Name", name), h("label", {}, "Lead", lead), goal, h("p", { class: "note small" }, "The lead moves into the group. Drag other positions in afterwards.")), [["Create", () => ({ name: name.value.trim(), lead: lead.value, goal: goal.value.trim() }), true]]);
    if (!got?.name) return;
    orgChange(`Made the group ${got.name}`, () => api("POST", `orgs/${org.id}/groups`, { name: got.name, lead: got.lead || undefined, goal: got.goal || undefined }));
  }
  async function orgSettings() {
    const name = h("input", { value: org.name, maxlength: 50, "aria-label": "Name" });
    const mission = h("input", { value: org.mission, maxlength: 300, placeholder: "What it is for, in a sentence", "aria-label": "Mission" });
    const philosophy = h("textarea", { rows: 3, maxlength: 1200, placeholder: "How you run it, in your own words (optional). Every agent is told.", "aria-label": "How you run it" }, org.philosophy ?? "");
    const limit = h("input", { type: "number", min: "0", value: org.approvalLimit ?? "", placeholder: "Every commitment", "aria-label": "Approval limit" });
    const structures = state.orgs.structures ?? [];
    const industries = state.orgs.industries ?? [];
    const exIndustry = h("select", { "aria-label": "Kind of business" }, industries.map((i) => h("option", { value: i.id, selected: i.id === org.industry }, i.name)));
    const exStructure = h("select", { "aria-label": "Example" }, structures.filter((s) => s.id !== "custom").map((s) => h("option", { value: s.id, selected: s.id === org.structure }, `${s.name}: ${s.summary}`)));
    const body = h(
      "div",
      { class: "composeform" },
      h("label", {}, "Name", name),
      h("label", {}, "Mission", mission),
      lab("org") ? philosophy : null,
      h("label", {}, "Commitments above this many dollars need your approval", limit),
      lab("org") ? h("div", { class: "label", style: "margin-top: 10px" }, "Copy an example") : null,
      !lab("org") ? null : h("p", { class: "note small" }, "Adds the example's positions you don't have yet, with its lines. Nothing you have is removed or moved. Afterwards, work follows the lines on your chart, whichever example you used: an agent hands work to the positions below it or on a dotted line to it, requests work from other groups' leads, and can ask anyone a question."),
      !lab("org") ? null : h("div", { class: "row wrap" }, exIndustry, exStructure, h("button", { class: "small", onclick: () => (dialogDone("example"), null) }, "Copy")),
      h("div", { class: "label", style: "margin-top: 10px" }, "Save or share it"),
      h("p", { class: "note small" }, "One readable file with the chart and the agents you made or edited. No keys, tasks, memory or library files."),
      h("div", { class: "row wrap" }, h("button", { class: "small", onclick: () => dialogDone("export") }, "Export this organization"), h("button", { class: "small", onclick: () => dialogDone("import") }, "Import an organization…")),
      h("div", { class: "label", style: "margin-top: 10px" }, "Other organizations"),
      h("div", { class: "row wrap" }, lab("org") || state.orgs.orgs.length > 1 ? h("button", { class: "small", onclick: () => dialogDone("new") }, "New organization") : null, h("button", { class: "small danger", onclick: () => dialogDone("clear") }, "Start over (empty chart)"), state.orgs.orgs.length > 1 ? h("button", { class: "small danger", onclick: () => dialogDone("delete") }, "Delete this organization") : null),
    );
    let dialogDone;
    const choice = await new Promise<any>((resolve) => {
      dialogDone = (v) => (document.querySelector<HTMLDialogElement>("dialog.libdialog")?.close(), document.querySelector("dialog.libdialog")?.remove(), resolve(v));
      libDialog(`${org.name}: settings`, body, [["Save", () => "save", true]]).then((v) => resolve(v));
    });
    if (choice === "save") {
      return orgChange("Changed the organization's settings", () => api("PATCH", `orgs/${org.id}`, { name: name.value, mission: mission.value, philosophy: philosophy.value, approvalLimit: limit.value === "" ? null : Number(limit.value) }));
    }
    if (choice === "example") {
      const s = structures.find((x) => x.id === exStructure.value);
      if (!confirm(`Copy the “${s?.name}” example for ${industries.find((i) => i.id === exIndustry.value)?.name.toLowerCase()} onto ${org.name}?\n\nPositions you don't have yet are added with the example's lines. Nothing you have is removed or moved. You can undo this.`)) return;
      return orgChange(`Copied the ${s?.name} example`, async () => (await api("POST", `orgs/${org.id}/build`, { structure: exStructure.value, industry: exIndustry.value }), await loadCrew()));
    }
    if (choice === "clear") {
      if (!confirm(`Start ${org.name} over with an empty chart?\n\nEvery agent stays on your team; chats, tasks and memory are kept. You can undo this.`)) return;
      return orgChange("Started over with an empty chart", async () => (await api("POST", `orgs/${org.id}/reset`, { mode: "empty" }), (o.sel = null), (o.suggest = null), (o.suggestOpen = false)));
    }
    if (choice === "delete") {
      if (!confirm(`Delete the organization “${org.name}”?\n\nIts chart, its memory and its library documents are deleted. The agents themselves are kept. This cannot be undone.`)) return;
      return attempt(async () => (await api("DELETE", `orgs/${org.id}`), await loadOrgs(), (o.sel = null), (o.undo = []), renderOrg()), col);
    }
    if (choice === "export") {
      return attempt(async () => {
        const file = await api("GET", `orgs/${org.id}/export`);
        const a = h("a", { href: URL.createObjectURL(new Blob([file.text], { type: "text/yaml" })), download: file.name });
        document.body.append(a);
        a.click();
        setTimeout(() => (URL.revokeObjectURL(a.href), a.remove()), 1000);
        o.note = `Exported ${org.name} as “${file.name}”.`;
        renderOrg();
      }, col);
    }
    if (choice === "import") {
      const picker = h("input", { type: "file", accept: ".yaml,.yml,.txt", style: "display:none" });
      document.body.append(picker);
      picker.addEventListener("change", () => {
        const chosen = picker.files?.[0];
        picker.remove();
        if (!chosen) return;
        attempt(async () => {
          const got = await api("POST", "orgs/import", { text: await chosen.text() });
          await Promise.all([loadOrgs(), loadCrew()]);
          state.market = null;
          o.sel = null;
          o.undo = [];
          o.note = `Imported ${got.org.name}: ${got.org.members.length} position${got.org.members.length === 1 ? "" : "s"} in ${got.org.groups.length} group${got.org.groups.length === 1 ? "" : "s"}.${got.added.length ? ` Added ${got.added.length} agent${got.added.length === 1 ? "" : "s"} of its own.` : ""}${got.kept.length ? ` You already had your own ${got.kept.join(", ")}, so yours ${got.kept.length === 1 ? "was" : "were"} kept.` : ""}`;
          renderOrg();
        }, col);
      });
      picker.click();
      return;
    }
    if (choice === "new") {
      const nm = h("input", { placeholder: "Name, e.g. your company", maxlength: 50, "aria-label": "Name" });
      const ms = h("input", { placeholder: "What it is for, in a sentence (optional)", maxlength: 300, "aria-label": "Mission" });
      const got = await libDialog("New organization", h("div", { class: "composeform" }, nm, ms, h("p", { class: "note small" }, "It starts with an empty chart: add positions and groups yourself, or copy an example under Settings.")), [["Create", () => ({ name: nm.value.trim(), mission: ms.value.trim() }), true]]);
      if (!got?.name) return;
      return attempt(async () => (await api("POST", "orgs", { name: got.name, mission: got.mission, structure: "custom" }), await loadOrgs(), (o.sel = null), (o.undo = []), (o.suggest = null), (o.suggestOpen = false), renderOrg()), col);
    }
  }
}

/** What the organization remembers: the whole organization's notes, each group's, and each agent's own. */
function orgMemoryPanel(org, groups) {
  const box = h("section", { class: "orgmem" }, h("p", { class: "note" }, "Loading…"));
  const draw = async () => {
    const entries = await api("GET", `orgs/${org.id}/memory`).catch(() => []);
    const byId = new Map<any, any>((state.crew?.bots ?? []).map((b) => [b.id, b]));
    const shelf = (e) => (e.shelf === "org" ? "Whole organization" : e.shelf === "dept" ? `${e.key} group` : `${byId.get(e.key)?.name ?? e.key}${e.kind === "log" ? ", past work" : ", notes"}`);
    const text = h("textarea", { rows: 2, maxlength: 800, placeholder: "Something every agent should know. For example: our fiscal year starts in April." });
    const where = h("select", { "aria-label": "Who should know this" }, h("option", { value: "org:" }, "Whole organization"), groups.map((g) => h("option", { value: `dept:${g.name}` }, `${g.name} group`)));
    const grouped = new Map<any, any>();
    for (const e of entries) grouped.set(shelf(e), [...(grouped.get(shelf(e)) ?? []), e]);
    fill(
      box,
      h("p", { class: "note" }, "What the organization remembers across every task. Each agent sees the organization's notes, its group's, and its own. Only what bears on the task in hand is sent to the model."),
      h("form", { class: "card form", onsubmit: (e) => (e.preventDefault(), attempt(async () => (await api("POST", `orgs/${org.id}/memory`, { text: text.value, shelf: where.value.startsWith("dept:") ? "dept" : "org", key: where.value.slice(where.value.indexOf(":") + 1) }), draw()), box)) }, text, h("div", { class: "row" }, where, h("button", { class: "primary" }, "Remember this"))),
      entries.length
        ? [...grouped.keys()].sort((a, b) => Number(b === "Whole organization") - Number(a === "Whole organization") || a.localeCompare(b)).map((name) => h("div", { class: "memgroup" }, h("h2", { class: "label" }, `${name} (${grouped.get(name).length})`), grouped.get(name).slice().reverse().map((e) => h("div", { class: "card memrow" }, h("div", { class: "grow mtext" }, e.text), h("span", { class: "mono small muted" }, e.kind === "log" ? "Recorded automatically" : `Saved by ${e.by}`), h("button", { class: "plain danger small", onclick: () => confirm("Forget this?") && attempt(async () => (await api("DELETE", `orgs/${org.id}/memory/${e.id}`), draw()), box) }, "Forget")))))
        : h("div", { class: "card" }, h("b", {}, "Nothing remembered yet."), h("p", { class: "note" }, "Agents save decisions and facts as they work, and each finished task is recorded here.")),
    );
  };
  draw();
  return box;
}
