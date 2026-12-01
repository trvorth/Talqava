// Talqava Sheets: one open file. The grid draws only the cells that can be seen, so a sheet of 10,000 rows scrolls
// as easily as one of ten; frozen rows and columns stay put. Every change can be undone, and the file is saved a moment
// after the last change, with the version it was based on, so nothing written elsewhere in the meantime is lost.
"use strict";

const COL_W = 100;
const ROW_H = 24;
const HEAD_W = 46;
const HEAD_H = 24;
const UNDO_MOST = 200;
let ed = null; // the open file, or null on the home screen
const sheet = () => ed.file.sheets[ed.tab];
const refOf = (c, r) => E.refName(c, r);
const one = (c, r) => ({ c1: c, r1: r, c2: c, r2: r });
const area = (r) => (r.c2 - r.c1 + 1) * (r.r2 - r.r1 + 1);
const sameRange = (a, b) => a.c1 === b.c1 && a.c2 === b.c2 && a.r1 === b.r1 && a.r2 === b.r2;
const overlaps = (a, b) => !(a.c2 < b.c1 || a.c1 > b.c2 || a.r2 < b.r1 || a.r1 > b.r2);
const norm = (a, b) => ({ c1: Math.min(a.col, b.col), r1: Math.min(a.row, b.row), c2: Math.max(a.col, b.col), r2: Math.max(a.row, b.row) });
/** Largest i in [0, n) with arr[i] <= pos. */
function find(arr, n, pos) {
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (arr[mid] <= pos) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

// ---------- opening and saving ----------

async function openSheet(id) {
  let page;
  let suggestions;
  try {
    [page, suggestions] = await Promise.all([talqava.files.get(id), talqava.files.suggestions(id).catch(() => [])]);
  } catch (err) {
    banner(err.message);
    return showHome();
  }
  if (page.kind !== "sheet") {
    // Not a sheet: Office opens it in the app that keeps that kind of file.
    talqava.ui.openFile(id);
    return showHome();
  }
  const file = E.parseFile(page.markdown);
  const kept = await talqava.storage.get(`at:${id}`).catch(() => null);
  const tab = kept && file.sheets[kept.tab] && !file.sheets[kept.tab].hidden ? kept.tab : Math.max(0, file.sheets.findIndex((s) => !s.hidden));
  ed = { id, page, rev: page.rev, file, savedText: E.writeFile(file), tab, sel: one(0, 0), active: { col: 0, row: 0 }, anchor: { col: 0, row: 0 }, undo: [], redo: [], timer: 0, saving: Promise.resolve(), clip: null, panel: suggestions.length ? "waiting" : null, suggestions, editing: null, drag: null, views: {} };
  if (kept?.sel && kept.tab === tab) setSel(kept.sel.c1 !== undefined ? kept.sel : one(0, 0), { col: kept.sel.c1, row: kept.sel.r1 });
  s.open = id;
  talqava.storage.set("last", id).catch(() => {});
  buildEditor();
  recompute();
  layout();
  render();
  drawPanel();
  focusGrid();
}

function schedule() {
  ed.statusEl.textContent = "Editing…";
  clearTimeout(ed.timer);
  ed.timer = setTimeout(save, 800);
}
function save() {
  if (!ed) return Promise.resolve();
  clearTimeout(ed.timer);
  ed.timer = 0;
  const e = ed;
  const text = E.writeFile(e.file);
  if (text === e.savedText) return e.saving;
  e.statusEl.textContent = "Saving…";
  e.saving = e.saving.then(async () => {
    try {
      const out = await talqava.files.save(e.id, text, e.rev);
      e.rev = out.rev;
      e.savedText = text;
      e.page.updatedAt = out.updatedAt;
      if (e.timer === 0) e.statusEl.textContent = "Saved";
    } catch (err) {
      e.statusEl.textContent = "Not saved";
      banner(`${err.message} Your last changes are still on this page.`, ["Load the newest version", () => openSheet(e.id)]);
    }
  });
  return e.saving;
}
const flush = () => save();
async function closeSheet() {
  if (!ed) return;
  if (ed.editing) commitEdit(0, 0);
  await flush();
  talqava.storage.set(`at:${ed.id}`, { tab: ed.tab, sel: ed.sel }).catch(() => {});
  window.removeEventListener("resize", onResize);
  ed = null;
  s.open = null;
  showHome();
}

// ---------- changes, undo and redo ----------

/** Call before any change: keeps the file as it was, for undo. */
function before() {
  ed.undo.push({ text: E.writeFile(ed.file), tab: ed.tab, sel: { ...ed.sel } });
  if (ed.undo.length > UNDO_MOST) ed.undo.shift();
  ed.redo.length = 0;
}
/** Call after any change: works the numbers out again, redraws and saves. */
function changed(geometry = false) {
  recompute();
  if (geometry) layout();
  render();
  drawTabs();
  if (ed.panel) drawPanel();
  schedule();
}
function undo(back = true) {
  const from = back ? ed.undo : ed.redo;
  const to = back ? ed.redo : ed.undo;
  const snap = from.pop();
  if (!snap) return talqava.ui.toast(back ? "Nothing to undo." : "Nothing to redo.");
  to.push({ text: E.writeFile(ed.file), tab: ed.tab, sel: { ...ed.sel } });
  ed.file = E.parseFile(snap.text);
  ed.tab = Math.min(snap.tab, ed.file.sheets.length - 1);
  setSel(snap.sel, { col: snap.sel.c1, row: snap.sel.r1 });
  changed(true);
}
function recompute() {
  ed.value = E.compute(ed.file);
  ed.look = E.rulesFor(ed.file, ed.value);
  const waiting = new Set();
  ed.waitDiffs = ed.suggestions.map((g) => ({ g, cells: E.diffFiles(ed.file, E.parseFile(g.markdown)) }));
  for (const d of ed.waitDiffs) for (const c of d.cells) if (c.sheet === sheet().name && c.ref) waiting.add(c.ref);
  ed.waiting = waiting;
}

/** Sets cells: [col, row, raw] each. Empty text empties the cell. */
function setCells(list, label = true) {
  if (!list.length) return;
  if (label) before();
  const cells = sheet().cells;
  for (const [c, r, raw] of list) {
    const ref = refOf(c, r);
    const text = String(raw ?? "").replace(/\s+$/, "").replace(/^\s+(?=\S)/, "");
    if (text === "") delete cells[ref];
    else cells[ref] = text.slice(0, 32000);
  }
  changed();
}

// ---------- geometry ----------

function layout() {
  const sh = sheet();
  const used = E.extent(sh);
  ed.nCols = Math.min(E.MAX_COLS, Math.max(26, used.cols + 8, ed.sel.c2 + 6, ed.nCols ?? 0));
  ed.nRows = Math.min(E.MAX_ROWS, Math.max(200, used.rows + 60, ed.sel.r2 + 40, ed.nRows ?? 0));
  const hiddenC = new Set(sh.hiddenCols);
  const hiddenR = new Set(sh.hiddenRows);
  for (const r of E.filteredRows(sh, ed.tab, ed.value)) hiddenR.add(r);
  ed.hiddenR = hiddenR;
  const colX = new Float64Array(E.MAX_COLS + 1);
  for (let c = 0; c < E.MAX_COLS; c++) colX[c + 1] = colX[c] + (hiddenC.has(c) ? 0 : sh.cols[c] ?? COL_W);
  const rowY = new Float64Array(E.MAX_ROWS + 1);
  for (let r = 0; r < E.MAX_ROWS; r++) rowY[r + 1] = rowY[r] + (hiddenR.has(r) ? 0 : sh.rows[r] ?? ROW_H);
  ed.colX = colX;
  ed.rowY = rowY;
  ed.fr = Math.min(sh.freeze?.rows ?? 0, ed.nRows - 1);
  ed.fc = Math.min(sh.freeze?.cols ?? 0, ed.nCols - 1);
  ed.sizer.style.width = `${HEAD_W + colX[ed.nCols] + 60}px`;
  ed.sizer.style.height = `${HEAD_H + rowY[ed.nRows] + 40}px`;
}
const colW = (c) => ed.colX[c + 1] - ed.colX[c];
const rowH = (r) => ed.rowY[r + 1] - ed.rowY[r];
/** Where a cell sits on screen, in the grid's own box. */
function cellBox(c, r) {
  const sl = ed.scroll.scrollLeft;
  const st = ed.scroll.scrollTop;
  const x = HEAD_W + ed.colX[c] - (c < ed.fc ? 0 : sl);
  const y = HEAD_H + ed.rowY[r] - (r < ed.fr ? 0 : st);
  return { x, y, w: colW(c), h: rowH(r) };
}
function rangeBox(rg) {
  const a = cellBox(rg.c1, rg.r1);
  const b = cellBox(rg.c2, rg.r2);
  return { x: a.x, y: a.y, w: b.x + b.w - a.x, h: b.y + b.h - a.y };
}
/** The column at x and the row at y, in the grid's own box. */
function colAt(x) {
  const gx = x - HEAD_W;
  const fw = ed.colX[ed.fc];
  if (gx < fw) return find(ed.colX, Math.max(1, ed.fc), gx);
  return clamp(find(ed.colX, ed.nCols, gx + ed.scroll.scrollLeft), ed.fc, ed.nCols - 1);
}
function rowAt(y) {
  const gy = y - HEAD_H;
  const fh = ed.rowY[ed.fr];
  if (gy < fh) return find(ed.rowY, Math.max(1, ed.fr), gy);
  return clamp(find(ed.rowY, ed.nRows, gy + ed.scroll.scrollTop), ed.fr, ed.nRows - 1);
}
/** Scrolls so a cell can be seen. */
function reveal(c, r) {
  const sc = ed.scroll;
  const vw = sc.clientWidth - HEAD_W - ed.colX[ed.fc];
  const vh = sc.clientHeight - HEAD_H - ed.rowY[ed.fr];
  if (c >= ed.fc) {
    const x = ed.colX[c] - ed.colX[ed.fc];
    if (x < sc.scrollLeft) sc.scrollLeft = x;
    else if (x + colW(c) > sc.scrollLeft + vw) sc.scrollLeft = x + colW(c) - vw + 2;
  }
  if (r >= ed.fr) {
    const y = ed.rowY[r] - ed.rowY[ed.fr];
    if (y < sc.scrollTop) sc.scrollTop = y;
    else if (y + rowH(r) > sc.scrollTop + vh) sc.scrollTop = y + rowH(r) - vh + 2;
  }
}

// ---------- drawing ----------

let frameAsked = 0;
const soon = () => frameAsked || (frameAsked = requestAnimationFrame(() => ((frameAsked = 0), ed && render())));

function render() {
  const sc = ed.scroll;
  const vw = sc.clientWidth;
  const vh = sc.clientHeight;
  const sl = sc.scrollLeft;
  const st = sc.scrollTop;
  ed.view.style.width = `${vw}px`;
  ed.view.style.height = `${vh}px`;
  // Near the end, more rows and columns come.
  if ((st + vh > HEAD_H + ed.rowY[ed.nRows] - 200 && ed.nRows < E.MAX_ROWS) || (sl + vw > HEAD_W + ed.colX[ed.nCols] - 200 && ed.nCols < E.MAX_COLS)) {
    ed.nRows = Math.min(E.MAX_ROWS, ed.nRows + (st + vh > HEAD_H + ed.rowY[ed.nRows] - 200 ? 300 : 0));
    ed.nCols = Math.min(E.MAX_COLS, ed.nCols + (sl + vw > HEAD_W + ed.colX[ed.nCols] - 200 ? 10 : 0));
    layout();
  }
  const { colX, rowY, fr, fc } = ed;
  const fw = colX[fc];
  const fh = rowY[fr];
  const c0 = Math.max(fc, find(colX, ed.nCols, fw + sl));
  const c1 = find(colX, ed.nCols, sl + vw - HEAD_W);
  const r0 = Math.max(fr, find(rowY, ed.nRows, fh + st));
  const r1 = find(rowY, ed.nRows, st + vh - HEAD_H);
  const panes = [
    { el: ed.panes[0], x0: HEAD_W, y0: HEAD_H, w: fw, h: fh, cs: [0, fc - 1], rs: [0, fr - 1], mx: 0, my: 0 },
    { el: ed.panes[1], x0: HEAD_W + fw, y0: HEAD_H, w: vw - HEAD_W - fw, h: fh, cs: [c0, c1], rs: [0, fr - 1], mx: sl, my: 0 },
    { el: ed.panes[2], x0: HEAD_W, y0: HEAD_H + fh, w: fw, h: vh - HEAD_H - fh, cs: [0, fc - 1], rs: [r0, r1], mx: 0, my: st },
    { el: ed.panes[3], x0: HEAD_W + fw, y0: HEAD_H + fh, w: vw - HEAD_W - fw, h: vh - HEAD_H - fh, cs: [c0, c1], rs: [r0, r1], mx: sl, my: st },
  ];
  for (const p of panes) {
    Object.assign(p.el.style, { left: `${p.x0}px`, top: `${p.y0}px`, width: `${Math.max(0, p.w)}px`, height: `${Math.max(0, p.h)}px` });
    p.el.innerHTML = p.w > 0 && p.h > 0 ? paneHtml(p) : "";
  }
  // Column letters and row numbers.
  const heads = [
    { el: ed.heads[0], x0: HEAD_W, w: fw, cs: [0, fc - 1], mx: 0 },
    { el: ed.heads[1], x0: HEAD_W + fw, w: vw - HEAD_W - fw, cs: [c0, c1], mx: sl },
  ];
  const sel = ed.sel;
  const whole = { cols: sel.r1 === 0 && sel.r2 >= ed.nRows - 1, rows: sel.c1 === 0 && sel.c2 >= ed.nCols - 1 };
  for (const p of heads) {
    Object.assign(p.el.style, { left: `${p.x0}px`, top: "0px", width: `${Math.max(0, p.w)}px`, height: `${HEAD_H}px` });
    let html = "";
    for (let c = p.cs[0]; c <= p.cs[1]; c++) {
      const w = colW(c);
      if (!w) continue;
      const on = c >= sel.c1 && c <= sel.c2;
      html += `<div class="hd ${on ? (whole.cols ? "all" : "on") : ""}" style="left:${colX[c] - p.mx - (p.x0 - HEAD_W)}px;width:${w}px">${E.colName(c)}</div>`;
    }
    p.el.innerHTML = html;
  }
  const rheads = [
    { el: ed.rheads[0], y0: HEAD_H, h: fh, rs: [0, fr - 1], my: 0 },
    { el: ed.rheads[1], y0: HEAD_H + fh, h: vh - HEAD_H - fh, rs: [r0, r1], my: st },
  ];
  for (const p of rheads) {
    Object.assign(p.el.style, { left: "0px", top: `${p.y0}px`, width: `${HEAD_W}px`, height: `${Math.max(0, p.h)}px` });
    let html = "";
    for (let r = p.rs[0]; r <= p.rs[1]; r++) {
      const ht = rowH(r);
      if (!ht) continue;
      const on = r >= sel.r1 && r <= sel.r2;
      html += `<div class="hd rh ${on ? (whole.rows ? "all" : "on") : ""}" style="top:${rowY[r] - p.my - (p.y0 - HEAD_H)}px;height:${ht}px">${r + 1}</div>`;
    }
    p.el.innerHTML = html;
  }
  ed.freezeLines.style.cssText = `--fx:${HEAD_W + fw}px;--fy:${HEAD_H + fh}px`;
  ed.freezeLines.className = `freezelines ${fc ? "cols" : ""} ${fr ? "rows" : ""}`;
  placeEditor();
  drawFormulaBar();
  drawStats();
}

function paneHtml(p) {
  const sh = sheet();
  const { colX, rowY, value, look, tab } = ed;
  const ox = p.x0 - HEAD_W + p.mx;
  const oy = p.y0 - HEAD_H + p.my;
  let html = "";
  const drawn = new Set();
  const lastC = p.cs[1];
  const filter = sh.filter;
  const merges = sh.merges ?? [];
  for (let r = p.rs[0]; r <= p.rs[1]; r++) {
    const ht = rowH(r);
    if (!ht) continue;
    for (let c = p.cs[0]; c <= lastC; c++) {
      const w0 = colW(c);
      if (!w0) continue;
      let w = w0;
      let ht2 = ht;
      let x = colX[c] - ox;
      let y = rowY[r] - oy;
      let cc = c;
      let rr = r;
      if (merges.length) {
        const m = merges.find((m) => c >= m.c1 && c <= m.c2 && r >= m.r1 && r <= m.r2);
        if (m) {
          const key = `${m.c1}:${m.r1}`;
          if (drawn.has(key)) continue;
          drawn.add(key);
          (cc = m.c1), (rr = m.r1);
          x = colX[m.c1] - ox;
          y = rowY[m.r1] - oy;
          w = colX[m.c2 + 1] - colX[m.c1];
          ht2 = rowY[m.r2 + 1] - rowY[m.r1];
        }
      }
      const ref = refOf(cc, rr);
      const raw = sh.cells[ref];
      const own = E.styleAt(sh, cc, rr);
      const ruled = look(tab, cc, rr);
      const st = ruled ? { ...own, ...ruled } : own;
      const check = sh.checks.length ? E.checkAt(sh, cc, rr) : null;
      let text = "";
      let v = "";
      let cls = "c";
      if (raw !== undefined) {
        v = value(tab, cc, rr);
        text = value.shown(tab, cc, rr);
        if (typeof v === "number") cls += " num";
        else if (typeof v === "boolean") cls += " bool";
        if (E.isError(v)) cls += " err";
      }
      let css = `left:${x}px;top:${y}px;width:${w}px;height:${ht2}px;`;
      if (st.fill) css += `background:${st.fill};`;
      if (st.color) css += `color:${st.color};`;
      if (st.b) css += "font-weight:700;";
      if (st.i) css += "font-style:italic;";
      if (st.u || st.s) css += `text-decoration:${st.u ? "underline " : ""}${st.s ? "line-through" : ""};`;
      if (st.size) css += `font-size:${st.size}pt;`;
      if (st.font) cls += ` f-${st.font}`;
      if (st.align) cls += ` a-${st.align}`;
      if (st.valign) cls += ` v-${st.valign}`;
      if (st.wrap) cls += " wrap";
      const bc = st.bc || "currentColor";
      const shadows = [];
      if (st.bt) shadows.push(`inset 0 1px 0 ${bc}`);
      if (st.bl) shadows.push(`inset 1px 0 0 ${bc}`);
      if (st.bb) css += `border-bottom-color:${bc};`;
      if (st.br) css += `border-right-color:${bc};`;
      if (shadows.length) css += `box-shadow:${shadows.join(",")};`;
      if (E.isLocked(sh, cc, rr)) cls += " lock";
      if (ed.waiting.has(ref)) cls += " wait";
      // Long text runs on over empty cells to its right, as in other spreadsheets.
      let overflow = 0;
      if (typeof v === "string" && text && !st.wrap && (!st.align || st.align === "left") && cc === c && w === w0) {
        let k = c + 1;
        let room = w;
        while (k <= Math.min(lastC + 20, ed.nCols - 1) && text.length * 7.2 > room - 8 && sh.cells[refOf(k, r)] === undefined && !merges.some((m) => k >= m.c1 && k <= m.c2 && r >= m.r1 && r <= m.r2)) room += colW(k++);
        if (room > w) (overflow = room - 8), (cls += " over");
      }
      let inner = overflow ? `<span class="ov" style="width:${overflow}px">${esc(text)}</span>` : esc(text);
      if (check?.kind === "checkbox") cls += " bool";
      if (check?.kind === "checkbox") inner = `<span class="cb" data-cb="${cc},${rr}" role="checkbox" aria-checked="${v === true}">${v === true ? "☑" : "☐"}</span>`;
      if (filter && rr === filter.range.r1 && cc >= filter.range.c1 && cc <= filter.range.c2) inner += `<b class="fb ${filter.hide?.[cc - filter.range.c1]?.length ? "on" : ""}" data-fc="${cc}" title="Filter this column">▾</b>`;
      const note = sh.notes[ref];
      if (note) inner += '<i class="nt"></i>';
      html += `<div class="${cls}" style="${css}"${note ? ` title="${esc(note)}"` : E.isError(v) ? ` title="${esc(errorWords(v.code))}"` : ""}>${inner}</div>`;
    }
  }
  // The selection, the cell being changed, cells copied and the fill handle.
  const sel = ed.sel;
  const box = (rg) => ({ x: colX[rg.c1] - ox, y: rowY[rg.r1] - oy, w: colX[rg.c2 + 1] - colX[rg.c1], h: rowY[rg.r2 + 1] - rowY[rg.r1] });
  const m = E.mergeAt(sh, ed.active.col, ed.active.row) ?? one(ed.active.col, ed.active.row);
  const vis = (x) => x.x < p.w && x.x + x.w > 0 && x.y < p.h && x.y + x.h > 0;
  const b = box(sel);
  if (area(sel) > 1 && vis(b)) html += `<div class="selbox" style="left:${b.x}px;top:${b.y}px;width:${b.w}px;height:${b.h}px"></div>`;
  const a = box(m);
  if (vis(a)) html += `<div class="activebox" style="left:${a.x - 1}px;top:${a.y - 1}px;width:${a.w + 1}px;height:${a.h + 1}px"></div>`;
  if (!ed.editing && vis({ x: b.x + b.w - 4, y: b.y + b.h - 4, w: 7, h: 7 })) html += `<div class="fillh" data-fill="1" title="Drag to fill" style="left:${b.x + b.w - 4}px;top:${b.y + b.h - 4}px"></div>`;
  const check = E.checkAt(sh, ed.active.col, ed.active.row);
  if (check?.kind === "list" && !ed.editing && vis(a)) html += `<button class="listbtn" data-list="1" tabindex="-1" aria-label="Choose from the list" style="left:${a.x + a.w - 18}px;top:${a.y + (a.h - 18) / 2}px">▾</button>`;
  if (ed.clip && ed.clip.tab === tab) {
    const k = box(ed.clip.range);
    html += `<div class="clipbox" style="left:${k.x}px;top:${k.y}px;width:${k.w}px;height:${k.h}px"></div>`;
  }
  if (ed.drag?.kind === "fill" && ed.drag.to) {
    const f = box(ed.drag.to);
    html += `<div class="fillbox" style="left:${f.x}px;top:${f.y}px;width:${f.w}px;height:${f.h}px"></div>`;
  }
  if (ed.editing?.point) {
    const f = box(ed.editing.point.range);
    html += `<div class="pointbox" style="left:${f.x}px;top:${f.y}px;width:${f.w}px;height:${f.h}px"></div>`;
  }
  return html;
}
const ERROR_WORDS = { "#DIV/0!": "Divides by zero.", "#REF!": "Points at a cell that is no longer there.", "#NAME?": "Uses a name or function this sheet does not know.", "#VALUE!": "Uses text where a number is needed.", "#N/A": "The value was not found.", "#NUM!": "The number is out of range.", "#CYCLE!": "The formula depends on itself.", "#NULL!": "The ranges do not meet." };
const errorWords = (code) => ERROR_WORDS[code] ?? "The formula could not be worked out.";

// ---------- the selection ----------

function setSel(rg, active = { col: rg.c1, row: rg.r1 }) {
  const c2 = Math.min(rg.c2, E.MAX_COLS - 1);
  const r2 = Math.min(rg.r2, E.MAX_ROWS - 1);
  ed.sel = { c1: Math.max(0, rg.c1), r1: Math.max(0, rg.r1), c2, r2 };
  ed.active = { col: clamp(active.col, 0, E.MAX_COLS - 1), row: clamp(active.row, 0, E.MAX_ROWS - 1) };
}
/** Merged blocks are selected whole. */
function grow(rg) {
  const out = { ...rg };
  for (let again = true; again; ) {
    again = false;
    for (const m of sheet().merges ?? [])
      if (overlaps(m, out) && !(m.c1 >= out.c1 && m.c2 <= out.c2 && m.r1 >= out.r1 && m.r2 <= out.r2)) {
        Object.assign(out, { c1: Math.min(out.c1, m.c1), r1: Math.min(out.r1, m.r1), c2: Math.max(out.c2, m.c2), r2: Math.max(out.r2, m.r2) });
        again = true;
      }
  }
  return out;
}
function select(col, row, extend = false) {
  if (extend) {
    ed.focusEnd = { col, row };
    setSel(grow(norm(ed.anchor, { col, row })), ed.active);
  } else {
    const m = E.mergeAt(sheet(), col, row);
    ed.anchor = { col, row };
    ed.focusEnd = { col, row };
    setSel(m ?? one(col, row), { col: m ? m.c1 : col, row: m ? m.r1 : row });
  }
  if (ed.sel.r2 >= ed.nRows - 5 || ed.sel.c2 >= ed.nCols - 3) layout();
  reveal(extend ? col : ed.active.col, extend ? row : ed.active.row);
  render();
  if (ed.panel === "format") drawPanel();
}
const nextVisible = (c, r, dc, dr) => {
  let [x, y] = [c + dc, r + dr];
  while (x > 0 && x < E.MAX_COLS - 1 && dc && !colW(x)) x += dc;
  while (y > 0 && y < E.MAX_ROWS - 1 && dr && !rowH(y)) y += dr;
  return [clamp(x, 0, E.MAX_COLS - 1), clamp(y, 0, E.MAX_ROWS - 1)];
};
/** Moves the cell being worked on; with extend, stretches the selection instead. */
function move(dc, dr, extend = false, jump = false) {
  const from = extend ? ed.focusEnd ?? ed.active : ed.active;
  let c = from.col;
  let r = from.row;
  if (!extend) {
    const m = E.mergeAt(sheet(), c, r);
    if (m && dc > 0) c = m.c2;
    if (m && dr > 0) r = m.r2;
  }
  if (jump) [c, r] = edge(c, r, dc, dr);
  else [c, r] = nextVisible(c, r, dc, dr);
  select(c, r, extend);
}
/** Where Ctrl and an arrow lands: the end of the run of filled cells, or the next filled cell. */
function edge(c, r, dc, dr) {
  const cells = sheet().cells;
  const filled = (x, y) => cells[refOf(x, y)] !== undefined;
  const used = E.extent(sheet());
  const maxC = Math.max(used.cols, 0);
  const maxR = Math.max(used.rows, 0);
  const inside = (x, y) => x >= 0 && y >= 0 && x <= (dc > 0 ? maxC : E.MAX_COLS - 1) && y <= (dr > 0 ? maxR : E.MAX_ROWS - 1);
  let [x, y] = [c, r];
  if (filled(x, y) && inside(x + dc, y + dr) && filled(x + dc, y + dr)) {
    while (inside(x + dc, y + dr) && filled(x + dc, y + dr)) (x += dc), (y += dr);
    return [x, y];
  }
  (x += dc), (y += dr);
  while (inside(x, y) && !filled(x, y)) (x += dc), (y += dr);
  if (!inside(x, y)) return [dc ? (dc < 0 ? 0 : Math.max(c, maxC)) : c, dr ? (dr < 0 ? 0 : Math.max(r, maxR)) : r];
  return [x, y];
}
/** The block of filled cells around the active cell, for sorting, filtering and charts. */
function region() {
  if (area(ed.sel) > 1) return { ...ed.sel };
  const cells = sheet().cells;
  const filled = (x, y) => x >= 0 && y >= 0 && cells[refOf(x, y)] !== undefined;
  const g = one(ed.active.col, ed.active.row);
  for (let again = true; again; ) {
    again = false;
    const rowHas = (y) => Array.from({ length: g.c2 - g.c1 + 3 }, (_, i) => g.c1 - 1 + i).some((x) => filled(x, y));
    const colHas = (x) => Array.from({ length: g.r2 - g.r1 + 3 }, (_, i) => g.r1 - 1 + i).some((y) => filled(x, y));
    if (g.r1 > 0 && rowHas(g.r1 - 1)) (g.r1--, (again = true));
    if (g.r2 < E.MAX_ROWS - 1 && rowHas(g.r2 + 1)) (g.r2++, (again = true));
    if (g.c1 > 0 && colHas(g.c1 - 1)) (g.c1--, (again = true));
    if (g.c2 < E.MAX_COLS - 1 && colHas(g.c2 + 1)) (g.c2++, (again = true));
  }
  return g;
}
/** Each filled cell in a range (fast for whole columns: it only looks at cells that hold something). */
function filledIn(rg, sh = sheet()) {
  const out = [];
  for (const ref of Object.keys(sh.cells)) {
    const p = E.parseRef(ref);
    if (p && p.col >= rg.c1 && p.col <= rg.c2 && p.row >= rg.r1 && p.row <= rg.r2) out.push([p.col, p.row, ref]);
  }
  return out;
}

// ---------- typing into a cell ----------

function startEdit(text = null, typed = false, inBar = false) {
  if (ed.editing) return;
  const { col, row } = ed.active;
  const raw = sheet().cells[refOf(col, row)] ?? "";
  const check = E.checkAt(sheet(), col, row);
  if (check?.kind === "checkbox" && text === null) return toggleBox(col, row);
  ed.editing = { col, row, typed, inBar, start: raw, point: null };
  const input = inBar ? ed.bar : ed.editor;
  ed.editing.input = input;
  const shown = text === null ? editText(raw) : text;
  ed.editor.value = shown;
  ed.bar.value = shown;
  if (!inBar) {
    ed.editor.hidden = false;
    placeEditor();
    ed.editor.focus({ preventScroll: true });
    ed.editor.setSelectionRange(shown.length, shown.length);
  }
  autosize();
  render();
  hints();
}
/** What is put in the box to change a cell: dates as dates, percentages as percentages, as they were typed. */
function editText(raw) {
  return String(raw);
}
function placeEditor() {
  if (!ed?.editing || ed.editing.inBar) return ed && (ed.editor.hidden = true);
  const { col, row } = ed.editing;
  const m = E.mergeAt(sheet(), col, row);
  const b = m ? rangeBox(m) : cellBox(col, row);
  const st = E.styleAt(sheet(), col, row);
  Object.assign(ed.editor.style, { left: `${b.x}px`, top: `${b.y}px`, minWidth: `${b.w}px`, minHeight: `${b.h}px`, fontWeight: st.b ? "700" : "", fontStyle: st.i ? "italic" : "", fontSize: st.size ? `${st.size}pt` : "", background: st.fill || "" });
  ed.editor.hidden = false;
}
function autosize() {
  const t = ed.editor;
  t.style.width = "0px";
  t.style.height = "0px";
  t.style.width = `${Math.min(ed.scroll.clientWidth - 20, t.scrollWidth + 4)}px`;
  t.style.height = `${t.scrollHeight}px`;
}
function stopEdit() {
  ed.editing = null;
  ed.editor.hidden = true;
  ed.hint.hidden = true;
  ed.auto.hidden = true;
}
/** Saves what was typed and moves on. Gives false when a check on the cell refuses it. */
function commitEdit(dc, dr) {
  const e = ed.editing;
  if (!e) return true;
  let raw = e.input.value;
  // An unfinished formula gets its closing brackets.
  if (raw.startsWith("=")) {
    const open = (raw.replace(/"[^"]*"/g, "").match(/\(/g) ?? []).length - (raw.replace(/"[^"]*"/g, "").match(/\)/g) ?? []).length;
    if (open > 0 && open < 10) raw += ")".repeat(open);
  }
  const why = E.refuse(E.checkAt(sheet(), e.col, e.row), raw.trim());
  if (why) {
    banner(why);
    e.input.focus();
    return false;
  }
  stopEdit();
  if (raw.trim() !== String(e.start).trim()) setCells([[e.col, e.row, raw]]);
  if (dc || dr) move(dc, dr);
  else render();
  focusGrid();
  return true;
}
function cancelEdit() {
  stopEdit();
  render();
  focusGrid();
}
function focusGrid() {
  if (!ed) return;
  const k = ed.keys;
  const b = cellBox(ed.active.col, ed.active.row);
  k.style.left = `${b.x}px`;
  k.style.top = `${b.y}px`;
  k.value = "-";
  k.focus({ preventScroll: true });
  k.select();
}
function toggleBox(c, r) {
  const v = ed.value(ed.tab, c, r);
  setCells([[c, r, v === true ? "FALSE" : "TRUE"]]);
}

// Pointing at cells while typing a formula puts their address in it.
const POINT_AFTER = /[=(,+\-*/^&<>:;]\s*$/;
function canPoint() {
  const e = ed.editing;
  if (!e || !e.input.value.startsWith("=")) return false;
  const i = e.input.selectionStart;
  if (e.point && i === e.point.end) return true;
  return POINT_AFTER.test(e.input.value.slice(0, i));
}
function pointAt(rg) {
  const e = ed.editing;
  const input = e.input;
  const text = area(rg) > 1 ? E.rangeName(rg) : refOf(rg.c1, rg.r1);
  const at = e.point ? e.point.start : input.selectionStart;
  const end = e.point ? e.point.end : input.selectionEnd;
  input.value = input.value.slice(0, at) + text + input.value.slice(end);
  e.point = { start: at, end: at + text.length, range: rg };
  input.setSelectionRange(at + text.length, at + text.length);
  (input === ed.editor ? ed.bar : ed.editor).value = input.value;
  autosize();
  render();
}

// The list of functions as a formula is typed, and what the one being typed takes.
function hints() {
  const e = ed.editing;
  if (!e) return;
  const input = e.input;
  const text = input.value;
  const i = input.selectionStart;
  const before = text.slice(0, i);
  ed.auto.hidden = true;
  ed.hint.hidden = true;
  if (!text.startsWith("=")) return;
  const word = /(?:^=|[=(,+\-*/^&<>:; ])([A-Za-z][A-Za-z0-9.]*)$/.exec(before);
  if (word && word[1].length >= 1 && !/^[A-Za-z]{1,2}\d/.test(word[1])) {
    const w = word[1].toUpperCase();
    const list = E.FUNCTION_NAMES.filter((n) => n.startsWith(w)).slice(0, 8);
    if (list.length && !(list.length === 1 && list[0] === w)) {
      e.choices = list;
      e.pick = 0;
      e.word = word[1];
      drawAuto();
      return;
    }
  }
  // Which function the caret is inside.
  let depth = 0;
  for (let k = before.length - 1; k >= 0; k--) {
    const ch = before[k];
    if (ch === ")") depth++;
    else if (ch === "(") {
      if (depth === 0) {
        const name = /([A-Za-z][A-Za-z0-9.]*)$/.exec(before.slice(0, k))?.[1]?.toUpperCase();
        if (name && E.FUNCTION_HELP[name]) {
          fill(ed.hint, h("b", {}, name), " ", E.FUNCTION_HELP[name].replace(new RegExp(`^${name.replace(".", "\\.")}`), ""));
          placeBelow(ed.hint);
          ed.hint.hidden = false;
        }
        return;
      }
      depth--;
    }
  }
}
function drawAuto() {
  const e = ed.editing;
  fill(
    ed.auto,
    e.choices.map((n, i) =>
      h(
        "div",
        { class: `autoitem ${i === e.pick ? "on" : ""}`, role: "option", "aria-selected": String(i === e.pick), onmousedown: (ev) => (ev.preventDefault(), pickAuto(i)) },
        h("b", {}, n),
        h("span", { class: "note small" }, E.FUNCTION_HELP[n] ?? ""),
      ),
    ),
  );
  placeBelow(ed.auto);
  ed.auto.hidden = false;
}
function placeBelow(el) {
  const e = ed.editing;
  if (e.inBar) {
    const r = ed.bar.getBoundingClientRect();
    const g = ed.view.getBoundingClientRect();
    Object.assign(el.style, { left: `${r.left - g.left}px`, top: "4px" });
  } else {
    const b = cellBox(e.col, e.row);
    Object.assign(el.style, { left: `${b.x}px`, top: `${b.y + Math.max(b.h, ed.editor.offsetHeight) + 2}px` });
  }
}
function pickAuto(i) {
  const e = ed.editing;
  const input = e.input;
  const name = e.choices[i];
  const at = input.selectionStart - e.word.length;
  const rest = input.value.slice(input.selectionStart);
  const add = rest.startsWith("(") ? name : `${name}(`;
  input.value = input.value.slice(0, at) + add + rest;
  input.setSelectionRange(at + add.length + (rest.startsWith("(") ? 1 : 0), at + add.length + (rest.startsWith("(") ? 1 : 0));
  (input === ed.editor ? ed.bar : ed.editor).value = input.value;
  e.point = null;
  autosize();
  hints();
}
function editKeys(e) {
  const ev = ed.editing;
  if (!ev) return;
  if (!ed.auto.hidden && ev.choices) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      ev.pick = (ev.pick + (e.key === "ArrowDown" ? 1 : -1) + ev.choices.length) % ev.choices.length;
      return drawAuto();
    }
    if (e.key === "Tab" || (e.key === "Enter" && !e.altKey)) return e.preventDefault(), pickAuto(ev.pick);
    if (e.key === "Escape") return e.preventDefault(), (ed.auto.hidden = true);
  }
  if (e.key === "Enter" && (e.altKey || e.ctrlKey && !isMac)) {
    // A new line inside the cell.
    e.preventDefault();
    const t = ev.input;
    const i = t.selectionStart;
    t.value = `${t.value.slice(0, i)}\n${t.value.slice(t.selectionEnd)}`;
    t.setSelectionRange(i + 1, i + 1);
    return autosize();
  }
  if (e.key === "Enter") return e.preventDefault(), commitEdit(0, e.shiftKey ? -1 : 1);
  if (e.key === "Tab") return e.preventDefault(), commitEdit(e.shiftKey ? -1 : 1, 0);
  if (e.key === "Escape") return e.preventDefault(), cancelEdit();
  // Typed straight into a cell, the arrows move on, unless they would point at a cell for a formula.
  if (ev.typed && !ev.inBar && ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key) && !ev.input.value.startsWith("=")) {
    e.preventDefault();
    return commitEdit(e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0, e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0);
  }
  if (e.key === "F4" && ev.input.value.startsWith("=")) return e.preventDefault(), cycleDollar(ev.input);
}
/** F4 goes round A1, $A$1, A$1 and $A1 for the address at the caret. */
function cycleDollar(input) {
  const t = input.value;
  const i = input.selectionStart;
  const re = /\$?[A-Za-z]{1,2}\$?\d{1,5}/g;
  for (const m of t.matchAll(re)) {
    if (i < m.index || i > m.index + m[0].length) continue;
    const p = /^(\$?)([A-Za-z]{1,2})(\$?)(\d+)$/.exec(m[0]);
    const state = `${p[1]}${p[3]}`;
    const next = { "": ["$", "$"], $$: ["", "$"], $: p[1] ? ["", ""] : ["$", ""] }[state] ?? ["", ""];
    const out = `${next[0]}${p[2]}${next[1]}${p[4]}`;
    input.value = t.slice(0, m.index) + out + t.slice(m.index + m[0].length);
    input.setSelectionRange(m.index + out.length, m.index + out.length);
    (input === ed.editor ? ed.bar : ed.editor).value = input.value;
    return;
  }
}

// ---------- the mouse ----------

function where(e) {
  const g = ed.view.getBoundingClientRect();
  const x = e.clientX - g.left;
  const y = e.clientY - g.top;
  if (x < HEAD_W && y < HEAD_H) return { kind: "corner" };
  if (y < HEAD_H) {
    const c = colAt(x);
    const b = cellBox(c, 0);
    if (x > b.x + b.w - 5) return { kind: "colsize", c };
    if (x < b.x + 4 && c > 0) return { kind: "colsize", c: nextVisible(c, 0, -1, 0)[0] };
    return { kind: "col", c };
  }
  if (x < HEAD_W) {
    const r = rowAt(y);
    const b = cellBox(0, r);
    if (y > b.y + b.h - 4) return { kind: "rowsize", r };
    if (y < b.y + 3 && r > 0) return { kind: "rowsize", r: nextVisible(0, r, 0, -1)[1] };
    return { kind: "row", r };
  }
  return { kind: "cell", c: colAt(x), r: rowAt(y) };
}
function down(e) {
  if (e.button !== 0 && e.button !== 2) return;
  closeMenu();
  const t = e.target;
  if (t.dataset?.fc) return e.preventDefault(), filterMenu(Number(t.dataset.fc), t);
  if (t.dataset?.list) return e.preventDefault(), listMenu(t);
  const at = where(e);
  if (e.button === 2) {
    // A right click inside the selection keeps it.
    if (at.kind === "cell" && !(at.c >= ed.sel.c1 && at.c <= ed.sel.c2 && at.r >= ed.sel.r1 && at.r <= ed.sel.r2)) select(at.c, at.r);
    if (at.kind === "col" && !(at.c >= ed.sel.c1 && at.c <= ed.sel.c2 && ed.sel.r2 >= ed.nRows - 1)) selectCols(at.c, at.c);
    if (at.kind === "row" && !(at.r >= ed.sel.r1 && at.r <= ed.sel.r2 && ed.sel.c2 >= ed.nCols - 1)) selectRows(at.r, at.r);
    return;
  }
  e.preventDefault();
  if (ed.editing && at.kind === "cell" && canPoint()) {
    ed.drag = { kind: "point", from: { col: at.c, row: at.r } };
    pointAt(one(at.c, at.r));
    return;
  }
  if (ed.editing && !commitEdit(0, 0)) return;
  if (t.dataset?.fill) {
    ed.drag = { kind: "fill", to: null };
    return;
  }
  if (t.dataset?.cb) {
    const [c, r] = t.dataset.cb.split(",").map(Number);
    select(c, r);
    toggleBox(c, r);
    return focusGrid();
  }
  if (at.kind === "corner") return selectAll(), focusGrid();
  if (at.kind === "colsize") return (ed.drag = { kind: "colsize", c: at.c, x: e.clientX, w: colW(at.c) });
  if (at.kind === "rowsize") return (ed.drag = { kind: "rowsize", r: at.r, y: e.clientY, h: rowH(at.r) });
  if (at.kind === "col") {
    if (e.shiftKey) selectCols(Math.min(ed.anchor.col, at.c), Math.max(ed.anchor.col, at.c), true);
    else selectCols(at.c, at.c);
    ed.drag = { kind: "col", from: at.c };
  } else if (at.kind === "row") {
    if (e.shiftKey) selectRows(Math.min(ed.anchor.row, at.r), Math.max(ed.anchor.row, at.r), true);
    else selectRows(at.r, at.r);
    ed.drag = { kind: "row", from: at.r };
  } else {
    select(at.c, at.r, e.shiftKey);
    ed.drag = { kind: "sel" };
  }
  focusGrid();
}
function dragMove(e) {
  const d = ed?.drag;
  if (!d) return;
  const g = ed.view.getBoundingClientRect();
  // Past the edge, the grid scrolls along.
  if (["sel", "fill", "point", "col", "row"].includes(d.kind)) {
    const sx = e.clientX > g.right - 10 ? 20 : e.clientX < g.left + HEAD_W ? -20 : 0;
    const sy = e.clientY > g.bottom - 10 ? 20 : e.clientY < g.top + HEAD_H ? -20 : 0;
    if (sx || sy) ed.scroll.scrollBy(sx, sy);
  }
  const x = clamp(e.clientX - g.left, HEAD_W + 1, g.width - 2);
  const y = clamp(e.clientY - g.top, HEAD_H + 1, g.height - 2);
  const c = colAt(x);
  const r = rowAt(y);
  if (d.kind === "sel") {
    if (ed.focusEnd?.col !== c || ed.focusEnd?.row !== r) select(c, r, true);
  } else if (d.kind === "col") selectCols(Math.min(d.from, c), Math.max(d.from, c), true);
  else if (d.kind === "row") selectRows(Math.min(d.from, r), Math.max(d.from, r), true);
  else if (d.kind === "point") pointAt(norm(d.from, { col: c, row: r }));
  else if (d.kind === "fill") {
    const s = ed.sel;
    const dn = r - s.r2;
    const up = s.r1 - r;
    const rt = c - s.c2;
    const lf = s.c1 - c;
    const most = Math.max(dn, up, rt, lf);
    d.dir = most <= 0 ? null : most === dn ? "down" : most === up ? "up" : most === rt ? "right" : "left";
    d.to = !d.dir ? null : d.dir === "down" ? { ...s, r2: r } : d.dir === "up" ? { ...s, r1: r } : d.dir === "right" ? { ...s, c2: c } : { ...s, c1: c };
    soon();
  } else if (d.kind === "colsize") {
    const w = Math.round(clamp(d.w + e.clientX - d.x, 8, 1000));
    sheet().cols[d.c] = w;
    layout();
    soon();
  } else if (d.kind === "rowsize") {
    const ht = Math.round(clamp(d.h + e.clientY - d.y, 8, 1000));
    sheet().rows[d.r] = ht;
    layout();
    soon();
  }
}
function dragEnd() {
  const d = ed?.drag;
  if (!d) return;
  ed.drag = null;
  if (ed.painter && (d.kind === "sel" || d.kind === "col" || d.kind === "row")) return paintSel();
  if (d.kind === "fill" && d.to) {
    const n = d.dir === "down" ? d.to.r2 - ed.sel.r2 : d.dir === "up" ? ed.sel.r1 - d.to.r1 : d.dir === "right" ? d.to.c2 - ed.sel.c2 : ed.sel.c1 - d.to.c1;
    fillCells(d.dir, n);
  } else if (d.kind === "colsize" || d.kind === "rowsize") {
    const now = d.kind === "colsize" ? sheet().cols[d.c] : sheet().rows[d.r];
    // Put the old size back for a moment, so undo brings it back.
    if (d.kind === "colsize") sheet().cols[d.c] = d.w;
    else sheet().rows[d.r] = d.h;
    before();
    const many = d.kind === "colsize" ? (ed.sel.r1 === 0 && ed.sel.r2 >= ed.nRows - 1 && d.c >= ed.sel.c1 && d.c <= ed.sel.c2 ? [ed.sel.c1, ed.sel.c2] : [d.c, d.c]) : ed.sel.c1 === 0 && ed.sel.c2 >= ed.nCols - 1 && d.r >= ed.sel.r1 && d.r <= ed.sel.r2 ? [ed.sel.r1, ed.sel.r2] : [d.r, d.r];
    for (let i = many[0]; i <= many[1]; i++) (d.kind === "colsize" ? sheet().cols : sheet().rows)[i] = now;
    changed(true);
  } else if (d.kind === "point") ed.editing?.input.focus();
  else render();
}
function dblclick(e) {
  const at = where(e);
  if (e.target.dataset?.fill) return fillDownToNeighbour();
  if (at.kind === "colsize") return fitColumns(at.c);
  if (at.kind === "rowsize") {
    before();
    delete sheet().rows[at.r];
    return changed(true);
  }
  if (at.kind === "cell" && !ed.editing) {
    select(at.c, at.r);
    startEdit();
  }
}
function selectCols(a, b, keep = false) {
  if (!keep) ed.anchor = { col: a, row: 0 };
  setSel({ c1: a, c2: b, r1: 0, r2: E.MAX_ROWS - 1 }, keep ? ed.active : { col: a, row: ed.rowY ? find(ed.rowY, ed.nRows, ed.rowY[ed.fr] + ed.scroll.scrollTop) : 0 });
  if (!keep) ed.active = { col: a, row: 0 };
  render();
}
function selectRows(a, b, keep = false) {
  if (!keep) ed.anchor = { col: 0, row: a };
  setSel({ c1: 0, c2: E.MAX_COLS - 1, r1: a, r2: b }, keep ? ed.active : { col: 0, row: a });
  render();
}
function selectAll() {
  ed.anchor = { col: 0, row: 0 };
  setSel({ c1: 0, r1: 0, c2: E.MAX_COLS - 1, r2: E.MAX_ROWS - 1 }, { col: 0, row: 0 });
  render();
}
/** Widens columns to fit what is in them. */
function fitColumns(c) {
  const cols = ed.sel.r1 === 0 && ed.sel.r2 >= ed.nRows - 1 && c >= ed.sel.c1 && c <= ed.sel.c2 ? [ed.sel.c1, ed.sel.c2] : [c, c];
  const ctx = (fitColumns.ctx ??= document.createElement("canvas").getContext("2d"));
  before();
  for (let k = cols[0]; k <= cols[1]; k++) {
    let most = 24;
    for (const [col, row] of filledIn({ c1: k, c2: k, r1: 0, r2: E.MAX_ROWS - 1 }).slice(0, 3000)) {
      const st = E.styleAt(sheet(), col, row);
      ctx.font = `${st.b ? "700 " : ""}${st.size ? `${st.size}pt` : "13px"} ${st.font === "mono" ? "monospace" : st.font === "serif" ? "serif" : "sans-serif"}`;
      for (const line of ed.value.shown(ed.tab, col, row).split("\n")) most = Math.max(most, ctx.measureText(line).width);
    }
    sheet().cols[k] = Math.round(clamp(most + 14, 30, 600));
  }
  changed(true);
}

// ---------- the keyboard ----------

function gridKeys(e) {
  if (ed.editing) return;
  const k = e.key;
  const m = mod(e);
  if (m && !e.altKey) {
    const low = k.toLowerCase();
    if (low === "z") return e.preventDefault(), undo(!e.shiftKey);
    if (low === "y") return e.preventDefault(), undo(false);
    if (low === "a") return e.preventDefault(), selectAll();
    if (low === "b") return e.preventDefault(), toggleStyle("b");
    if (low === "i") return e.preventDefault(), toggleStyle("i");
    if (low === "u") return e.preventDefault(), toggleStyle("u");
    if (low === "5" && !isMac) return e.preventDefault(), toggleStyle("s");
    if (low === "f") return e.preventDefault(), openPanel("find");
    if (low === "h") return e.preventDefault(), openPanel("find", true);
    if (low === "s") return e.preventDefault(), save(), talqava.ui.toast("Saved.");
    if (low === "p") return e.preventDefault(), printSheet();
    if (low === "d") return e.preventDefault(), area(ed.sel) > 1 && fillFromEdge("down");
    if (low === "r") return e.preventDefault(), area(ed.sel) > 1 && fillFromEdge("right");
    if (k === ";") return e.preventDefault(), setCells([[ed.active.col, ed.active.row, today()]]);
    if (k === ":" || (k === ";" && e.shiftKey)) return e.preventDefault(), setCells([[ed.active.col, ed.active.row, now()]]);
    if (k === "Home") return e.preventDefault(), select(0, 0, e.shiftKey);
    if (k === "End") {
      const u = E.extent(sheet());
      return e.preventDefault(), select(Math.max(0, u.cols), Math.max(0, u.rows), e.shiftKey);
    }
    if (k === "PageDown" || k === "PageUp") return e.preventDefault(), switchTab(k === "PageDown" ? 1 : -1);
    if (k === "Enter") return e.preventDefault(), fillSelectionWith();
    const arrows = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[k];
    if (arrows) return e.preventDefault(), move(arrows[0], arrows[1], e.shiftKey, true);
    if (k === " " && e.shiftKey) return; // leave to the browser
    if (k === " ") return e.preventDefault(), selectCols(ed.sel.c1, ed.sel.c2, false);
    if (low === "k") return e.preventDefault(), editNote();
    if (low === "v" && e.shiftKey) ed.valuesOnly = true;
    return; // copy, cut and paste come as their own events
  }
  if (k === " " && e.shiftKey) return e.preventDefault(), selectRows(ed.sel.r1, ed.sel.r2);
  if (e.altKey && k === "ArrowDown") {
    const check = E.checkAt(sheet(), ed.active.col, ed.active.row);
    if (check?.kind === "list") return e.preventDefault(), listMenu(ed.view.querySelector("[data-list]") ?? ed.view);
  }
  if (e.altKey && k === "Enter") return;
  switch (k) {
    case "ArrowUp":
    case "ArrowDown":
    case "ArrowLeft":
    case "ArrowRight": {
      e.preventDefault();
      const [dc, dr] = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[k];
      return move(dc, dr, e.shiftKey);
    }
    case "Enter":
      e.preventDefault();
      if (area(ed.sel) > 1) return stepInSelection(e.shiftKey ? -1 : 1, true);
      return move(0, e.shiftKey ? -1 : 1);
    case "Tab":
      e.preventDefault();
      if (area(ed.sel) > 1) return stepInSelection(e.shiftKey ? -1 : 1, false);
      return move(e.shiftKey ? -1 : 1, 0);
    case "Home":
      e.preventDefault();
      return select(0, ed.active.row, e.shiftKey);
    case "End":
      e.preventDefault();
      return select(Math.max(0, E.extent(sheet()).cols), ed.active.row, e.shiftKey);
    case "PageDown":
    case "PageUp": {
      e.preventDefault();
      const rows = Math.max(1, Math.floor((ed.scroll.clientHeight - HEAD_H) / ROW_H) - 1);
      ed.scroll.scrollTop += (k === "PageDown" ? 1 : -1) * rows * ROW_H;
      return move(0, (k === "PageDown" ? 1 : -1) * rows, e.shiftKey);
    }
    case "Delete":
    case "Backspace":
      e.preventDefault();
      return clearContents();
    case "F2":
      e.preventDefault();
      return startEdit();
    case "Escape":
      if (ed.painter) return stopPainter();
      if (ed.clip) (ed.clip = null), render();
      return;
    case " ":
      if (E.checkAt(sheet(), ed.active.col, ed.active.row)?.kind === "checkbox") return e.preventDefault(), toggleBox(ed.active.col, ed.active.row);
  }
  if (k.length === 1 && !e.altKey && !e.ctrlKey && !e.metaKey) {
    e.preventDefault();
    startEdit(k, true);
  }
}
/** Enter and Tab inside a selection go from cell to cell within it. */
function stepInSelection(dir, down) {
  const s = ed.sel;
  let { col, row } = ed.active;
  if (down) {
    row += dir;
    if (row > s.r2) (row = s.r1), (col = col + 1 > s.c2 ? s.c1 : col + 1);
    if (row < s.r1) (row = s.r2), (col = col - 1 < s.c1 ? s.c2 : col - 1);
  } else {
    col += dir;
    if (col > s.c2) (col = s.c1), (row = row + 1 > s.r2 ? s.r1 : row + 1);
    if (col < s.c1) (col = s.c2), (row = row - 1 < s.r1 ? s.r2 : row - 1);
  }
  ed.active = { col, row };
  reveal(col, row);
  render();
}
const today = () => ((d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`)(new Date());
const now = () => ((d) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`)(new Date());

// ---------- copy, cut and paste ----------

function copy(e, cut) {
  if (!ed || ed.editing || document.activeElement !== ed.keys) return;
  e.preventDefault();
  const rg = clipRange();
  const sh = sheet();
  const rows = [];
  const raws = [];
  const html = [];
  for (let r = rg.r1; r <= rg.r2; r++) {
    if (ed.hiddenR.has(r) && !cut) continue;
    const line = [];
    const rawLine = [];
    const cells = [];
    for (let c = rg.c1; c <= rg.c2; c++) {
      const shown = sh.cells[refOf(c, r)] === undefined ? "" : ed.value.shown(ed.tab, c, r);
      line.push(/[\t\n"]/.test(shown) ? `"${shown.replace(/"/g, '""')}"` : shown);
      rawLine.push({ raw: sh.cells[refOf(c, r)], style: E.styleAt(sh, c, r), format: E.formatOf(sh, c, r), c, r });
      cells.push(`<td>${esc(shown)}</td>`);
    }
    rows.push(line.join("\t"));
    raws.push(rawLine);
    html.push(`<tr>${cells.join("")}</tr>`);
  }
  const tsv = rows.join("\n");
  e.clipboardData.setData("text/plain", tsv);
  e.clipboardData.setData("text/html", `<table>${html.join("")}</table>`);
  ed.clip = { tsv, tab: ed.tab, sheet: sh.name, range: rg, raws, cut };
  render();
  talqava.ui.toast(cut ? "Cut. Paste where it should go." : `Copied ${count(area(rg), "cell", "cells")}.`);
}
/** Whole rows or columns are copied only as far as anything is in them. */
function clipRange() {
  const rg = { ...ed.sel };
  const used = E.extent(sheet());
  if (rg.r2 - rg.r1 > 2000) rg.r2 = Math.max(rg.r1, used.rows);
  if (rg.c2 - rg.c1 > 60) rg.c2 = Math.max(rg.c1, used.cols);
  return rg;
}
function paste(e) {
  if (!ed || ed.editing || document.activeElement !== ed.keys) return;
  e.preventDefault();
  const text = e.clipboardData.getData("text/plain");
  // Ctrl+Shift+V pastes only what the cells show: no formulas, no looks.
  if (ed.valuesOnly) return (ed.valuesOnly = false), pasteValues(text);
  const sh = sheet();
  const at = { col: ed.sel.c1, row: ed.sel.r1 };
  const list = [];
  before();
  if (ed.clip && text.replace(/\r/g, "") === ed.clip.tsv.replace(/\r/g, "")) {
    // From this sheet: formulas move with the cells, and the looks come too.
    const clip = ed.clip;
    const hgt = clip.raws.length;
    const wid = clip.raws[0]?.length ?? 0;
    const reps = (n, span) => (n % span === 0 && n > span ? n / span : 1);
    const ry = reps(ed.sel.r2 - ed.sel.r1 + 1, hgt);
    const rx = reps(ed.sel.c2 - ed.sel.c1 + 1, wid);
    const src = ed.file.sheets.find((x) => x.name === clip.sheet);
    for (let ty = 0; ty < ry; ty++)
      for (let tx = 0; tx < rx; tx++)
        clip.raws.forEach((line, i) =>
          line.forEach((cell, j) => {
            const c = at.col + tx * wid + j;
            const r = at.row + ty * hgt + i;
            if (c >= E.MAX_COLS || r >= E.MAX_ROWS) return;
            const raw = cell.raw === undefined ? "" : clip.cut || !String(cell.raw).startsWith("=") ? cell.raw : E.moveFormula(cell.raw, c - cell.c, r - cell.r);
            list.push([c, r, raw]);
          }),
        );
    if (clip.cut && src) for (const [c, r, ref] of filledIn(clip.range, src)) if (!list.some(([x, y]) => x === c && y === r && src === sh)) delete src.cells[ref];
    for (const [c, r] of list) {
      const cell = clip.raws[(r - at.row) % hgt][(c - at.col) % wid];
      if (Object.keys(cell.style).length || E.formatOf(sh, c, r) !== cell.format) {
        E.clearStyle(sh, one(c, r));
        if (Object.keys(cell.style).length && list.length <= 4000) E.setStyle(sh, one(c, r), cell.style);
        E.setFormat(sh, one(c, r), cell.format);
      }
    }
    if (clip.cut) ed.clip = null;
  } else {
    const rows = parseCsv(text.replace(/\r?\n$/, ""), "\t");
    if (rows.length * (rows[0]?.length ?? 0) > 200_000) return banner("That is too much to paste at once. Paste it in parts, or bring it in as a file.");
    rows.forEach((line, i) => line.forEach((v, j) => at.col + j < E.MAX_COLS && at.row + i < E.MAX_ROWS && list.push([at.col + j, at.row + i, v])));
  }
  putPasted(list, at);
}
/** Pastes what copied cells show, as plain values: formulas become their answers, and the cells keep their own looks. */
function pasteValues(text = ed?.clip?.tsv) {
  if (!ed || text == null) return talqava.ui.toast(`Copy some cells first, then paste with ${KEY}Shift+V.`);
  const at = { col: ed.sel.c1, row: ed.sel.r1 };
  const rows = parseCsv(String(text).replace(/\r?\n$/, ""), "\t");
  if (rows.length * (rows[0]?.length ?? 0) > 200_000) return banner("That is too much to paste at once. Paste it in parts, or bring it in as a file.");
  const list = [];
  rows.forEach((line, i) => line.forEach((v, j) => at.col + j < E.MAX_COLS && at.row + i < E.MAX_ROWS && list.push([at.col + j, at.row + i, String(v).startsWith("=") ? `'${v}` : v])));
  before();
  putPasted(list, at);
}
function putPasted(list, at) {
  if (!list.length) return;
  const maxC = Math.max(...list.map((x) => x[0]));
  const maxR = Math.max(...list.map((x) => x[1]));
  setSel({ c1: at.col, r1: at.row, c2: maxC, r2: maxR }, at);
  setCells(list, false);
  layout();
  render();
}

// ---------- filling ----------

/** Continues the selection's cells for n more rows or columns, as dragging the fill handle does. */
function fillCells(dir, n) {
  if (!n || n < 1) return;
  const s = ed.sel;
  const sh = sheet();
  const list = [];
  before();
  const vertical = dir === "down" || dir === "up";
  const lines = vertical ? [s.c1, s.c2] : [s.r1, s.r2];
  for (let k = lines[0]; k <= lines[1]; k++) {
    const len = vertical ? s.r2 - s.r1 + 1 : s.c2 - s.c1 + 1;
    const cellAt = (i) => (vertical ? [k, s.r1 + i] : [s.c1 + i, k]);
    let src = Array.from({ length: len }, (_, i) => cellAt(i));
    const back = dir === "up" || dir === "left";
    if (back) src = src.reverse();
    const raws = src.map(([c, r]) => sh.cells[refOf(c, r)] ?? "");
    const formulas = raws.some((x) => x.startsWith("="));
    const series = formulas || raws.every((x) => x === "") ? null : E.fillSeries(raws.filter((x) => x !== ""), n);
    for (let i = 1; i <= n; i++) {
      const [sc, sr] = src[(i - 1) % len];
      const last = src[len - 1];
      const c = vertical ? k : back ? last[0] - i : last[0] + i;
      const r = vertical ? (back ? last[1] - i : last[1] + i) : k;
      if (c < 0 || r < 0) continue;
      const raw = formulas ? (raws[(i - 1) % len].startsWith("=") ? E.moveFormula(raws[(i - 1) % len], c - sc, r - sr) : raws[(i - 1) % len]) : series ? series[i - 1] : "";
      list.push([c, r, raw]);
      const st = E.styleAt(sh, sc, sr);
      const fmt = E.formatOf(sh, sc, sr);
      if (n * (lines[1] - lines[0] + 1) <= 2000) {
        if (Object.keys(st).length) E.setStyle(sh, one(c, r), st);
        if (fmt !== "plain") E.setFormat(sh, one(c, r), fmt);
      }
    }
  }
  const to = dir === "down" ? { ...s, r2: s.r2 + n } : dir === "up" ? { ...s, r1: Math.max(0, s.r1 - n) } : dir === "right" ? { ...s, c2: s.c2 + n } : { ...s, c1: Math.max(0, s.c1 - n) };
  setSel(to, ed.active);
  setCells(list, false);
}
/** Double-clicking the fill handle fills down as far as the column beside it goes. */
function fillDownToNeighbour() {
  const s = ed.sel;
  const cells = sheet().cells;
  let r = s.r2;
  const side = [s.c1 - 1, s.c2 + 1].find((c) => c >= 0 && cells[refOf(c, s.r2 + 1)] !== undefined);
  if (side === undefined) return;
  while (r + 1 < E.MAX_ROWS && cells[refOf(side, r + 1)] !== undefined) r++;
  fillCells("down", r - s.r2);
}
/** Ctrl+D and Ctrl+R: the first row or column of the selection, copied over the rest. */
function fillFromEdge(dir) {
  const s = ed.sel;
  const keep = { ...s };
  if (dir === "down") setSel({ ...s, r2: s.r1 }, ed.active);
  else setSel({ ...s, c2: s.c1 }, ed.active);
  const n = dir === "down" ? keep.r2 - keep.r1 : keep.c2 - keep.c1;
  const raws = [];
  const sh = sheet();
  before();
  for (let i = 1; i <= n; i++)
    for (let k = dir === "down" ? s.c1 : s.r1; k <= (dir === "down" ? s.c2 : s.r2); k++) {
      const [sc, sr] = dir === "down" ? [k, s.r1] : [s.c1, k];
      const [c, r] = dir === "down" ? [k, s.r1 + i] : [s.c1 + i, k];
      const raw = sh.cells[refOf(sc, sr)] ?? "";
      raws.push([c, r, raw.startsWith("=") ? E.moveFormula(raw, c - sc, r - sr) : raw]);
    }
  setSel(keep, ed.active);
  setCells(raws, false);
}
/** Ctrl+Enter: what is in the active cell goes into every selected cell. */
function fillSelectionWith() {
  const raw = sheet().cells[refOf(ed.active.col, ed.active.row)] ?? "";
  const s = clipRange();
  const list = [];
  for (let r = s.r1; r <= s.r2; r++) for (let c = s.c1; c <= s.c2; c++) list.push([c, r, raw.startsWith("=") ? E.moveFormula(raw, c - ed.active.col, r - ed.active.row) : raw]);
  setCells(list);
}

// ---------- what the toolbar and menus do ----------

function clearContents() {
  const list = filledIn(ed.sel).map(([c, r]) => [c, r, ""]);
  if (!list.length) return;
  setCells(list);
}
/** The format painter: takes the look of the active cell, and gives it to the next cells chosen. Twice keeps it on. */
function startPainter(keep = false) {
  if (ed.painter) return stopPainter();
  const sh = sheet();
  ed.painter = { style: { ...E.styleAt(sh, ed.active.col, ed.active.row) }, format: E.formatOf(sh, ed.active.col, ed.active.row), keep };
  document.body.classList.add("painting");
  ed.painterBtn?.setAttribute("aria-pressed", "true");
  talqava.ui.toast(keep ? "Choose cells to give this look to. Press Esc when done." : "Choose the cells to give this look to.");
}
function stopPainter() {
  ed.painter = null;
  document.body.classList.remove("painting");
  ed.painterBtn?.setAttribute("aria-pressed", "false");
}
function paintSel() {
  const p = ed.painter;
  before();
  E.clearStyle(sheet(), ed.sel);
  if (Object.keys(p.style).length) E.setStyle(sheet(), ed.sel, p.style);
  E.setFormat(sheet(), ed.sel, p.format);
  if (!p.keep) stopPainter();
  changed();
}
function clearLooks() {
  before();
  E.clearStyle(sheet(), ed.sel);
  E.setFormat(sheet(), ed.sel, "plain");
  changed();
}
function toggleStyle(key) {
  const on = !E.styleAt(sheet(), ed.active.col, ed.active.row)[key];
  styleSel({ [key]: on });
}
function styleSel(style) {
  before();
  E.setStyle(sheet(), clipWhole(ed.sel), style);
  changed();
}
/** A whole-sheet selection is styled as the whole sheet, but formats stay short. */
const clipWhole = (rg) => ({ ...rg });
function formatSel(fmt) {
  before();
  E.setFormat(sheet(), ed.sel, fmt);
  changed();
}
/** The format the active cell shows with: its own, or the one its formula gives. */
function shownFormat() {
  const own = E.formatOf(sheet(), ed.active.col, ed.active.row);
  return own !== "plain" ? own : ed.value.format(ed.tab, ed.active.col, ed.active.row) || "plain";
}
function decimals(step) {
  const f = E.formatParts(shownFormat());
  const v = ed.value(ed.tab, ed.active.col, ed.active.row);
  let kind = f.kind;
  if (["plain", "text", "date", "time", "datetime"].includes(kind)) kind = "number";
  const guess = f.places ?? (kind === "money" ? 2 : kind === "percent" ? 0 : typeof v === "number" ? Math.min(9, (String(v).split(".")[1] ?? "").length) : 0);
  formatSel(E.makeFormat(kind, clamp(guess + step, 0, 9), f.currency));
}
function currency(code) {
  const f = E.formatParts(shownFormat());
  formatSel(E.makeFormat("money", f.kind === "money" ? f.places : null, code));
}
function mergeSel(how = "all") {
  const s = ed.sel;
  const sh = sheet();
  const exact = (sh.merges ?? []).find((m) => sameRange(m, s));
  before();
  if (exact || how === "off") {
    sh.merges = sh.merges.filter((m) => !overlaps(m, s));
    return changed();
  }
  if (area(s) < 2) return ed.undo.pop(), talqava.ui.toast("Select more than one cell to merge.");
  if (area(s) > 5000) return ed.undo.pop(), talqava.ui.toast("That is too many cells to merge.");
  const blocks = how === "across" ? Array.from({ length: s.r2 - s.r1 + 1 }, (_, i) => ({ ...s, r1: s.r1 + i, r2: s.r1 + i })) : how === "down" ? Array.from({ length: s.c2 - s.c1 + 1 }, (_, i) => ({ ...s, c1: s.c1 + i, c2: s.c1 + i })) : [s];
  sh.merges = (sh.merges ?? []).filter((m) => !overlaps(m, s));
  for (const b of blocks) {
    if (area(b) < 2) continue;
    // Only the first cell's value stays, as in other spreadsheets.
    for (const [c, r, ref] of filledIn(b)) if (c !== b.c1 || r !== b.r1) delete sh.cells[ref];
    sh.merges.push(b);
  }
  changed();
  if (how === "all" && !E.styleAt(sh, s.c1, s.r1).align) styleSel({ align: "center" }), ed.undo.splice(-1, 1);
}
function borders(kind) {
  const s = ed.sel;
  const sh = sheet();
  before();
  if (kind === "none") E.setStyle(sh, s, { bt: false, bb: false, bl: false, br: false });
  else if (kind === "all") E.setStyle(sh, s, { bt: true, bb: true, bl: true, br: true });
  else if (kind === "outer") {
    E.setStyle(sh, { ...s, r2: s.r1 }, { bt: true });
    E.setStyle(sh, { ...s, r1: s.r2 }, { bb: true });
    E.setStyle(sh, { ...s, c2: s.c1 }, { bl: true });
    E.setStyle(sh, { ...s, c1: s.c2 }, { br: true });
  } else if (kind === "top") E.setStyle(sh, { ...s, r2: s.r1 }, { bt: true });
  else if (kind === "bottom") E.setStyle(sh, { ...s, r1: s.r2 }, { bb: true });
  else if (kind === "left") E.setStyle(sh, { ...s, c2: s.c1 }, { bl: true });
  else if (kind === "right") E.setStyle(sh, { ...s, c1: s.c2 }, { br: true });
  else if (kind === "inner") E.setStyle(sh, s, { bb: true, br: true }), E.setStyle(sh, { ...s, r1: s.r2 }, { bb: false }), E.setStyle(sh, { ...s, c1: s.c2 }, { br: false });
  changed();
}
function insertLines(axis, after) {
  const s = ed.sel;
  const n = axis === "row" ? Math.min(s.r2 - s.r1 + 1, 1000) : Math.min(s.c2 - s.c1 + 1, 50);
  const at = axis === "row" ? (after ? s.r2 + 1 : s.r1) : after ? s.c2 + 1 : s.c1;
  const used = E.extent(sheet());
  if (axis === "row" && used.rows + n >= E.MAX_ROWS) return banner(`A sheet holds up to ${E.MAX_ROWS.toLocaleString()} rows. Remove some rows at the bottom first.`);
  if (axis === "col" && used.cols + n >= E.MAX_COLS) return banner(`A sheet holds up to ${E.MAX_COLS} columns. Remove some columns on the right first.`);
  before();
  E.shiftLines(ed.file, ed.tab, axis, at, n);
  if (axis === "row") setSel({ ...s, r1: at, r2: at + n - 1 }, { col: ed.active.col, row: at });
  else setSel({ ...s, c1: at, c2: at + n - 1 }, { col: at, row: ed.active.row });
  changed(true);
}
function deleteLines(axis) {
  const s = ed.sel;
  const used = E.extent(sheet());
  const at = axis === "row" ? s.r1 : s.c1;
  const n = axis === "row" ? Math.min(s.r2, Math.max(used.rows, s.r1)) - s.r1 + 1 : Math.min(s.c2, Math.max(used.cols, s.c1)) - s.c1 + 1;
  before();
  E.shiftLines(ed.file, ed.tab, axis, at, -n);
  setSel(axis === "row" ? { ...s, r2: s.r1 } : { ...s, c2: s.c1 }, ed.active);
  changed(true);
}
function hideLines(axis, hide) {
  const s = ed.sel;
  const sh = sheet();
  const key = axis === "row" ? "hiddenRows" : "hiddenCols";
  const [a, b] = axis === "row" ? [s.r1, Math.min(s.r2, E.MAX_ROWS - 1)] : [s.c1, Math.min(s.c2, E.MAX_COLS - 1)];
  before();
  if (hide) {
    if (b - a > 5000) return ed.undo.pop(), banner("Select fewer rows to hide.");
    for (let i = a; i <= b; i++) if (!sh[key].includes(i)) sh[key].push(i);
  } else sh[key] = area(s) === 1 ? [] : sh[key].filter((i) => i < a - 1 || i > b + 1);
  changed(true);
}
function freeze(rows, cols) {
  before();
  sheet().freeze = { rows: rows ?? sheet().freeze.rows, cols: cols ?? sheet().freeze.cols };
  ed.scroll.scrollTo(0, 0);
  changed(true);
}
/** Sorts the block around the selection by one column. A first row of headings stays at the top. */
function sortBy(desc, rg = region(), col = ed.active.col, header = null) {
  const sh = sheet();
  if (rg.r2 >= E.MAX_ROWS - 1) rg = { ...rg, r2: Math.max(rg.r1, E.extent(sh).rows) };
  const head = header ?? (sh.filter && sh.filter.range.r1 === rg.r1 ? true : looksLikeHeader(rg));
  before();
  E.sortRange(ed.file, ed.tab, rg, [{ col, desc }], head);
  changed();
  talqava.ui.toast(`Sorted ${E.rangeName(rg)} by column ${E.colName(col)}${head ? ", keeping the first row as headings" : ""}.`);
}
function looksLikeHeader(rg) {
  if (rg.r2 <= rg.r1) return false;
  let words = 0;
  let below = 0;
  for (let c = rg.c1; c <= rg.c2; c++) {
    const a = ed.value(ed.tab, c, rg.r1);
    const b = ed.value(ed.tab, c, rg.r1 + 1);
    if (typeof a === "string" && a !== "") words++;
    if (typeof b === "number") below++;
    if (E.isLocked(sheet(), c, rg.r1) || E.styleAt(sheet(), c, rg.r1).b) return true;
  }
  return words === rg.c2 - rg.c1 + 1 && below > 0;
}
function toggleFilter() {
  const sh = sheet();
  before();
  if (sh.filter) sh.filter = null;
  else {
    const rg = region();
    if (rg.r2 >= E.MAX_ROWS - 1) rg.r2 = Math.max(rg.r1 + 1, E.extent(sh).rows);
    if (rg.r2 <= rg.r1) rg.r2 = rg.r1 + 1;
    sh.filter = { range: rg, hide: {} };
  }
  changed(true);
}
function lockSel() {
  const sh = sheet();
  const s = ed.sel;
  const inside = sh.locks.find((l) => s.c1 >= l.c1 && s.c2 <= l.c2 && s.r1 >= l.r1 && s.r2 <= l.r2);
  before();
  if (inside) sh.locks = sh.locks.filter((l) => !overlaps(l, s));
  else sh.locks.push({ ...s });
  changed();
  talqava.ui.toast(inside ? "Agents may change these cells again." : `${E.rangeName(s)} is locked: agents cannot change it.`);
}
async function editNote() {
  const { col, row } = ed.active;
  const ref = refOf(col, row);
  const box = h("textarea", { rows: 5, value: sheet().notes[ref] ?? "", maxlength: 2000, "aria-label": "Note" });
  const out = await dialog(`Note on ${ref}`, box, ["Save", () => box.value.trim()]);
  focusGrid();
  if (out === null) return;
  before();
  if (out) sheet().notes[ref] = out;
  else delete sheet().notes[ref];
  changed();
}
async function sizeLines(axis) {
  const s = ed.sel;
  const first = axis === "col" ? colW(s.c1) || COL_W : rowH(s.r1) || ROW_H;
  const out = await ask(axis === "col" ? "Column width" : "Row height", "In pixels, 8 to 1000", String(Math.round(first)));
  focusGrid();
  const n = Number(out);
  if (out === null || !Number.isFinite(n) || n < 8 || n > 1000) return;
  before();
  const [a, b] = axis === "col" ? [s.c1, Math.min(s.c2, E.MAX_COLS - 1)] : [s.r1, Math.min(s.r2, E.MAX_ROWS - 1)];
  for (let i = a; i <= Math.min(b, a + 5000); i++) (axis === "col" ? sheet().cols : sheet().rows)[i] = Math.round(n);
  changed(true);
}
/** The list of choices a cell's check offers, under the cell. */
function listMenu(at) {
  const check = E.checkAt(sheet(), ed.active.col, ed.active.row);
  const now = sheet().cells[refOf(ed.active.col, ed.active.row)] ?? "";
  menu(at, [...E.choicesOf(check).map((c) => ({ label: c, on: c.toLowerCase() === now.toLowerCase(), run: () => (setCells([[ed.active.col, ed.active.row, c]]), focusGrid()) })), "-", { label: "Empty the cell", run: () => (setCells([[ed.active.col, ed.active.row, ""]]), focusGrid()) }]);
}
/** A column's filter: which values show. */
async function filterMenu(c, at) {
  const sh = sheet();
  const f = sh.filter;
  const k = String(c - f.range.c1);
  const seen = new Map();
  for (let r = f.range.r1 + 1; r <= f.range.r2; r++) {
    const v = ed.value.shown(ed.tab, c, r);
    seen.set(v, (seen.get(v) ?? 0) + 1);
  }
  const hidden = new Set(f.hide?.[k] ?? []);
  const values = [...seen.keys()].sort((a, b) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b, undefined, { numeric: true })));
  const boxes = values.map((v) => h("input", { type: "checkbox", checked: !hidden.has(v), "data-v": v }));
  const find = h("input", { placeholder: "Find a value", "aria-label": "Find a value" });
  const listEl = h("div", { class: "filterlist" }, values.map((v, i) => h("label", { class: "check" }, boxes[i], h("span", { class: "grow" }, v === "" ? "(empty)" : v), h("span", { class: "note small" }, String(seen.get(v))))));
  find.addEventListener("input", () => [...listEl.children].forEach((l, i) => (l.hidden = !values[i].toLowerCase().includes(find.value.toLowerCase()))));
  const body = h(
    "div",
    { class: "form" },
    h("div", { class: "row wrap" }, h("button", { class: "small", onclick: () => (dlgClose(), sortBy(false, f.range, c, true)) }, "Sort A → Z"), h("button", { class: "small", onclick: () => (dlgClose(), sortBy(true, f.range, c, true)) }, "Sort Z → A")),
    find,
    h("div", { class: "row" }, h("button", { class: "plain small", onclick: () => boxes.forEach((b) => (b.checked = true)) }, "Show all"), h("button", { class: "plain small", onclick: () => boxes.forEach((b) => (b.checked = false)) }, "Show none")),
    listEl,
  );
  let dlgClose = () => {};
  const p = dialog(`Filter column ${E.colName(c)}`, body, ["Apply", () => boxes.filter((b) => !b.checked).map((b) => b.dataset.v)]);
  dlgClose = () => document.querySelector("dialog.dialog")?.dispatchEvent(new Event("cancel"));
  const out = await p;
  focusGrid();
  if (!out || !sheet().filter) return;
  before();
  const hide = { ...(sheet().filter.hide ?? {}) };
  if (out.length) hide[k] = out;
  else delete hide[k];
  sheet().filter.hide = hide;
  changed(true);
}

// ---------- tabs ----------

function switchTab(i, absolute = false) {
  if (ed.editing && !commitEdit(0, 0)) return;
  const visible = ed.file.sheets.map((x, k) => [x, k]).filter(([x]) => !x.hidden).map(([, k]) => k);
  let next = i;
  if (!absolute) {
    const at = visible.indexOf(ed.tab);
    next = visible[clamp(at + i, 0, visible.length - 1)];
  }
  if (next === undefined || next === ed.tab) return;
  ed.views[ed.tab] = { sel: ed.sel, active: ed.active, sl: ed.scroll.scrollLeft, st: ed.scroll.scrollTop };
  ed.tab = next;
  ed.nRows = 0;
  ed.nCols = 0;
  const v = ed.views[next];
  if (v) setSel(v.sel, v.active);
  else setSel(one(0, 0));
  ed.anchor = { ...ed.active };
  ed.clip = ed.clip;
  recompute();
  layout();
  ed.scroll.scrollTo(v?.sl ?? 0, v?.st ?? 0);
  render();
  drawTabs();
  if (ed.panel) drawPanel();
  focusGrid();
}
function addSheet() {
  before();
  let n = ed.file.sheets.length + 1;
  while (ed.file.sheets.some((x) => x.name.toLowerCase() === `sheet ${n}`)) n++;
  ed.file.sheets.splice(ed.tab + 1, 0, E.emptySheet(`Sheet ${n}`));
  changed();
  switchTab(ed.tab + 1, true);
}
async function renameTab(i) {
  const out = await ask("Rename the sheet", "Name", ed.file.sheets[i].name, "Rename");
  if (out === null) return focusGrid();
  try {
    before();
    E.renameSheet(ed.file, i, out);
    changed();
  } catch (err) {
    ed.undo.pop();
    banner(err.message);
  }
  focusGrid();
}
async function removeTab(i) {
  const visible = ed.file.sheets.filter((x) => !x.hidden).length;
  if (ed.file.sheets.length < 2 || (visible < 2 && !ed.file.sheets[i].hidden)) return banner("A file keeps at least one sheet that shows.");
  if (!(await talqava.ui.confirm(`Remove “${ed.file.sheets[i].name}”?`, "Formulas on other sheets that use it will show #REF!. You can undo this, and earlier versions stay in the file's history.", "Remove"))) return focusGrid();
  before();
  const gone = ed.file.sheets[i].name;
  ed.file.sheets.splice(i, 1);
  for (const [k, n] of Object.entries(ed.file.names)) if (n.sheet === gone) delete ed.file.names[k];
  ed.tab = Math.max(0, ed.file.sheets.findIndex((x, k) => !x.hidden && k >= Math.min(i, ed.file.sheets.length - 1)));
  ed.views = {};
  setSel(one(0, 0));
  changed(true);
  focusGrid();
}
function tabMenu(i, at) {
  const sh = ed.file.sheets[i];
  const hidden = ed.file.sheets.map((x, k) => [x, k]).filter(([x]) => x.hidden);
  menu(at, [
    { label: "Rename", run: () => renameTab(i) },
    {
      label: "Make a copy",
      run: () => {
        before();
        const k = E.copySheet(ed.file, i);
        changed();
        switchTab(k, true);
      },
    },
    { label: "Move left", off: i === 0, run: () => moveTab(i, -1) },
    { label: "Move right", off: i === ed.file.sheets.length - 1, run: () => moveTab(i, 1) },
    { label: "Tab colour…", run: () => colorMenu(at, sh.tabColor, (c) => (before(), (sh.tabColor = c), changed())) },
    { label: "Hide", off: ed.file.sheets.filter((x) => !x.hidden).length < 2, run: () => (before(), (sh.hidden = true), changed(), switchTab(Math.max(0, ed.file.sheets.findIndex((x) => !x.hidden)), true)) },
    hidden.length ? { head: "Hidden sheets" } : null,
    ...hidden.map(([x, k]) => ({ label: `Show “${x.name}”`, run: () => (before(), (x.hidden = false), changed(), switchTab(k, true)) })),
    "-",
    { label: "Remove", run: () => removeTab(i) },
  ]);
}
function moveTab(i, d) {
  const j = i + d;
  if (j < 0 || j >= ed.file.sheets.length) return;
  before();
  const [x] = ed.file.sheets.splice(i, 1);
  ed.file.sheets.splice(j, 0, x);
  if (ed.tab === i) ed.tab = j;
  else if (ed.tab === j) ed.tab = i;
  ed.views = {};
  changed();
}
function drawTabs() {
  fill(
    ed.tabs,
    h("button", { class: "tabadd", "aria-label": "Add a sheet", title: "Add a sheet", onclick: addSheet }, "+"),
    h("button", { class: "tabadd", "aria-label": "All sheets", title: "All sheets", onclick: (e) => menu(e.currentTarget, ed.file.sheets.map((x, k) => ({ label: `${x.name}${x.hidden ? " (hidden)" : ""}`, on: k === ed.tab, run: () => (x.hidden ? (before(), (x.hidden = false), changed()) : null, switchTab(k, true)) }))) }, "≡"),
    h(
      "div",
      { class: "tablist", role: "tablist", "aria-label": "Sheets in this file" },
      ed.file.sheets.map((x, i) =>
        x.hidden
          ? null
          : h(
              "button",
              {
                class: `tab ${i === ed.tab ? "on" : ""}`,
                role: "tab",
                "aria-selected": String(i === ed.tab),
                style: x.tabColor ? `--tab:${x.tabColor}` : null,
                onclick: (e) => (i === ed.tab ? tabMenu(i, e.currentTarget) : switchTab(i, true)),
                ondblclick: () => renameTab(i),
                oncontextmenu: (e) => (e.preventDefault(), tabMenu(i, e.currentTarget)),
              },
              x.name,
              i === ed.tab ? h("span", { class: "tabcaret", "aria-hidden": "true" }, "▾") : null,
            ),
      ),
    ),
  );
}

// ---------- the bars ----------

function drawFormulaBar() {
  if (document.activeElement !== ed.nameBox) ed.nameBox.value = area(ed.sel) > 1 ? E.rangeName(clipRange()) : refOf(ed.active.col, ed.active.row);
  if (!ed.editing) {
    const raw = sheet().cells[refOf(ed.active.col, ed.active.row)] ?? "";
    ed.bar.value = raw;
    const locked = E.isLocked(sheet(), ed.active.col, ed.active.row);
    ed.lockMark.hidden = !locked;
  }
  drawToolbarState();
}
function drawStats() {
  const s = clipRange();
  let sum = 0;
  let n = 0;
  let filled = 0;
  let lo = Infinity;
  let hi = -Infinity;
  if (area(s) > 1) {
    for (const [c, r] of filledIn(s)) {
      if (ed.hiddenR.has(r)) continue;
      filled++;
      const v = ed.value(ed.tab, c, r);
      if (typeof v === "number") (sum += v), n++, (lo = Math.min(lo, v)), (hi = Math.max(hi, v));
    }
  }
  const fmt = shownFormat();
  const show = (v) => E.show(v, /^(money|percent)/.test(fmt) ? fmt : "number");
  fill(ed.stats, area(s) > 1 && filled ? (n ? [h("span", {}, `Sum ${show(sum)}`), h("span", {}, `Average ${show(sum / n)}`), h("span", { class: "wide" }, `Min ${show(lo)}`), h("span", { class: "wide" }, `Max ${show(hi)}`), h("span", {}, `Count ${filled}`)] : h("span", {}, `Count ${filled}`)) : null, h("span", { class: "status", role: "status" }, ed.statusEl));
}
function goTo(text) {
  const t = String(text).trim();
  if (!t) return;
  const name = ed.file.names[t.toUpperCase()];
  let tab = ed.tab;
  let rg = null;
  if (name) {
    tab = ed.file.sheets.findIndex((x) => x.name === name.sheet);
    rg = name.range;
  } else {
    const bang = t.lastIndexOf("!");
    if (bang > 0) {
      const sn = t.slice(0, bang).replace(/^'|'$/g, "").replace(/''/g, "'");
      tab = ed.file.sheets.findIndex((x) => x.name.toLowerCase() === sn.toLowerCase());
    }
    rg = E.parseRange(bang > 0 ? t.slice(bang + 1) : t);
  }
  if (tab < 0 || !rg) return banner(`“${t}” is not a cell, a range or a name in this file.`);
  if (tab !== ed.tab) switchTab(tab, true);
  ed.anchor = { col: rg.c1, row: rg.r1 };
  setSel(rg);
  layout();
  reveal(rg.c1, rg.r1);
  render();
  focusGrid();
}
