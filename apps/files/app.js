// Talqava Files: documents, notes, pages and the files you bring in. Its screens are moving out of Office one kind of
// file at a time; this page holds the ones that have moved (Notes, Documents, the Library and the Workspace), and
// Office draws the rest (All files, Sheets and Slides).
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

// ---------- the library: files from the computer ----------
const L = { data: { files: [], folders: [], deleted: 0 }, path: "", find: "", preview: null, url: null };
const PICTURE = new Set(["png", "jpg", "jpeg", "gif", "webp"]);
const VIDEO = new Set(["mp4", "webm", "mov"]);
const SOUND = new Set(["mp3", "m4a", "wav", "ogg"]);
const parentOf = (p) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
const baseOf = (p) => p.slice(p.lastIndexOf("/") + 1);
const size = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`);
const keepPlace = () => talqava.storage.set("library", { path: L.path }).catch(() => {});

async function libLoad() {
  try {
    L.data = await talqava.library.list();
  } catch (err) {
    fill($side);
    return fill($main, h("div", { class: "banner" }, err.message));
  }
  if (L.path && !L.data.folders.some((f) => f.path === L.path)) L.path = "";
  if (L.preview && !L.data.files.some((f) => f.id === L.preview)) L.preview = null;
  libDraw();
}
const go = (path) => ((L.path = path), (L.find = ""), (L.preview = null), keepPlace(), libDraw());

async function libUpload(list, into = L.path) {
  const status = $side.querySelector(".status");
  const failed = [];
  let n = 0;
  for (const { file, rel } of list.filter((x) => x.file.size > 0)) {
    if (status) status.textContent = `Adding ${++n} of ${list.length}: ${rel}…`;
    await talqava.library.upload(file, rel, into).catch((err) => failed.push(`${rel}: ${err.message}`));
  }
  if (status) status.textContent = "";
  if (failed.length) banner(`Not added: ${failed.join(", ")}`);
  else if (n) talqava.ui.toast(`Added ${count(n, "file", "files")}.`);
  await libLoad();
}

function libSide() {
  const files = h("input", { type: "file", multiple: true, hidden: true });
  files.addEventListener("change", () => libUpload([...files.files].map((file) => ({ file, rel: file.name }))));
  const folder = h("input", { type: "file", multiple: true, hidden: true, webkitdirectory: "" });
  folder.addEventListener("change", () => libUpload([...folder.files].map((file) => ({ file, rel: file.webkitRelativePath || file.name }))));
  const q = h("input", { type: "search", class: "search", value: L.find, placeholder: "Find a file by name", "aria-label": "Find a file by name" });
  q.addEventListener("input", () => {
    L.find = q.value;
    libDraw();
    const again = $side.querySelector("input[type=search]");
    again.focus();
    again.setSelectionRange(again.value.length, again.value.length);
  });
  const top = L.data.folders.filter((f) => !f.path.includes("/"));
  const pick = (label, path, n) => h("button", { class: `plain pick ${L.path === path && !L.find ? "on" : ""}`, onclick: () => go(path) }, h("span", { class: "grow" }, label), h("span", { class: "note small" }, String(n)));
  fill(
    $side,
    h("div", { class: "row sidehead" }, h("button", { class: `plain home ${L.path || L.find ? "" : "on"}`, onclick: () => go("") }, "Library"), h("button", { class: "small", onclick: () => files.click() }, "+ Add files")),
    h("div", { class: "row wrap sidebtns" }, h("button", { class: "plain small", onclick: () => folder.click() }, "Add a folder from your computer"), h("button", { class: "plain small", onclick: newFolder }, "New folder")),
    files,
    folder,
    h("p", { class: "status note small", role: "status" }),
    q,
    h("div", { class: "label" }, "Folders"),
    pick("Library", "", L.data.files.filter((f) => !f.path.includes("/")).length),
    top.map((f) => pick(f.name, f.path, f.files)),
    L.data.deleted ? h("p", { class: "note small calm" }, `${count(L.data.deleted, "item is", "items are")} in Deleted, kept for 30 days.`) : null,
  );
}

async function newFolder() {
  const box = h("input", { "aria-label": "Folder name", maxlength: 120 });
  const name = await dialog("New folder", h("div", { class: "form" }, h("label", {}, `In ${L.path ? baseOf(L.path) : "the Library"}`, box)), ["Make folder", () => box.value.trim()]);
  if (!name) return;
  const made = await act(() => talqava.library.makeFolder(L.path, name));
  if (made) (L.path = made.path), keepPlace(), await libLoad();
}

async function rename(item) {
  const box = h("input", { value: baseOf(item.path), "aria-label": "New name", maxlength: 200 });
  setTimeout(() => box.setSelectionRange(0, item.kind === "file" && box.value.lastIndexOf(".") > 0 ? box.value.lastIndexOf(".") : box.value.length));
  const name = await dialog("Rename", h("div", { class: "form" }, h("label", {}, "Name", box)), ["Rename", () => box.value.trim()]);
  if (!name || name === baseOf(item.path)) return;
  if (await act(() => talqava.library.move([item], parentOf(item.path), name), `Renamed to “${name}”.`)) await libLoad();
}

async function moveItem(item) {
  const places = [{ path: "", name: "Library (the top)" }, ...L.data.folders.filter((f) => !(item.kind === "folder" && (f.path === item.path || f.path.startsWith(`${item.path}/`)))).map((f) => ({ path: f.path, name: f.path.split("/").join(" › ") }))];
  const box = h("select", { "aria-label": "Move to" }, places.map((p) => h("option", { value: p.path }, p.name)));
  box.value = parentOf(item.path);
  const to = await dialog(`Move “${baseOf(item.path)}”`, h("div", { class: "form" }, h("label", {}, "Move to", box)), ["Move", () => box.value]);
  if (to == null || to === parentOf(item.path)) return;
  if (await act(() => talqava.library.move([item], to), `Moved to ${to ? baseOf(to) : "the top of the Library"}.`)) await libLoad();
}

async function removeItem(item) {
  const what = `“${baseOf(item.path)}”${item.kind === "folder" ? " and everything in it" : ""}`;
  if (!(await talqava.ui.confirm(`Delete ${what}?`, "It goes to Deleted, where you can put it back for 30 days. Agents can no longer use it.", "Delete"))) return;
  if (item.kind === "file" && L.data.files.find((f) => f.id === L.preview)?.path === item.path) L.preview = null;
  if (await act(() => talqava.library.remove([item]), `Deleted ${what}.`)) await libLoad();
}

function libDraw() {
  libSide();
  if (L.url) URL.revokeObjectURL(L.url), (L.url = null);
  const find = L.find.trim().toLowerCase();
  const folders = (find ? L.data.folders.filter((f) => f.name.toLowerCase().includes(find)) : L.data.folders.filter((f) => parentOf(f.path) === L.path)).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const files = (find ? L.data.files.filter((f) => f.name.toLowerCase().includes(find)) : L.data.files.filter((f) => parentOf(f.path) === L.path)).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const crumbs = [["", "Library"], ...L.path.split("/").filter(Boolean).map((_, i, all) => [all.slice(0, i + 1).join("/"), all[i]])];
  const acts = (item) =>
    h(
      "span",
      { class: "rowacts" },
      [["Rename", rename], ["Move", moveItem], ["Delete", removeItem]].map(([label, fn]) => h("button", { class: `plain small ${label === "Delete" ? "danger" : ""}`, "aria-label": `${label} ${baseOf(item.path)}`, onclick: (e) => (e.stopPropagation(), fn(item)) }, label)),
    );
  const row = (item, kind, name, sub, on, open) => h("div", { class: `frow ${on ? "on" : ""}` }, h("button", { class: "plain fmain", onclick: open }, kind, h("span", { class: "words" }, h("b", {}, name), h("span", { class: "note small" }, sub))), acts(item));
  const badge = (type) => h("span", { class: "fkind", "aria-hidden": "true" }, (type || "file").slice(0, 4).toUpperCase());
  const preview = L.data.files.find((f) => f.id === L.preview);
  fill(
    $main,
    h("div", { class: "intro" }, h("h1", {}, "Library"), h("p", { class: "lead" }, "Your files, kept on this computer. Drop files here to add them. Each file or folder is either open to your agents or private.")),
    h("nav", { class: "row wrap crumbs", "aria-label": "Folder path" }, find ? h("span", { class: "note" }, `Files named like “${L.find.trim()}”`) : crumbs.map(([p, name], i) => [i ? h("span", { class: "note", "aria-hidden": "true" }, "›") : null, h("button", { class: `plain crumb ${i === crumbs.length - 1 ? "here" : ""}`, "aria-current": i === crumbs.length - 1 ? "page" : null, onclick: () => go(p) }, name)])),
    preview ? previewOf(preview) : null,
    folders.length || files.length
      ? h(
          "div",
          { class: "card flist" },
          folders.map((f) => row({ kind: "folder", path: f.path }, h("span", { class: "fkind folder", "aria-hidden": "true" }, "▸"), f.name, `${count(f.files, "file", "files")}${f.folders ? `, ${count(f.folders, "folder", "folders")}` : ""} · ${f.readers}${find && parentOf(f.path) ? ` · in ${parentOf(f.path)}` : ""}`, false, () => go(f.path))),
          files.map((d) => row({ kind: "file", path: d.path }, badge(d.type), d.name, `${size(d.size)}${d.modified ? ` · ${day(new Date(d.modified).toISOString())}` : ""} · ${d.readers}${find && parentOf(d.path) ? ` · in ${parentOf(d.path)}` : ""}`, d.id === L.preview, () => ((L.preview = L.preview === d.id ? null : d.id), libDraw()))),
        )
      : h("div", { class: "card quiet drop" }, h("b", {}, find ? "Nothing by that name." : "Nothing here yet."), find ? null : h("p", { class: "note" }, "Drop files here, or press + Add files.")),
  );
}

function previewOf(d) {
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
  return h(
    "section",
    { class: "card quiet preview", "aria-label": `Preview of ${d.name}` },
    h("div", { class: "row" }, h("b", { class: "grow" }, d.name), h("span", { class: `tag ${d.private ? "" : "shared"}` }, d.readers), h("button", { class: "plain small", "aria-label": "Close preview", onclick: () => ((L.preview = null), libDraw()) }, "✕")),
    view,
    h("div", { class: "row wrap" }, h("button", { class: "small primary", onclick: office }, d.type === "pdf" ? "Read it, or open it on this computer" : "Open it on this computer"), h("button", { class: "small", onclick: office }, "Who can use it")),
  );
}

// Files dropped anywhere on the page are added to the folder that is showing.
document.addEventListener("dragover", (e) => s.screen === "library" && e.dataTransfer?.types.includes("Files") && (e.preventDefault(), document.body.classList.add("dropping")));
document.addEventListener("dragleave", (e) => e.relatedTarget == null && document.body.classList.remove("dropping"));
document.addEventListener("drop", (e) => {
  if (s.screen !== "library" || !e.dataTransfer?.files.length) return;
  e.preventDefault();
  document.body.classList.remove("dropping");
  libUpload([...e.dataTransfer.files].map((file) => ({ file, rel: file.name })));
});

// ---------- start ----------
talqava.ready.then(async (info) => {
  s.hasTeam = Boolean(info.hasTeam);
  if (info.screen === "library") {
    s.screen = "library";
    document.title = "Library";
    $side.setAttribute("aria-label", "Library");
    L.path = (await talqava.storage.get("library").catch(() => null))?.path ?? "";
    return libLoad();
  }
  s.screen = Object.hasOwn(SCREENS, info.screen) ? info.screen : "notes";
  document.title = here().name;
  $side.setAttribute("aria-label", here().name);
  const kept = await talqava.storage.get(s.screen).catch(() => null);
  if (kept && typeof kept === "object") Object.assign(s, { folder: kept.folder ?? null, tag: kept.tag ?? null, open: kept.open ?? null });
  await load();
  await openFile(s.open && mine().some((f) => f.id === s.open) ? s.open : null);
});
