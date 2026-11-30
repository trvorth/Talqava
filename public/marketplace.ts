// Add someone: the short list of agents to add, and the full catalogue.
//
// A screen in a file of its own. It takes the page's building blocks from app.ts, which shows this screen in turn;
// nothing here runs until the page has started.
import { POWER_NAMES, activeOrg, api, attempt, botStyle, fill, go, h, keycap, lab, loadCrew, loadOrgs, remember, renderBody, state, toast, ui } from "/app.js";

import { openTask } from "/tasks.js";
import { chatWith } from "/sessions.js";
import { officeTemplateCard, openPage, workspaceView } from "/workspace.js";
import { governanceBox } from "/organization.js";
import { money } from "/words.js";
import { catalogueSection } from "/catalogue.js";

// Free, ready-made bots, each built for one job. A bot's instructions are shown
// in full before it is added; adding saves a copy as the person's own bot.
export async function loadMarket() {
  const market = await api("GET", "marketplace");
  state.market = market.bots;
  state.marketTeams = market.teams ?? [];
  return market;
}

const TRUST_WORDS = { talqava: "Made by Talqava", verified: "Verified", community: "Community" };

/** On a marketplace agent's page: whether a newer version exists, what changed, and Update / Keep mine / Undo update. */
function updateBox(bot, col) {
  const st = bot.install;
  if (!st || st.state === "available") return null;
  const act = (path, note) =>
    attempt(async () => {
      const r = await api("POST", `marketplace/${bot.id}/${path}`);
      await Promise.all([loadMarket(), loadCrew()]);
      toast(note(r));
      renderBody();
    }, col);
  const changes = (bot.listing.changes ?? []).slice(0, 5);
  if (st.state === "update" || st.state === "differs")
    return h(
      "div",
      { class: "card updatebox" },
      h("b", {}, st.state === "update" ? `Version ${bot.listing.version} is available. You have ${st.installed}.` : `Your copy is different from the marketplace version ${bot.listing.version}.`),
      changes.length ? h("ul", { class: "note small" }, changes.map((c) => h("li", {}, c))) : null,
      st.edited ? h("p", { class: "note small warnline" }, "You changed your copy. Updating replaces its instructions, powers and limits with the new version's. Its name, look, model and budget stay yours, and you can undo the update.") : h("p", { class: "note small" }, "Its name, look, model and budget stay as you set them. You can undo the update."),
      h(
        "div",
        { class: "row" },
        h("button", { class: "primary", onclick: () => (!st.edited || confirm(`Replace your changes to the ${bot.name} with version ${bot.listing.version}?\n\nYou can undo this.`)) && act("update", (r) => `The ${bot.name} is now version ${r.version}.`) }, `Update to ${bot.listing.version}`),
        h("button", { class: "plain", onclick: () => go("bot", bot.id) }, "Keep mine"),
      ),
    );
  return st.canUndo ? h("div", { class: "row" }, h("span", { class: "note small" }, `You have version ${st.installed}.`), h("button", { class: "plain small", onclick: () => act("undo-update", (r) => `The ${bot.name} is back to version ${r.version}.`) }, "Undo update")) : h("div", { class: "note small" }, `You have version ${st.installed ?? bot.listing.version}${st.edited ? ", with your own changes" : ""}.`);
}

/**
 * Before you install: what adding an agent or a team would do, in plain words, with Add and Cancel. Nothing changes
 * until the owner presses Add. Resolves true when they do.
 */
async function installPreview(kind, id) {
  const p = await api("GET", kind === "team" ? `marketplace/teams/${encodeURIComponent(id)}/preview` : `marketplace/${encodeURIComponent(id)}/preview`);
  const fresh = p.items.filter((i) => i.state === "new");
  const crew = new Map<any, any>((state.market ?? []).map((b) => [b.id, b]));
  return new Promise<any>((resolve) => {
    const done = (yes) => (dialog.close(), dialog.remove(), resolve(yes));
    const row = (i) =>
      h(
        "div",
        { class: `pvrow ${i.state}` },
        keycap(crew.get(i.id) ?? { id: i.id, title: i.title, listing: { category: i.department }, character: {} }, 36, ""),
        h(
          "div",
          { class: "grow" },
          h("div", {}, h("b", {}, i.title), h("span", { class: "note small" }, `, ${i.department}`), i.state === "have" ? h("span", { class: "tag" }, "Already on your team: kept as it is") : null),
          h("div", { class: "note small" }, `Reports to ${i.reportsTo ? `the ${i.reportsTo}` : "you"}, up to ${i.spendPerTask != null ? money(i.spendPerTask) : "your default limit"} a task`),
          h("div", { class: "note small" }, `Can use: ${i.powers.map((x) => POWER_NAMES[x] || x).join(", ") || "only the conversation"}. ${i.asksFirst ? "Asks you before changing anything." : "Runs without asking."}`),
        ),
      );
    const dialog = h(
      "dialog",
      { class: "needs pvdialog" },
      h("h2", {}, kind === "team" ? `Add the ${p.name}?` : `Add the ${p.name} to your team?`),
      h("p", { class: "note" }, `Version ${p.version}, ${TRUST_WORDS[p.trust]}, ${p.licence} licence, free`),
      h("div", { class: "pvlist" }, p.items.map(row)),
      h(
        "p",
        { class: "pvsum" },
        fresh.length
          ? `Adds ${fresh.length} agent${fresh.length === 1 ? "" : "s"}${p.items.length > fresh.length ? `; ${p.items.length - fresh.length} you already have stay as they are` : ""}. If each new agent did one task, it would cost at most ${money(p.newSpendPerTask)}. They only work when you or another agent gives them a task.`
          : "You already have every agent in it. Adding it puts them in place on your chart; their own settings stay as they are.",
      ),
      p.wont.length ? h("div", { class: "willbox wont" }, h("div", { class: "label" }, "It will never"), h("ul", {}, p.wont.map((w) => h("li", {}, w)))) : null,
      h("div", { class: "row", style: "justify-content: flex-end" }, h("button", { class: "plain", onclick: () => done(false) }, "Cancel"), h("button", { class: "primary", onclick: () => done(true) }, fresh.length > 1 ? `Add ${fresh.length} agents` : "Add to my team")),
    );
    dialog.addEventListener("cancel", () => resolve(false));
    document.body.append(dialog);
    dialog.showModal();
  });
}

async function addFromMarket(bot, where) {
  await attempt(async () => {
    if (!(await installPreview("agent", bot.id))) return;
    await api("POST", `marketplace/${bot.id}/add`);
    await Promise.all([loadMarket(), loadCrew(), loadOrgs()]);
    state.selectedBot = bot.id;
    remember("talqava.bot", bot.id);
    renderBody();
  }, where);
}

/** What a bot may use, and the risky things it cannot, in plain words. */
function powerWords(bot) {
  const can = bot.powers.map((p) => POWER_NAMES[p] || p);
  const risky = { web: "The web", files: "Your files", shell: "Shell commands", api: "API calls", browser: "A browser", schedule: "Schedules" };
  const cannot = Object.entries(risky).filter(([p]) => !bot.powers.includes(p)).map(([, label]) => label);
  return { can, cannot };
}

function marketCard(bot) {
  const add = bot.added
    ? h("button", { class: "madd", onclick: (e) => (e.stopPropagation(), go("bot", bot.id)) }, "Edit")
    : h("button", { class: "madd primary", onclick: (e) => (e.stopPropagation(), addFromMarket(bot, ui.body)) }, "Add");
  return h(
    "article",
    { class: "mcard", style: botStyle(bot), tabindex: "0", onclick: () => go("marketbot", bot.id), onkeydown: (e) => e.key === "Enter" && e.target === e.currentTarget && go("marketbot", bot.id) },
    h("div", { class: "mhead" }, keycap(bot, 40, "", bot.type), h("div", {}, h("b", {}, bot.name), h("div", { class: "by" }, bot.listing.title.toLowerCase() === bot.name.toLowerCase() ? `by ${bot.listing.by}` : `${bot.listing.title}, by ${bot.listing.by}`))),
    h("p", { class: "mdesc" }, bot.listing.summary),
    h("div", { class: "mfoot" }, h("span", { class: "mono small muted" }, bot.install?.state === "update" ? `Update ${bot.listing.version} available` : bot.added ? "✓ On your team" : `Free, ${bot.approvals === "ask" ? "asks before changes" : "runs everything"}`), add),
  );
}

/** Before a company template or playbook is installed: exactly what it adds. Installing can be undone. */
async function kitPreview(k) {
  let p;
  try {
    p = await api("GET", `marketplace/kits/${k.id}/preview`);
  } catch (err) {
    return toast((err as Error).message);
  }
  const dialog = h("dialog", { class: "aidialog" });
  const close = () => (dialog.close(), dialog.remove());
  const status = h("p", { class: "note", role: "status" });
  const add = h("button", { class: "primary" }, "Install");
  add.addEventListener("click", async () => {
    add.disabled = true;
    status.textContent = "Installing…";
    try {
      await api("POST", `marketplace/kits/${k.id}/install`);
      state.market = null;
      await Promise.all([loadCrew(), loadOrgs()]);
      close();
      toast(`${k.name} is installed.`, { label: "Undo", run: async () => (await api("POST", `marketplace/kits/${k.id}/undo`), (state.market = null), await Promise.all([loadCrew(), loadOrgs()]), go("market")) });
      go(k.kind === "company" ? "team" : "market");
    } catch (err) {
      status.textContent = (err as Error).message;
      status.className = "note bad";
      add.disabled = false;
    }
  });
  const few = (list, n = 8) => (list.length > n ? `${list.slice(0, n).join(", ")} and ${list.length - n} more` : list.join(", "));
  fill(
    dialog,
    h("h3", {}, `${k.icon} ${k.name}`),
    h("p", { class: "note" }, k.summary),
    h("div", { class: "label" }, "What installing it does"),
    h(
      "ul",
      {},
      k.kind === "company" ? h("li", {}, p.positions.length ? `Adds ${p.positions.length} position${p.positions.length === 1 ? "" : "s"} to your chart: ${few(p.positions)}. Nothing you have is removed or moved.` : "Adds no positions: your chart already has them all.") : null,
      p.packs.length ? h("li", {}, `Adds page packs to your Workspace: ${p.packs.map((x) => `${x.name} (${x.already ? "you already have it" : `${x.pages} pages`})`).join(", ")}.`) : null,
      p.page ? h("li", {}, `Adds the page “${p.page}” to your Workspace: the procedure your agents follow.`) : null,
      p.routines.length ? h("li", {}, `Adds ${p.routines.length} repeating job${p.routines.length === 1 ? "" : "s"}, paused: ${p.routines.map((r) => `${r.name} (${r.owner ? `the ${r.owner}` : `the lead of ${r.group}`})`).join(", ")}. A repeating job costs money each time it runs, so you switch each one on under Repeating jobs.`) : null,
      p.run ? h("li", {}, p.run.owner ? `Run it now gives the work to the ${p.run.owner}, who sends you a plan to approve first.` : `Run it now needs a ${p.run.groups[0]} group with a lead on your chart. Add one, or install a company template, before running it.`) : null,
      h("li", {}, `Nothing is spent by installing. Undo takes it all back: ${k.kind === "company" ? "your chart as it was, " : ""}its pages to Deleted, its repeating jobs removed.`),
    ),
    status,
    h("div", { class: "row" }, add, h("button", { class: "plain", onclick: close }, "Cancel")),
  );
  document.body.append(dialog);
  dialog.showModal();
}

/** Before a page pack is added: its pages, who will see them, which start protected. Adding can be undone. */
export function packPreview(k) {
  const dialog = h("dialog", { class: "aidialog" });
  const close = () => (dialog.close(), dialog.remove());
  const status = h("p", { class: "note", role: "status" });
  const add = h("button", { class: "primary" }, "Add these pages");
  add.addEventListener("click", async () => {
    add.disabled = true;
    try {
      const top = await api("POST", `marketplace/packs/${encodeURIComponent(k.id)}/add`);
      state.market = null;
      close();
      toast(`${k.name} was added to your Workspace.`, { label: "Undo", run: async () => (await api("DELETE", `workspace/pages/${top.id}`), (state.market = null), state.view === "workspace" ? workspaceView() : state.view === "market" ? marketView() : null) });
      openPage(top.id);
    } catch (err) {
      status.textContent = (err as Error).message;
      status.className = "note bad";
      add.disabled = false;
    }
  });
  fill(
    dialog,
    h("h3", {}, `${k.icon} ${k.name}`),
    h("p", { class: "note" }, k.summary),
    h("div", { class: "label" }, "What adding it does"),
    h("ul", {}, h("li", {}, `Adds one page called “${k.name}” to your Workspace, with these ${k.pages.length} pages inside it:`), h("ul", {}, k.pages.map((x) => h("li", {}, `${x.icon} ${x.title}`, x.protected ? h("span", { class: "tag" }, "protected") : null))), h("li", {}, `They are shared with ${k.sharedWith}. You can change who sees each page afterwards.`), k.pages.some((x) => x.protected) ? h("li", {}, "Protected pages are never changed by agents directly: they can only suggest a change for you to accept.") : null, h("li", {}, "Nothing you already have is changed. To undo, press Undo, or delete the page; it stays in Deleted for 30 days.")),
    status,
    h("div", { class: "row" }, add, h("button", { class: "plain", onclick: close }, "Cancel")),
  );
  document.body.append(dialog);
  dialog.showModal();
}

/** The jobs nearly every small business has: the short list Add someone opens on. Everything else is found by searching. */
const STARTER_JOBS = ["executive-assistant", "bookkeeper", "head-of-marketing", "head-of-sales", "support-replier", "head-of-operations", "head-of-research", "content-writer", "scheduling-coordinator", "procurement-manager", "head-of-people", "it-administrator"];

/**
 * Add someone: one kind of thing (an agent), a short list of jobs, and a search for the rest. Adding puts the agent
 * on the team, so it shows under Team straight away. The full marketplace is set aside under Settings › Labs.
 */
export async function marketView() {
  if (lab("templates")) return marketFullView();
  ui.body.className = "body";
  ui.log = null;
  const col = h("div", { class: "col page simplepage wide" });
  fill(ui.body, h("main", { class: "center" }, col));
  const [market] = await Promise.all([attempt(loadMarket, col), state.orgs ? null : loadOrgs().catch(() => {})]);
  if (!market || state.view !== "market") return;
  const onTeam = (b) => activeOrg().members.some((m) => m.bot === b.id);
  const code = lab("git") || (state.config?.projects ?? []).length > 0;
  const bots = market.bots.filter((b) => code || b.listing.category !== "Engineering" || onTeam(b));
  const byId = new Map<any, any>(bots.map((b) => [b.id, b]));
  const search = h("input", { type: "search", placeholder: "Find another job, such as lawyer, fundraising or developer", "aria-label": "Find a job", value: ui.marketSearch || "" });
  const grid = h("div", { class: "persongrid" });
  const more = h("div", { class: "addmore" });
  const add = (b, button) =>
    attempt(async () => {
      if (!(await installPreview("agent", b.id))) return;
      button.disabled = true;
      // Onto the team, in the group for its kind of work: it then shows under Team and can be given a task.
      await api("POST", `orgs/${activeOrg().id}/accept`, { bot: b.id, group: b.listing.category });
      await Promise.all([loadMarket(), loadCrew(), loadOrgs()]);
      toast(`${b.listing.title || b.name} is on your team.`);
      if (state.view === "market") marketView();
    }, col);
  const card = (b) => {
    const mine = onTeam(b);
    const button = mine ? h("button", { class: "small", disabled: true }, "✓ On your team") : h("button", { class: "small" }, "Add");
    if (!mine) button.addEventListener("click", () => add(b, button));
    return h(
      "article",
      { class: "card personcard" },
      h("button", { class: "plain personhead", onclick: () => go("marketbot", b.id), title: "Read what this agent does, what it may do and its instructions" }, keycap(b, 44, "", b.type), h("span", { class: "personname" }, h("b", {}, b.listing.title || b.name), h("span", { class: "persondept" }, b.listing.category))),
      h("p", { class: "note small personnow" }, b.listing.summary),
      h("div", { class: "row personend" }, h("span", { class: "grow note small" }, b.install?.state === "update" ? "A newer version is ready" : ""), button),
    );
  };
  const draw = () => {
    const needle = search.value.trim().toLowerCase();
    const all = Boolean(ui.marketAll);
    const list = needle
      ? bots.filter((b) => needle.split(/\s+/).every((w) => `${b.name} ${b.listing.title} ${b.listing.summary} ${b.listing.category} ${(b.listing.will ?? []).join(" ")}`.toLowerCase().includes(w)))
      : all
        ? bots.slice().sort((x, y) => x.listing.category.localeCompare(y.listing.category) || x.name.localeCompare(y.name))
        : STARTER_JOBS.map((id) => byId.get(id)).filter(Boolean);
    fill(grid, list.length ? list.map(card) : h("p", { class: "note" }, "No job matches that. Try other words, or make an agent of your own below."));
    fill(
      more,
      needle ? null : h("button", { class: "plain link small", onclick: () => ((ui.marketAll = !all), draw()) }, all ? "Show the short list" : `Show all ${bots.length}`),
      h("span", { class: "note small" }, needle || all ? "" : " · "),
      h("button", { class: "plain link small", onclick: () => go("bot", "new") }, "Make an agent of your own"),
    );
  };
  search.addEventListener("input", () => ((ui.marketSearch = search.value), draw()));
  fill(
    col,
    h("div", { class: "row wrap simplehead" }, h("div", { class: "grow" }, h("h1", {}, "Add someone"), h("p", { class: "lead" }, "Pick a job. Adding someone is free: you pay only for the work they do, and each one asks before it changes anything.")), h("button", { onclick: () => go("people") }, "Back to your team")),
    market.updates ? h("div", { class: "banner" }, `${market.updates} agent${market.updates === 1 ? "" : "s"} on your team ${market.updates === 1 ? "has" : "have"} a newer version. Open ${market.updates === 1 ? "it" : "one"} to see what changed and update.`) : null,
    market.problems?.length ? h("div", { class: "banner error small" }, market.problems.map((x) => h("div", {}, x))) : null,
    search,
    grid,
    more,
    // Agents other owners shared in the public catalogue. Nothing is fetched until the owner asks to see it.
    catalogueSection(() => state.view === "market" && marketView()),
  );
  draw();
}

async function marketFullView() {
  ui.body.className = "body";
  ui.log = null;
  const col = h("div", { class: "market" });
  fill(ui.body, h("main", { class: "center" }, col));
  const market = await attempt(loadMarket, col);
  if (!market || state.view !== "market") return;
  const bots = market.bots;
  const categories = [...new Set<any>(bots.map((b) => b.listing.category))].sort();
  const search = h("input", { type: "search", placeholder: "Search by agent name or what you need done", "aria-label": "Search agents", value: ui.marketSearch || "" });
  const pills = h("div", { class: "pills", role: "group", "aria-label": "Categories" });
  const results = h("div", { class: "msections" });
  const draw = () => {
    const cat = ui.marketCat || "";
    const needle = search.value.trim().toLowerCase();
    fill(
      pills,
      [["", "All"], ...categories.map((c) => [c, c]), ["+mine", "On my team"]].map(([id, label]) =>
        h("button", { class: `mpill ${cat === id ? "on" : ""}`, "aria-pressed": String(cat === id), onclick: () => ((ui.marketCat = id), draw()) }, label),
      ),
    );
    const match = (b) =>
      (!needle || `${b.name} ${b.listing.summary} ${b.listing.category} ${b.listing.will.join(" ")}`.toLowerCase().includes(needle)) &&
      (!cat || (cat === "+mine" ? b.added : b.listing.category === cat));
    const shown = bots.filter(match);
    const section = (title, list) => (list.length ? h("section", {}, h("h2", {}, title), h("div", { class: "mgrid" }, list.map(marketCard))) : null);
    const featured = !cat && !needle ? bots.filter((b) => b.listing.featured) : [];
    const byBot = new Map<any, any>(bots.map((b) => [b.id, b]));
    const teams = (market.teams ?? []).filter((t) => (!cat || t.department === cat) && (!needle || `${t.name} ${t.summary}`.toLowerCase().includes(needle)) && cat !== "+mine");
    const teamCard = (t) => {
      const list = t.bots.map((id) => byBot.get(id)).filter(Boolean);
      const have = list.filter((b) => b.added).length;
      const add = h("button", { class: have === list.length ? "madd" : "madd primary", disabled: have === list.length }, have === list.length ? "✓ On your chart" : have ? `Add the other ${list.length - have}` : `Add all ${list.length}`);
      add.addEventListener("click", () =>
        attempt(async () => {
          if (!(await installPreview("team", t.id))) return;
          add.disabled = true;
          await api("POST", `marketplace/teams/${t.id}/add`);
          await Promise.all([loadCrew(), loadOrgs()]);
          go("team");
        }, ui.body),
      );
      return h(
        "article",
        { class: "mcard tcard" },
        h("div", { class: "mhead" }, h("div", {}, h("b", {}, t.name), h("div", { class: "by" }, `${list.length} agents, lead: ${list[0]?.listing.title ?? ""}`))),
        h("div", { class: "tbots" }, list.map((b) => h("button", { class: "plain", title: `${b.name}: ${b.listing.title}`, "aria-label": b.name, style: botStyle(b), onclick: () => go("marketbot", b.id) }, keycap(b, 36, "", b.type)))),
        h("p", { class: "mdesc" }, t.summary),
        h("div", { class: "mfoot" }, h("span", { class: "mono small muted" }, "Free, added with their reporting lines"), add),
      );
    };
    // Page packs: ready-made workspace pages. Preview first; adding can be undone.
    const packs = (market.packs ?? []).filter((k) => cat !== "+mine" && (!cat || k.group === cat) && (!needle || `${k.name} ${k.summary} ${k.pages.map((x) => x.title).join(" ")}`.toLowerCase().includes(needle)));
    const packCard = (k) => {
      const add = h("button", { class: k.added ? "madd" : "madd primary" }, k.added ? "Open" : "Preview and add");
      add.addEventListener("click", () => (k.added ? openPage(k.added) : packPreview(k)));
      return h(
        "article",
        { class: "mcard tcard" },
        h("div", { class: "mhead" }, h("span", { class: "packicon", "aria-hidden": "true" }, k.icon), h("div", {}, h("b", {}, k.name), h("div", { class: "by" }, `${k.pages.length} pages, for ${k.group}`))),
        h("p", { class: "mdesc" }, k.summary),
        h("div", { class: "mfoot" }, h("span", { class: "mono small muted" }, k.added ? "✓ In your workspace" : "Free, can be undone"), add),
      );
    };
    // Company templates and playbooks: several things set up at once, previewed first, undone in one step.
    const kits = (market.kits ?? []).filter((k) => !cat && (!needle || `${k.name} ${k.summary}`.toLowerCase().includes(needle)));
    const kitCard = (k) => {
      const main = h("button", { class: k.installed ? "madd" : "madd primary" }, k.installed ? (k.canRun ? "Run it now" : "✓ Installed") : "Preview and install");
      main.disabled = k.installed && !k.canRun;
      main.addEventListener("click", () =>
        k.installed
          ? attempt(async () => {
              const r = await api("POST", `marketplace/kits/${k.id}/run`);
              toast(`Given to the ${r.owner}. Its plan will come to you for approval.`);
              openTask(r.task);
            }, ui.body)
          : kitPreview(k),
      );
      const undo = k.installed
        ? h("button", { class: "plain small", onclick: () => confirm(`Undo “${k.name}”?\n\n${k.kind === "company" ? "Your chart goes back to how it was before it was installed. " : ""}Its pages go to Deleted (kept 30 days) and its repeating jobs are removed.`) && attempt(async () => (await api("POST", `marketplace/kits/${k.id}/undo`), (state.market = null), await Promise.all([loadCrew(), loadOrgs()]), marketView()), ui.body) }, "Undo")
        : null;
      return h(
        "article",
        { class: "mcard tcard" },
        h("div", { class: "mhead" }, h("span", { class: "packicon", "aria-hidden": "true" }, k.icon), h("div", {}, h("b", {}, k.name), h("div", { class: "by" }, k.kind === "company" ? "Company template" : "Playbook"))),
        h("p", { class: "mdesc" }, k.summary),
        h("div", { class: "mfoot" }, h("span", { class: "mono small muted" }, k.installed ? "✓ Installed" : "Free, can be undone"), undo, main),
      );
    };
    const kitSection = (kind, title, note) => ((list) => (list.length ? h("section", {}, h("h2", {}, title), h("p", { class: "note", style: "margin: -6px 0 12px" }, note), h("div", { class: "mgrid wide" }, list.map(kitCard))) : null))(kits.filter((k) => k.kind === kind));
    fill(
      results,
      !lab("templates") ? null : kitSection("company", "Company templates", "A running start for your kind of business: the positions on your chart, the pages your agents follow, and repeating jobs, set up together."),
      market.officeTemplates?.length && !cat && (!needle || market.officeTemplates.some((t) => `${t.name} ${t.summary}`.toLowerCase().includes(needle)))
        ? h("section", {}, h("h2", {}, "Office templates"), h("p", { class: "note", style: "margin: -6px 0 12px" }, "Ready-made documents and sheets: a proposal, a quote, a budget, a cash forecast."), h("div", { class: "mgrid wide" }, market.officeTemplates.filter((t) => !needle || `${t.name} ${t.summary}`.toLowerCase().includes(needle)).map(officeTemplateCard)))
        : null,
      !lab("templates") ? null : kitSection("playbook", "Playbooks", "One known process, ready to run: its procedure as a page, a repeating job for the group that owns it, and Run it now."),
      featured.length
        ? h(
            "section",
            {},
            h("h2", {}, "Featured"),
            h(
              "div",
              { class: "mfeatured" },
              featured.map((b) =>
                h("button", { class: "mfeat", style: botStyle(b), onclick: () => go("marketbot", b.id) }, keycap(b, 64, "", b.type), h("b", {}, b.name), h("span", { class: "by" }, `by ${b.listing.by}`)),
              ),
            ),
          )
        : null,
      teams.length ? h("section", {}, h("h2", {}, "Teams"), h("p", { class: "note", style: "margin: -6px 0 12px" }, "A lead and the agents that report to it, added to your organization together."), h("div", { class: "mgrid wide" }, teams.map(teamCard))) : null,
      packs.length ? h("section", {}, h("h2", {}, "Page packs"), h("p", { class: "note", style: "margin: -6px 0 12px" }, "Ready-made pages for your Workspace: procedures, a price list, handbooks. Agents follow them; you edit them to match how you work."), h("div", { class: "mgrid wide" }, packs.map(packCard))) : null,
      cat || needle ? section(cat === "+mine" ? "On my team" : cat || "Results", shown) : categories.map((c) => section(c, shown.filter((b) => b.listing.category === c))),
      shown.length ? null : h("p", { class: "note" }, cat === "+mine" ? "You have not added a marketplace agent yet." : "No agent matches that. Try other words, or create your own agent from the Agents page."),
    );
  };
  search.addEventListener("input", () => ((ui.marketSearch = search.value), draw()));
  col.append(
    h("h1", {}, "Marketplace"),
    h("p", { class: "lead" }, "Company templates, playbooks, page packs, ready-made teams and agents for every department. Read exactly what each one does before you add it to your organization."),
    ...(market.updates ? [h("div", { class: "banner" }, `${market.updates} agent${market.updates === 1 ? "" : "s"} on your team ${market.updates === 1 ? "has" : "have"} a newer version. Open ${market.updates === 1 ? "it" : "one"} to see what changed and update, or keep yours.`, " ", h("button", { class: "plain link", onclick: () => ((ui.marketCat = "+mine"), marketView()) }, "Show them"))] : []),
    pills,
    search,
    ...(market.problems?.length ? [h("div", { class: "banner error small" }, market.problems.map((p) => h("div", {}, p)))] : []),
    results,
  );
  draw();
}

export async function marketBotView() {
  ui.body.className = "body";
  ui.log = null;
  const col = h("div", { class: "market" });
  fill(ui.body, h("main", { class: "center" }, col));
  const id = state.marketId;
  const market = await attempt(loadMarket, col);
  if (!market || state.view !== "marketbot" || state.marketId !== id) return;
  const bot = market.bots.find((b) => b.id === id);
  if (!bot) return go("market");
  const { can, cannot } = powerWords(bot);
  const budget = [bot.budget?.steps && `${bot.budget.steps} steps`, bot.budget?.spend != null && money(bot.budget.spend)].filter(Boolean).join(" or ");
  const copy = h("button", {}, "Copy");
  copy.addEventListener("click", () =>
    attempt(async () => {
      await navigator.clipboard.writeText(bot.instructions);
      copy.textContent = "Copied";
      setTimeout(() => (copy.textContent = "Copy"), 2000);
    }, col),
  );
  const fact = (label, value) => h("div", { class: "fact" }, h("b", {}, label), h("span", {}, value));
  const list = (title, items, cls) => (items.length ? h("div", { class: `willbox ${cls}` }, h("div", { class: "label" }, title), h("ul", {}, items.map((item) => h("li", {}, item)))) : null);
  col.append(
    h("button", { class: "plain back", onclick: () => go("market") }, "← Back to Add someone"),
    h(
      "section",
      { class: "mtop", style: botStyle(bot) },
      h(
        "div",
        { class: "grow" },
        keycap(bot, 88, "", bot.type),
        h("h1", {}, bot.name),
        h("div", { class: "by" }, `${bot.listing.title}, ${bot.listing.category}, by ${bot.listing.by}${bot.listing.reportsTo && market.bots.find((b) => b.id === bot.listing.reportsTo) ? `, reports to the ${market.bots.find((b) => b.id === bot.listing.reportsTo).listing.title}` : ""}`),
        h("div", { class: "by" }, `Version ${bot.listing.version}, ${TRUST_WORDS[bot.listing.trust] ?? "Community"}, ${bot.listing.licence} licence`),
        updateBox(bot, col),
        h("p", { class: "lead" }, bot.listing.summary),
        h(
          "div",
          { class: "row" },
          bot.added
            ? [h("span", { class: "mpill on" }, "✓ On your team"), h("button", { class: "primary", onclick: () => chatWith(bot, col) }, `Chat with ${bot.name}`), h("button", { onclick: () => go("bot", bot.id) }, "Edit your copy"), h("button", { onclick: () => ((state.selectedBot = bot.id), remember("talqava.bot", bot.id), go("home")) }, `Assign a task to the ${bot.name}`)]
            : h("button", { class: "primary big", onclick: () => addFromMarket(bot, col) }, "Add to my team, Free"),
        ),
      ),
      h(
        "aside",
        { class: "facts", "aria-label": "At a glance" },
        fact("Price", "Free"),
        fact("Can use", can.join(", ") || "Nothing but the conversation"),
        fact("Cannot use", cannot.join(", ") || "—"),
        fact("Asks first", bot.approvals === "ask" ? "Before any change, command or API write" : "No: runs everything"),
        fact("Model", bot.model || "Your default model"),
        fact("Limit per job", budget || "Your default limits"),
      ),
    ),
    h(
      "section",
      { class: "minstr" },
      h("div", { class: "row" }, h("h2", { class: "grow" }, "Instructions"), h("span", { class: "mono small muted" }, "Shown in full, nothing hidden"), copy),
      h("div", { class: "instructions" }, bot.instructions.split(/\n+/).filter((para) => para.trim()).map((para) => h("p", {}, para.trim()))),
      h("div", { class: "willrow" }, list("✓ Will do", bot.listing.will, "will"), list("✕ Will not do", bot.listing.wont, "wont")),
      governanceBox(bot),
      h("p", { class: "note" }, bot.added ? "This agent is on your team. Your copy is yours to edit, and it never changes unless you change it." : "After you add an agent, these instructions are yours to edit. Your copy never changes unless you change it."),
    ),
  );
}
