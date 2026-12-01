// Talqava Sales: the sales pipeline. A column for each open stage, a card for each deal, the deal at the right.
//
// Deals are kept by Office beside Contacts (talqava.sales), so removing this app keeps them, and the people on them
// are the people in Contacts (talqava.contacts, read only). Office keeps the app to the permissions it listed.
"use strict";

const $list = document.getElementById("list");
const $panel = document.getElementById("panel");
const OPEN = ["lead", "talking", "proposal"];
const s = { open: null, sign: "$" };
let info = { hasTeam: false };
let data = { deals: [], stages: [] };
let people = [];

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
const money = (n) => `${s.sign}${Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
const stageName = (id) => data.stages.find((x) => x.id === id)?.name ?? id;
const today = () => new Date().toISOString().slice(0, 10);
const late = (d) => d.closeBy && d.closeBy < today() && OPEN.includes(d.stage);
const monthAgo = () => new Date(Date.now() - 30 * 86_400_000).toISOString();

async function act(fn, done = "") {
  try {
    await fn();
    if (done) talqava.ui.toast(done);
  } catch (err) {
    banner(err.message);
  }
  await load();
}
function banner(text) {
  const b = h("div", { class: "banner", role: "alert" }, text);
  $list.prepend(b);
  setTimeout(() => b.remove(), 8000);
}
function dialog(title, body, yes) {
  return new Promise((resolve) => {
    const d = h("dialog", { class: "dialog" });
    const done = (v) => (d.close(), d.remove(), resolve(v));
    fill(d, h("h2", {}, title), body, h("div", { class: "row end" }, h("button", { class: "plain", onclick: () => done(null) }, "Cancel"), h("button", { class: "primary", onclick: () => done(yes[1]()) }, yes[0])));
    d.addEventListener("cancel", (e) => (e.preventDefault(), done(null)));
    document.body.append(d);
    d.showModal();
  });
}

// ---------- the form for a deal ----------
function fields(d = {}) {
  const who = h("select", { "data-key": "person" }, h("option", { value: "" }, "Nobody yet"), people.map((p) => h("option", { value: p.id }, p.companyName ? `${p.name}, ${p.companyName}` : p.name)));
  who.value = d.person ?? "";
  const box = (label, key, extra = {}) => h("label", {}, label, h("input", { value: d[key] ?? "", "data-key": key, ...extra }));
  const note = h("textarea", { rows: 3, "data-key": "note", placeholder: "What they want, what was offered" });
  note.value = d.note ?? "";
  const form = h(
    "div",
    { class: "form" },
    box("What the deal is", "title", { maxlength: 160, placeholder: "e.g. Spring catering for Reyes Bakery" }),
    h("label", {}, "Who it is with", who),
    h("div", { class: "row two" }, box(`Worth (${s.sign})`, "value", { inputmode: "decimal", placeholder: "0" }), box("Close by", "closeBy", { type: "date" })),
    h("label", {}, "Note", note),
    people.length ? null : h("p", { class: "note small" }, "Add people in Contacts to choose who a deal is with."),
  );
  const read = () => Object.fromEntries([...form.querySelectorAll("[data-key]")].map((i) => [i.dataset.key, i.value]));
  return { form, read };
}

async function addDeal(stage = "lead") {
  const f = fields();
  const got = await dialog("New deal", f.form, ["Add deal", () => f.read()]);
  if (got) await act(async () => (s.open = (await talqava.sales.add({ ...got, stage })).id));
}

async function setSign() {
  const box = h("input", { value: s.sign, maxlength: 4, "aria-label": "Currency sign" });
  const got = await dialog("Currency sign", h("div", { class: "form" }, h("label", {}, "Shown before amounts, e.g. $, £, € or Rs", box)), ["Save", () => box.value.trim()]);
  if (got == null) return;
  s.sign = got;
  await talqava.storage.set("sign", got);
  draw();
}

const askTeam = (name, text) => talqava.team.ask({ name, text }).catch((err) => banner(err.message));

// ---------- the board ----------
function card(d) {
  return h(
    "button",
    { class: `deal ${s.open === d.id ? "on" : ""} ${late(d) ? "late" : ""}`, onclick: () => ((s.open = d.id), draw(), drawPanel()) },
    h("b", {}, d.title),
    h("span", { class: "note" }, [d.personName, d.companyName].filter(Boolean).join(", ") || "Nobody yet"),
    h("span", { class: "row dealfoot" }, h("span", { class: "value" }, money(d.value)), d.closeBy ? h("span", { class: "note small" }, late(d) ? `Was due ${d.closeBy}` : `By ${d.closeBy}`) : null),
  );
}

function draw() {
  const open = data.deals.filter((d) => OPEN.includes(d.stage));
  const won = data.deals.filter((d) => d.stage === "won" && d.closedAt > monthAgo());
  const lost = data.deals.filter((d) => d.stage === "lost" && d.closedAt > monthAgo());
  const sum = (list) => list.reduce((t, d) => t + d.value, 0);
  const more = h("details", { class: "menu" }, h("summary", { "aria-label": "More for Sales", title: "More" }, "⋯"), h("div", { class: "menulist" }, h("button", { class: "plain", onclick: () => (more.removeAttribute("open"), setSign()) }, "Currency sign"), h("button", { class: "plain", onclick: () => talqava.ui.open("contacts") }, "Open Contacts")));
  const lead = open.length ? `${count(open.length, "open deal", "open deals")} worth ${money(sum(open))}.` : "No open deals.";
  const rest = won.length ? `${count(won.length, "deal", "deals")} won in the last 30 days, worth ${money(sum(won))}.` : "Nothing won in the last 30 days yet.";
  let ask = null;
  if (info.hasTeam && open.length) {
    const said = h("input", { class: "ask", placeholder: "Ask about your pipeline, or have your team follow up", "aria-label": "Ask your team about your sales" });
    const send = () => said.value.trim() && askTeam(said.value.trim().slice(0, 80), `${said.value.trim()}\n\n[This is about the owner's sales pipeline in Talqava. Look at it with the deals tool, and at the people with the contacts tool, before answering.]`).then(() => (said.value = ""));
    said.addEventListener("keydown", (e) => e.key === "Enter" && send());
    ask = h("div", { class: "row askrow" }, said, h("button", { onclick: send }, "Ask"));
  }
  fill(
    $list,
    h("div", { class: "row head" }, h("div", { class: "grow" }, h("h1", {}, "Sales"), h("p", { class: "lead" }, h("b", {}, lead), ` ${rest}`)), more, h("button", { class: "primary", onclick: () => addDeal() }, "New deal")),
    ask,
    !data.deals.length
      ? h("div", { class: "card quiet first" }, h("b", {}, "No deals yet."), h("p", { class: "note" }, "Add each sale you are working on: who it is with, what it is worth and when it should close. Move it along as it goes, and your team can follow up once you say yes."), h("div", { class: "row" }, h("button", { class: "primary small", onclick: () => addDeal() }, "New deal")))
      : h(
          "div",
          { class: "board" },
          OPEN.map((stage) => {
            const here = open.filter((d) => d.stage === stage);
            return h("section", { class: "column", "aria-label": stageName(stage) }, h("div", { class: "row colhead" }, h("b", { class: "grow" }, stageName(stage)), h("span", { class: "note small" }, `${here.length} · ${money(sum(here))}`)), here.map(card), h("button", { class: "plain small addhere", onclick: () => addDeal(stage), "aria-label": `New deal in ${stageName(stage)}` }, "+ Add"));
          }),
        ),
    won.length || lost.length ? h("section", { class: "closed" }, h("div", { class: "label" }, "Closed in the last 30 days"), h("div", { class: "card" }, [...won, ...lost].map((d) => h("button", { class: `plain closedrow ${d.stage}`, onclick: () => ((s.open = d.id), draw(), drawPanel()) }, h("span", { class: "tag" }, stageName(d.stage)), h("span", { class: "grow" }, d.title), h("span", { class: "value" }, money(d.value)))))) : null,
  );
}

// ---------- one deal, at the right ----------
function drawPanel() {
  const d = data.deals.find((x) => x.id === s.open);
  if (!d) return (($panel.hidden = true), (s.open = null));
  const f = fields(d);
  f.form.querySelectorAll("[data-key]").forEach((i) => i.addEventListener("change", () => act(() => talqava.sales.update(d.id, { [i.dataset.key]: i.value }))));
  const stages = h(
    "div",
    { class: "row wrap stages", role: "group", "aria-label": "Stage" },
    data.stages.map((x) => h("button", { class: `chip ${d.stage === x.id ? "on" : ""} ${x.id}`, "aria-pressed": String(d.stage === x.id), onclick: () => d.stage !== x.id && act(() => talqava.sales.update(d.id, { stage: x.id }), x.id === "won" ? "Won. Well done." : "") }, x.name)),
  );
  const remove = async () => {
    if (await talqava.ui.confirm(`Remove “${d.title}”?`, "It leaves your pipeline. The person stays in Contacts.", "Remove")) (s.open = null), await act(() => talqava.sales.remove(d.id));
  };
  const menu = h("details", { class: "menu" }, h("summary", { "aria-label": `More for ${d.title}`, title: "More" }, "⋯"), h("div", { class: "menulist" }, h("button", { class: "plain danger", onclick: remove }, "Remove deal")));
  fill(
    $panel,
    h("div", { class: "row panelhead" }, h("span", { class: "tag" }, stageName(d.stage)), h("span", { class: "grow" }), menu, h("button", { class: "plain small", "aria-label": "Close", onclick: () => ((s.open = null), ($panel.hidden = true), draw()) }, "✕")),
    h("h2", { class: "name" }, d.title),
    h("p", { class: "lead" }, h("b", {}, money(d.value)), d.personName ? ` with ${d.personName}${d.companyName ? ` at ${d.companyName}` : ""}` : ""),
    info.hasTeam && OPEN.includes(d.stage) ? h("div", { class: "row wrap" }, h("button", { class: "small", onclick: () => askTeam(`Follow up on ${d.title}`.slice(0, 120), `This is about the deal “${d.title}” in Sales${d.personName ? `, with ${d.personName}${d.companyName ? ` at ${d.companyName}` : ""}, who is in Contacts` : ""}. It is at “${stageName(d.stage)}” and worth ${money(d.value)}. Read the deal and the notes about the person first, then draft the next step for me to approve.\n\n`) }, "Ask the team to follow up")) : null,
    h("div", { class: "label" }, "Stage"),
    stages,
    h("div", { class: "label" }, "Details"),
    f.form,
  );
  $panel.hidden = false;
}

async function load() {
  try {
    [data, people] = await Promise.all([talqava.sales.list(), talqava.contacts.list().then((c) => c.people)]);
  } catch (err) {
    return fill($list, h("div", { class: "banner" }, err.message));
  }
  draw();
  drawPanel();
}

talqava.ready.then(async (i) => {
  info = i;
  s.sign = (await talqava.storage.get("sign").catch(() => null)) ?? "$";
  await load();
});
