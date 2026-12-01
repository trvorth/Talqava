// Usage: what the AI models cost, said as an answer. The amount, the limit and the pace come first, with how the
// month compares with the last; then who spent it, on what, the things that cost the most (each opening its
// receipt), and day by day. Two further parts are one link away: every limit together, and ways to spend less.
//
// A screen in a file of its own. It takes the page's building blocks from app.ts, which shows this screen in turn;
// nothing here runs until the page has started.
import { activeOrg, api, attempt, fill, go, h, keycap, loadCrew, state, toast, ui } from "/app.js";
import { byKind, cheaperSaving, compare, costliest, headline, limitState, pace, paceWords, share, standing, within } from "/usage-lines.js";
import type { Month, Spent } from "/usage-lines.js";
import { clock } from "/activity-lines.js";
import { money } from "/words.js";

const PERIODS: [string, string][] = [["month", "This month"], ["lastmonth", "Last month"], ["90", "Last 3 months"]];
const compact = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n));
const dayWords = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "long" });

export async function usageView() {
  ui.body.className = "body";
  ui.log = null;
  if (!PERIODS.some(([id]) => id === ui.usagePeriod)) ui.usagePeriod = "month";
  if (!["", "limits", "save"].includes(ui.usagePart ?? "")) ui.usagePart = "";
  const col = h("div", { class: "simplepage usagepage" });
  fill(ui.body, h("main", { class: "center" }, col));
  let r: any;
  let before: any = null;
  let sessions: Spent[] = [];
  try {
    // This month is compared with the one before it, so both are asked for.
    [r, before, sessions] = await Promise.all([api("GET", `usage?days=${ui.usagePeriod}`), ui.usagePeriod === "month" ? api("GET", "usage?days=lastmonth").catch(() => null) : null, api("GET", "sessions").catch(() => []), state.crew ? null : loadCrew().catch(() => {})]);
  } catch (err) {
    return fill(col, h("div", { class: "banner error" }, (err as Error).message));
  }
  if (state.view !== "usage") return;
  const again = () => usageView();
  const part = (id: string) => ((ui.usagePart = id), again());
  const limit: number | null = state.config?.monthlyBudget ?? null;
  const month: Month | null = r.month;
  const spent: number = r.total.cost;
  const crumb = (name: string) => h("p", { class: "note small personcrumb" }, h("button", { class: "plain link", onclick: () => part("") }, "Usage"), ` › ${name}`);
  const save = (patch: Record<string, unknown>, said: string) => attempt(async () => ((state.config = await api("PUT", "settings", patch)), toast(said), again()), col);
  const bots: any[] = state.crew?.bots ?? [];
  const members: any[] = activeOrg().members ?? [];
  const mine = bots.filter((b) => members.some((m) => m.bot === b.id));
  const nameOf = (b: any) => members.find((m) => m.bot === b.id)?.title ?? b.title ?? b.name;

  // ----- every limit together: a second door to the same settings Security holds -----
  if (ui.usagePart === "limits") {
    const dollars = (value: number | null | undefined, label: string, set: (n: number | null) => void, step = "1") => {
      const box = h("input", { type: "number", min: "0", step, value: value ?? "", placeholder: "No limit", class: "seclimit", "aria-label": label });
      box.addEventListener("change", () => ((n) => (n === null || n >= 0) && set(n))(box.value === "" ? null : Number(box.value)));
      return h("span", { class: "row seclimitrow" }, h("span", { class: "note small" }, "$"), box);
    };
    // An agent's own limit is part of the agent, so it is saved the way its page saves it.
    const setAgent = (b: any, n: number | null) =>
      attempt(async () => {
        await api("PUT", `crew/${b.id}`, { group: b.group ?? "", ...(n !== null ? { monthly: n } : {}), name: b.name, title: b.title || b.name, type: b.type, character: b.character, instructions: b.instructions, model: b.model ?? "default", powers: b.powers ?? [], approvals: b.approvals, budget: b.budget ?? {} });
        await loadCrew();
        toast(n === null ? `${nameOf(b)} has no limit of its own now.` : `${nameOf(b)} stops at ${money(n)} a month.`);
        again();
      }, col);
    const near = mine.filter((b) => b.month?.limit && b.month.state !== "ok");
    const all = limitState(state.crew?.budgets?.total?.spent ?? spent, limit);
    return fill(
      col,
      crumb("Limits"),
      h("h1", {}, "Limits"),
      h("p", { class: "lead" }, "Every limit in one place, with how far each has got this month. A note comes to your Inbox when one reaches 80%, and again when it is reached."),
      near.map((b) => ((st) => h("div", { class: `usagenear ${st.tone}`, role: "status" }, keycap(b, 36, "", b.type), h("div", { class: "seclinewords" }, h("b", {}, `${nameOf(b)} has used ${money(b.month.spent)} of its ${money(b.month.limit)} for this month`), h("span", { class: "note" }, st.tone === "bad" ? "It starts no new work until you raise its limit or the month turns." : "Past 80%. At its limit it starts no new work until the month turns."))))(limitState(b.month.spent, b.month.limit))),
      h(
        "div",
        { class: "simplecard" },
        h("div", { class: "secline" }, h("div", { class: "seclinewords" }, h("b", {}, "Everyone together, in a month"), h("span", { class: "note" }, limit ? `${money(state.crew?.budgets?.total?.spent ?? spent)} of ${money(limit)} used (${all.words.toLowerCase()}). Nothing new starts at the limit.` : "No limit. Nothing stops your team from spending more.")), dollars(limit, "Monthly limit for all agents, in dollars", (n) => save({ monthlyBudget: n }, n === null ? "No monthly limit now." : `Your team stops at ${money(n)} a month.`))),
        h("div", { class: "secline" }, h("div", { class: "seclinewords" }, h("b", {}, "One task, with everything handed on from it"), h("span", { class: "note" }, "The task stops before going over, and you can tell it to continue.")), dollars(state.config?.budget?.spend, "Most one task may spend, in dollars", (n) => save({ budget: { ...state.config.budget, spend: n } }, n === null ? "No limit for one task now." : `One task may spend up to ${money(n)}.`), "0.5")),
      ),
      mine.length
        ? [
            h("h2", { class: "simplelabel" }, "Each agent's own limit for the month"),
            h(
              "div",
              { class: "simplecard" },
              mine.map((b) => {
                const st = limitState(b.month?.spent ?? 0, b.month?.limit);
                return h("div", { class: "secline" }, keycap(b, 36, "", b.type), h("div", { class: "seclinewords" }, h("b", {}, nameOf(b)), h("span", { class: `note ${st.tone === "ok" ? "" : "usagetone"}` }, `${money(b.month?.spent ?? 0)} used${b.month?.limit ? `, ${st.words.toLowerCase()}` : ""}`)), b.month?.limit ? h("span", { class: `taskbar usagelimitbar ${st.tone}`, role: "img", "aria-label": st.words }, h("i", { style: `width:${st.share}%` })) : null, dollars(b.month?.limit, `Monthly limit for ${nameOf(b)}, in dollars`, (n) => setAgent(b, n)));
              }),
            ),
          ]
        : null,
      h("p", { class: "note small" }, "The monthly limit and the limit for one task are the same settings as under Security › What agents may do. Changing one here changes it there. Saving an agent's limit makes your own copy of that agent, the same as saving its page."),
    );
  }

  // ----- ways to spend less: each from the owner's own figures, with what is given up -----
  if (ui.usagePart === "save") {
    const leads = members.filter((m) => members.some((x) => x.manager === m.bot)).map((m) => m.title);
    const cheaper = month && !month.over ? cheaperSaving(r.who, ["Assistant", String(state.config?.agentName ?? ""), ...leads], state.config?.savings) : null;
    const cachedShare = r.total.input + r.total.cached > 0 ? Math.round((r.total.cached / (r.total.input + r.total.cached)) * 100) : 0;
    return fill(
      col,
      crumb("Ways to spend less"),
      h("h1", {}, "Ways to spend less"),
      h("p", { class: "lead" }, cheaper ? [h("b", {}, `About ${money(cheaper)} so far this month`), " could have been saved without stopping any work."] : "Nothing worth changing right now."),
      cheaper
        ? h("div", { class: "simplecard" }, h("div", { class: "secline usagesave" }, h("span", { class: "usagesaved" }, `about ${money(cheaper)}`), h("div", { class: "seclinewords" }, h("b", {}, "Use a cheaper model for simple steps"), h("span", { class: "note" }, "Leads and your assistant keep your model; agents doing their own part use one at about half the price. Some answers on simple steps may be a little weaker.")), h("button", { class: "small primary", onclick: () => save({ savings: "balanced" }, "On: the model is matched to the work from the next task.") }, "Turn on")))
        : h("p", { class: "note simplecalm" }, state.config?.savings && state.config.savings !== "off" ? "A cheaper model is already used for simple steps." : "Too little has been spent this month to say what a change would save. Suggestions appear here once your own figures support one."),
      h("h2", { class: "simplelabel" }, "Already saving you money"),
      h(
        "div",
        { class: "simplecard" },
        h("div", { class: "secline" }, h("div", { class: "seclinewords" }, h("b", {}, "The AI service remembers what it has read"), h("span", { class: "note" }, cachedShare ? `${cachedShare}% of what your team's models read in this time came from that memory, charged at about a tenth of the price. Nothing to switch on.` : "Parts of a conversation it has already read are charged at about a tenth of the price. Nothing to switch on.")), h("span", { class: "chip on" }, "On")),
        h("div", { class: "secline" }, h("div", { class: "seclinewords" }, h("b", {}, "A check before each task starts"), h("span", { class: "note" }, "A task that lacks what it needs asks you first, instead of spending on work it cannot finish.")), state.config?.checkFirst === false ? h("button", { class: "small", onclick: () => save({ checkFirst: true }, "On: each task is checked before it starts.") }, "Turn on") : h("span", { class: "chip on" }, "On")),
        state.config?.savings && state.config.savings !== "off" ? h("div", { class: "secline" }, h("div", { class: "seclinewords" }, h("b", {}, "A cheaper model for simple steps"), h("span", { class: "note" }, state.config.savings === "cheapest" ? "Cheaper models wherever they can do the work." : "Leads keep your model; the easier parts use a cheaper one.")), h("span", { class: "chip on" }, "On")) : null,
      ),
      h("p", { class: "note small" }, "A saving is an estimate from this month's own figures at list prices. It shows which change matters, not an exact amount."),
    );
  }

  // ----- the page -----
  const chips = h("div", { class: "row wrap simplechips", role: "group", "aria-label": "Period" }, PERIODS.map(([id, label]) => h("button", { class: `chip ${ui.usagePeriod === id ? "on" : ""}`, "aria-pressed": String(ui.usagePeriod === id), onclick: () => ((ui.usagePeriod = id), again()) }, label)));
  const limitBox = () => {
    const box = h("input", { type: "number", min: "1", step: "1", value: "50", class: "seclimit", "aria-label": "Monthly limit, in dollars" });
    return h("span", { class: "row seclimitrow" }, h("span", { class: "note small" }, "$"), box, h("span", { class: "note small" }, "a month"), h("button", { class: "small", onclick: () => (Number(box.value) > 0 ? save({ monthlyBudget: Number(box.value) }, `Your team stops at ${money(Number(box.value))} a month.`) : box.focus()) }, "Set a limit"));
  };
  const stand = month ? standing(spent, limit, month) : null;
  const who = r.who.filter((x: any) => x.cost > 0).slice(0, 6);
  const versus = month ? compare(spent, month, before?.month ? { name: before.month.name, total: before.total.cost } : null, who[0]?.name, money) : "";
  const likely = month && limit ? Math.min(100, (pace(spent, month) / limit) * 100) : 0;
  const top = h(
    "div",
    { class: "card usagetop" },
    h("div", { class: "usagebig" }, h("b", {}, money(spent)), h("span", {}, month ? headline(spent, limit, month, money) : `spent in the last ${r.days} days`)),
    month && limit ? h("div", { class: `usagemeter ${stand?.tone ?? ""}`, role: "img", "aria-label": `${money(spent)} of ${money(limit)}` }, h("i", { style: `width:${Math.min(100, (spent / limit) * 100)}%` }), !month.over && likely > 0 ? h("u", { style: `left:${likely}%`, title: `Where this month is heading: ${money(pace(spent, month))}` }) : null) : null,
    h("div", { class: "row wrap usagefoot" }, h("span", { class: "grow note" }, month ? [h("b", {}, paceWords(spent, month, money)), versus ? ` ${versus}` : ""] : "Limits are monthly: choose This month to see how you stand."), stand ? h("span", { class: `chip ${stand.tone === "ok" ? "on" : stand.tone === "bad" ? "bad" : "warn"}` }, stand.words) : month && !limit ? limitBox() : null),
    month && !limit ? h("p", { class: "note small" }, "A limit stops new work before your team spends more than you chose, and tells you.") : null,
  );
  const links = h("p", { class: "note small usagelinks" }, h("button", { class: "plain link", onclick: () => part("save") }, "Ways to spend less"), " · ", h("button", { class: "plain link", onclick: () => part("limits") }, "Limits"));
  const head = h("div", { class: "row usagehead" }, h("h1", { class: "grow" }, "Usage"), chips);

  if (!r.since || !r.total.calls) {
    return fill(col, head, top, h("div", { class: "card quiet" }, h("b", {}, r.since ? "Nothing was spent in this time." : "Nothing has been spent yet."), h("p", { class: "note" }, "Each time one of your agents uses the AI model, what it cost shows here: who spent it, on what, and day by day. A free model on this computer costs nothing.")), links);
  }

  const bars = (rows: { name: string; cost: number }[]) => {
    const most = Math.max(...rows.map((x) => x.cost), 0);
    return h("div", { class: "usagebars" }, rows.map((x) => h("div", {}, h("span", { title: x.name }, x.name), h("i", { style: `width:${share(x.cost, most)}%` }), h("em", {}, money(x.cost)))));
  };
  const first = r.byDay[0]?.day;
  const last = r.byDay.at(-1)?.day;
  const inTime = first && last ? within(sessions, first, last) : [];
  const kinds = byKind(inTime);
  const tops = costliest(inTime, 5);
  // Last month's days sit faintly behind this month's, on one scale, so an unusual day stands out.
  const ghost: number[] = before ? before.byDay.map((d: any) => d.cost) : [];
  const peak = Math.max(...r.byDay.map((d: any) => d.cost), 0);
  const scale = Math.max(peak, ...ghost, 0) || 1;
  const peakDay = r.byDay.find((d: any) => d.cost === peak);
  const tall = (cost: number) => (cost ? Math.max(3, Math.round((cost / scale) * 100)) : 0);

  /** One thing that cost money, opening its receipt beside the cost: who did each part, each call and what it cost. */
  const costRow = (x: Spent) => {
    const box = h("details", { class: "activityrow usagecost" });
    box.append(h("summary", {}, h("span", { class: "activitywords" }, h("b", {}, x.title || "Untitled"), h("span", { class: "note" }, x.scheduled ? "A repeating job" : x.kind === "task" ? "A task for your team" : "Asked on Home")), h("span", { class: "activitycost" }, money(x.cost))));
    box.addEventListener("toggle", async () => {
      if (!box.open || box.querySelector(".usagereceipt")) return;
      const body = h("div", { class: "usagereceipt" }, h("p", { class: "note small" }, "Fetching the receipt…"));
      box.append(body);
      const open = h("button", { class: "small", onclick: () => go(x.kind === "task" ? "quest" : "chat", x.id) }, x.kind === "task" ? "Open the task" : "Open it");
      if (x.kind !== "task") return fill(body, h("p", { class: "note" }, "A conversation with your assistant. Its cost is the sum of each answer it gave."), h("div", {}, open));
      let receipt: any = null;
      try {
        receipt = await api("GET", `quests/${x.id}/receipt`);
      } catch {}
      const lines: any[] = receipt?.lines ?? [];
      if (!lines.length) return fill(body, h("p", { class: "note" }, "The receipt for this one is no longer kept."), h("div", {}, open));
      const saved = lines.reduce((n, l) => n + (l.saved || 0), 0);
      fill(
        body,
        lines.map((l) => [
          h("div", { class: "usagepart" }, h("b", {}, `${l.agent}${lines.length > 1 ? `: ${l.title}` : ""}`), h("span", { class: "note small" }, `${l.steps} step${l.steps === 1 ? "" : "s"}${l.actions?.length ? `, ${l.actions.length} action${l.actions.length === 1 ? "" : "s"}` : ""}${l.model ? `, ${l.model}` : ""}`), h("em", {}, money(l.cost))),
          (l.calls ?? []).length > 1 ? h("div", { class: "usagecalls" }, l.calls.slice(0, 12).map((c: any, i: number) => h("div", {}, h("span", {}, clock(c.at)), h("span", {}, `Answer ${i + 1}${c.backup ? ", from a backup model" : ""}`), h("em", {}, c.cost ? money(c.cost) : "not priced"))), l.calls.length > 12 ? h("div", {}, h("span", {}), h("span", { class: "note small" }, `and ${l.calls.length - 12} more answers`), h("em", {})) : null) : null,
        ]),
        saved >= 0.005 ? h("p", { class: "note small" }, `About ${money(saved)} was saved by shortening old steps and by the AI service remembering what it had already read.`) : null,
        h("div", {}, open),
      );
    });
    return box;
  };

  fill(
    col,
    head,
    top,
    h(
      "div",
      { class: "usagetwo" },
      who.length ? h("div", { class: "card usagebox" }, h("b", {}, "Who spent it"), bars(who)) : null,
      kinds.length ? h("div", { class: "card usagebox" }, h("b", {}, "On what"), bars(kinds.map((k) => ({ name: k.words, cost: k.cost })))) : null,
    ),
    tops.length ? [h("h2", { class: "simplelabel" }, "What cost the most"), h("div", { class: "simplecard" }, tops.map(costRow))] : null,
    h(
      "div",
      { class: "card usagebox" },
      h("b", {}, "Day by day"),
      h("div", { class: "usagedays", role: "img", "aria-label": `Cost by day; the most was ${money(peak)}` }, r.byDay.map((d: any, i: number) => h("span", { class: "usageday", title: `${dayWords(d.day)}: ${money(d.cost)}${ghost[i] !== undefined ? `; last month ${money(ghost[i])}` : ""}` }, ghost[i] ? h("u", { style: `height:${tall(ghost[i])}%` }) : null, h("i", { style: `height:${tall(d.cost)}%` })))),
      h("div", { class: "row usagefoot" }, h("span", { class: "note small" }, first ? dayWords(first) : ""), h("span", { class: "grow note small usagepeak" }, [peak >= 0.005 && peakDay ? `The most in one day was ${money(peak)}, on ${dayWords(peakDay.day)}.` : "", ghost.length ? " The pale bars are last month." : ""].join("")), h("span", { class: "note small" }, month?.over ? (last ? dayWords(last) : "") : "today")),
    ),
    links,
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
