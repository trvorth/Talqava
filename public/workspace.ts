// Files: pages, documents, notes, sheets and slides, and the library of the owner's own files.
//
// A screen in a file of its own. It takes the page's building blocks from app.ts, which shows this screen in turn;
// nothing here runs until the page has started.
import { activeOrg, api, attempt, boot, fill, flags, go, h, keycap, lab, libDialog, loadCrew, loadOrgs, needsKey, page, showLogin, startTask, state, toast, ui } from "/app.js";

import { TASK_STATUS_WORDS, newTaskDialog, openTask } from "/tasks.js";
import { loadPageSuggestions } from "/mailbox.js";
import { speechReady, toPlainSound, writeOut } from "/speech.js";
import { packPreview } from "/marketplace.js";
import { renderMarkdown } from "/markdown.js";
import { officeDay, shortWhen, when } from "/words.js";

// A tree of pages on the left; a page on the right, edited in place and saved as you type. Agents read pages,
// file their results as pages, and suggest changes that wait here (and in the inbox) for the owner.
let editorModule: any = null;
// The page editor is one bundled file (see public/vendor/editor.LICENSES.txt); it has no types of its own.
const EDITOR_FILE: string = "/vendor/editor.js";
const loadEditor = () => (editorModule ??= import(EDITOR_FILE));

/** Opens the workspace, at a page or at its home. */
export async function openPage(id) {
  ui.ws ??= { collapsed: new Set<any>() };
  // A document or a note opens in Office; a page opens in the Workspace.
  let kind = "page";
  if (id) kind = await api("GET", `workspace/pages/${id}`).then((p) => p.kind).catch(() => (ui.ws.data?.tree ?? []).find((p) => p.id === id)?.kind ?? "page");
  const host = kind === "doc" ? "docs" : kind === "note" ? "notes" : kind === "sheet" ? "sheets" : kind === "deck" ? "slides" : "workspace";
  ui.ws.host = host;
  ui.ws.open = id;
  if (state.view !== host) go(host);
  else wsReload();
}

/** Draws again whichever screen is showing the page editor. */
const wsReload = () => (ui.ws?.host === "docs" ? docsView() : ui.ws?.host === "notes" ? notesView() : ui.ws?.host === "sheets" ? sheetsView() : ui.ws?.host === "slides" ? slidesView() : workspaceView());

export async function workspaceView() {
  ui.ws ??= { collapsed: new Set<any>() };
  ui.ws.host = "workspace";
  ui.wsFlush?.();
  ui.wsFlush = null;
  ui.wsEditor?.destroy();
  ui.wsEditor = null;
  ui.body.className = "body two wsbody";
  ui.log = null;
  const side = h("aside", { class: "side wsside", "aria-label": "Pages" });
  const col = h("main", { class: "center wscenter" });
  fill(ui.body, side, col);
  let data;
  try {
    [data] = await Promise.all([api("GET", "workspace"), state.crew ? null : loadCrew()]);
  } catch (err) {
    return fill(col, h("div", { class: "banner error" }, (err as Error).message));
  }
  if (state.view !== "workspace") return;
  ui.ws.data = data;
  if (ui.ws.open && !data.tree.some((p) => p.id === ui.ws.open)) ui.ws.open = null;
  renderWsTree(side);
  if (ui.ws.open) await renderWsPage(col, ui.ws.open);
  else renderWsHome(col);
}

/** A new page, under `parent` (or at the top), opened with its title ready to type. */
async function newPage(parent: any = null, title = "") {
  await attempt(async () => {
    const page = await api("POST", "workspace/pages", { parent, title: title || "Untitled" });
    if (parent) ui.ws.collapsed.delete(parent);
    ui.ws.focusTitle = true;
    openPage(page.id);
  });
}

function renderWsTree(side) {
  const { tree, deleted } = ui.ws.data;
  const kids = new Map<any, any>();
  for (const p of tree) (kids.get(p.parent) ?? kids.set(p.parent, []).get(p.parent)).push(p);
  const byId = new Map<any, any>(tree.map((p) => [p.id, p]));
  // Moving a page: drop it on another page to put it inside, or on the top line to bring it to the top.
  const move = (id, parent) => {
    if (!id || id === parent) return;
    for (let at = parent; at; at = byId.get(at)?.parent) if (at === id) return;
    attempt(async () => (await api("PATCH", `workspace/pages/${id}`, { parent }), workspaceView()), side);
  };
  const dropZone = (parent) => ({
    ondragover: (e) => (e.preventDefault(), e.currentTarget.classList.add("dropover")),
    ondragleave: (e) => e.currentTarget.classList.remove("dropover"),
    ondrop: (e) => (e.preventDefault(), e.currentTarget.classList.remove("dropover"), move(e.dataTransfer.getData("text/talqava-page"), parent)),
  });
  const row = (p, depth) => {
    const children = kids.get(p.id) ?? [];
    const closed = ui.ws.collapsed.has(p.id);
    return h(
      "li",
      {},
      h(
        "div",
        {
          class: `wsrow ${ui.ws.open === p.id ? "on" : ""}`,
          style: `--depth: ${depth}`,
          draggable: "true",
          ondragstart: (e) => e.dataTransfer.setData("text/talqava-page", p.id),
          ...dropZone(p.id),
        },
        children.length
          ? h("button", { class: "plain wscaret", "aria-label": closed ? `Show the pages in ${p.title}` : `Hide the pages in ${p.title}`, "aria-expanded": String(!closed), onclick: () => (closed ? ui.ws.collapsed.delete(p.id) : ui.ws.collapsed.add(p.id), renderWsTree(side)) }, closed ? "▸" : "▾")
          : h("span", { class: "wscaret" }),
        h("button", { class: "plain wslink", onclick: () => openPage(p.id), title: p.summary || p.title }, h("span", { class: "wsicon", "aria-hidden": "true" }, p.icon || "📄"), h("span", { class: "grow wstitle" }, p.title), p.suggestions ? h("span", { class: "count", title: `${p.suggestions} change${p.suggestions === 1 ? "" : "s"} suggested by agents` }, p.suggestions) : null, p.access.private ? h("span", { class: "wslock", title: "Private: no agent sees it" }, "🔒") : null),
        h("button", { class: "plain wsadd", title: `Add a page inside ${p.title}`, "aria-label": `Add a page inside ${p.title}`, onclick: () => newPage(p.id) }, "+"),
      ),
      children.length && !closed ? h("ul", { class: "wstree" }, children.map((c) => row(c, depth + 1))) : null,
    );
  };
  fill(
    side,
    h("div", { class: "wssidehead", ...dropZone(null) }, h("button", { class: `plain wshome ${ui.ws.open ? "" : "on"}`, onclick: () => openPage(null) }, h("span", { class: "wsicon", "aria-hidden": "true" }, "🏠"), "Workspace"), h("button", { class: "small", onclick: () => newPage(null), title: "A new page at the top" }, "+ Page")),
    tree.length ? h("ul", { class: "wstree" }, (kids.get(null) ?? []).map((p) => row(p, 0))) : h("p", { class: "note small" }, "No pages yet. Add one, or start from a template."),
    deleted.length
      ? h(
          "details",
          { class: "wsdeleted" },
          h("summary", { class: "note small" }, `Deleted (${deleted.length})`),
          h("p", { class: "note small" }, "Deleted pages can be restored for 30 days, then they are removed for good."),
          deleted.map((d) => h("div", { class: "row" }, h("span", { class: "grow small", title: `${d.daysLeft} day${d.daysLeft === 1 ? "" : "s"} left to restore it` }, d.title), h("button", { class: "plain small", onclick: () => attempt(async () => (await api("POST", `workspace/pages/${d.id}/restore`), workspaceView()), side) }, "Restore"))),
          h("button", { class: "plain small danger", onclick: () => confirm(`Remove all ${deleted.length} deleted page${deleted.length === 1 ? "" : "s"} for good?\n\nTheir text and history are gone, and they cannot be restored.`) && attempt(async () => (await api("DELETE", "workspace/pages/deleted"), workspaceView()), side) }, "Empty deleted"),
        )
      : null,
  );
}

function renderWsHome(col) {
  const { tree, templates, suggestions } = ui.ws.data;
  const results = h("div", { class: "wsresults" });
  const search = h("input", { type: "search", placeholder: "Search every page", "aria-label": "Search the workspace" });
  let timer;
  search.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const q = search.value.trim();
      if (!q) return fill(results);
      const hits = await api("GET", `workspace/search?q=${encodeURIComponent(q)}`).catch(() => []);
      fill(results, hits.length ? hits.map((x) => h("button", { class: "wshit", onclick: () => openPage(x.page) }, h("b", {}, x.title, x.heading ? h("span", { class: "note" }, ` › ${x.heading}`) : null), h("span", { class: "note small" }, x.text.slice(0, 180)))) : h("p", { class: "note" }, "No page matches that."));
    }, 200);
  });
  const recent = [...tree].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 6);
  fill(
    col,
    h(
      "div",
      { class: "page wshomepage" },
      h("h1", {}, "Workspace"),
      h("p", { class: "lead" }, "Pages your agents work from: how your business runs, procedures, checklists and decisions. Agents read them before they start, follow them, and suggest changes for you to accept."),
      search,
      results,
      suggestions.length
        ? [h("h3", {}, `Waiting for you (${suggestions.length})`), h("div", { class: "wssuggestlist" }, suggestions.map((s) => h("button", { class: "card wscard", onclick: () => openPage(s.page) }, h("b", {}, `${s.authorName} suggests a change to “${s.pageTitle}”`), h("span", { class: "note small" }, s.note || "Open the page to see it."))))]
        : null,
      recent.length ? [h("h3", {}, "Recently changed"), h("div", { class: "wsgrid" }, recent.map((p) => h("button", { class: "card wscard", onclick: () => openPage(p.id) }, h("span", { class: "wsbigicon", "aria-hidden": "true" }, p.icon || "📄"), h("b", {}, p.title), h("span", { class: "note small" }, `${p.updatedBy}, ${shortWhen(p.updatedAt)}`), p.summary ? h("span", { class: "note small wssum" }, p.summary) : null)))] : null,
      h("h3", {}, "Start from a template"),
      h("p", { class: "note" }, "Ready-made pages written for a small business. Add them, then change them to match how you work."),
      h(
        "div",
        { class: "wsgrid" },
        templates.map((t) =>
          h(
            "div",
            { class: "card wscard wstemplate" },
            h("b", {}, t.name),
            h("span", { class: "note small" }, t.summary),
            h("ul", { class: "wstplpages" }, t.pages.map((p) => h("li", {}, p))),
            h("button", { class: "small", onclick: () => attempt(async () => { const top = await api("POST", `workspace/templates/${t.id}`); openPage(top.id); }, col) }, "Add these pages"),
          ),
        ),
      ),
      h("div", { class: "row" }, h("button", { class: "primary", onclick: () => newPage(null) }, "+ New page")),
    ),
  );
}

/** Plain words for who may see a page. */
function accessWords(a) {
  if (a.private) return "Private: no agent sees it";
  if (a.everyone) return "Every agent";
  const parts = [...a.departments, ...a.agents.map((id) => activeOrg()?.members?.find((m) => m.bot === id)?.title ?? state.crew?.bots.find((b) => b.id === id)?.name ?? id)];
  return parts.length ? `Only ${parts.join(", ")}` : "Nobody but you";
}

/** Icons for pages, each with words to find it by. */
const PAGE_ICONS = [
  ["📄", "page document"], ["📝", "note memo write"], ["📋", "checklist procedure clipboard"], ["✅", "done check task"], ["📌", "pin important"],
  ["📎", "attachment clip"], ["📚", "library books handbook"], ["📖", "guide manual read"], ["🗂️", "folder files index"], ["🗃️", "archive records"],
  ["📊", "report chart numbers"], ["📈", "growth sales up"], ["📉", "down decline"], ["💰", "money finance budget"], ["💳", "payment card billing"],
  ["🧾", "receipt invoice"], ["🏦", "bank accounts"], ["🛒", "shop order cart"], ["📦", "product shipping stock inventory"], ["🚚", "delivery logistics"],
  ["🤝", "deal partner customer"], ["👥", "team people staff"], ["🧑‍💼", "hiring employee manager"], ["🎓", "training learning onboarding"], ["💬", "chat support conversation"],
  ["📞", "call phone contact"], ["✉️", "email letter"], ["📣", "marketing announce"], ["🎯", "goal target"], ["🗓️", "calendar schedule plan"],
  ["⏰", "deadline time"], ["⚖️", "legal law policy contract"], ["🔒", "private security"], ["🛡️", "safety risk compliance"], ["⚙️", "settings operations process"],
  ["🛠️", "tools fix maintenance"], ["💻", "software computer it"], ["🧪", "test experiment research"], ["💡", "idea"], ["🏠", "home start"],
  ["🏢", "company office"], ["🌍", "world international"], ["🍽️", "restaurant menu food"], ["☕", "cafe coffee"], ["🏥", "health medical"],
  ["❤️", "nonprofit care donors"], ["⭐", "favourite star quality"], ["🚀", "launch project"], ["🔥", "urgent priority"], ["❓", "question faq help"],
];

/**
 * A small picker of page icons: search by words, choose with the mouse or the keyboard (arrows, Enter, Escape),
 * or type any emoji into the search box and press Enter.
 */
function iconPicker(anchor, current, choose) {
  document.querySelector(".iconpicker")?.remove();
  const search = h("input", { type: "search", placeholder: "Find an icon, or type an emoji", "aria-label": "Find an icon" });
  const grid = h("div", { class: "icongrid", role: "listbox", "aria-label": "Icons" });
  const box = h("div", { class: "iconpicker", role: "dialog", "aria-label": "Choose an icon" }, search, grid, h("div", { class: "row" }, h("button", { class: "plain small", onclick: () => done("") }, "No icon"), h("span", { class: "grow" }), h("button", { class: "plain small", onclick: () => close() }, "Cancel")));
  let shown = PAGE_ICONS;
  let at = 0;
  const close = () => (box.remove(), document.removeEventListener("pointerdown", outside, true), anchor.focus());
  const done = (icon) => (close(), choose(icon));
  const outside = (e) => !box.contains(e.target) && e.target !== anchor && close();
  const draw = () => {
    const q = search.value.trim().toLowerCase();
    shown = q ? PAGE_ICONS.filter(([icon, words]) => words.includes(q) || icon === q) : PAGE_ICONS;
    at = Math.min(at, Math.max(0, shown.length - 1));
    fill(grid, shown.length ? shown.map(([icon, words], i) => h("button", { class: `iconcell ${i === at ? "on" : ""} ${icon === current ? "current" : ""}`, role: "option", "aria-selected": String(i === at), title: words, onclick: () => done(icon) }, icon)) : h("p", { class: "note small" }, "None match. Press Enter to use what you typed."));
  };
  search.addEventListener("input", () => ((at = 0), draw()));
  search.addEventListener("keydown", (e) => {
    const cols = 8;
    if (e.key === "Escape") return e.preventDefault(), close();
    if (e.key === "Enter") return e.preventDefault(), shown.length ? done(shown[at][0]) : search.value.trim() && done(search.value.trim());
    const move = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols }[e.key];
    if (move) e.preventDefault(), (at = Math.max(0, Math.min(shown.length - 1, at + move))), draw();
  });
  const r = anchor.getBoundingClientRect();
  box.style.top = `${r.bottom + window.scrollY + 6}px`;
  box.style.left = `${Math.max(8, Math.min(r.left + window.scrollX, window.innerWidth - 340))}px`;
  document.body.append(box);
  document.addEventListener("pointerdown", outside, true);
  draw();
  search.focus();
}

async function renderWsPage(col, id) {
  let page;
  let suggestions;
  try {
    [page, suggestions] = await Promise.all([api("GET", `workspace/pages/${id}`), api("GET", `workspace/suggestions?page=${encodeURIComponent(id)}`)]);
  } catch (err) {
    return fill(col, h("div", { class: "banner error" }, (err as Error).message));
  }
  const { createEditor, BLOCKS } = await loadEditor();
  if (state.view !== (ui.ws.host ?? "workspace") || ui.ws.open !== id) return;
  const office = page.kind === "doc" || page.kind === "note";
  const kindWord = page.kind === "doc" ? "document" : page.kind === "note" ? "note" : "page";
  const byId = new Map<any, any>(ui.ws.data.tree.map((p) => [p.id, p]));
  const trail: any[] = [];
  for (let at = byId.get(page.parent); at; at = byId.get(at.parent)) trail.unshift(at);

  // ----- saving as you type -----
  let rev = page.rev;
  let timer: any = null;
  let saving = Promise.resolve();
  const status = h("span", { class: "wsstatus note small" }, "Saved");
  const conflict = h("div");
  const save = () => {
    clearTimeout(timer);
    timer = null;
    const markdown = ui.wsEditor?.markdown();
    if (markdown === undefined) return saving;
    status.textContent = "Saving…";
    saving = saving.then(async () => {
      try {
        const saved = await api("PUT", `workspace/pages/${id}`, { markdown, baseRev: rev });
        rev = saved.rev;
        status.textContent = "Saved";
      } catch (err) {
        status.textContent = "Not saved";
        fill(conflict, h("div", { class: "banner error" }, (err as Error).message, " ", h("button", { class: "small", onclick: () => wsReload() }, "Reload")));
      }
    });
    return saving;
  };
  const changed = () => {
    status.textContent = "Editing…";
    clearTimeout(timer);
    timer = setTimeout(save, 700);
  };
  ui.wsFlush = () => timer && save();

  // ----- the title and icon -----
  const title = h("input", { class: "wstitlebox", value: page.title === "Untitled" && ui.ws.focusTitle ? "" : page.title, placeholder: "Untitled", maxlength: 120, "aria-label": "Page title" });
  const saveTitle = () => attempt(async () => {
    const t = title.value.trim() || "Untitled";
    if (t === page.title) return;
    page.title = t;
    await api("PATCH", `workspace/pages/${id}`, { title: t });
    if (office) return ui.ws.refreshSide?.();
    ui.ws.data = await api("GET", "workspace");
    renderWsTree(document.querySelector(".wsside"));
  }, col);
  title.addEventListener("change", saveTitle);
  title.addEventListener("keydown", (e) => e.key === "Enter" && (e.preventDefault(), saveTitle(), ui.wsEditor?.focus("start")));
  const iconBtn = h("button", { class: "plain wspageicon", title: "Change the icon", "aria-label": "Change the page's icon", "aria-haspopup": "dialog", onclick: () =>
    iconPicker(iconBtn, page.icon || "", (next) => attempt(async () => (await api("PATCH", `workspace/pages/${id}`, { icon: next }), wsReload()), col)),
  }, page.icon || "📄");

  // ----- the editor, its toolbar and the slash menu -----
  const surface = h("div", { class: "wseditor md" });
  const menu = h("div", { class: "wsslash", role: "listbox", "aria-label": "Blocks", hidden: true });
  let menuItems: any[] = [];
  let menuAt = 0;
  // The same menu offers blocks after "/" and pages after "[[".
  let menuKind = "block";
  const pickItem = (item) => (menuKind === "page" ? ui.wsEditor.linkPage(item.id, item.label) : ui.wsEditor.block(item.id));
  const drawLinkMenu = (query, at) => {
    menuKind = "page";
    menuItems = (ui.ws.data?.tree ?? [])
      .filter((p) => p.id !== id && (!query || p.title.toLowerCase().includes(query)))
      .slice(0, 8)
      .map((p) => ({ id: p.id, label: p.title || "Untitled", hint: p.icon || "📄" }));
    if (!menuItems.length) return (menu.hidden = true);
    menuAt = Math.min(menuAt, menuItems.length - 1);
    fill(menu, h("div", { class: "note small wsslashhead" }, "Link to a page"), menuItems.map((p, i) => h("button", { class: `wsslashitem ${i === menuAt ? "on" : ""}`, role: "option", "aria-selected": String(i === menuAt), onmousedown: (e) => (e.preventDefault(), pickItem(p)) }, h("span", {}, p.hint), " ", h("b", {}, p.label))));
    const box = col.getBoundingClientRect();
    menu.style.left = `${Math.max(0, at.left - box.left)}px`;
    menu.style.top = `${at.bottom - box.top + col.scrollTop + 6}px`;
    menu.hidden = false;
  };
  const drawMenu = (query, at) => {
    menuKind = "block";
    menuItems = BLOCKS.filter((b) => !query || b.label.toLowerCase().includes(query) || b.words.includes(query));
    if (!menuItems.length) return (menu.hidden = true);
    menuAt = Math.min(menuAt, menuItems.length - 1);
    fill(menu, menuItems.map((b, i) => h("button", { class: `wsslashitem ${i === menuAt ? "on" : ""}`, role: "option", "aria-selected": String(i === menuAt), onmousedown: (e) => (e.preventDefault(), ui.wsEditor.block(b.id)) }, h("b", {}, b.label), h("span", { class: "note small" }, b.hint))));
    const box = col.getBoundingClientRect();
    menu.style.left = `${Math.max(0, at.left - box.left)}px`;
    menu.style.top = `${at.bottom - box.top + col.scrollTop + 6}px`;
    menu.hidden = false;
  };
  // While the menu is open, the arrow keys, Enter and Escape belong to it.
  surface.addEventListener(
    "keydown",
    (e) => {
      if (menu.hidden) return;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        menuAt = (menuAt + (e.key === "ArrowDown" ? 1 : menuItems.length - 1)) % menuItems.length;
        [...menu.querySelectorAll(".wsslashitem")].forEach((c, i) => (c.classList.toggle("on", i === menuAt), c.setAttribute("aria-selected", String(i === menuAt))));
      } else if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        pickItem(menuItems[menuAt]);
      } else if (e.key === "Escape") {
        menu.hidden = true;
      }
    },
    true,
  );
  const tool = (kind, label, name) => h("button", { class: "plain small wstool", title: name, "aria-label": name, onmousedown: (e) => e.preventDefault(), onclick: () => (kind === "link" ? ((url) => url !== null && ui.wsEditor.format("link", url.trim()))(prompt("Link to (leave empty to remove the link):", "https://")) : ui.wsEditor.format(kind)) }, label);
  const toolbar = h("div", { class: "wstoolbar" }, tool("bold", h("b", {}, "B"), "Bold"), tool("italic", h("i", {}, "I"), "Italic"), tool("strike", h("s", {}, "S"), "Strike through"), tool("code", h("code", {}, "<>"), "Code"), tool("link", "🔗", "Link"), h("span", { class: "note small wshintkey" }, "Type / for headings and lists, [[ to link a page"), h("span", { class: "grow" }), status);

  // ----- agents' suggestions -----
  const suggestBox = h("div", { class: "wssuggestions" });
  const drawSuggestions = (list) =>
    fill(
      suggestBox,
      list.map((s) => {
        const lines = h("div", { class: "wsdiff" }, s.diff.map((d) => (d.op === "same" ? null : h("div", { class: `wsdiffline ${d.op}` }, h("span", { class: "wsdiffmark", "aria-hidden": "true" }, d.op === "add" ? "+" : "−"), h("span", {}, diffText(d.text))))));
        const decide = (decision) =>
          attempt(async () => {
            try {
              await api("POST", `workspace/suggestions/${s.id}`, { decision });
            } catch (err) {
              // The page changed in the same places since the agent read it: the owner chooses.
              if ((err as { status?: number }).status !== 409 || !confirm(`${(err as Error).message}\n\nUse the agent's version of the page? Your newer text stays in the page's history.`)) throw err;
              await api("POST", `workspace/suggestions/${s.id}`, { decision, replace: true });
            }
            loadPageSuggestions();
            wsReload();
          }, suggestBox);
        return h(
          "section",
          { class: "card wssuggestion" },
          h("div", { class: "row" }, h("b", { class: "grow" }, `${s.authorName} suggests a change`), h("span", { class: "note small" }, shortWhen(s.createdAt))),
          s.note ? h("p", { class: "note" }, s.note) : null,
          s.stale ? h("p", { class: "note small" }, "This page changed after the agent read it. Accepting keeps your newer changes where they don't overlap.") : null,
          lines,
          h("div", { class: "row" }, h("button", { class: "primary small", onclick: () => decide("accept") }, "Accept"), h("button", { class: "small", onclick: () => decide("decline") }, "Decline"), s.task ? h("button", { class: "plain small", onclick: () => go("quest", s.task) }, "See the task") : null),
        );
      }),
    );
  drawSuggestions(suggestions);

  // ----- the page's settings -----
  const org = activeOrg();
  const groups = [...new Set<any>((org.groups ?? []).map((g) => g.name).concat(org.members.map((m) => m.department)))].filter(Boolean).sort();
  const patch = (body) => attempt(async () => (await api("PATCH", `workspace/pages/${id}`, body), wsReload()), col);
  const mode = page.access.private ? "private" : !page.accessSet ? "inherit" : page.access.everyone ? "everyone" : "some";
  const who = h(
    "select",
    { "aria-label": "Who can see this page", onchange: (e) => (e.target.value === "some" ? fill(pick, groupBoxes()) : patch({ access: e.target.value === "inherit" ? null : e.target.value === "private" ? { private: true } : { everyone: true } })) },
    h("option", { value: "inherit", selected: mode === "inherit" }, page.parent ? `Same as “${byId.get(page.parent)?.title ?? "the page above"}”` : "Every agent (the default)"),
    h("option", { value: "everyone", selected: mode === "everyone" }, "Every agent"),
    h("option", { value: "some", selected: mode === "some" }, "Only some groups or agents"),
    h("option", { value: "private", selected: mode === "private" }, "Private: no agent sees it"),
  );
  const pick = h("div", { class: "wsgroups" });
  // Groups, and named agents (a position from another group, say), may see the page.
  const groupBoxes = () => {
    const boxes = groups.map((g) => [g, h("input", { type: "checkbox", checked: page.access.departments.includes(g) })]);
    const people = org.members.map((m) => [m.bot, m.title, h("input", { type: "checkbox", checked: (page.access.agents ?? []).includes(m.bot) })]);
    return [
      h("div", { class: "label small" }, "Groups"),
      h("div", { class: "wsgroupchecks" }, boxes.map(([g, box]) => h("label", { class: "power" }, box, g))),
      people.length ? [h("div", { class: "label small" }, "Agents"), h("div", { class: "wsgroupchecks" }, people.map(([, title, box]) => h("label", { class: "power" }, box, title)))] : null,
      h("button", { class: "small", onclick: () => patch({ access: { everyone: false, departments: boxes.filter(([, b]) => b.checked).map(([g]) => g), agents: people.filter(([, , b]) => b.checked).map(([id]) => id) } }) }, "Save"),
    ];
  };
  if (mode === "some") fill(pick, groupBoxes());
  const edit = h(
    "select",
    { "aria-label": "How agents change this page", onchange: (e) => patch({ edit: e.target.value }) },
    h("option", { value: "suggest", selected: page.edit === "suggest" }, "They suggest; I accept or decline"),
    h("option", { value: "direct", selected: page.edit === "direct" }, "They may change it directly"),
  );
  const protect = h("input", { type: "checkbox", checked: page.protected, onchange: (e) => patch({ protected: e.target.checked }) });

  // Give this page to an agent as a task.
  const giveTo = h("select", { "aria-label": "Agent" }, org.members.map((m) => h("option", { value: m.bot }, m.title)));
  const giveWhat = h("textarea", { rows: 2, placeholder: "What should they do with it? e.g. Follow this procedure for this week's orders.", "aria-label": "What to do" });
  const give = () =>
    attempt(async () => {
      const what = giveWhat.value.trim() || `Follow the page “${page.title}”.`;
      const quest = await startTask({ bot: giveTo.value, text: `${what}\n\nWork from the workspace page “${page.title}” (page ${id}): read it first with the workspace tool, follow it, and say in your report how you used it.`, title: what.slice(0, 80) });
      if (quest?.id) go("quest", quest.id);
      else if (quest?.queued) openTask(quest.queued.id);
    }, col);

  const tablesBox = h("section", { class: "wstables", "aria-label": "Tables on this page" });
  drawTables(tablesBox, id);

  const backlinksBox = h("div", { class: "wstasks" });
  api("GET", `workspace/pages/${id}/backlinks`).then((pages) => backlinksBox.isConnected && fill(backlinksBox, pages.length ? pages.map((p) => h("button", { class: "plain wstaskrow", onclick: () => openPage(p.id) }, h("span", {}, p.icon || "📄"), " ", h("span", { class: "grow" }, p.title))) : h("p", { class: "note small" }, "No page links here yet. Type [[ in a page to link to this one."))).catch(() => {});
  const tasksBox = h("div", { class: "wstasks" });
  api("GET", `workspace/pages/${id}/tasks`).then((tasks) => tasksBox.isConnected && fill(tasksBox, tasks.length ? tasks.slice(0, 8).map((t) => h("button", { class: "plain wstaskrow", onclick: () => go("quest", t.task) }, h("span", { class: "grow" }, t.title), h("span", { class: "note small" }, `${t.agent ?? ""} ${t.how === "filed" ? "filed it" : t.how === "suggested" ? "suggested" : t.how === "changed" ? "changed it" : "read it"}`))) : h("p", { class: "note small" }, "No task has used this page yet."))).catch(() => {});

  // The settings of a file sit behind one button, so the page is the writing. The choice is remembered.
  let details = false;
  try {
    details = localStorage.getItem("talqava.details") === "1";
  } catch {}
  const detailsBtn = h("button", { class: "plain link small wsdetails", "aria-expanded": String(details), title: "Who can see it, how agents may change it, comments, history and delete" }, details ? "Hide details" : "Details");
  detailsBtn.addEventListener("click", () => {
    details = !details;
    try {
      localStorage.setItem("talqava.details", details ? "1" : "0");
    } catch {}
    aside.hidden = !details;
    aside.parentElement?.classList.toggle("nodetails", !details);
    detailsBtn.textContent = details ? "Hide details" : "Details";
    detailsBtn.setAttribute("aria-expanded", String(details));
  });
  const aside = h(
    "aside",
    { class: "wspanel", hidden: !details },
    h("div", { class: "label" }, "Who can see it"),
    who,
    pick,
    h("p", { class: "note small" }, accessWords(page.access)),
    h("div", { class: "label" }, "When agents want to change it"),
    edit,
    h("label", { class: "power" }, protect, "Protected: agents never change it directly"),
    h("p", { class: "note small" }, "Use Protected for prices, legal and people policies."),
    levelPicker(page, id),
    org.members.length ? [h("div", { class: "label" }, `Give this ${kindWord} to an agent`), giveTo, giveWhat, h("button", { class: "small", onclick: give }, "Give the task")] : null,
    office ? officePanel(page, id, surface, patch, col) : null,
    h("div", { class: "label" }, "Linked from"),
    backlinksBox,
    h("div", { class: "label" }, "Used by"),
    tasksBox,
    h("div", { class: "row wrap wspanelend" }, h("button", { class: "small", onclick: () => pageHistory(page) }, "History"), h("button", { class: "small danger", onclick: () => confirm(`Delete “${page.title}”${ui.ws.data.tree.some((p) => p.parent === id) ? " and the pages inside it" : ""}? You can restore it from Deleted.`) && attempt(async () => (await api("DELETE", `workspace/pages/${id}`), (ui.ws.open = page.parent), wsReload()), col) }, "Delete")),
  );

  fill(
    col,
    h(
      "div",
      { class: `wspage ${details ? "" : "nodetails"}` },
      h(
        "article",
        { class: `wsdoc ${page.kind === "doc" ? "paper" : ""}` },
        office ? h("nav", { class: "wstrail note small", "aria-label": "Where this is" }, h("button", { class: "plain link", onclick: () => ((ui.ws.open = null), wsReload()) }, page.kind === "doc" ? "Documents" : "Notes"), page.folder ? ` › ${page.folder}` : "") : null,
        trail.length ? h("nav", { class: "wstrail note small", "aria-label": "Where this page is" }, trail.map((t) => [h("button", { class: "plain link", onclick: () => openPage(t.id) }, t.title), " › "])) : null,
        h("div", { class: "wshead" }, iconBtn, title),
        h("p", { class: "note small wsmeta" }, `Edited by ${page.updatedBy}, ${when(page.updatedAt)}${page.protected ? ", protected" : ""}`, " · ", detailsBtn),
        conflict,
        suggestBox,
        toolbar,
        surface,
        menu,
        tablesBox,
      ),
      aside,
    ),
  );
  ui.wsEditor = createEditor(surface, { markdown: page.markdown, placeholder: "Write here, type / for headings, lists and tables, or [[ to link a page", onChange: changed, onSlash: (q, at) => drawMenu(q, at), onSlashEnd: () => ((menu.hidden = true), (menuAt = 0)), onLink: (q, at) => drawLinkMenu(q, at), onLinkEnd: () => ((menu.hidden = true), (menuAt = 0)) });
  // A link to another page opens it here; other links open in the browser.
  surface.addEventListener("click", (e) => {
    const a = e.target.closest?.("a[href]");
    if (!a) return;
    const href = a.getAttribute("href") ?? "";
    e.preventDefault();
    if (href.startsWith("#page/")) openPage(href.slice(6));
    else if (/^https?:\/\//.test(href) && (e.metaKey || e.ctrlKey || !ui.wsEditor)) window.open(href, "_blank", "noopener");
  });
  if (ui.ws.focusTitle) {
    ui.ws.focusTitle = false;
    title.focus();
  }
}

/** In a note's or document's side panel: the photos and files attached to it, and the words found in pictures. */
function attachmentsPart(page, id, col) {
  const files = page.files ?? [];
  const at = (f, rest = "") => `/api/workspace/pages/${id}/attachments/${f.id}${rest}`;
  const size = (n) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1000))} KB`);
  const picker = h("input", { type: "file", multiple: true, hidden: true });
  const add = (list) =>
    attempt(async () => {
      for (const file of list) {
        if (file.size > 15_000_000) throw new Error(`“${file.name}” is larger than 15 MB. Put it in the Library instead, and mention it in the note.`);
        const res = await fetch(`/api/workspace/pages/${id}/attachments?name=${encodeURIComponent(file.name)}`, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: file });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || data.error) throw new Error(data.error || "That file could not be attached.");
      }
      toast(list.length === 1 ? "Attached." : `${list.length} files attached.`);
      openPage(id);
    }, col);
  picker.addEventListener("change", () => picker.files.length && add([...picker.files]));
  const read = (f) =>
    confirm(`Read the words in “${f.name}”?\n\nThe picture is sent to your team's AI model, which writes out the words it sees. They are kept with this ${page.kind === "note" ? "note" : "document"}, so you can find it by them. It costs about as much as a short question.`) &&
    attempt(async () => {
      const r = await api("POST", `workspace/pages/${id}/attachments/${f.id}/read-words`);
      toast(r.words ? `Done: ${r.words} words were found. Search for any of them to find this ${page.kind === "note" ? "note" : "document"}.` : "No words were found in this picture.");
      openPage(id);
    }, col);
  const SOUND = /^(webm|m4a|mp3|wav|ogg|mp4|aac|flac)$/;
  // A recording: what is said in it is written out on this computer, so the note is found by those words.
  const hear = (f, link) =>
    attempt(async () => {
      if (!(await speechReady())) return;
      link.textContent = "Writing it out…";
      link.disabled = true;
      const sound = await toPlainSound(await (await fetch(at(f))).blob());
      const r = await writeOut(`workspace/pages/${id}/attachments/${f.id}/write-out`, sound);
      toast(r.words ? `Done: ${r.words} words were written out. Press Show words to read them.` : "No words were heard in this recording.");
      openPage(id);
    }, col).finally?.(() => ((link.textContent = f.words ? "Write it out again" : "Write it out"), (link.disabled = false)));
  const words = (f) => attempt(async () => alert((await api("GET", `workspace/pages/${id}/attachments/${f.id}/words`)).words), col);
  const remove = (f) => confirm(`Remove “${f.name}” from this ${page.kind === "note" ? "note" : "document"}? The file is deleted.`) && attempt(async () => (await api("DELETE", `workspace/pages/${id}/attachments/${f.id}`), openPage(id)), col);
  // A voice memo: recorded here with this computer's microphone and kept with the note. It is sent nowhere.
  const recordNote = h("p", { class: "note small", hidden: true, role: "status" });
  let recorder: any = null;
  const recordButton = h("button", { class: "small", onclick: () => (recorder ? recorder.stop() : record()) }, "Record a voice memo");
  const record = () =>
    attempt(async () => {
      if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) throw new Error("This computer or browser cannot record sound here.");
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true }).catch(() => {
        throw new Error("The microphone could not be used. Allow Talqava to use the microphone (on a Mac: System Settings › Privacy & Security › Microphone), then try again.");
      });
      const parts: any[] = [];
      const started = Date.now();
      recorder = new MediaRecorder(stream, { audioBitsPerSecond: 64000 });
      const tick = setInterval(() => {
        const s = Math.floor((Date.now() - started) / 1000);
        recordNote.textContent = `Recording… ${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}. Press Stop when you are done (20 minutes at most).`;
        if (s >= 1200) recorder?.stop();
      }, 500);
      recorder.ondataavailable = (e) => e.data.size && parts.push(e.data);
      recorder.onstop = () => {
        clearInterval(tick);
        stream.getTracks().forEach((t) => t.stop());
        const type = (recorder.mimeType || "audio/webm").split(";")[0];
        recorder = null;
        recordButton.textContent = "Record a voice memo";
        recordNote.hidden = true;
        const ending = type.includes("mp4") ? "m4a" : type.includes("ogg") ? "ogg" : "webm";
        const now = new Date();
        const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")} ${String(now.getHours()).padStart(2, "0")}.${String(now.getMinutes()).padStart(2, "0")}`;
        if (parts.length) add([new File(parts, `Voice memo ${stamp}.${ending}`, { type })]);
      };
      recorder.start(1000);
      recordButton.textContent = "Stop recording";
      recordNote.hidden = false;
      recordNote.textContent = "Recording…";
    }, col);
  const zone = h(
    "div",
    {
      class: "attachzone",
      ondragover: (e) => (e.preventDefault(), zone.classList.add("over")),
      ondragleave: () => zone.classList.remove("over"),
      ondrop: (e) => (e.preventDefault(), zone.classList.remove("over"), e.dataTransfer.files.length && add([...e.dataTransfer.files])),
    },
    files.map((f) =>
      h(
        "div",
        { class: "attached" },
        f.picture ? h("button", { class: "plain", title: "Show it larger", onclick: (e) => e.currentTarget.closest(".attached").querySelector(".attachbig").toggleAttribute("hidden") }, h("img", { class: "fthumb", src: at(f), alt: f.name, loading: "lazy" })) : null,
        h("div", { class: "grow" }, h("a", { href: at(f, "?download=1"), download: f.name }, f.name), h("div", { class: "note small" }, size(f.size), f.words ? `, ${f.words} words found` : "")),
        h(
          "div",
          { class: "row wrap" },
          f.picture ? h("button", { class: "plain link", onclick: () => read(f) }, f.words ? "Read again" : "Read the words") : null,
          SOUND.test(f.type) && state.canSpeak ? h("button", { class: "plain link", onclick: (e) => hear(f, e.currentTarget) }, f.words ? "Write it out again" : "Write it out") : null,
          f.words ? h("button", { class: "plain link", onclick: () => words(f) }, "Show words") : null,
          h("button", { class: "plain link", onclick: () => remove(f) }, "Remove"),
        ),
        f.picture ? h("img", { class: "attachbig", hidden: true, src: at(f), alt: f.name, loading: "lazy" }) : null,
        SOUND.test(f.type) ? h("audio", { class: "attachbig", controls: true, preload: "none", src: at(f) }) : null,
      ),
    ),
    h("div", { class: "row wrap" }, h("button", { class: "small", onclick: () => picker.click() }, "Attach a photo or file"), recordButton),
    recordNote,
    picker,
    h("p", { class: "note small" }, `Or drop files here. Up to 15 MB each. Attachments stay with you: agents are not given them. ${state.canSpeak ? "A voice memo is kept as sound. Press Write it out to have what is said written out on this computer, so you can find the note by those words; nothing is sent anywhere." : "A voice memo is kept as sound; it is not written out or sent anywhere."}`),
  );
  return [h("div", { class: "label" }, `Attachments${files.length ? ` (${files.length})` : ""}`), zone];
}

/** In a document's or note's side panel: its folder or notebook, tags, what it can become, and downloads. */
function officePanel(page, id, surface, patch, col) {
  const isNote = page.kind === "note";
  const names = (isNote ? ui.ws.data?.notebooks : ui.ws.data?.folders) ?? [];
  const listId = `folders-${id}`;
  const folder = h("input", { value: page.folder, placeholder: isNote ? "e.g. Meetings" : "e.g. Customers", list: listId, maxlength: 60, "aria-label": isNote ? "Notebook" : "Folder" });
  folder.addEventListener("change", () => patch({ folder: folder.value }));
  const tags = h("input", { value: page.tags.join(", "), placeholder: "e.g. follow-up, pricing", "aria-label": "Tags" });
  tags.addEventListener("change", () => patch({ tags: tags.value }));
  const local = (iso) => ((d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16))(new Date(iso));
  const remind = h("input", { type: "datetime-local", value: page.remindAt ? local(page.remindAt) : "", "aria-label": "Remind me at" });
  remind.addEventListener("change", () => patch({ remindAt: remind.value ? new Date(remind.value).toISOString() : null }));
  const forWord = () => downloadFrom(`workspace/pages/${id}/docx`, `${page.title}.docx`, col);
  const print = () => {
    document.body.classList.add("printing");
    const done = () => (document.body.classList.remove("printing"), window.removeEventListener("afterprint", done));
    window.addEventListener("afterprint", done);
    window.print();
  };
  const become = (kind, words) => attempt(async () => (await api("PATCH", `workspace/pages/${id}`, { kind }), toast(`It is now ${words}.`), openPage(id)), col);
  const remember = () =>
    attempt(async () => {
      const text = `${page.title}\n\n${ui.wsEditor?.markdown() ?? ""}`.trim();
      if (text.length > 2000) throw new Error("This note is too long to remember whole. Select the part that matters, put it in a shorter note, and remember that.");
      await api("POST", "memory", { text });
      toast("Saved to Memory. Your agents will remember it.");
    }, col);
  return [
    h("label", { class: "power" }, h("input", { type: "checkbox", checked: page.pinned, onchange: (e) => patch({ pinned: e.target.checked }) }), `Pinned: keep at the top of ${isNote ? "Notes" : "Documents"}`),
    h("div", { class: "label" }, "Remind me"),
    remind,
    page.remindAt ? h("p", { class: "note small" }, `You will be reminded in your Inbox ${new Date(page.remindAt) <= new Date() ? "now" : `on ${when(page.remindAt)}`}. Clear the box to cancel.`) : h("p", { class: "note small" }, "Pick a date and time; the reminder appears in your Inbox."),
    h("div", { class: "label" }, isNote ? "Notebook" : "Folder"),
    folder,
    h("datalist", { id: listId }, names.map((n) => h("option", { value: n }))),
    isNote ? [h("div", { class: "label" }, "Tags"), tags, h("p", { class: "note small" }, "Separate tags with commas.")] : null,
    attachmentsPart(page, id, col),
    h("div", { class: "label" }, "Turn it into"),
    h(
      "div",
      { class: "officeturn" },
      isNote ? h("button", { class: "small", onclick: () => become("doc", "a document, under Documents") }, "A document") : h("button", { class: "small", onclick: () => become("note", "a note, under Notes") }, "A note"),
      h("button", { class: "small", onclick: () => confirm(`Move “${page.title}” to the Workspace as a page? Agents follow Workspace pages as procedures.`) && become("page", "a page in the Workspace") }, "A Workspace page"),
      isNote ? h("button", { class: "small", onclick: remember }, "Something to remember") : null,
    ),
    h("div", { class: "label" }, "Download"),
    h("div", { class: "officeturn" }, h("button", { class: "small", onclick: forWord }, "Word file (.docx)"), h("button", { class: "small", onclick: print }, "Print or save as PDF")),
  ];
}

/** What the two Office screens share: load the files, keep the editor tidy, and say who can use a file. */
async function officeLoad(view, side, col) {
  ui.ws ??= { collapsed: new Set<any>() };
  ui.ws.host = view;
  ui.wsFlush?.();
  ui.wsFlush = null;
  ui.wsEditor?.destroy();
  ui.wsEditor = null;
  ui.body.className = "body two wsbody";
  ui.log = null;
  fill(ui.body, side, col);
  let data;
  try {
    [data] = await Promise.all([api("GET", "workspace/office"), state.crew ? null : loadCrew(), state.orgs ? null : loadOrgs()]);
  } catch (err) {
    fill(col, h("div", { class: "banner error" }, (err as Error).message));
    return null;
  }
  if (state.view !== view) return null;
  ui.ws.data = data;
  const kind = view === "docs" ? "doc" : view === "sheets" ? "sheet" : view === "slides" ? "deck" : "note";
  if (ui.ws.open && !data.files.some((f) => f.id === ui.ws.open && f.kind === kind)) ui.ws.open = null;
  return data;
}
const officeWho = (f) => (f.access.private ? "Private" : f.access.everyone ? "Every agent" : [...f.access.departments, ...(f.access.agents.length ? [`${f.access.agents.length} agent${f.access.agents.length === 1 ? "" : "s"}`] : [])].join(", ") || "Every agent");
const officeNew = (kind, folder = "") =>
  attempt(async () => {
    const page = await api("POST", "workspace/pages", { kind, folder, title: "Untitled" });
    ui.ws.focusTitle = true;
    ui.ws.open = page.id;
    wsReload();
  });

/** A deck's text as slides, and back. The same form the app itself uses (see workspace.ts). */
function parseDeck(text) {
  const slides = String(text ?? "")
    .split(/^\s*---\s*$/m)
    .map((part) => {
      const lines = part.replace(/^\n+|\s+$/g, "").split("\n");
      const at = lines.findIndex((l) => /^notes:/i.test(l.trim()));
      const main = at < 0 ? lines : lines.slice(0, at);
      const notes = at < 0 ? "" : [lines[at].trim().replace(/^notes:\s*/i, ""), ...lines.slice(at + 1)].join("\n").trim();
      const head = main.findIndex((l) => /^#{1,2}\s+/.test(l));
      const title = head < 0 ? "" : main[head].replace(/^#{1,2}\s+/, "").trim();
      const body = (head < 0 ? main : [...main.slice(0, head), ...main.slice(head + 1)]).join("\n").trim();
      return { title, body, notes };
    })
    .filter((x) => x.title || x.body || x.notes);
  return slides.length ? slides : [{ title: "", body: "", notes: "" }];
}
const writeDeck = (slides) => `${slides.map((x) => [`# ${x.title.replace(/\s+/g, " ").trim() || "Untitled slide"}`, x.body.trim(), x.notes.trim() ? `Notes: ${x.notes.trim()}` : ""].filter(Boolean).join("\n\n")).join("\n\n---\n\n")}\n`;
/** The numbers a chart shows: a column of labels beside a column of numbers, or one row. */
function chartPoints(eng, value, tab, range) {
  const out: any[] = [];
  const wide = range.r1 === range.r2 && range.c2 > range.c1;
  if (wide) for (let c = range.c1; c <= range.c2; c++) out.push({ label: eng.colName(c), v: value(tab, c, range.r1) });
  else for (let r = range.r1; r <= range.r2; r++) out.push({ label: range.c2 > range.c1 ? eng.show(value(tab, range.c1, r)) : String(r + 1), v: value(tab, range.c2, r) });
  return out.filter((p) => typeof p.v === "number");
}
/** A bar or line chart as a picture with its numbers in words for screen readers. */
function chartPicture(eng, type, pts) {
  if (!pts.length) return h("p", { class: "note small" }, "There are no numbers in that range yet.");
  const max = Math.max(1, ...pts.map((p) => Math.abs(p.v)));
  const words = pts.map((p) => `${p.label} ${eng.show(p.v, "number")}`).join("; ");
  let picture;
  if (type === "line" && pts.length > 1) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 300 110");
    svg.setAttribute("class", "sheetline");
    const low = Math.min(0, ...pts.map((p) => p.v));
    const high = Math.max(...pts.map((p) => p.v), low + 1);
    const line = document.createElementNS("http://www.w3.org/2000/svg", "polyline");
    line.setAttribute("fill", "none");
    line.setAttribute("stroke", "currentColor");
    line.setAttribute("stroke-width", "2");
    line.setAttribute("points", pts.map((p, n) => `${10 + (280 * n) / (pts.length - 1)},${100 - (90 * (p.v - low)) / (high - low)}`).join(" "));
    svg.append(line);
    picture = h("div", {}, svg, h("div", { class: "sheetlinelabels note small" }, pts.map((p) => h("span", {}, p.label))));
  } else picture = h("div", { class: "sheetbars" }, pts.map((p) => h("div", { class: "sheetbarrow" }, h("span", { class: "sheetbarlabel" }, p.label), h("span", { class: "sheetbarfill", style: `width: ${Math.max(1, (Math.abs(p.v) / max) * 100).toFixed(1)}%` }), h("span", { class: "mono small" }, eng.show(p.v, "number")))));
  return h("div", { role: "img", "aria-label": `${type === "line" ? "Line" : "Bar"} chart. ${words}` }, picture);
}

/** A line of a slide that shows a sheet's chart: "!chart <the sheet's page id> <the chart's title>". */
const SLIDE_CHART = /^!chart\s+([\w-]{4,80})(?:\s+(.*))?$/;
const sheetPages = new Map<any, any>();
/** A sheet's page, kept for half a minute so a deck with several charts asks once. */
const sheetPage = (id) => {
  const had = sheetPages.get(id);
  if (had && Date.now() - had.at < 30_000) return had.page;
  const page = api("GET", `workspace/pages/${id}`);
  sheetPages.set(id, { at: Date.now(), page });
  return page;
};
/** Draws a sheet's chart on a slide. It is read from the sheet each time, so it always shows the sheet as it is now. */
function slideChart(pageId, title) {
  const box = h("figure", { class: "slidechart" }, h("p", { class: "note small" }, "Loading the chart…"));
  (async () => {
    try {
      const [page, eng] = await Promise.all([sheetPage(pageId), import("/sheet-engine.js")]);
      if (page.kind !== "sheet") throw new Error("not a sheet");
      const file = eng.parseFile(page.markdown);
      const want = String(title ?? "").trim().toLowerCase();
      let found: any = null;
      file.sheets.forEach((sh, tab) => sh.charts.forEach((ch) => (found ??= !want || String(ch.title ?? "").trim().toLowerCase() === want ? { ch, tab } : null)));
      if (!found) return fill(box, h("p", { class: "note small" }, want ? `The sheet “${page.title}” has no chart called “${title}”.` : `The sheet “${page.title}” has no chart yet.`));
      fill(box, h("figcaption", {}, h("b", {}, found.ch.title || "Chart"), h("span", { class: "note small" }, `, from ${page.title}`)), chartPicture(eng, found.ch.type, chartPoints(eng, eng.compute(file), found.tab, found.ch.range)));
    } catch {
      fill(box, h("p", { class: "note small" }, "This chart's sheet could not be opened. It may have been deleted, or you may not have access to it."));
    }
  })();
  return box;
}
/** Lets the owner pick one chart of one sheet, and hands back the line that shows it on a slide. */
async function pickSheetChart(done) {
  const dialog = h("dialog", { class: "aidialog" });
  const close = () => (dialog.close(), dialog.remove());
  const status = h("p", { class: "note", role: "status" }, "Loading your sheets…");
  const sheetSel = h("select", { "aria-label": "Sheet" });
  const chartSel = h("select", { "aria-label": "Chart" });
  const add = h("button", { class: "primary", disabled: true }, "Add to the slide");
  const loadCharts = async () => {
    add.disabled = true;
    fill(chartSel);
    if (!sheetSel.value) return;
    try {
      const [page, eng] = await Promise.all([api("GET", `workspace/pages/${sheetSel.value}`), import("/sheet-engine.js")]);
      const charts = eng.parseFile(page.markdown).sheets.flatMap((sh) => sh.charts);
      fill(chartSel, charts.map((ch) => h("option", { value: ch.title ?? "" }, ch.title || "Chart")));
      status.textContent = charts.length ? "The chart on the slide always shows the sheet as it is now." : "That sheet has no chart yet. Open it, select some numbers and press Add a chart.";
      add.disabled = !charts.length;
    } catch (err) {
      status.textContent = (err as Error).message;
    }
  };
  sheetSel.addEventListener("change", loadCharts);
  add.addEventListener("click", () => (done(`!chart ${sheetSel.value} ${chartSel.value}`.trim()), close()));
  fill(dialog, h("h3", {}, "Add a chart from a sheet"), h("div", { class: "form" }, h("label", {}, "Sheet", sheetSel), h("label", {}, "Chart", chartSel), status, h("div", { class: "row" }, add, h("button", { onclick: close }, "Cancel"))));
  document.body.append(dialog);
  dialog.showModal();
  try {
    const sheets = (await api("GET", "workspace/office")).files.filter((f) => f.kind === "sheet");
    fill(sheetSel, sheets.map((f) => h("option", { value: f.id }, f.title)));
    if (!sheets.length) status.textContent = "You have no sheets yet. Make one under Sheets, with a chart in it.";
    else await loadCharts();
  } catch (err) {
    status.textContent = (err as Error).message;
  }
}
/** A slide's text: Markdown, with any chart lines drawn in place. */
function slideBody(text) {
  const parts: any[] = [];
  let run: any[] = [];
  const flush = () => (run.join("\n").trim() && parts.push(renderMarkdown(run.join("\n"))), (run = []));
  for (const line of String(text ?? "").split("\n")) {
    const m = SLIDE_CHART.exec(line.trim());
    if (m) (flush(), parts.push(slideChart(m[1], m[2])));
    else run.push(line);
  }
  flush();
  return parts;
}
/** One slide drawn at 16:9: its title and its text. */
const slideFace = (x, n, total) => h("div", { class: "slideface" }, h("h2", {}, x.title || "Untitled slide"), h("div", { class: "md slidebody" }, slideBody(x.body || "")), total ? h("span", { class: "slidenum" }, `${n} / ${total}`) : null);

/** Shows a deck full screen, one slide at a time: arrows or a click move on, Escape leaves. */
function presentDeck(slides, from = 0) {
  let at = from;
  const stage = h("div", { class: "present", tabindex: "0", role: "dialog", "aria-label": "Presentation" });
  const draw = () => fill(stage, slideFace(slides[at], at + 1, slides.length), h("div", { class: "presentbar" }, h("button", { class: "plain", onclick: (e) => (e.stopPropagation(), move(-1)) }, "← Back"), h("button", { class: "plain", onclick: (e) => (e.stopPropagation(), move(1)) }, "Next"), h("button", { class: "plain", onclick: (e) => (e.stopPropagation(), leave()) }, "Close (Esc)")));
  const move = (by) => ((at = Math.max(0, Math.min(slides.length - 1, at + by))), draw());
  const leave = () => (document.fullscreenElement && document.exitFullscreen().catch(() => {}), stage.remove());
  stage.addEventListener("keydown", (e) => (["ArrowRight", " ", "PageDown", "Enter"].includes(e.key) ? (e.preventDefault(), move(1)) : ["ArrowLeft", "PageUp", "Backspace"].includes(e.key) ? (e.preventDefault(), move(-1)) : e.key === "Escape" ? leave() : null));
  stage.addEventListener("click", () => move(1));
  document.body.append(stage);
  draw();
  stage.focus();
  stage.requestFullscreen?.().catch(() => {});
}

/** Office › Slides: presentations as a list of slides, each a title, a few points and speaker notes. */
export async function slidesView() {
  const side = h("aside", { class: "side wsside", "aria-label": "Slides" });
  const col = h("main", { class: "center wscenter" });
  const data = await officeLoad("slides", side, col);
  if (!data) return;
  const decks = data.files.filter((f) => f.kind === "deck");
  const org = activeOrg();
  const open = (id) => ((ui.ws.open = id), slidesView());
  const make = () => attempt(async () => open((await api("POST", "workspace/pages", { kind: "deck", title: "Untitled slides", markdown: "# Title of the presentation\n\nA line about what it covers\n" })).id), col);
  fill(
    side,
    h("div", { class: "wssidehead" }, h("button", { class: `plain wshome ${ui.ws.open ? "" : "on"}`, onclick: () => open(null) }, "Slides"), h("button", { class: "small", onclick: make }, "+ Slides")),
    decks.map((f) => h("button", { class: `plain wsrow officerow ${ui.ws.open === f.id ? "on" : ""}`, "aria-current": ui.ws.open === f.id ? "true" : null, onclick: () => open(f.id) }, h("span", { class: "grow" }, f.title), f.suggestions ? h("span", { class: "count", title: "Changes from an agent waiting for you" }, String(f.suggestions)) : null)),
    decks.length ? null : h("p", { class: "note small", style: "padding: 8px 10px" }, "No slides yet."),
  );
  if (ui.ws.open) return renderDeck(col, ui.ws.open);

  const sources = data.files.filter((f) => f.kind !== "deck" && !f.access.private);
  const from = h("select", { "aria-label": "Make slides from" }, h("option", { value: "" }, "A subject I describe below"), sources.map((f) => h("option", { value: f.id }, `${{ doc: "Document", sheet: "Sheet", note: "Note" }[f.kind] ?? "File"}: ${f.title}`)));
  const what = h("input", { placeholder: "e.g. A 6-slide review of the spring campaign for the team", "aria-label": "What the slides are for" });
  const who = h("select", { "aria-label": "Agent" }, org.members.map((m) => h("option", { value: m.bot }, m.title)));
  const ask = () =>
    attempt(async () => {
      const src = sources.find((f) => f.id === from.value);
      const text = what.value.trim();
      if (!text && !src) throw new Error("Say what the slides are for, or choose a file to make them from.");
      const quest = await startTask({ bot: who.value, text: `Make a presentation${text ? `: ${text}` : ""}.${src ? `\n\nBuild it from “${src.title}” (${src.kind === "sheet" ? `a sheet: read it with the sheet tool, file ${src.id}` : `read it with the workspace tool, page ${src.id}`}). Use only what is in it; do not invent numbers.` : ""}\n\nSave it with the workspace tool: action "file", kind "slides", a clear title, and the slides as Markdown separated by lines of three dashes. One idea and at most five short points on each slide, with "Notes:" for what the presenter should say. Say in your report where it is.`, title: `Slides: ${text || src?.title}`.slice(0, 80) });
      if (quest?.id) go("quest", quest.id);
      else if (quest?.queued) openTask(quest.queued.id);
    }, col);
  fill(
    col,
    h("div", { class: "officehome" }, h("h1", {}, "Slides"), h("p", { class: "lead" }, "Presentations: each slide is a title, a few points and notes for the presenter. Write them yourself, or have an agent draft them from a document, a sheet or a note.")),
    h("div", { class: "row wrap" }, h("button", { class: "primary", onclick: make }, "+ New slides"), h("button", { onclick: () => importOfficeFile(".pptx", col) }, "Import a PowerPoint file")),
    org.members.length ? h("form", { class: "card form officeask", onsubmit: (e) => (e.preventDefault(), ask()) }, h("b", {}, "Or ask an agent to draft them"), from, h("div", { class: "row wrap" }, what, who, h("button", {}, "Give the task")), h("p", { class: "note small" }, "Private files are not offered here: an agent cannot read them.")) : null,
    decks.length
      ? h("div", { class: "card officetable" }, h("table", {}, h("thead", {}, h("tr", {}, ["Name", "Slides", "Last change", "Who can read it"].map((t) => h("th", { scope: "col" }, t)))), h("tbody", {}, decks.map((f) => h("tr", {}, h("td", {}, h("button", { class: "plain link", onclick: () => open(f.id) }, f.title)), h("td", {}, f.summary.split(":")[0]), h("td", {}, `${f.updatedBy}, ${officeDay(f.updatedAt)}`), h("td", {}, officeWho(f)))))))
      : h("p", { class: "note" }, "No slides yet. Start with + New slides, or ask an agent to draft some."),
  );
}

/** One deck: the list of slides, the slide being worked on, and its settings. */
async function renderDeck(col, id) {
  let page, suggestions;
  try {
    [page, suggestions] = await Promise.all([api("GET", `workspace/pages/${id}`), api("GET", `workspace/suggestions?page=${encodeURIComponent(id)}`)]);
  } catch (err) {
    return fill(col, h("div", { class: "banner error" }, (err as Error).message));
  }
  if (state.view !== "slides" || ui.ws.open !== id) return;
  const org = activeOrg();
  let slides = parseDeck(page.markdown);
  let at = Math.min(ui.ws.slide?.[id] ?? 0, slides.length - 1);
  let rev = page.rev;
  let timer: any = null;
  const status = h("span", { class: "wsstatus note small" }, "Saved");
  const save = async () => {
    clearTimeout(timer);
    timer = null;
    status.textContent = "Saving…";
    try {
      rev = (await api("PUT", `workspace/pages/${id}`, { markdown: writeDeck(slides), baseRev: rev })).rev;
      status.textContent = "Saved";
    } catch (err) {
      status.textContent = "Not saved";
      toast((err as Error).message, { label: "Reload", run: () => slidesView() });
    }
  };
  const changed = () => ((status.textContent = "Editing…"), clearTimeout(timer), (timer = setTimeout(save, 700)));
  ui.wsFlush = () => timer && save();

  const title = h("input", { class: "wstitlebox", value: page.title, maxlength: 120, "aria-label": "Name of these slides" });
  title.addEventListener("change", () => attempt(async () => (await api("PATCH", `workspace/pages/${id}`, { title: title.value.trim() || "Untitled slides" }), ui.ws.refreshSide?.()), col));
  const rail = h("div", { class: "sliderail", role: "list", "aria-label": "Slides" });
  const face = h("div", { class: "slidestage" });
  const sTitle = h("input", { placeholder: "Slide title", maxlength: 140, "aria-label": "Slide title" });
  const sBody = h("textarea", { rows: 7, placeholder: "A few short points, one on each line starting with “- ”.\nYou can also write a small table or a sentence.", "aria-label": "Slide text" });
  const sNotes = h("textarea", { rows: 3, placeholder: "What the presenter should say (not shown on the slide)", "aria-label": "Speaker notes" });
  const drawFace = () => fill(face, slideFace(slides[at], at + 1, slides.length));
  const pick = (i) => {
    at = Math.max(0, Math.min(slides.length - 1, i));
    (ui.ws.slide ??= {})[id] = at;
    sTitle.value = slides[at].title;
    sBody.value = slides[at].body;
    sNotes.value = slides[at].notes;
    drawRail();
    drawFace();
  };
  const drawRail = () =>
    fill(
      rail,
      slides.map((x, i) => h("button", { class: `slidethumb ${i === at ? "on" : ""}`, role: "listitem", "aria-current": i === at ? "true" : null, onclick: () => pick(i) }, h("span", { class: "note small" }, String(i + 1)), h("span", { class: "thumbface" }, h("b", {}, x.title || "Untitled slide"), h("span", {}, x.body.replace(/[#*_`>-]/g, "").slice(0, 60))))),
      h("button", { class: "small", onclick: () => (slides.splice(at + 1, 0, { title: "", body: "", notes: "" }), changed(), pick(at + 1), sTitle.focus()) }, "+ Slide"),
    );
  for (const [input, key] of [[sTitle, "title"], [sBody, "body"], [sNotes, "notes"]]) input.addEventListener("input", () => ((slides[at][key] = input.value), drawFace(), key !== "notes" && drawRail(), changed()));
  const move = (by) => {
    const to = at + by;
    if (to < 0 || to >= slides.length) return;
    [slides[at], slides[to]] = [slides[to], slides[at]];
    changed();
    pick(to);
  };
  const remove = () => (slides.length > 1 && confirm(`Delete slide ${at + 1}${slides[at].title ? ` “${slides[at].title}”` : ""}?`) ? (slides.splice(at, 1), changed(), pick(Math.min(at, slides.length - 1))) : null);
  const printDeck = () => {
    // Slides print one to a page, sideways; the page rule is added only while they print, so documents stay upright.
    const sheet = h("div", { class: "deckprint" }, h("style", {}, "@page { size: landscape; margin: 10mm; }"), slides.map((x, i) => slideFace(x, i + 1, slides.length)));
    document.body.append(sheet);
    document.body.classList.add("printingdeck");
    const done = () => (document.body.classList.remove("printingdeck"), sheet.remove(), window.removeEventListener("afterprint", done));
    window.addEventListener("afterprint", done);
    window.print();
  };

  // ----- what an agent wants to change -----
  const decide = (sg, decision) =>
    attempt(async () => {
      try {
        await api("POST", `workspace/suggestions/${sg.id}`, { decision });
      } catch (err) {
        if ((err as { status?: number }).status !== 409 || !confirm(`${(err as Error).message}\n\nUse the agent's version of the slides? Yours stays in History.`)) throw err;
        await api("POST", `workspace/suggestions/${sg.id}`, { decision, replace: true });
      }
      loadPageSuggestions();
      slidesView();
    }, col);
  const waiting = suggestions.length
    ? h(
        "div",
        { class: "card form" },
        h("b", {}, `Waiting for you (${suggestions.length})`),
        suggestions.map((sg) => {
          const next = parseDeck(sg.markdown);
          const titles = new Set<any>(slides.map((x) => x.title));
          const added = next.filter((x) => !titles.has(x.title)).map((x) => x.title || "Untitled slide");
          return h("div", { class: "reviewline" }, h("div", { class: "grow" }, h("b", {}, sg.authorName), h("div", { class: "note small" }, `${sg.note || "A change to these slides."} It would make ${next.length} slide${next.length === 1 ? "" : "s"} (now ${slides.length})${added.length ? `; new or renamed: ${added.slice(0, 5).join(", ")}` : ""}.`)), h("div", { class: "row wrap" }, h("button", { class: "small", onclick: () => presentDeck(next) }, "Look at them"), h("button", { class: "small primary", onclick: () => decide(sg, "accept") }, "Accept"), h("button", { class: "small", onclick: () => decide(sg, "decline") }, "Decline")));
        }),
      )
    : null;

  // ----- settings -----
  const patch = (body) => attempt(async () => void Object.assign(page, await api("PATCH", `workspace/pages/${id}`, body)), col);
  const whoSel = h("select", { "aria-label": "Who can see it" }, [["everyone", "Every agent"], ["private", "Private: no agent sees it"]].map(([v, t]) => h("option", { value: v, selected: (page.access.private ? "private" : "everyone") === v }, t)));
  whoSel.addEventListener("change", () => patch({ access: whoSel.value === "private" ? { private: true } : { everyone: true } }));
  const edit = h("select", { "aria-label": "When agents want to change it" }, [["suggest", "They suggest; I accept or decline"], ["direct", "They change it straight away"]].map(([v, t]) => h("option", { value: v, selected: page.edit === v }, t)));
  edit.addEventListener("change", () => patch({ edit: edit.value }));
  const giveTo = h("select", { "aria-label": "Agent" }, org.members.map((m) => h("option", { value: m.bot }, m.title)));
  const giveWhat = h("textarea", { rows: 2, placeholder: "e.g. Tighten every slide to three points and add speaker notes.", "aria-label": "What to do" });
  const give = () =>
    attempt(async () => {
      const what = giveWhat.value.trim() || "Improve these slides.";
      const quest = await startTask({ bot: giveTo.value, text: `${what}\n\nThe slides are “${page.title}” (page ${id}). Read them with the workspace tool, then suggest the whole new text with action "suggest": slides separated by lines of three dashes, each "# Title", a few short points, and "Notes:" for the presenter.`, title: what.slice(0, 80) });
      if (quest?.id) go("quest", quest.id);
      else if (quest?.queued) openTask(quest.queued.id);
    }, col);
  const aside = h(
    "aside",
    { class: "wspanel" },
    accessPicker(page, patch, org),
    h("div", { class: "label" }, "When agents want to change it"),
    edit,
    h("label", { class: "power" }, h("input", { type: "checkbox", checked: page.protected, onchange: (e) => patch({ protected: e.target.checked }) }), "Protected: agents never change it directly"),
    levelPicker(page, id),
    org.members.length ? [h("div", { class: "label" }, "Give these slides to an agent"), giveTo, giveWhat, h("button", { class: "small", onclick: give }, "Give the task")] : null,
    h("div", { class: "row wrap wspanelend" }, h("button", { class: "small", onclick: () => pageHistory(page) }, "History"), h("button", { class: "small danger", onclick: () => confirm(`Delete “${page.title}”? You can restore it from Deleted in the Workspace for 30 days.`) && attempt(async () => (await api("DELETE", `workspace/pages/${id}`), (ui.ws.open = null), slidesView()), col) }, "Delete")),
  );
  ui.ws.refreshSide = () => slidesView();
  fill(
    col,
    h(
      "div",
      { class: "wspage deckpage" },
      h(
        "article",
        { class: "wsdoc" },
        h("nav", { class: "wstrail note small" }, h("button", { class: "plain link", onclick: () => ((ui.ws.open = null), slidesView()) }, "Slides")),
        h("div", { class: "wshead" }, title),
        h("div", { class: "row wrap decktools" }, h("button", { class: "primary", onclick: () => presentDeck(slides, at) }, "Present"), h("button", { onclick: () => move(-1) }, "Move earlier"), h("button", { onclick: () => move(1) }, "Move later"), h("button", { class: "danger", onclick: remove }, "Delete slide"), h("button", { onclick: printDeck }, "Print or save as PDF"), h("button", { onclick: () => downloadFrom(`workspace/pages/${id}/pptx`, `${page.title}.pptx`, ui.body) }, "PowerPoint file (.pptx)"), status),
        waiting,
        h("div", { class: "deckwork" }, rail, h("div", { class: "deckmain" }, face, h("label", {}, "Slide title", sTitle), h("label", {}, "On the slide", sBody), h("div", {}, h("button", { type: "button", class: "small", onclick: () => pickSheetChart((line) => ((sBody.value = `${sBody.value.trim()}\n\n${line}`.trim()), sBody.dispatchEvent(new Event("input")))) }, "Add a chart from a sheet")), h("label", {}, "Speaker notes", sNotes))),
      ),
      aside,
    ),
  );
  pick(at);
}

/** Saves a file the app makes (a Word or Excel file) to the person's computer. */
async function downloadFrom(path, name, box) {
  await attempt(async () => {
    ui.wsFlush?.();
    const res = await fetch(`/api/${path}`);
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "The file could not be made.");
    const a = h("a", { href: URL.createObjectURL(await res.blob()), download: name.replace(/[\\/:*?"<>|]+/g, " ") });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }, box);
}

/** Brings a Word or Excel file in as a document or a sheet, and opens it. */
function importOfficeFile(accept, box) {
  const input = h("input", { type: "file", accept });
  input.addEventListener("change", () => {
    const file = input.files?.[0];
    if (!file) return;
    attempt(async () => {
      if (file.size > 30_000_000) throw new Error("That file is larger than 30 MB.");
      const res = await fetch(`/api/workspace/import-file?name=${encodeURIComponent(file.name)}`, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: file });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "That file could not be brought in.");
      toast("Brought in. Text, headings, lists and tables are kept; fonts, colours and pictures are not.");
      openPage(data.id);
    }, box);
  });
  input.click();
}

/** The first-run welcome: the idea in a line, and the few places that matter. Shown once; Home can show it again. */
export function showWelcome() {
  const dialog = h("dialog", { class: "aidialog welcome" });
  const close = () => {
    try {
      localStorage.setItem("talqava.welcomed", "1");
    } catch {}
    dialog.close();
    dialog.remove();
  };
  const point = (where, about) => h("li", {}, h("b", {}, where), ` ${about}`);
  fill(
    dialog,
    h("h3", {}, "Welcome to Talqava Office"),
    h("p", {}, "You ask, your team of AI agents does the work, and anything that sends, changes or deletes waits for your yes."),
    h(
      "ul",
      {},
      point("Home.", "Type what you need. Everything you asked for is listed below the box."),
      point("Tasks.", "The work you handed to your team, and the work that repeats by itself."),
      point("Team.", "Your agents, each with one job. Add someone when you need another."),
      point("Apps.", "The tools your business runs on. Files is the first: what you and your agents write, and the files you bring from your computer."),
      point("Inbox.", "The one place you say yes: approvals, questions and finished work to accept."),
    ),
    h("p", { class: "note" }, "Your account button, at the bottom left, has connections, settings and help for the page you are on."),
    h("div", { class: "row" }, h("button", { class: "primary", onclick: () => (close(), go("start")) }, "Start"), h("button", { class: "plain", onclick: () => (close(), showGuide("getting-started")) }, "Read Getting started")),
  );
  dialog.addEventListener("cancel", close);
  document.body.append(dialog);
  dialog.showModal();
}

/** Whether to open on the set-up chat: something is still missing, and the owner has not finished or skipped it. */
export function setupWanted() {
  try {
    if (localStorage.getItem("talqava.setup") === "done") return false;
  } catch {}
  return needsKey(state.config) || !activeOrg()?.members?.length;
}

/**
 * First run as a short conversation: the assistant asks one thing at a time, with a small list to tick, Back and
 * Continue. It is scripted here (no AI model is needed for it), and uses the same steps as the Team page: the
 * mission, suggested positions, and adding the ones the owner keeps.
 */
export async function setupView() {
  ui.body.className = "body";
  ui.log = null;
  const col = h("div", { class: "setupchat" });
  const side = h("aside", { class: "setupover", "aria-label": "Overview" });
  fill(ui.body, h("main", { class: "setupmain" }, col, side));
  if (!state.orgs) await loadOrgs();
  if (!state.crew) await loadCrew();
  if (state.view !== "setup") return;
  const su = (ui.setup = { step: "start", mission: "", found: null, picked: new Set<any>(), busy: false, error: "", said: [], ...(ui.setup ?? {}) });
  su.said ??= [];
  su.picked ??= new Set<any>();
  const first = state.me?.person ? state.me.person.name.split(" ")[0] : "";
  const finish = (to = "start") => {
    try {
      localStorage.setItem("talqava.setup", "done");
      localStorage.setItem("talqava.welcomed", "1");
    } catch {}
    ui.setup = null;
    go(to);
  };
  const to = (step, said) => ((su.step = step), (su.error = ""), said ? su.said.push(said) : null, draw());
  const back = (step) => (su.said.pop(), (su.step = step), (su.error = ""), draw());
  const mark = () => h("span", { class: "setupmark", "aria-hidden": "true" });
  const say = (...text) => h("div", { class: "setupsay" }, mark(), h("div", {}, h("b", {}, "Your assistant"), text.map((t) => h("p", {}, t))));
  const mine = (text) => h("div", { class: "setupmine" }, text);
  const card = (title, about, body, foot?) => h("section", { class: "setupcard" }, h("div", { class: "setuphead" }, h("b", {}, title), about ? h("span", { class: "note small" }, about) : null), body, foot ? h("div", { class: "setupfoot" }, foot) : null);
  const choice = (title, about, run, primary?) => h("button", { class: `plain setupopt ${primary ? "first" : ""}`, onclick: run }, h("span", { class: "grow" }, h("b", {}, title), h("span", { class: "note small" }, about)), h("span", { "aria-hidden": "true" }, "→"));

  const suggest = async () => {
    const org = activeOrg();
    su.busy = true;
    draw();
    try {
      if (su.mission.trim() !== (org.mission ?? "")) {
        await api("PATCH", `orgs/${org.id}`, { mission: su.mission.trim() });
        await loadOrgs();
      }
      su.found = await api("POST", `orgs/${org.id}/suggest`, { mission: su.mission.trim(), limit: 5 });
      su.picked = new Set<any>((su.found.positions ?? []).map((p) => p.bot));
      su.busy = false;
      to("pick", su.mission.trim());
    } catch (err) {
      su.busy = false;
      su.error = (err as Error).message;
      draw();
    }
  };
  const add = async () => {
    const org = activeOrg();
    const keep = (su.found?.positions ?? []).filter((p) => su.picked.has(p.bot));
    if (!keep.length) return;
    su.busy = true;
    draw();
    try {
      // A position whose manager was not kept reports to the owner.
      for (const p of keep) await api("POST", `orgs/${org.id}/accept`, { bot: p.bot, group: p.group, reportsTo: keep.some((x) => x.bot === p.reportsTo) ? p.reportsTo : undefined });
      await Promise.all([loadOrgs(), loadCrew()]);
      su.busy = false;
      to("done", `Add ${keep.length === 1 ? "this one" : `these ${keep.length}`}`);
    } catch (err) {
      su.busy = false;
      su.error = (err as Error).message;
      await Promise.all([loadOrgs(), loadCrew()]).catch(() => {});
      draw();
    }
  };

  function draw() {
    const org = activeOrg();
    const noModel = needsKey(state.config);
    const team = org?.members ?? [];
    const steps: any[] = [];
    steps.push(say(`Hi${first ? ` ${first}` : ""}. I'm your assistant. This is where you and a team of AI agents get work done: you ask, they do it, and anything that sends, changes or deletes waits for your yes.`, "Two things get you going. Where do you want to start?"));
    if (su.step === "start") {
      steps.push(
        card(
          "Where do you want to start?",
          "",
          h(
            "div",
            { class: "setupopts" },
            choice("Build my team", team.length ? `You have ${team.length} agent${team.length === 1 ? "" : "s"}. Add more.` : "Tell me what your business does and I'll suggest who you need.", () => to("mission", "Build my team"), !team.length),
            choice("Connect an AI model", noModel ? "Your agents think with it. Needed before they can work." : "Connected. Change it or add another.", () => to("model", "Connect an AI model"), team.length && noModel),
            choice("Just let me ask something", "Skip set-up and go to the ask box. You can come back from there.", () => finish("start")),
          ),
        ),
      );
    }
    for (const text of su.said.slice(0, 1)) steps.push(mine(text));

    if (su.step === "mission") {
      const mission = h("input", { id: "setup-mission", value: su.mission || org?.mission || "", maxlength: 300, placeholder: "e.g. We bake bread and deliver it to cafés in town.", "aria-label": "What your business does" });
      mission.addEventListener("input", () => (su.mission = mission.value));
      mission.addEventListener("keydown", (e) => e.key === "Enter" && mission.value.trim() && ((su.mission = mission.value), suggest()));
      su.mission = mission.value;
      const quick = [["A shop or café", "We run a shop and serve customers in person."], ["Professional services", "We sell our time and advice to clients and bill them for it."], ["An online shop", "We sell products online and ship them to customers."], ["A nonprofit", "We raise funds and run programmes for our community."]];
      steps.push(
        say("What kind of business do you run? Pick one and I'll suggest a team of five straight away, or say it in a sentence of your own."),
        card(
          "What your business does",
          "",
          h("div", { class: "setupbody" }, mission, h("div", { class: "ideachips" }, quick.map(([label, sentence]) => h("button", { type: "button", class: "ideachip", onclick: () => ((mission.value = sentence), (su.mission = sentence), suggest()) }, label))), su.error ? h("div", { class: "banner error" }, su.error) : null),
          [h("span", { class: "note small grow" }, su.busy ? "Finding the right positions…" : "Nothing is added until you say so."), h("button", { class: "plain", onclick: () => back("start") }, "Back"), h("button", { class: "primary", disabled: su.busy, onclick: () => (mission.value.trim() ? suggest() : mission.focus()) }, "Continue")],
        ),
      );
      setTimeout(() => mission.focus(), 0);
    }
    if (su.step === "pick" || su.step === "done") steps.push(mine(su.said[1] ?? su.mission));
    if (su.step === "pick") {
      const found = su.found?.positions ?? [];
      const market = new Map<any, any>((state.market ?? []).map((b) => [b.id, b]));
      const crew = new Map<any, any>((state.crew?.bots ?? []).map((b) => [b.id, b]));
      steps.push(
        say(found.length ? `For that, I'd start with ${found.length === 1 ? "this position" : `these ${found.length} positions`}. Untick any you don't want. You can add, remove and rearrange them later under Team.` : "I could not match positions to that. Try saying a little more about what you sell or do, or add agents yourself under Team."),
        card(
          "Who you need",
          su.found?.intro ?? "",
          h(
            "div",
            { class: "setuplist" },
            found.map((p) => {
              const bot = market.get(p.bot) ?? crew.get(p.bot);
              const box = h("input", { type: "checkbox", id: `setup-pick-${p.bot}`, checked: su.picked.has(p.bot), onchange: () => (box.checked ? su.picked.add(p.bot) : su.picked.delete(p.bot), draw()) });
              return h("label", { class: `setuprow ${su.picked.has(p.bot) ? "on" : ""}` }, box, bot ? keycap(bot, 26, "", bot.type) : null, h("span", { class: "grow" }, h("b", {}, p.title), h("span", { class: "note small" }, `${p.group}, ${p.why}`)));
            }),
            su.error ? h("div", { class: "banner error" }, su.error) : null,
          ),
          [h("span", { class: "note small grow" }, su.busy ? "Adding them…" : `${su.picked.size} chosen`), h("button", { class: "plain", onclick: () => back("mission") }, "Back"), h("button", { class: "primary", disabled: su.busy || !su.picked.size, onclick: add }, su.picked.size === 1 ? "Add this one" : `Add these ${su.picked.size}`)],
        ),
      );
    }
    if (su.step === "done") {
      steps.push(mine(su.said[2] ?? "Add them"));
      steps.push(
        say(`Done. Your team has ${team.length} agent${team.length === 1 ? "" : "s"}: ${team.slice(0, 8).map((m) => m.title).join(", ")}${team.length > 8 ? " and more" : ""}.`, noModel ? "One thing is left before they can work: an AI model for them to think with." : "They are ready. Ask for what you need in your own words."),
        card("What next?", "", h("div", { class: "setupopts" }, noModel ? choice("Connect an AI model", "Paste a key from a service such as Claude, or use a free model on this computer.", () => to("model", "Connect an AI model"), true) : choice("Give the first task", "Go to the ask box. I'll suggest three things to try.", () => finish("start"), true), noModel ? choice("Later", "Go to the ask box. It will remind you.", () => finish("start")) : choice("See my team", "Open the chart to rearrange it or set budgets.", () => finish("team")))),
      );
    }
    if (su.step === "model") {
      steps.push(
        say(noModel ? "Your agents think with an AI model. Talqava does not come with one: you connect your own, so your work goes only where you choose." : "An AI model is connected. You can add another as a backup.", "There are two ways."),
        card(
          "Connect an AI model",
          "",
          h(
            "div",
            { class: "setupopts" },
            choice("Use a service with a key", "Claude is the standard. You paste a key from your account with the service; it stays on this computer.", () => ((ui.integration = "ai-models"), go("integrations")), true),
            choice("Use a free model on this computer", "Nothing leaves your computer. It is slower, and needs a recent computer with enough memory.", () => ((ui.integration = "ai-models"), go("integrations"))),
          ),
          [h("span", { class: "note small grow" }, "Both open the AI models page. Come back to New when it is connected."), h("button", { class: "plain", onclick: () => back(team.length && su.said.length > 1 ? "done" : "start") }, "Back")],
        ),
      );
    }
    fill(col, steps);
    col.lastElementChild?.scrollIntoView?.({ block: "nearest" });
    const line = (done, title, about) => h("div", { class: `setupline ${done ? "done" : ""}` }, h("span", { class: "setuptick", "aria-hidden": "true" }, done ? "✓" : ""), h("div", {}, h("b", {}, title), h("span", { class: "note small" }, about)));
    fill(
      side,
      h("div", { class: "label" }, "Overview"),
      line(team.length > 0, "Your team", team.length ? `${team.length} agent${team.length === 1 ? "" : "s"}` : "Nobody yet"),
      line(!noModel, "An AI model", noModel ? "Not connected yet" : "Connected"),
      line(false, "Your first task", "Ask for it in the box on New"),
      h("p", { class: "note small" }, "When you start working, this is where you will see what is waiting on you, what is being worked on, and what is done."),
      h("button", { class: "plain link small", onclick: () => finish("start") }, "Skip set-up"),
    );
  }
  draw();
}

/** A card for a ready-made Office file: preview its summary, make a file from it. */
export function officeTemplateCard(t) {
  const kind = { doc: "Document", sheet: "Sheet", note: "Note" }[t.kind];
  return h(
    "article",
    { class: "mcard tcard" },
    h("div", { class: "mhead" }, h("span", { class: "packicon conn", "aria-hidden": "true" }, kind[0]), h("div", {}, h("b", {}, t.name), h("div", { class: "by" }, `${kind} template`))),
    h("p", { class: "mdesc" }, t.summary, t.uses ? ` Best filled from your “${t.uses}” page.` : ""),
    h("div", { class: "mfoot" }, h("span", { class: "mono small muted" }, "Free, delete the file to undo"), h("button", { class: "madd primary", onclick: () => attempt(async () => ((p) => (toast(`A new ${kind.toLowerCase()} was made from “${t.name}”. Replace the parts in [SQUARE BRACKETS].`), openPage(p.id)))(await api("POST", `workspace/office-templates/${t.id}`))) }, "Use this template")),
  );
}

/** Office home: start something, what is waiting, recent files of every kind, and a search across them all. */
export async function officeView() {
  ui.body.className = "body";
  ui.log = null;
  ui.wsFlush?.();
  const col = h("div", { class: "integrations officehomepage" });
  fill(ui.body, h("main", { class: "center" }, col));
  let data, templates, library, market;
  try {
    [data, templates, library, , , market] = await Promise.all([api("GET", "workspace/office"), api("GET", "workspace/office-templates"), api("GET", "library").catch(() => ({ documents: [] })), state.crew ? null : loadCrew(), state.orgs ? null : loadOrgs(), api("GET", "marketplace").catch(() => ({ packs: [] }))]);
  } catch (err) {
    return fill(col, h("div", { class: "banner error" }, (err as Error).message));
  }
  if (state.view !== "office") return;
  const org = activeOrg();
  const KIND = { doc: ["Document", "Letters, proposals, policies", "docs"], sheet: ["Sheet", "Budgets, forecasts, lists that calculate", "sheets"], deck: ["Slides", "Pitches, reviews, training", "slides"], note: ["Note", "Quick thoughts, meetings, saved pages", "notes"] };
  const start = (kind) =>
    attempt(async () => {
      const page = kind === "sheet" ? await api("POST", "workspace/sheets", { title: "Untitled sheet" }) : await api("POST", "workspace/pages", { kind, title: kind === "deck" ? "Untitled slides" : "Untitled", ...(kind === "deck" ? { markdown: "# Title of the presentation\n\nA line about what it covers\n" } : {}) });
      ui.ws ??= { collapsed: new Set<any>() };
      ui.ws.focusTitle = true;
      openPage(page.id);
    }, col);
  const what = h("input", { placeholder: "e.g. A cash forecast for the next three months, from our sales sheet", "aria-label": "What should the agent make" });
  const who = h("select", { "aria-label": "Agent" }, org.members.map((m) => h("option", { value: m.bot }, m.title)));
  const ask = () =>
    attempt(async () => {
      const text = what.value.trim();
      if (!text) throw new Error("Say what the agent should make.");
      const quest = await startTask({ bot: who.value, text: `Make this: ${text}\n\nFirst look in the workspace for pages that apply (prices, procedures, rules) and follow them. If it is writing, save it as an Office document with the workspace tool (action "file", kind "document"). If it is numbers that calculate, make a sheet with the sheet tool (action "create", then "set"). Say in your report where it is.`, title: `Make: ${text}`.slice(0, 80) });
      if (quest?.id) go("quest", quest.id);
      else if (quest?.queued) openTask(quest.queued.id);
    }, col);
  const waiting = data.files.filter((f) => f.suggestions);
  const q = h("input", { type: "search", placeholder: "Search what is written here, including the words inside", "aria-label": "Search Office" });
  const results = h("div");
  // Everything in one list: documents and notes, workspace pages, and the files in the library, newest change first.
  const KIND_WORDS = { doc: "Document", note: "Note", page: "Page", file: "Library file", sheet: "Sheet", deck: "Slides" };
  const office = data.files.filter((f) => lab("office") || (f.kind !== "sheet" && f.kind !== "deck"));
  const aside = data.files.length - office.length;
  const everything = [
    ...office.map((f) => ({ kind: f.kind, title: f.title, sub: f.folder, when: f.updatedAt, by: f.updatedBy, who: officeWho(f), level: f.level, pinned: f.pinned, open: () => openPage(f.id) })),
    ...(data.tree ?? []).filter((p) => p.kind === "page").map((p) => ({ kind: "page", title: p.title, sub: "", when: p.updatedAt, by: p.updatedBy, who: p.access ? officeWho(p) : "", level: p.level, pinned: false, open: () => openPage(p.id) })),
    ...(library.documents ?? []).map((d) => ({ kind: "file", title: d.name, sub: d.path.includes("/") ? d.path.slice(0, d.path.lastIndexOf("/")) : "", when: new Date(d.modified).toISOString(), by: "", who: d.access ? officeWho(d) : "", level: d.level, pinned: false, open: () => ((ui.libFind = d.name), go("library")) })),
  ].sort((a, b) => Number(b.pinned) - Number(a.pinned) || String(b.when).localeCompare(String(a.when)));
  // Two kinds, as the owner sees them: written in Talqava (documents, notes and pages alike), or brought from the
  // computer. Nothing is converted: each file stays what it is and opens in its own editor.
  const groupOf = (kind) => (kind === "file" ? "file" : kind === "sheet" || kind === "deck" ? kind : "written");
  const GROUP_WORDS = { written: "Written in Talqava", file: "From your computer", sheet: "Sheets", deck: "Slides" };
  const kinds = ["written", "file", "sheet", "deck"].filter((k) => everything.some((x) => groupOf(x.kind) === k));
  const recent = () => {
    const pick = kinds.includes(ui.filesKind) ? ui.filesKind : "all";
    const rows = everything.filter((x) => pick === "all" || groupOf(x.kind) === pick);
    const most = ui.filesAll ? rows.length : 50;
    const again = () => fill(results, recent());
    return [
      h("div", { class: "fileskinds", role: "tablist", "aria-label": "Kind of file" }, [["all", "Everything"], ...kinds.map((k) => [k, GROUP_WORDS[k]])].map(([k, label]) => h("button", { class: `mpill ${pick === k ? "on" : ""}`, role: "tab", "aria-selected": String(pick === k), onclick: () => ((ui.filesKind = k), (ui.filesAll = false), again()) }, label, h("span", { class: "autocount" }, String(k === "all" ? everything.length : everything.filter((x) => groupOf(x.kind) === k).length))))),
      rows.length
        ? h(
            "div",
            { class: "card officetable" },
            h(
              "table",
              {},
              h("thead", {}, h("tr", {}, ["Name", "Kind", "Last change", "Who can read it", "Sensitivity"].map((t) => h("th", { scope: "col" }, t)))),
              h("tbody", {}, rows.slice(0, most).map((f) => h("tr", {}, h("td", {}, h("button", { class: "plain link", onclick: f.open }, f.title), f.pinned ? h("span", { class: "tag" }, "pinned") : null), h("td", {}, `${f.kind === "sheet" || f.kind === "deck" ? KIND_WORDS[f.kind] : f.kind === "file" ? "From your computer" : "Written here"}${f.sub ? `, ${f.sub}` : ""}`), h("td", {}, `${f.by ? `${f.by}, ` : ""}${officeDay(f.when)}`), h("td", {}, f.who), h("td", {}, LEVEL_NAMES[f.level] ?? "Internal")))),
            ),
          )
        : h("p", { class: "note" }, "Nothing of this kind yet."),
      rows.length > most ? h("button", { class: "plain link", onclick: () => ((ui.filesAll = true), again()) }, `Show all ${rows.length}`) : null,
      aside ? h("p", { class: "note small" }, `${aside} sheet${aside === 1 ? " or presentation is" : "s and presentations are"} set aside and not listed. Switch on Sheets and Slides under Settings › Labs to see ${aside === 1 ? "it" : "them"}.`) : null,
    ];
  };
  let timer: any = null;
  q.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const text = q.value.trim();
      if (text.length < 2) return fill(results, everything.length ? recent() : h("p", { class: "note" }, "Nothing yet. Start something above."));
      const hits = (await api("GET", `workspace/search?q=${encodeURIComponent(text)}`).catch(() => [])).filter((x) => office.some((f) => f.id === x.page) || (data.tree ?? []).some((p) => p.kind === "page" && p.id === x.page));
      const seen = new Set<any>();
      fill(results, h("div", { class: "label" }, `Found for “${text}”`), hits.length ? hits.filter((x) => !seen.has(x.page) && seen.add(x.page)).map((x) => h("button", { class: "plain card officewait", onclick: () => openPage(x.page) }, h("b", {}, x.title), h("div", { class: "note small" }, x.text.slice(0, 200)))) : h("p", { class: "note" }, "Nothing matches that in your documents, sheets or notes."));
    }, 250);
  });
  fill(
    col,
    h("div", {}, h("h1", {}, "Files"), h("p", { class: "lead" }, "Everything you and your agents make and work from: what is written in Talqava, and the files you brought from your computer. It all stays on this computer.")),
    // With nothing made yet, the page is only the ways to start: no search over nothing, no empty list.
    everything.length ? q : null,
    h("section", { class: "isec" }, h("h2", {}, "Start something"), h("div", { class: "mgrid wide" }, Object.entries(KIND).filter(([kind]) => kind === "doc" || (lab("office") && (kind === "sheet" || kind === "deck"))).map(([kind, [name, about]]) => h("button", { class: "plain card officestart", onclick: () => start(kind) }, h("b", {}, kind === "doc" ? "+ Write something" : `+ ${name}`), h("div", { class: "note small" }, kind === "doc" ? "A letter, a note, a plan, a policy" : about))), h("button", { class: "plain card officestart", onclick: () => go("library") }, h("b", {}, "+ Files from your computer"), h("div", { class: "note small" }, "PDFs, Word and Excel files, pictures"))), org.members.length ? h("form", { class: "card form officeask", onsubmit: (e) => (e.preventDefault(), ask()) }, h("b", {}, "Or ask an agent to make it"), h("div", { class: "row wrap" }, what, who, h("button", {}, "Give the task"))) : null),
    waiting.length ? h("section", { class: "isec" }, h("h2", {}, `Waiting for you (${waiting.length})`), waiting.map((f) => h("button", { class: "plain card officewait", onclick: () => openPage(f.id) }, h("b", {}, f.title), h("span", { class: "note small" }, `, ${KIND[f.kind]?.[0] ?? ""}, ${f.suggestions} change${f.suggestions === 1 ? "" : "s"} from an agent to review`)))) : null,
    everything.length ? h("section", { class: "isec" }, h("h2", {}, "All files"), results) : null,
    !everything.length ? null : h("details", { class: "isec filesmore filesfold" }, h("summary", {}, "Folders, notebooks and the older pages for one kind of file"), h("p", { class: "note small" }, "Documents, notes and workspace pages each still have a page of their own, with folders and their own tools; the library is where files from your computer are added and organized."), h("div", { class: "row wrap" }, [["docs", "Documents"], ["notes", "Notes"], ["workspace", "Workspace pages"], ["library", "Library: add and organize files"], ...(lab("office") ? [["sheets", "Sheets"], ["slides", "Slides"]] : [])].map(([v, label]) => h("button", { onclick: () => go(v) }, label)))),
    h("section", { class: "isec" }, h("h2", {}, "Start from a template"), h("p", { class: "note", style: "margin: -6px 0 12px" }, "Ready-made files with the parts to fill in marked in [SQUARE BRACKETS]."), h("div", { class: "mgrid wide" }, templates.filter((t) => lab("office") || (t.kind !== "sheet" && t.kind !== "deck")).map(officeTemplateCard))),
    // Ready-made sets of pages (a handbook, a price list) are started from here too: previewed first, and undone in one step.
    (market?.packs ?? []).length
      ? h("section", { class: "isec" }, h("h2", {}, "Ready-made sets of pages"), h("p", { class: "note", style: "margin: -6px 0 12px" }, "A handbook, a price list, a library of procedures: pages your agents follow and you edit to match how you work."), h("div", { class: "mgrid wide" }, market.packs.map((k) => h("article", { class: "mcard tcard" }, h("div", { class: "mhead" }, h("span", { class: "packicon", "aria-hidden": "true" }, k.icon), h("div", {}, h("b", {}, k.name), h("div", { class: "by" }, `${k.pages.length} pages`))), h("p", { class: "mdesc" }, k.summary), h("div", { class: "mfoot" }, h("span", { class: "mono small muted" }, k.added ? "✓ In your files" : "Free, can be undone"), h("button", { class: k.added ? "madd" : "madd primary", onclick: () => (k.added ? openPage(k.added) : packPreview(k)) }, k.added ? "Open" : "Preview and add"))))))
      : null,
  );
  q.dispatchEvent(new Event("input"));
}

/** Office › Documents: letters, proposals and reports, by folder. Agents write them, suggest changes, or read them. */
export async function docsView() {
  const side = h("aside", { class: "side wsside", "aria-label": "Documents" });
  const col = h("main", { class: "center wscenter" });
  const data = await officeLoad("docs", side, col);
  if (!data) return;
  const docs = data.files.filter((f) => f.kind === "doc");
  const org = activeOrg();
  const drawSide = (files = docs) => {
    const groups = new Map<any, any>();
    for (const f of files) (groups.get(f.folder || "") ?? groups.set(f.folder || "", []).get(f.folder || "")).push(f);
    const row = (f) => h("button", { class: `plain wsrow officerow ${ui.ws.open === f.id ? "on" : ""}`, "aria-current": ui.ws.open === f.id ? "true" : null, onclick: () => ((ui.ws.open = f.id), docsView()) }, h("span", { class: "grow" }, f.title), f.suggestions ? h("span", { class: "count", title: "Suggested changes waiting for you" }, String(f.suggestions)) : null);
    fill(
      side,
      h("div", { class: "wssidehead" }, h("button", { class: `plain wshome ${ui.ws.open ? "" : "on"}`, onclick: () => ((ui.ws.open = null), docsView()) }, "Documents"), h("button", { class: "small", onclick: () => officeNew("doc") }, "+ Document")),
      [...groups.keys()].sort((a, b) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b))).map((name) => [h("div", { class: "label officegroup" }, name || (groups.size > 1 ? "No folder" : "All documents")), groups.get(name).map(row)]),
      docs.length ? null : h("p", { class: "note small", style: "padding: 8px 10px" }, "No documents yet."),
    );
  };
  ui.ws.refreshSide = async () => ((ui.ws.data = await api("GET", "workspace/office")), state.view === "docs" && flags.docsSide?.(ui.ws.data.files.filter((f) => f.kind === "doc")));
  flags.docsSide = drawSide;
  drawSide();
  if (ui.ws.open) return renderWsPage(col, ui.ws.open);

  const what = h("input", { placeholder: "e.g. A one-page proposal for a new customer, using our price list", "aria-label": "What should the document say" });
  const who = h("select", { "aria-label": "Agent" }, org.members.map((m) => h("option", { value: m.bot }, m.title)));
  const ask = () =>
    attempt(async () => {
      const text = what.value.trim();
      if (!text) throw new Error("Say what the document should be.");
      const quest = await startTask({ bot: who.value, text: `Write this document: ${text}\n\nBefore you write, look in the workspace for pages that apply (prices, procedures, rules) and follow them. Save the finished document with the workspace tool: action "file", kind "document", with a clear title. Say in your report where it is.`, title: `Write: ${text}`.slice(0, 80) });
      if (quest?.id) go("quest", quest.id);
      else if (quest?.queued) openTask(quest.queued.id);
    }, col);
  const waiting = docs.filter((f) => f.suggestions);
  const q = h("input", { type: "search", placeholder: "Find a document by name or folder", "aria-label": "Find a document" });
  const table = h("div");
  const drawTable = () => {
    const needle = q.value.trim().toLowerCase();
    const shown = docs.filter((f) => !needle || `${f.title} ${f.folder} ${f.summary}`.toLowerCase().includes(needle));
    drawSide(shown);
    fill(
      table,
      shown.length
        ? h(
            "div",
            { class: "card officetable" },
            h(
              "table",
              {},
              h("thead", {}, h("tr", {}, ["Name", "Folder", "Last change", "Who can read it", "Agents' changes"].map((t) => h("th", { scope: "col" }, t)))),
              h(
                "tbody",
                {},
                shown.map((f) =>
                  h(
                    "tr",
                    {},
                    h("td", {}, h("button", { class: "plain link", onclick: () => ((ui.ws.open = f.id), docsView()) }, f.title), f.protected ? h("span", { class: "tag" }, "protected") : null),
                    h("td", {}, f.folder || "—"),
                    h("td", {}, `${f.updatedBy}, ${officeDay(f.updatedAt)}`),
                    h("td", {}, officeWho(f)),
                    h("td", {}, f.protected || f.edit !== "direct" ? "Wait for you" : "Straight away"),
                  ),
                ),
              ),
            ),
          )
        : h("p", { class: "note" }, docs.length ? "No document matches that." : "No documents yet. Start one with + Document, or ask an agent to write one."),
    );
  };
  q.addEventListener("input", drawTable);
  fill(
    col,
    h("div", { class: "officehome" }, h("h1", {}, "Documents"), h("p", { class: "lead" }, "Letters, proposals and reports. You write them, or an agent does; an agent's changes to your document wait for you to accept, unless you let them through.")),
    h("div", { class: "row wrap" }, h("button", { class: "primary", onclick: () => officeNew("doc") }, "+ New document"), h("button", { onclick: () => importOfficeFile(".docx", col) }, "Import a Word file"), q),
    org.members.length ? h("form", { class: "card form officeask", onsubmit: (e) => (e.preventDefault(), ask()) }, h("b", {}, "Or ask an agent to write it"), h("div", { class: "row wrap" }, what, who, h("button", {}, "Give the task")), h("p", { class: "note small" }, "The agent's document appears here when the task is done. It follows your Workspace pages, such as your price list.")) : null,
    waiting.length ? h("section", {}, h("div", { class: "label" }, `Waiting for you (${waiting.length})`), waiting.map((f) => h("button", { class: "plain card officewait", onclick: () => ((ui.ws.open = f.id), docsView()) }, h("b", {}, f.title), h("span", { class: "note small" }, `, ${f.suggestions} suggested change${f.suggestions === 1 ? "" : "s"} to review`)))) : null,
    table,
  );
  drawTable();
}

/** Office › Sheets: files of cells with formulas. Agents read the worked-out values and change cells under the file's rules. */
export async function sheetsView() {
  const side = h("aside", { class: "side wsside", "aria-label": "Sheets" });
  const col = h("main", { class: "center wscenter" });
  const data = await officeLoad("sheets", side, col);
  if (!data) return;
  const files = data.files.filter((f) => f.kind === "sheet");
  const org = activeOrg();
  const make = (body) =>
    attempt(async () => {
      const page = await api("POST", "workspace/sheets", body);
      ui.ws.open = page.id;
      sheetsView();
    }, col);
  const fromCsv = () => {
    const input = h("input", { type: "file", accept: ".csv,text/csv" });
    input.addEventListener("change", async () => {
      const file = input.files?.[0];
      if (!file) return;
      if (file.size > 2_000_000) return toast("That file is larger than 2 MB. Split it into smaller files.");
      make({ title: file.name.replace(/\.csv$/i, ""), csv: await file.text() });
    });
    input.click();
  };
  const groups = new Map<any, any>();
  for (const f of files) (groups.get(f.folder || "") ?? groups.set(f.folder || "", []).get(f.folder || "")).push(f);
  const row = (f) => h("button", { class: `plain wsrow officerow ${ui.ws.open === f.id ? "on" : ""}`, "aria-current": ui.ws.open === f.id ? "true" : null, onclick: () => ((ui.ws.open = f.id), sheetsView()) }, h("span", { class: "grow" }, f.title), f.suggestions ? h("span", { class: "count", title: "Changes waiting for you" }, String(f.suggestions)) : null);
  fill(
    side,
    h("div", { class: "wssidehead" }, h("button", { class: `plain wshome ${ui.ws.open ? "" : "on"}`, onclick: () => ((ui.ws.open = null), sheetsView()) }, "Sheets"), h("button", { class: "small", onclick: () => make({ title: "Untitled" }) }, "+ Sheet")),
    [...groups.keys()].sort((a, b) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b))).map((name) => [h("div", { class: "label officegroup" }, name || (groups.size > 1 ? "No folder" : "All sheets")), groups.get(name).map(row)]),
    files.length ? null : h("p", { class: "note small", style: "padding: 8px 10px" }, "No sheets yet."),
  );
  if (ui.ws.open) return renderSheet(col, ui.ws.open);

  const what = h("input", { placeholder: "e.g. A cash forecast for the next three months, with a total for each month", "aria-label": "What should the sheet work out" });
  const who = h("select", { "aria-label": "Agent" }, org.members.map((m) => h("option", { value: m.bot }, m.title)));
  const ask = () =>
    attempt(async () => {
      const text = what.value.trim();
      if (!text) throw new Error("Say what the sheet should work out.");
      const quest = await startTask({ bot: who.value, text: `Build this sheet: ${text}\n\nUse the sheet tool: create a sheet file with a clear title, then fill it with set. Put headings in row 1, one kind of thing in each column, and use formulas for every total so it recalculates. Say in your report where it is and where its numbers came from.`, title: `Sheet: ${text}`.slice(0, 80) });
      if (quest?.id) go("quest", quest.id);
      else if (quest?.queued) openTask(quest.queued.id);
    }, col);
  const waiting = files.filter((f) => f.suggestions);
  fill(
    col,
    h("div", { class: "officehome" }, h("h1", {}, "Sheets"), h("p", { class: "lead" }, "Budgets, forecasts and lists that calculate. Type numbers and formulas; agents read the results, and their changes to your cells wait for you unless you let them through.")),
    h("div", { class: "row wrap" }, h("button", { class: "primary", onclick: () => make({ title: "Untitled" }) }, "+ New sheet"), h("button", { onclick: fromCsv }, "Import a CSV file"), h("button", { onclick: () => importOfficeFile(".xlsx", col) }, "Import an Excel file")),
    org.members.length ? h("form", { class: "card form officeask", onsubmit: (e) => (e.preventDefault(), ask()) }, h("b", {}, "Or ask an agent to build it"), h("div", { class: "row wrap" }, what, who, h("button", {}, "Give the task")), h("p", { class: "note small" }, "The agent's sheet appears here when the task is done.")) : null,
    waiting.length ? h("section", {}, h("div", { class: "label" }, `Waiting for you (${waiting.length})`), waiting.map((f) => h("button", { class: "plain card officewait", onclick: () => ((ui.ws.open = f.id), sheetsView()) }, h("b", {}, f.title), h("span", { class: "note small" }, ", an agent's changes to review")))) : null,
    files.length
      ? h(
          "div",
          { class: "card officetable" },
          h(
            "table",
            {},
            h("thead", {}, h("tr", {}, ["Name", "Folder", "What is in it", "Last change", "Who can read it"].map((t) => h("th", { scope: "col" }, t)))),
            h("tbody", {}, files.map((f) => h("tr", {}, h("td", {}, h("button", { class: "plain link", onclick: () => ((ui.ws.open = f.id), sheetsView()) }, f.title), f.protected ? h("span", { class: "tag" }, "protected") : null), h("td", {}, f.folder || "—"), h("td", {}, f.summary), h("td", {}, `${f.updatedBy}, ${officeDay(f.updatedAt)}`), h("td", {}, officeWho(f))))),
          ),
        )
      : h("p", { class: "note" }, "No sheets yet. Start one with + New sheet, import a CSV file, or ask an agent to build one."),
  );
}

/** One sheet file: the grid, its formula bar, sheets, charts, the rules for agents, and any changes waiting. */
async function renderSheet(col, id) {
  let page, suggestions, eng;
  try {
    [page, suggestions, eng] = await Promise.all([api("GET", `workspace/pages/${id}`), api("GET", `workspace/suggestions?page=${encodeURIComponent(id)}`), import("/sheet-engine.js")]);
  } catch (err) {
    return fill(col, h("div", { class: "banner error" }, (err as Error).message));
  }
  if (state.view !== "sheets" || ui.ws.open !== id) return;
  const org = activeOrg();
  const file = eng.parseFile(page.markdown);
  ui.sheet ??= {};
  const mem = (ui.sheet[id] ??= { tab: 0, rows: 0, cols: 0 });
  if (mem.tab >= file.sheets.length) mem.tab = 0;
  let value = eng.compute(file);
  let sel = { c1: 0, r1: 0, c2: 0, r2: 0 };
  let active = { col: 0, row: 0 };
  const sheet = () => file.sheets[mem.tab];

  // ----- saving as you type -----
  let rev = page.rev;
  let timer: any = null;
  let saving = Promise.resolve();
  const status = h("span", { class: "wsstatus note small", role: "status" }, "Saved");
  const conflict = h("div");
  const save = () => {
    clearTimeout(timer);
    timer = null;
    status.textContent = "Saving…";
    const markdown = eng.writeFile(file);
    saving = saving.then(async () => {
      try {
        rev = (await api("PUT", `workspace/pages/${id}`, { markdown, baseRev: rev })).rev;
        status.textContent = "Saved";
      } catch (err) {
        status.textContent = "Not saved";
        fill(conflict, h("div", { class: "banner error" }, (err as Error).message, " ", h("button", { class: "small", onclick: () => sheetsView() }, "Reload")));
      }
    });
    return saving;
  };
  const changed = () => {
    status.textContent = "Editing…";
    clearTimeout(timer);
    timer = setTimeout(save, 700);
  };
  ui.wsFlush = () => timer && save();
  ui.wsEditor = { destroy() {}, markdown: () => eng.writeFile(file) };
  const flush = async () => (timer && save(), await saving);

  const title = h("input", { class: "wstitlebox", value: page.title === "Untitled" ? "" : page.title, placeholder: "Untitled", maxlength: 120, "aria-label": "Sheet title" });
  title.addEventListener("change", () => attempt(async () => (await api("PATCH", `workspace/pages/${id}`, { title: (page.title = title.value.trim() || "Untitled") }), ui.ws.refreshSide?.()), col));
  ui.ws.refreshSide = async () => {};

  // ----- cells waiting for the owner -----
  const pending = suggestions.map((s) => ({ s, cells: eng.diffFiles(file, eng.parseFile(s.markdown)) }));
  const waitingRefs = () => new Set<any>(pending.flatMap((p) => p.cells.filter((c) => c.sheet === sheet().name).map((c) => c.ref)));

  // ----- the grid -----
  const bar = h("input", { class: "sheetbar mono", "aria-label": "What is in the selected cell", placeholder: "Type a value, or a formula starting with =" });
  const where = h("span", { class: "sheetwhere mono" }, "A1");
  const gridBox = h("div", { class: "sheetscroll" });
  const chartsBox = h("div", { class: "sheetcharts" });
  const tabsBox = h("div", { class: "sheettabs", role: "tablist", "aria-label": "Sheets in this file" });
  const inputs = new Map<any, any>();
  const selName = () => eng.rangeName(sel);
  const paint = () => {
    const waiting = waitingRefs();
    for (const [ref, input] of inputs) {
      const { col: c, row: r } = eng.parseRef(ref);
      const v = value(mem.tab, c, r);
      if (document.activeElement !== input) input.value = eng.show(v, eng.formatOf(sheet(), c, r));
      const td = input.parentNode;
      td.className = [typeof v === "number" ? "n" : "", eng.isError(v) ? "bad" : "", eng.isLocked(sheet(), c, r) ? "locked" : "", waiting.has(ref) ? "sug" : "", c >= sel.c1 && c <= sel.c2 && r >= sel.r1 && r <= sel.r2 ? "sel" : ""].join(" ");
    }
    where.textContent = selName();
  };
  const commit = (c, r, raw) => {
    const ref = eng.refName(c, r);
    const text = String(raw).trim();
    if ((sheet().cells[ref] ?? "") === text) return;
    if (text === "") delete sheet().cells[ref];
    else sheet().cells[ref] = text.slice(0, 2000);
    value = eng.compute(file);
    paint();
    drawCharts();
    changed();
  };
  const focusCell = (c, r) => inputs.get(eng.refName(c, r))?.focus();
  const drawGrid = () => {
    const used = eng.extent(sheet());
    const rows = Math.min(eng.MAX_ROWS, Math.max(used.rows + 4, 20) + mem.rows);
    const cols = Math.min(eng.MAX_COLS, Math.max(used.cols + 3, 8) + mem.cols);
    inputs.clear();
    const body: any[] = [];
    for (let r = 0; r < rows; r++) {
      const cells = [h("th", { scope: "row" }, String(r + 1))];
      for (let c = 0; c < cols; c++) {
        const ref = eng.refName(c, r);
        const input = h("input", { "aria-label": ref, autocomplete: "off", spellcheck: "false" });
        input.addEventListener("focus", () => {
          input.value = sheet().cells[ref] ?? "";
          bar.value = input.value;
          if (!input.dataset.keep) sel = { c1: c, r1: r, c2: c, r2: r };
          delete input.dataset.keep;
          active = { col: c, row: r };
          paint();
        });
        input.addEventListener("mousedown", (e) => {
          if (!e.shiftKey) return;
          // Shift and click stretches the selection from the cell you were in.
          sel = { c1: Math.min(active.col, c), r1: Math.min(active.row, r), c2: Math.max(active.col, c), r2: Math.max(active.row, r) };
          e.preventDefault();
          paint();
        });
        input.addEventListener("input", () => (bar.value = input.value));
        input.addEventListener("blur", () => (commit(c, r, input.value), paint()));
        input.addEventListener("keydown", (e) => {
          if (e.key === "Enter" || e.key === "ArrowDown") (e.preventDefault(), focusCell(c, Math.min(r + 1, rows - 1)));
          else if (e.key === "ArrowUp") (e.preventDefault(), focusCell(c, Math.max(r - 1, 0)));
          else if (e.key === "Escape") ((input.value = sheet().cells[ref] ?? ""), input.blur());
        });
        inputs.set(ref, input);
        cells.push(h("td", {}, input));
      }
      body.push(h("tr", {}, cells));
    }
    fill(gridBox, h("table", { class: "sheetgrid" }, h("thead", {}, h("tr", {}, h("th", {}), Array.from({ length: cols }, (_, c) => h("th", { scope: "col" }, eng.colName(c))))), h("tbody", {}, body)));
    paint();
  };
  bar.addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    commit(active.col, active.row, bar.value);
    focusCell(active.col, active.row + 1);
  });
  bar.addEventListener("change", () => commit(active.col, active.row, bar.value));

  // ----- charts -----
  const seriesOf = (range) => chartPoints(eng, value, mem.tab, range);
  const drawCharts = () => {
    fill(
      chartsBox,
      sheet().charts.map((ch, i) => {
        const pts = seriesOf(ch.range);
        const max = Math.max(1, ...pts.map((p) => Math.abs(p.v)));
        const words = pts.map((p) => `${p.label} ${eng.show(p.v, "number")}`).join("; ") || "no numbers in that range";
        const picture =
          ch.type === "line" && pts.length > 1
            ? (() => {
                const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
                svg.setAttribute("viewBox", "0 0 300 110");
                svg.setAttribute("class", "sheetline");
                const low = Math.min(0, ...pts.map((p) => p.v));
                const high = Math.max(...pts.map((p) => p.v), low + 1);
                const xy = pts.map((p, n) => `${10 + (280 * n) / (pts.length - 1)},${100 - (90 * (p.v - low)) / (high - low)}`).join(" ");
                svg.innerHTML = `<polyline fill="none" stroke="currentColor" stroke-width="2" points="${xy}"/>`;
                return h("div", {}, svg, h("div", { class: "sheetlinelabels note small" }, pts.map((p) => h("span", {}, p.label))));
              })()
            : h("div", { class: "sheetbars" }, pts.map((p) => h("div", { class: "sheetbarrow" }, h("span", { class: "sheetbarlabel" }, p.label), h("span", { class: "sheetbarfill", style: `width: ${Math.max(1, (Math.abs(p.v) / max) * 100).toFixed(1)}%` }), h("span", { class: "mono small" }, eng.show(p.v, "number")))));
        return h(
          "figure",
          { class: "card sheetchart" },
          h("figcaption", { class: "row" }, h("b", { class: "grow" }, ch.title || "Chart"), h("span", { class: "note small mono" }, eng.rangeName(ch.range)), h("button", { class: "plain small danger", "aria-label": `Remove the chart ${ch.title || ""}`, onclick: () => (sheet().charts.splice(i, 1), drawCharts(), changed()) }, "Remove")),
          h("div", { role: "img", "aria-label": `${ch.type === "line" ? "Line" : "Bar"} chart. ${words}` }, pts.length ? picture : h("p", { class: "note small" }, "There are no numbers in that range yet.")),
        );
      }),
    );
  };

  // ----- sheets in the file -----
  const drawTabs = () =>
    fill(
      tabsBox,
      file.sheets.map((s, i) => h("button", { class: `mpill ${i === mem.tab ? "on" : ""}`, role: "tab", "aria-selected": String(i === mem.tab), onclick: () => ((mem.tab = i), (sel = { c1: 0, r1: 0, c2: 0, r2: 0 }), drawAll()) }, s.name)),
      h("button", { class: "plain small", onclick: () => ((n) => n && (file.sheets.push(eng.parseFile(`!sheet ${n}`).sheets[0]), (mem.tab = file.sheets.length - 1), (value = eng.compute(file)), drawAll(), changed()))(prompt("Name the new sheet", `Sheet ${file.sheets.length + 1}`)) }, "+ Add a sheet"),
      h("button", { class: "plain small", onclick: () => ((n) => n && n.trim() && ((sheet().name = eng.parseFile(`!sheet ${n}`).sheets[0].name), (value = eng.compute(file)), drawAll(), changed()))(prompt("Rename this sheet (formulas in other sheets that use its name will need the new name)", sheet().name)) }, "Rename"),
      file.sheets.length > 1 ? h("button", { class: "plain small danger", onclick: () => confirm(`Remove the sheet “${sheet().name}” and everything in it? You can get it back from History.`) && (file.sheets.splice(mem.tab, 1), (mem.tab = 0), (value = eng.compute(file)), drawAll(), changed()) }, "Remove this sheet") : null,
    );
  const drawAll = () => (drawTabs(), drawGrid(), drawCharts());

  // ----- the toolbar -----
  const format = h("select", { "aria-label": "Number format for the selected cells" }, [["plain", "As typed"], ["number", "Number 1,234.5"], ["money", "Money 1,234.50"], ["percent", "Percent 12%"]].map(([v, t]) => h("option", { value: v }, t)));
  format.addEventListener("change", () => ((sheet().formats = sheet().formats.filter((f) => eng.rangeName(f.range) !== selName())), sheet().formats.push({ range: { ...sel }, format: format.value }), paint(), changed()));
  const touches = (r) => !(r.c2 < sel.c1 || r.c1 > sel.c2 || r.r2 < sel.r1 || r.r1 > sel.r2);
  const addChart = (type) => {
    if (sel.c1 === sel.c2 && sel.r1 === sel.r2) return toast("Select the cells to chart first: click the first cell, then hold Shift and click the last.");
    const name = prompt("Name the chart", "Chart");
    if (name === null) return;
    sheet().charts.push({ type, range: { ...sel }, title: name.trim().slice(0, 80) });
    drawCharts();
    changed();
  };
  const exportCsv = () =>
    attempt(async () => {
      await flush();
      const f = await api("GET", `workspace/sheets/${id}/csv?sheet=${encodeURIComponent(sheet().name)}`);
      const a = h("a", { href: URL.createObjectURL(new Blob([f.csv], { type: "text/csv" })), download: f.name });
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }, col);
  const toolbar = h(
    "div",
    { class: "wstoolbar sheettools", role: "toolbar", "aria-label": "Sheet tools" },
    format,
    h("button", { class: "small", title: "Agents cannot change locked cells", onclick: () => (sheet().locks.push({ ...sel }), paint(), changed(), toast(`${selName()} is locked: agents cannot change it.`)) }, "Lock for agents"),
    h("button", { class: "small", onclick: () => ((sheet().locks = sheet().locks.filter((r) => !touches(r))), paint(), changed()) }, "Unlock"),
    h("button", { class: "small", onclick: () => addChart("bar") }, "Bar chart"),
    h("button", { class: "small", onclick: () => addChart("line") }, "Line chart"),
    h("button", { class: "small", onclick: () => ((mem.rows += 10), drawGrid()) }, "+ Rows"),
    h("button", { class: "small", onclick: () => ((mem.cols += 4), drawGrid()) }, "+ Columns"),
    h("button", { class: "small", onclick: exportCsv }, "Export CSV"),
    h("button", { class: "small", onclick: () => downloadFrom(`workspace/pages/${id}/xlsx`, `${page.title}.xlsx`, col) }, "Excel file (.xlsx)"),
    status,
  );

  // ----- changes waiting -----
  const labelOf = (c) => ((s) => (s ? ((at) => (at ? eng.show(eng.literal(s.cells[eng.refName(0, at.row)] ?? "")) : ""))(eng.parseRef(c.ref)) : ""))(file.sheets.find((x) => x.name === c.sheet));
  const decide = (sg, decision) =>
    attempt(async () => {
      await flush();
      try {
        await api("POST", `workspace/suggestions/${sg.id}`, { decision });
      } catch (err) {
        if ((err as { status?: number }).status !== 409 || !confirm(`${(err as Error).message}\n\nUse the agent's version of the sheet? Your newer cells stay in its history.`)) throw err;
        await api("POST", `workspace/suggestions/${sg.id}`, { decision, replace: true });
      }
      loadPageSuggestions();
      sheetsView();
    }, col);
  const waitingBox = pending.length
    ? h(
        "section",
        { class: "sheetwaiting" },
        h("div", { class: "label" }, `Waiting for you (${pending.length})`),
        pending.map(({ s: sg, cells }) =>
          h(
            "div",
            { class: "card form" },
            h("div", {}, h("b", {}, sg.authorName), sg.note ? h("span", { class: "note small" }, `, ${sg.note}`) : null),
            h("table", { class: "sheetdiff" }, h("tbody", {}, cells.slice(0, 40).map((c) => h("tr", {}, h("td", {}, `${file.sheets.length > 1 ? `${c.sheet} › ` : ""}${c.ref}${c.ref && labelOf(c) && !/^[A]\d+$/.test(c.ref) ? ` ${labelOf(c)}` : ""}`), h("td", { class: "mono" }, `${c.from || "(empty)"} → ${c.to || "(empty)"}`))))),
            cells.length > 40 ? h("p", { class: "note small" }, `and ${cells.length - 40} more cells`) : null,
            h("div", { class: "row" }, h("button", { class: "small primary", onclick: () => decide(sg, "accept") }, cells.length === 1 ? "Accept" : `Accept all ${cells.length}`), h("button", { class: "small", onclick: () => decide(sg, "decline") }, "Decline")),
          ),
        ),
        h("p", { class: "note small" }, "The cells an agent wants to change are outlined in the grid. Nothing changes until you accept."),
      )
    : null;

  // ----- the panel: who can see it, how agents change it, asking an agent -----
  const patch = (body, then?) => attempt(async () => (Object.assign(page, await api("PATCH", `workspace/pages/${id}`, body)), then?.()), col);
  const groupsOf = [...new Set<any>(org.members.map((m) => m.department))];
  const whoSel = h("select", { "aria-label": "Who can see it" }, [["everyone", "Every agent"], ["some", "Only some groups"], ["private", "Private: no agent sees it"]].map(([v, t]) => h("option", { value: v, selected: v === (page.access.private ? "private" : page.access.everyone ? "everyone" : "some") }, t)));
  const groupBox = h("div", { class: "sheetgroups" });
  const drawGroups = () => fill(groupBox, whoSel.value === "some" ? groupsOf.map((g) => h("label", { class: "power" }, h("input", { type: "checkbox", checked: page.access.departments.includes(g), onchange: (e) => patch({ access: { departments: e.target.checked ? [...page.access.departments, g] : page.access.departments.filter((x) => x !== g) } }) }), g)) : null);
  whoSel.addEventListener("change", () => patch({ access: whoSel.value === "everyone" ? { everyone: true } : whoSel.value === "private" ? { private: true } : { departments: page.access.departments } }, drawGroups));
  drawGroups();
  const edit = h("select", { "aria-label": "When agents want to change it" }, [["suggest", "They suggest; I accept or decline"], ["direct", "They change it straight away"]].map(([v, t]) => h("option", { value: v, selected: page.edit === v }, t)));
  edit.addEventListener("change", () => patch({ edit: edit.value }));
  const protect = h("input", { type: "checkbox", checked: page.protected, onchange: (e) => patch({ protected: e.target.checked }) });
  const folder = h("input", { value: page.folder, placeholder: "e.g. Finance", maxlength: 60, "aria-label": "Folder" });
  folder.addEventListener("change", () => patch({ folder: folder.value }));
  const giveTo = h("select", { "aria-label": "Agent" }, org.members.map((m) => h("option", { value: m.bot }, m.title)));
  const giveWhat = h("textarea", { rows: 2, placeholder: "e.g. Update March with this week's numbers and say what changed.", "aria-label": "What to do" });
  const give = () =>
    attempt(async () => {
      await flush();
      const what = giveWhat.value.trim() || `Check the sheet “${page.title}” and say what you find.`;
      const quest = await startTask({ bot: giveTo.value, text: `${what}\n\nWork on the Office sheet “${page.title}” (file ${id}) with the sheet tool: read it first, change cells with set and a one-line note, leave locked cells alone, and say in your report what you changed.`, title: what.slice(0, 80) });
      if (quest?.id) go("quest", quest.id);
      else if (quest?.queued) openTask(quest.queued.id);
    }, col);
  const aside = h(
    "aside",
    { class: "wspanel" },
    h("div", { class: "label" }, "Who can see it"),
    whoSel,
    groupBox,
    h("div", { class: "label" }, "When agents want to change it"),
    edit,
    h("label", { class: "power" }, protect, "Protected: agents never change it directly"),
    h("p", { class: "note small" }, "Agents can never change a locked cell, whatever is set here."),
    levelPicker(page, id),
    h("div", { class: "label" }, "Folder"),
    folder,
    org.members.length ? [h("div", { class: "label" }, "Ask an agent about this sheet"), giveTo, giveWhat, h("button", { class: "small", onclick: give }, "Give the task")] : null,
    h("div", { class: "row wrap wspanelend" }, h("button", { class: "small", onclick: async () => (await flush(), pageHistory(page)) }, "History"), h("button", { class: "small danger", onclick: () => confirm(`Delete “${page.title}”? You can restore it from the Workspace, under Deleted.`) && attempt(async () => (await api("DELETE", `workspace/pages/${id}`), (ui.ws.open = null), sheetsView()), col) }, "Delete")),
  );

  fill(
    col,
    h(
      "div",
      { class: "wspage sheetpage" },
      h(
        "article",
        { class: "wsdoc sheetdoc" },
        h("nav", { class: "wstrail note small", "aria-label": "Where this is" }, h("button", { class: "plain link", onclick: () => ((ui.ws.open = null), sheetsView()) }, "Sheets"), page.folder ? ` › ${page.folder}` : ""),
        h("div", { class: "wshead" }, title),
        conflict,
        waitingBox,
        toolbar,
        h("div", { class: "sheetbarrowtop" }, where, h("span", { class: "mono note small", "aria-hidden": "true" }, "fx"), bar),
        gridBox,
        tabsBox,
        chartsBox,
        h("p", { class: "note small" }, "Start a formula with =, for example =SUM(B2:B6) or =B2*1.1. To select several cells, click the first, then hold Shift and click the last."),
      ),
      aside,
    ),
  );
  drawAll();
}

/** Office › Notes: quick notes in notebooks, with tags. A note is private until the owner shares it. */
export async function notesView() {
  const side = h("aside", { class: "side wsside notesside", "aria-label": "Notes" });
  const col = h("main", { class: "center wscenter" });
  const data = await officeLoad("notes", side, col);
  if (!data) return;
  ui.notes ??= { notebook: null, tag: null, q: "" };
  const f0 = ui.notes;
  const drawSide = (files = ui.ws.data.files) => {
    const notes = files.filter((f) => f.kind === "note");
    const notebooks = [...new Set<any>(notes.map((n) => n.folder).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    const tags = [...new Set<any>(notes.flatMap((n) => n.tags))].sort();
    if (f0.notebook && !notebooks.includes(f0.notebook)) f0.notebook = null;
    if (f0.tag && !tags.includes(f0.tag)) f0.tag = null;
    const needle = f0.q.trim().toLowerCase();
    const shown = notes.filter((n) => (!f0.notebook || n.folder === f0.notebook) && (!f0.tag || n.tags.includes(f0.tag)) && (!needle || `${n.title} ${n.summary} ${n.tags.join(" ")} ${n.folder} ${n.attached ?? ""}`.toLowerCase().includes(needle)));
    const q = h("input", { type: "search", value: f0.q, placeholder: "Search notes", "aria-label": "Search notes" });
    q.addEventListener("input", () => ((f0.q = q.value), drawSide(), side.querySelector("input[type=search]")?.focus()));
    const pick = (label, on, set, n) => h("button", { class: `plain wsrow officerow ${on ? "on" : ""}`, "aria-pressed": String(on), onclick: () => (set(), drawSide()) }, h("span", { class: "grow" }, label), h("span", { class: "note small" }, String(n)));
    fill(
      side,
      h("div", { class: "wssidehead" }, h("button", { class: `plain wshome ${ui.ws.open ? "" : "on"}`, onclick: () => ((ui.ws.open = null), notesView()) }, "Notes"), h("button", { class: "small", onclick: () => officeNew("note", f0.notebook ?? "") }, "+ Note")),
      h("button", { class: "plain small clipbtn", onclick: () => ((address) => address && attempt(async () => ((ui.ws.open = (await api("POST", "workspace/clip", { url: address })).id), toast("Saved as a note. It is private until you share it."), notesView()), side))(prompt("Save a web page as a note.\n\nPaste the page's address:")) }, "Save a web page as a note"),
      q,
      h("div", { class: "label officegroup" }, "Notebooks"),
      pick("All notes", !f0.notebook, () => (f0.notebook = null), notes.length),
      notebooks.map((name) => pick(name, f0.notebook === name, () => (f0.notebook = name), notes.filter((n) => n.folder === name).length)),
      tags.length ? [h("div", { class: "label officegroup" }, "Tags"), h("div", { class: "officetags" }, tags.map((t) => h("button", { class: `mpill ${f0.tag === t ? "on" : ""}`, "aria-pressed": String(f0.tag === t), onclick: () => ((f0.tag = f0.tag === t ? null : t), drawSide()) }, t)))] : null,
      h("div", { class: "label officegroup" }, `${shown.length} note${shown.length === 1 ? "" : "s"}`),
      shown.map((n) =>
        h(
          "button",
          { class: `plain notecard ${ui.ws.open === n.id ? "on" : ""}`, "aria-current": ui.ws.open === n.id ? "true" : null, onclick: () => ((ui.ws.open = n.id), notesView()) },
          h("b", {}, n.title),
          n.summary ? h("span", { class: "notesum" }, n.summary.slice(0, 110)) : null,
          h("span", { class: "note small" }, `${officeDay(n.updatedAt)}${n.folder ? `, ${n.folder}` : ""}${n.access.private ? ", private" : ", shared with agents"}`),
        ),
      ),
      notes.length ? null : h("p", { class: "note small", style: "padding: 8px 10px" }, "No notes yet."),
    );
  };
  ui.ws.refreshSide = async () => ((ui.ws.data = await api("GET", "workspace/office")), state.view === "notes" && drawSide());
  drawSide();
  if (ui.ws.open) return renderWsPage(col, ui.ws.open);
  fill(
    col,
    h("div", { class: "officehome" }, h("h1", {}, "Notes"), h("p", { class: "lead" }, "Quick notes, meeting notes and ideas. A note is private: no agent can find or read it, and it is never sent to an AI model, until you choose who can see it or ask for the words in an attached picture to be read.")),
    h("div", { class: "row wrap" }, h("button", { class: "primary", onclick: () => officeNew("note", f0.notebook ?? "") }, "+ New note")),
    h("div", { class: "card form" }, h("b", {}, "What a note can become"), h("ul", {}, h("li", {}, "A task: open the note and give it to an agent."), h("li", {}, "A document, when it grows into a letter or proposal."), h("li", {}, "A Workspace page, when it becomes a procedure agents should follow."), h("li", {}, "Something your agents remember, in Memory."))),
  );
}

/** Security: people, their roles, and how everyone signs in. */
export async function securityView() {
  ui.body.className = "body";
  ui.log = null;
  const col = h("div", { class: "integrations security" });
  fill(ui.body, h("main", { class: "center" }, col));
  let data;
  try {
    data = await api("GET", "people");
  } catch (err) {
    // A member cannot see other people, but still manages their own sign-in.
    data = { enabled: true, people: [], settings: null, roles: [], me: state.me?.person ?? null, own: true, why: (err as Error).message };
  }
  if (state.view !== "security") return;
  const again = () => securityView();
  const act = (fn) => attempt(async () => (await fn(), again()), col);
  const head = h("div", {}, h("h1", {}, "Security"), h("p", { class: "lead" }, "Who can open Talqava, how they prove who they are, and what each person may do. Your agents' limits are on each agent's page and under Organization › Access."));
  const passwordHelp = "At least 12 characters. A few unrelated words work well.";

  // Not set up yet: this computer is trusted, as it always was. The owner can add people.
  if (!data.enabled) {
    const name = h("input", { placeholder: "Your name", autocomplete: "name", "aria-label": "Your name" });
    const email = h("input", { type: "email", placeholder: "Your email", autocomplete: "username", "aria-label": "Your email" });
    const pw = h("input", { type: "password", placeholder: "A password", autocomplete: "new-password", "aria-label": "A password" });
    return fill(
      col,
      head,
      securityCenter(),
      guaranteesCard(),
      h("div", { class: "card form" }, h("b", {}, "Right now: one person, no sign-in"), h("p", { class: "note" }, "Anyone who can use this computer can open Talqava and do everything. That is fine for one owner on their own computer.")),
      !lab("company") ? h("p", { class: "note" }, "Features for a company with several people (each with their own sign-in and role, single sign-on, and rules for sensitive information) are set aside. Switch them on under Settings › Labs.") : h(
        "form",
        { class: "card form", onsubmit: (e) => (e.preventDefault(), confirm("Turn on people and sign-in?\n\nFrom now on Talqava asks everyone, including you on this computer, to sign in. Keep your password safe: if you forget it, see “If something goes wrong” in the Security guide.") && attempt(async () => (await api("POST", "people/start", { name: name.value, email: email.value, password: pw.value }), boot()), col)) },
        h("b", {}, "Add people, each with their own sign-in and role"),
        h("p", { class: "note" }, "Start by making your own account. You become the Owner. Then add the others and choose what each may do."),
        name,
        email,
        pw,
        h("p", { class: "note small" }, passwordHelp),
        h("div", {}, h("button", { class: "primary" }, "Turn on people and sign-in")),
      ),
      lab("company") ? sensitivitySection(true) : null,
      sentSection(),
      guardrailsSection(true),
      securityOpsSection(true),
      backupSection(true),
    ), securityTabs(col, !lab("company"));
  }

  const me = data.me;
  const admin = me && (me.role === "owner" || me.role === "admin");

  // ----- your own sign-in -----
  const stepBox = h("div");
  const startStep = () =>
    attempt(async () => {
      const s = await api("POST", "me/second-step");
      const code = h("input", { inputmode: "numeric", placeholder: "6-digit code", maxlength: 7, "aria-label": "Code from your authenticator app" });
      fill(
        stepBox,
        h("ol", {}, h("li", {}, "Open an authenticator app on your phone (any app that shows 6-digit codes)."), h("li", {}, "Add an account by typing this key: ", h("code", { class: "stepkey" }, s.key), " ", h("a", { href: s.link }, "or open it on this device")), h("li", {}, "Type the 6-digit code the app shows:")),
        h("form", { class: "row", onsubmit: (e) => (e.preventDefault(), attempt(async () => (await api("POST", "me/second-step/confirm", { code: code.value }), toast("Your second step is on."), boot()), col)) }, code, h("button", { class: "primary" }, "Turn on")),
      );
      code.focus();
    }, col);
  const cur = h("input", { type: "password", placeholder: "Current password", autocomplete: "current-password", "aria-label": "Current password" });
  const next = h("input", { type: "password", placeholder: "New password", autocomplete: "new-password", "aria-label": "New password" });
  const mine = me
    ? h(
        "section",
        { class: "isec" },
        h("h2", {}, "Your sign-in"),
        h(
          "div",
          { class: "card form" },
          h("div", { class: "row" }, h("div", { class: "grow" }, h("b", {}, me.name), h("div", { class: "note small" }, `${me.email}, ${state.me?.role?.name ?? me.role}`)), h("span", { class: `chip ${me.secondStep ? "on" : ""}` }, me.secondStep ? "Second step on" : "No second step")),
          state.me?.mustSetUpSecondStep ? h("div", { class: "banner error" }, "Your organization requires a second step. Set it up now to carry on.") : null,
          h("p", { class: "note" }, "A second step means a stolen password is not enough: signing in also needs a code from an app on your phone."),
          h("div", {}, h("button", { class: me.secondStep ? "" : "primary", onclick: startStep }, me.secondStep ? "Set it up again (new phone)" : "Set up a second step")),
          stepBox,
          h("form", { class: "form", onsubmit: (e) => (e.preventDefault(), attempt(async () => (await api("POST", "me/password", { current: cur.value, password: next.value }), toast("Password changed. Sign in again."), showLogin()), col)) }, h("b", {}, "Change your password"), cur, next, h("p", { class: "note small" }, passwordHelp), h("div", {}, h("button", {}, "Change password"))),
        ),
      )
    : null;
  if (data.own) return fill(col, head, mine, h("p", { class: "note" }, "Only owners, administrators, managers and auditors see the list of people."));

  // ----- people -----
  const roleSelect = (value, onchange, withOwner = false) => h("select", { "aria-label": "Role", onchange }, data.roles.filter((r) => withOwner || r.id !== "owner").map((r) => h("option", { value: r.id, selected: r.id === value }, r.name)));
  const row = (p) =>
    h(
      "tr",
      {},
      h("td", {}, h("b", {}, p.name), p.id === me?.id ? h("span", { class: "note small" }, ", you") : null, h("div", { class: "note small" }, p.email)),
      h("td", {}, admin && p.role !== "owner" && p.id !== me.id ? roleSelect(p.role, (e) => act(() => api("PATCH", `people/${p.id}`, { role: e.target.value }))) : data.roles.find((r) => r.id === p.role)?.name ?? p.role),
      h("td", {}, h("span", { class: `chip ${p.secondStep ? "on" : ""}` }, p.secondStep ? "On" : "Not set up"), p.locked ? h("span", { class: "chip warn" }, "Locked") : null, p.active === false ? h("span", { class: "chip bad" }, "Switched off by the directory") : null),
      h("td", {}, p.lastSignIn ? when(p.lastSignIn) : "Never"),
      h(
        "td",
        {},
        admin && p.id !== me.id && (p.role !== "owner" || me.role === "owner")
          ? h(
              "div",
              { class: "row wrap" },
              h("button", { class: "small", onclick: () => ((pw) => pw && act(() => api("POST", `people/${p.id}/password`, { password: pw })))(prompt(`A new password for ${p.name} (${passwordHelp.toLowerCase()}) Tell it to them in person; they should change it after signing in.`)) }, "New password"),
              p.secondStep ? h("button", { class: "small", onclick: () => confirm(`Take off ${p.name}'s second step? Do this only if they lost their phone, and you are sure it is them asking.`) && act(() => api("POST", `people/${p.id}/clear-second-step`)) }, "Lost phone") : null,
              p.role !== "owner" ? h("button", { class: "small danger", onclick: () => confirm(`Remove ${p.name}? They are signed out at once and can no longer open Talqava.`) && act(() => api("DELETE", `people/${p.id}`)) }, "Remove") : null,
            )
          : null,
      ),
    );
  const nName = h("input", { placeholder: "Name", "aria-label": "Name" });
  const nEmail = h("input", { type: "email", placeholder: "Email", "aria-label": "Email" });
  const nPw = h("input", { type: "password", placeholder: "A first password", autocomplete: "new-password", "aria-label": "A first password" });
  const nRole = roleSelect("member", null);
  const sessions = h("div");
  const showSessions = () => attempt(async () => fill(sessions, h("ul", {}, (await api("GET", "people/sessions")).map((x) => h("li", {}, h("b", {}, x.name), `, signed in ${when(x.createdAt)}, last active ${when(x.seenAt)}`, h("div", { class: "note small" }, x.device || "Unknown device"))))), col);
  const st = data.settings;
  const networks = h("textarea", { rows: 3, placeholder: "203.0.113.0/24", "aria-label": "Approved networks" }, (st?.networks ?? []).join("\n"));
  fill(
    col,
    head,
    securityCenter(),
      guaranteesCard(),
    mine,
    h(
      "section",
      { class: "isec" },
      h("h2", {}, `People (${data.people.length})`),
      h("div", { class: "card officetable" }, h("table", {}, h("thead", {}, h("tr", {}, ["Person", "Role", "Second step", "Last sign-in", ""].map((t) => h("th", { scope: "col" }, t)))), h("tbody", {}, data.people.map(row)))),
      admin
        ? h("form", { class: "card form", onsubmit: (e) => (e.preventDefault(), act(async () => (await api("POST", "people", { name: nName.value, email: nEmail.value, password: nPw.value, role: nRole.value }), toast(`${nName.value} can now sign in.`)))) }, h("b", {}, "Add a person"), h("div", { class: "row wrap" }, nName, nEmail, nRole), nPw, h("p", { class: "note small" }, `${passwordHelp} Tell it to them in person; they change it after signing in.`), h("div", {}, h("button", { class: "primary" }, "Add person")))
        : null,
    ),
    h("section", { class: "isec" }, h("h2", {}, "What each role may do"), h("div", { class: "card form" }, h("dl", { class: "roles" }, data.roles.map((r) => [h("dt", {}, r.name), h("dd", {}, r.may)])), h("p", { class: "note small" }, "Roles are enforced by the app itself, not just hidden on screen. Limiting a manager or member to their own groups is not built yet: a manager can change the whole chart."))),
    admin
      ? h(
          "section",
          { class: "isec" },
          h("h2", {}, "Rules for everyone"),
          h(
            "div",
            { class: "card form" },
            h("label", { class: "power" }, h("input", { type: "checkbox", checked: st.requireSecondStep, onchange: (e) => (!e.target.checked || me.secondStep || confirm("You have not set up your own second step yet. If you require it, you will be asked to set it up before you can do anything else. Carry on?") ? act(() => api("PUT", "people/settings", { requireSecondStep: e.target.checked })) : again()) }), "Require a second step for everyone"),
            h("p", { class: "note small" }, "Anyone without one is asked to set it up the next time they sign in, before they can do anything else."),
            h("label", {}, "Sign people out after this long without activity", h("select", { onchange: (e) => act(() => api("PUT", "people/settings", { idleMinutes: Number(e.target.value) })) }, st.idleChoices.map((m) => h("option", { value: m, selected: m === st.idleMinutes }, m < 120 ? `${m / 60} hour` : m < 2880 ? `${m / 60} hours` : `${m / 1440} days`)))),
            h("label", { class: "power" }, h("input", { type: "checkbox", checked: st.askAgain, onchange: (e) => act(() => api("PUT", "people/settings", { askAgain: e.target.checked })) }), `Ask for the password again before changes to people, rules or security (at most every ${st.confirmMinutes} minutes)`),
            h("label", { class: "power" }, h("input", { type: "checkbox", checked: st.twoAdmins, disabled: !st.twoAdmins && st.admins < 2, onchange: (e) => act(() => api("PUT", "people/settings", { twoAdmins: e.target.checked })) }), "Two administrators must agree on security changes: one asks, a different one approves"),
            st.admins < 2 ? h("p", { class: "note small" }, "This needs at least two people who are owner or administrator.") : null,
            h("label", {}, "Only allow signing in from these networks", networks),
            h("p", { class: "note small" }, "One range on each line, such as 203.0.113.0/24, or a single address. Leave empty to allow any network. The computer Talqava runs on is always allowed."),
            h("div", {}, h("button", { onclick: () => act(() => api("PUT", "people/settings", { networks: networks.value })) }, "Save the networks")),
            h("div", { class: "row wrap" }, h("button", { onclick: showSessions }, "See who is signed in"), h("button", { class: "danger", onclick: () => confirm("Sign everyone else out? They will need to sign in again. You stay signed in.") && act(async () => toast(`${(await api("POST", "people/sign-out-all")).ended} session(s) ended.`)) }, "Sign everyone else out")),
            sessions,
          ),
        )
      : null,
    admin ? waitingChangesSection() : null,
    admin ? ssoSection() : null,
    admin ? directorySection() : null,
    sensitivitySection(admin),
    admin || ["auditor", "manager"].includes(me?.role) ? sentSection() : null,
    guardrailsSection(admin),
    securityOpsSection(admin),
    admin || me?.role === "auditor" ? backupSection(admin) : null,
  );
  securityTabs(col);
}

/** Splits the Security page into tabs: each section belongs to one, and only the chosen tab's sections show. */
const SECURITY_TABS = [["overview", "Overview"], ["people", "People and sign-in"], ["info", "Information"], ["agents", "Agents"], ["watching", "Watching"], ["backups", "Backups"]];
function securityTabs(col, onePage = false) {
  const tabOf = (el) => {
    if (el.classList.contains("seccenter")) return "overview";
    const title = el.querySelector("h2")?.textContent ?? "";
    return /^What agents cannot/.test(title) ? "overview" : /^(Sensitive information|What was sent)/.test(title) ? "info" : /^Agent guardrails/.test(title) ? "agents" : /^Alerts and reviews/.test(title) ? "watching" : /^Backups/.test(title) ? "backups" : "people";
  };
  const sections = [...col.children].slice(1);
  for (const el of sections) el.dataset.tab = tabOf(el);
  // One owner on their own computer gets one page: where things stand, what agents cannot get around, the agents'
  // rules, backups and the way to add people. Rules for sensitive information and alerts belong to a company.
  if (onePage) {
    for (const el of sections) el.hidden = el.dataset.tab === "info" || el.dataset.tab === "watching";
    return;
  }
  const have = new Set<any>(sections.map((el) => el.dataset.tab));
  if (state.me?.mustSetUpSecondStep) ui.securityTab = "people";
  if (!have.has(ui.securityTab)) ui.securityTab = "overview";
  const bar = h("div", { class: "pills sectabs", role: "tablist", "aria-label": "Parts of Security" });
  const show = () => {
    for (const el of sections) el.hidden = el.dataset.tab !== ui.securityTab;
    fill(bar, SECURITY_TABS.filter(([id]) => have.has(id)).map(([id, label]) => h("button", { class: `mpill ${ui.securityTab === id ? "on" : ""}`, role: "tab", "aria-selected": String(ui.securityTab === id), onclick: () => ((ui.securityTab = id), show()) }, label)));
  };
  col.children[0].after(bar);
  col.addEventListener("securitytab", (e) => ((ui.securityTab = e.detail), show(), bar.scrollIntoView({ block: "start" })));
  show();
}

/** Security › Backups and stored data: whether the disk is encrypted, encrypted backups, and testing a restore. */
function backupSection(canEdit) {
  const box = h("section", { class: "isec" }, h("h2", {}, "Backups and stored data"));
  const draw = async () => {
    let b;
    try {
      b = await api("GET", "security-ops/backup");
    } catch (err) {
      return fill(box, h("h2", {}, "Backups and stored data"), h("div", { class: "banner error" }, (err as Error).message));
    }
    const act = (fn, done?) => attempt(async () => ((r) => (done && toast(typeof done === "function" ? done(r) : done), draw()))(await fn()), box);
    const pass = h("input", { type: "password", autocomplete: "new-password", placeholder: b.ready ? "A new passphrase (to replace the one in use)" : "A passphrase for your backups, at least 12 characters", "aria-label": "Backup passphrase" });
    const where = h("input", { value: b.folder, placeholder: "The folder backups are kept in", "aria-label": "Backup folder" });
    const ask = (what) => prompt(`${what}\n\nType your backup passphrase:`);
    const size = (n) => (n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1000))} KB`);
    // Restore one backup in place. It asks for the passphrase, gets the backup ready, and is finished by opening Talqava again.
    const restoreHere = async (x) => {
      const pw = h("input", { id: "restore-pass", type: "password", autocomplete: "off", placeholder: "Your backup passphrase", "aria-label": "Backup passphrase" });
      const said = await libDialog(
        `Restore the backup of ${when(x.at)}?`,
        h("div", { class: "composeform" }, h("p", { class: "note" }, "Everything in Talqava goes back to how it was then: settings, chats, tasks, pages, files and memory. What you have now is not deleted. It is moved into a folder of its own, and you can put it back."), h("label", {}, "Backup passphrase", pw), h("p", { class: "note small" }, "Nothing changes until you quit Talqava and open it again.")),
        [["Get it ready", () => ({ p: pw.value }), true]],
      );
      if (said?.p) act(() => api("POST", "security-ops/backup/restore-here", { passphrase: said.p, name: x.name }), (r) => `Ready: ${r.files} files. Quit Talqava and open it again to finish.`);
    };
    fill(
      box,
      h("h2", {}, "Backups and stored data"),
      b.waiting
        ? h("div", { class: "banner restorewait", role: "status" }, h("div", { class: "grow" }, h("b", {}, b.waiting.undo ? "Ready to put back what you had. " : "A restore is ready. "), `Quit Talqava and open it again to finish: ${b.waiting.undo ? b.waiting.from : `the backup ${b.waiting.from}`}. Until then nothing has changed.`), canEdit ? h("button", { class: "small", onclick: () => act(() => api("POST", "security-ops/backup/restore-cancel"), "Called off. Nothing was changed.") }, "Call it off") : null)
        : b.restored
          ? h("div", { class: "banner restorewait" }, h("div", { class: "grow" }, h("b", {}, b.restored.undo ? "What you had was put back " : "Restored "), `${when(b.restored.at)}${b.restored.undo ? "." : `, from ${b.restored.from}.`} `, b.restored.keptHere ? `What was there before is kept in the folder ${b.restored.kept}, beside Talqava's data.` : ""), canEdit && b.restored.keptHere ? h("button", { class: "small", onclick: () => confirm("Put back what you had before this restore?\n\nIt is got ready now and put in place when you quit Talqava and open it again. What you have now is kept in a folder of its own.") && act(() => api("POST", "security-ops/backup/restore-undo"), "Ready. Quit Talqava and open it again to finish.") }, "Put it back") : null)
          : null,
      h("div", { class: "card form" }, h("div", { class: "row" }, h("b", { class: "grow" }, "This computer's disk"), h("span", { class: `chip ${b.disk.state === "on" ? "on" : b.disk.state === "off" ? "bad" : ""}` }, b.disk.state === "on" ? "Encrypted" : b.disk.state === "off" ? "Not encrypted" : "Could not check")), h("p", { class: "note" }, b.disk.words), h("p", { class: "note small" }, "Talqava relies on your computer's disk encryption for what is stored here, and encrypts every backup itself.")),
      h(
        "div",
        { class: "card form" },
        h("div", { class: "row" }, h("b", { class: "grow" }, "Encrypted backups"), h("span", { class: `chip ${b.ready ? "on" : ""}` }, b.ready ? (b.nightly ? "Every night" : "By hand") : "Not set up")),
        h("p", { class: "note" }, "One file with your settings, chats, tasks, pages, documents, memory, Library files and audit record, encrypted with a passphrase only you know. Keep the folder somewhere that is copied off this computer. Working copies of repositories are left out; they can be made again."),
        canEdit ? [pass, where, h("div", { class: "row wrap" }, h("button", { class: b.ready ? "" : "primary", onclick: () => act(() => api("PUT", "security-ops/backup", { ...(pass.value ? { passphrase: pass.value } : {}), folder: where.value }), b.ready ? "Saved." : "Backups are set up. Write the passphrase down somewhere safe: without it a backup cannot be opened.") }, b.ready ? "Save" : "Set up backups"), b.ready ? h("label", { class: "power" }, h("input", { type: "checkbox", checked: b.nightly, onchange: (e) => act(() => api("PUT", "security-ops/backup", { nightly: e.target.checked })) }), "Make one every night") : null)] : null,
        b.ready
          ? [
              h("p", { class: "note small" }, `${b.lastAt ? `Last backup ${when(b.lastAt)} (${b.lastFiles} files).` : "No backup made yet."} ${b.lastTestedAt ? `A restore was last tested ${when(b.lastTestedAt)}.` : "A restore has never been tested."} The newest ${b.keep} are kept.`),
              canEdit
                ? h(
                    "div",
                    { class: "row wrap" },
                    h("button", { class: "primary", onclick: () => act(() => api("POST", "security-ops/backup/now"), (r) => `Backup made: ${r.files} files, ${size(r.bytes)}.${r.skipped.length ? ` ${r.skipped.length} very large files were left out.` : ""}`) }, "Back up now"),
                    h("button", { onclick: () => ((p) => p && act(() => api("POST", "security-ops/backup/test", { passphrase: p }), (r) => `It works: ${r.files} files were read back from ${r.name}. Nothing was changed.`))(ask("Test a restore: Talqava opens the newest backup and reads every file back, without changing anything.")) }, "Test a restore"),
                    h("button", { class: "plain", onclick: () => ((p) => p && act(() => api("POST", "security-ops/backup/restore", { passphrase: p }), (r) => `${r.files} files were written to ${r.folder}. Your current data was not touched.`))(ask("Restore the newest backup into a new folder next to Talqava's data folder. Your current data is not touched; the Security guide says how to switch to the restored copy.")) }, "Restore into a new folder"),
                  )
                : null,
              b.backups.length
                ? h(
                    "div",
                    { class: "backuplist" },
                    h("div", { class: "label" }, "Your backups"),
                    b.backups.map((x) => h("div", { class: "row backuprow" }, h("div", { class: "grow" }, h("b", {}, when(x.at)), h("span", { class: "note small" }, `, ${size(x.bytes)}, ${x.name}`)), canEdit ? h("button", { class: "small", onclick: () => restoreHere(x) }, "Restore this one…") : null)),
                  )
                : null,
            ]
          : null,
      ),
    );
  };
  draw();
  return box;
}

/** Security › Single sign-on: people sign in through the company's identity provider. */
/** Security: changes one administrator asked for that wait for a different one to approve. Shown only when there are any. */
/** Security › Sensitive information: what left this computer on one day. Names and counts only, never the content. */
function sentSection() {
  const body = h("div", { class: "card form" }, h("p", { class: "note" }, "Loading…"));
  const table = (heads, rows) => h("div", { class: "officetable" }, h("table", {}, h("thead", {}, h("tr", {}, heads.map((t) => h("th", { scope: "col" }, t)))), h("tbody", {}, rows)));
  const num = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const time = (at) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const dayWords = (day, i) => (i === 0 ? "Today" : new Date(`${day}T12:00`).toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" }));
  const draw = async (day?) => {
    const d = await api("GET", `sent${day ? `?day=${day}` : ""}`).catch(() => null);
    if (!d) return fill(body, h("p", { class: "note" }, "This could not be loaded."));
    const out = d.ai.filter((a) => !a.local);
    const here = d.ai.filter((a) => a.local);
    const nothing = !d.ai.length && !d.items.length && !d.services.length && !d.web.length;
    fill(
      body,
      h("label", {}, "Day", h("select", { "aria-label": "Day", onchange: (e) => draw(e.target.value) }, d.days.map((x, i) => h("option", { value: x, selected: x === d.day }, dayWords(x, i))))),
      nothing ? h("p", { class: "note" }, "Nothing left this computer on this day.") : null,
      out.length ? [h("h3", {}, `AI services: ${num(out.reduce((n, a) => n + a.calls, 0), "call")}`), h("p", { class: "note small" }, "Each call sends the conversation so far to the model: the task, the agent's instructions and what its tools returned. A token is about three quarters of a word."), table(["Model", "Calls", "Tokens sent", "Used by"], out.map((a) => h("tr", {}, h("td", {}, a.model), h("td", {}, String(a.calls)), h("td", {}, a.tokens.toLocaleString()), h("td", {}, a.agents.join(", ")))))] : null,
      here.length ? h("p", { class: "note small" }, `Models on this computer answered ${num(here.reduce((n, a) => n + a.calls, 0), "call")} (${here.map((a) => a.model).join(", ")}). Nothing left the computer for those.`) : null,
      d.items.length ? [h("h3", {}, `Pages and documents handed to an agent (${d.items.length})`), h("p", { class: "note small" }, "What an agent reads becomes part of what its AI service receives."), table(["Title", "Level", "Read by", "Went to", "Time"], d.items.map((i) => h("tr", {}, h("td", {}, i.title), h("td", {}, LEVEL_NAMES[i.level] ?? "Internal"), h("td", {}, i.who), h("td", {}, i.to), h("td", {}, time(i.at)))))] : null,
      d.services.length ? [h("h3", {}, `Changes made in connected services and websites (${d.services.length})`), table(["Where", "What", "Time"], d.services.map((x) => h("tr", {}, h("td", {}, x.to), h("td", {}, x.what), h("td", {}, time(x.at)))))] : null,
      d.web.length ? [h("h3", {}, `Websites agents called (${d.web.length})`), table(["Site", "Times", "Used by"], d.web.map((w) => h("tr", {}, h("td", {}, w.host), h("td", {}, String(w.calls)), h("td", {}, w.agents.join(", ")))))] : null,
      h("p", { class: "note small" }, "This lists where things went and how much, not the content itself. It is kept on this computer for 30 days. Reading from a connected service is not listed, only changes. Tools added from outside Talqava (connectors) appear in the activity log instead."),
    );
  };
  draw();
  return h("section", { class: "isec" }, h("h2", {}, "What was sent"), body);
}

function waitingChangesSection() {
  const box = h("section", { class: "isec", hidden: true });
  const draw = async () => {
    const list = await api("GET", "security-ops/changes").then((d) => d.changes).catch(() => []);
    box.hidden = !list.length;
    if (!list.length) return;
    const mine = state.me?.person?.id;
    fill(
      box,
      h("h2", {}, "Security changes waiting for a second administrator"),
      h(
        "div",
        { class: "card form" },
        list.map((c) =>
          h(
            "div",
            { class: "reviewline" },
            h("div", { class: "grow" }, h("b", {}, c.summary), h("div", { class: "note small" }, `Asked for by ${c.by.name}, ${new Date(c.at).toLocaleString()}`)),
            c.by.id === mine ? h("span", { class: "note small" }, "Waiting for another administrator") : h("button", { class: "small primary", onclick: () => attempt(async () => (await api("POST", `security-ops/changes/${c.id}/approve`), toast("Approved. The change is made."), securityView()), box) }, "Approve"),
            h("button", { class: "small", onclick: () => attempt(async () => (await api("POST", `security-ops/changes/${c.id}/decline`), toast(c.by.id === mine ? "Withdrawn." : "Declined."), draw()), box) }, c.by.id === mine ? "Withdraw" : "Decline"),
          ),
        ),
        h("p", { class: "note small" }, "A waiting change lapses after a day, or when Talqava restarts. What it holds, such as a new password, is never written to disk while it waits."),
      ),
    );
  };
  draw();
  return box;
}

/** Security › Directory sync: the company's identity provider adds people and switches them off, with a token made here. */
function directorySection() {
  const box = h("section", { class: "isec" }, h("h2", {}, "Directory sync"));
  const draw = async (shown: any = null) => {
    let d;
    try {
      d = await api("GET", "people/directory");
    } catch (err) {
      return fill(box, h("h2", {}, "Directory sync"), h("div", { class: "banner error" }, (err as Error).message));
    }
    const role = h("select", { "aria-label": "Role for new people" }, [["member", "Member"], ["manager", "Manager"], ["auditor", "Auditor"], ["admin", "Administrator"]].map(([v, t]) => h("option", { value: v, selected: d.role === v }, t)));
    const turnOn = () => attempt(async () => draw((await api("POST", "people/directory", { role: role.value })).token), box);
    fill(
      box,
      h("h2", {}, "Directory sync"),
      h("p", { class: "note", style: "margin: 0" }, "Let your company's identity provider (Microsoft Entra ID, Okta and others that speak SCIM) add people to Talqava and switch them off the moment they leave. It works when Talqava runs where your provider can reach it over the network; a copy on one computer cannot be reached."),
      h(
        "div",
        { class: "card form" },
        h("div", { class: "row" }, h("b", { class: "grow" }, d.on ? "On" : "Off"), h("span", { class: `chip ${d.on ? "on" : ""}` }, d.on ? (d.lastUsedAt ? `Last heard from ${new Date(d.lastUsedAt).toLocaleString()}` : "Not heard from yet") : "Not set up")),
        shown
          ? h("div", { class: "banner" }, h("b", {}, "Copy this token now. It is shown once."), h("div", { class: "mono", style: "word-break: break-all; margin-top: 6px" }, shown), h("p", { class: "note small" }, "Paste it into your provider as the secret token, with the address below as the tenant URL."))
          : null,
        h("label", {}, "Address to give your provider (tenant URL)", h("input", { readonly: true, value: d.address, "aria-label": "Directory address" })),
        h("label", {}, "Role for people the directory adds", role),
        h("p", { class: "note small" }, "People the directory adds sign in with the company account (single sign-on). A person it switches off is signed out at once and cannot sign in. The owner's account is never changed by the directory."),
        d.on && d.groups.length
          ? [
              h("div", { class: "label" }, "Roles from the directory's groups"),
              h("div", { class: "officetable" }, h("table", {}, h("thead", {}, h("tr", {}, ["Group", "People", "Role it gives"].map((t) => h("th", { scope: "col" }, t)))), h("tbody", {}, d.groups.map((g) => h("tr", {}, h("td", {}, g.name), h("td", {}, String(g.people)), h("td", {}, h("select", { "aria-label": `Role the group ${g.name} gives`, onchange: (e) => attempt(async () => (await api("PUT", "people/directory/groups", { roles: { [g.name]: e.target.value } }), toast("Saved. Roles were updated."), draw()), box) }, [["", "No role of its own"], ["member", "Member"], ["auditor", "Auditor"], ["manager", "Manager"], ["admin", "Administrator"]].map(([v, t]) => h("option", { value: v, selected: (g.role ?? "") === v }, t))))))))),
              h("p", { class: "note small" }, "A person in several groups gets the highest role among them. Someone in no group that gives a role gets the role for new people above. Until you choose a role for at least one group, groups change nobody's role. A changed role signs the person out so it takes effect."),
            ]
          : d.on ? h("p", { class: "note small" }, "When your provider sends groups, they appear here and you can choose the role each one gives.") : null,
        h("div", { class: "row wrap" }, h("button", { class: "primary", onclick: () => (!d.on || confirm("Make a new token? The old one stops working, so your provider needs the new one.")) && turnOn() }, d.on ? "Make a new token" : "Switch on and show the token"), d.on ? h("button", { class: "danger", onclick: () => confirm("Switch off directory sync? Your provider can no longer add or switch off people. Nobody is removed.") && attempt(async () => (await api("DELETE", "people/directory"), draw()), box) }, "Switch off") : null),
      ),
    );
  };
  draw();
  return box;
}

function ssoSection() {
  const box = h("section", { class: "isec" }, h("h2", {}, "Single sign-on"));
  const draw = async () => {
    let d;
    try {
      d = await api("GET", "people/sso");
    } catch (err) {
      return fill(box, h("h2", {}, "Single sign-on"), h("div", { class: "banner error" }, (err as Error).message));
    }
    const c = d.sso ?? { issuer: "", clientId: "", domains: [], addPeople: false, role: "member", only: false, hasSecret: false };
    const issuer = h("input", { type: "url", value: c.issuer, placeholder: "Issuer address, e.g. https://login.microsoftonline.com/<your tenant>/v2.0", "aria-label": "Issuer address" });
    const client = h("input", { value: c.clientId, placeholder: "Client ID (also called Application ID)", "aria-label": "Client ID" });
    const secret = h("input", { type: "password", autocomplete: "off", placeholder: c.hasSecret ? "A client secret is saved; type a new one to replace it" : "Client secret", "aria-label": "Client secret" });
    const domains = h("input", { value: c.domains.join(", "), placeholder: "Only these email domains, e.g. yourcompany.com (optional)", "aria-label": "Allowed email domains" });
    const add = h("input", { type: "checkbox", checked: c.addPeople });
    const role = h("select", { "aria-label": "Role for new people" }, [["member", "Member"], ["manager", "Manager"], ["auditor", "Auditor"], ["admin", "Administrator"]].map(([v, t]) => h("option", { value: v, selected: c.role === v }, t)));
    const only = h("input", { type: "checkbox", checked: c.only });
    const save = () => attempt(async () => (await api("PUT", "people/sso", { issuer: issuer.value, clientId: client.value, clientSecret: secret.value || undefined, domains: domains.value, addPeople: add.checked, role: role.value, only: only.checked }), toast("Saved. The sign-in page now offers “Sign in with your company account”. Try it in a private window before you rely on it."), draw()), box);
    const copy = h("button", { type: "button", class: "small" }, "Copy");
    copy.addEventListener("click", () => navigator.clipboard?.writeText(d.redirect).then(() => ((copy.textContent = "Copied"), setTimeout(() => (copy.textContent = "Copy"), 1500))).catch(() => {}));
    fill(
      box,
      h("h2", {}, "Single sign-on"),
      h("p", { class: "note", style: "margin: 0" }, "People sign in through your company's identity provider (Microsoft Entra ID, Google Workspace, Okta, or any other that supports OpenID Connect). When someone leaves and you remove them there, they can no longer sign in here."),
      h(
        "form",
        { class: "card form", onsubmit: (e) => (e.preventDefault(), save()) },
        h("div", { class: "row" }, h("b", { class: "grow" }, c.issuer ? "Connected to your identity provider" : "Not set up"), h("span", { class: `chip ${c.issuer ? "on" : ""}` }, c.issuer ? "On" : "Off")),
        h("ol", {}, h("li", {}, "In your identity provider, register a new web application called Talqava."), h("li", {}, "Give it this redirect address: ", h("code", {}, d.redirect), " ", copy), h("li", {}, "Copy its issuer address, client ID and client secret into the boxes below.")),
        issuer,
        client,
        secret,
        domains,
        h("label", { class: "power" }, add, "Let anyone your provider signs in join Talqava the first time they sign in, as a"),
        role,
        h("p", { class: "note small" }, "Unticked, only people you have already added under People can sign in this way. Their email address here must match the one at your provider."),
        h("label", { class: "power" }, only, "Only single sign-on: switch passwords off for everyone except the owner"),
        h("p", { class: "note small" }, "The owner's password stays as the emergency way in, in case your identity provider is down. Keep it somewhere safe."),
        h("div", { class: "row wrap" }, h("button", { class: "primary" }, c.issuer ? "Save" : "Turn on single sign-on"), c.issuer ? h("button", { type: "button", class: "plain danger", onclick: () => confirm("Turn off single sign-on? People sign in with their email and password again.") && attempt(async () => (await api("PUT", "people/sso", { issuer: "" }), draw()), box) }, "Turn off") : null),
        h("p", { class: "note small" }, "This has been tested against a stand-in provider, not yet against a real one. Try it in a private window, staying signed in here, before you switch passwords off."),
      ),
    );
  };
  draw();
  return box;
}

/** Security › watching: alerts, access reviews, and sending the audit record to a monitoring system. */
function securityOpsSection(canEdit) {
  const box = h("section", { class: "isec" }, h("h2", {}, "Alerts and reviews"));
  const draw = async () => {
    let d;
    try {
      d = await api("GET", "security-ops");
    } catch (err) {
      return fill(box, h("h2", {}, "Alerts and reviews"), h("div", { class: "banner error" }, (err as Error).message));
    }
    const act = (fn, done?) => attempt(async () => (await fn(), done && toast(done), draw()), box);
    const open = d.reviews.find((r) => !r.finishedAt);
    const last = d.reviews.find((r) => r.finishedAt);
    const url = h("input", { type: "url", value: d.feed.url, placeholder: "https://… (the address your monitoring system gives you)", disabled: !canEdit, "aria-label": "Address to send events to" });
    const secret = h("input", { type: "password", placeholder: d.feed.signed ? "A signing secret is set; type a new one to replace it" : "Signing secret (optional)", autocomplete: "off", disabled: !canEdit, "aria-label": "Signing secret" });
    const personQ = h("input", { type: "search", placeholder: "A name or an email address", "aria-label": "A person's name or email" });
    const personOut = h("div");
    const personForm = h("form", { class: "row", onsubmit: (e) => (e.preventDefault(), attempt(async () => {
      const r = await api("GET", `security-ops/person?q=${encodeURIComponent(personQ.value)}`);
      const text = [`Where “${r.query}” appears in Talqava, found on ${new Date().toLocaleDateString()}`, "", ...r.places.map((p) => `${p.where}: ${p.title}\n    ${p.snippet}`)].join("\n");
      const save = () => {
        const a = h("a", { href: URL.createObjectURL(new Blob([text], { type: "text/plain" })), download: `talqava-person-search-${new Date().toISOString().slice(0, 10)}.txt` });
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      };
      fill(personOut, r.places.length ? [h("p", { class: "note" }, `Found in ${r.places.length} place${r.places.length === 1 ? "" : "s"}. Open each to correct or delete it; Talqava does not erase it for you, because the name may sit inside text you still need.`), h("ul", { class: "refused" }, r.places.slice(0, 100).map((p) => h("li", {}, h("b", {}, `${p.where}: `), p.title, h("div", { class: "note small" }, p.snippet)))), h("button", { type: "button", onclick: save }, "Download this list")] : h("p", { class: "note" }, `“${r.query}” was not found anywhere.`));
    }, box)) }, personQ, h("button", {}, "Search"));
    const line = (r, i) => {
      const note = h("input", { value: i.note, placeholder: "Note (optional)", "aria-label": `Note for ${i.name}` });
      const set = (decision) => act(() => api("PATCH", `security-ops/reviews/${r.id}`, { item: i.id, decision, note: note.value }));
      note.addEventListener("change", () => i.decision && set(i.decision));
      return h("div", { class: "reviewline" }, h("div", { class: "grow" }, h("b", {}, i.name), h("span", { class: "note small" }, i.kind === "person" ? ", person" : ", agent"), h("div", { class: "note small" }, i.has)), h("div", { class: "row wrap" }, h("button", { class: `small ${i.decision === "keep" ? "primary" : ""}`, "aria-pressed": String(i.decision === "keep"), onclick: () => set("keep") }, "Still right"), h("button", { class: `small ${i.decision === "change" ? "primary" : ""}`, "aria-pressed": String(i.decision === "change"), onclick: () => set("change") }, "Needs a change"), note));
    };
    fill(
      box,
      h("h2", {}, "Alerts and reviews"),
      h("div", { class: "card form" }, h("b", {}, "Worth a look, from the last 7 days"), d.alerts.length ? h("ul", { class: "refused" }, d.alerts.map((a) => h("li", {}, h("span", { class: `chip ${a.level === "high" ? "bad" : ""}` }, a.level === "high" ? "High" : "Note"), " ", a.words, h("div", { class: "note small" }, `${when(a.at)}${a.detail ? `, ${a.detail}` : ""}`)))) : h("p", { class: "note small" }, "Nothing unusual: no run of refused sign-ins, no changes to people or rules, no agent refused again and again.")),
      h(
        "div",
        { class: "card form" },
        h("div", { class: "row wrap" }, h("div", { class: "grow" }, h("b", {}, "Access review"), h("p", { class: "note small", style: "margin: 2px 0 0" }, `Every ${d.every} days, go down the list of people and agents and confirm each still needs what it has. ${last ? `Last finished ${when(last.finishedAt)}.` : "None done yet."} ${d.due.overdue ? "One is due now." : `Next due ${new Date(d.due.next).toLocaleDateString()}.`}`)), canEdit && !open ? h("button", { class: d.due.overdue ? "primary" : "", onclick: () => act(() => api("POST", "security-ops/reviews")) }, "Start a review") : null),
        open
          ? [
              h("p", { class: "note" }, `Started ${when(open.startedAt)} by ${open.startedBy}. Answer each line. Marking “Needs a change” only records it: make the change itself under People, or on the agent's page.`),
              open.items.map((i) => line(open, i)),
              canEdit ? h("div", { class: "row" }, h("button", { class: "primary", onclick: () => act(() => api("POST", `security-ops/reviews/${open.id}/finish`), "Review finished and recorded in the activity log.") }, "Finish the review"), h("span", { class: "note small" }, `${open.items.filter((i) => i.decision).length} of ${open.items.length} answered`)) : null,
            ]
          : last && last.items.some((i) => i.decision === "change")
            ? h("div", {}, h("p", { class: "note small" }, "Marked “Needs a change” in the last review:"), h("ul", {}, last.items.filter((i) => i.decision === "change").map((i) => h("li", {}, h("b", {}, i.name), i.note ? `, ${i.note}` : ""))))
            : null,
      ),
      // Retention rules and the monitoring feed are company features: shown when switched on under Labs, or already in use.
      !(lab("company") || d.retention.days || d.retention.legalHold) ? null : h(
        "div",
        { class: "card form" },
        h("b", {}, "Keeping and deleting records"),
        h("label", {}, "Delete chats and finished tasks after", h("select", { disabled: !canEdit, onchange: (e) => (Number(e.target.value) === 0 || confirm(`Delete chats and finished tasks once they are ${e.target.selectedOptions[0].textContent} old?\n\nThis runs every day and cannot be undone. Pinned chats, running work and tasks with changes you have not kept or undone are never deleted.`) ? act(() => api("PUT", "settings", { retention: { days: Number(e.target.value) } }), "Saved.") : draw()) }, d.retentionChoices.map((n) => h("option", { value: n, selected: d.retention.days === n }, n === 0 ? "Never: keep until I delete them" : n < 365 ? `${n} days` : `${n / 365} year${n === 365 ? "" : "s"}`)))),
        h("label", { class: "power" }, h("input", { type: "checkbox", disabled: !canEdit, checked: d.retention.legalHold, onchange: (e) => act(() => api("PUT", "settings", { retention: { legalHold: e.target.checked } }), e.target.checked ? "Legal hold is on: nothing can be deleted." : "Legal hold is off.") }), "Legal hold: nothing is deleted, by anyone, while this is on"),
        h("p", { class: "note small" }, "Use a legal hold when a dispute or investigation means records must be kept. It stops the daily deletion above and every Delete button."),
        h("b", {}, "Find everything about one person"),
        h("p", { class: "note small" }, "When someone asks what you hold about them, or asks you to erase it: search their name or email across pages, documents, notes, sheets, the Library, Memory, chats and tasks."),
        personForm,
        personOut,
      ),
      !(lab("company") || d.feed.url) ? null : h(
        "form",
        { class: "card form", onsubmit: (e) => (e.preventDefault(), act(() => api("PUT", "security-ops/feed", { url: url.value, secret: secret.value || undefined }), url.value ? "Saved. Events are now sent as they happen." : "Stopped.")) },
        h("b", {}, "Send every event to your monitoring system"),
        h("p", { class: "note small" }, "Each entry of the activity log is also sent, as it is written, to an address you give (a “webhook” or “HTTP collector” in Splunk, Microsoft Sentinel, Datadog and similar). That copy is outside this computer, so it cannot be quietly changed here. With a signing secret, each delivery carries a signature your system can check."),
        url,
        secret,
        d.feed.url ? h("p", { class: `note small ${d.feed.lastError ? "bad" : ""}` }, d.feed.lastError ? `Last delivery failed: ${d.feed.lastError} ${d.feed.waiting} waiting to be sent again.` : `${d.feed.sent.toLocaleString()} events sent since Talqava started${d.feed.lastSentAt ? `, the last ${when(d.feed.lastSentAt)}` : ""}.`) : null,
        canEdit ? h("div", { class: "row wrap" }, h("button", {}, d.feed.url ? "Save" : "Start sending"), d.feed.url ? h("button", { type: "button", class: "plain danger", onclick: () => confirm("Stop sending events to your monitoring system?") && act(() => api("PUT", "security-ops/feed", { url: "" }), "Stopped.") }, "Stop sending") : null) : h("p", { class: "note small" }, "Only owners and administrators change this."),
      ),
    );
  };
  draw();
  return box;
}

/** Security › the center: which protections are on, what needs attention, and a report to download. */
/**
 * What holds whatever an agent is told or reads. Each of these is done by Talqava itself, in its own code, and not
 * by asking the AI model to behave: an instruction lost in a long conversation, or words planted in a web page or
 * an email, cannot switch any of them off.
 */
function guaranteesCard() {
  const line = (title, words) => h("li", {}, h("b", {}, title), " ", words);
  return h(
    "section",
    { class: "isec guarantees" },
    h("h2", {}, "What agents cannot get around"),
    h("p", { class: "note" }, "These are enforced by Talqava itself, not by instructions to the AI model. An agent that forgets what it was told, or reads something written to mislead it, still cannot do any of this."),
    h(
      "ul",
      { class: "guaranteelist" },
      line("Your yes comes first.", "A step that sends, changes or deletes waits for your answer in the Inbox or the chat, unless you chose to let that agent run without asking."),
      line("Some commands are never run.", "Wiping a disk or your home folder, switching the computer off, taking administrator rights, running a program straight from the web, reading the passwords saved on this computer: refused before an approval is even offered."),
      line("Your keys stay out of sight.", "A key, token or password saved in Talqava is taken out of anything a tool returns before the AI model sees it."),
      line("Spending stops at the limit.", "A task stops at its budget, and no new work starts once a monthly limit is reached, until you raise it."),
      line("Telegram cannot run commands.", "A session reached from Telegram has no command line, and approvals are only ever given in the app."),
    ),
  );
}

function securityCenter() {
  const box = h("section", { class: "isec seccenter" });
  api("GET", "security-center")
    .then((o) => {
      const word = { on: "On", partly: "Partly", off: "Off" };
      const report = () =>
        attempt(async () => {
          const f = await api("GET", "security-center/report");
          const a = h("a", { href: URL.createObjectURL(new Blob([f.text], { type: "text/markdown" })), download: f.name });
          a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        }, box);
      fill(
        box,
        h("div", { class: "row wrap" }, h("h2", { class: "grow" }, `Where you stand: ${o.on} of ${o.of} protections on`), h("button", { onclick: report }, "Download a security report")),
        o.attention.length ? h("div", { class: "card form" }, h("b", {}, "Needs you now"), o.attention.map((a) => h("div", { class: "row" }, h("span", { class: `chip ${a.level === "high" ? "bad" : "warn"}` }, a.level === "high" ? "High" : "Soon"), h("div", { class: "grow" }, a.words, h("div", { class: "note small" }, a.next))))) : null,
        h("div", { class: "card form" }, o.protections.map((x) => h("div", { class: "row secrow" }, x.state === "on" ? null : h("button", { class: "small secgo", onclick: (e) => e.currentTarget.dispatchEvent(new CustomEvent("securitytab", { bubbles: true, detail: { people: "people", "second-step": "people", sensitivity: "info", masking: "info", changes: "agents", web: "agents", caps: "agents", audit: "watching", stored: "backups" }[x.id] ?? "overview" })) }, "Fix"), h("span", { class: `chip ${x.state === "on" ? "on" : x.state === "partly" ? "warn" : ""}` }, word[x.state]), h("div", { class: "grow" }, h("b", {}, x.name), h("div", { class: "note small" }, x.words, x.next ? h("span", {}, " ", h("b", {}, x.next)) : null))))),
        h("p", { class: "note small" }, "The report states the settings in force. It supports an audit; it is not a certificate."),
      );
    })
    .catch(() => {});
  return box;
}

export const LEVEL_NAMES = { public: "Public", internal: "Internal", confidential: "Confidential", restricted: "Restricted" };
/** In a page's, document's, note's or sheet's panel: how sensitive it is. */
function levelPicker(page, id) {
  const note = h("p", { class: "note small" });
  const words = { public: "Fine for anyone to see.", internal: "Everyday business. The starting level.", confidential: "Customer records, contracts, finances.", restricted: "Payroll, health, legal. Hidden from every agent not named on it under “Who can see it”." };
  const sel = h("select", { "aria-label": "Sensitivity" }, Object.entries(LEVEL_NAMES).map(([v, t]) => h("option", { value: v, selected: page.level === v }, t)));
  const say = () => (note.textContent = `${words[sel.value]} Which AI services may receive each level is set under Security.`);
  sel.addEventListener("change", () => attempt(async () => (await api("PATCH", `workspace/pages/${id}`, { level: sel.value }), (page.level = sel.value), say(), toast(`Marked ${LEVEL_NAMES[sel.value]}.`))));
  say();
  // A nudge when the text looks more sensitive than its level: the owner decides, with one press.
  const hint = page.levelHint
    ? h("div", { class: "banner" }, `This looks more sensitive than ${LEVEL_NAMES[page.level] ?? "its level"}: ${page.levelHint.why}. `, h("button", { class: "small", onclick: () => ((sel.value = page.levelHint.level), sel.dispatchEvent(new Event("change")), hint.remove()) }, `Mark ${LEVEL_NAMES[page.levelHint.level]}`))
    : null;
  return [levelsEditor(page, id), h("div", { class: "label" }, "Sensitivity"), hint, sel, note, projectPicker(page, id), page.kind === "sheet" || page.kind === "deck" ? null : checklistBox(page, id), commentsBox(page, id), page.kind === "sheet" || page.kind === "deck" ? linksBox(id) : null];
}

const ACCESS_WORDS = { none: "No access", read: "Read", comment: "Comment", suggest: "Suggest", edit: "Edit" };
/** In a file's panel: a level for each group and agent, when the simple settings are not enough. */
function levelsEditor(page, id) {
  const org = activeOrg();
  const groups = [...new Set<any>((org.members ?? []).map((m) => m.department))];
  const lv = page.levels;
  const summary = lv ? [lv.everyone ? `Every agent: ${ACCESS_WORDS[lv.everyone]}` : "Every other agent: No access", ...Object.entries<any>(lv.departments).map(([g, l]) => `${g}: ${ACCESS_WORDS[l]}`), ...Object.entries<any>(lv.agents).map(([a, l]) => `${org.members?.find((m) => m.bot === a)?.title ?? a}: ${ACCESS_WORDS[l]}`)].join(", ") : "";
  const open = () => {
    const dialog = h("dialog", { class: "aidialog levelsdialog" });
    const close = () => (dialog.close(), dialog.remove());
    const choice = (value, unset?) => h("select", {}, unset ? h("option", { value: "", selected: !value }, unset) : null, Object.entries(ACCESS_WORDS).map(([v, t]) => h("option", { value: v, selected: value === v }, t)));
    const everyone = choice(lv?.everyone ?? (lv ? "none" : page.access.everyone ? (page.edit === "direct" ? "edit" : "suggest") : "none"));
    const byGroup = groups.map((g) => [g, choice(lv?.departments[g] ?? (!lv && page.access.departments.includes(g) ? (page.edit === "direct" ? "edit" : "suggest") : ""), "Same as every agent")]);
    const byAgent = (org.members ?? []).map((m) => [m, choice(lv?.agents[m.bot] ?? (!lv && page.access.agents.includes(m.bot) ? (page.edit === "direct" ? "edit" : "suggest") : ""), "Same as its group")]);
    const save = (levels) => attempt(async () => (await api("PATCH", `workspace/pages/${id}`, { levels }), close(), toast(levels ? "Levels saved." : "Back to the simple settings."), wsReload()), dialog);
    fill(
      dialog,
      h("h3", {}, `Who can do what with “${page.title}”`),
      h("p", { class: "note" }, "Each group and agent gets one level. The most specific one wins: an agent's own, then its group's, then the one for every agent."),
      h("ul", { class: "note small levelwords" }, h("li", {}, h("b", {}, "No access: "), "cannot find or read it."), h("li", {}, h("b", {}, "Read: "), "reads it; changes nothing."), h("li", {}, h("b", {}, "Comment: "), "reads it and leaves notes for you."), h("li", {}, h("b", {}, "Suggest: "), "its changes wait for you to accept."), h("li", {}, h("b", {}, "Edit: "), "changes it straight away; every version is kept.")),
      h("div", { class: "levelrows" }, h("label", {}, h("b", {}, "Every agent"), everyone), h("div", { class: "label" }, "Groups"), byGroup.map(([g, sel]) => h("label", {}, g, sel)), h("details", {}, h("summary", {}, "Agents by name"), byAgent.map(([m, sel]) => h("label", {}, m.title, sel)))),
      page.protected ? h("p", { class: "note small" }, "This file is Protected, so nobody goes above Suggest whatever is chosen here.") : null,
      h("div", { class: "row wrap" }, h("button", { class: "primary", onclick: () => save({ everyone: everyone.value, departments: Object.fromEntries(byGroup.filter(([, sel]) => sel.value).map(([g, sel]) => [g, sel.value])), agents: Object.fromEntries(byAgent.filter(([, sel]) => sel.value).map(([m, sel]) => [m.bot, sel.value])) }) }, "Save levels"), lv ? h("button", { onclick: () => save(null) }, "Back to the simple settings") : null, h("button", { class: "plain", onclick: close }, "Cancel")),
    );
    document.body.append(dialog);
    dialog.showModal();
  };
  return [h("div", { class: "label" }, "Levels"), lv ? h("p", { class: "note small" }, `${summary}. These levels are in force; the two choices above are not used.`) : h("p", { class: "note small" }, "One setting for everyone who can see it. For different groups to read, comment, suggest or edit:"), h("button", { class: "small", onclick: open }, lv ? "Change the levels" : "Set a level for each group")];
}

/** In a file's panel: comments from you and from agents that may comment. */
function commentsBox(page, id) {
  const list = h("div", { class: "wstasks" });
  const text = h("textarea", { rows: 2, placeholder: "Leave a comment", "aria-label": "Leave a comment" });
  const draw = () =>
    api("GET", `workspace/pages/${id}/comments`)
      .then((all) => fill(list, all.length ? all.map((c) => h("div", { class: "commentrow" }, h("div", {}, h("b", {}, c.authorName), h("span", { class: "note small" }, `, ${when(c.createdAt)}`)), h("p", {}, c.text), h("button", { class: "plain small", onclick: () => attempt(async () => (await api("POST", `workspace/pages/${id}/comments/${c.id}`), draw())) }, "Resolve"))) : h("p", { class: "note small" }, "No comments.")))
      .catch(() => {});
  draw();
  return [h("div", { class: "label" }, `Comments${page.comments ? `, ${page.comments}` : ""}`), list, text, h("button", { class: "small", onclick: () => text.value.trim() && attempt(async () => (await api("POST", `workspace/pages/${id}/comments`, { text: text.value }), (text.value = ""), draw())) }, "Add comment")];
}

/** In a file's panel: the project it belongs to. */
function projectPicker(page, id) {
  const sel = h("select", { "aria-label": "Project" }, h("option", { value: "" }, "No project"));
  const draw = (list) => fill(sel, h("option", { value: "" }, "No project"), list.map((p) => h("option", { value: p.id, selected: page.project === p.id }, p.title)), page.project && !list.some((p) => p.id === page.project) ? h("option", { value: page.project, selected: true }, "A project that was removed") : null);
  if (ui.projects) draw(ui.projects);
  else api("GET", "goals").then((g) => ((ui.goals = g.goals), (ui.projects = g.projects), draw(g.projects))).catch(() => {});
  sel.addEventListener("change", () => attempt(async () => (await api("PATCH", `workspace/pages/${id}`, { project: sel.value || null }), (page.project = sel.value || null), toast(sel.value ? "Added to the project. It is listed under the project's Files." : "Taken out of its project."))));
  return [h("div", { class: "label" }, "Project"), sel, page.project ? h("button", { class: "plain link small", onclick: () => go("project", page.project) }, "Open the project") : null];
}

/** In a file's panel: the tasks that read, changed or made it, and the pages that link to it. */
/**
 * In a note's or document's panel: its unticked checklist items, each of which can become a task for an agent. An
 * item that became a task shows the task and how far along it is; nothing in the note itself is changed.
 */
function checklistBox(page, id) {
  const items = [...new Set<any>(String(page.markdown ?? "").split("\n").map((l) => /^\s*[-*]\s+\[ \]\s+(.+)$/.exec(l)?.[1].trim()).filter(Boolean))].slice(0, 30);
  if (!items.length) return null;
  const box = h("div", { class: "wstasks" });
  const mark = `page ${id}`;
  const draw = async () => {
    const work = await api("GET", "work").then((w) => w.items).catch(() => []);
    fill(
      box,
      items.map((text) => {
        const task = work.find((t) => t.title === text.slice(0, 140) && String(t.description ?? "").includes(mark));
        return h(
          "div",
          { class: "row wstaskrow" },
          h("span", { class: "grow" }, text),
          task
            ? h("button", { class: "plain link small", onclick: () => openTask(task.id) }, `Task #${task.number}, ${TASK_STATUS_WORDS[task.status] ?? task.status}`)
            : h("button", { class: "small", onclick: () => newTaskDialog({ name: text.slice(0, 140), text: `From the checklist in “${page.title}” (${mark}).`, onCreated: () => (toast("The task is started. It shows here beside the item."), draw()) }) }, "Make a task"),
        );
      }),
    );
  };
  draw();
  return [h("div", { class: "label" }, "Checklist"), box];
}

function linksBox(id) {
  const used = h("div", { class: "wstasks" });
  const from = h("div", { class: "wstasks" });
  api("GET", `workspace/pages/${id}/tasks`).then((tasks) => fill(used, tasks.length ? tasks.slice(0, 8).map((t) => h("button", { class: "plain wstaskrow", onclick: () => go("quest", t.task) }, h("span", { class: "grow" }, t.title), h("span", { class: "note small" }, t.how))) : h("p", { class: "note small" }, "No task has used it yet."))).catch(() => {});
  api("GET", `workspace/pages/${id}/backlinks`).then((pages) => fill(from, pages.length ? pages.map((p) => h("button", { class: "plain wstaskrow", onclick: () => openPage(p.id) }, h("span", { class: "grow" }, p.title))) : h("p", { class: "note small" }, "No page links here yet."))).catch(() => {});
  return [h("div", { class: "label" }, "Used by"), used, h("div", { class: "label" }, "Linked from"), from];
}

/** In a file's panel: who can see it: every agent, only some groups or agents, or nobody. */
function accessPicker(page, patch, org) {
  const groups = [...new Set<any>((org.members ?? []).map((m) => m.department))];
  const mode = () => (page.access.private ? "private" : page.access.everyone ? "everyone" : "some");
  const sel = h("select", { "aria-label": "Who can see it" }, [["everyone", "Every agent"], ["some", "Only some groups or agents"], ["private", "Private: no agent sees it"]].map(([v, t]) => h("option", { value: v, selected: mode() === v }, t)));
  const box = h("div", { class: "sheetgroups" });
  const save = (access) => patch({ access });
  const draw = () =>
    fill(
      box,
      sel.value === "some"
        ? [
            ...groups.map((g) => h("label", { class: "power" }, h("input", { type: "checkbox", checked: page.access.departments.includes(g), onchange: (e) => save({ departments: e.target.checked ? [...page.access.departments, g] : page.access.departments.filter((x) => x !== g), agents: page.access.agents }) }), g)),
            h("details", {}, h("summary", { class: "note small" }, `Or agents by name${page.access.agents.length ? `, ${page.access.agents.length} chosen` : ""}`), (org.members ?? []).map((m) => h("label", { class: "power" }, h("input", { type: "checkbox", checked: page.access.agents.includes(m.bot), onchange: (e) => save({ departments: page.access.departments, agents: e.target.checked ? [...page.access.agents, m.bot] : page.access.agents.filter((x) => x !== m.bot) }) }), m.title))),
          ]
        : null,
    );
  sel.addEventListener("change", () => (save(sel.value === "everyone" ? { everyone: true } : sel.value === "private" ? { private: true } : { departments: page.access.departments, agents: page.access.agents }), draw()));
  draw();
  return [h("div", { class: "label" }, "Who can see it"), sel, box];
}

/** Security › Sensitive information: which AI services may receive each level. Only owners and administrators change it. */
function sensitivitySection(canEdit) {
  const box = h("section", { class: "isec" }, h("h2", {}, "Sensitive information"));
  const draw = async () => {
    let d;
    try {
      d = await api("GET", "sensitivity");
    } catch (err) {
      return fill(box, h("h2", {}, "Sensitive information"), h("div", { class: "banner error" }, (err as Error).message));
    }
    const save = (patch) => attempt(async () => (await api("PUT", "settings", { sensitivity: patch }), toast("Saved. It applies to every task that starts from now on."), draw()), box);
    const outside = d.services.filter((x) => !x.local);
    fill(
      box,
      h("h2", {}, "Sensitive information"),
      h("p", { class: "note", style: "margin: 0" }, "Every page, document, note and sheet has a sensitivity level, set in its side panel; Library documents have one too. Here you decide which AI services may receive each level. An agent whose AI service may not receive a level is not given those items, is told why, and it is logged."),
      h(
        "div",
        { class: "card officetable" },
        h(
          "table",
          {},
          h("thead", {}, h("tr", {}, ["Level", "For example", "May be sent to", "May leave through connected services"].map((t) => h("th", { scope: "col" }, t)))),
          h(
            "tbody",
            {},
            d.levels.map((l) => h("tr", {}, h("td", {}, h("b", {}, l.name)), h("td", {}, l.about), h("td", {}, h("select", { "aria-label": `${l.name} may be sent to`, disabled: !canEdit, onchange: (e) => save({ services: { [l.id]: e.target.value } }) }, d.where.map((w) => h("option", { value: w.id, selected: d.policy.services[l.id] === w.id }, w.words)))), h("td", {}, l.id === "public" ? "Yes" : h("label", { class: "power" }, h("input", { type: "checkbox", "aria-label": `${l.name} may leave through connected services`, disabled: !canEdit, checked: d.policy.leave[l.id], onchange: (e) => save({ leave: { [l.id]: e.target.checked } }) }), "Yes")))),
          ),
        ),
      ),
      h(
        "div",
        { class: "card form" },
        h("b", {}, "Approved AI services"),
        h("p", { class: "note small" }, "Tick the services you trust with levels set to “Only approved AI services”. Before you tick one, check its terms: that it does not train on your data, and where it processes it. Models on this computer always count."),
        outside.length
          ? outside.map((x) => {
              const on = d.policy.approved.includes(x.id);
              const t = d.policy.terms[x.id] ?? { trains: "unknown" };
              return h(
                "div",
                { class: "termsrow" },
                h("label", { class: "power" }, h("input", { type: "checkbox", disabled: !canEdit, checked: on, onchange: (e) => save({ approved: e.target.checked ? [...d.policy.approved, x.id] : d.policy.approved.filter((a) => a !== x.id) }) }), x.name),
                on
                  ? h(
                      "div",
                      { class: "row wrap" },
                      h("label", { class: "grow" }, "Where it processes data", h("select", { "aria-label": `Where ${x.name} processes data`, disabled: !canEdit, onchange: (e) => save({ terms: { [x.id]: { region: e.target.value || null } } }) }, h("option", { value: "", selected: !t.region }, "Not recorded"), d.regions.map((r) => h("option", { value: r.id, selected: t.region === r.id }, r.words)))),
                      h("label", { class: "grow" }, "Does it train on what you send?", h("select", { "aria-label": `Whether ${x.name} trains on what you send`, disabled: !canEdit, onchange: (e) => save({ terms: { [x.id]: { trains: e.target.value } } }) }, [["unknown", "Not recorded"], ["no", "No"], ["yes", "Yes"]].map(([v, w]) => h("option", { value: v, selected: t.trains === v }, w)))),
                    )
                  : null,
                x.why ? h("div", { class: "banner" }, `${x.name} does not count as approved right now: ${x.why}.`) : null,
              );
            })
          : h("p", { class: "note small" }, "No AI service outside this computer is connected."),
        h("div", { class: "label" }, "Where data may be processed"),
        h("div", { class: "checks" }, d.regions.map((r) => h("label", { class: "check" }, h("input", { type: "checkbox", disabled: !canEdit, checked: d.policy.regions.includes(r.id), onchange: (e) => save({ regions: e.target.checked ? [...d.policy.regions, r.id] : d.policy.regions.filter((a) => a !== r.id) }) }), " ", r.words))),
        h("p", { class: "note small" }, "With none ticked, anywhere is allowed. With some ticked, an approved service counts only when the place you recorded for it is one of them. These are your own record of each service's terms; Talqava cannot check them. A service you recorded as training on what it is sent never counts as approved."),
        canEdit ? h("div", { class: "row wrap" }, h("button", { onclick: () => confirm("Use the recommended settings?\n\nPublic and Internal: any connected AI service.\nConfidential: only approved services and models on this computer.\nRestricted: only models on this computer.\n\nAgents on a service that is not approved will stop being given Confidential items.") && save({ services: d.recommended }) }, "Use the recommended settings")) : h("p", { class: "note small" }, "Only owners and administrators change these rules."),
      ),
      h("p", { class: "note small" }, "Untick “May leave” for a level, and a task that has read anything of that level sends nothing out for the rest of that task: no change in a connected service or on your website, no call that sends data to a web address, no typing into a web page, no connector. It still reads and works, and puts what it would have sent in its report. The rule follows the task because, once an agent has read a page, nothing can tell which words of an email came from it."),
      h("div", { class: "card form" }, h("label", {}, "Memory (what your agents remember) counts as", h("select", { disabled: !canEdit, onchange: (e) => save({ memory: e.target.value }) }, d.levels.map((l) => h("option", { value: l.id, selected: d.policy.memory === l.id }, l.name)))), h("p", { class: "note small" }, "Memory has one level as a whole. An agent whose AI service may not receive that level works without the organization's memory.")),
      h("div", { class: "card form" }, h("b", {}, "In plain words, right now"), h("ul", {}, d.words.map((w) => h("li", {}, w))), h("p", { class: "note small" }, "A task can fall back to a backup model, so it is only given what every model it might use may receive.")),
    );
  };
  draw();
  return box;
}

/** Security › Agent guardrails: rules above every agent's own settings. Only owners and administrators change them. */
function guardrailsSection(canEdit) {
  const box = h("section", { class: "isec" }, h("h2", {}, "Agent guardrails"));
  const draw = async () => {
    let data;
    try {
      data = await api("GET", "guardrails");
    } catch (err) {
      return fill(box, h("h2", {}, "Agent guardrails"), h("div", { class: "banner error" }, (err as Error).message));
    }
    const g = data.rules;
    const save = (patch) => attempt(async () => (await api("PUT", "settings", { guardrails: patch }), toast("Saved. It applies to every task that starts from now on."), draw()), box);
    const choice = (key, options) => {
      const sel = h("select", { disabled: !canEdit, onchange: (e) => save({ [key]: e.target.value }) }, options.map(([v, t]) => h("option", { value: v, selected: g[key] === v }, t)));
      return sel;
    };
    const sites = h("textarea", { rows: 4, disabled: !canEdit, placeholder: "One site on each line, for example:\nexample.com\ngov.uk", "aria-label": "Approved sites" }, g.sites.join("\n"));
    const spend = h("input", { type: "number", min: "0", step: "0.5", value: g.maxTaskSpend ?? "", placeholder: "No cap", disabled: !canEdit, "aria-label": "Most a task may spend, in dollars" });
    const minutes = h("input", { type: "number", min: "1", step: "1", value: g.maxMinutes ?? "", placeholder: "No cap", disabled: !canEdit, "aria-label": "Longest a task may run, in minutes" });
    const day = h("input", { type: "number", min: "0", step: "1", value: g.maxDaySpend ?? "", placeholder: "No limit", disabled: !canEdit, "aria-label": "Most all tasks together may spend in a day, in dollars" });
    const stuck = h("input", { type: "number", min: "2", step: "1", value: g.pauseAfter ?? "", placeholder: "Never", disabled: !canEdit, "aria-label": "Pause an agent after its work got stuck this many times within an hour" });
    day.addEventListener("change", () => save({ maxDaySpend: day.value }));
    stuck.addEventListener("change", () => save({ pauseAfter: stuck.value }));
    spend.addEventListener("change", () => save({ maxTaskSpend: spend.value }));
    minutes.addEventListener("change", () => save({ maxMinutes: minutes.value }));
    const org = activeOrg();
    fill(
      box,
      h("h2", {}, "Agent guardrails"),
      h("p", { class: "note", style: "margin: 0" }, "Rules for every agent, above each agent's own settings. An agent or a task can be stricter than these, never looser. They apply to tasks that start after you change them."),
      h(
        "div",
        { class: "card form" },
        h("label", {}, "When an agent wants to change something (a file, a page, another system)", choice("changes", [["agent", "Each agent's own setting decides"], ["ask", "Always ask a person first"]])),
        h("label", {}, "Running commands on this computer", choice("commands", [["allowed", "Allowed for agents with that power"], ["ask", "Always ask a person first"], ["never", "Never"]])),
        h("label", {}, "Connected services (connectors)", choice("connectors", [["allowed", "Allowed; their tools ask before changing anything"], ["approved", "Only the services approved below"], ["never", "Never"]])),
        g.connectors === "approved"
          ? [
              h("div", { class: "label" }, "Approved connected services"),
              data.connected.length
                ? h("div", { class: "checks" }, data.connected.map((c) => h("label", { class: "check" }, h("input", { type: "checkbox", disabled: !canEdit, checked: g.services.includes(c.id), onchange: (e) => save({ services: e.target.checked ? [...g.services, c.id] : g.services.filter((x) => x !== c.id) }) }), " ", c.name)))
                : h("p", { class: "note small" }, "No service is connected yet. Connect one under Connections, then approve it here."),
              h("p", { class: "note small" }, "Agents get the tools of ticked services only. A service connected later is off until you tick it."),
            ]
          : null,
        data.people.length >= 2
          ? [
              h("div", { class: "label" }, "Who approves each kind of step"),
              data.stepKinds.map((k) => {
                const r = g.approvers[k.id] ?? { people: [], two: false };
                return h(
                  "div",
                  { class: "termsrow" },
                  h("div", {}, k.words),
                  h("div", { class: "checks" }, data.people.map((p) => h("label", { class: "check" }, h("input", { type: "checkbox", disabled: !canEdit, checked: r.people.includes(p.id), onchange: (e) => save({ approvers: { [k.id]: { people: e.target.checked ? [...r.people, p.id] : r.people.filter((x) => x !== p.id) } } }) }), " ", p.name)), h("label", { class: "check" }, h("input", { type: "checkbox", disabled: !canEdit, checked: r.two, onchange: (e) => save({ approvers: { [k.id]: { two: e.target.checked } } }) }), " ", h("b", {}, "Two people must approve"))),
                );
              }),
              h("p", { class: "note small" }, "With nobody ticked, anyone who may approve today still may. With people ticked, only they may. With two people, the step waits until a second, different person approves; either may refuse it. Such a step is approved each time, never “always”. These rules cover steps that already ask; whether a step asks is set above and on each agent."),
            ]
          : h("p", { class: "note small" }, "To name who approves each kind of step, or to require two people, add at least two people under People and sign-in."),
        h("label", {}, "The Marketplace", choice("market", [["any", "Anything may be added"], ["approved", "Only items an owner or administrator approved"]])),
        g.market === "approved"
          ? [
              h("div", { class: "label" }, `Approved Marketplace items (${g.listings.length})`),
              g.listings.length ? h("ul", { class: "refused" }, g.listings.map((id) => h("li", {}, id.replace(/^team:/, "Team: ").replace(/^kit:/, "Template or playbook: "), " ", canEdit ? h("button", { class: "plain link", onclick: () => save({ removeListing: id }) }, "Remove") : null))) : h("p", { class: "note small" }, "None yet."),
              h("p", { class: "note small" }, "To approve one, open it in the Marketplace and press its add button: you are asked whether to approve it. Agents already on your team stay."),
            ]
          : null,
        h("label", {}, "Deleting in a connected service (a calendar event, a file)", choice("deletes", [["ask", "Always ask a person first"], ["never", "Never"]])),
        h("label", {}, "The web", choice("web", [["any", "Any site, for agents with that power"], ["approved", "Only the sites approved below"], ["never", "Never"]])),
        g.web === "approved" ? [h("label", {}, "Approved sites", sites), h("p", { class: "note small" }, "A site covers its pages and its sub-sites: example.com also allows www.example.com. With none listed, the web is off."), canEdit ? h("div", {}, h("button", { onclick: () => save({ sites: sites.value }) }, "Save the list")) : null] : null,
        h("div", { class: "row wrap" }, h("label", { class: "grow" }, "Most one task may spend ($)", spend), h("label", { class: "grow" }, "Longest one task may run (minutes)", minutes)),
        h("p", { class: "note small" }, "These caps only ever tighten: an agent with a lower budget keeps it. Leave empty for no extra cap."),
        h("div", { class: "row wrap" }, h("label", { class: "grow" }, "Most all tasks together may spend in a day ($)", day), h("label", { class: "grow" }, "Pause an agent after its work got stuck this many times in an hour", stuck)),
        h("p", { class: "note small" }, data.spentToday !== undefined ? `Spent by tasks today: $${Number(data.spentToday).toFixed(2)}. When the daily limit is reached, nothing more starts until the next day or until you raise it. A paused agent loses nothing; resume it from Tasks.` : "When the daily limit is reached, nothing more starts until the next day or until you raise it."),
        canEdit ? null : h("p", { class: "note small" }, "Only owners and administrators change these rules."),
      ),
      h("div", { class: "card form" }, h("b", {}, "In plain words, right now"), h("ul", {}, data.words.map((w) => h("li", {}, w)))),
      org.members?.length
        ? h("div", { class: "card form stopall" }, h("div", { class: "row wrap" }, h("div", { class: "grow" }, h("b", {}, "Stop all agents"), h("p", { class: "note small", style: "margin: 2px 0 0" }, "Every agent on your chart pauses at once. Nothing is lost; resume them from Tasks when you are ready.")), h("button", { class: "danger", onclick: () => confirm("Pause every agent now? Work in progress stops where it is and can be resumed.") && attempt(async () => (await api("POST", "work/agents/pause", { all: true }), toast("Every agent is paused. Resume them from Tasks.")), box) }, "Stop everything")))
        : null,
      h("div", { class: "card form" }, h("b", {}, "Refused by these rules, and changes to them"), data.refused.length ? h("ul", { class: "refused" }, data.refused.map((e) => h("li", {}, h("span", { class: "note small" }, `${when(e.at)}, `), e.action, e.detail ? h("span", { class: "note small" }, `, ${e.detail}`) : null))) : h("p", { class: "note small" }, "Nothing yet.")),
    );
  };
  draw();
  return box;
}

/** A table's columns: names, types and choices. Saving keeps the values that still fit. */
function columnsDialog(t, types, done) {
  const dialog = h("dialog", { class: "aidialog" });
  const close = () => (dialog.close(), dialog.remove());
  const status = h("p", { class: "note", role: "status" });
  const TYPE_WORDS = { text: "Text", number: "Number", date: "Date", choice: "Choice (pick one)", person: "Person (you or an agent)" };
  const list = h("div", { class: "colrows" });
  const addRow = (c: any = { name: "", type: "text" }) => {
    const name = h("input", { value: c.name, placeholder: "Column name", "aria-label": "Column name" });
    const type = h("select", { "aria-label": "Type" }, types.map((x) => h("option", { value: x, selected: x === c.type }, TYPE_WORDS[x] ?? x)));
    const options = h("input", { value: (c.options ?? []).join(", "), placeholder: "Choices, separated by commas", "aria-label": "Choices", hidden: c.type !== "choice" });
    type.addEventListener("change", () => (options.hidden = type.value !== "choice"));
    const row = h("div", { class: "colrow" }, name, type, options, h("button", { type: "button", class: "plain small danger", "aria-label": "Remove this column", onclick: () => row.remove() }, "Remove"));
    row.read = () => ({ id: c.id, name: name.value, type: type.value, options: options.value });
    list.append(row);
    return name;
  };
  t.columns.forEach((c) => addRow(c));
  const save = h("button", { class: "primary" }, "Save columns");
  save.addEventListener("click", async () => {
    save.disabled = true;
    try {
      await api("PATCH", `workspace/tables/${t.id}`, { columns: [...list.children].map((r) => r.read()) });
      close();
      done();
    } catch (err) {
      status.textContent = (err as Error).message;
      status.className = "note bad";
      save.disabled = false;
    }
  });
  fill(
    dialog,
    h("h3", {}, `Columns of “${t.name}”`),
    h("p", { class: "note" }, "Each column holds one kind of value. If you change a column's type, values that no longer fit are emptied; removing a column removes its values."),
    list,
    h("div", {}, h("button", { type: "button", class: "small", onclick: () => addRow().focus() }, "+ Add a column")),
    status,
    h("div", { class: "row" }, save, h("button", { class: "plain", onclick: close }, "Cancel")),
  );
  document.body.append(dialog);
  dialog.showModal();
}

/** The tables on a workspace page: rows you edit in place, changes agents asked for, CSV in and out. */
async function drawTables(box, pageId) {
  let data;
  try {
    data = await api("GET", `workspace/tables?page=${encodeURIComponent(pageId)}`);
  } catch {
    return;
  }
  if (ui.ws?.open !== pageId) return;
  const again = () => drawTables(box, pageId);
  const run = (fn) => attempt(async () => (await fn(), await again(), loadPageSuggestions()), box);
  const pickCsv = (then) => {
    const input = h("input", { type: "file", accept: ".csv,text/csv" });
    input.addEventListener("change", async () => {
      const file = input.files?.[0];
      if (!file) return;
      if (file.size > 5_000_000) return toast("That file is larger than 5 MB. Split it into smaller files.");
      then(await file.text(), file.name.replace(/\.csv$/i, ""));
    });
    input.click();
  };
  const cell = (t, r, c) => {
    const v = r.values[c.id] ?? "";
    const set = (value) => attempt(async () => void (await api("POST", `workspace/tables/${t.id}/rows/${r.id}`, { values: { [c.id]: value } })), box).then(again);
    const label = `${c.name}`;
    if (c.type === "choice" || c.type === "person") {
      const options = c.type === "choice" ? c.options ?? [] : data.people;
      const sel = h("select", { "aria-label": label }, h("option", { value: "" }, ""), options.map((o) => h("option", { value: o, selected: o === v }, o)), v && !options.includes(v) ? h("option", { value: v, selected: true }, v) : null);
      sel.addEventListener("change", () => set(sel.value));
      return sel;
    }
    const input = h("input", { type: c.type === "number" ? "number" : c.type === "date" ? "date" : "text", value: String(v), step: "any", "aria-label": label });
    input.addEventListener("change", () => set(input.value));
    return input;
  };
  const one = (t) => {
    const name = h("input", { class: "tblname", value: t.name, "aria-label": "Table name" });
    name.addEventListener("change", () => run(() => api("PATCH", `workspace/tables/${t.id}`, { name: name.value })));
    const exportCsv = () =>
      attempt(async () => {
        const f = await api("GET", `workspace/tables/${t.id}/csv`);
        const a = h("a", { href: URL.createObjectURL(new Blob([f.csv], { type: "text/csv" })), download: f.name });
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      }, box);
    const labelOf = (r) => String(t.columns.map((c) => r.values[c.id]).find((x) => x != null && x !== "") ?? "this row");
    return h(
      "div",
      { class: "card tbl" },
      h(
        "div",
        { class: "row wrap" },
        h("div", { class: "grow" }, name, h("div", { class: "note small tblnote" }, `${t.rows.length} row${t.rows.length === 1 ? "" : "s"}, ${t.agentsChangeDirectly ? "agents change it straight away" : "agents' changes wait for you"}`)),
        h("button", { class: "small", onclick: () => columnsDialog(t, data.types, again) }, "Columns"),
        h("button", { class: "small", onclick: () => pickCsv((csv) => run(async () => toast(`${(await api("POST", "workspace/tables/import", { table: t.id, csv })).added} rows added.`))) }, "Import CSV"),
        h("button", { class: "small", onclick: exportCsv }, "Export CSV"),
        h("button", { class: "small plain danger", onclick: () => confirm(`Delete the table “${t.name}” and its ${t.rows.length} row${t.rows.length === 1 ? "" : "s"}? This cannot be undone. Export it first if you may need it.`) && run(() => api("DELETE", `workspace/tables/${t.id}`)) }, "Delete"),
      ),
      t.changes.length
        ? h(
            "div",
            { class: "tblwaiting" },
            h("div", { class: "label" }, `Waiting for you (${t.changes.length})`),
            t.changes.map((ch) => {
              const target = ch.row ? t.rows.find((r) => r.id === ch.row) : null;
              const words = `${ch.row ? `Change “${target ? labelOf(target) : "a deleted row"}”` : "Add a row"}: ${t.columns.filter((c) => c.id in ch.values).map((c) => `${c.name} = ${ch.values[c.id] ?? "(empty)"}`).join(", ")}`;
              return h("div", { class: "row wrap" }, h("span", { class: "grow" }, h("b", {}, ch.authorName), `: ${words}`, ch.note ? h("span", { class: "note small" }, `, ${ch.note}`) : null), h("button", { class: "small primary", onclick: () => run(() => api("POST", `workspace/tables/${t.id}/changes/${ch.id}`, { decision: "accept" })) }, "Accept"), h("button", { class: "small", onclick: () => run(() => api("POST", `workspace/tables/${t.id}/changes/${ch.id}`, { decision: "decline" })) }, "Decline"));
            }),
          )
        : null,
      h(
        "div",
        { class: "tblscroll" },
        h(
          "table",
          { class: "tblgrid" },
          h("thead", {}, h("tr", {}, t.columns.map((c) => h("th", { scope: "col" }, c.name, h("span", { class: "note small" }, ` ${c.type}`))), h("th", { "aria-label": "Delete" }))),
          h(
            "tbody",
            {},
            t.rows.map((r) => h("tr", {}, t.columns.map((c) => h("td", {}, cell(t, r, c))), h("td", {}, h("button", { class: "plain small danger", "aria-label": `Delete the row ${labelOf(r)}`, title: "Delete this row", onclick: () => confirm(`Delete the row “${labelOf(r)}”?`) && run(() => api("DELETE", `workspace/tables/${t.id}/rows/${r.id}`)) }, "×")))),
          ),
        ),
      ),
      h("div", {}, h("button", { class: "small", onclick: () => run(() => api("POST", `workspace/tables/${t.id}/rows`, { values: {} })) }, "+ Add a row")),
    );
  };
  fill(
    box,
    data.tables.length ? h("h3", {}, "Tables") : null,
    data.tables.map(one),
    !lab("office") && !data.tables.length ? null : h(
      "div",
      { class: "row wrap" },
      h("button", { class: "small", onclick: () => run(() => api("POST", "workspace/tables", { page: pageId, name: "New table", columns: [{ name: "Name", type: "text" }, { name: "Status", type: "choice", options: ["To do", "Doing", "Done"] }, { name: "Owner", type: "person" }, { name: "Due", type: "date" }, { name: "Amount", type: "number" }] })) }, "+ Add a table"),
      h("button", { class: "small", onclick: () => pickCsv((csv, name) => run(() => api("POST", "workspace/tables/import", { page: pageId, name, csv }))) }, "Import a CSV as a new table"),
      data.tables.length ? null : h("span", { class: "note small" }, "A table holds records such as customers, stock or a tracker. Agents who can see this page can read it."),
    ),
  );
}

/** Which guide explains each page. */
const GUIDES_BY_VIEW = { sessions: "chat", people: "work-in-progress", chat: "chat", inbox: "inbox", tasks: "tasks", projects: "projects", project: "projects", home: "work-in-progress", quest: "work-in-progress", bot: "work-in-progress", jobs: "schedules", team: "organization", market: "marketplace", marketbot: "marketplace", workspace: "workspace", start: "getting-started", apps: "apps", contacts: "contacts", office: "office", slides: "office", docs: "office", notes: "office", security: "security", sheets: "office", library: "library", memory: "memory", skills: "skills", audit: "audit-log", integrations: "integrations", settings: "settings" };
export const guideFor = (view) => (view === "integrations" && ui.integration === "ai-models" ? "ai-models" : GUIDES_BY_VIEW[view] ?? null);

/** Shows a user guide in a reader beside the page. Links between guides open in the reader; the list of guides is on the left. */
export async function showGuide(id) {
  let doc;
  let list: any[] = [];
  try {
    [doc, list] = await Promise.all([api("GET", `guide/${encodeURIComponent(id)}`), api("GET", "guide").catch(() => [])]);
  } catch (err) {
    return attempt(() => Promise.reject(err));
  }
  document.querySelector("dialog.guidedialog")?.remove();
  const body = h("div", { class: "md guidedoc" }, renderMarkdown(doc.markdown.replace(/^#\s+[^\n]*\n+/, "")));
  body.addEventListener("click", (e) => {
    const a = e.target.closest("a[href]");
    if (!a) return;
    const href = a.dataset.doc ?? a.getAttribute("href");
    if (a.dataset.doc) e.preventDefault();
    const other = href.match(/^(?:\.\/)?([a-z-]+)\.md(?:#.*)?$/);
    if (other) return showGuide(other[1]);
    // A guide that points at a policy opens it in the policy reader.
    const legal = { "TERMS.md": "terms", "PRIVACY.md": "privacy", "ACCEPTABLE_USE.md": "acceptable-use", LICENSE: "license", "SECURITY.md": "security", "THIRD_PARTY_NOTICES.md": "notices" }[href.split("/").pop().split("#")[0]];
    if (legal) return close(), showLegal(legal);
    if (/^https?:/.test(href)) a.target = "_blank";
  });
  const nav = h(
    "nav",
    { class: "guidenav", "aria-label": "All guides" },
    list.map((g) => h("button", { class: `plain${g.id === doc.id ? " on" : ""}`, "aria-current": g.id === doc.id ? "page" : null, onclick: () => showGuide(g.id) }, g.title)),
  );
  const close = () => (dialog.close(), dialog.remove());
  const dialog = h(
    "dialog",
    { class: "guidedialog" },
    h("div", { class: "row guidehead" }, h("span", { class: "guidekicker" }, "User guide"), h("h2", { class: "grow" }, doc.title), h("button", { class: "plain small", "aria-label": "Close", onclick: close }, "✕")),
    h("div", { class: "guidecols" }, nav, body),
  );
  dialog.addEventListener("cancel", () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
  body.scrollTop = 0;
}
window.talqavaShowGuide = showGuide;
// For the desktop app's menu bar item: start a new session from anywhere.
window.talqavaNewSession = () => go("chat");
// A link to one of Talqava's own documents never leaves the page; the reader showing it opens it.
document.addEventListener("click", (e) => (e.target as Element).closest?.("a.doclink") && e.preventDefault(), true);

/** Shows one of the app's documents (terms, privacy policy, licence, notices…) in a reader. Links between them open here. */
export async function showLegal(id) {
  let doc;
  try {
    doc = await api("GET", `legal/${encodeURIComponent(id)}`);
  } catch (err) {
    return attempt(() => Promise.reject(err));
  }
  document.querySelector("dialog.legaldialog")?.remove();
  const files = { "TERMS.md": "terms", "PRIVACY.md": "privacy", "ACCEPTABLE_USE.md": "acceptable-use", LICENSE: "license", "SECURITY.md": "security", "OPEN_SOURCE_POLICY.md": "open-source", "APPROVED_LICENSES.md": "approved-licenses", "THIRD_PARTY_NOTICES.md": "notices" };
  // The document's own first heading is its title, already shown at the top.
  const body = h("div", { class: "md legaldoc" }, id === "license" ? h("pre", {}, doc.markdown) : renderMarkdown(doc.markdown.replace(/^#\s+[^\n]*\n+/, "")));
  body.addEventListener("click", (e) => {
    const a = e.target.closest("a[href]");
    if (!a) return;
    if (a.dataset.doc) e.preventDefault();
    const name = (a.dataset.doc ?? a.getAttribute("href")).split(/[/#]/).filter(Boolean).find((p) => files[p]);
    if (name) return e.preventDefault(), showLegal(files[name]);
    if (/^https?:/.test(a.getAttribute("href"))) a.target = "_blank";
  });
  const dialog = h("dialog", { class: "needs legaldialog" }, h("div", { class: "row" }, h("h2", { class: "grow" }, doc.title), h("button", { class: "plain small", "aria-label": "Close", onclick: () => (dialog.close(), dialog.remove()) }, "✕")), body);
  dialog.addEventListener("cancel", () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
}
// The Mac app's Help menu opens these too.
window.talqavaShowLegal = showLegal;

/** One line of a page's Markdown as plain reading text, for showing a change: "- [ ] x" becomes "☐ x". */
export const diffText = (line) =>
  String(line ?? "")
    .replace(/^([A-Z]{1,2}\d{1,4})\t/, "$1: ") // a sheet's cell
    .replace(/^(\s*)[-*+] \[ \] /, "$1☐ ")
    .replace(/^(\s*)[-*+] \[[xX]\] /, "$1☑ ")
    .replace(/^(\s*)[-*+] /, "$1• ")
    .replace(/^#{1,6}\s+/, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1") || " ";

/** A page's earlier versions, to look at or put back. */
async function pageHistory(page) {
  const versions = await api("GET", `workspace/pages/${page.id}/revisions`).catch(() => []);
  const view = h("div", { class: "md wsrevview" });
  const list = h(
    "div",
    { class: "wsrevs" },
    versions.map((v, i) =>
      h(
        "div",
        { class: "row" },
        h("button", { class: "plain grow wsrevbtn", onclick: async () => fill(view, renderMarkdown((await api("GET", `workspace/pages/${page.id}/revisions/${v.rev}`)).markdown || "(empty)")) }, `${when(v.at)}, ${v.author}${i === 0 ? ", current" : ""}`),
        i === 0 ? null : h("button", { class: "small", onclick: () => confirm("Put this version back? The page as it is now stays in the history.") && attempt(async () => (await api("POST", `workspace/pages/${page.id}/revisions/${v.rev}`), document.querySelector<HTMLDialogElement>("dialog.libdialog")?.close(), document.querySelector("dialog.libdialog")?.remove(), workspaceView())) }, "Put back"),
      ),
    ),
  );
  libDialog(`History of “${page.title}”`, h("div", { class: "wshistory" }, versions.length ? list : h("p", { class: "note" }, "No earlier versions yet."), view), []);
}
