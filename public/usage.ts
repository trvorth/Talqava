// Usage: what the AI models cost, said as an answer. The amount, the limit and the pace come first; then who spent
// it, on what, the things that cost the most, and day by day. The counts behind the figures are one fold away.
//
// A screen in a file of its own. It takes the page's building blocks from app.ts, which shows this screen in turn;
// nothing here runs until the page has started.
import { api, attempt, fill, go, h, state, toast, ui } from "/app.js";
import { byKind, costliest, headline, paceWords, share, standing, within } from "/usage-lines.js";
import type { Month, Spent } from "/usage-lines.js";
import { money } from "/words.js";

const PERIODS: [string, string][] = [["month", "This month"], ["lastmonth", "Last month"], ["90", "Last 3 months"]];
const compact = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n));

export async function usageView() {
  ui.body.className = "body";
  ui.log = null;
  if (!PERIODS.some(([id]) => id === ui.usagePeriod)) ui.usagePeriod = "month";
  const col = h("div", { class: "simplepage usagepage" });
  fill(ui.body, h("main", { class: "center" }, col));
  let r: any;
  let sessions: Spent[] = [];
  try {
    [r, sessions] = await Promise.all([api("GET", `usage?days=${ui.usagePeriod}`), api("GET", "sessions").catch(() => [])]);
  } catch (err) {
    return fill(col, h("div", { class: "banner error" }, (err as Error).message));
  }
  if (state.view !== "usage") return;
  const again = () => usageView();
  const limit: number | null = state.config?.monthlyBudget ?? null;
  const month: Month | null = r.month;
  const spent: number = r.total.cost;
  const chips = h("div", { class: "row wrap simplechips", role: "group", "aria-label": "Period" }, PERIODS.map(([id, label]) => h("button", { class: `chip ${ui.usagePeriod === id ? "on" : ""}`, "aria-pressed": String(ui.usagePeriod === id), onclick: () => ((ui.usagePeriod = id), again()) }, label)));

  // The limit is set here, where the spending is seen. It is the one monthly limit, the same Security shows.
  const limitBox = () => {
    const box = h("input", { type: "number", min: "1", step: "1", value: "50", class: "seclimit", "aria-label": "Monthly limit, in dollars" });
    return h("span", { class: "row seclimitrow" }, h("span", { class: "note small" }, "$"), box, h("span", { class: "note small" }, "a month"), h("button", { class: "small", onclick: () => (Number(box.value) > 0 ? attempt(async () => ((state.config = await api("PUT", "settings", { monthlyBudget: Number(box.value) })), toast(`Your team stops at ${money(Number(box.value))} a month.`), again()), col) : box.focus()) }, "Set a limit"));
  };
  const stand = month ? standing(spent, limit, month) : null;
  const top = h(
    "div",
    { class: "card usagetop" },
    h("div", { class: "usagebig" }, h("b", {}, money(spent)), h("span", {}, month ? headline(spent, limit, month, money) : `spent in the last ${r.days} days`)),
    month && limit ? h("div", { class: `usagemeter ${stand?.tone ?? ""}`, role: "img", "aria-label": `${money(spent)} of ${money(limit)}` }, h("i", { style: `width:${Math.min(100, (spent / limit) * 100)}%` })) : null,
    h("div", { class: "row wrap usagefoot" }, h("span", { class: "grow note" }, month ? paceWords(spent, month, money) : "Limits are monthly: choose This month to see how you stand."), stand ? h("span", { class: `chip ${stand.tone === "ok" ? "on" : stand.tone === "bad" ? "bad" : "warn"}` }, stand.words) : month && !limit ? limitBox() : null),
    month && !limit ? h("p", { class: "note small" }, "A limit stops new work before your team spends more than you chose, and tells you.") : null,
  );

  if (!r.since || !r.total.calls) {
    return fill(col, h("div", { class: "row usagehead" }, h("h1", { class: "grow" }, "Usage"), chips), top, h("div", { class: "card quiet" }, h("b", {}, r.since ? "Nothing was spent in this time." : "Nothing has been spent yet."), h("p", { class: "note" }, "Each time one of your agents uses the AI model, what it cost shows here: who spent it, on what, and day by day. A free model on this computer costs nothing.")));
  }

  const bars = (rows: { name: string; cost: number }[]) => {
    const most = Math.max(...rows.map((x) => x.cost), 0);
    return h("div", { class: "usagebars" }, rows.map((x) => h("div", {}, h("span", { title: x.name }, x.name), h("i", { style: `width:${share(x.cost, most)}%` }), h("em", {}, money(x.cost)))));
  };
  const first = r.byDay[0]?.day;
  const last = r.byDay.at(-1)?.day;
  const mine = first && last ? within(sessions, first, last) : [];
  const kinds = byKind(mine);
  const tops = costliest(mine);
  const peak = Math.max(...r.byDay.map((d: any) => d.cost), 0);
  const peakDay = r.byDay.find((d: any) => d.cost === peak);
  const dayWords = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "long" });
  const who = r.who.filter((x: any) => x.cost > 0).slice(0, 6);

  fill(
    col,
    h("div", { class: "row usagehead" }, h("h1", { class: "grow" }, "Usage"), chips),
    top,
    h(
      "div",
      { class: "usagetwo" },
      who.length ? h("div", { class: "card usagebox" }, h("b", {}, "Who spent it"), bars(who)) : null,
      kinds.length ? h("div", { class: "card usagebox" }, h("b", {}, "On what"), bars(kinds.map((k) => ({ name: k.words, cost: k.cost })))) : null,
    ),
    tops.length
      ? [
          h("h2", { class: "simplelabel" }, "What cost the most"),
          h("div", { class: "simplecard" }, tops.map((s) => h("div", { class: "secline" }, h("div", { class: "seclinewords" }, h("b", {}, s.title || "Untitled"), h("span", { class: "note" }, s.scheduled ? "Repeating work" : s.kind === "task" ? "A task for your team" : "Asked on Home")), h("span", { class: "activitycost" }, money(s.cost)), h("button", { class: "plain small", onclick: () => go(s.kind === "task" ? "quest" : "chat", s.id) }, "Open")))),
        ]
      : null,
    h(
      "div",
      { class: "card usagebox" },
      h("b", {}, "Day by day"),
      h("div", { class: "usagedays", role: "img", "aria-label": `Cost by day; the most was ${money(peak)}` }, r.byDay.map((d: any) => h("i", { style: `height:${d.cost ? Math.max(3, Math.round((d.cost / (peak || 1)) * 100)) : 0}%`, title: `${dayWords(d.day)}: ${money(d.cost)}` }))),
      h("div", { class: "row usagefoot" }, h("span", { class: "note small" }, first ? dayWords(first) : ""), h("span", { class: "grow note small usagepeak" }, peak >= 0.005 && peakDay ? `The most in one day was ${money(peak)}, on ${dayWords(peakDay.day)}.` : ""), h("span", { class: "note small" }, month?.over ? (last ? dayWords(last) : "") : "today")),
    ),
    h(
      "details",
      { class: "connmore" },
      h("summary", {}, "By AI model, and the counts behind the figures"),
      h("div", { class: "card officetable" }, h("table", {}, h("thead", {}, h("tr", {}, ["Model", "Answers", "Words read", "Words written", "Cost"].map((t) => h("th", { scope: "col" }, t)))), h("tbody", {}, r.models.map((x: any) => h("tr", {}, h("td", {}, x.name), h("td", {}, x.calls.toLocaleString()), h("td", {}, compact(x.input + x.cached)), h("td", {}, compact(x.output)), h("td", {}, x.cost ? money(x.cost) : "not priced")))))),
      h("p", { class: "note small" }, "“Words read” and “words written” are counted in tokens, the pieces of words an AI model works in; roughly four characters each."),
    ),
    h("p", { class: "note small" }, `${r.unpriced ? "A model with no listed price is counted but costs nothing here. " : ""}These are estimates from each AI service's list prices; your AI service's bill is the real figure.`),
  );
}
