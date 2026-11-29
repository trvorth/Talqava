// The Activity log: everything the owner and the agents did, as a diary. One line per thing, in plain words, under
// the day it happened. The app's own technical records stay in the record and the export, and show when asked for.
//
// A screen in a file of its own. It takes the page's building blocks from app.ts, which shows this screen in turn;
// nothing here runs until the page has started.
import { api, botStyle, fill, go, h, keycap, loadCrew, state, ui } from "/app.js";
import { FILTERS, byDay, clock, failed, fold, isOpening, isTechnical, lineWords, matches, plainDetail, sentence } from "/activity-lines.js";
import type { Entry, Filter, Line } from "/activity-lines.js";
import { money, when } from "/words.js";

const SINCE: [string, string][] = [["1", "Last 24 hours"], ["7", "Last 7 days"], ["30", "Last 30 days"], ["", "All time"]];

export async function auditView() {
  ui.body.className = "body";
  ui.log = null;
  ui.audit ??= { filter: "all", since: "7", q: "", technical: false, openings: false };
  const f: { filter: Filter; since: string; q: string; technical: boolean; openings: boolean } = ui.audit;
  if (!FILTERS.some(([id]) => id === f.filter)) f.filter = "all";
  const col = h("div", { class: "simplepage activitypage" });
  fill(ui.body, h("main", { class: "center" }, col));
  await loadCrew().catch(() => {});
  const bots: any[] = state.crew?.bots ?? [];
  const since = f.since ? new Date(Date.now() - Number(f.since) * 24 * 3600 * 1000).toISOString() : "";
  const query = (limit: number) => `audit?limit=${limit}&q=${encodeURIComponent(f.q)}&since=${encodeURIComponent(since)}`;
  let data: { entries: Entry[]; total: number };
  try {
    data = await api("GET", query(1000));
  } catch (err) {
    return fill(col, h("div", { class: "banner error" }, (err as Error).message));
  }
  if (state.view !== "audit") return;
  const again = () => auditView();

  // What is listed: the technical records and the app being opened are left out unless asked for.
  const shown = data.entries.filter((e) => (f.technical || !isTechnical(e)) && (f.openings || !isOpening(e)));
  const count = (id: Filter) => shown.filter((e) => matches(e, id)).length;
  const lines = fold(shown.filter((e) => matches(e, f.filter)));

  // Whether the record still matches its seals: a quiet line at the foot when it does, a warning at the top when not.
  const sealTop = h("div", { role: "alert" });
  const sealFoot = h("p", { class: "note small activityseal", role: "status" });
  api("GET", "audit/verify")
    .then((v) => {
      if (state.view !== "audit") return;
      if (!v.intact) return fill(sealTop, h("div", { class: "banner error" }, h("b", {}, "This record has been altered. "), `${v.problem?.why ?? ""}${v.problem?.at ? ` Near the entry of ${when(v.problem.at)}.` : ""} Someone or something changed it outside Talqava, so entries after that point cannot be relied on.`));
      const why = h("span", { hidden: true }, ` Every entry is sealed with the one before it, so changing or removing one would break the chain. ${v.checked.toLocaleString()} entr${v.checked === 1 ? "y was" : "ies were"} checked.${v.unsealed ? ` ${v.unsealed.toLocaleString()} older entries were written before sealing began and are not covered.` : ""}`);
      fill(sealFoot, "This record has not been altered. Checked just now. ", h("button", { class: "plain link", onclick: () => (why.hidden = !why.hidden) }, "What does that mean?"), why);
    })
    .catch(() => {});

  const csv = async () => {
    // The file takes up to 5,000 records for the time chosen, technical ones included: it is the full record.
    const all: { entries: Entry[] } = await api("GET", query(5000)).catch(() => data);
    const cell = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const rows = [["Time", "Who", "Kind", "What", "Detail", "Task", "Cost", "Worked"], ...all.entries.map((e) => [e.at, e.actorName, e.kind, e.action, e.detail ?? "", e.task ?? "", e.cost ?? "", e.ok === false ? "no" : "yes"])];
    const a = h("a", { href: URL.createObjectURL(new Blob([rows.map((r) => r.map(cell).join(",")).join("\n")], { type: "text/csv" })), download: `talqava-activity-${new Date().toISOString().slice(0, 10)}.csv` });
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const find = h("input", { type: "search", class: "activityfind", placeholder: "Find something, such as “invoice” or a name", value: f.q, "aria-label": "Find in the activity log" });
  find.addEventListener("keydown", (e: KeyboardEvent) => e.key === "Enter" && ((f.q = find.value.trim()), again()));
  find.addEventListener("search", () => find.value.trim() !== f.q && ((f.q = find.value.trim()), again()));
  const chips = FILTERS.map(([id, label]) => {
    const n = count(id);
    return h("button", { class: `chip ${f.filter === id ? "on" : ""} ${id === "failed" && n ? "bad" : ""}`, "aria-pressed": String(f.filter === id), onclick: () => ((f.filter = id), again()) }, id === "failed" && n ? `${label} ${n}` : label);
  });
  const sincePick = h("select", { class: "activitysince", "aria-label": "How far back", onchange: (e: Event) => ((f.since = (e.target as HTMLSelectElement).value), again()) }, SINCE.map(([v, t]) => h("option", { value: v, selected: v === f.since }, t)));
  const more = h("details", { class: "automenu" }, h("summary", { "aria-label": "More for the activity log", title: "More" }, "⋯"));
  const pick = (label: string, run: () => void) => h("button", { class: "plain", onclick: () => (more.removeAttribute("open"), run()) }, label);
  more.append(h("div", { class: "automenulist" }, pick("Save the record as a file", csv), pick(f.technical ? "Hide the technical records" : "Show the technical records", () => ((f.technical = !f.technical), again())), pick(f.openings ? "Hide when the app was opened" : "Show when the app was opened", () => ((f.openings = !f.openings), again()))));

  const botOf = (id: string) => bots.find((b) => b.id === id);
  const taskOf = (id?: string) => (id ? (state.quests ?? []).find((q: any) => q.id === id) : null);
  const face = (e: Entry) => ((bot) => (bot ? h("span", { class: "activityface", style: botStyle(bot) }, keycap(bot, 28, "", bot.type)) : h("span", { class: "activityface you", "aria-hidden": "true" }, e.actor === "owner" ? "You" : "T")))(botOf(e.actor));
  /** One record in full: what it was part of, whether it worked, what it cost, and the exact record. */
  const full = (e: Entry) => {
    const task = taskOf(e.task);
    const fact = (label: string, value: string) => h("div", {}, h("span", {}, label), h("em", {}, value));
    return h(
      "div",
      { class: "activityfull" },
      h("div", { class: "connmini" }, fact("When", `${when(e.at)}`), fact("Who", e.actor === "owner" ? "You" : e.actor === "system" ? "Talqava itself" : e.actorName), task ? fact("Part of", `“${task.title}”`) : null, fact("It worked", failed(e) ? "no" : "yes"), e.cost ? fact("It cost", money(e.cost)) : null),
      plainDetail(e) ? h("p", { class: "note" }, plainDetail(e)) : null,
      h("div", { class: "row wrap" }, task ? h("button", { class: "small", onclick: () => go("quest", e.task) }, "Open the task") : e.task && (state.convs ?? []).some((c: any) => c.id === e.task) ? h("button", { class: "small", onclick: () => go("chat", e.task) }, "Open the session") : null),
      h("details", { class: "connmore" }, h("summary", {}, "The exact record"), h("pre", { class: "activityraw" }, JSON.stringify(e, null, 2))),
    );
  };
  const row = (line: Line) => {
    const e = line.first;
    const box = h("details", { class: `activityrow ${line.failed ? "bad" : ""}` });
    const detail = line.all.length > 1 ? "" : plainDetail(e);
    box.append(
      h("summary", {}, h("span", { class: "activitytime" }, clock(e.at)), face(e), h("span", { class: "activitywords" }, h("b", {}, lineWords(line)), detail ? h("span", { class: "note" }, detail) : null), line.failed ? h("span", { class: "chip bad" }, "Did not work") : line.cost >= 0.005 ? h("span", { class: "activitycost" }, money(line.cost)) : null),
    );
    // Filled when opened: a folded line lists each record it stands for, a single one shows itself in full.
    box.addEventListener("toggle", () => {
      if (!box.open || box.querySelector(".activityfull, .activitymany")) return;
      box.append(line.all.length > 1 ? h("div", { class: "activitymany" }, line.all.map((x) => h("details", { class: "activityone" }, h("summary", {}, h("span", { class: "activitytime" }, clock(x.at)), h("span", {}, sentence(x))), full(x)))) : full(e));
    });
    return box;
  };
  const hidden = data.entries.filter(isTechnical).length;

  fill(
    col,
    sealTop,
    h("div", { class: "row activityhead" }, h("div", { class: "grow" }, h("h1", {}, "Activity log"), h("p", { class: "lead" }, "Everything you and your agents did, newest first. Kept on this computer; passwords and keys are never written down.")), more),
    find,
    h("div", { class: "row wrap simplechips activitychips", role: "group", "aria-label": "Show" }, chips, h("span", { class: "grow" }), sincePick),
    lines.length
      ? byDay(lines).map((d) => [h("h2", { class: "simplelabel" }, d.day), h("div", { class: "simplecard" }, d.lines.map(row))])
      : h("p", { class: "note simplecalm" }, f.q ? `Nothing matches “${f.q}” in this time.` : f.filter === "failed" ? "Nothing failed in this time." : "Nothing here for this time. What you and your agents do from now on is recorded."),
    data.total > data.entries.length ? h("p", { class: "note small" }, `These are the newest ${data.entries.length.toLocaleString()} of ${data.total.toLocaleString()}. Choose a shorter time or find something to see the rest; the saved file holds up to 5,000.`) : null,
    hidden && !f.technical ? h("p", { class: "note small" }, `${hidden.toLocaleString()} technical record${hidden === 1 ? " is" : "s are"} kept and left out of this list. `, h("button", { class: "plain link", onclick: () => ((f.technical = true), again()) }, "Show them")) : null,
    sealFoot,
  );
}
