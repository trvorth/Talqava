// Talqava Sheets: the page around the grid: the menus, the toolbar, the formula bar and the tabs.
"use strict";

const FORMAT_CHOICES = [
  ["plain", "Automatic"],
  ["number", "Number  1,234.56"],
  ["money", "Money  $1,234.56"],
  ["percent", "Percent  12%"],
  ["date", "Date  1 Dec 2026"],
  ["time", "Time  14:30"],
  ["datetime", "Date and time"],
  ["text", "Plain text"],
  ["scientific", "Scientific  1.23E+04"],
];
const SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36];

/** Runs a toolbar or menu choice: what is being typed is kept first, and the keys go back to the grid after. */
const run = (fn) => () => {
  if (ed.editing && !commitEdit(0, 0)) return;
  const out = fn();
  if (!(out instanceof Promise) && !document.querySelector("dialog[open]") && !openMenu) focusGrid();
};
function tool(label, glyph, fn, extra = {}) {
  return h("button", { class: `tool ${extra.class ?? ""}`, type: "button", title: label, "aria-label": label, onclick: run(fn), ...extra.attrs }, glyph);
}
function menuButton(label, items) {
  const b = h("button", { class: "menubtn", type: "button", "aria-haspopup": "menu", "aria-expanded": "false" }, label);
  b.addEventListener("click", () => {
    if (ed.editing && !commitEdit(0, 0)) return;
    if (openMenu?.at === b) return closeMenu();
    menu(b, items().map((it) => (it && it.run ? { ...it, run: () => (it.run(), !document.querySelector("dialog[open]") && !openMenu && focusGrid()) } : it)));
  });
  return b;
}

function buildEditor() {
  document.body.classList.add("editing");
  const e = ed;
  e.statusEl = h("span", {}, "Saved");
  const title = h("input", { class: "title", value: e.page.title === "Untitled" ? "" : e.page.title, placeholder: "Untitled sheet", maxlength: 120, "aria-label": "Name of the sheet file" });
  title.addEventListener("change", () =>
    act(async () => {
      const out = await talqava.files.update(e.id, { title: title.value.trim() || "Untitled" });
      e.page.title = out.title;
    }),
  );
  title.addEventListener("keydown", (ev) => ev.key === "Enter" && (ev.preventDefault(), focusGrid()));
  e.titleInput = title;

  // The grid's own parts.
  e.scroll = h("div", { class: "scroll" });
  e.sizer = h("div", { class: "sizer" });
  e.view = h("div", { class: "view", role: "grid", "aria-label": "Cells", "aria-describedby": "gridhelp" });
  e.panes = [0, 1, 2, 3].map((i) => h("div", { class: `pane p${i}` }));
  e.heads = [0, 1].map(() => h("div", { class: "pane heads" }));
  e.rheads = [0, 1].map(() => h("div", { class: "pane rheads" }));
  e.freezeLines = h("div", { class: "freezelines" });
  e.editor = h("textarea", { class: "celledit", hidden: true, spellcheck: "false", autocomplete: "off", "aria-label": "Cell contents", rows: 1 });
  e.keys = h("textarea", { class: "keys", "aria-label": "Cells: type to fill the cell, arrows move", autocomplete: "off", spellcheck: "false", rows: 1 });
  e.auto = h("div", { class: "auto", role: "listbox", hidden: true });
  e.hint = h("div", { class: "hint", hidden: true });
  const corner = h("button", { class: "corner", tabindex: "-1", "aria-label": "Select every cell" });
  e.view.append(...e.panes, ...e.heads, ...e.rheads, corner, e.freezeLines, e.keys, e.editor, e.auto, e.hint);
  e.sizer.append(e.view);
  e.scroll.append(e.sizer);
  e.scroll.addEventListener("scroll", () => {
    soon();
    if (ed.editing) placeEditor();
  });
  e.view.addEventListener("mousedown", down);
  e.view.addEventListener("dblclick", dblclick);
  e.view.addEventListener("contextmenu", (ev) => (ev.preventDefault(), cellMenu({ x: ev.clientX, y: ev.clientY })));
  e.view.addEventListener("mousemove", (ev) => {
    if (ed.drag) return;
    const at = where(ev);
    e.view.style.cursor = at.kind === "colsize" ? "col-resize" : at.kind === "rowsize" ? "row-resize" : at.kind === "col" ? "s-resize" : at.kind === "row" ? "e-resize" : ev.target.dataset?.fill ? "crosshair" : "";
  });
  e.keys.addEventListener("keydown", gridKeys);
  e.keys.addEventListener("copy", (ev) => copy(ev, false));
  e.keys.addEventListener("cut", (ev) => copy(ev, true));
  e.keys.addEventListener("paste", paste);
  e.keys.addEventListener("input", () => {
    // Text that arrived without a key (a phone keyboard, dictation) starts typing into the cell.
    const t = e.keys.value.replace(/^-/, "");
    if (t && !ed.editing) startEdit(t, true);
    else e.keys.value = "-";
  });
  e.editor.addEventListener("keydown", editKeys);
  e.editor.addEventListener("input", () => {
    e.bar.value = e.editor.value;
    if (ed.editing) ed.editing.point = null;
    autosize();
    hints();
  });
  e.editor.addEventListener("click", () => ed.editing && ((ed.editing.point = null), hints()));
  e.editor.addEventListener("blur", () => setTimeout(() => ed?.editing && !ed.editing.inBar && document.activeElement !== e.editor && document.activeElement !== e.bar && !ed.drag && commitEdit(0, 0), 0));

  // The formula bar.
  e.nameBox = h("input", { class: "namebox", "aria-label": "Go to a cell, a range or a name", title: "Type a cell, a range or a name, then Enter" });
  e.nameBox.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") (ev.preventDefault(), goTo(e.nameBox.value));
    if (ev.key === "Escape") (ev.preventDefault(), focusGrid());
  });
  e.nameBox.addEventListener("focus", () => e.nameBox.select());
  e.bar = h("textarea", { class: "bar", rows: 1, spellcheck: "false", "aria-label": "What is in the cell: a value, or a formula starting with =" });
  e.bar.addEventListener("focus", () => {
    if (!ed.editing) startEdit(null, false, true);
    else if (ed.editing.input !== e.bar) ed.editing.input = e.bar;
  });
  e.bar.addEventListener("keydown", editKeys);
  e.bar.addEventListener("input", () => {
    if (!ed.editing) return;
    e.editor.value = e.bar.value;
    ed.editing.point = null;
    autosize();
    hints();
  });
  e.bar.addEventListener("blur", () => setTimeout(() => ed?.editing && ed.editing.input === e.bar && document.activeElement !== e.bar && !ed.drag && commitEdit(0, 0), 0));
  e.lockMark = h("span", { class: "lockmark", title: "Locked: agents cannot change this cell", hidden: true }, "Locked");

  // The toolbar.
  e.fmt = h("select", { class: "toolselect", "aria-label": "Number format", title: "Number format" }, FORMAT_CHOICES.map(([v, t]) => h("option", { value: v }, t)));
  e.fmt.addEventListener("change", run(() => formatSel(e.fmt.value === "money" ? E.makeFormat("money", null, E.formatParts(shownFormat()).currency || "USD") : e.fmt.value)));
  e.font = h("select", { class: "toolselect", "aria-label": "Font", title: "Font" }, [["", "Sans"], ["serif", "Serif"], ["mono", "Mono"]].map(([v, t]) => h("option", { value: v }, t)));
  e.font.addEventListener("change", run(() => styleSel({ font: e.font.value })));
  e.size = h("select", { class: "toolselect", "aria-label": "Text size", title: "Text size" }, h("option", { value: "" }, "10"), SIZES.filter((n) => n !== 10).map((n) => h("option", { value: String(n) }, String(n))));
  e.size.addEventListener("change", run(() => styleSel({ size: e.size.value ? Number(e.size.value) : "" })));
  e.toggles = {
    b: tool(`Bold (${KEY}B)`, h("b", {}, "B"), () => toggleStyle("b"), { attrs: { "aria-pressed": "false" } }),
    i: tool(`Italic (${KEY}I)`, h("i", {}, "I"), () => toggleStyle("i"), { attrs: { "aria-pressed": "false" } }),
    u: tool(`Underline (${KEY}U)`, h("u", {}, "U"), () => toggleStyle("u"), { attrs: { "aria-pressed": "false" } }),
    s: tool("Strikethrough", h("s", {}, "S"), () => toggleStyle("s"), { attrs: { "aria-pressed": "false" } }),
    wrap: tool("Wrap text in the cell", "↵", () => toggleStyle("wrap"), { attrs: { "aria-pressed": "false" } }),
  };
  const colorTool = (label, glyph, key) => {
    const b = h("button", { class: "tool colortool", type: "button", title: label, "aria-label": label }, glyph, h("span", { class: "bar0" }));
    b.addEventListener("click", () => {
      if (ed.editing && !commitEdit(0, 0)) return;
      colorMenu(b, E.styleAt(sheet(), ed.active.col, ed.active.row)[key] ?? "", (c) => (styleSel({ [key]: c }), focusGrid()), key === "fill" ? "No fill" : "Automatic");
    });
    return b;
  };
  e.textColor = colorTool("Text colour", "A", "color");
  e.fillColor = colorTool("Fill colour", "◧", "fill");
  ed.painterBtn = tool("Copy the look of this cell to others (double-click to keep it on)", "🖌", () => startPainter());
  ed.painterBtn.setAttribute("aria-pressed", "false");
  ed.painterBtn.addEventListener("dblclick", () => (stopPainter(), startPainter(true)));
  const sep = () => h("span", { class: "toolsep", "aria-hidden": "true" });
  const toolbar = h(
    "div",
    { class: "toolbar", role: "toolbar", "aria-label": "Formatting" },
    tool(`Undo (${KEY}Z)`, "↶", () => undo(true)),
    tool(`Redo (${KEY}Y)`, "↷", () => undo(false)),
    tool(`Print or save as PDF (${KEY}P)`, "⎙", () => printSheet()),
    ed.painterBtn,
    sep(),
    e.fmt,
    tool("Money: choose the currency", "$", () => null, { attrs: { onclick: null } }),
    tool("Fewer decimals", ".0←", () => decimals(-1), { class: "narrow" }),
    tool("More decimals", ".00→", () => decimals(1), { class: "narrow" }),
    sep(),
    e.font,
    e.size,
    sep(),
    e.toggles.b,
    e.toggles.i,
    e.toggles.u,
    e.toggles.s,
    e.textColor,
    e.fillColor,
    sep(),
    menuButton("Borders ▾", () => [
      { label: "All borders", run: () => borders("all") },
      { label: "Outside border", run: () => borders("outer") },
      { label: "Inside borders", run: () => borders("inner") },
      { label: "Top", run: () => borders("top") },
      { label: "Bottom", run: () => borders("bottom") },
      { label: "Left", run: () => borders("left") },
      { label: "Right", run: () => borders("right") },
      "-",
      { label: "Border colour…", run: () => colorMenu(toolbar.querySelector(".menubtn"), E.styleAt(sheet(), ed.active.col, ed.active.row).bc ?? "", (c) => styleSel({ bc: c }), "Automatic") },
      { label: "No borders", run: () => borders("none") },
    ]),
    menuButton("Align ▾", () => {
      const st = E.styleAt(sheet(), ed.active.col, ed.active.row);
      return [
        { label: "Left", on: st.align === "left", run: () => styleSel({ align: "left" }) },
        { label: "Centre", on: st.align === "center", run: () => styleSel({ align: "center" }) },
        { label: "Right", on: st.align === "right", run: () => styleSel({ align: "right" }) },
        { label: "As the value suggests", on: !st.align, run: () => styleSel({ align: "" }) },
        "-",
        { label: "Top", on: st.valign === "top", run: () => styleSel({ valign: "top" }) },
        { label: "Middle", on: st.valign === "middle", run: () => styleSel({ valign: "middle" }) },
        { label: "Bottom", on: !st.valign || st.valign === "bottom", run: () => styleSel({ valign: "" }) },
      ];
    }),
    e.toggles.wrap,
    menuButton("Merge ▾", () => [
      { label: "Merge all", run: () => mergeSel("all") },
      { label: "Merge each row", run: () => mergeSel("across") },
      { label: "Merge each column", run: () => mergeSel("down") },
      { label: "Unmerge", run: () => mergeSel("off") },
    ]),
    sep(),
    menuButton("Chart ▾", () => E.CHART_TYPES.map((t) => ({ label: `${CHART_WORDS[t]} chart`, run: () => addChart(t) }))),
    tool(`Note (${KEY}K)`, "✎", () => editNote()),
    tool("Lock for agents: agents cannot change locked cells", "🔒", () => lockSel()),
    tool("Filter", "⏷", () => toggleFilter(), { attrs: { "aria-pressed": "false" } }),
    tool(`Find and replace (${KEY}F)`, "⌕", () => openPanel("find")),
  );
  // The currency button opens a list.
  const money = toolbar.querySelector('[aria-label="Money: choose the currency"]');
  money.onclick = () => {
    if (ed.editing && !commitEdit(0, 0)) return;
    menu(money, Object.entries(E.CURRENCIES).map(([code, sign]) => ({ label: `${sign.trim()}  ${code}`, run: () => (currency(code), focusGrid()) })));
  };
  e.filterTool = toolbar.querySelector('[aria-label="Filter"]');

  const menus = h(
    "nav",
    { class: "menus", "aria-label": "Menus" },
    menuButton("File", () => [
      { label: "New sheet", run: () => newSheet() },
      { label: "Make a copy", run: () => copyFile() },
      { label: "Rename", run: () => setTimeout(() => title.focus(), 0) },
      "-",
      { label: "Download as Excel (.xlsx)", run: () => exportXlsx() },
      { label: "Download this sheet as CSV", run: () => exportCsv() },
      { label: `Print or save as PDF (${KEY}P)`, run: () => printSheet() },
      "-",
      { label: "Who can see it, comments and history", run: () => openInOffice() },
      s.info.hasTeam && can("team.ask") ? { label: "Ask a teammate about this sheet…", run: () => askTeam() } : null,
      "-",
      { label: "Remove this file", run: () => removeFile(e.id, e.page.title) },
    ]),
    menuButton("Edit", () => [
      { label: "Undo", key: `${KEY}Z`, off: !ed.undo.length, run: () => undo(true) },
      { label: "Redo", key: `${KEY}Y`, off: !ed.redo.length, run: () => undo(false) },
      "-",
      { label: "Cut", key: `${KEY}X`, run: () => (focusGrid(), document.execCommand("cut")) },
      { label: "Copy", key: `${KEY}C`, run: () => (focusGrid(), document.execCommand("copy")) },
      { label: `Paste: press ${KEY}V`, off: true },
      { label: "Paste values only", key: `${KEY}Shift+V`, off: !ed.clip, run: () => pasteValues() },
      { label: "Copy the look (format painter)", run: () => startPainter() },
      "-",
      { label: "Fill down", key: `${KEY}D`, off: area(ed.sel) < 2, run: () => fillFromEdge("down") },
      { label: "Fill right", key: `${KEY}R`, off: area(ed.sel) < 2, run: () => fillFromEdge("right") },
      "-",
      { label: "Find and replace", key: `${KEY}F`, run: () => openPanel("find") },
      { label: "Clear contents", key: "Delete", run: () => clearContents() },
      { label: "Clear formatting", run: () => clearLooks() },
      { label: "Select all", key: `${KEY}A`, run: () => selectAll() },
    ]),
    menuButton("View", () => {
      const fz = sheet().freeze;
      return [
        { head: "Freeze rows" },
        { label: "No rows", on: !fz.rows, run: () => freeze(0, null) },
        { label: "1 row", on: fz.rows === 1, run: () => freeze(1, null) },
        { label: "2 rows", on: fz.rows === 2, run: () => freeze(2, null) },
        { label: `Up to row ${ed.active.row + 1}`, off: ed.active.row + 1 > 50, run: () => freeze(ed.active.row + 1, null) },
        { head: "Freeze columns" },
        { label: "No columns", on: !fz.cols, run: () => freeze(null, 0) },
        { label: "1 column", on: fz.cols === 1, run: () => freeze(null, 1) },
        { label: `Up to column ${E.colName(ed.active.col)}`, off: ed.active.col + 1 > 20, run: () => freeze(null, ed.active.col + 1) },
        "-",
        { label: "Charts", on: ed.panel === "charts", run: () => openPanel("charts") },
        { label: "Notes", on: ed.panel === "notes", run: () => openPanel("notes") },
        { label: "Changes waiting for you", on: ed.panel === "waiting", run: () => openPanel("waiting") },
        "-",
        { label: "Keyboard shortcuts", run: () => shortcuts() },
      ];
    }),
    menuButton("Insert", () => [
      { label: "Row above", run: () => insertLines("row", false) },
      { label: "Row below", run: () => insertLines("row", true) },
      { label: "Column left", run: () => insertLines("col", false) },
      { label: "Column right", run: () => insertLines("col", true) },
      "-",
      { label: "Sheet", run: () => addSheet() },
      { label: "Chart", run: () => addChart("column") },
      { label: "Note", key: `${KEY}K`, run: () => editNote() },
      { label: "Checkboxes", run: () => checkboxes() },
      { label: "Today's date", key: `${KEY};`, run: () => setCells([[ed.active.col, ed.active.row, today()]]) },
      "-",
      { head: "Functions" },
      ...["SUM", "AVERAGE", "COUNT", "MAX", "MIN", "IF", "VLOOKUP", "XLOOKUP", "SUMIF", "ROUND", "TODAY"].map((f) => ({ label: f, run: () => insertFunction(f) })),
    ]),
    menuButton("Format", () => [
      ...FORMAT_CHOICES.map(([v, t]) => ({ label: t.replace(/ {2}.*/, ""), on: E.formatParts(E.formatOf(sheet(), ed.active.col, ed.active.row)).kind === v, run: () => formatSel(v === "money" ? E.makeFormat("money", null, "USD") : v) })),
      { label: "Custom format…", run: () => customFormat() },
      "-",
      { label: "Bold", key: `${KEY}B`, run: () => toggleStyle("b") },
      { label: "Italic", key: `${KEY}I`, run: () => toggleStyle("i") },
      { label: "Underline", key: `${KEY}U`, run: () => toggleStyle("u") },
      { label: "Strikethrough", run: () => toggleStyle("s") },
      "-",
      { label: "Column width…", run: () => sizeLines("col") },
      { label: "Fit columns to what is in them", run: () => fitColumns(ed.sel.c1) },
      { label: "Row height…", run: () => sizeLines("row") },
      "-",
      { label: "Colour by rules…", run: () => openPanel("rules") },
      { label: "Clear formatting", run: () => clearLooks() },
    ]),
    menuButton("Data", () => [
      { label: "Sort A → Z by this column", run: () => sortBy(false) },
      { label: "Sort Z → A by this column", run: () => sortBy(true) },
      { label: "Sort by several columns…", run: () => sortDialog() },
      "-",
      { label: sheet().filter ? "Remove the filter" : "Filter", on: Boolean(sheet().filter), run: () => toggleFilter() },
      { label: "Checks on what may be typed…", run: () => openPanel("checks") },
      { label: "Named ranges…", run: () => openPanel("names") },
      "-",
      { label: "Hide rows", run: () => hideLines("row", true) },
      { label: "Show hidden rows", run: () => hideLines("row", false) },
      { label: "Hide columns", run: () => hideLines("col", true) },
      { label: "Show hidden columns", run: () => hideLines("col", false) },
      "-",
      { label: "Lock for agents", run: () => lockSel() },
      { label: "Remove empty rows", run: () => removeEmptyRows() },
      { label: "Remove duplicate rows", run: () => removeDuplicates() },
      { label: "Split text into columns…", run: () => splitColumns() },
    ]),
  );

  e.waitBtn = h("button", { class: "small waitbtn", type: "button", onclick: () => openPanel("waiting"), hidden: !e.suggestions.length });
  e.tabs = h("div", { class: "tabs" });
  e.stats = h("div", { class: "stats" });
  e.panelEl = h("aside", { class: "panel", hidden: true, "aria-label": "Side panel" });
  fill(
    $app,
    h(
      "div",
      { class: "editor" },
      h(
        "header",
        { class: "top" },
        h("button", { class: "plain back", type: "button", onclick: () => closeSheet(), title: "All sheets", "aria-label": "Back to all sheets" }, "‹ Sheets"),
        h("div", { class: "titlebox" }, title, menus),
        h("div", { class: "row topend" }, e.waitBtn, s.info.hasTeam && can("team.ask") ? h("button", { class: "small", type: "button", onclick: () => askTeam() }, "Ask a teammate") : null, h("button", { class: "small", type: "button", onclick: () => openInOffice(), title: "Who can see it, comments, attachments and earlier versions, in Office" }, "Share and history")),
      ),
      toolbar,
      h("div", { class: "fxbar" }, e.nameBox, h("span", { class: "fx", "aria-hidden": "true" }, "fx"), e.bar, e.lockMark),
      h("div", { class: "work" }, h("div", { class: "gridwrap" }, e.scroll), e.panelEl),
      h("footer", { class: "bottom" }, e.tabs, e.stats),
      h("p", { id: "gridhelp", class: "sr" }, "Arrows move between cells. Type to replace a cell, or press F2 or Enter to change it. Start a formula with =."),
    ),
  );
  drawTabs();
  drawWaitBtn();
  window.addEventListener("resize", onResize);
}
function onResize() {
  if (ed) soon();
}
const can = (p) => s.info.permissions.includes(p);
function drawWaitBtn() {
  const n = ed.suggestions.length;
  ed.waitBtn.hidden = !n;
  ed.waitBtn.textContent = `${n} ${n === 1 ? "change" : "changes"} waiting`;
}
function drawToolbarState() {
  const st = E.styleAt(sheet(), ed.active.col, ed.active.row);
  for (const [k, b] of Object.entries(ed.toggles)) b.setAttribute("aria-pressed", String(Boolean(st[k])));
  if (document.activeElement !== ed.fmt) ed.fmt.value = E.formatParts(E.formatOf(sheet(), ed.active.col, ed.active.row)).kind;
  ed.font.value = st.font ?? "";
  ed.size.value = st.size && SIZES.includes(st.size) && st.size !== 10 ? String(st.size) : "";
  ed.textColor.querySelector(".bar0").style.background = st.color || "currentColor";
  ed.fillColor.querySelector(".bar0").style.background = st.fill || "transparent";
  ed.filterTool.setAttribute("aria-pressed", String(Boolean(sheet().filter)));
}

function cellMenu(at) {
  if (ed.editing && !commitEdit(0, 0)) return;
  const whole = { rows: ed.sel.c1 === 0 && ed.sel.c2 >= E.MAX_COLS - 1, cols: ed.sel.r1 === 0 && ed.sel.r2 >= E.MAX_ROWS - 1 };
  const nr = ed.sel.r2 - ed.sel.r1 + 1;
  const nc = ed.sel.c2 - ed.sel.c1 + 1;
  const ref = refOf(ed.active.col, ed.active.row);
  const items = [
    { label: "Cut", key: `${KEY}X`, run: () => (focusGrid(), document.execCommand("cut")) },
    { label: "Copy", key: `${KEY}C`, run: () => (focusGrid(), document.execCommand("copy")) },
    { label: `Paste: press ${KEY}V`, off: true },
    { label: "Paste values only", key: `${KEY}Shift+V`, off: !ed.clip, run: () => pasteValues() },
    "-",
    whole.cols ? null : { label: nr > 1 ? `Insert ${nr} rows above` : "Insert a row above", run: () => insertLines("row", false) },
    whole.cols ? null : { label: nr > 1 ? `Insert ${nr} rows below` : "Insert a row below", run: () => insertLines("row", true) },
    whole.rows ? null : { label: nc > 1 ? `Insert ${nc} columns left` : "Insert a column left", run: () => insertLines("col", false) },
    whole.rows ? null : { label: nc > 1 ? `Insert ${nc} columns right` : "Insert a column right", run: () => insertLines("col", true) },
    whole.cols ? null : { label: nr > 1 ? "Delete these rows" : "Delete this row", run: () => deleteLines("row") },
    whole.rows ? null : { label: nc > 1 ? "Delete these columns" : "Delete this column", run: () => deleteLines("col") },
    whole.cols || whole.rows ? { label: whole.cols ? "Hide columns" : "Hide rows", run: () => hideLines(whole.cols ? "col" : "row", true) } : null,
    whole.cols || whole.rows ? { label: whole.cols ? "Column width…" : "Row height…", run: () => sizeLines(whole.cols ? "col" : "row") } : null,
    "-",
    { label: "Clear contents", run: () => clearContents() },
    { label: "Clear formatting", run: () => clearLooks() },
    { label: sheet().notes[ref] ? "Change the note" : "Add a note", run: () => editNote() },
    { label: "Sort A → Z", run: () => sortBy(false) },
    { label: "Sort Z → A", run: () => sortBy(true) },
    { label: "Name these cells…", run: () => openPanel("names") },
    { label: "Lock for agents", run: () => lockSel() },
  ];
  menu(at, items.map((it) => (it && it.run ? { ...it, run: () => (it.run(), !document.querySelector("dialog[open]") && focusGrid()) } : it)));
}

// ---------- dialogs behind the menus ----------

async function customFormat() {
  const f = E.formatParts(shownFormat());
  const kind = h("select", { "aria-label": "Kind" }, FORMAT_CHOICES.map(([v, t]) => h("option", { value: v, selected: v === f.kind }, t.replace(/ {2}.*/, ""))));
  const places = h("input", { type: "number", min: 0, max: 9, value: f.places ?? "", placeholder: "As needed", "aria-label": "Decimal places" });
  const cur = h("select", { "aria-label": "Currency" }, Object.keys(E.CURRENCIES).map((c) => h("option", { value: c, selected: c === (f.currency || "USD") }, `${c} ${E.CURRENCIES[c].trim()}`)));
  const example = h("p", { class: "note" });
  const make = () => E.makeFormat(kind.value, places.value === "" ? null : clamp(Math.trunc(Number(places.value)), 0, 9), cur.value);
  const show = () => (example.textContent = `Looks like: ${E.show(kind.value === "percent" ? 0.1234 : kind.value.startsWith("date") || kind.value === "time" ? 46357.6 : 1234.5678, make())}`);
  [kind, places, cur].forEach((x) => x.addEventListener("input", show));
  show();
  const out = await dialog("Number format", h("div", { class: "form" }, h("label", {}, "Kind", kind), h("label", {}, "Decimal places", places), h("label", {}, "Currency, for money", cur), example), ["Apply", make]);
  if (out) formatSel(out);
  focusGrid();
}
async function sortDialog() {
  const rg = region();
  if (rg.r2 >= E.MAX_ROWS - 1) rg.r2 = Math.max(rg.r1, E.extent(sheet()).rows);
  const header = h("input", { type: "checkbox", checked: looksLikeHeader(rg) });
  const colChoices = () => Array.from({ length: rg.c2 - rg.c1 + 1 }, (_, i) => rg.c1 + i).map((c) => h("option", { value: c }, `Column ${E.colName(c)}${header.checked && ed.value.shown(ed.tab, c, rg.r1) ? `: ${ed.value.shown(ed.tab, c, rg.r1)}` : ""}`));
  const keys = [0, 1, 2].map((i) => ({ col: h("select", { "aria-label": `Sort ${i ? "then " : ""}by` }, i ? h("option", { value: "" }, "(none)") : null, colChoices()), desc: h("select", { "aria-label": "Order" }, h("option", { value: "" }, "A → Z, smallest first"), h("option", { value: "1" }, "Z → A, largest first")) }));
  keys[0].col.value = String(clamp(ed.active.col, rg.c1, rg.c2));
  header.addEventListener("change", () => keys.forEach((k, i) => ((v) => (fill(k.col, i ? h("option", { value: "" }, "(none)") : null, colChoices()), (k.col.value = v)))(k.col.value)));
  const out = await dialog(
    `Sort ${E.rangeName(rg)}`,
    h("div", { class: "form" }, h("label", { class: "check" }, header, "The first row holds headings"), keys.map((k, i) => h("div", { class: "row two" }, h("label", {}, i ? "Then by" : "Sort by", k.col), h("label", {}, "Order", k.desc)))),
    ["Sort", () => ({ head: header.checked, keys: keys.filter((k) => k.col.value !== "").map((k) => ({ col: Number(k.col.value), desc: k.desc.value === "1" })) })],
  );
  focusGrid();
  if (!out || !out.keys.length) return;
  before();
  E.sortRange(ed.file, ed.tab, rg, out.keys, out.head);
  changed();
}
async function insertFunction(name) {
  if (ed.editing && !commitEdit(0, 0)) return;
  // A sum of the numbers just above (or to the left), as AutoSum does.
  let arg = "";
  const { col, row } = ed.active;
  if (["SUM", "AVERAGE", "COUNT", "MAX", "MIN"].includes(name)) {
    let r = row - 1;
    while (r >= 0 && typeof ed.value(ed.tab, col, r) === "number") r--;
    if (r < row - 1) arg = E.rangeName({ c1: col, c2: col, r1: r + 1, r2: row - 1 });
    else {
      let c = col - 1;
      while (c >= 0 && typeof ed.value(ed.tab, c, row) === "number") c--;
      if (c < col - 1) arg = E.rangeName({ c1: c + 1, c2: col - 1, r1: row, r2: row });
    }
  }
  startEdit(`=${name}(${arg}`, false);
  ed.editor.setSelectionRange(ed.editor.value.length, ed.editor.value.length);
  hints();
}
async function checkboxes() {
  before();
  sheet().checks.push({ range: { ...ed.sel }, kind: "checkbox", a: "", b: "", message: "" });
  const list = [];
  for (let r = ed.sel.r1; r <= Math.min(ed.sel.r2, ed.sel.r1 + 2000); r++) for (let c = ed.sel.c1; c <= Math.min(ed.sel.c2, ed.sel.c1 + 50); c++) if (typeof ed.value(ed.tab, c, r) !== "boolean") list.push([c, r, "FALSE"]);
  setCells(list, false);
}
async function removeEmptyRows() {
  const rg = region();
  const used = E.extent(sheet());
  rg.r2 = Math.min(rg.r2, used.rows);
  const empty = [];
  for (let r = rg.r2; r >= rg.r1; r--) {
    let any = false;
    for (let c = rg.c1; c <= Math.min(rg.c2, used.cols) && !any; c++) any = sheet().cells[refOf(c, r)] !== undefined;
    if (!any) empty.push(r);
  }
  if (!empty.length) return talqava.ui.toast("There are no empty rows here.");
  before();
  for (const r of empty) E.shiftLines(ed.file, ed.tab, "row", r, -1);
  changed(true);
  talqava.ui.toast(`Removed ${count(empty.length, "empty row", "empty rows")}.`);
}
async function removeDuplicates() {
  const rg = region();
  rg.r2 = Math.min(rg.r2, E.extent(sheet()).rows);
  const head = looksLikeHeader(rg);
  const seen = new Set();
  const gone = [];
  for (let r = rg.r1 + (head ? 1 : 0); r <= rg.r2; r++) {
    const key = Array.from({ length: rg.c2 - rg.c1 + 1 }, (_, i) => ed.value.shown(ed.tab, rg.c1 + i, r).toLowerCase()).join("\t");
    if (seen.has(key)) gone.push(r);
    else seen.add(key);
  }
  if (!gone.length) return talqava.ui.toast("No row here repeats another.");
  if (!(await talqava.ui.confirm("Remove duplicate rows?", `${count(gone.length, "row repeats", "rows repeat")} one above it in ${E.rangeName(rg)}. The first of each stays. You can undo this.`, "Remove"))) return focusGrid();
  before();
  for (const r of gone.reverse()) E.shiftLines(ed.file, ed.tab, "row", r, -1);
  changed(true);
  focusGrid();
}
async function splitColumns() {
  const by = h("select", { "aria-label": "Split at" }, [[",", "Commas"], [";", "Semicolons"], ["\t", "Tabs"], [" ", "Spaces"], ["|", "Bars |"]].map(([v, t]) => h("option", { value: v }, t)));
  const out = await dialog(`Split ${E.rangeName({ ...ed.sel, c2: ed.sel.c1 })} into columns`, h("div", { class: "form" }, h("label", {}, "Split at", by), h("p", { class: "note" }, "The pieces go into the columns to the right, over what is there.")), ["Split", () => by.value]);
  focusGrid();
  if (out === null) return;
  const list = [];
  for (const [c, r] of filledIn({ ...ed.sel, c2: ed.sel.c1 })) {
    const parts = String(ed.value.shown(ed.tab, c, r)).split(out).map((p) => p.trim());
    // Nothing to split: leave the cell as it is, formula and all.
    if (parts.length < 2) continue;
    // A piece is what was shown, not what was typed, so text that reads as a formula stays text.
    parts.forEach((p, i) => c + i < E.MAX_COLS && list.push([c + i, r, asText(p)]));
  }
  setCells(list);
}
function shortcuts() {
  const rows = [
    ["Type", "Replace what is in the cell"],
    ["F2 or Enter twice", "Change what is in the cell"],
    ["Alt+Enter", "A new line inside a cell"],
    ["Enter, Tab", "Down, right (with Shift: up, left)"],
    [`${KEY}arrow`, "To the end of the filled cells"],
    ["Shift+arrow", "Stretch the selection"],
    [`${KEY}C, ${KEY}X, ${KEY}V`, "Copy, cut, paste"],
    [`${KEY}Z, ${KEY}Y`, "Undo, redo"],
    [`${KEY}B, ${KEY}I, ${KEY}U`, "Bold, italic, underline"],
    [`${KEY}D, ${KEY}R`, "Fill down, fill right"],
    [`${KEY}Enter`, "Put the cell into every selected cell"],
    [`${KEY};`, "Today's date"],
    [`${KEY}K`, "A note on the cell"],
    [`${KEY}F`, "Find and replace"],
    ["F4, in a formula", "Switch between A1, $A$1, A$1 and $A1"],
    [`${KEY}PageUp, ${KEY}PageDown`, "The sheet before, the sheet after"],
    ["Alt+Down", "Open a cell's list of choices"],
  ];
  dialog("Keyboard shortcuts", h("table", { class: "keystable" }, h("tbody", {}, rows.map(([k, w]) => h("tr", {}, h("td", {}, h("kbd", {}, k)), h("td", {}, w))))), [null]);
}

// ---------- the file ----------

async function exportXlsx() {
  await flush();
  act(() => talqava.files.exportOffice(ed.id, "xlsx"));
}
function sheetCsv(sh, si) {
  const used = E.extent(sh);
  const lines = [];
  for (let r = 0; r <= used.rows; r++) {
    const line = [];
    for (let c = 0; c <= used.cols; c++) line.push(sh.cells[refOf(c, r)] === undefined ? "" : csvCell(ed.value.shown(si, c, r), typeof ed.value(si, c, r) === "number"));
    lines.push(line.join(","));
  }
  return lines.join("\r\n");
}
function exportCsv() {
  const name = `${(ed.page.title || "Sheet").replace(/[^\w .()-]+/g, " ").trim()}${ed.file.sheets.length > 1 ? ` - ${sheet().name.replace(/[^\w .()-]+/g, " ").trim()}` : ""}.csv`;
  act(() => talqava.ui.save(sheetCsv(sheet(), ed.tab), name, "text/csv"));
}
async function openInOffice() {
  await flush();
  talqava.ui.openFile(ed.id);
}
async function askTeam() {
  await flush();
  act(() => talqava.team.ask({ name: `Sheet: ${ed.page.title}`.slice(0, 80), text: `Work on the Office sheet “${ed.page.title}” (file ${ed.id}) with the sheet tool: read it first, change cells with set and a one-line note, leave locked cells alone, and say in your report what you changed.\n\nWhat to do: ` }));
}
async function copyFile() {
  await flush();
  const out = await act(() => talqava.files.add({ kind: "sheet", title: `${ed.page.title} copy`.slice(0, 120), folder: ed.page.folder, markdown: E.writeFile(ed.file) }), "Made a copy.");
  if (out) openSheet(out.id);
}
async function removeFile(id, title) {
  if (!(await talqava.ui.confirm(`Remove “${title}”?`, "It goes to Deleted in Office's Workspace, where you can bring it back.", "Remove"))) return ed && focusGrid();
  const done = await act(() => talqava.files.remove(id), "Removed.");
  if (done === null) return;
  if (ed?.id === id) {
    window.removeEventListener("resize", onResize);
    clearTimeout(ed.timer);
    ed = null;
    s.open = null;
  }
  showHome();
}
function addChart(type) {
  const rg = region();
  if (rg.r2 >= E.MAX_ROWS - 1) rg.r2 = Math.max(rg.r1, E.extent(sheet()).rows);
  if (rg.c2 >= E.MAX_COLS - 1) rg.c2 = Math.max(rg.c1, E.extent(sheet()).cols);
  before();
  const head = ed.value.shown(ed.tab, rg.c1 + (rg.c2 > rg.c1 ? 1 : 0), rg.r1);
  sheet().charts.push({ type, range: rg, title: typeof ed.value(ed.tab, rg.c1 + 1, rg.r1) === "string" ? head : "" });
  ed.panel = "charts";
  changed();
}
