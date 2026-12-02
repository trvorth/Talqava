// Copied from apps/sheets/util.js by scripts/build-apps.ts. Change it there.
// Talqava Sheets: small helpers every part of the page uses. Loaded first, after talqava-app.js and the sheet engine.
"use strict";

const E = window.SheetEngine;

function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else if (k === "value") el.value = v;
    else if (k === "checked") el.checked = Boolean(v);
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) el.append(kid instanceof Node ? kid : String(kid));
  return el;
}
const fill = (el, ...kids) => (el.replaceChildren(), el.append(...kids.flat(Infinity).filter((k) => k != null && k !== false)), el);
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const count = (n, one, many) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const day = (iso) => {
  const d = new Date(iso);
  const today = new Date();
  if (d.toDateString() === today.toDateString()) return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return d.toLocaleDateString([], { day: "numeric", month: "short", ...(d.getFullYear() === today.getFullYear() ? {} : { year: "numeric" }) });
};
const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const mod = (e) => (isMac ? e.metaKey : e.ctrlKey);
const KEY = isMac ? "⌘" : "Ctrl+";

/** A message across the top of the page, for something that went wrong. */
function banner(text, action) {
  const b = h("div", { class: "banner", role: "alert" }, h("span", { class: "grow" }, text), action ? h("button", { class: "small", onclick: () => (b.remove(), action[1]()) }, action[0]) : null, h("button", { class: "plain", "aria-label": "Close", onclick: () => b.remove() }, "×"));
  document.getElementById("banners").append(b);
  if (!action) setTimeout(() => b.remove(), 9000);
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

/** A box with fields; resolves with what `yes` gives back, or null when cancelled. */
function dialog(title, body, yes, wide = false) {
  return new Promise((resolve) => {
    const d = h("dialog", { class: `dialog ${wide ? "wide" : ""}` });
    const done = (v) => (d.close(), d.remove(), resolve(v));
    const ok = () => {
      try {
        const v = yes[1]();
        if (v !== undefined) done(v);
      } catch (err) {
        fill(problem, err.message);
      }
    };
    const problem = h("p", { class: "problem", role: "alert" });
    fill(d, h("h2", {}, title), body, problem, h("div", { class: "row end" }, yes[0] ? h("button", { class: "plain", onclick: () => done(null) }, "Cancel") : null, h("button", { class: "primary", onclick: yes[0] ? ok : () => done(null) }, yes[0] || "Close")));
    d.addEventListener("cancel", (e) => (e.preventDefault(), done(null)));
    d.addEventListener("keydown", (e) => e.key === "Enter" && e.target.tagName === "INPUT" && (e.preventDefault(), ok()));
    document.body.append(d);
    d.showModal();
    d.querySelector("input, select, textarea")?.focus();
  });
}
const ask = (title, label, value = "", yes = "OK") => {
  const input = h("input", { value, "aria-label": label });
  return dialog(title, h("label", {}, label, input), [yes, () => input.value]);
};

/**
 * A menu under a button or at a point: items are { label, run, key, on, off, sub } or "-" for a line. Arrow keys move
 * through it, Escape closes it.
 */
let openMenu = null;
function menu(at, items) {
  closeMenu();
  const box = h("div", { class: "menu", role: "menu" });
  const buttons = [];
  for (const it of items) {
    if (!it) continue;
    if (it === "-") {
      box.append(h("div", { class: "menuline", role: "separator" }));
      continue;
    }
    if (it.head) {
      box.append(h("div", { class: "menuhead" }, it.head));
      continue;
    }
    const b = h("button", { class: `menuitem ${it.on ? "on" : ""}`, role: it.on === undefined ? "menuitem" : "menuitemcheckbox", "aria-checked": it.on === undefined ? null : String(Boolean(it.on)), disabled: it.off || null }, it.swatch ? h("span", { class: "swatch", style: `background:${it.swatch}` }) : null, h("span", { class: "grow" }, it.label), it.key ? h("span", { class: "menukey" }, it.key) : null);
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      closeMenu();
      it.run?.();
    });
    buttons.push(b);
    box.append(b);
  }
  box.addEventListener("keydown", (e) => {
    const i = buttons.indexOf(document.activeElement);
    if (e.key === "ArrowDown") (e.preventDefault(), buttons[(i + 1) % buttons.length]?.focus());
    else if (e.key === "ArrowUp") (e.preventDefault(), buttons[(i - 1 + buttons.length) % buttons.length]?.focus());
    else if (e.key === "Escape") (e.preventDefault(), closeMenu(), at instanceof Element && at.focus());
  });
  document.body.append(box);
  const r = at instanceof Element ? at.getBoundingClientRect() : { left: at.x, bottom: at.y, top: at.y };
  const w = box.offsetWidth;
  const ht = box.offsetHeight;
  box.style.left = `${clamp(r.left, 4, innerWidth - w - 4)}px`;
  box.style.top = `${r.bottom + ht + 4 > innerHeight ? Math.max(4, r.top - ht - 4) : r.bottom + 4}px`;
  openMenu = { box, at };
  if (at instanceof Element) at.setAttribute("aria-expanded", "true");
  requestAnimationFrame(() => buttons.find((b) => !b.disabled)?.focus());
}
function closeMenu() {
  if (!openMenu) return;
  openMenu.box.remove();
  if (openMenu.at instanceof Element) openMenu.at.setAttribute("aria-expanded", "false");
  openMenu = null;
}
document.addEventListener("mousedown", (e) => openMenu && !openMenu.box.contains(e.target) && closeMenu(), true);

/** Colours offered for text, fill and tabs. */
const SWATCHES = ["#000000", "#434343", "#666666", "#999999", "#cccccc", "#ffffff", "#b42318", "#e8590c", "#f0b400", "#2f9e44", "#1c7ed6", "#6741d9", "#ffe3e3", "#ffe8cc", "#fff3bf", "#d3f9d8", "#d0ebff", "#e5dbff"];
function colorMenu(at, current, pick, clearLabel = "None") {
  closeMenu();
  const box = h("div", { class: "menu swatches", role: "menu" });
  box.append(
    h("button", { class: "menuitem", role: "menuitem", onclick: () => (closeMenu(), pick("")) }, clearLabel),
    h("div", { class: "swatchgrid" }, SWATCHES.map((c) => h("button", { class: `swatchbtn ${c === current ? "on" : ""}`, role: "menuitem", "aria-label": c, title: c, style: `background:${c}`, onclick: () => (closeMenu(), pick(c)) }))),
    h("label", { class: "menucustom" }, "Another colour", h("input", { type: "color", value: current || "#1c7ed6", onchange: (e) => (closeMenu(), pick(e.target.value)) })),
  );
  box.addEventListener("keydown", (e) => e.key === "Escape" && (closeMenu(), at.focus()));
  document.body.append(box);
  const r = at.getBoundingClientRect();
  box.style.left = `${clamp(r.left, 4, innerWidth - box.offsetWidth - 4)}px`;
  box.style.top = `${r.bottom + 4}px`;
  openMenu = { box, at };
  requestAnimationFrame(() => box.querySelector("button")?.focus());
}

/** Reads CSV (or text split by tabs or semicolons) into rows of cells. */
function parseCsv(text, given = "") {
  const t = String(text).replace(/^\ufeff/, "");
  const first = t.split(/\r?\n/, 1)[0] ?? "";
  const sep = given || [",", "\t", ";"].map((c) => [c, first.split(c).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (quoted) {
      if (ch === '"' && t[i + 1] === '"') (cell += '"'), i++;
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === "") quoted = true;
    else if (ch === sep) row.push(cell), (cell = "");
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && t[i + 1] === "\n") i++;
      row.push(cell), rows.push(row), (row = []), (cell = "");
    } else cell += ch;
  }
  if (cell !== "" || row.length) row.push(cell), rows.push(row);
  return rows;
}
/** Text that a spreadsheet program would run as a formula: it starts with = + - @, a tab or a CR, and is not a plain number. */
const looksLikeFormula = (v) => /^[=+\-@\t\r]/.test(v) && !/^-?[\d.,]+$/.test(v);
/** Text kept as text when it is typed back into a sheet: a ' in front of anything that would read as a formula. */
const asText = (v) => (looksLikeFormula(v) ? `'${v}` : v);
/** One CSV field. Text that would run as a formula in Excel or LibreOffice gets a ' in front (OWASP's advice); numbers are left alone. */
const csvCell = (v, isNumber = false) => {
  const t = isNumber ? String(v) : asText(String(v));
  return /[",;\t\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
};
/** What a typed or pasted value becomes in the file: text that would read as a formula or a number keeps a ' in front. */
const rawFrom = (text) => String(text);
