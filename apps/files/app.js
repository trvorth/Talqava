// Talqava Files: documents, notes, pages and the files you bring in. Its screens are moving out of Office one kind of
// file at a time; this page holds the ones that have moved (Notes and Documents, so far), and Office draws the rest.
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
};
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
    list = await talqava.files.list("");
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

// ---------- making, opening and removing ----------
async function newFile() {
  await flush();
  const made = await act(() => talqava.files.add({ kind: here().kind, title: "", folder: s.folder ?? "", tags: s.tag ? [s.tag] : [] }));
  if (!made) return;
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

// The row above an open file, and its name, folder and tags. Drawn again after a change; the writing is left alone.
function drawHead() {
  const n = file;
  const sc = here();
  const head = $main.querySelector(".filehead");
  if (!head) return;
  const title = h("input", { class: "title", value: n.title === "Untitled" ? "" : n.title, placeholder: "Untitled", maxlength: 200, "aria-label": "Title" });
  title.addEventListener("change", () => change({ title: title.value }));
  title.addEventListener("keydown", (e) => e.key === "Enter" && (e.preventDefault(), editor?.focus("start")));
  const folder = h("input", { value: n.folder, list: "groups", placeholder: sc.none, maxlength: 80, "aria-label": sc.group });
  folder.addEventListener("change", () => change({ folder: folder.value.trim() }));
  const tags = s.screen === "notes" ? h("input", { value: n.tags.join(", "), placeholder: "Tags, with commas between", "aria-label": "Tags" }) : null;
  tags?.addEventListener("change", () => change({ tags: tagsOf(tags.value) }));
  const handTo = s.hasTeam
    ? h("button", { class: "plain", onclick: () => talqava.team.ask({ name: untitled(n.title).slice(0, 120), text: s.screen === "notes" ? `Here is my note “${untitled(n.title)}”:\n\n${(editor?.markdown() ?? n.markdown).slice(0, 3500)}\n\n` : `This is about the document “${untitled(n.title)}” in Files. Read it first, then ` }).catch((err) => banner(err.message)) }, s.screen === "notes" ? "Hand it to your team" : "Ask your team about it")
    : null;
  const menu = h(
    "details",
    { class: "menu" },
    h("summary", { "aria-label": "More", title: "More" }, "⋯"),
    h("div", { class: "menulist" }, h("button", { class: "plain", onclick: () => full() }, s.screen === "notes" ? "Who can see it, comments and history" : "Sharing, changes, history and Word"), handTo, h("button", { class: "plain danger", onclick: removeFile }, `Remove ${sc.one}`)),
  );
  const on = document.activeElement?.getAttribute("aria-label");
  fill(
    head,
    h(
      "div",
      { class: "row notehead" },
      h("button", { class: "plain small back", onclick: () => openFile(null) }, `← ${sc.name}`),
      h("span", { class: `tag ${n.private ? "" : "shared"}`, title: n.private ? "No agent can find or read it." : "Agents you chose can read it." }, n.private ? "Private" : s.screen === "notes" ? "Shared with agents" : n.readers),
      n.protected ? h("span", { class: "tag" }, "Protected") : null,
      h("span", { class: "status note small", role: "status" }, ""),
      h("span", { class: "grow" }),
      s.screen === "notes" ? h("button", { class: `plain small ${n.pinned ? "on" : ""}`, "aria-pressed": String(n.pinned), onclick: () => change({ pinned: !n.pinned }) }, n.pinned ? "Pinned" : "Pin") : null,
      menu,
    ),
    n.suggestions ? h("div", { class: "card quiet waiting row wrap" }, h("span", { class: "grow" }, `${count(n.suggestions, "change", "changes")} from your team waiting for your yes.`), h("button", { class: "small", onclick: () => full() }, "See the changes")) : null,
    title,
    h("div", { class: "row two" }, h("label", {}, sc.group, folder), tags ? h("label", {}, "Tags", tags) : null),
    h("datalist", { id: "groups" }, groupsOf(mine()).map((x) => h("option", { value: x }))),
  );
  if (on) head.querySelector(`[aria-label="${CSS.escape(on)}"]`)?.focus();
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
    placeholder: s.screen === "notes" ? "Write here, type / for headings, lists and to-dos, or [[ to link a file" : "Write here, type / for headings, lists and tables, or [[ to link a file",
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
    s.screen === "docs" ? b("Table", block("table")) : null,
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
  const blocks = window.TalqavaEditor.BLOCKS.filter((b) => (s.screen === "docs" || b.id !== "table") && (!q || b.words.includes(q) || b.label.toLowerCase().includes(q)));
  if (!blocks.length) return (menu.hidden = true);
  fill(menu, blocks.map((b) => h("button", { class: "plain item", role: "option", onmousedown: (e) => e.preventDefault(), onclick: () => editor?.block(b.id) }, h("b", {}, b.label), h("span", { class: "note small" }, b.hint))));
  placeMenu(menu, at);
}
function linkMenu(menu, q, at) {
  const found = list.files.filter((f) => f.id !== file?.id && untitled(f.title).toLowerCase().includes(q)).slice(0, 8);
  fill(menu, found.length ? found.map((f) => h("button", { class: "plain item", role: "option", onmousedown: (e) => e.preventDefault(), onclick: () => editor?.linkPage(f.id, untitled(f.title)) }, h("b", {}, untitled(f.title)), h("span", { class: "note small" }, f.kind === "note" ? "Note" : "Document"))) : h("p", { class: "note small calm" }, "No document or note by that name."));
  placeMenu(menu, at);
}

// ---------- start ----------
talqava.ready.then(async (info) => {
  s.screen = Object.hasOwn(SCREENS, info.screen) ? info.screen : "notes";
  s.hasTeam = Boolean(info.hasTeam);
  document.title = here().name;
  $side.setAttribute("aria-label", here().name);
  const kept = await talqava.storage.get(s.screen).catch(() => null);
  if (kept && typeof kept === "object") Object.assign(s, { folder: kept.folder ?? null, tag: kept.tag ?? null, open: kept.open ?? null });
  await load();
  await openFile(s.open && mine().some((f) => f.id === s.open) ? s.open : null);
});
