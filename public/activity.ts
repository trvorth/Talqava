// The Activity log: everything the owner and the agents did, as a diary. One line per thing, in plain words, under
// the day it happened. The app's own technical records stay in the record and the export, and show when asked for.
//
// A screen in a file of its own. It takes the page's building blocks from app.ts, which shows this screen in turn;
// nothing here runs until the page has started.
import { api, attempt, botStyle, fill, go, h, keycap, loadCrew, state, toast, ui } from "/app.js";
import { FILTERS, approvalFor, carriedOn, clock, dayLabel, daySummary, failed, isOpening, isTechnical, keyOf, matches, months, pieceWords, pieces, plainDetail, sentence, tally } from "/activity-lines.js";
import type { Entry, Filter, Piece } from "/activity-lines.js";
import { money, when } from "/words.js";

const SINCE: [string, string][] = [["1", "Last 24 hours"], ["7", "Last 7 days"], ["30", "Last 30 days"], ["", "All time"]];

export async function auditView() {
  ui.body.className = "body";
  ui.log = null;
  ui.audit ??= { filter: "all", since: "7", q: "", technical: false, openings: false, proof: false };
  const f: { filter: Filter; since: string; q: string; technical: boolean; openings: boolean; proof: boolean } = ui.audit;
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
  const FINE = "talqava.activity.fine";
  const fine = new Set<string>(((): string[] => {
    try {
      return JSON.parse(localStorage.getItem(FINE) ?? "[]");
    } catch {
      return [];
    }
  })());
  const within = (e: Entry, id: Filter) => matches(e, id) && (id !== "failed" || !fine.has(keyOf(e)));
  const count = (id: Filter) => shown.filter((e) => within(e, id)).length;
  // The day as pieces of work: one task is one entry. A search, or a narrowed view, lists what it found step by step.
  const whole = f.filter === "all" || f.filter === "agents" || f.filter === "you";
  const listed = shown.filter((e) => within(e, f.filter));
  const work: Piece[] = pieces(whole && !f.q ? listed : listed.map((e) => ({ ...e, task: undefined, taskWas: e.task })) as Entry[]);
  const today = pieces(shown).filter((x) => dayLabel(x.first.at) === "Today");

  // Whether the record still matches its seals: a quiet line at the foot when it does, a warning at the top when not.
  const sealTop = h("div", { role: "alert" });
  const sealFoot = h("p", { class: "note small activityseal", role: "status" });
  api("GET", "audit/verify")
    .then((v) => {
      if (state.view !== "audit") return;
      if (!v.intact) return fill(sealTop, h("div", { class: "banner error" }, h("b", {}, "This record has been altered. "), `${v.problem?.why ?? ""}${v.problem?.at ? ` Near the entry of ${when(v.problem.at)}.` : ""} Someone or something changed it outside Talqava, so entries after that point cannot be relied on.`));
      drawProof(v);
      fill(sealFoot, "This record has not been altered. Checked just now. ", h("button", { class: "plain link", onclick: () => ((f.proof = true), (proofBox.hidden = false), proofBox.scrollIntoView({ block: "center", behavior: "smooth" })) }, "See the proof"));
    })
    .catch(() => {});

  /** Saves one month of the record as a file a spreadsheet opens: the plain words and the exact record side by side. */
  const csv = async (month: string) => {
    const from = new Date(`${month}-01T00:00:00`);
    const to = new Date(from.getFullYear(), from.getMonth() + 1, 1).toISOString();
    const all: { entries: Entry[] } = await api("GET", `audit?limit=5000&q=&since=${encodeURIComponent(from.toISOString())}`);
    const rows = all.entries.filter((e) => e.at < to);
    if (!rows.length) return toast("Nothing was recorded in that month.");
    // A value a spreadsheet would read as a formula (=, +, -, @, tab, return first) starts with ' so it stays text (F98).
    const cell = (v: unknown) => `"${String(v ?? "").replace(/^[=+\-@\t\r]/, "'$&").replace(/"/g, '""')}"`;
    const lines = [["Time", "In plain words", "Who", "Kind", "What", "Detail", "Task", "Cost", "Worked"], ...rows.map((e) => [e.at, sentence(e), e.actorName, e.kind, e.action, e.detail ?? "", e.task ?? "", e.cost ?? "", e.ok === false ? "no" : "yes"])];
    const a = h("a", { href: URL.createObjectURL(new Blob([lines.map((r) => r.map(cell).join(",")).join("\n")], { type: "text/csv" })), download: `talqava-activity-${month}.csv` });
    a.click();
    URL.revokeObjectURL(a.href);
    toast(`Saved ${rows.length.toLocaleString()} entr${rows.length === 1 ? "y" : "ies"}.`);
  };
  // Proof that the record is untouched, and a copy to keep: beside the record they are about.
  const proofBox = h("div", { class: "activityproof", hidden: !f.proof });
  const drawProof = (v: any) => {
    const month = h("select", { "aria-label": "Which month" }, months().map(([id, name]) => h("option", { value: id }, name)));
    fill(
      proofBox,
      v ? h("div", { class: `secline activityintact ${v.intact ? "" : "bad"}` }, h("span", { class: "simpletick", "aria-hidden": "true" }, v.intact ? "✓" : "!"), h("div", { class: "seclinewords" }, h("b", {}, v.intact ? "The record is intact" : "The record has been altered"), h("span", { class: "note" }, v.intact ? `${v.checked.toLocaleString()} entr${v.checked === 1 ? "y" : "ies"} checked just now. None was changed, removed or added by hand. Each entry is sealed together with the one before it, so a change to any of them shows.` : (v.problem?.why ?? "")))) : null,
      h("div", { class: "simplecard" }, h("div", { class: "secline" }, h("div", { class: "seclinewords" }, h("b", {}, "Save a copy"), h("span", { class: "note" }, "One month as a file you can open in a spreadsheet, for your accountant or your own records.")), h("span", { class: "row" }, month, h("button", { class: "small primary", onclick: () => attempt(() => csv(month.value), col) }, "Save")))),
    );
  };
  drawProof(null);

  const find = h("input", { type: "search", class: "activityfind", placeholder: "Find something, such as “invoice” or a name", value: f.q, "aria-label": "Find in the activity log" });
  find.addEventListener("keydown", (e: KeyboardEvent) => e.key === "Enter" && ((f.q = find.value.trim()), again()));
  find.addEventListener("search", () => find.value.trim() !== f.q && ((f.q = find.value.trim()), again()));
  const chips = FILTERS.map(([id, label]) => {
    const n = count(id);
    if (id === "failed" && !n && f.filter !== id) return null;
    return h("button", { class: `chip ${f.filter === id ? "on" : ""} ${id === "failed" && n ? "bad" : ""}`, "aria-pressed": String(f.filter === id), onclick: () => ((f.filter = id), again()) }, id === "failed" && n ? `${label} ${n}` : label);
  });
  const sincePick = h("select", { class: "activitysince", "aria-label": "How far back", onchange: (e: Event) => ((f.since = (e.target as HTMLSelectElement).value), again()) }, SINCE.map(([v, t]) => h("option", { value: v, selected: v === f.since }, t)));
  const more = h("details", { class: "automenu" }, h("summary", { "aria-label": "More for the activity log", title: "More" }, "⋯"));
  const pick = (label: string, run: () => void) => h("button", { class: "plain", onclick: () => (more.removeAttribute("open"), run()) }, label);
  more.append(h("div", { class: "automenulist" }, pick(f.proof ? "Hide the proof and the copy" : "Proof, and a copy to keep", () => ((f.proof = !f.proof), again())), pick(f.technical ? "Hide the technical records" : "Show the technical records", () => ((f.technical = !f.technical), again())), pick(f.openings ? "Hide when the app was opened" : "Show when the app was opened", () => ((f.openings = !f.openings), again()))));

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
      h("div", { class: "connmini" }, fact("When", `${when(e.at)}`), fact("Who", e.actor === "owner" ? "You" : e.actor === "system" ? "Talqava itself" : e.actorName), task ? fact("For the task", `“${task.title}”`) : null, ((yes) => (yes ? fact("Did you say yes?", `Yes, at ${clock(yes.at)}`) : null))(approvalFor(e, data.entries)), fact("It worked", failed(e) ? "no" : "yes"), failed(e) && carriedOn(e, data.entries) ? fact("Did the work carry on?", carriedOn(e, data.entries)) : null, e.cost ? fact("It cost", money(e.cost)) : null),
      plainDetail(e) ? h("p", { class: "note" }, plainDetail(e)) : null,
      h("div", { class: "row wrap" }, task ? h("button", { class: "small", onclick: () => go("quest", e.task) }, "Open the task") : e.task && (state.convs ?? []).some((c: any) => c.id === e.task) ? h("button", { class: "small", onclick: () => go("chat", e.task) }, "Open the session") : null),
      h("details", { class: "connmore" }, h("summary", {}, "The exact record, for an accountant or auditor"), h("pre", { class: "activityraw" }, JSON.stringify(e, null, 2))),
    );
  };
  const row = (piece: Piece) => {
    const e = piece.first;
    const many = piece.all.length > 1;
    const box = h("details", { class: `activityrow ${piece.failed && !many ? "bad" : ""}` });
    const title = piece.task ? taskOf(piece.task)?.title : undefined;
    // A task says what it came to; the same thing done several times already says so in its heading.
    const under = many && piece.task ? [tally(piece), piece.failed ? h("span", { class: "activitybad" }, ` · ${piece.failed} step${piece.failed === 1 ? "" : "s"} did not work`) : null] : many ? null : plainDetail(e);
    box.append(
      h("summary", {}, h("span", { class: "activitytime" }, clock(e.at)), face(e), h("span", { class: "activitywords" }, h("b", {}, pieceWords(piece, title)), under ? h("span", { class: "note" }, under) : null), piece.failed && !many ? h("span", { class: "chip bad" }, "Did not work") : piece.cost >= 0.005 ? h("span", { class: "activitycost" }, money(piece.cost)) : null, many ? h("span", { class: "note small activityshow" }, piece.task ? "Show steps" : "Show each") : null),
    );
    // Filled when opened: a piece of work lists its steps, a single record shows itself in full.
    box.addEventListener("toggle", () => {
      const show = box.querySelector(".activityshow");
      if (show) show.textContent = box.open ? "Hide" : piece.task ? "Show steps" : "Show each";
      if (!box.open || box.querySelector(".activityfull, .activitymany")) return;
      box.append(many ? h("div", { class: "activitymany" }, piece.all.map((x) => h("details", { class: `activityone ${failed(x) ? "bad" : ""}` }, h("summary", {}, h("span", { class: "activitytime" }, clock(x.at)), h("span", {}, sentence(x))), full(x)))) : full(e));
    });
    return box;
  };
  /** Something that did not work, said in full: what happened, whether the work carried on, and what to do. */
  const trouble = (piece: Piece) => {
    const e = piece.first;
    const taskId = e.task ?? (e as Entry & { taskWas?: string }).taskWas;
    const task = taskOf(taskId);
    const went = carriedOn({ ...e, task: taskId }, data.entries);
    const dismiss = () => {
      for (const x of piece.all) fine.add(keyOf(x));
      try {
        localStorage.setItem(FINE, JSON.stringify([...fine].slice(-500)));
      } catch {}
      again();
    };
    return h(
      "div",
      { class: "activitytrouble" },
      h("div", { class: "row" }, face(e), h("div", { class: "activitywords" }, h("b", {}, sentence(e)), h("span", { class: "note" }, `${dayLabel(e.at)}, ${clock(e.at)}${task ? ` · for “${task.title}”` : ""}`))),
      plainDetail(e) ? h("p", {}, h("b", {}, "What happened. "), plainDetail(e)) : null,
      went ? h("p", {}, h("b", {}, "Did the work carry on? "), went) : null,
      h("div", { class: "row wrap" }, task ? h("button", { class: "small primary", onclick: () => go("quest", taskId) }, "Open the task") : null, h("button", { class: "small", onclick: dismiss, title: "Takes it out of this list. The entry itself stays in the record." }, "It does not matter")),
    );
  };
  const days: { day: string; work: Piece[] }[] = [];
  for (const piece of work) {
    const day = dayLabel(piece.first.at);
    if (days.at(-1)?.day === day) days.at(-1)!.work.push(piece);
    else days.push({ day, work: [piece] });
  }
  const sum = daySummary(today, money);
  const hidden = data.entries.filter(isTechnical).length;

  fill(
    col,
    sealTop,
    h("div", { class: "row activityhead" }, h("div", { class: "grow" }, h("h1", {}, "Activity log"), h("p", { class: "lead" }, h("b", {}, sum.lead), sum.rest ? ` ${sum.rest}` : "", " Kept on this computer; passwords and keys are never written down.")), more),
    proofBox,
    find,
    h("div", { class: "row wrap simplechips activitychips", role: "group", "aria-label": "Show" }, chips, h("span", { class: "grow" }), sincePick),
    work.length
      ? f.filter === "failed" && !f.q
        ? [work.map(trouble), h("p", { class: "note small" }, "“It does not matter” takes a line out of this list. The entry itself always stays in the record.")]
        : days.map((d) => [h("h2", { class: "simplelabel" }, d.day), h("div", { class: "simplecard" }, d.work.map(row))])
      : h("p", { class: "note simplecalm" }, f.q ? `Nothing matches “${f.q}” in this time.` : f.filter === "failed" ? "Nothing failed in this time." : "Nothing here for this time. What you and your agents do from now on is recorded."),
    data.total > data.entries.length ? h("p", { class: "note small" }, `These are the newest ${data.entries.length.toLocaleString()} of ${data.total.toLocaleString()}. Choose a shorter time or find something to see the rest; the saved file holds up to 5,000.`) : null,
    hidden && !f.technical ? h("p", { class: "note small" }, `${hidden.toLocaleString()} technical record${hidden === 1 ? " is" : "s are"} kept and left out of this list. `, h("button", { class: "plain link", onclick: () => ((f.technical = true), again()) }, "Show them")) : null,
    sealFoot,
  );
}
