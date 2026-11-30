// Talqava Files: documents, notes, pages and the files you bring in. This page draws All files (overview.js), Notes,
// Documents, the Library and the Workspace; sheets and decks are drawn by the Sheets and Slides apps.
//
// Documents and notes are kept by Office (talqava.files), so removing this app keeps them. A note is private until the
// owner shares it: no agent can find or read it. Who may see a file, changes agents suggest, comments, attachments,
// history and Word files are in Office's full editor, which this page opens with talqava.ui.openFile; an app is never
// given a way to share a file. Writing uses Office's own page editor (editor.js, window.TalqavaEditor).
"use strict";

const $side = document.getElementById("side");
const $main = document.getElementById("main");
const SCREENS = {
  notes: { kind: "note", name: "Notes", one: "note", many: "notes", group: "Notebook", groups: "Notebooks", none: "No notebook" },
  docs: { kind: "doc", name: "Documents", one: "document", many: "documents", group: "Folder", groups: "Folders", none: "No folder" },
  workspace: { kind: "page", name: "Workspace", one: "page", many: "pages" },
};
const closed = new Set(); // pages whose pages inside are hidden in the tree
const s = { screen: "notes", folder: null, tag: null, q: "", open: null, hasTeam: false };
let list = { files: [], folders: [], notebooks: [], tags: [] };
let file = null; // the open file, with its text
let editor = null; // the page editor for the open file
let pending = null; // text typed and not yet saved
let timer = 0;
const here = () => SCREENS[s.screen];

// ---------- small helpers ----------
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else if (k === "value") el.value = v;
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) el.append(kid instanceof Node ? kid : String(kid));
  return el;
}
const fill = (el, ...kids) => (el.replaceChildren(), el.append(...kids.flat(Infinity).filter((k) => k != null && k !== false)), el);
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const day = (iso) => {
  const d = new Date(iso);
  const today = new Date();
  if (d.toDateString() === today.toDateString()) return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return d.toLocaleDateString([], { day: "numeric", month: "short", ...(d.getFullYear() === today.getFullYear() ? {} : { year: "numeric" }) });
};
const tagsOf = (text) => [...new Set(String(text).split(",").map((t) => t.trim()).filter(Boolean))];
const untitled = (t) => t || "Untitled";

function banner(text) {
  const b = h("div", { class: "banner", role: "alert" }, text);
  $main.prepend(b);
  setTimeout(() => b.remove(), 9000);
}
async function act(fn, done = "") {
  try {
    const out = await fn();
    if (done) talqava.ui.toast(done);
    return out;
  } catch (err) {
    banner(err.message);
    return null;
  }
}
function dialog(title, body, yes) {
  return new Promise((resolve) => {
    const d = h("dialog", { class: "dialog" });
    const done = (v) => (d.close(), d.remove(), resolve(v));
    fill(d, h("h2", {}, title), body, h("div", { class: "row end" }, h("button", { class: "plain", onclick: () => done(null) }, "Cancel"), h("button", { class: "primary", onclick: () => done(yes[1]()) }, yes[0])));
    d.addEventListener("cancel", (e) => (e.preventDefault(), done(null)));
    d.addEventListener("keydown", (e) => e.key === "Enter" && e.target.tagName === "INPUT" && (e.preventDefault(), done(yes[1]())));
    document.body.append(d);
    d.showModal();
  });
}
// What the owner had open and chose on each screen, kept between visits.
const remember = () => talqava.storage.set(s.screen, { folder: s.folder, tag: s.tag, open: s.open }).catch(() => {});

// ---------- saving as the owner types ----------
async function flush() {
  clearTimeout(timer);
  if (pending == null || !file) return;
  const text = pending;
  pending = null;
  setStatus("Saving…");
  try {
    const saved = await talqava.files.save(file.id, text, file.rev);
    // An agent's change made meanwhile comes back merged in; it is shown only when nothing was typed since.
    file = { ...file, ...saved, markdown: pending ?? saved.markdown };
    if (pending == null && editor && saved.markdown !== text) editor.setMarkdown(saved.markdown);
    const i = list.files.findIndex((f) => f.id === saved.id);
    if (i >= 0) list.files[i] = { ...list.files[i], summary: saved.summary, updatedAt: saved.updatedAt, updatedBy: saved.updatedBy };
    setStatus(pending == null ? "Saved" : "Editing");
    drawSide();
  } catch (err) {
    pending = text;
    setStatus("Not saved");
    banner(err.message);
  }
}
function typed() {
  if (!editor) return;
  pending = editor.markdown();
  setStatus("Editing");
  clearTimeout(timer);
  timer = setTimeout(flush, 800);
}
const setStatus = (text) => {
  const el = $main.querySelector(".status");
  if (el) el.textContent = text;
};
window.addEventListener("pagehide", () => flush());
document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && flush());

// ---------- the list ----------
async function load() {
  try {
    list = await talqava.files.list(s.screen === "workspace" ? "page" : "");
  } catch (err) {
    fill($side);
    return fill($main, h("div", { class: "banner" }, err.message));
  }
  if (s.folder && !groupsOf(mine()).includes(s.folder)) s.folder = null;
  if (s.tag && !list.tags.includes(s.tag)) s.tag = null;
  drawSide();
}
const mine = () => list.files.filter((f) => f.kind === here().kind);
const groupsOf = (files) => [...new Set(files.map((f) => f.folder).filter(Boolean))].sort((a, b) => a.localeCompare(b));

function shown() {
  const needle = s.q.trim().toLowerCase();
  return mine().filter((n) => (!s.folder || n.folder === s.folder) && (!s.tag || n.tags.includes(s.tag)) && (!needle || `${n.title} ${n.summary} ${n.tags.join(" ")} ${n.folder} ${n.attached ?? ""}`.toLowerCase().includes(needle)));
}

function drawSide() {
  if (s.screen === "workspace") return drawTree();
  const sc = here();
  const files = mine();
  const groups = groupsOf(files);
  const tags = s.screen === "notes" ? [...new Set(files.flatMap((n) => n.tags))].sort() : [];
  const showing = shown();
  const q = h("input", { type: "search", class: "search", value: s.q, placeholder: `Search ${sc.many}`, "aria-label": `Search ${sc.many}` });
  q.addEventListener("input", () => {
    s.q = q.value;
    drawSide();
    if (!s.open) drawHome();
    const again = $side.querySelector("input[type=search]");
    again.focus();
    again.setSelectionRange(again.value.length, again.value.length);
  });
  const pick = (label, on, set, n) => h("button", { class: `plain pick ${on ? "on" : ""}`, "aria-pressed": String(on), onclick: () => (set(), remember(), drawSide(), !s.open && drawHome()) }, h("span", { class: "grow" }, label), h("span", { class: "note small" }, String(n)));
  const card = (n) =>
    h(
      "button",
      { class: `plain filecard ${s.open === n.id ? "on" : ""}`, "aria-current": s.open === n.id ? "true" : null, onclick: () => openFile(n.id) },
      h("span", { class: "row" }, h("b", { class: "grow" }, n.pinned ? "📌 " : "", untitled(n.title)), n.suggestions ? h("span", { class: "count", title: "Changes from your team, waiting for you" }, String(n.suggestions)) : null),
      s.screen === "notes" && n.summary ? h("span", { class: "sum" }, n.summary.slice(0, 110)) : null,
      h("span", { class: "note small" }, `${day(n.updatedAt)}${n.folder ? `, ${n.folder}` : ""}, ${n.private ? "private" : s.screen === "notes" ? "shared with agents" : n.readers.toLowerCase()}`),
    );
  fill(
    $side,
    h("div", { class: "row sidehead" }, h("button", { class: `plain home ${s.open ? "" : "on"}`, onclick: () => openFile(null) }, sc.name), h("button", { class: "small", onclick: () => newFile() }, s.screen === "notes" ? "+ Note" : "+ Document")),
    s.screen === "notes" ? h("button", { class: "plain small clip", onclick: clip }, "Save a web page as a note") : null,
    q,
    h("div", { class: "label" }, sc.groups),
    pick(`All ${sc.many}`, !s.folder, () => (s.folder = null), files.length),
    groups.map((name) => pick(name, s.folder === name, () => (s.folder = name), files.filter((n) => n.folder === name).length)),
    tags.length ? [h("div", { class: "label" }, "Tags"), h("div", { class: "row wrap tags" }, tags.map((t) => h("button", { class: `chip ${s.tag === t ? "on" : ""}`, "aria-pressed": String(s.tag === t), onclick: () => ((s.tag = s.tag === t ? null : t), remember(), drawSide(), !s.open && drawHome()) }, t)))] : null,
    h("div", { class: "label" }, count(showing.length, sc.one, sc.many)),
    h("div", { class: "cards" }, showing.map(card)),
    files.length ? null : h("p", { class: "note small calm" }, `No ${sc.many} yet.`),
  );
  document.body.classList.toggle("reading", Boolean(s.open));
}

// The Workspace's pages, as the tree they are: a page can hold pages.
function drawTree() {
  const pages = mine();
  const kids = new Map();
  for (const p of pages) (kids.get(p.parent) ?? kids.set(p.parent, []).get(p.parent)).push(p);
  const needle = s.q.trim().toLowerCase();
  const q = h("input", { type: "search", class: "search", value: s.q, placeholder: "Find a page", "aria-label": "Find a page" });
  q.addEventListener("input", () => {
    s.q = q.value;
    drawTree();
    const again = $side.querySelector("input[type=search]");
    again.focus();
    again.setSelectionRange(again.value.length, again.value.length);
  });
  const row = (p, depth) => {
    const inside = kids.get(p.id) ?? [];
    const shut = closed.has(p.id) && !needle;
    return h(
      "li",
      {},
      h(
        "div",
        { class: `treerow ${s.open === p.id ? "on" : ""}`, style: `--depth: ${depth}` },
        inside.length ? h("button", { class: "plain caret", "aria-expanded": String(!shut), "aria-label": `${shut ? "Show" : "Hide"} the pages in ${untitled(p.title)}`, onclick: () => (shut ? closed.delete(p.id) : closed.add(p.id), drawTree()) }, shut ? "▸" : "▾") : h("span", { class: "caret" }),
        h("button", { class: "plain treelink", "aria-current": s.open === p.id ? "true" : null, title: p.summary || p.title, onclick: () => openFile(p.id) }, h("span", { "aria-hidden": "true" }, p.icon || "📄"), h("span", { class: "grow" }, untitled(p.title)), p.suggestions ? h("span", { class: "count", title: "Changes from your team, waiting for you" }, String(p.suggestions)) : null),
        h("button", { class: "plain addin", "aria-label": `Add a page inside ${untitled(p.title)}`, title: "Add a page inside", onclick: () => newFile({ parent: p.id }) }, "+"),
      ),
      inside.length && !shut ? h("ul", { class: "tree" }, inside.map((c) => row(c, depth + 1))) : null,
    );
  };
  const found = needle ? pages.filter((p) => `${p.title} ${p.summary}`.toLowerCase().includes(needle)) : null;
  fill(
    $side,
    h("div", { class: "row sidehead" }, h("button", { class: `plain home ${s.open ? "" : "on"}`, onclick: () => openFile(null) }, "Workspace"), h("button", { class: "small", onclick: () => newFile() }, "+ Page")),
    q,
    found ? [h("div", { class: "label" }, count(found.length, "page", "pages")), h("ul", { class: "tree" }, found.map((p) => row(p, 0)))] : pages.length ? h("ul", { class: "tree" }, (kids.get(null) ?? []).map((p) => row(p, 0))) : h("p", { class: "note small calm" }, "No pages yet. Add one, or start from a template."),
  );
  document.body.classList.toggle("reading", Boolean(s.open));
}

// ---------- making, opening and removing ----------
async function newFile(extra = {}) {
  await flush();
  const made = await act(() => talqava.files.add(s.screen === "workspace" ? { kind: "page", title: "", ...extra } : { kind: here().kind, title: "", folder: s.folder ?? "", tags: s.tag ? [s.tag] : [] }));
  if (!made) return;
  if (made.parent) closed.delete(made.parent);
  list.files.unshift(made);
  await openFile(made.id, made);
  $main.querySelector("input.title")?.focus();
}

async function clip() {
  const box = h("input", { type: "url", placeholder: "https://", "aria-label": "The page's address" });
  const got = await dialog("Save a web page as a note", h("div", { class: "form" }, h("label", {}, "Paste the page's address. Office reads the page and keeps its words as a private note.", box)), ["Save as a note", () => box.value.trim()]);
  if (!got) return;
  await flush();
  const made = await act(() => talqava.files.clip(got), "Saved as a note. It is private until you share it.");
  if (!made) return;
  await load();
  await openFile(made.id, made);
}

async function openFile(id, got = null) {
  await flush();
  editor?.destroy();
  editor = null;
  s.open = id;
  file = null;
  remember();
  drawSide();
  if (!id) return drawHome();
  try {
    file = got ?? (await talqava.files.get(id));
  } catch (err) {
    s.open = null;
    remember();
    drawSide();
    drawHome();
    return banner(err.message);
  }
  if (s.open === id) drawFile();
}

async function removeFile() {
  if (!file) return;
  if (!(await talqava.ui.confirm(`Remove “${untitled(file.title)}”?`, "It goes to Deleted in Files, where you can bring it back for 30 days.", "Remove"))) return;
  pending = null;
  clearTimeout(timer);
  const id = file.id;
  if (await act(() => talqava.files.remove(id), "Removed. It is in Deleted for 30 days.")) {
    list.files = list.files.filter((f) => f.id !== id);
    await openFile(null);
    load();
  }
}

const change = (patch) =>
  act(async () => {
    await flush();
    const id = file.id;
    const saved = await talqava.files.update(id, patch);
    await load();
    if (file?.id !== id) return;
    file = { ...file, ...saved, markdown: file.markdown };
    drawHead();
  });

const full = (id = file?.id) => flush().then(() => id && talqava.ui.openFile(id));

// ---------- the screens ----------
function drawHome() {
  const sc = here();
  editor?.destroy();
  editor = null;
  if (s.screen === "notes") {
    return fill(
      $main,
      h("div", { class: "intro" }, h("h1", {}, "Notes"), h("p", { class: "lead" }, "Quick notes, meeting notes and ideas. A note is private: no agent can find or read it, and it is never sent to an AI model, until you choose who can see it.")),
      h("div", { class: "row" }, h("button", { class: "primary", onclick: () => newFile() }, "+ New note")),
      h("div", { class: "card quiet" }, h("b", {}, "What a note can become"), h("ul", {}, h("li", {}, "A task: open the note's ⋯ menu and hand it to your team."), h("li", {}, "A document, when it grows into a letter or proposal."), h("li", {}, "A Workspace page, when it becomes a procedure agents should follow."))),
    );
  }
  if (s.screen === "workspace") return drawWorkspaceHome();
  const docs = shown();
  const waiting = mine().filter((f) => f.suggestions);
  let ask = null;
  if (s.hasTeam) {
    const what = h("input", { placeholder: "e.g. A one-page proposal for a new customer, using our price list", "aria-label": "What should the document say" });
    const send = () => {
      const text = what.value.trim();
      if (!text) return banner("Say what the document should be.");
      talqava.team.ask({ name: `Write: ${text}`.slice(0, 80), text: `Write this document: ${text}\n\nBefore you write, look in the workspace for pages that apply (prices, procedures, rules) and follow them. Save the finished document with the workspace tool: action "file", kind "document", with a clear title. Say in your report where it is.` }).then(() => (what.value = ""), (err) => banner(err.message));
    };
    what.addEventListener("keydown", (e) => e.key === "Enter" && send());
    ask = h("div", { class: "card quiet" }, h("b", {}, "Have your team write one"), h("p", { class: "note" }, "Say what it should be. You see the task and send it."), h("div", { class: "row askrow" }, what, h("button", { onclick: send }, "Ask")));
  }
  fill(
    $main,
    h("div", { class: "intro" }, h("h1", {}, sc.name), h("p", { class: "lead" }, "Letters, proposals, reports and policies. A document you write is open to your agents unless you choose otherwise, and what they change waits for your yes.")),
    h("div", { class: "row" }, h("button", { class: "primary", onclick: () => newFile() }, "+ New document")),
    waiting.length ? h("div", { class: "card quiet waiting" }, h("b", {}, `${count(waiting.length, "document has", "documents have")} changes from your team waiting.`), h("div", { class: "row wrap" }, waiting.map((f) => h("button", { class: "small", onclick: () => full(f.id) }, untitled(f.title))))) : null,
    ask,
    docs.length
      ? h(
          "div",
          { class: "card table" },
          h(
            "table",
            {},
            h("thead", {}, h("tr", {}, ["Name", "Folder", "Last change", "Who can read it"].map((t) => h("th", { scope: "col" }, t)))),
            h("tbody", {}, docs.map((f) => h("tr", {}, h("td", {}, h("button", { class: "plain link", onclick: () => openFile(f.id) }, untitled(f.title)), f.protected ? h("span", { class: "tag" }, "protected") : null), h("td", {}, f.folder || "—"), h("td", {}, `${f.updatedBy}, ${day(f.updatedAt)}`), h("td", {}, f.readers)))),
          ),
        )
      : mine().length
        ? h("p", { class: "note" }, "No documents match.")
        : null,
  );
}

async function drawWorkspaceHome() {
  const pages = mine();
  const waiting = pages.filter((p) => p.suggestions);
  const recent = [...pages].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 6);
  const sets = h("div", { class: "grid" }, h("p", { class: "note" }, "Loading…"));
  fill(
    $main,
    h("div", { class: "intro" }, h("h1", {}, "Workspace"), h("p", { class: "lead" }, "Pages your agents work from: how your business runs, procedures, checklists and decisions. Agents read them before they start, follow them, and suggest changes for you to accept.")),
    h("div", { class: "row" }, h("button", { class: "primary", onclick: () => newFile() }, "+ New page")),
    waiting.length ? h("div", { class: "card quiet waiting" }, h("b", {}, `${count(waiting.length, "page has", "pages have")} changes from your team waiting.`), h("div", { class: "row wrap" }, waiting.map((p) => h("button", { class: "small", onclick: () => full(p.id) }, untitled(p.title))))) : null,
    recent.length ? [h("div", { class: "label" }, "Recently changed"), h("div", { class: "grid" }, recent.map((p) => h("button", { class: "card quiet tile", onclick: () => openFile(p.id) }, h("span", { class: "bigicon", "aria-hidden": "true" }, p.icon || "📄"), h("b", {}, untitled(p.title)), h("span", { class: "note small" }, `${p.updatedBy}, ${day(p.updatedAt)}`))))] : null,
    h("div", { class: "label" }, "Start from a template"),
    h("p", { class: "note" }, "Ready-made pages written for a small business. Add them, then change them to match how you work."),
    sets,
  );
  const templates = await talqava.files.templates().catch((err) => (banner(err.message), []));
  if (s.screen !== "workspace" || s.open) return;
  fill(
    sets,
    templates.map((t) =>
      h(
        "div",
        { class: "card quiet tile" },
        h("b", {}, t.name),
        h("span", { class: "note small" }, t.summary),
        h("span", { class: "note small" }, `${count(t.pages.length, "page", "pages")}: ${t.pages.slice(0, 4).join(", ")}${t.pages.length > 4 ? "…" : ""}`),
        h("button", { class: "small", onclick: async () => { const top = await act(() => talqava.files.addTemplate(t.id), `Added “${t.name}”.`); if (top) await load(), openFile(top.id, top); } }, "Add these pages"),
      ),
    ),
  );
}

// The row above an open file, and its name, folder and tags. Drawn again after a change; the writing is left alone.
function drawHead() {
  const n = file;
  const sc = here();
  const head = $main.querySelector(".filehead");
  if (!head) return;
  const title = h("input", { class: "title", value: n.title === "Untitled" ? "" : n.title, placeholder: "Untitled", maxlength: 200, "aria-label": "Title" });
  title.addEventListener("change", () => change({ title: title.value }));
  title.addEventListener("keydown", (e) => e.key === "Enter" && (e.preventDefault(), editor?.focus("start")));
  const folder = s.screen === "workspace" ? insideOf(n) : h("input", { value: n.folder, list: "groups", placeholder: sc.none, maxlength: 80, "aria-label": sc.group });
  if (s.screen !== "workspace") folder.addEventListener("change", () => change({ folder: folder.value.trim() }));
  const tags = s.screen === "notes" ? h("input", { value: n.tags.join(", "), placeholder: "Tags, with commas between", "aria-label": "Tags" }) : null;
  tags?.addEventListener("change", () => change({ tags: tagsOf(tags.value) }));
  const handTo = s.hasTeam
    ? h("button", { class: "plain", onclick: () => talqava.team.ask({ name: untitled(n.title).slice(0, 120), text: s.screen === "notes" ? `Here is my note “${untitled(n.title)}”:\n\n${(editor?.markdown() ?? n.markdown).slice(0, 3500)}\n\n` : `This is about the ${s.screen === "workspace" ? "workspace page" : "document"} “${untitled(n.title)}” in Files. Read it first, then ` }).catch((err) => banner(err.message)) }, s.screen === "notes" ? "Hand it to your team" : "Ask your team about it")
    : null;
  const menu = h(
    "details",
    { class: "menu" },
    h("summary", { "aria-label": "More", title: "More" }, "⋯"),
    h("div", { class: "menulist" }, h("button", { class: "plain", onclick: () => full() }, s.screen === "notes" ? "Who can see it, comments and history" : s.screen === "workspace" ? "Sharing, what agents may change, and history" : "Sharing, changes, history and Word"), handTo, h("button", { class: "plain danger", onclick: removeFile }, `Remove ${sc.one}`)),
  );
  const on = document.activeElement?.getAttribute("aria-label");
  fill(
    head,
    h(
      "div",
      { class: "row notehead" },
      h("button", { class: "plain small back", onclick: () => openFile(null) }, `← ${sc.name}`),
      n.icon && s.screen === "workspace" ? h("span", { "aria-hidden": "true" }, n.icon) : null,
      h("span", { class: `tag ${n.private ? "" : "shared"}`, title: n.private ? "No agent can find or read it." : "Agents you chose can read it." }, n.private ? "Private" : s.screen === "notes" ? "Shared with agents" : n.readers),
      n.protected ? h("span", { class: "tag" }, "Protected") : null,
      h("span", { class: "status note small", role: "status" }, ""),
      h("span", { class: "grow" }),
      s.screen === "notes" ? h("button", { class: `plain small ${n.pinned ? "on" : ""}`, "aria-pressed": String(n.pinned), onclick: () => change({ pinned: !n.pinned }) }, n.pinned ? "Pinned" : "Pin") : null,
      menu,
    ),
    n.suggestions ? h("div", { class: "card quiet waiting row wrap" }, h("span", { class: "grow" }, `${count(n.suggestions, "change", "changes")} from your team waiting for your yes.`), h("button", { class: "small", onclick: () => full() }, "See the changes")) : null,
    title,
    h("div", { class: "row two" }, h("label", {}, s.screen === "workspace" ? "Inside" : sc.group, folder), tags ? h("label", {}, "Tags", tags) : null),
    h("datalist", { id: "groups" }, groupsOf(mine()).map((x) => h("option", { value: x }))),
  );
  if (on) head.querySelector(`[aria-label="${CSS.escape(on)}"]`)?.focus();
}

// Where a workspace page sits: at the top, or inside another page (never inside itself or a page within it).
function insideOf(n) {
  const pages = mine();
  const below = new Set([n.id]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const p of pages) if (p.parent && below.has(p.parent) && !below.has(p.id)) below.add(p.id), (grew = true);
  }
  const box = h("select", { "aria-label": "Inside" }, h("option", { value: "" }, "At the top of the Workspace"), pages.filter((p) => !below.has(p.id)).map((p) => h("option", { value: p.id }, untitled(p.title))));
  box.value = n.parent ?? "";
  box.addEventListener("change", () => change({ parent: box.value || null }));
  return box;
}

function drawFile() {
  const n = file;
  editor?.destroy();
  editor = null;
  const head = h("div", { class: "filehead" });
  const surface = h("div", { class: "wseditor" });
  const menu = h("div", { class: "slashmenu", role: "listbox", hidden: true });
  const extras = [n.files.length ? count(n.files.length, "attachment", "attachments") : "", n.comments ? count(n.comments, "comment", "comments") : ""].filter(Boolean);
  fill(
    $main,
    head,
    toolbar(),
    h("div", { class: "paper" }, surface),
    menu,
    extras.length ? h("p", { class: "note small foot" }, `${extras.join(", ")}. `, h("button", { class: "plain link", onclick: () => full() }, "Open in the full editor")) : null,
  );
  drawHead();
  editor = window.TalqavaEditor.createEditor(surface, {
    markdown: n.markdown,
    placeholder: s.screen === "notes" ? "Write here, type / for headings, lists and to-dos, or [[ to link a file" : s.screen === "workspace" ? "Write here, type / for headings, lists and tables, or [[ to link a page" : "Write here, type / for headings, lists and tables, or [[ to link a file",
    onChange: typed,
    onSlash: (q, at) => slashMenu(menu, q, at),
    onSlashEnd: () => (menu.hidden = true),
    onLink: (q, at) => linkMenu(menu, q, at),
    onLinkEnd: () => (menu.hidden = true),
  });
  // A link to another of the owner's files opens it with a Ctrl or ⌘ click; this sealed page can follow no other address.
  surface.addEventListener("click", (e) => {
    const a = e.target.closest?.("a[href]");
    if (!a) return;
    e.preventDefault();
    const page = /^#page\/([\w-]+)$/.exec(a.getAttribute("href"));
    if (page && (e.metaKey || e.ctrlKey)) talqava.ui.openFile(page[1]);
  });
  document.body.classList.add("reading");
}

// ---------- writing: the toolbar and the "/" and "[[" menus ----------
function toolbar() {
  const b = (label, run) => h("button", { class: "plain tool", onmousedown: (e) => e.preventDefault(), onclick: run }, label);
  const block = (id) => () => editor?.block(id);
  return h(
    "div",
    { class: "row wrap toolbar", role: "toolbar", "aria-label": "Formatting" },
    b("Text", block("text")),
    b("Heading", block("h2")),
    b("Smaller heading", block("h3")),
    h("span", { class: "sep" }),
    b("Bold", () => editor?.format("bold")),
    b("Italic", () => editor?.format("italic")),
    h("span", { class: "sep" }),
    b("List", block("bullets")),
    b("Numbered list", block("numbers")),
    b("Checklist", block("checklist")),
    s.screen !== "notes" ? b("Table", block("table")) : null,
    b("Link", async () => {
      const box = h("input", { type: "url", placeholder: "https://", "aria-label": "Address" });
      const got = await dialog("Link", h("div", { class: "form" }, h("label", {}, "The address. Leave it empty to take a link off.", box)), ["Set link", () => box.value.trim()]);
      if (got != null) editor?.format("link", got);
    }),
  );
}

function placeMenu(menu, at) {
  menu.hidden = false;
  menu.style.left = `${Math.max(8, Math.min(at.left, window.innerWidth - 290))}px`;
  menu.style.top = `${at.bottom + 6 + window.scrollY}px`;
}
function slashMenu(menu, q, at) {
  const blocks = window.TalqavaEditor.BLOCKS.filter((b) => (s.screen !== "notes" || b.id !== "table") && (!q || b.words.includes(q) || b.label.toLowerCase().includes(q)));
  if (!blocks.length) return (menu.hidden = true);
  fill(menu, blocks.map((b) => h("button", { class: "plain item", role: "option", onmousedown: (e) => e.preventDefault(), onclick: () => editor?.block(b.id) }, h("b", {}, b.label), h("span", { class: "note small" }, b.hint))));
  placeMenu(menu, at);
}
function linkMenu(menu, q, at) {
  const found = list.files.filter((f) => f.id !== file?.id && untitled(f.title).toLowerCase().includes(q)).slice(0, 8);
  fill(menu, found.length ? found.map((f) => h("button", { class: "plain item", role: "option", onmousedown: (e) => e.preventDefault(), onclick: () => editor?.linkPage(f.id, untitled(f.title)) }, h("b", {}, untitled(f.title)), h("span", { class: "note small" }, f.kind === "note" ? "Note" : f.kind === "page" ? "Workspace page" : "Document"))) : h("p", { class: "note small calm" }, "No document or note by that name."));
  placeMenu(menu, at);
}

// ---------- the library: a full drive of the files on this computer ----------
// Folders, any kind of file, stars, colours and tags, Recent, earlier versions, Deleted, search by name and inside
// files, list or grid, sorting, picking several at once, zip downloads and what takes up room. Everything here works
// with no account; the files stay real files in the library folder on this computer.
const L = {
  data: { files: [], folders: [], deleted: 0, tags: [] },
  path: "",
  place: "folder", // folder, starred, recent, tag, deleted, room, found
  tag: "",
  find: "",
  hits: [],
  layout: "list",
  sort: "name",
  desc: false,
  picked: new Set(),
  preview: null,
  url: null,
  thumbs: new Map(),
  deletedList: [],
  room: null,
};
const PICTURE = new Set(["png", "jpg", "jpeg", "gif", "webp"]);
const VIDEO = new Set(["mp4", "webm", "mov"]);
const SOUND = new Set(["mp3", "m4a", "wav", "ogg"]);
const COLORS = ["red", "orange", "yellow", "green", "blue", "purple", "gray"];
const parentOf = (p) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
const baseOf = (p) => p.slice(p.lastIndexOf("/") + 1);
const size = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(2)} GB`);
const keyOf = (item) => `${item.kind}:${item.path}`;
const itemOf = (key) => ({ kind: key.startsWith("folder:") ? "folder" : "file", path: key.slice(key.indexOf(":") + 1) });
const keepPlace = () => talqava.storage.set("library", { path: L.path, layout: L.layout, sort: L.sort, desc: L.desc }).catch(() => {});

async function libLoad() {
  try {
    L.data = await talqava.library.list();
  } catch (err) {
    fill($side);
    return fill($main, h("div", { class: "banner" }, err.message));
  }
  if (L.path && !L.data.folders.some((f) => f.path === L.path)) L.path = "";
  if (L.preview && !L.data.files.some((f) => f.id === L.preview)) L.preview = null;
  const exists = new Set([...L.data.files.map((f) => `file:${f.path}`), ...L.data.folders.map((f) => `folder:${f.path}`)]);
  for (const k of [...L.picked]) if (!exists.has(k)) L.picked.delete(k);
  if (L.place === "deleted") L.deletedList = await talqava.library.deleted().catch(() => []);
  libDraw();
}
const go = (path, place = "folder", extra = {}) => {
  Object.assign(L, { path, place, find: "", hits: [], preview: null, ...extra });
  L.picked.clear();
  keepPlace();
  if (place === "deleted") return libLoad();
  if (place === "room") return talqava.library.summary().then((r) => ((L.room = r), libDraw()), (err) => banner(err.message));
  libDraw();
};

// ---------- adding files ----------
async function libUpload(list, into = L.path) {
  list = list.filter((x) => x.file.size > 0);
  if (!list.length) return;
  // A file with the same name already there: replace it (the old one is kept as an earlier version), or keep both.
  const there = new Set(L.data.files.map((f) => f.path));
  const clash = list.filter((x) => there.has(into ? `${into}/${x.rel}` : x.rel));
  let replace = false;
  if (clash.length) {
    const choice = h("select", { "aria-label": "What to do" }, h("option", { value: "replace" }, "Replace them, and keep the old ones as earlier versions"), h("option", { value: "both" }, "Keep both, with a number added to the new name"));
    const picked = await dialog(
      clash.length === 1 ? `“${baseOf(clash[0].rel)}” is already here` : `${clash.length} files are already here`,
      h("div", { class: "form" }, h("p", { class: "note" }, clash.slice(0, 5).map((x) => x.rel).join(", ") + (clash.length > 5 ? "…" : "")), h("label", {}, "What to do", choice)),
      ["Add", () => choice.value],
    );
    if (!picked) return;
    replace = picked === "replace";
  }
  const status = $side.querySelector(".status");
  const failed = [];
  let n = 0;
  for (const { file, rel } of list) {
    if (status) status.textContent = `Adding ${++n} of ${list.length}: ${rel}…`;
    await talqava.library.upload(file, rel, into, replace && there.has(into ? `${into}/${rel}` : rel)).catch((err) => failed.push(`${rel}: ${err.message}`));
  }
  if (status) status.textContent = "";
  if (failed.length) banner(`Not added: ${failed.join(", ")}`);
  else talqava.ui.toast(`Added ${count(n, "file", "files")}.`);
  await libLoad();
}

// ---------- the side ----------
function libSide() {
  const files = h("input", { type: "file", multiple: true, hidden: true });
  files.addEventListener("change", () => libUpload([...files.files].map((file) => ({ file, rel: file.name }))));
  const folder = h("input", { type: "file", multiple: true, hidden: true, webkitdirectory: "" });
  folder.addEventListener("change", () => libUpload([...folder.files].map((file) => ({ file, rel: file.webkitRelativePath || file.name }))));
  const q = h("input", { type: "search", class: "search", value: L.find, placeholder: "Find files (press / )", "aria-label": "Find files by name" });
  q.addEventListener("input", () => {
    L.find = q.value;
    L.hits = [];
    L.picked.clear();
    libDraw();
    const again = $side.querySelector("input[type=search]");
    again.focus();
    again.setSelectionRange(again.value.length, again.value.length);
  });
  q.addEventListener("keydown", (e) => e.key === "Enter" && q.value.trim() && searchInside(q.value.trim()));
  const on = (place, extra = true) => !L.find && L.place === place && extra;
  const pick = (label, n, isOn, click) => h("button", { class: `plain pick ${isOn ? "on" : ""}`, "aria-current": isOn ? "page" : null, onclick: click }, h("span", { class: "grow" }, label), n == null ? null : h("span", { class: "note small" }, String(n)));
  const top = L.data.folders.filter((f) => !f.path.includes("/")).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const total = L.data.files.reduce((n, f) => n + f.size, 0);
  fill(
    $side,
    h("div", { class: "row sidehead" }, h("button", { class: `plain home ${on("folder", !L.path) ? "on" : ""}`, onclick: () => go("") }, "Library"), h("button", { class: "small primary", onclick: () => files.click() }, "+ Add files")),
    h("div", { class: "row wrap sidebtns" }, h("button", { class: "plain small", onclick: () => folder.click() }, "Add a folder"), h("button", { class: "plain small", onclick: newFolder }, "New folder")),
    files,
    folder,
    h("p", { class: "status note small", role: "status" }),
    q,
    L.find.trim() ? h("button", { class: "plain small link", onclick: () => searchInside(L.find.trim()) }, `Search inside files for “${L.find.trim()}”`) : null,
    h("div", { class: "label" }, "Places"),
    pick("All files", L.data.files.length, on("folder", !L.path), () => go("")),
    pick("Starred", L.data.files.filter((f) => f.starred).length + L.data.folders.filter((f) => f.starred).length, on("starred"), () => go("", "starred")),
    pick("Recent", null, on("recent"), () => go("", "recent")),
    pick("Deleted", L.data.deleted, on("deleted"), () => go("", "deleted")),
    L.data.tags.length ? [h("div", { class: "label" }, "Tags"), L.data.tags.map((t) => pick(`# ${t.name}`, t.count, on("tag", L.tag === t.name), () => go("", "tag", { tag: t.name })))] : null,
    top.length ? [h("div", { class: "label" }, "Folders"), top.map((f) => pick(h("span", {}, f.color ? h("span", { class: `dot c-${f.color}`, "aria-hidden": "true" }) : null, f.name), f.files, on("folder", L.path === f.path || L.path.startsWith(`${f.path}/`)), () => go(f.path)))] : null,
    h("div", { class: "label" }, "On this computer"),
    pick(`${size(total)} in ${count(L.data.files.length, "file", "files")}`, null, on("room"), () => go("", "room")),
  );
}

async function searchInside(q) {
  const hits = await act(() => talqava.library.search(q));
  if (!hits) return;
  Object.assign(L, { place: "found", hits, preview: null });
  L.picked.clear();
  libDraw();
}

// ---------- doing things to files and folders ----------
async function newFolder() {
  const box = h("input", { "aria-label": "Folder name", maxlength: 120 });
  const name = await dialog("New folder", h("div", { class: "form" }, h("label", {}, `In ${L.path ? baseOf(L.path) : "the Library"}`, box)), ["Make folder", () => box.value.trim()]);
  if (!name) return;
  const made = await act(() => talqava.library.makeFolder(L.path, name));
  if (made) (L.path = made.path), (L.place = "folder"), keepPlace(), await libLoad();
}

async function rename(item) {
  const box = h("input", { value: baseOf(item.path), "aria-label": "New name", maxlength: 200 });
  setTimeout(() => box.setSelectionRange(0, item.kind === "file" && box.value.lastIndexOf(".") > 0 ? box.value.lastIndexOf(".") : box.value.length));
  const name = await dialog("Rename", h("div", { class: "form" }, h("label", {}, "Name", box)), ["Rename", () => box.value.trim()]);
  if (!name || name === baseOf(item.path)) return;
  if (await act(() => talqava.library.move([item], parentOf(item.path), name), `Renamed to “${name}”.`)) await libLoad();
}

/** Renames several at once: words found in their names are replaced, and they can be numbered in order. */
async function renameMany(items) {
  const find = h("input", { "aria-label": "Find in names", placeholder: "e.g. IMG_" });
  const put = h("input", { "aria-label": "Replace with", placeholder: "e.g. Trip " });
  const numbered = h("input", { type: "checkbox", style: "width:auto" });
  const shown = h("ul", { class: "note small" });
  const named = (item, i) => {
    const base = baseOf(item.path);
    const dot = item.kind === "file" && base.lastIndexOf(".") > 0 ? base.lastIndexOf(".") : base.length;
    let stem = base.slice(0, dot);
    if (find.value) stem = stem.split(find.value).join(put.value);
    else if (put.value) stem = put.value + stem;
    if (numbered.checked) stem = `${put.value || stem} ${String(i + 1).padStart(String(items.length).length, "0")}`.trim();
    return stem + base.slice(dot);
  };
  const redraw = () => fill(shown, items.slice(0, 6).map((it, i) => h("li", {}, `${baseOf(it.path)} → ${named(it, i)}`)), items.length > 6 ? h("li", {}, "…") : null);
  for (const el of [find, put, numbered]) el.addEventListener("input", redraw);
  redraw();
  const ok = await dialog(
    `Rename ${count(items.length, "item", "items")}`,
    h("div", { class: "form" }, h("div", { class: "row two" }, h("label", {}, "Find", find), h("label", {}, "Replace with", put)), h("label", { class: "row" }, numbered, "Number them in order instead, after the words above"), shown),
    ["Rename", () => true],
  );
  if (!ok) return;
  let done = 0;
  for (const [i, item] of items.entries()) {
    const name = named(item, i);
    if (name && name !== baseOf(item.path) && (await act(() => talqava.library.move([item], parentOf(item.path), name)))) done++;
  }
  talqava.ui.toast(`Renamed ${count(done, "item", "items")}.`);
  await libLoad();
}

async function moveItems(items) {
  const inside = (f) => items.some((i) => i.kind === "folder" && (f.path === i.path || f.path.startsWith(`${i.path}/`)));
  const places = [{ path: "", name: "Library (the top)" }, ...L.data.folders.filter((f) => !inside(f)).map((f) => ({ path: f.path, name: f.path.split("/").join(" › ") }))];
  const box = h("select", { "aria-label": "Move to" }, places.map((p) => h("option", { value: p.path }, p.name)));
  box.value = parentOf(items[0].path);
  const to = await dialog(items.length === 1 ? `Move “${baseOf(items[0].path)}”` : `Move ${count(items.length, "item", "items")}`, h("div", { class: "form" }, h("label", {}, "Move to", box)), ["Move", () => box.value]);
  if (to == null) return;
  const going = items.filter((i) => parentOf(i.path) !== to);
  if (going.length && (await act(() => talqava.library.move(going, to), `Moved to ${to ? baseOf(to) : "the top of the Library"}.`))) L.picked.clear(), await libLoad();
}

async function removeItems(items) {
  const what = items.length === 1 ? `“${baseOf(items[0].path)}”${items[0].kind === "folder" ? " and everything in it" : ""}` : count(items.length, "item", "items");
  if (!(await talqava.ui.confirm(`Delete ${what}?`, "It goes to Deleted, where you can put it back for 30 days. Agents can no longer use it.", "Delete"))) return;
  if (items.some((i) => i.kind === "file" && L.data.files.find((f) => f.id === L.preview)?.path === i.path)) L.preview = null;
  if (await act(() => talqava.library.remove(items), `Deleted ${what}.`)) L.picked.clear(), await libLoad();
}

const download = (items) => act(() => talqava.library.download(items));
const markOf = (item) => (item.kind === "folder" ? L.data.folders : L.data.files).find((x) => x.path === item.path) ?? { starred: false, color: "", tags: [] };

async function star(items, starred) {
  for (const i of items) await act(() => talqava.library.mark(i.path, { starred }));
  await libLoad();
}

async function colorItems(items) {
  const box = h("select", { "aria-label": "Colour" }, h("option", { value: "" }, "No colour"), COLORS.map((c) => h("option", { value: c }, c[0].toUpperCase() + c.slice(1))));
  box.value = markOf(items[0]).color;
  const color = await dialog("Colour", h("div", { class: "form" }, h("label", {}, "Mark with", box)), ["Set colour", () => box.value]);
  if (color == null) return;
  for (const i of items) await act(() => talqava.library.mark(i.path, { color }));
  await libLoad();
}

async function tagItems(items) {
  const shared = items.map((i) => markOf(i).tags).reduce((a, b) => a.filter((t) => b.includes(t)));
  const box = h("input", { value: shared.join(", "), "aria-label": "Tags", placeholder: "e.g. invoices, 2026" });
  const known = L.data.tags.length ? h("p", { class: "note small" }, `In use: ${L.data.tags.map((t) => t.name).join(", ")}`) : null;
  const want = await dialog(items.length === 1 ? `Tags for “${baseOf(items[0].path)}”` : `Tags for ${count(items.length, "item", "items")}`, h("div", { class: "form" }, h("label", {}, "Tags, separated by commas", box), known), ["Save tags", () => tagsOf(box.value)]);
  if (!want) return;
  for (const i of items) {
    const now = markOf(i).tags;
    // With several, tags they all had and that were taken off go; everything else each one had stays.
    const tags = items.length === 1 ? want : [...new Set([...now.filter((t) => !shared.includes(t)), ...want])];
    await act(() => talqava.library.mark(i.path, { tags }));
  }
  await libLoad();
}

// ---------- what is shown ----------
function sorted(list, kind) {
  const by = {
    name: (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }),
    modified: (a, b) => (a.modified ?? 0) - (b.modified ?? 0),
    size: (a, b) => (kind === "file" ? a.size - b.size : a.files - b.files),
    type: (a, b) => (a.type ?? "").localeCompare(b.type ?? "") || a.name.localeCompare(b.name),
    opened: (a, b) => a.openedAt - b.openedAt,
  }[L.place === "recent" ? "opened" : L.sort];
  const out = [...list].sort(by);
  return L.desc !== (L.place === "recent") ? out.reverse() : out;
}

function shownNow() {
  const find = L.find.trim().toLowerCase();
  const F = L.data.files;
  const D = L.data.folders;
  if (find) return { title: `Named like “${L.find.trim()}”`, folders: D.filter((f) => f.name.toLowerCase().includes(find)), files: F.filter((f) => f.name.toLowerCase().includes(find)), wide: true };
  if (L.place === "starred") return { title: "Starred", folders: D.filter((f) => f.starred), files: F.filter((f) => f.starred), wide: true };
  if (L.place === "recent") return { title: "Recent", folders: [], files: F.filter((f) => f.openedAt).slice(0, 200), wide: true };
  if (L.place === "tag") return { title: `# ${L.tag}`, folders: D.filter((f) => f.tags.includes(L.tag)), files: F.filter((f) => f.tags.includes(L.tag)), wide: true };
  return { title: null, folders: D.filter((f) => parentOf(f.path) === L.path), files: F.filter((f) => parentOf(f.path) === L.path), wide: false };
}

function libDraw() {
  libSide();
  if (L.url) URL.revokeObjectURL(L.url), (L.url = null);
  if (L.place === "deleted" && !L.find) return drawDeleted();
  if (L.place === "room" && !L.find) return drawRoom();
  if (L.place === "found" && !L.find.trim()) L.place = "folder";
  if (L.place === "found") return drawFound();
  const now = shownNow();
  const folders = sorted(now.folders, "folder");
  const files = sorted(now.files, "file");
  const crumbs = [["", "Library"], ...L.path.split("/").filter(Boolean).map((_, i, all) => [all.slice(0, i + 1).join("/"), all[i]])];
  const preview = L.data.files.find((f) => f.id === L.preview);
  const all = [...folders.map((f) => ({ kind: "folder", path: f.path })), ...files.map((f) => ({ kind: "file", path: f.path }))];
  fill(
    $main,
    h("div", { class: "intro" }, h("h1", {}, now.title ?? "Library"), now.title ? null : h("p", { class: "lead" }, "Your files, kept on this computer. Drop files here to add them. Each file or folder is either open to your agents or private.")),
    now.title ? null : h("nav", { class: "row wrap crumbs", "aria-label": "Folder path" }, crumbs.map(([p, name], i) => [i ? h("span", { class: "note", "aria-hidden": "true" }, "›") : null, h("button", { class: `plain crumb ${i === crumbs.length - 1 ? "here" : ""}`, "aria-current": i === crumbs.length - 1 ? "page" : null, onclick: () => go(p) }, name)])),
    toolbarOf(all),
    preview ? previewOf(preview) : null,
    folders.length || files.length
      ? L.layout === "grid"
        ? h("div", { class: "fgrid" }, folders.map((f) => tileOf(f, "folder", now.wide)), files.map((d) => tileOf(d, "file", now.wide)))
        : h("div", { class: "card flist" }, folders.map((f) => rowOf(f, "folder", now.wide)), files.map((d) => rowOf(d, "file", now.wide)))
      : h("div", { class: "card quiet drop" }, h("b", {}, L.find ? "Nothing by that name." : L.place === "starred" ? "Nothing starred yet." : L.place === "recent" ? "Nothing opened yet." : "Nothing here yet."), L.find || L.place !== "folder" ? null : h("p", { class: "note" }, "Drop files here, or press + Add files.")),
  );
  if (L.layout === "grid") loadThumbs(files);
}

function toolbarOf(all) {
  const picked = [...L.picked].map(itemOf);
  if (picked.length) {
    const files = picked.filter((i) => i.kind === "file");
    const allStarred = picked.every((i) => markOf(i).starred);
    return h(
      "div",
      { class: "row wrap selbar", role: "toolbar", "aria-label": "Chosen items" },
      h("b", { class: "grow" }, `${count(picked.length, "item", "items")} chosen`),
      h("button", { class: "small", onclick: () => star(picked, !allStarred) }, allStarred ? "Unstar" : "Star"),
      h("button", { class: "small", onclick: () => tagItems(picked) }, "Tags"),
      h("button", { class: "small", onclick: () => colorItems(picked) }, "Colour"),
      h("button", { class: "small", onclick: () => moveItems(picked) }, "Move"),
      h("button", { class: "small", onclick: () => renameMany(picked) }, "Rename"),
      h("button", { class: "small", onclick: () => download(picked) }, files.length === 1 && picked.length === 1 ? "Download" : "Download as zip"),
      h("button", { class: "small danger", onclick: () => removeItems(picked) }, "Delete"),
      h("button", { class: "plain small", onclick: () => (L.picked.clear(), libDraw()) }, "Clear"),
    );
  }
  const sortBox = h("select", { class: "sortbox", "aria-label": "Sort by", disabled: L.place === "recent" }, [["name", "Name"], ["modified", "Date changed"], ["size", "Size"], ["type", "Kind"]].map(([v, t]) => h("option", { value: v }, t)));
  sortBox.value = L.sort;
  sortBox.addEventListener("change", () => ((L.sort = sortBox.value), keepPlace(), libDraw()));
  return h(
    "div",
    { class: "row wrap viewbar" },
    all.length ? h("button", { class: "plain small", onclick: () => (all.forEach((i) => L.picked.add(keyOf(i))), libDraw()) }, "Choose all") : null,
    h("span", { class: "grow" }),
    h("label", { class: "row inline" }, h("span", { class: "note small" }, "Sort"), sortBox),
    h("button", { class: "plain small", "aria-label": L.desc ? "Sorted high to low" : "Sorted low to high", onclick: () => ((L.desc = !L.desc), keepPlace(), libDraw()) }, L.desc ? "↓" : "↑"),
    h("div", { class: "row seg", role: "group", "aria-label": "Show as" }, h("button", { class: `small ${L.layout === "list" ? "on" : ""}`, "aria-pressed": L.layout === "list", onclick: () => ((L.layout = "list"), keepPlace(), libDraw()) }, "List"), h("button", { class: `small ${L.layout === "grid" ? "on" : ""}`, "aria-pressed": L.layout === "grid", onclick: () => ((L.layout = "grid"), keepPlace(), libDraw()) }, "Grid")),
  );
}

const badge = (type) => h("span", { class: "fkind", "aria-hidden": "true" }, (type || "file").slice(0, 4).toUpperCase());
const chips = (x) => [x.color ? h("span", { class: `dot c-${x.color}`, title: x.color, "aria-label": `Colour: ${x.color}` }) : null, x.tags.map((t) => h("span", { class: "tag" }, `#${t}`))];
const subOf = (x, kind, wide) =>
  kind === "folder"
    ? `${count(x.files, "file", "files")}${x.folders ? `, ${count(x.folders, "folder", "folders")}` : ""} · ${x.readers}${wide && parentOf(x.path) ? ` · in ${parentOf(x.path)}` : ""}`
    : `${size(x.size)}${x.modified ? ` · ${day(new Date(x.modified).toISOString())}` : ""}${x.versions ? ` · ${count(x.versions, "earlier version", "earlier versions")}` : ""} · ${x.readers}${wide && parentOf(x.path) ? ` · in ${parentOf(x.path)}` : ""}`;
const openItem = (x, kind) => (kind === "folder" ? go(x.path) : ((L.preview = L.preview === x.id ? null : x.id), L.preview && talqava.library.opened(x.path).catch(() => {}), libDraw()));

function pickBox(x, kind) {
  const k = keyOf({ kind, path: x.path });
  const box = h("input", { type: "checkbox", class: "pickbox", "aria-label": `Choose ${x.name}`, checked: L.picked.has(k) });
  box.addEventListener("change", () => (box.checked ? L.picked.add(k) : L.picked.delete(k), libDraw()));
  return box;
}
const starBtn = (x, kind) => h("button", { class: `plain star ${x.starred ? "on" : ""}`, "aria-label": x.starred ? `Unstar ${x.name}` : `Star ${x.name}`, "aria-pressed": x.starred, onclick: (e) => (e.stopPropagation(), star([{ kind, path: x.path }], !x.starred)) }, x.starred ? "★" : "☆");

function rowOf(x, kind, wide) {
  const item = { kind, path: x.path };
  const on = kind === "file" && x.id === L.preview;
  return h(
    "div",
    { class: `frow ${on || L.picked.has(keyOf(item)) ? "on" : ""}` },
    pickBox(x, kind),
    h("button", { class: "plain fmain", onclick: () => openItem(x, kind) }, kind === "folder" ? h("span", { class: `fkind folder ${x.color ? `c-${x.color}` : ""}`, "aria-hidden": "true" }, "▸") : badge(x.type), h("span", { class: "words" }, h("b", {}, x.name), h("span", { class: "note small" }, subOf(x, kind, wide)))),
    h("span", { class: "row marks" }, chips(x)),
    starBtn(x, kind),
    h(
      "span",
      { class: "rowacts" },
      [["Rename", () => rename(item)], ["Move", () => moveItems([item])], ["Download", () => download([item])], ["Delete", () => removeItems([item])]].map(([label, fn]) => h("button", { class: `plain small ${label === "Delete" ? "danger" : ""}`, "aria-label": `${label} ${x.name}`, onclick: (e) => (e.stopPropagation(), fn()) }, label)),
    ),
  );
}

function tileOf(x, kind) {
  const item = { kind, path: x.path };
  const pic = kind === "file" && PICTURE.has(x.type) && L.thumbs.get(x.id);
  return h(
    "div",
    { class: `ftile ${L.picked.has(keyOf(item)) || (kind === "file" && x.id === L.preview) ? "on" : ""}` },
    h("div", { class: "row tilehead" }, pickBox(x, kind), h("span", { class: "grow" }), starBtn(x, kind)),
    h("button", { class: "plain tilebody", onclick: () => openItem(x, kind), "aria-label": x.name }, pic ? h("img", { src: pic, alt: "" }) : kind === "folder" ? h("span", { class: `bigkind folder ${x.color ? `c-${x.color}` : ""}`, "aria-hidden": "true" }, "▸") : h("span", { class: "bigkind", "data-id": kind === "file" && PICTURE.has(x.type) ? x.id : null, "aria-hidden": "true" }, (x.type || "file").slice(0, 4).toUpperCase())),
    h("b", { class: "tilename" }, x.name),
    h("span", { class: "row wrap" }, chips(x)),
  );
}

/** Small pictures for the grid, loaded a few at a time, and only for pictures under 8 MB. */
async function loadThumbs(files) {
  const want = files.filter((f) => PICTURE.has(f.type) && f.size < 8_000_000 && !L.thumbs.has(f.id)).slice(0, 40);
  for (const f of want) {
    L.thumbs.set(f.id, null);
    const blob = await talqava.library.raw(f.id).catch(() => null);
    if (!blob) continue;
    L.thumbs.set(f.id, URL.createObjectURL(blob));
    const spot = $main.querySelector(`.bigkind[data-id="${f.id}"]`);
    if (spot) spot.replaceWith(h("img", { src: L.thumbs.get(f.id), alt: "" }));
  }
}

function drawFound() {
  const byId = new Map(L.data.files.map((f) => [f.id, f]));
  const seen = new Set();
  const hits = L.hits.filter((x) => !seen.has(x.document) && seen.add(x.document) && byId.has(x.document));
  fill(
    $main,
    h("div", { class: "intro" }, h("h1", {}, `Inside files: “${L.find.trim()}”`), h("p", { class: "lead" }, "Words found inside your files, on this computer.")),
    L.preview ? previewOf(byId.get(L.preview)) : null,
    hits.length
      ? h(
          "div",
          { class: "card flist" },
          hits.map((x) => {
            const f = byId.get(x.document);
            return h("div", { class: `frow ${f.id === L.preview ? "on" : ""}` }, h("button", { class: "plain fmain", onclick: () => openItem(f, "file") }, badge(f.type), h("span", { class: "words" }, h("b", {}, f.name), h("span", { class: "note small" }, `${x.text.replace(/\s+/g, " ").slice(0, 160)}…`))));
          }),
        )
      : h("div", { class: "card quiet drop" }, h("b", {}, "No file has those words inside."), h("p", { class: "note" }, "Pictures and files that could not be read are found by name only.")),
  );
}

async function drawDeleted() {
  const list = L.deletedList;
  fill(
    $main,
    h("div", { class: "intro" }, h("h1", {}, "Deleted"), h("p", { class: "lead" }, "Files and folders you deleted, kept for 30 days. Put one back, or remove it for good.")),
    list.length ? h("div", { class: "row end" }, h("button", { class: "small danger", onclick: async () => (await act(() => talqava.library.purge("all"), "Deleted is empty.")) && libLoad() }, "Empty Deleted")) : null,
    list.length
      ? h(
          "div",
          { class: "card flist" },
          list.map((t) =>
            h(
              "div",
              { class: "frow" },
              h("span", { class: "plain fmain" }, t.kind === "folder" ? h("span", { class: "fkind folder", "aria-hidden": "true" }, "▸") : badge(t.name.includes(".") ? t.name.split(".").pop() : ""), h("span", { class: "words" }, h("b", {}, t.name), h("span", { class: "note small" }, `${size(t.size)} · deleted ${day(t.at)} · from ${parentOf(t.from) || "the Library"}`))),
              h("span", { class: "row" }, h("button", { class: "small", onclick: async () => (await act(() => talqava.library.restore(t.id), `Put back “${t.name}”.`)) && libLoad() }, "Put back"), h("button", { class: "plain small danger", onclick: async () => (await act(() => talqava.library.purge(t.id))) && libLoad() }, "Remove")),
            ),
          ),
        )
      : h("div", { class: "card quiet drop" }, h("b", {}, "Nothing deleted.")),
  );
}

function drawRoom() {
  const r = L.room;
  if (!r) return fill($main, h("p", { class: "note" }, "Loading…"));
  const bar = (rows, label) => {
    const most = Math.max(1, ...rows.map((x) => x.bytes));
    return h("div", { class: "card quiet" }, h("h2", {}, label), rows.map((x) => h("div", { class: "barrow" }, h("span", { class: "barname" }, x.name || "Library (top)"), h("span", { class: "bar" }, h("span", { style: `width:${Math.max(2, (x.bytes / most) * 100)}%` })), h("span", { class: "note small" }, size(x.bytes)))));
  };
  fill(
    $main,
    h("div", { class: "intro" }, h("h1", {}, "What takes up room"), h("p", { class: "lead" }, `${size(r.bytes)} in ${count(r.files, "file", "files")}, plus ${size(r.versions)} of earlier versions. All of it on this computer.`)),
    r.byFolder.length ? bar(r.byFolder, "By folder") : null,
    r.byKind.length ? bar(r.byKind.map((x) => ({ ...x, name: x.name.toUpperCase() })), "By kind of file") : null,
    r.largest.length
      ? h(
          "div",
          { class: "card flist" },
          h("h2", { class: "pad" }, "Largest files"),
          r.largest.map((x) => {
            const f = L.data.files.find((d) => d.id === x.id);
            return f ? h("div", { class: "frow" }, h("button", { class: "plain fmain", onclick: () => go(parentOf(f.path), "folder", { preview: f.id }) }, badge(f.type), h("span", { class: "words" }, h("b", {}, f.name), h("span", { class: "note small" }, `${size(f.size)} · in ${parentOf(f.path) || "the Library"}`))), h("span", { class: "rowacts" }, h("button", { class: "plain small danger", onclick: () => removeItems([{ kind: "file", path: f.path }]) }, "Delete"))) : null;
          }),
        )
      : null,
  );
}

function previewOf(d) {
  if (!d) return null;
  const view = h("div", { class: "pview" }, h("p", { class: "note" }, "Loading…"));
  const shown = PICTURE.has(d.type) || VIDEO.has(d.type) || SOUND.has(d.type);
  if (shown)
    talqava.library
      .raw(d.id)
      .then((blob) => {
        if (L.preview !== d.id) return;
        L.url = URL.createObjectURL(blob);
        fill(view, PICTURE.has(d.type) ? h("img", { src: L.url, alt: d.name }) : h(VIDEO.has(d.type) ? "video" : "audio", { src: L.url, controls: true }));
      })
      .catch((err) => fill(view, h("p", { class: "note" }, err.message)));
  else if (d.readable)
    talqava.library
      .text(d.id)
      .then((r) => L.preview === d.id && fill(view, h("pre", { class: "ptext" }, r.text + (r.to < r.parts ? "\n\n…" : ""))))
      .catch((err) => fill(view, h("p", { class: "note" }, err.message)));
  else fill(view, h("p", { class: "note" }, d.problem ? "Kept, and found by its name only." : "No preview for this kind of file. Open it on this computer to see it."));
  const office = () => talqava.ui.openFile(`library:${d.id}`);
  const item = { kind: "file", path: d.path };
  const versions = h("div", { class: "versions" });
  if (d.versions)
    talqava.library.versions(d.path).then(
      (list) =>
        L.preview === d.id &&
        fill(
          versions,
          h("div", { class: "label" }, "Earlier versions"),
          list.map((v) => h("div", { class: "row" }, h("span", { class: "grow note" }, `${day(new Date(v.at).toISOString())} · ${size(v.size)}`), h("button", { class: "plain small", onclick: async () => (await talqava.ui.confirm("Bring back this version?", "What is there now is kept as an earlier version, so nothing is lost.", "Bring it back")) && (await act(() => talqava.library.restoreVersion(d.path, v.id), "Brought back the earlier version.")) && libLoad() }, "Bring back"))),
        ),
      () => {},
    );
  return h(
    "section",
    { class: "card quiet preview", "aria-label": `Preview of ${d.name}` },
    h("div", { class: "row" }, h("b", { class: "grow" }, d.name), chips(d), h("span", { class: `tag ${d.private ? "" : "shared"}` }, d.readers), starBtn(d, "file"), h("button", { class: "plain small", "aria-label": "Close preview", onclick: () => ((L.preview = null), libDraw()) }, "✕")),
    view,
    h(
      "div",
      { class: "row wrap" },
      h("button", { class: "small primary", onclick: office }, d.type === "pdf" ? "Read it, or open it on this computer" : "Open it on this computer"),
      h("button", { class: "small", onclick: () => download([item]) }, "Download"),
      h("button", { class: "small", onclick: () => tagItems([item]) }, "Tags"),
      h("button", { class: "small", onclick: () => colorItems([item]) }, "Colour"),
      h("button", { class: "small", onclick: office }, "Who can use it"),
    ),
    versions,
  );
}

// Files dropped anywhere on the page are added to the folder that is showing.
document.addEventListener("dragover", (e) => s.screen === "library" && e.dataTransfer?.types.includes("Files") && (e.preventDefault(), document.body.classList.add("dropping")));
document.addEventListener("dragleave", (e) => e.relatedTarget == null && document.body.classList.remove("dropping"));
document.addEventListener("drop", (e) => {
  if (s.screen !== "library" || !e.dataTransfer?.files.length) return;
  e.preventDefault();
  document.body.classList.remove("dropping");
  libUpload([...e.dataTransfer.files].map((file) => ({ file, rel: file.name })), L.place === "folder" ? L.path : "");
});
// Keys: / finds, Escape lets go, Delete deletes what is chosen, Ctrl or Cmd + A chooses everything shown.
document.addEventListener("keydown", (e) => {
  if (s.screen !== "library" || document.querySelector("dialog[open]")) return;
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) && e.target.type !== "checkbox";
  if (e.key === "/" && !typing) return e.preventDefault(), $side.querySelector("input[type=search]")?.focus();
  if (typing) return;
  if (e.key === "Escape" && (L.picked.size || L.preview)) return L.picked.clear(), (L.preview = null), libDraw();
  if ((e.key === "Delete" || e.key === "Backspace") && L.picked.size) return e.preventDefault(), removeItems([...L.picked].map(itemOf));
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "a" && ["folder", "starred", "tag"].includes(L.place)) {
    e.preventDefault();
    const now = shownNow();
    now.folders.forEach((f) => L.picked.add(`folder:${f.path}`));
    now.files.forEach((f) => L.picked.add(`file:${f.path}`));
    libDraw();
  }
});

// ---------- start ----------
talqava.ready.then(async (info) => {
  s.hasTeam = Boolean(info.hasTeam);
  if (info.screen === "office") {
    s.screen = "office";
    return overview(info);
  }
  if (info.screen === "library") {
    s.screen = "library";
    document.title = "Library";
    $side.setAttribute("aria-label", "Library");
    const kept = (await talqava.storage.get("library").catch(() => null)) ?? {};
    Object.assign(L, { path: kept.path ?? "", layout: kept.layout === "grid" ? "grid" : "list", sort: ["name", "modified", "size", "type"].includes(kept.sort) ? kept.sort : "name", desc: kept.desc === true });
    // A file asked for elsewhere (All files, a search) opens in its folder, shown.
    const asked = /^library:(\d+)$/.exec(info.open ?? "");
    if (asked) Object.assign(L, { place: "folder", preview: Number(asked[1]) });
    await libLoad();
    const f = asked && L.data?.files.find((x) => x.id === Number(asked[1]));
    if (f && L.path !== parentOf(f.path)) go(parentOf(f.path), "folder", { preview: f.id });
    if (f) talqava.library.opened(f.path).catch(() => {});
    return;
  }
  s.screen = Object.hasOwn(SCREENS, info.screen) ? info.screen : "notes";
  document.title = here().name;
  $side.setAttribute("aria-label", here().name);
  const kept = await talqava.storage.get(s.screen).catch(() => null);
  if (kept && typeof kept === "object") Object.assign(s, { folder: kept.folder ?? null, tag: kept.tag ?? null, open: kept.open ?? null });
  await load();
  // A file asked for elsewhere in Office (All files, a search, a task) opens straight away.
  if (info.open && mine().some((f) => f.id === info.open)) s.open = info.open;
  await openFile(s.open && mine().some((f) => f.id === s.open) ? s.open : null);
});
