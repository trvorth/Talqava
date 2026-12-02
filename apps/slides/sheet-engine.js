// Built by scripts/build-apps.ts from public/sheet-engine.js. Do not change it here.
(() => {
"use strict";
// The sheet engine: what a sheet file holds, how it is written as text, and how its formulas are worked out. The same
// file runs in the Sheets app's window (so numbers update as you type), in Office's own sheet screen, and in Office
// itself (so agents read the worked-out values, and Excel files go in and out). A sheet file is plain text, one line
// per cell, so its history, its search and an agent's suggested change all work exactly like a page's:
//
//   !sheet Forecast
//   !lock A1:F1
//   !fmt B2:E8 money
//   !style A1:F1 b;fill=#eef2ff;align=center
//   !col A 180
//   !freeze 1 1
//   !merge A10:C10
//   !when B2:B8 lt<tab>0<tab><tab>color=#b42318
//   !check C2:C8 list<tab>Paid,Owed,Late<tab>Choose Paid, Owed or Late.
//   !filter A1:F8<tab>{"2":["Late"]}
//   !name Revenue B2:B8
//   !note B8<tab>Checked with the bank in March
//   !chart column A1:C4 Cash by month
//   A1<tab>Line
//   D8<tab>=D2+D6-SUM(D3:D5)-D7
//
// Lines an older Office does not know are skipped there, so the cells always survive.

const MAX_COLS = 104; // A to CZ
const MAX_ROWS = 10000;
/** The number formats a cell can have. A format may carry decimals and a currency: "money.0-EUR", "number.3". */
const FORMATS = ["plain", "number", "money", "percent", "date", "time", "datetime", "text", "scientific"];
const CHART_TYPES = ["column", "bar", "line", "area", "pie", "scatter"];
const CURRENCIES = { USD: "$", EUR: "€", GBP: "£", INR: "₹", JPY: "¥", CNY: "¥", AUD: "A$", CAD: "C$", CHF: "CHF ", NZD: "NZ$", SGD: "S$", ZAR: "R", AED: "AED ", BRL: "R$", MXN: "MX$" };
/** The kinds of rule that colour cells by what is in them. */
const RULES = ["gt", "lt", "ge", "le", "eq", "ne", "between", "notbetween", "contains", "notcontains", "begins", "ends", "blank", "notblank", "error", "duplicate", "unique", "top", "bottom", "above", "below", "scale"];
/** The kinds of check on what may be typed into cells. */
const CHECKS = ["list", "whole", "decimal", "date", "length", "checkbox"];
const STYLE_KEYS = { b: "bool", i: "bool", u: "bool", s: "bool", wrap: "bool", size: "num", color: "color", fill: "color", align: ["left", "center", "right"], valign: ["top", "middle", "bottom"], bt: "bool", bb: "bool", bl: "bool", br: "bool", bc: "color", font: ["sans", "serif", "mono"] };

/** "A" → 0, "Z" → 25, "AA" → 26. */
const colIndex = (letters) => [...letters.toUpperCase()].reduce((n, ch) => n * 26 + (ch.charCodeAt(0) - 64), 0) - 1;
/** 0 → "A", 26 → "AA". */
const colName = (i) => (i < 26 ? String.fromCharCode(65 + i) : String.fromCharCode(64 + Math.floor(i / 26)) + String.fromCharCode(65 + (i % 26)));
/** "B3" → { col: 1, row: 2 }, or null when it is not a cell on the sheet. */
function parseRef(ref) {
  const m = /^\$?([A-Za-z]{1,2})\$?([0-9]{1,5})$/.exec(String(ref).trim());
  if (!m) return null;
  const col = colIndex(m[1]);
  const row = Number(m[2]) - 1;
  return col < 0 || col >= MAX_COLS || row < 0 || row >= MAX_ROWS ? null : { col, row };
}
const refName = (col, row) => `${colName(col)}${row + 1}`;
/** "A1:B3" (or one cell, or whole columns "B:D", or whole rows "2:5") → its corners in order, or null. */
function parseRange(range) {
  const [a, b = a] = String(range).trim().split(":");
  const cols = /^\$?([A-Za-z]{1,2})$/;
  const rows = /^\$?(\d{1,5})$/;
  if (cols.test(a) && cols.test(b)) {
    const x = colIndex(cols.exec(a)[1]);
    const y = colIndex(cols.exec(b)[1]);
    if (x < 0 || y < 0 || x >= MAX_COLS || y >= MAX_COLS) return null;
    return { c1: Math.min(x, y), r1: 0, c2: Math.max(x, y), r2: MAX_ROWS - 1 };
  }
  if (rows.test(a) && rows.test(b) && String(range).includes(":")) {
    const x = Number(rows.exec(a)[1]) - 1;
    const y = Number(rows.exec(b)[1]) - 1;
    if (x < 0 || y < 0 || x >= MAX_ROWS || y >= MAX_ROWS) return null;
    return { c1: 0, r1: Math.min(x, y), c2: MAX_COLS - 1, r2: Math.max(x, y) };
  }
  const from = parseRef(a);
  const to = parseRef(b);
  if (!from || !to) return null;
  return { c1: Math.min(from.col, to.col), r1: Math.min(from.row, to.row), c2: Math.max(from.col, to.col), r2: Math.max(from.row, to.row) };
}
const rangeName = (r) => {
  if (r.r1 === 0 && r.r2 === MAX_ROWS - 1 && !(r.c1 === 0 && r.c2 === MAX_COLS - 1)) return `${colName(r.c1)}:${colName(r.c2)}`;
  if (r.c1 === 0 && r.c2 === MAX_COLS - 1 && !(r.r1 === 0 && r.r2 === MAX_ROWS - 1)) return `${r.r1 + 1}:${r.r2 + 1}`;
  return r.c1 === r.c2 && r.r1 === r.r2 ? refName(r.c1, r.r1) : `${refName(r.c1, r.r1)}:${refName(r.c2, r.r2)}`;
};
const inRange = (r, col, row) => col >= r.c1 && col <= r.c2 && row >= r.r1 && row <= r.r2;
const inside = (a, b) => a.c1 >= b.c1 && a.c2 <= b.c2 && a.r1 >= b.r1 && a.r2 <= b.r2;
const overlaps = (a, b) => !(a.c2 < b.c1 || a.c1 > b.c2 || a.r2 < b.r1 || a.r1 > b.r2);
const area = (r) => (r.c2 - r.c1 + 1) * (r.r2 - r.r1 + 1);

const cleanName = (t) => String(t ?? "").replace(/[\t\n\r!']/g, " ").replace(/\s+/g, " ").trim().slice(0, 40);
/** A name a formula can use for a range: letters, digits and _ , not looking like a cell. */
const goodRangeName = (n) => /^[A-Za-z_][A-Za-z0-9_.]{0,39}$/.test(n) && !parseRef(n) && !/^(true|false)$/i.test(n) && !/^[A-Za-z]{1,3}\d+$/.test(n);
const color = (v) => (/^#[0-9a-f]{6}$/i.test(String(v)) ? String(v).toLowerCase() : null);

/** A sheet with nothing in it. */
const emptySheet = (name = "Sheet 1") => ({ name: cleanName(name) || "Sheet 1", cells: {}, locks: [], formats: [], charts: [], styles: [], merges: [], rules: [], checks: [], notes: {}, cols: {}, rows: {}, hiddenCols: [], hiddenRows: [], freeze: { rows: 0, cols: 0 }, filter: null, tabColor: "", hidden: false });
/** An empty file with one sheet. */
const emptyFile = (name = "Sheet 1") => ({ sheets: [emptySheet(name)], names: {} });

// ---------- styles ----------

/** A style as it is written: "b;fill=#eef2ff;align=center". Unknown keys and bad values are left out. */
function parseStyle(text) {
  const out = {};
  for (const part of String(text ?? "").split(";")) {
    const [k, ...rest] = part.split("=");
    const key = k.trim();
    const kind = STYLE_KEYS[key];
    if (!kind) continue;
    const v = rest.join("=").trim();
    if (kind === "bool") out[key] = v === "" || v === "1" || v === "true" ? true : v === "0" || v === "false" ? false : true;
    else if (kind === "num") {
      const n = Number(v);
      if (Number.isFinite(n) && n >= 6 && n <= 72) out[key] = Math.round(n);
    } else if (kind === "color") {
      if (v === "") out[key] = "";
      else if (color(v)) out[key] = color(v);
    } else if (Array.isArray(kind)) out[key] = kind.includes(v) ? v : "";
  }
  return out;
}
function writeStyle(style) {
  return Object.keys(STYLE_KEYS)
    .filter((k) => k in style)
    .map((k) => (STYLE_KEYS[k] === "bool" ? (style[k] ? k : `${k}=0`) : `${k}=${style[k]}`))
    .join(";");
}
/** A cell's own look: every style that covers it, later ones over earlier ones. Unset keys (false, "") are left out. */
function styleAt(sheet, col, row) {
  const out = {};
  for (const s of sheet.styles) if (inRange(s.range, col, row)) Object.assign(out, s.style);
  for (const k of Object.keys(out)) if (out[k] === false || out[k] === "") delete out[k];
  return out;
}
/** Sets some style keys on a range (false or "" takes a key off). */
function setStyle(sheet, range, style) {
  const clean = parseStyle(writeStyle(style));
  if (!Object.keys(clean).length) return;
  sheet.styles.push({ range: { ...range }, style: clean });
  tidyStyles(sheet);
}
/** Takes every style off a range. */
function clearStyle(sheet, range) {
  const off = Object.fromEntries(Object.keys(STYLE_KEYS).map((k) => [k, STYLE_KEYS[k] === "bool" ? false : ""]));
  sheet.styles.push({ range: { ...range }, style: off });
  tidyStyles(sheet);
}
/** Leaves out styles that a later one covers entirely, so a file that is styled often stays short. */
function tidyStyles(sheet) {
  const list = sheet.styles;
  const keep = list.filter((s, i) => !list.slice(i + 1).some((later) => inside(s.range, later.range) && Object.keys(s.style).every((k) => k in later.style)));
  // A style that only takes keys off, with nothing under it, says nothing.
  sheet.styles = keep.filter((s, i) => Object.values(s.style).some((v) => v !== false && v !== "") || keep.slice(0, i).some((e) => overlaps(e.range, s.range)));
}

// ---------- reading and writing a file ----------

const escape = (raw) => String(raw).replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/\r/g, "").replace(/\t/g, "\\t");
const unescape = (text) => text.replace(/\\(\\|n|t)/g, (_, c) => (c === "n" ? "\n" : c === "t" ? "\t" : "\\"));
const json = (text, fallback) => {
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
};

/** The file from its text. Lines it does not understand are left out. */
function parseFile(text) {
  const file = { sheets: [], names: {} };
  let sheet = null;
  const open = (name) => {
    let n = cleanName(name) || `Sheet ${file.sheets.length + 1}`;
    while (file.sheets.some((s) => s.name.toLowerCase() === n.toLowerCase())) n = `${n} 2`;
    sheet = emptySheet(n);
    file.sheets.push(sheet);
  };
  for (const line of String(text ?? "").split(/\r?\n/)) {
    if (!line.trim()) continue;
    if (line.startsWith("!sheet ")) {
      open(line.slice(7));
      continue;
    }
    if (!sheet) open("Sheet 1");
    if (!line.startsWith("!")) {
      const tab = line.indexOf("\t");
      const at = parseRef(tab < 0 ? line : line.slice(0, tab));
      const raw = tab < 0 ? "" : unescape(line.slice(tab + 1));
      if (at && raw !== "") sheet.cells[refName(at.col, at.row)] = raw;
      continue;
    }
    const space = line.indexOf(" ");
    const word = space < 0 ? line.slice(1) : line.slice(1, space);
    const rest = space < 0 ? "" : line.slice(space + 1);
    const parts = rest.split("\t");
    const [head, ...more] = parts[0].trim().split(/\s+/);
    const r = parseRange(head);
    switch (word) {
      case "lock":
        if (r) sheet.locks.push(r);
        break;
      case "fmt":
        if (r && goodFormat(more[0])) sheet.formats.push({ range: r, format: more[0] });
        break;
      case "style":
        if (r) {
          const style = parseStyle(more.join(" "));
          if (Object.keys(style).length) sheet.styles.push({ range: r, style });
        }
        break;
      case "chart": {
        const m = /^(\w+)\s+(\S+)\s*(.*)$/.exec(rest.trim());
        const cr = m && parseRange(m[2]);
        const type = m && (m[1] === "bar" ? "bar" : m[1]);
        if (cr && CHART_TYPES.includes(type)) sheet.charts.push({ type, range: cr, title: m[3].trim().slice(0, 80) });
        break;
      }
      case "merge":
        if (r && area(r) > 1 && !sheet.merges.some((x) => overlaps(x, r))) sheet.merges.push(r);
        break;
      case "col":
      case "row": {
        const n = Number(more[0]);
        const at = word === "col" ? (/^[A-Za-z]{1,2}$/.test(head) ? colIndex(head) : -1) : Number(head) - 1;
        if (at >= 0 && at < (word === "col" ? MAX_COLS : MAX_ROWS) && Number.isFinite(n) && n >= 8 && n <= 1000) (word === "col" ? sheet.cols : sheet.rows)[at] = Math.round(n);
        break;
      }
      case "hide": {
        // "!hide col C", "!hide row 5", "!hide sheet"
        if (head === "sheet") sheet.hidden = true;
        else if (head === "col" && /^[A-Za-z]{1,2}$/.test(more[0] ?? "")) {
          const c = colIndex(more[0]);
          if (c < MAX_COLS && !sheet.hiddenCols.includes(c)) sheet.hiddenCols.push(c);
        } else if (head === "row") {
          const n = Number(more[0]) - 1;
          if (n >= 0 && n < MAX_ROWS && !sheet.hiddenRows.includes(n)) sheet.hiddenRows.push(n);
        }
        break;
      }
      case "freeze": {
        const rows = Number(head);
        const cols = Number(more[0] ?? 0);
        if (Number.isInteger(rows) && Number.isInteger(cols)) sheet.freeze = { rows: Math.max(0, Math.min(rows, 50)), cols: Math.max(0, Math.min(cols, 20)) };
        break;
      }
      case "when": {
        const rule = more[0];
        if (r && RULES.includes(rule)) sheet.rules.push({ range: r, rule, a: unescape(parts[1] ?? ""), b: unescape(parts[2] ?? ""), style: parseStyle(parts[3] ?? "") });
        break;
      }
      case "check": {
        const kind = more[0];
        if (r && CHECKS.includes(kind)) sheet.checks.push({ range: r, kind, a: unescape(parts[1] ?? ""), b: unescape(parts[2] ?? ""), message: unescape(parts[3] ?? "").slice(0, 200) });
        break;
      }
      case "filter":
        if (r) {
          const hide = json(parts[1] ?? "{}", {});
          const clean = {};
          for (const [k, v] of Object.entries(hide && typeof hide === "object" ? hide : {})) if (/^\d+$/.test(k) && Array.isArray(v)) clean[k] = v.map((x) => String(x).slice(0, 200)).slice(0, 500);
          sheet.filter = { range: r, hide: clean };
        }
        break;
      case "name":
        if (goodRangeName(head) && more[0]) {
          const nr = parseRange(more[0]);
          if (nr) file.names[head.toUpperCase()] = { sheet: sheet.name, range: nr, label: head };
        }
        break;
      case "note": {
        const at = parseRef(head);
        const t = unescape(parts.slice(1).join("\t")).slice(0, 2000);
        if (at && t) sheet.notes[refName(at.col, at.row)] = t;
        break;
      }
      case "tab":
        if (color(head)) sheet.tabColor = color(head);
        break;
      default:
    }
  }
  if (!file.sheets.length) open("Sheet 1");
  return file;
}

const byCell = (a, b) => ((x, y) => x.row - y.row || x.col - y.col)(parseRef(a), parseRef(b));

/** The file as text, always written the same way, so two versions compare line by line. */
function writeFile(file) {
  const lines = [];
  for (const s of file.sheets) {
    s.styles ??= [];
    lines.push(`!sheet ${cleanName(s.name) || "Sheet"}`);
    if (s.hidden) lines.push("!hide sheet");
    if (s.tabColor) lines.push(`!tab ${s.tabColor}`);
    if (s.freeze && (s.freeze.rows || s.freeze.cols)) lines.push(`!freeze ${s.freeze.rows} ${s.freeze.cols}`);
    for (const r of s.locks) lines.push(`!lock ${rangeName(r)}`);
    for (const f of s.formats) lines.push(`!fmt ${rangeName(f.range)} ${f.format}`);
    for (const st of s.styles) {
      const w = writeStyle(st.style);
      if (w) lines.push(`!style ${rangeName(st.range)} ${w}`);
    }
    for (const [c, w] of Object.entries(s.cols ?? {}).sort((a, b) => Number(a[0]) - Number(b[0]))) lines.push(`!col ${colName(Number(c))} ${w}`);
    for (const [r, h] of Object.entries(s.rows ?? {}).sort((a, b) => Number(a[0]) - Number(b[0]))) lines.push(`!row ${Number(r) + 1} ${h}`);
    for (const c of [...(s.hiddenCols ?? [])].sort((a, b) => a - b)) lines.push(`!hide col ${colName(c)}`);
    for (const r of [...(s.hiddenRows ?? [])].sort((a, b) => a - b)) lines.push(`!hide row ${r + 1}`);
    for (const m of s.merges ?? []) lines.push(`!merge ${rangeName(m)}`);
    for (const w of s.rules ?? []) lines.push(`!when ${rangeName(w.range)} ${w.rule}\t${escape(w.a ?? "")}\t${escape(w.b ?? "")}\t${writeStyle(w.style ?? {})}`);
    for (const c of s.checks ?? []) lines.push(`!check ${rangeName(c.range)} ${c.kind}\t${escape(c.a ?? "")}\t${escape(c.b ?? "")}\t${escape(c.message ?? "")}`.trimEnd());
    if (s.filter) lines.push(`!filter ${rangeName(s.filter.range)}\t${JSON.stringify(s.filter.hide ?? {})}`);
    for (const n of Object.values(file.names ?? {}).filter((n) => n.sheet === s.name)) lines.push(`!name ${n.label} ${rangeName(n.range)}`);
    for (const ref of Object.keys(s.notes ?? {}).filter((r) => parseRef(r)).sort(byCell)) lines.push(`!note ${ref}\t${escape(s.notes[ref])}`);
    for (const c of s.charts) lines.push(`!chart ${c.type} ${rangeName(c.range)} ${String(c.title ?? "").replace(/\s+/g, " ").trim()}`.trimEnd());
    const cells = Object.entries(s.cells)
      .map(([ref, raw]) => ({ at: parseRef(ref), raw }))
      .filter((c) => c.at && c.raw !== "" && c.raw != null)
      .sort((a, b) => a.at.row - b.at.row || a.at.col - b.at.col);
    for (const c of cells) lines.push(`${refName(c.at.col, c.at.row)}\t${escape(c.raw)}`);
  }
  return `${lines.join("\n")}\n`;
}

/** Whether a cell is locked: agents may not change it. */
const isLocked = (sheet, col, row) => sheet.locks.some((r) => inRange(r, col, row));
/** A cell's format as set: the last one that covers it. */
const formatOf = (sheet, col, row) => sheet.formats.findLast((f) => inRange(f.range, col, row))?.format ?? "plain";
/** Sets a range's format, dropping any older format the new one covers. */
function setFormat(sheet, range, format) {
  if (!goodFormat(format)) return;
  sheet.formats = sheet.formats.filter((f) => !inside(f.range, range));
  if (format !== "plain" || sheet.formats.some((f) => overlaps(f.range, range))) sheet.formats.push({ range: { ...range }, format });
}
/** The merged block a cell is in, if any. */
const mergeAt = (sheet, col, row) => (sheet.merges ?? []).find((m) => inRange(m, col, row)) ?? null;
/** The last used row and column of a sheet (0-based), or -1 when it is empty. */
function extent(sheet) {
  let rows = -1;
  let cols = -1;
  for (const ref of Object.keys(sheet.cells)) {
    const at = parseRef(ref);
    if (!at) continue;
    rows = Math.max(rows, at.row);
    cols = Math.max(cols, at.col);
  }
  return { rows, cols };
}

// ---------- values ----------

/** An error a formula can give, shown in the cell. */
class SheetError {
  constructor(code) {
    this.code = code;
  }
  toString() {
    return this.code;
  }
}
const err = (code) => new SheetError(code);
const isError = (v) => v instanceof SheetError;
const fail = (code) => {
  throw err(code);
};

// Dates are numbers of days, as in Excel: 1 January 1900 is 1, and the part after the point is the time of day.
const EPOCH = Date.UTC(1899, 11, 30);
const DAY = 86400000;
const toSerial = (y, m, d) => (Date.UTC(y, m - 1, d) - EPOCH) / DAY;
const fromSerial = (n) => {
  const t = new Date(EPOCH + Math.floor(n) * DAY);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate(), wd: t.getUTCDay() };
};
const todaySerial = () => {
  const t = new Date();
  return toSerial(t.getFullYear(), t.getMonth() + 1, t.getDate());
};
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const monthOf = (word) => MONTHS.findIndex((m) => m.slice(0, 3).toLowerCase() === String(word).slice(0, 3).toLowerCase() && m.toLowerCase().startsWith(String(word).toLowerCase().replace(/\.$/, "")));

/** A date or time typed as text, as a number of days: "2026-12-01", "1 Dec 2026", "Dec 1, 2026", "14:30". */
function readDate(t) {
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(t);
  const time = (h, mi, s) => (Number(h ?? 0) * 3600 + Number(mi ?? 0) * 60 + Number(s ?? 0)) / 86400;
  const ok = (y, mo, d) => mo >= 1 && mo <= 12 && d >= 1 && d <= 31 && y >= 1900 && y <= 9999 && fromSerial(toSerial(y, mo, d)).d === d;
  if (m) {
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (!ok(y, mo, d)) return null;
    return { v: toSerial(y, mo, d) + time(m[4], m[5], m[6]), fmt: m[4] ? "datetime" : "date" };
  }
  m = /^(\d{1,2})\s+([A-Za-z]{3,9}\.?)\s+(\d{4})$/.exec(t);
  if (m && monthOf(m[2]) >= 0 && ok(Number(m[3]), monthOf(m[2]) + 1, Number(m[1]))) return { v: toSerial(Number(m[3]), monthOf(m[2]) + 1, Number(m[1])), fmt: "date" };
  m = /^([A-Za-z]{3,9}\.?)\s+(\d{1,2}),?\s+(\d{4})$/.exec(t);
  if (m && monthOf(m[1]) >= 0 && ok(Number(m[3]), monthOf(m[1]) + 1, Number(m[2]))) return { v: toSerial(Number(m[3]), monthOf(m[1]) + 1, Number(m[2])), fmt: "date" };
  m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([ap]m)?$/i.exec(t);
  if (m) {
    let h = Number(m[1]);
    if (m[4]) h = (h % 12) + (m[4].toLowerCase() === "pm" ? 12 : 0);
    if (h < 24 && Number(m[2]) < 60 && Number(m[3] ?? 0) < 60) return { v: time(h, m[2], m[3]), fmt: "time" };
  }
  return null;
}

/** What was typed, read: a number where it reads as one ("1,200", "$5.50", "12%", "2026-12-01"), true or false, or text. */
function readLiteral(raw) {
  const t = String(raw).trim();
  if (t === "") return { v: "", fmt: "" };
  if (t.startsWith("'")) return { v: String(raw).trim().slice(1), fmt: "" };
  if (/^(true|false)$/i.test(t)) return { v: t.toLowerCase() === "true", fmt: "" };
  const m = /^(-?)\s*([$€£₹¥]?)\s*(-?)(\d{1,3}(,\d{3})+|\d+)?(\.\d+)?\s*(%?)$/.exec(t);
  if (m && (m[4] || m[6])) {
    const n = Number(`${m[1] || m[3] ? "-" : ""}${(m[4] ?? "0").replace(/,/g, "")}${m[6] ?? ""}`);
    if (Number.isFinite(n)) {
      if (m[7]) return { v: n / 100, fmt: "percent" };
      if (m[2]) return { v: n, fmt: `money-${{ $: "USD", "€": "EUR", "£": "GBP", "₹": "INR", "¥": "JPY" }[m[2]]}` };
      return { v: n, fmt: m[5] ? "number" : "" };
    }
  }
  const sci = /^-?\d+(\.\d+)?e[+-]?\d+$/i.exec(t);
  if (sci) return { v: Number(t), fmt: "scientific" };
  const d = readDate(t);
  if (d) return d;
  return { v: String(raw), fmt: "" };
}
/** What was typed, as a value. */
const literal = (raw) => readLiteral(raw).v;

// ---------- formats ----------

/** Whether a format name is one the engine knows: "money", "money.0-EUR", "percent.1", "date". */
function goodFormat(f) {
  const m = /^([a-z]+)(?:\.(\d))?(?:-([A-Z]{3}))?$/.exec(String(f ?? ""));
  return Boolean(m && FORMATS.includes(m[1]) && (!m[3] || m[1] === "money"));
}
/** A format's parts: its kind, decimals (or null for the kind's own) and currency. */
function formatParts(f) {
  const m = /^([a-z]+)(?:\.(\d))?(?:-([A-Z]{3}))?$/.exec(String(f ?? "plain")) ?? [];
  return { kind: FORMATS.includes(m[1]) ? m[1] : "plain", places: m[2] === undefined ? null : Number(m[2]), currency: m[3] ?? "" };
}
const makeFormat = (kind, places, currency) => `${kind}${places === null || places === undefined ? "" : `.${places}`}${kind === "money" && currency ? `-${currency}` : ""}`;
const grouped = (n, min, max) => n.toLocaleString("en-US", { minimumFractionDigits: min, maximumFractionDigits: max });
const pad = (n, w = 2) => String(n).padStart(w, "0");
function showDate(v, withTime, onlyTime) {
  const { y, m, d } = fromSerial(v);
  const secs = Math.round((v - Math.floor(v)) * 86400);
  const tm = `${pad(Math.floor(secs / 3600) % 24)}:${pad(Math.floor(secs / 60) % 60)}`;
  if (onlyTime) return tm;
  const day = `${d} ${MONTHS[m - 1].slice(0, 3)} ${y}`;
  return withTime ? `${day} ${tm}` : day;
}

/** A worked-out value as the cell shows it. */
function show(v, format = "plain") {
  if (isError(v)) return v.code;
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  if (typeof v !== "number") return String(v ?? "");
  const { kind, places, currency } = formatParts(format);
  const sign = v < 0 ? "-" : "";
  switch (kind) {
    case "money": {
      const p = places ?? 2;
      return `${sign}${currency ? (CURRENCIES[currency] ?? `${currency} `) : ""}${grouped(Math.abs(v), p, p)}`;
    }
    case "percent":
      return places === null ? `${grouped(v * 100, 0, 1)}%` : `${grouped(v * 100, places, places)}%`;
    case "number":
      return places === null ? grouped(v, 0, 2) : grouped(v, places, places);
    case "scientific":
      return v.toExponential(places ?? 2).replace("e+", "E+").replace("e-", "E-");
    case "date":
      return v >= 1 && v < 2958466 ? showDate(v) : String(v);
    case "datetime":
      return v >= 1 && v < 2958466 ? showDate(v, true) : String(v);
    case "time":
      return v >= 0 ? showDate(v, false, true) : String(v);
    default:
      return Number.isInteger(v) ? String(v) : String(Math.round(v * 1e6) / 1e6);
  }
}

/** Excel's own format codes, as TEXT() takes them: "0.00", "#,##0", "0%", "yyyy-mm-dd", "d mmm yyyy", "hh:mm". */
function textFormat(v, code) {
  const c = String(code);
  if (/[ydhs]|m{3,}/i.test(c.replace(/"[^"]*"/g, "")) && !/[0#]/.test(c)) {
    if (typeof v !== "number") return String(v);
    const { y, m, d, wd } = fromSerial(v);
    const secs = Math.round((v - Math.floor(v)) * 86400);
    const hh = Math.floor(secs / 3600) % 24;
    const mi = Math.floor(secs / 60) % 60;
    const ss = secs % 60;
    const ampm = /am\/pm/i.test(c);
    const hasTime = /h/i.test(c);
    // For each place in the code, whether the last letter before it is an h: "mm" there means minutes. Worked out in
    // one pass, so a long code costs no more than its length.
    const afterHour = new Uint8Array(c.length + 1);
    for (let i = 0, last = ""; i <= c.length; i++) {
      afterHour[i] = last === "h" ? 1 : 0;
      if (i < c.length && /[a-z]/i.test(c[i])) last = c[i].toLowerCase();
    }
    return c.replace(/am\/pm|yyyy|yy|mmmm|mmm|mm|m|dddd|ddd|dd|d|hh|h|ss|s/gi, (t, at) => {
      const low = t.toLowerCase();
      if (low === "am/pm") return hh < 12 ? "AM" : "PM";
      if (low === "yyyy") return String(y);
      if (low === "yy") return pad(y % 100);
      if (low === "mmmm") return MONTHS[m - 1];
      if (low === "mmm") return MONTHS[m - 1].slice(0, 3);
      // "mm" after an hour is minutes, as in Excel.
      if (low === "mm" || low === "m") return hasTime && afterHour[at] ? pad(mi) : low === "mm" ? pad(m) : String(m);
      if (low === "dddd") return WEEKDAYS[wd];
      if (low === "ddd") return WEEKDAYS[wd].slice(0, 3);
      if (low === "dd") return pad(d);
      if (low === "d") return String(d);
      if (low === "hh") return pad(ampm ? hh % 12 || 12 : hh);
      if (low === "h") return String(ampm ? hh % 12 || 12 : hh);
      if (low === "ss") return pad(ss);
      return String(ss);
    });
  }
  const n = typeof v === "number" ? v : Number(literal(v));
  if (!Number.isFinite(n)) return String(v);
  const pct = c.includes("%");
  const x = pct ? n * 100 : n;
  const num = /[#0,]*0?(\.[0#]+)?/.exec(c.replace(/^[^#0.]*/, ""))?.[0] ?? "0";
  const decimals = (num.split(".")[1] ?? "").length;
  const body = num.includes(",") ? grouped(Math.abs(x), decimals, decimals) : Math.abs(x).toFixed(decimals);
  const before = c.slice(0, c.search(/[#0.]/) < 0 ? 0 : c.search(/[#0.]/)).replace(/"/g, "");
  const after = c.slice(c.search(/[#0.]/) + num.length).replace(/"/g, "");
  return `${x < 0 ? "-" : ""}${before}${body}${after}`;
}

// ---------- formulas ----------

function tokenize(src) {
  const out = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '"') {
      let j = i + 1;
      let text = "";
      while (j < src.length && (src[j] !== '"' || src[j + 1] === '"')) {
        if (src[j] === '"') j++;
        text += src[j++];
      }
      if (j >= src.length) throw err("#ERROR!");
      out.push({ t: "str", v: text });
      i = j + 1;
      continue;
    }
    if (ch === "'") {
      const j = src.indexOf("'", i + 1);
      if (j < 0 || src[j + 1] !== "!") throw err("#ERROR!");
      out.push({ t: "sheet", v: src.slice(i + 1, j) });
      i = j + 2;
      continue;
    }
    if (ch === "#") {
      const e = /^#(N\/A|REF!|VALUE!|DIV\/0!|NAME\?|NUM!|NULL!)/.exec(src.slice(i));
      if (!e) throw err("#ERROR!");
      out.push({ t: "err", v: e[0] });
      i += e[0].length;
      continue;
    }
    const num = /^(\d+(\.\d*)?|\.\d+)(e[+-]?\d+)?/i.exec(src.slice(i));
    // A number followed by ":" is a row in a range of whole rows ("2:5").
    if (num && !/^[A-Za-z_]/.test(src.slice(i + num[0].length))) {
      out.push({ t: "num", v: Number(num[0]), text: num[0] });
      i += num[0].length;
      continue;
    }
    const word = /^[A-Za-z_$][A-Za-z0-9_.$]*/.exec(src.slice(i));
    if (word) {
      i += word[0].length;
      if (src[i] === "!") {
        out.push({ t: "sheet", v: word[0] });
        i++;
      } else out.push({ t: "word", v: word[0] });
      continue;
    }
    const two = src.slice(i, i + 2);
    if (["<=", ">=", "<>"].includes(two)) {
      out.push({ t: "op", v: two });
      i += 2;
      continue;
    }
    if ("+-*/^&=<>(),:%;{}".includes(ch)) {
      out.push({ t: "op", v: ch === ";" ? "," : ch });
      i++;
      continue;
    }
    throw err("#ERROR!");
  }
  return out;
}

/** A formula's text (after the "=") as a tree. Throws a SheetError when it cannot be read. */
function parseFormula(src, names = {}) {
  const toks = tokenize(src);
  let p = 0;
  const peek = () => toks[p];
  const isOp = (v) => peek()?.t === "op" && peek().v === v;
  const take = (v) => (isOp(v) ? (p++, true) : false);
  const need = (v) => {
    if (!take(v)) throw err("#ERROR!");
  };
  const binary = (next, ops) => () => {
    let left = next();
    while (peek()?.t === "op" && ops.includes(peek().v)) {
      const op = toks[p++].v;
      left = { k: "bin", op, a: left, b: next() };
    }
    return left;
  };
  const colOnly = (w) => /^\$?[A-Za-z]{1,2}$/.test(w) && colIndex(w.replace("$", "")) < MAX_COLS;
  const primary = () => {
    const t = toks[p++];
    if (!t) throw err("#ERROR!");
    if (t.t === "num") {
      // Whole rows: 2:5
      if (isOp(":") && toks[p + 1]?.t === "num") {
        const r = parseRange(`${t.text}:${toks[p + 1].text}`);
        p += 2;
        if (!r) throw err("#REF!");
        return { k: "range", sheet: null, ...r, whole: "rows" };
      }
      return { k: "num", v: t.v };
    }
    if (t.t === "str") return { k: "str", v: t.v };
    if (t.t === "err") return { k: "err", v: t.v };
    if (t.t === "op" && t.v === "(") {
      const e = compare();
      need(")");
      return e;
    }
    if (t.t === "op" && t.v === "{") {
      // An array typed in a formula: {1,2,3}
      const items = [];
      if (!take("}")) {
        do items.push(compare());
        while (take(","));
        need("}");
      }
      return { k: "list", items };
    }
    let sheet = null;
    let word = t;
    if (t.t === "sheet") {
      sheet = t.v;
      word = toks[p++];
    }
    if (word?.t === "num" && sheet && isOp(":") && toks[p + 1]?.t === "num") {
      const r = parseRange(`${word.text}:${toks[p + 1].text}`);
      p += 2;
      if (!r) throw err("#REF!");
      return { k: "range", sheet, ...r, whole: "rows" };
    }
    if (word?.t !== "word") throw err("#ERROR!");
    if (!sheet && isOp("(")) {
      p++;
      const args = [];
      if (!take(")")) {
        do args.push(isOp(",") || isOp(")") ? { k: "blank" } : compare());
        while (take(","));
        need(")");
      }
      return { k: "call", name: word.v.toUpperCase(), args };
    }
    // Whole columns: B:D
    if (colOnly(word.v) && isOp(":") && toks[p + 1]?.t === "word" && colOnly(toks[p + 1].v)) {
      const r = parseRange(`${word.v}:${toks[p + 1].v}`);
      p += 2;
      return { k: "range", sheet, ...r, whole: "cols" };
    }
    const from = parseRef(word.v);
    if (!from) {
      if (!sheet && /^(true|false)$/i.test(word.v)) return { k: "bool", v: word.v.toLowerCase() === "true" };
      const named = !sheet && names[word.v.toUpperCase()];
      if (named) return { k: "range", sheet: named.sheet, ...named.range };
      throw err(sheet ? "#REF!" : "#NAME?");
    }
    if (isOp(":") && toks[p + 1]?.t === "word" && parseRef(toks[p + 1].v)) {
      const to = parseRef(toks[p + 1].v);
      p += 2;
      return { k: "range", sheet, c1: Math.min(from.col, to.col), r1: Math.min(from.row, to.row), c2: Math.max(from.col, to.col), r2: Math.max(from.row, to.row) };
    }
    return { k: "ref", sheet, col: from.col, row: from.row };
  };
  const percent = () => {
    let e = primary();
    while (take("%")) e = { k: "pct", a: e };
    return e;
  };
  const power = () => {
    let base = percent();
    while (take("^")) base = { k: "bin", op: "^", a: base, b: unaryNoPower() };
    return base;
  };
  const unaryNoPower = () => (take("-") ? { k: "neg", a: unaryNoPower() } : take("+") ? unaryNoPower() : percent());
  const unary = () => (take("-") ? { k: "neg", a: unary() } : take("+") ? unary() : power());
  const product = binary(unary, ["*", "/"]);
  const sum = binary(product, ["+", "-"]);
  const concat = binary(sum, ["&"]);
  const compare = binary(concat, ["=", "<>", "<", ">", "<=", ">="]);
  const tree = compare();
  if (p < toks.length) throw err("#ERROR!");
  return tree;
}

const num = (v) => {
  if (isError(v)) throw v;
  if (typeof v === "number") return v;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (v === "" || v == null) return 0;
  const n = literal(v);
  if (typeof n === "number") return n;
  throw err("#VALUE!");
};
const text = (v) => {
  if (isError(v)) throw v;
  return typeof v === "boolean" ? (v ? "TRUE" : "FALSE") : typeof v === "number" ? show(v) : String(v ?? "");
};
const truthy = (v) => {
  if (isError(v)) throw v;
  if (typeof v === "string") {
    if (v === "") return false;
    if (/^(true|false)$/i.test(v)) return v.toLowerCase() === "true";
    throw err("#VALUE!");
  }
  return Boolean(v);
};
const flat = (args) => args.flatMap((a) => (Array.isArray(a) ? a.flat() : [a]));
const grid = (a) => (Array.isArray(a) ? a : [[a]]);
const numbers = (args) =>
  flat(args).flatMap((v) => {
    if (isError(v)) throw v;
    return typeof v === "number" ? [v] : [];
  });
// Numbers typed straight into a function count, as in Excel: =SUM(1,"2") is 3.
const numbersLoose = (args) => args.flatMap((a) => (Array.isArray(a) ? numbers([a]) : a === "" || a == null ? [] : typeof a === "boolean" ? [a ? 1 : 0] : [num(a)]));
// Excel's wildcards: * is any run of characters, ? any one, ~* and ~? the characters themselves. Matched piece by
// piece rather than as a regular expression, so a pattern with many stars can't make the match take forever.
/** A pattern as the pieces between its stars, each a list of characters where null stands for ?. */
function globParts(pattern) {
  const parts = [[]];
  const p = String(pattern).toLowerCase();
  for (let i = 0; i < p.length; i++) {
    if (p[i] === "~" && (p[i + 1] === "*" || p[i + 1] === "?")) parts.at(-1).push(p[++i]);
    else if (p[i] === "*") parts.push([]);
    else parts.at(-1).push(p[i] === "?" ? null : p[i]);
  }
  return parts;
}
const pieceAt = (t, i, piece) => i + piece.length <= t.length && piece.every((ch, k) => ch === null || t[i + k] === ch);
const pieceFrom = (t, from, piece) => {
  for (let i = from; i + piece.length <= t.length; i++) if (pieceAt(t, i, piece)) return i;
  return -1;
};
/**
 * Where a pattern is found in some text, from a given place: the first place it starts, or -1. With `whole`, it must
 * cover the whole text. The earliest place each piece fits is always the best one, so one pass is enough.
 */
function globFind(parts, text, from = 0, whole = false) {
  const t = String(text).toLowerCase();
  const first = parts[0];
  if (parts.length === 1) return whole ? (t.length === first.length && pieceAt(t, 0, first) ? 0 : -1) : pieceFrom(t, from, first);
  const start = whole ? (pieceAt(t, 0, first) ? 0 : -1) : pieceFrom(t, from, first);
  if (start < 0) return -1;
  let at = start + first.length;
  for (const piece of parts.slice(1, -1)) {
    const k = pieceFrom(t, at, piece);
    if (k < 0) return -1;
    at = k + piece.length;
  }
  const last = parts.at(-1);
  if (whole) return t.length - last.length >= at && pieceAt(t, t.length - last.length, last) ? start : -1;
  return pieceFrom(t, at, last) < 0 ? -1 : start;
}
/** The longest text a cell can hold, as in Excel. Longer results are #VALUE!, so formulas can't build huge strings. */
const MAX_TEXT = 32767;
const capped = (t) => (t.length > MAX_TEXT ? fail("#VALUE!") : t);
const wildcard = (pattern) => ((parts) => ({ test: (v) => globFind(parts, v, 0, true) === 0 }))(globParts(pattern));
/** A condition as SUMIF and COUNTIF take it: ">100", "<>Paid", "Paid", "Pa*", 5. */
function matcher(cond) {
  if (typeof cond === "number" || typeof cond === "boolean") return (v) => (typeof v === "string" ? literal(v) : v) === cond;
  const m = /^(<=|>=|<>|<|>|=)?([\s\S]*)$/.exec(text(cond));
  const op = m[1] || "=";
  const want = literal(m[2]);
  const pattern = typeof want === "string" && /[*?]/.test(want) ? wildcard(want) : null;
  return (v) => {
    const got = typeof v === "string" ? literal(v) : v;
    if (typeof want === "number") {
      if (typeof got !== "number") return op === "<>";
      return op === "=" ? got === want : op === "<>" ? got !== want : op === "<" ? got < want : op === ">" ? got > want : op === "<=" ? got <= want : got >= want;
    }
    if (m[2] === "" && (op === "=" || op === "<>")) return op === "=" ? got === "" || got == null : got !== "" && got != null;
    const g = String(got ?? "").toLowerCase();
    const w = String(want).toLowerCase();
    const same = pattern ? pattern.test(String(got ?? "")) : g === w;
    return op === "=" ? same : op === "<>" ? !same : op === "<" ? g < w : op === ">" ? g > w : op === "<=" ? g <= w : g >= w;
  };
}
const round = (n, places, how) => {
  const f = 10 ** Math.trunc(places);
  const x = n * f;
  return (how === "up" ? Math.sign(x) * Math.ceil(Math.abs(x) - 1e-9) : how === "down" ? Math.sign(x) * Math.floor(Math.abs(x) + 1e-9) : Math.sign(x) * Math.round(Math.abs(x) + 1e-9)) / f;
};
const ifs = (a, from) => {
  // Pairs of (range, condition) from position `from`; gives which cells pass every condition.
  const ranges = [];
  for (let i = from; i + 1 < a.length; i += 2) ranges.push({ cells: flat([a[i]]), test: matcher(a[i + 1]) });
  if (!ranges.length) fail("#VALUE!");
  const n = ranges[0].cells.length;
  if (ranges.some((r) => r.cells.length !== n)) fail("#VALUE!");
  return Array.from({ length: n }, (_, i) => ranges.every((r) => r.test(r.cells[i])));
};
const mean = (ns) => (ns.length ? ns.reduce((s, n) => s + n, 0) / ns.length : fail("#DIV/0!"));
const variance = (ns, sample) => {
  if (ns.length < (sample ? 2 : 1)) fail("#DIV/0!");
  const m = mean(ns);
  return ns.reduce((s, n) => s + (n - m) ** 2, 0) / (ns.length - (sample ? 1 : 0));
};
const sorted = (ns) => [...ns].sort((a, b) => a - b);
const percentile = (ns, k) => {
  if (!ns.length || k < 0 || k > 1) fail("#NUM!");
  const s = sorted(ns);
  const at = k * (s.length - 1);
  const lo = Math.floor(at);
  return s[lo] + (s[Math.min(lo + 1, s.length - 1)] - s[lo]) * (at - lo);
};
const gcd = (a, b) => (b ? gcd(b, a % b) : Math.abs(a));
const fact = (n) => (n < 0 ? fail("#NUM!") : n > 170 ? fail("#NUM!") : Array.from({ length: Math.floor(n) }, (_, i) => i + 1).reduce((s, x) => s * x, 1));
const intArg = (v) => Math.trunc(num(v));
/** The last day a date can be, 31 December 9999, as in Excel. Dates outside 0..MAX_DATE are #NUM!. */
const MAX_DATE = 2958465;
const dateArg = (v) => {
  const n = typeof v === "string" ? literal(v) : v;
  if (typeof n !== "number") fail("#VALUE!");
  if (!(n >= 0 && n <= MAX_DATE)) fail("#NUM!");
  return Math.floor(n);
};
const addMonths = (serial, months) => {
  const { y, m, d } = fromSerial(serial);
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const last = fromSerial(toSerial(ny, nm + 1, 1) - 1).d;
  return toSerial(ny, nm, Math.min(d, last));
};
const workday = (d) => ((wd) => wd !== 0 && wd !== 6)(fromSerial(d).wd);
const holidaysOf = (v) => new Set(v === undefined ? [] : numbers([v]).map(Math.floor));
// Lookups compare as Excel does: numbers with numbers, text without regard to capitals.
const same = (a, b) => (typeof a === "number" || typeof b === "number" ? num(a === "" ? NaN : a) === num(b === "" ? NaN : b) : String(a).toLowerCase() === String(b).toLowerCase());
const sameSafe = (a, b) => {
  try {
    if (typeof a === "string" && typeof b === "number") return literal(a) === b;
    if (typeof b === "string" && typeof a === "number") return literal(b) === a;
    return same(a, b);
  } catch {
    return false;
  }
};
const less = (a, b) => (typeof a === "number" && typeof b === "number" ? a < b : typeof a === "number" ? true : typeof b === "number" ? false : String(a).toLowerCase() < String(b).toLowerCase());
/** Where `want` is in a list: exactly (with * and ?), or the last one not larger in a sorted list. */
function findIn(list, want, mode = 0) {
  if (mode === 0) {
    const pattern = typeof want === "string" && /[*?]/.test(want) ? wildcard(want) : null;
    const i = list.findIndex((v) => (pattern ? pattern.test(String(v)) : sameSafe(v, want)));
    return i;
  }
  let best = -1;
  for (let i = 0; i < list.length; i++) {
    const v = list[i];
    if (v === "" || v == null) continue;
    if (mode === 1 ? !less(want, v) : !less(v, want)) best = i;
    else break;
  }
  return best;
}
const npv = (rate, flows) => flows.reduce((s, f, i) => s + f / (1 + rate) ** (i + 1), 0);
const pmt = (rate, n, pv, fv = 0, type = 0) => (rate === 0 ? -(pv + fv) / n : (-(rate * (fv + pv * (1 + rate) ** n)) / ((1 + rate * type) * ((1 + rate) ** n - 1))));
const fvOf = (rate, n, pmtv, pv = 0, type = 0) => (rate === 0 ? -(pv + pmtv * n) : -(pv * (1 + rate) ** n + (pmtv * (1 + rate * type) * ((1 + rate) ** n - 1)) / rate));
const pvOf = (rate, n, pmtv, fv = 0, type = 0) => (rate === 0 ? -(fv + pmtv * n) : -(fv + (pmtv * (1 + rate * type) * ((1 + rate) ** n - 1)) / rate) / (1 + rate) ** n);
const solve = (f, guess) => {
  // Newton's method, as Excel works out IRR and RATE.
  let x = guess;
  for (let i = 0; i < 100; i++) {
    const y = f(x);
    const dy = (f(x + 1e-6) - y) / 1e-6;
    if (!Number.isFinite(dy) || dy === 0) break;
    const next = x - y / dy;
    if (Math.abs(next - x) < 1e-10) return next;
    x = next;
  }
  return Math.abs(f(x)) < 1e-6 ? x : fail("#NUM!");
};
const ipmt = (rate, per, n, pv, fv = 0, type = 0) => {
  const p = pmt(rate, n, pv, fv, type);
  if (per === 1 && type === 1) return 0;
  const balance = fvOf(rate, per - 1, p, pv, type);
  return (type === 1 ? balance / (1 + rate) : balance) * rate;
};

const FUNCTIONS = {
  // maths
  SUM: (a) => numbersLoose(a).reduce((s, n) => s + n, 0),
  SUMSQ: (a) => numbersLoose(a).reduce((s, n) => s + n * n, 0),
  PRODUCT: (a) => numbersLoose(a).reduce((s, n) => s * n, 1),
  SUMPRODUCT: (a) => {
    const lists = a.map((x) => flat([x]));
    if (lists.some((l) => l.length !== lists[0].length)) fail("#VALUE!");
    return lists[0].reduce((s, _, i) => s + lists.reduce((p, l) => p * (typeof l[i] === "number" ? l[i] : 0), 1), 0);
  },
  SUMIF: (a) => {
    const test = matcher(a[1]);
    const over = flat([a[0]]);
    const add = a.length > 2 ? flat([a[2]]) : over;
    return over.reduce((s, v, i) => (test(v) && typeof add[i] === "number" ? s + add[i] : s), 0);
  },
  SUMIFS: (a) => ((pass, add) => add.reduce((s, v, i) => (pass[i] && typeof v === "number" ? s + v : s), 0))(ifs(a, 1), flat([a[0]])),
  ROUND: (a) => round(num(a[0]), a.length > 1 ? num(a[1]) : 0),
  ROUNDUP: (a) => round(num(a[0]), a.length > 1 ? num(a[1]) : 0, "up"),
  ROUNDDOWN: (a) => round(num(a[0]), a.length > 1 ? num(a[1]) : 0, "down"),
  MROUND: (a) => ((n, m) => (m === 0 ? 0 : Math.round(n / m + 1e-12) * m))(num(a[0]), num(a[1])),
  CEILING: (a) => ((n, m) => (m === 0 ? 0 : Math.ceil(n / m - 1e-12) * m))(num(a[0]), a.length > 1 ? num(a[1]) : 1),
  FLOOR: (a) => ((n, m) => (m === 0 ? 0 : Math.floor(n / m + 1e-12) * m))(num(a[0]), a.length > 1 ? num(a[1]) : 1),
  INT: (a) => Math.floor(num(a[0])),
  TRUNC: (a) => round(num(a[0]), a.length > 1 ? num(a[1]) : 0, "down"),
  ABS: (a) => Math.abs(num(a[0])),
  SIGN: (a) => Math.sign(num(a[0])),
  MOD: (a) => ((n, d) => (d === 0 ? fail("#DIV/0!") : n - d * Math.floor(n / d)))(num(a[0]), num(a[1])),
  QUOTIENT: (a) => ((n, d) => (d === 0 ? fail("#DIV/0!") : Math.trunc(n / d)))(num(a[0]), num(a[1])),
  POWER: (a) => num(a[0]) ** num(a[1]),
  SQRT: (a) => ((n) => (n < 0 ? fail("#NUM!") : Math.sqrt(n)))(num(a[0])),
  EXP: (a) => Math.exp(num(a[0])),
  LN: (a) => ((n) => (n <= 0 ? fail("#NUM!") : Math.log(n)))(num(a[0])),
  LOG: (a) => ((n, b) => (n <= 0 || b <= 0 || b === 1 ? fail("#NUM!") : Math.log(n) / Math.log(b)))(num(a[0]), a.length > 1 ? num(a[1]) : 10),
  LOG10: (a) => ((n) => (n <= 0 ? fail("#NUM!") : Math.log10(n)))(num(a[0])),
  PI: () => Math.PI,
  RAND: () => Math.random(),
  RANDBETWEEN: (a) => ((lo, hi) => Math.floor(Math.random() * (hi - lo + 1)) + lo)(Math.ceil(num(a[0])), Math.floor(num(a[1]))),
  FACT: (a) => fact(num(a[0])),
  GCD: (a) => numbersLoose(a).map(Math.trunc).reduce((s, n) => gcd(s, n), 0),
  LCM: (a) => numbersLoose(a).map(Math.trunc).reduce((s, n) => (s === 0 || n === 0 ? 0 : Math.abs(s * n) / gcd(s, n)), 1),
  EVEN: (a) => ((n) => Math.sign(n) * Math.ceil(Math.abs(n) / 2) * 2)(num(a[0])),
  ODD: (a) => ((n) => ((x) => Math.sign(n || 1) * (x % 2 ? x : x + 1))(Math.ceil(Math.abs(n))))(num(a[0])),
  SIN: (a) => Math.sin(num(a[0])),
  COS: (a) => Math.cos(num(a[0])),
  TAN: (a) => Math.tan(num(a[0])),
  ASIN: (a) => Math.asin(num(a[0])),
  ACOS: (a) => Math.acos(num(a[0])),
  ATAN: (a) => Math.atan(num(a[0])),
  ATAN2: (a) => Math.atan2(num(a[1]), num(a[0])),
  DEGREES: (a) => (num(a[0]) * 180) / Math.PI,
  RADIANS: (a) => (num(a[0]) * Math.PI) / 180,
  // statistics
  AVERAGE: (a) => mean(numbersLoose(a)),
  AVERAGEA: (a) => mean(flat(a).filter((v) => v !== "" && v != null).map((v) => (typeof v === "number" ? v : typeof v === "boolean" ? Number(v) : 0))),
  AVERAGEIF: (a) => {
    const test = matcher(a[1]);
    const over = flat([a[0]]);
    const add = a.length > 2 ? flat([a[2]]) : over;
    return mean(over.flatMap((v, i) => (test(v) && typeof add[i] === "number" ? [add[i]] : [])));
  },
  AVERAGEIFS: (a) => ((pass, add) => mean(add.flatMap((v, i) => (pass[i] && typeof v === "number" ? [v] : []))))(ifs(a, 1), flat([a[0]])),
  MIN: (a) => ((ns) => (ns.length ? Math.min(...ns) : 0))(numbersLoose(a)),
  MAX: (a) => ((ns) => (ns.length ? Math.max(...ns) : 0))(numbersLoose(a)),
  MINIFS: (a) => ((pass, over) => ((ns) => (ns.length ? Math.min(...ns) : 0))(over.filter((v, i) => pass[i] && typeof v === "number")))(ifs(a, 1), flat([a[0]])),
  MAXIFS: (a) => ((pass, over) => ((ns) => (ns.length ? Math.max(...ns) : 0))(over.filter((v, i) => pass[i] && typeof v === "number")))(ifs(a, 1), flat([a[0]])),
  COUNT: (a) => flat(a).filter((v) => typeof v === "number").length,
  COUNTA: (a) => flat(a).filter((v) => v !== "" && v != null).length,
  COUNTBLANK: (a) => flat(a).filter((v) => v === "" || v == null).length,
  COUNTIF: (a) => ((test) => flat([a[0]]).filter((v) => test(v)).length)(matcher(a[1])),
  COUNTIFS: (a) => ifs(a, 0).filter(Boolean).length,
  MEDIAN: (a) => percentile(numbersLoose(a), 0.5),
  MODE: (a) => {
    const ns = numbersLoose(a);
    const counts = new Map();
    for (const n of ns) counts.set(n, (counts.get(n) ?? 0) + 1);
    let best = null;
    for (const [n, c] of counts) if (c > 1 && (best === null || c > counts.get(best))) best = n;
    return best === null ? fail("#N/A") : best;
  },
  STDEV: (a) => Math.sqrt(variance(numbersLoose(a), true)),
  STDEVP: (a) => Math.sqrt(variance(numbersLoose(a), false)),
  VAR: (a) => variance(numbersLoose(a), true),
  VARP: (a) => variance(numbersLoose(a), false),
  LARGE: (a) => ((ns, k) => (k < 1 || k > ns.length ? fail("#NUM!") : sorted(ns)[ns.length - k]))(numbers([a[0]]), intArg(a[1])),
  SMALL: (a) => ((ns, k) => (k < 1 || k > ns.length ? fail("#NUM!") : sorted(ns)[k - 1]))(numbers([a[0]]), intArg(a[1])),
  RANK: (a) => {
    const n = num(a[0]);
    const ns = numbers([a[1]]);
    if (!ns.includes(n)) fail("#N/A");
    const up = a.length > 2 && truthy(a[2]);
    return ns.filter((x) => (up ? x < n : x > n)).length + 1;
  },
  PERCENTILE: (a) => percentile(numbers([a[0]]), num(a[1])),
  QUARTILE: (a) => ((q) => (q < 0 || q > 4 ? fail("#NUM!") : percentile(numbers([a[0]]), q / 4)))(intArg(a[1])),
  CORREL: (a) => {
    const [xs, ys] = [flat([a[0]]), flat([a[1]])];
    if (xs.length !== ys.length) fail("#N/A");
    const pairs = xs.map((x, i) => [x, ys[i]]).filter(([x, y]) => typeof x === "number" && typeof y === "number");
    const mx = mean(pairs.map((p) => p[0]));
    const my = mean(pairs.map((p) => p[1]));
    const sxy = pairs.reduce((s, [x, y]) => s + (x - mx) * (y - my), 0);
    const sx = Math.sqrt(pairs.reduce((s, [x]) => s + (x - mx) ** 2, 0));
    const sy = Math.sqrt(pairs.reduce((s, [, y]) => s + (y - my) ** 2, 0));
    return sx && sy ? sxy / (sx * sy) : fail("#DIV/0!");
  },
  SLOPE: (a) => line(a[0], a[1]).slope,
  INTERCEPT: (a) => line(a[0], a[1]).intercept,
  FORECAST: (a) => ((l) => l.intercept + l.slope * num(a[0]))(line(a[1], a[2])),
  // text
  CONCAT: (a) => capped(flat(a).map(text).join("")),
  CONCATENATE: (a) => capped(flat(a).map(text).join("")),
  TEXTJOIN: (a) => ((sep, skip) => capped(flat(a.slice(2)).filter((v) => !(skip && (v === "" || v == null))).map(text).join(sep)))(text(a[0]), truthy(a[1])),
  LEN: (a) => text(a[0]).length,
  UPPER: (a) => text(a[0]).toUpperCase(),
  LOWER: (a) => text(a[0]).toLowerCase(),
  PROPER: (a) => text(a[0]).toLowerCase().replace(/(^|[^\p{L}'])(\p{L})/gu, (_, b, c) => b + c.toUpperCase()),
  LEFT: (a) => text(a[0]).slice(0, a.length > 1 ? Math.max(0, intArg(a[1])) : 1),
  RIGHT: (a) => ((t, n) => (n <= 0 ? "" : t.slice(-n)))(text(a[0]), a.length > 1 ? intArg(a[1]) : 1),
  MID: (a) => ((t, s, n) => (s < 1 || n < 0 ? fail("#VALUE!") : t.slice(s - 1, s - 1 + n)))(text(a[0]), intArg(a[1]), intArg(a[2])),
  TRIM: (a) => text(a[0]).replace(/ +/g, " ").trim(),
  CLEAN: (a) => text(a[0]).replace(/[\x00-\x1f]/g, ""),
  SUBSTITUTE: (a) => {
    const [t, from, to] = [text(a[0]), text(a[1]), text(a[2])];
    if (!from) return t;
    if (a.length < 4) return (t.split(from).length - 1) * (to.length - from.length) + t.length > MAX_TEXT ? fail("#VALUE!") : t.split(from).join(to);
    const nth = intArg(a[3]);
    let at = -1;
    for (let i = 0; i < nth; i++) {
      at = t.indexOf(from, at + 1);
      if (at < 0) return t;
    }
    return t.slice(0, at) + to + t.slice(at + from.length);
  },
  REPLACE: (a) => ((t, s, n, w) => t.slice(0, s - 1) + w + t.slice(s - 1 + n))(text(a[0]), intArg(a[1]), intArg(a[2]), text(a[3])),
  FIND: (a) => ((i) => (i < 0 ? fail("#VALUE!") : i + 1))(text(a[1]).indexOf(text(a[0]), a.length > 2 ? intArg(a[2]) - 1 : 0)),
  SEARCH: (a) => {
    const t = text(a[1]);
    const from = a.length > 2 ? intArg(a[2]) - 1 : 0;
    const want = text(a[0]);
    const i = /[*?]/.test(want) ? globFind(globParts(want), t, Math.max(0, from)) : t.toLowerCase().indexOf(want.toLowerCase(), from);
    return i < 0 ? fail("#VALUE!") : i + 1;
  },
  REPT: (a) => ((t, n) => (n < 0 || t.length * n > 32767 ? fail("#VALUE!") : t.repeat(n)))(text(a[0]), intArg(a[1])),
  // Excel's format codes are at most 255 characters.
  TEXT: (a) => (text(a[1]).length > 255 ? fail("#VALUE!") : textFormat(a[0] === "" ? 0 : a[0], text(a[1]))),
  VALUE: (a) => ((v) => (typeof v === "number" ? v : fail("#VALUE!")))(typeof a[0] === "number" ? a[0] : literal(text(a[0]))),
  NUMBERVALUE: (a) => ((v) => (typeof v === "number" ? v : fail("#VALUE!")))(literal(text(a[0]))),
  EXACT: (a) => text(a[0]) === text(a[1]),
  CHAR: (a) => ((n) => (n < 1 || n > 65535 ? fail("#VALUE!") : String.fromCharCode(n)))(intArg(a[0])),
  CODE: (a) => ((t) => (t ? t.charCodeAt(0) : fail("#VALUE!")))(text(a[0])),
  UNICHAR: (a) => ((n) => (n < 1 || n > 0x10ffff ? fail("#VALUE!") : String.fromCodePoint(n)))(intArg(a[0])),
  T: (a) => (typeof a[0] === "string" ? a[0] : ""),
  N: (a) => (typeof a[0] === "number" ? a[0] : typeof a[0] === "boolean" ? Number(a[0]) : 0),
  DOLLAR: (a) => show(round(num(a[0]), a.length > 1 ? num(a[1]) : 2), makeFormat("money", a.length > 1 ? Math.max(0, intArg(a[1])) : 2, "USD")),
  FIXED: (a) => ((p) => (a.length > 2 && truthy(a[2]) ? round(num(a[0]), p).toFixed(Math.max(0, p)) : grouped(round(num(a[0]), p), Math.max(0, p), Math.max(0, p))))(a.length > 1 ? intArg(a[1]) : 2),
  // dates and times
  TODAY: () => todaySerial(),
  NOW: () => ((t) => todaySerial() + (t.getHours() * 3600 + t.getMinutes() * 60 + t.getSeconds()) / 86400)(new Date()),
  DATE: (a) => {
    const [y, m, d] = [intArg(a[0]), intArg(a[1]), intArg(a[2])];
    const year = y < 1900 ? y + 1900 : y;
    const s = toSerial(year, 1, 1);
    const withMonths = addMonths(s, m - 1);
    return withMonths + d - 1;
  },
  TIME: (a) => (((intArg(a[0]) * 3600 + intArg(a[1]) * 60 + intArg(a[2])) / 86400) % 1 + 1) % 1,
  YEAR: (a) => fromSerial(dateArg(a[0])).y,
  MONTH: (a) => fromSerial(dateArg(a[0])).m,
  DAY: (a) => fromSerial(dateArg(a[0])).d,
  HOUR: (a) => Math.floor((((num(a[0]) % 1) + 1) % 1) * 24 + 1e-9),
  MINUTE: (a) => Math.floor(((((num(a[0]) % 1) + 1) % 1) * 1440 + 1e-9) % 60),
  SECOND: (a) => Math.round(((((num(a[0]) % 1) + 1) % 1) * 86400) % 60) % 60,
  WEEKDAY: (a) => {
    const wd = fromSerial(dateArg(a[0])).wd;
    const type = a.length > 1 ? intArg(a[1]) : 1;
    return type === 2 ? ((wd + 6) % 7) + 1 : type === 3 ? (wd + 6) % 7 : wd + 1;
  },
  WEEKNUM: (a) => {
    const d = dateArg(a[0]);
    const jan1 = toSerial(fromSerial(d).y, 1, 1);
    const start = a.length > 1 && intArg(a[1]) === 2 ? 1 : 0;
    const offset = (fromSerial(jan1).wd - start + 7) % 7;
    return Math.floor((d - jan1 + offset) / 7) + 1;
  },
  ISOWEEKNUM: (a) => {
    const d = dateArg(a[0]);
    const thursday = d - ((fromSerial(d).wd + 6) % 7) + 3;
    const jan1 = toSerial(fromSerial(thursday).y, 1, 1);
    return Math.floor((thursday - jan1) / 7) + 1;
  },
  EDATE: (a) => addMonths(dateArg(a[0]), intArg(a[1])),
  EOMONTH: (a) => ((s) => toSerial(fromSerial(s).y, fromSerial(s).m + 1, 1) - 1)(addMonths(dateArg(a[0]), intArg(a[1]))),
  DAYS: (a) => dateArg(a[0]) - dateArg(a[1]),
  DATEDIF: (a) => {
    const [s, e] = [dateArg(a[0]), dateArg(a[1])];
    if (e < s) fail("#NUM!");
    const unit = text(a[2]).toUpperCase();
    const A = fromSerial(s);
    const B = fromSerial(e);
    const months = (B.y - A.y) * 12 + (B.m - A.m) - (B.d < A.d ? 1 : 0);
    if (unit === "D") return e - s;
    if (unit === "M") return months;
    if (unit === "Y") return Math.floor(months / 12);
    if (unit === "YM") return months % 12;
    if (unit === "MD") return B.d >= A.d ? B.d - A.d : e - addMonths(s, months);
    if (unit === "YD") return e - addMonths(s, Math.floor(months / 12) * 12);
    return fail("#NUM!");
  },
  NETWORKDAYS: (a) => {
    const [s, e] = [dateArg(a[0]), dateArg(a[1])];
    const off = holidaysOf(a[2]);
    let n = 0;
    for (let d = Math.min(s, e); d <= Math.max(s, e); d++) if (workday(d) && !off.has(d)) n++;
    return s <= e ? n : -n;
  },
  WORKDAY: (a) => {
    let d = dateArg(a[0]);
    let left = intArg(a[1]);
    // Every step moves the date by a day, so a count bigger than the whole calendar can only run off its end.
    if (Math.abs(left) > MAX_DATE) fail("#NUM!");
    const off = holidaysOf(a[2]);
    const step = left < 0 ? -1 : 1;
    while (left !== 0) {
      d += step;
      if (d < 0 || d > MAX_DATE) fail("#NUM!");
      if (workday(d) && !off.has(d)) left -= step;
    }
    return d;
  },
  DATEVALUE: (a) => ((d) => (d && d.fmt !== "time" ? Math.floor(d.v) : fail("#VALUE!")))(readDate(text(a[0]).trim())),
  TIMEVALUE: (a) => ((d) => (d ? d.v % 1 : fail("#VALUE!")))(readDate(text(a[0]).trim())),
  YEARFRAC: (a) => Math.abs(dateArg(a[1]) - dateArg(a[0])) / (a.length > 2 && intArg(a[2]) === 1 ? 365.25 : a.length > 2 && intArg(a[2]) === 3 ? 365 : a.length > 2 && intArg(a[2]) === 2 ? 360 : 360) * (a.length > 2 && intArg(a[2]) !== 0 ? 1 : 1),
  // logic
  AND: (a) => flat(a).filter((v) => v !== "").every(truthy),
  OR: (a) => flat(a).filter((v) => v !== "").some(truthy),
  XOR: (a) => flat(a).filter((v) => v !== "").filter(truthy).length % 2 === 1,
  NOT: (a) => !truthy(a[0]),
  TRUE: () => true,
  FALSE: () => false,
  NA: () => fail("#N/A"),
  // lookups
  VLOOKUP: (a) => {
    const table = grid(a[1]);
    const col = intArg(a[2]);
    if (col < 1 || col > (table[0]?.length ?? 0)) fail("#REF!");
    const exact = a.length > 3 && a[3] !== "" ? !truthy(a[3]) : false;
    const i = findIn(table.map((r) => r[0]), a[0], exact ? 0 : 1);
    return i < 0 ? fail("#N/A") : table[i][col - 1];
  },
  HLOOKUP: (a) => {
    const table = grid(a[1]);
    const row = intArg(a[2]);
    if (row < 1 || row > table.length) fail("#REF!");
    const exact = a.length > 3 && a[3] !== "" ? !truthy(a[3]) : false;
    const i = findIn(table[0], a[0], exact ? 0 : 1);
    return i < 0 ? fail("#N/A") : table[row - 1][i];
  },
  XLOOKUP: (a) => {
    const look = flat([a[1]]);
    const back = grid(a[2]);
    const tall = back.length === look.length;
    const mode = a.length > 4 && a[4] !== "" ? intArg(a[4]) : 0;
    let i = mode === 0 || mode === 2 ? findIn(look, a[0], 0) : -1;
    if (mode === -1 || mode === 1) {
      i = findIn(look, a[0], 0);
      if (i < 0) {
        let best = -1;
        look.forEach((v, j) => {
          if (typeof v !== typeof a[0] || v === "") return;
          if (mode === -1 ? less(v, a[0]) && (best < 0 || less(look[best], v)) : less(a[0], v) && (best < 0 || less(v, look[best]))) best = j;
        });
        i = best;
      }
    }
    if (i < 0) return a.length > 3 && a[3] !== "" ? a[3] : fail("#N/A");
    return tall ? back[i][0] : back[0][i];
  },
  LOOKUP: (a) => {
    const look = flat([a[1]]);
    const back = a.length > 2 ? flat([a[2]]) : look;
    const i = findIn(look, a[0], 1);
    return i < 0 ? fail("#N/A") : back[i];
  },
  MATCH: (a) => {
    const list = flat([a[1]]);
    const mode = a.length > 2 ? intArg(a[2]) : 1;
    const i = findIn(list, a[0], mode === 0 ? 0 : mode > 0 ? 1 : -1);
    return i < 0 ? fail("#N/A") : i + 1;
  },
  XMATCH: (a) => ((i) => (i < 0 ? fail("#N/A") : i + 1))(findIn(flat([a[1]]), a[0], 0)),
  INDEX: (a) => {
    const g = grid(a[0]);
    let r = a.length > 1 && a[1] !== "" ? intArg(a[1]) : 1;
    let c = a.length > 2 && a[2] !== "" ? intArg(a[2]) : 1;
    if (g.length === 1 && a.length === 2) [r, c] = [1, r];
    if (r < 1 || c < 1 || r > g.length || c > g[0].length) fail("#REF!");
    return g[r - 1][c - 1];
  },
  CHOOSE: (a) => ((i) => (i < 1 || i >= a.length ? fail("#VALUE!") : a[i]))(intArg(a[0])),
  ROWS: (a) => grid(a[0]).length,
  COLUMNS: (a) => grid(a[0])[0]?.length ?? 0,
  UNIQUE: (a) => ((seen) => flat([a[0]]).filter((v) => !seen.has(String(v).toLowerCase()) && seen.add(String(v).toLowerCase())).length)(new Set()),
  // checks
  ISBLANK: (a) => a[0] === "" || a[0] == null,
  ISNUMBER: (a) => typeof a[0] === "number",
  ISTEXT: (a) => typeof a[0] === "string" && a[0] !== "",
  ISNONTEXT: (a) => !(typeof a[0] === "string" && a[0] !== ""),
  ISLOGICAL: (a) => typeof a[0] === "boolean",
  ISEVEN: (a) => Math.trunc(num(a[0])) % 2 === 0,
  ISODD: (a) => Math.abs(Math.trunc(num(a[0])) % 2) === 1,
  TYPE: (a) => (typeof a[0] === "number" ? 1 : typeof a[0] === "boolean" ? 4 : Array.isArray(a[0]) ? 64 : 2),
  // money
  PMT: (a) => pmt(num(a[0]), num(a[1]), num(a[2]), a.length > 3 ? num(a[3]) : 0, a.length > 4 ? num(a[4]) : 0),
  IPMT: (a) => ipmt(num(a[0]), num(a[1]), num(a[2]), num(a[3]), a.length > 4 ? num(a[4]) : 0, a.length > 5 ? num(a[5]) : 0),
  PPMT: (a) => pmt(num(a[0]), num(a[2]), num(a[3]), a.length > 4 ? num(a[4]) : 0, a.length > 5 ? num(a[5]) : 0) - ipmt(num(a[0]), num(a[1]), num(a[2]), num(a[3]), a.length > 4 ? num(a[4]) : 0, a.length > 5 ? num(a[5]) : 0),
  FV: (a) => fvOf(num(a[0]), num(a[1]), num(a[2]), a.length > 3 ? num(a[3]) : 0, a.length > 4 ? num(a[4]) : 0),
  PV: (a) => pvOf(num(a[0]), num(a[1]), num(a[2]), a.length > 3 ? num(a[3]) : 0, a.length > 4 ? num(a[4]) : 0),
  NPER: (a) => {
    const [r, p, pv, fv, type] = [num(a[0]), num(a[1]), num(a[2]), a.length > 3 ? num(a[3]) : 0, a.length > 4 ? num(a[4]) : 0];
    if (r === 0) return -(pv + fv) / p;
    return Math.log((p * (1 + r * type) - fv * r) / (p * (1 + r * type) + pv * r)) / Math.log(1 + r);
  },
  RATE: (a) => {
    const [n, p, pv, fv, type] = [num(a[0]), num(a[1]), num(a[2]), a.length > 3 ? num(a[3]) : 0, a.length > 4 ? num(a[4]) : 0];
    return solve((r) => (Math.abs(r) < 1e-12 ? pv + p * n + fv : pv * (1 + r) ** n + (p * (1 + r * type) * ((1 + r) ** n - 1)) / r + fv), a.length > 5 ? num(a[5]) : 0.1);
  },
  NPV: (a) => npv(num(a[0]), numbersLoose(a.slice(1))),
  IRR: (a) => {
    const flows = numbers([a[0]]);
    if (!flows.some((f) => f > 0) || !flows.some((f) => f < 0)) fail("#NUM!");
    return solve((r) => flows.reduce((s, f, i) => s + f / (1 + r) ** i, 0), a.length > 1 ? num(a[1]) : 0.1);
  },
  SLN: (a) => (num(a[0]) - num(a[1])) / num(a[2]),
};
// Other names Excel uses for the same functions.
Object.assign(FUNCTIONS, { "STDEV.S": FUNCTIONS.STDEV, "STDEV.P": FUNCTIONS.STDEVP, "VAR.S": FUNCTIONS.VAR, "VAR.P": FUNCTIONS.VARP, "RANK.EQ": FUNCTIONS.RANK, "MODE.SNGL": FUNCTIONS.MODE, "PERCENTILE.INC": FUNCTIONS.PERCENTILE, "QUARTILE.INC": FUNCTIONS.QUARTILE, "FORECAST.LINEAR": FUNCTIONS.FORECAST, "CEILING.MATH": FUNCTIONS.CEILING, "FLOOR.MATH": FUNCTIONS.FLOOR });
function line(ysIn, xsIn) {
  const [ys, xs] = [flat([ysIn]), flat([xsIn])];
  if (ys.length !== xs.length) fail("#N/A");
  const pairs = xs.map((x, i) => [x, ys[i]]).filter(([x, y]) => typeof x === "number" && typeof y === "number");
  const mx = mean(pairs.map((p) => p[0]));
  const my = mean(pairs.map((p) => p[1]));
  const sxx = pairs.reduce((s, [x]) => s + (x - mx) ** 2, 0);
  if (!sxx) fail("#DIV/0!");
  const slope = pairs.reduce((s, [x, y]) => s + (x - mx) * (y - my), 0) / sxx;
  return { slope, intercept: my - slope * mx };
}
// Worked out by the engine itself, because they look at their arguments before working them out, or at where they are.
const SPECIAL = ["IF", "IFS", "IFERROR", "IFNA", "ISERROR", "ISERR", "ISNA", "SWITCH", "ROW", "COLUMN", "SUBTOTAL", "LET"];
/** The functions formulas can use. */
const FUNCTION_NAMES = [...Object.keys(FUNCTIONS), ...SPECIAL.filter((n) => n !== "LET")].sort();
/** What each function takes, for the formula bar's hints. */
const FUNCTION_HELP = {
  SUM: "SUM(number1, [number2], …) adds numbers",
  AVERAGE: "AVERAGE(number1, [number2], …) the mean",
  COUNT: "COUNT(value1, …) how many numbers",
  COUNTA: "COUNTA(value1, …) how many cells are not empty",
  COUNTIF: 'COUNTIF(range, condition) how many match, e.g. ">100" or "Paid"',
  COUNTIFS: "COUNTIFS(range1, condition1, [range2, condition2], …)",
  SUMIF: "SUMIF(range, condition, [sum_range])",
  SUMIFS: "SUMIFS(sum_range, range1, condition1, [range2, condition2], …)",
  AVERAGEIF: "AVERAGEIF(range, condition, [average_range])",
  MIN: "MIN(number1, …) the smallest",
  MAX: "MAX(number1, …) the largest",
  ROUND: "ROUND(number, places)",
  IF: "IF(test, value_if_true, [value_if_false])",
  IFS: "IFS(test1, value1, [test2, value2], …)",
  IFERROR: "IFERROR(value, value_if_error)",
  AND: "AND(test1, [test2], …)",
  OR: "OR(test1, [test2], …)",
  VLOOKUP: "VLOOKUP(look_for, table, column_number, [approximate])",
  HLOOKUP: "HLOOKUP(look_for, table, row_number, [approximate])",
  XLOOKUP: "XLOOKUP(look_for, look_in, give_back, [if_not_found], [match_mode])",
  INDEX: "INDEX(range, row, [column])",
  MATCH: "MATCH(look_for, range, [match_type])",
  CONCAT: "CONCAT(text1, [text2], …) joins text",
  TEXTJOIN: "TEXTJOIN(separator, skip_empty, text1, …)",
  LEFT: "LEFT(text, [characters])",
  RIGHT: "RIGHT(text, [characters])",
  MID: "MID(text, start, characters)",
  TEXT: 'TEXT(value, format) e.g. TEXT(A1, "d mmm yyyy")',
  TODAY: "TODAY() today's date",
  NOW: "NOW() the date and time now",
  DATE: "DATE(year, month, day)",
  EDATE: "EDATE(start_date, months)",
  EOMONTH: "EOMONTH(start_date, months) the last day of the month",
  DATEDIF: 'DATEDIF(start, end, unit) unit is "D", "M" or "Y"',
  NETWORKDAYS: "NETWORKDAYS(start, end, [holidays]) working days",
  WORKDAY: "WORKDAY(start, days, [holidays])",
  PMT: "PMT(rate, periods, present_value, [future_value], [type]) a loan's payment",
  FV: "FV(rate, periods, payment, [present_value], [type])",
  PV: "PV(rate, periods, payment, [future_value], [type])",
  NPV: "NPV(rate, value1, [value2], …)",
  IRR: "IRR(values, [guess])",
  SUMPRODUCT: "SUMPRODUCT(array1, [array2], …)",
  SUBTOTAL: "SUBTOTAL(function_number, range) ignores other subtotals",
  SWITCH: "SWITCH(value, case1, result1, [case2, result2], …, [default])",
};
/** The functions whose answer is a date or time, so the cell shows one. */
const DATE_FUNCTIONS = new Set(["TODAY", "DATE", "EDATE", "EOMONTH", "WORKDAY", "DATEVALUE"]);
const KEEPS_FORMAT = new Set(["SUM", "MIN", "MAX", "AVERAGE", "ROUND", "ROUNDUP", "ROUNDDOWN", "MROUND", "CEILING", "FLOOR", "ABS", "SUMIF", "SUMIFS", "AVERAGEIF", "AVERAGEIFS", "MINIFS", "MAXIFS", "MEDIAN", "LARGE", "SMALL", "INDEX", "VLOOKUP", "HLOOKUP", "XLOOKUP", "LOOKUP", "IF", "IFS", "IFERROR", "CHOOSE", "SUBTOTAL", "INT", "TRUNC"]);

/**
 * Works out every cell of a file. Returns `value(sheetIndex, col, row)`: a number, text, true/false, "" for an empty
 * cell, or a SheetError (#DIV/0!, #REF!, #NAME?, #VALUE!, #N/A, #NUM!, #CYCLE!, #ERROR!). `value.format(sheetIndex,
 * col, row)` is the format the cell shows in: its own, or the one that follows from what was typed or worked out.
 */
/** How many cells all the ranges of one file may read in total before the rest give #NUM!. */
const WORK_BUDGET = 5_000_000;
function compute(file) {
  let work = 0;
  const done = file.sheets.map(() => new Map());
  const fmts = file.sheets.map(() => new Map());
  const busy = new Set();
  const trees = new Map();
  const names = file.names ?? {};
  const sheetAt = (name, home) => {
    if (name == null) return home;
    const i = file.sheets.findIndex((s) => s.name.toLowerCase() === String(name).toLowerCase());
    if (i < 0) throw err("#REF!");
    return i;
  };
  const treeOf = (si, ref, raw) => {
    const key = `${si}!${ref}`;
    let tree = trees.get(key);
    if (!tree) trees.set(key, (tree = parseFormula(raw.slice(1), names)));
    return tree;
  };
  const isTextFormat = (si, col, row) => formatParts(formatOf(file.sheets[si], col, row)).kind === "text";
  const value = (si, col, row) => {
    const ref = refName(col, row);
    const memo = done[si];
    if (memo.has(ref)) return memo.get(ref);
    const raw = file.sheets[si].cells[ref];
    if (raw == null || raw === "") return "";
    let v;
    if (typeof raw === "string" && raw.startsWith("=") && raw.length > 1 && !isTextFormat(si, col, row)) {
      const key = `${si}!${ref}`;
      if (busy.has(key)) return err("#CYCLE!");
      busy.add(key);
      try {
        v = evaluate(treeOf(si, ref, raw), si, { col, row });
        if (Array.isArray(v)) v = v[0]?.[0] ?? "";
        if (typeof v === "number" && !Number.isFinite(v)) v = err(Number.isNaN(v) ? "#NUM!" : "#DIV/0!");
      } catch (e) {
        v = isError(e) ? e : err("#ERROR!");
      }
      busy.delete(key);
    } else v = isTextFormat(si, col, row) ? String(raw) : literal(raw);
    memo.set(ref, v);
    return v;
  };
  const evaluate = (n, si, at) => {
    switch (n.k) {
      case "num":
      case "str":
      case "bool":
        return n.v;
      case "blank":
        return "";
      case "err":
        throw err(n.v);
      case "list":
        return [n.items.map((x) => scalar(evaluate(x, si, at)))];
      case "ref": {
        const v = value(sheetAt(n.sheet, si), n.col, n.row);
        if (isError(v)) throw v;
        return v;
      }
      case "range": {
        const where = sheetAt(n.sheet, si);
        // Whole columns stop at the last row in use, whole rows at the last column.
        const used = n.whole ? extent(file.sheets[where]) : null;
        const r2 = n.whole === "cols" ? Math.min(n.r2, used.rows) : n.r2;
        const c2 = n.whole === "rows" ? Math.min(n.c2, used.cols) : n.c2;
        const cells = (r2 - n.r1 + 1) * (c2 - n.c1 + 1);
        if (cells > 2_000_000) throw err("#NUM!");
        // The whole file gets a budget of cells read through ranges, so many big ranges can't keep it busy for hours.
        work += Math.max(0, cells);
        if (work > WORK_BUDGET) throw err("#NUM!");
        const rows = [];
        for (let r = n.r1; r <= r2; r++) {
          const line = [];
          for (let c = n.c1; c <= c2; c++) line.push(value(where, c, r));
          rows.push(line);
        }
        return rows.length ? rows : [[""]];
      }
      case "neg":
        return -num(scalar(evaluate(n.a, si, at)));
      case "pct":
        return num(scalar(evaluate(n.a, si, at))) / 100;
      case "bin": {
        const a = scalar(evaluate(n.a, si, at));
        const b = scalar(evaluate(n.b, si, at));
        if (isError(a)) throw a;
        if (isError(b)) throw b;
        switch (n.op) {
          case "+":
            return num(a) + num(b);
          case "-":
            return num(a) - num(b);
          case "*":
            return num(a) * num(b);
          case "/":
            return num(b) === 0 ? fail("#DIV/0!") : num(a) / num(b);
          case "^":
            return num(a) ** num(b);
          case "&":
            return capped(text(a) + text(b));
          default: {
            const both = typeof a === "number" && typeof b === "number";
            const x = both ? a : a === "" && typeof b === "number" ? 0 : typeof a === "number" ? a : text(a).toLowerCase();
            const y = both ? b : b === "" && typeof a === "number" ? 0 : typeof b === "number" ? b : text(b).toLowerCase();
            if (typeof x !== typeof y) return n.op === "<>" ? true : n.op === "=" ? false : n.op.includes("<") ? typeof x === "number" : typeof x !== "number";
            return n.op === "=" ? x === y : n.op === "<>" ? x !== y : n.op === "<" ? x < y : n.op === ">" ? x > y : n.op === "<=" ? x <= y : x >= y;
          }
        }
      }
      case "call":
        return call(n, si, at);
    }
    throw err("#ERROR!");
  };
  const caught = (node, si, at) => {
    try {
      const v = scalar(evaluate(node, si, at));
      return v;
    } catch (e) {
      if (!isError(e)) throw e;
      return e;
    }
  };
  const call = (n, si, at) => {
    const arg = (i) => scalar(evaluate(n.args[i], si, at));
    switch (n.name) {
      case "IF":
        if (n.args.length < 2) throw err("#ERROR!");
        return truthy(arg(0)) ? arg(1) : n.args[2] ? arg(2) : false;
      case "IFS":
        for (let i = 0; i + 1 < n.args.length; i += 2) if (truthy(arg(i))) return arg(i + 1);
        throw err("#N/A");
      case "SWITCH": {
        const v = arg(0);
        let i = 1;
        for (; i + 1 < n.args.length; i += 2) if (sameSafe(arg(i), v)) return arg(i + 1);
        if (i < n.args.length) return arg(i);
        throw err("#N/A");
      }
      case "IFERROR":
      case "IFNA": {
        const v = caught(n.args[0], si, at);
        if (isError(v) && (n.name === "IFERROR" || v.code === "#N/A")) return n.args[1] ? arg(1) : "";
        if (isError(v)) throw v;
        return v;
      }
      case "ISERROR":
        return isError(caught(n.args[0], si, at));
      case "ISERR":
        return ((v) => isError(v) && v.code !== "#N/A")(caught(n.args[0], si, at));
      case "ISNA":
        return ((v) => isError(v) && v.code === "#N/A")(caught(n.args[0], si, at));
      case "ROW":
        return n.args[0] ? (n.args[0].k === "ref" ? n.args[0].row : n.args[0].k === "range" ? n.args[0].r1 : fail("#VALUE!")) + 1 : at.row + 1;
      case "COLUMN":
        return n.args[0] ? (n.args[0].k === "ref" ? n.args[0].col : n.args[0].k === "range" ? n.args[0].c1 : fail("#VALUE!")) + 1 : at.col + 1;
      case "SUBTOTAL": {
        // The same as the function it names, leaving out cells that are themselves subtotals.
        const code = intArg(arg(0)) % 100;
        const fn = { 1: "AVERAGE", 2: "COUNT", 3: "COUNTA", 4: "MAX", 5: "MIN", 6: "PRODUCT", 7: "STDEV", 8: "STDEVP", 9: "SUM", 10: "VAR", 11: "VARP" }[code];
        if (!fn) throw err("#VALUE!");
        const parts = n.args.slice(1).map((a) => {
          if (a.k !== "range") return evaluate(a, si, at);
          const where = sheetAt(a.sheet, si);
          const rows = [];
          for (let r = a.r1; r <= a.r2; r++) {
            const line = [];
            for (let c = a.c1; c <= a.c2; c++) {
              const raw = file.sheets[where].cells[refName(c, r)] ?? "";
              line.push(/^=\s*SUBTOTAL\s*\(/i.test(raw) ? "" : value(where, c, r));
            }
            rows.push(line);
          }
          return rows;
        });
        return FUNCTIONS[fn](parts);
      }
    }
    const fn = FUNCTIONS[n.name];
    if (!fn) throw err("#NAME?");
    return fn(n.args.map((a) => evaluate(a, si, at)));
  };
  const scalar = (v) => (Array.isArray(v) ? (v.length === 1 && v[0].length === 1 ? v[0][0] : fail("#VALUE!")) : v);

  // The format a cell shows in when none was set: a date from a date function, money from a money cell it adds up.
  const inferred = (si, col, row, depth = 0) => {
    const ref = refName(col, row);
    if (fmts[si].has(ref)) return fmts[si].get(ref);
    fmts[si].set(ref, "");
    const raw = file.sheets[si].cells[ref];
    let f = "";
    if (raw != null && raw !== "") {
      if (raw.startsWith("=") && raw.length > 1) {
        try {
          f = depth > 20 ? "" : treeFormat(treeOf(si, ref, raw), si, depth);
        } catch {
          f = "";
        }
      } else f = readLiteral(raw).fmt;
    }
    fmts[si].set(ref, f);
    return f;
  };
  const treeFormat = (n, si, depth) => {
    switch (n.k) {
      case "ref": {
        const where = sheetAt(n.sheet, si);
        const own = formatOf(file.sheets[where], n.col, n.row);
        return own !== "plain" ? own : inferred(where, n.col, n.row, depth + 1);
      }
      case "range": {
        const where = sheetAt(n.sheet, si);
        const own = formatOf(file.sheets[where], n.c1, n.r1);
        return own !== "plain" ? own : inferred(where, n.c1, n.r1, depth + 1);
      }
      case "neg":
        return treeFormat(n.a, si, depth);
      case "bin":
        if (n.op === "+" || n.op === "-") {
          const a = treeFormat(n.a, si, depth);
          const b = treeFormat(n.b, si, depth);
          // A date less a date is a number of days; a date plus days is a date.
          if (n.op === "-" && /^date/.test(a) && /^date/.test(b)) return "";
          return a || b;
        }
        if (n.op === "*" || n.op === "/") return ((a) => (a.startsWith("money") ? a : ""))(treeFormat(n.a, si, depth));
        return "";
      case "call":
        if (DATE_FUNCTIONS.has(n.name)) return "date";
        if (n.name === "NOW") return "datetime";
        if (n.name === "TIME" || n.name === "TIMEVALUE") return "time";
        if (KEEPS_FORMAT.has(n.name)) {
          const from = n.name === "IF" || n.name === "IFERROR" ? n.args[1] ?? n.args[0] : n.name === "SUBTOTAL" ? n.args[1] : n.name === "VLOOKUP" || n.name === "HLOOKUP" || n.name === "XLOOKUP" ? n.args[n.name === "XLOOKUP" ? 2 : 1] : n.name === "CHOOSE" ? n.args[1] : n.name === "IFS" ? n.args[1] : n.name === "SUMIFS" || n.name === "MINIFS" || n.name === "MAXIFS" || n.name === "AVERAGEIFS" ? n.args[0] : n.name === "SUMIF" || n.name === "AVERAGEIF" ? n.args[2] ?? n.args[0] : n.args[0];
          return from ? treeFormat(from, si, depth) : "";
        }
        if (n.name === "PMT" || n.name === "FV" || n.name === "PV" || n.name === "NPV" || n.name === "IPMT" || n.name === "PPMT") return "money";
        if (n.name === "IRR" || n.name === "RATE") return "percent";
        return "";
      default:
        return "";
    }
  };
  value.format = (si, col, row) => {
    const own = formatOf(file.sheets[si], col, row);
    if (own !== "plain") return own;
    const v = value(si, col, row);
    if (typeof v !== "number") return "plain";
    return inferred(si, col, row) || "plain";
  };
  value.shown = (si, col, row) => show(value(si, col, row), value.format(si, col, row));
  return value;
}

// ---------- moving references ----------

// A reference in a formula: an optional sheet, then a cell or a range, each part fixed with $ or not.
const REF = /((?:'[^']+'|[A-Za-z_][A-Za-z0-9_.]*)!)?(\$?)([A-Za-z]{1,2})(\$?)(\d{1,5})(?::(\$?)([A-Za-z]{1,2})(\$?)(\d{1,5}))?/y;
const COLS = /((?:'[^']+'|[A-Za-z_][A-Za-z0-9_.]*)!)?(\$?)([A-Za-z]{1,2}):(\$?)([A-Za-z]{1,2})(?![A-Za-z0-9_(])/y;
const ROWS = /((?:'[^']+'|[A-Za-z_][A-Za-z0-9_.]*)!)?(\$?)(\d{1,5}):(\$?)(\d{1,5})(?![A-Za-z0-9_.(])/y;
const sheetWord = (prefix) => (prefix ? prefix.slice(0, -1).replace(/^'|'$/g, "") : null);
const sheetPrefix = (name) => (/^[A-Za-z_][A-Za-z0-9_.]*$/.test(name) && !parseRef(name) && !/^[A-Za-z]{1,2}\d/.test(name) ? `${name}!` : `'${name}'!`);

/**
 * Rewrites every reference in a formula. `fn` gets { sheet, c1, r1, c2, r2, abs: [c1, r1, c2, r2], kind } and gives
 * back the new corners (same shape), or null to put #REF! there. Text in quotes is left alone.
 */
function rewriteRefs(raw, fn) {
  if (typeof raw !== "string" || !raw.startsWith("=")) return raw;
  const src = raw;
  let out = "=";
  let i = 1;
  outer: while (i < src.length) {
    const ch = src[i];
    if (ch === '"') {
      // Text in quotes, with "" for a quote inside it, is copied as it is.
      let j = i + 1;
      while (j < src.length && (src[j] !== '"' || src[j + 1] === '"')) j += src[j] === '"' ? 2 : 1;
      out += src.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    if (!/[A-Za-z0-9_.$']/.test(src[i - 1])) {
      for (const [re, kind] of [[COLS, "cols"], [ROWS, "rows"], [REF, "cell"]]) {
        re.lastIndex = i;
        const m = re.exec(src);
        if (!m) continue;
        const end = re.lastIndex;
        if (kind === "cell" && /[A-Za-z0-9_(!]/.test(src[end] ?? "")) continue;
        let spec;
        if (kind === "cols") {
          const [a, b] = [colIndex(m[3]), colIndex(m[5])];
          if (a >= MAX_COLS || b >= MAX_COLS) continue;
          spec = { sheet: sheetWord(m[1]), c1: a, r1: 0, c2: b, r2: MAX_ROWS - 1, abs: [Boolean(m[2]), true, Boolean(m[4]), true], kind };
        } else if (kind === "rows") {
          spec = { sheet: sheetWord(m[1]), c1: 0, r1: Number(m[3]) - 1, c2: MAX_COLS - 1, r2: Number(m[5]) - 1, abs: [true, Boolean(m[2]), true, Boolean(m[4])], kind };
        } else {
          const a = parseRef(`${m[3]}${m[5]}`);
          const b = m[7] ? parseRef(`${m[7]}${m[9]}`) : a;
          if (!a || !b) continue;
          spec = { sheet: sheetWord(m[1]), c1: a.col, r1: a.row, c2: b.col, r2: b.row, abs: [Boolean(m[2]), Boolean(m[4]), Boolean(m[7] ? m[6] : m[2]), Boolean(m[7] ? m[8] : m[4])], kind: m[7] ? "range" : "cell" };
        }
        const next = fn(spec);
        if (next === null) out += `${m[1] ?? ""}#REF!`;
        else {
          const pre = next.sheet === spec.sheet ? (m[1] ?? "") : next.sheet ? sheetPrefix(next.sheet) : "";
          const d = (fixed) => (fixed ? "$" : "");
          if (kind === "cols") out += `${pre}${d(spec.abs[0])}${colName(next.c1)}:${d(spec.abs[2])}${colName(next.c2)}`;
          else if (kind === "rows") out += `${pre}${d(spec.abs[1])}${next.r1 + 1}:${d(spec.abs[3])}${next.r2 + 1}`;
          else {
            const one = `${d(spec.abs[0])}${colName(next.c1)}${d(spec.abs[1])}${next.r1 + 1}`;
            out += m[7] ? `${pre}${one}:${d(spec.abs[2])}${colName(next.c2)}${d(spec.abs[3])}${next.r2 + 1}` : `${pre}${one}`;
          }
        }
        i = end;
        continue outer;
      }
      // A word that is not a reference (a function, a named range, a sheet name) is copied whole.
      const word = /^[A-Za-z_][A-Za-z0-9_.]*/.exec(src.slice(i));
      if (word) {
        out += word[0];
        i += word[0].length;
        continue;
      }
    }
    out += ch;
    i++;
  }
  return out;
}

/** A formula copied from one place to another: references that are not fixed with $ move by the same amount. */
function moveFormula(raw, dc, dr) {
  if (!dc && !dr) return raw;
  return rewriteRefs(raw, (r) => {
    if (r.kind === "cols" && !dc) return r;
    if (r.kind === "rows" && !dr) return r;
    const next = { ...r, c1: r.abs[0] ? r.c1 : r.c1 + dc, r1: r.abs[1] ? r.r1 : r.r1 + dr, c2: r.abs[2] ? r.c2 : r.c2 + dc, r2: r.abs[3] ? r.r2 : r.r2 + dr };
    if (r.kind === "cols") Object.assign(next, { r1: 0, r2: MAX_ROWS - 1 });
    if (r.kind === "rows") Object.assign(next, { c1: 0, c2: MAX_COLS - 1 });
    if (next.c1 < 0 || next.r1 < 0 || next.c2 >= MAX_COLS || next.r2 >= MAX_ROWS) return null;
    return next;
  });
}

/** A range after rows or columns were put in or taken out; null when all of it was taken out. */
function shiftRange(r, axis, at, delta) {
  const [lo, hi] = axis === "row" ? [r.r1, r.r2] : [r.c1, r.c2];
  const max = axis === "row" ? MAX_ROWS : MAX_COLS;
  let a = lo;
  let b = hi;
  if (delta > 0) {
    if (lo >= at) a += delta;
    if (hi >= at) b += delta;
    if (a >= max) return null;
    b = Math.min(b, max - 1);
  } else {
    const n = -delta;
    const end = at + n - 1;
    if (lo >= at && hi <= end) return null;
    a = lo > end ? lo - n : lo >= at ? at : lo;
    b = hi > end ? hi - n : hi >= at ? at - 1 : hi;
    if (b < a) return null;
  }
  return axis === "row" ? { ...r, r1: a, r2: b } : { ...r, c1: a, c2: b };
}
const shiftIndex = (i, at, delta) => (delta > 0 ? (i >= at ? i + delta : i) : i >= at && i < at - delta ? null : i >= at - delta ? i + delta : i);

/**
 * Puts in (delta > 0) or takes out (delta < 0) rows or columns at `at` on one sheet, and mends every formula, on every
 * sheet, that points at them. Taken-out cells that formulas used become #REF!.
 */
function shiftLines(file, si, axis, at, delta) {
  const sheet = file.sheets[si];
  const name = sheet.name.toLowerCase();
  const mendFormula = (raw, home) =>
    rewriteRefs(raw, (r) => {
      const target = r.sheet == null ? home : r.sheet.toLowerCase() === name;
      if (!target) return r;
      if ((axis === "row" && r.kind === "cols") || (axis === "col" && r.kind === "rows")) return r;
      const next = shiftRange(r, axis, at, delta);
      if (!next) return null;
      if (r.kind === "cell" && (next.c1 !== next.c2 || next.r1 !== next.r2)) return null;
      return next;
    });
  // Cells on this sheet move.
  const moved = {};
  for (const [ref, raw] of Object.entries(sheet.cells)) {
    const p = parseRef(ref);
    const i = shiftIndex(axis === "row" ? p.row : p.col, at, delta);
    if (i === null || i >= (axis === "row" ? MAX_ROWS : MAX_COLS)) continue;
    moved[axis === "row" ? refName(p.col, i) : refName(i, p.row)] = raw;
  }
  sheet.cells = moved;
  const notes = {};
  for (const [ref, t] of Object.entries(sheet.notes ?? {})) {
    const p = parseRef(ref);
    const i = shiftIndex(axis === "row" ? p.row : p.col, at, delta);
    if (i !== null) notes[axis === "row" ? refName(p.col, i) : refName(i, p.row)] = t;
  }
  sheet.notes = notes;
  const ranges = (list, get = (x) => x.range, set = (x, r) => ({ ...x, range: r })) => list.flatMap((x) => ((r) => (r ? [set(x, r)] : []))(shiftRange(get(x), axis, at, delta)));
  sheet.locks = ranges(sheet.locks, (x) => x, (_, r) => r);
  sheet.merges = ranges(sheet.merges ?? [], (x) => x, (_, r) => r).filter((r) => area(r) > 1);
  sheet.formats = ranges(sheet.formats);
  sheet.styles = ranges(sheet.styles ?? []);
  sheet.rules = ranges(sheet.rules ?? []);
  sheet.checks = ranges(sheet.checks ?? []);
  sheet.charts = ranges(sheet.charts);
  if (sheet.filter) {
    const r = shiftRange(sheet.filter.range, axis, at, delta);
    sheet.filter = r ? { ...sheet.filter, range: r } : null;
  }
  const sizes = axis === "row" ? "rows" : "cols";
  const resized = {};
  for (const [k, v] of Object.entries(sheet[sizes] ?? {})) {
    const i = shiftIndex(Number(k), at, delta);
    if (i !== null) resized[i] = v;
  }
  sheet[sizes] = resized;
  const hiddenKey = axis === "row" ? "hiddenRows" : "hiddenCols";
  sheet[hiddenKey] = (sheet[hiddenKey] ?? []).map((i) => shiftIndex(i, at, delta)).filter((i) => i !== null);
  for (const n of Object.values(file.names ?? {})) {
    if (n.sheet.toLowerCase() !== name) continue;
    const r = shiftRange(n.range, axis, at, delta);
    if (r) n.range = r;
    else delete file.names[n.label.toUpperCase()];
  }
  // Formulas everywhere are mended.
  file.sheets.forEach((s, i) => {
    for (const [ref, raw] of Object.entries(s.cells)) if (typeof raw === "string" && raw.startsWith("=")) s.cells[ref] = mendFormula(raw, i === si);
  });
}

/** Renames a sheet, and every formula that names it. */
function renameSheet(file, si, to) {
  const from = file.sheets[si].name;
  const name = cleanName(to);
  if (!name) throw new Error("Give the sheet a name.");
  if (file.sheets.some((s, i) => i !== si && s.name.toLowerCase() === name.toLowerCase())) throw new Error(`There is already a sheet called “${name}”.`);
  for (const s of file.sheets)
    for (const [ref, raw] of Object.entries(s.cells))
      if (typeof raw === "string" && raw.startsWith("=")) s.cells[ref] = rewriteRefs(raw, (r) => (r.sheet && r.sheet.toLowerCase() === from.toLowerCase() ? { ...r, sheet: name } : r));
  for (const n of Object.values(file.names ?? {})) if (n.sheet === from) n.sheet = name;
  file.sheets[si].name = name;
  return name;
}

/** A copy of a sheet, its name made unique. */
function copySheet(file, si) {
  const copy = parseFile(writeFile({ sheets: [file.sheets[si]], names: {} })).sheets[0];
  let n = `${file.sheets[si].name} copy`.slice(0, 40);
  for (let i = 2; file.sheets.some((s) => s.name.toLowerCase() === n.toLowerCase()); i++) n = `${file.sheets[si].name} copy ${i}`.slice(0, 40);
  copy.name = n;
  copy.hidden = false;
  file.sheets.splice(si + 1, 0, copy);
  return si + 1;
}

/**
 * Sorts the rows of a range by one or more columns ({ col, desc }). With `header`, the first row stays put. Formulas
 * move with their row. Numbers come before text, and empty cells last.
 */
function sortRange(file, si, range, keys, header = false) {
  const sheet = file.sheets[si];
  const value = compute(file);
  const top = range.r1 + (header ? 1 : 0);
  const rows = [];
  for (let r = top; r <= range.r2; r++) {
    const cells = {};
    for (let c = range.c1; c <= range.c2; c++) {
      const ref = refName(c, r);
      if (sheet.cells[ref] != null) cells[c] = sheet.cells[ref];
    }
    rows.push({ r, cells, note: Object.fromEntries(Object.entries(sheet.notes ?? {}).filter(([ref]) => ((p) => p.row === r && p.col >= range.c1 && p.col <= range.c2)(parseRef(ref)))), keys: keys.map((k) => value(si, k.col, r)) });
  }
  const rank = (v) => (v === "" || v == null ? 3 : isError(v) ? 2 : typeof v === "number" ? 0 : typeof v === "boolean" ? 1.5 : 1);
  rows.sort((a, b) => {
    for (let i = 0; i < keys.length; i++) {
      const [x, y] = [a.keys[i], b.keys[i]];
      const [rx, ry] = [rank(x), rank(y)];
      if (rx !== ry) return rx - ry;
      if (rx === 3) continue;
      let d = 0;
      if (typeof x === "number" && typeof y === "number") d = x - y;
      else d = String(x).localeCompare(String(y), undefined, { numeric: true, sensitivity: "base" });
      if (d) return keys[i].desc ? -d : d;
    }
    return a.r - b.r;
  });
  for (let r = top; r <= range.r2; r++) for (let c = range.c1; c <= range.c2; c++) delete sheet.cells[refName(c, r)];
  for (const [ref] of Object.entries(sheet.notes ?? {})) if (((p) => p.row >= top && p.row <= range.r2 && p.col >= range.c1 && p.col <= range.c2)(parseRef(ref))) delete sheet.notes[ref];
  rows.forEach((row, i) => {
    const r = top + i;
    for (const [c, raw] of Object.entries(row.cells)) sheet.cells[refName(Number(c), r)] = moveFormula(raw, 0, r - row.r);
    for (const [ref, t] of Object.entries(row.note)) sheet.notes[refName(parseRef(ref).col, r)] = t;
  });
}

/** The rows a filter hides, as a set of row numbers (0-based). */
function filteredRows(sheet, si, value) {
  const out = new Set();
  const f = sheet.filter;
  if (!f) return out;
  const show = (c, r) => value.shown(si, c, r);
  for (let r = f.range.r1 + 1; r <= f.range.r2; r++)
    for (const [k, hidden] of Object.entries(f.hide ?? {})) {
      const c = f.range.c1 + Number(k);
      if (hidden.includes(show(c, r))) {
        out.add(r);
        break;
      }
    }
  return out;
}

/** The next `count` values after a run of cells, as dragging the fill handle continues them. */
function fillSeries(raws, count) {
  const lits = raws.map((r) => readLiteral(r));
  const out = [];
  if (!raws.length) return out;
  if (raws.some((r) => typeof r === "string" && r.startsWith("="))) {
    for (let i = 0; i < count; i++) out.push(raws[i % raws.length]);
    return out;
  }
  // Numbers and dates go on by the same step (one number alone is copied, as in Excel; one date goes on by a day).
  if (lits.every((l) => typeof l.v === "number")) {
    const nums = lits.map((l) => l.v);
    const isDate = lits.every((l) => l.fmt === "date");
    if (nums.length === 1 && !isDate) return Array(count).fill(raws[0]);
    const step = nums.length === 1 ? 1 : (nums[nums.length - 1] - nums[0]) / (nums.length - 1);
    for (let i = 1; i <= count; i++) {
      const v = nums[nums.length - 1] + step * i;
      out.push(isDate ? ((d) => `${d.y}-${pad(d.m)}-${pad(d.d)}`)(fromSerial(v)) : lits[0].fmt === "percent" ? `${Math.round(v * 1e8) / 1e6}%` : String(Math.round(v * 1e9) / 1e9));
    }
    return out;
  }
  // Months and weekdays go round.
  for (const list of [MONTHS, WEEKDAYS]) {
    const at = raws.map((r) => list.findIndex((x) => x.toLowerCase() === String(r).trim().toLowerCase() || x.slice(0, 3).toLowerCase() === String(r).trim().toLowerCase()));
    if (at.every((i) => i >= 0)) {
      const short = String(raws[0]).trim().length <= 3;
      const step = at.length > 1 ? (at[at.length - 1] - at[0]) / (at.length - 1) || 1 : 1;
      for (let i = 1; i <= count; i++) {
        const w = list[(((at[at.length - 1] + step * i) % list.length) + list.length) % list.length];
        out.push(short ? w.slice(0, 3) : w);
      }
      return out;
    }
  }
  // Text ending in a number: "Week 1", "Q1".
  const tail = raws.map((r) => /^(.*?)(\d+)$/.exec(String(r)));
  if (tail.every((m) => m && m[1] === tail[0][1])) {
    const ns = tail.map((m) => Number(m[2]));
    const step = ns.length > 1 ? (ns[ns.length - 1] - ns[0]) / (ns.length - 1) || 1 : 1;
    for (let i = 1; i <= count; i++) out.push(`${tail[0][1]}${ns[ns.length - 1] + step * i}`);
    return out;
  }
  for (let i = 0; i < count; i++) out.push(raws[i % raws.length]);
  return out;
}

// ---------- rules that colour cells, and checks on what is typed ----------

/**
 * The look rules give a cell: `rulesFor(file, value)` returns a function (si, col, row) → a style, or null. Each
 * range's duplicates, averages and highest values are worked out once.
 */
function rulesFor(file, value) {
  const cache = new Map();
  const listOf = (si, w) => {
    const key = `${si}:${rangeName(w.range)}:${w.rule}`;
    if (cache.has(key)) return cache.get(key);
    const used = extent(file.sheets[si]);
    const vals = [];
    for (let r = w.range.r1; r <= Math.min(w.range.r2, used.rows); r++) for (let c = w.range.c1; c <= Math.min(w.range.c2, used.cols); c++) vals.push(value(si, c, r));
    const nums = vals.filter((v) => typeof v === "number");
    const counts = new Map();
    for (const v of vals) if (v !== "") counts.set(String(v).toLowerCase(), (counts.get(String(v).toLowerCase()) ?? 0) + 1);
    const info = { nums, counts, mean: nums.length ? nums.reduce((s, n) => s + n, 0) / nums.length : 0, min: Math.min(...nums), max: Math.max(...nums), sorted: [...nums].sort((a, b) => b - a) };
    cache.set(key, info);
    return info;
  };
  return (si, col, row) => {
    let style = null;
    for (const w of file.sheets[si].rules ?? []) {
      if (!inRange(w.range, col, row)) continue;
      const v = value(si, col, row);
      const a = literal(w.a);
      const b = literal(w.b);
      const t = String(isError(v) ? v.code : v).toLowerCase();
      const n = typeof v === "number" ? v : null;
      let hit = false;
      switch (w.rule) {
        case "gt":
          hit = n !== null && typeof a === "number" && n > a;
          break;
        case "lt":
          hit = n !== null && typeof a === "number" && n < a;
          break;
        case "ge":
          hit = n !== null && typeof a === "number" && n >= a;
          break;
        case "le":
          hit = n !== null && typeof a === "number" && n <= a;
          break;
        case "eq":
          hit = v !== "" && sameSafe(v, a);
          break;
        case "ne":
          hit = v !== "" && !sameSafe(v, a);
          break;
        case "between":
        case "notbetween": {
          const inBand = n !== null && typeof a === "number" && typeof b === "number" && n >= Math.min(a, b) && n <= Math.max(a, b);
          hit = w.rule === "between" ? inBand : n !== null && !inBand;
          break;
        }
        case "contains":
          hit = v !== "" && t.includes(String(w.a).toLowerCase());
          break;
        case "notcontains":
          hit = v !== "" && !t.includes(String(w.a).toLowerCase());
          break;
        case "begins":
          hit = v !== "" && t.startsWith(String(w.a).toLowerCase());
          break;
        case "ends":
          hit = v !== "" && t.endsWith(String(w.a).toLowerCase());
          break;
        case "blank":
          hit = v === "";
          break;
        case "notblank":
          hit = v !== "";
          break;
        case "error":
          hit = isError(v);
          break;
        case "duplicate":
        case "unique":
          if (v !== "") hit = ((c) => (w.rule === "duplicate" ? c > 1 : c === 1))(listOf(si, w).counts.get(t) ?? 0);
          break;
        case "top":
        case "bottom": {
          const info = listOf(si, w);
          const k = Math.max(1, Math.trunc(typeof a === "number" ? a : 10));
          const list = w.rule === "top" ? info.sorted : [...info.sorted].reverse();
          hit = n !== null && list.length > 0 && (w.rule === "top" ? n >= list[Math.min(k, list.length) - 1] : n <= list[Math.min(k, list.length) - 1]);
          break;
        }
        case "above":
        case "below":
          hit = n !== null && (w.rule === "above" ? n > listOf(si, w).mean : n < listOf(si, w).mean);
          break;
        case "scale": {
          if (n === null) break;
          const info = listOf(si, w);
          const lo = color(w.a) ?? "#f8696b";
          const hi = color(w.b) ?? "#63be7b";
          const f = info.max === info.min ? 0.5 : (n - info.min) / (info.max - info.min);
          style = { ...(style ?? {}), fill: blend(lo, hi, f) };
          continue;
        }
      }
      if (hit) style = { ...(style ?? {}), ...w.style };
    }
    return style;
  };
}
const blend = (x, y, f) => {
  const p = (h, i) => parseInt(h.slice(1 + i * 2, 3 + i * 2), 16);
  return `#${[0, 1, 2].map((i) => Math.round(p(x, i) + (p(y, i) - p(x, i)) * f).toString(16).padStart(2, "0")).join("")}`;
};

/** The check on what may be typed in a cell, if any. */
const checkAt = (sheet, col, row) => (sheet.checks ?? []).findLast((c) => inRange(c.range, col, row)) ?? null;
/** The choices a list check offers. */
const choicesOf = (check) => String(check?.a ?? "").split(",").map((s) => s.trim()).filter(Boolean);
/** Why what was typed is refused by a check, or null when it is fine. An empty cell is always fine. */
function refuse(check, raw) {
  if (!check || raw === "" || raw == null) return null;
  const v = literal(raw);
  const why = (fallback) => check.message || fallback;
  const [lo, hi] = [literal(check.a), literal(check.b)];
  const within = (n) => (typeof lo !== "number" || n >= lo) && (typeof hi !== "number" || n <= hi);
  const band = (what) => (typeof lo === "number" && typeof hi === "number" ? `${what} from ${check.a} to ${check.b}` : typeof lo === "number" ? `${what} of at least ${check.a}` : typeof hi === "number" ? `${what} up to ${check.b}` : what);
  switch (check.kind) {
    case "list":
      return choicesOf(check).some((c) => c.toLowerCase() === String(raw).trim().toLowerCase()) ? null : why(`Choose one of: ${choicesOf(check).join(", ")}.`);
    case "whole":
      return typeof v === "number" && Number.isInteger(v) && within(v) ? null : why(`Type ${band("a whole number")}.`);
    case "decimal":
      return typeof v === "number" && within(v) ? null : why(`Type ${band("a number")}.`);
    case "date": {
      const d = readLiteral(raw);
      return typeof d.v === "number" && /^date/.test(d.fmt) && within(d.v) ? null : why(`Type ${band("a date")}, such as 2026-12-01.`);
    }
    case "length":
      return within(String(raw).length) ? null : why(`Type text ${typeof lo === "number" && typeof hi === "number" ? `of ${check.a} to ${check.b} characters` : typeof hi === "number" ? `of up to ${check.b} characters` : `of at least ${check.a} characters`}.`);
    case "checkbox":
      return typeof v === "boolean" ? null : why("This cell is ticked or not: TRUE or FALSE.");
  }
  return null;
}

/** What changed between two versions of a file, cell by cell, for reviewing a suggested change. */
function diffFiles(before, after) {
  const out = [];
  const names = [...new Set([...before.sheets.map((s) => s.name), ...after.sheets.map((s) => s.name)])];
  for (const name of names) {
    const a = before.sheets.find((s) => s.name === name);
    const b = after.sheets.find((s) => s.name === name);
    if (!a || !b) {
      out.push({ sheet: name, ref: "", from: a ? "(the sheet)" : "", to: b ? "(a new sheet)" : "" });
      if (!b) continue;
    }
    const refs = [...new Set([...Object.keys(a?.cells ?? {}), ...Object.keys(b.cells)])];
    for (const ref of refs) {
      const from = a?.cells[ref] ?? "";
      const to = b.cells[ref] ?? "";
      if (from !== to) out.push({ sheet: name, ref, from, to });
    }
    // Everything that is not a cell: locks, names, formats, styles, rules, checks, filters, hidden
    // rows, notes and charts. Accepting takes the whole version, so all of it is shown.
    const settings = (sh, file) => (sh ? writeFile({ sheets: [sh], names: file.names ?? {} }).split("\n").filter((l) => l.startsWith("!") && !l.startsWith("!sheet ")) : []);
    const was = settings(a, before);
    const now = settings(b, after);
    for (const line of was.filter((l) => !now.includes(l))) out.push({ sheet: name, ref: "", setting: true, unlocks: line.startsWith("!lock "), from: line, to: "" });
    for (const line of now.filter((l) => !was.includes(l))) out.push({ sheet: name, ref: "", setting: true, unlocks: false, from: "", to: line });
  }
  const order = (c) => ((at) => (at ? at.row * 1000 + at.col : -1))(parseRef(c.ref));
  return out.sort((x, y) => names.indexOf(x.sheet) - names.indexOf(y.sheet) || order(x) - order(y));
}

/** The points of a chart: labels down the first column (or across the first row) and a series per other column. */
function chartData(file, value, si, range) {
  const sheet = file.sheets[si];
  const used = extent(sheet);
  const r2 = Math.min(range.r2, Math.max(used.rows, range.r1));
  const c2 = Math.min(range.c2, Math.max(used.cols, range.c1));
  const v = (c, r) => value(si, c, r);
  const shown = (c, r) => value.shown(si, c, r);
  const wide = r2 - range.r1 < c2 - range.c1 && r2 - range.r1 <= 3;
  // Lay it out as rows of points either way: labels in the first line, series after.
  const across = wide ? Array.from({ length: c2 - range.c1 + 1 }, (_, i) => range.c1 + i) : Array.from({ length: r2 - range.r1 + 1 }, (_, i) => range.r1 + i);
  const down = wide ? Array.from({ length: r2 - range.r1 + 1 }, (_, i) => range.r1 + i) : Array.from({ length: c2 - range.c1 + 1 }, (_, i) => range.c1 + i);
  const at = (a, d) => (wide ? [a, d] : [d, a]);
  const firstIsLabels = down.length > 1 && across.some((a) => typeof v(...at(a, down[0])) !== "number" && v(...at(a, down[0])) !== "");
  const headed = across.length > 1 && down.slice(firstIsLabels ? 1 : 0).some((d) => typeof v(...at(across[0], d)) === "string" && v(...at(across[0], d)) !== "");
  const points = across.slice(headed ? 1 : 0);
  const labels = points.map((a, i) => (firstIsLabels ? shown(...at(a, down[0])) : String(i + 1)));
  const series = down.slice(firstIsLabels ? 1 : 0).map((d, i) => ({
    name: headed ? shown(...at(across[0], d)) : down.length - (firstIsLabels ? 1 : 0) > 1 ? `Series ${i + 1}` : "",
    format: value.format(...[si, ...at(points[0] ?? across[0], d)]),
    values: points.map((a) => ((x) => (typeof x === "number" ? x : null))(v(...at(a, d)))),
  }));
  return { labels, series: series.filter((s) => s.values.some((x) => x !== null)) };
}

window.SheetEngine = Object.freeze({ MAX_COLS, MAX_ROWS, FORMATS, CHART_TYPES, CURRENCIES, RULES, CHECKS, colIndex, colName, parseRef, refName, parseRange, rangeName, inRange, goodRangeName, emptySheet, emptyFile, parseStyle, writeStyle, styleAt, setStyle, clearStyle, parseFile, writeFile, isLocked, formatOf, setFormat, mergeAt, extent, SheetError, isError, toSerial, fromSerial, MONTHS, WEEKDAYS, readLiteral, literal, goodFormat, formatParts, makeFormat, show, textFormat, matcher, FUNCTION_NAMES, FUNCTION_HELP, compute, sheetPrefix, rewriteRefs, moveFormula, shiftLines, renameSheet, copySheet, sortRange, filteredRows, fillSeries, rulesFor, checkAt, choicesOf, refuse, diffFiles, chartData });
})();
