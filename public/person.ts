// One person on the team: what it is doing, what it has done, and what it is allowed to do.
//
// A screen in a file of its own. It takes the page's building blocks from app.ts, which shows this screen in turn;
// nothing here runs until the page has started.
import { POWER_NAMES, activeOrg, api, attempt, fill, go, h, keycap, roleOf, state, ui } from "/app.js";
import { openNeed } from "/sessions.js";
import { askBox, openTask } from "/tasks.js";
import { dueWords, progress, usualSteps } from "/task-lines.js";
import { ago, money } from "/words.js";

/** Today as a local day, "2026-11-29". */
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);

/**
 * The page for one person on the team. Its work is on the left: what it is on now, what is next, and what it did
 * lately, with the same box as the Tasks page for giving it something to do. What is set once is on the right: its
 * month, what it may do, and how it works. `edit` opens the full form for its job, abilities and look.
 */
export async function personView(bot: any, edit: () => void) {
  ui.body.className = "body";
  ui.log = null;
  const col = h("div", { class: "col page simplepage wide personpage" });
  fill(ui.body, h("main", { class: "center" }, col));
  const role = roleOf(bot.id);
  const name = role?.title || bot.title || bot.name;
  const boss = role?.manager ? activeOrg().members.find((m: any) => m.bot === role.manager)?.title : "";
  const draw = (data: any) => {
    const all: any[] = data?.items ?? [];
    ui.tasks = all;
    const mine = all.filter((t) => t.owner === bot.id);
    const paused = (data?.pausedAgents ?? []).some((a: any) => a.bot === bot.id);
    const now = mine.filter((t) => ["review", "waiting", "blocked", "working"].includes(t.status)).sort((a, b) => Number(a.status === "working") - Number(b.status === "working"));
    const next = mine.filter((t) => t.status === "todo" || t.status === "paused").sort((a, b) => (a.queue ?? 99) - (b.queue ?? 99));
    const done = mine.filter((t) => t.status === "done").sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const month = new Date().toISOString().slice(0, 7);
    const usual = usualSteps(mine.filter((t) => t.status === "done" || t.status === "review").map((t) => t.steps ?? 0));
    const needsYou = now.some((t) => t.status !== "working");
    const stopped = bot.month?.state === "stopped";
    const pill = paused ? ["Paused", "plain"] : needsYou ? ["Waiting for you", "wait"] : now.length ? ["Working", "ok"] : stopped ? ["At its monthly limit", "bad"] : ["Free", "plain"];
    const send = (action: string) => attempt(async () => (await api("POST", `work/agents/${action}`, { agents: [bot.id] }), draw(await api("GET", "work"))), col);
    const due = (t: any) => ((d) => (d ? [" · ", h("span", { class: d.late ? "duelate" : "" }, d.words)] : null))(dueWords(t.due, today()));
    const row = (t: any, words: string, end: Node | null) => h("div", { class: "simplerow" }, h("button", { class: "plain simplerowmain", onclick: () => openTask(t.id), title: t.title }, h("span", { class: "simplewords" }, h("b", {}, t.title), h("span", { class: "note small" }, words, due(t)))), end);
    const nowRow = (t: any) =>
      t.status === "review"
        ? row(t, `Finished ${ago(t.updatedAt)}. Read it, then accept it or send it back.`, h("button", { class: "small primary", onclick: () => openTask(t.id) }, "Read and accept"))
        : t.status === "blocked"
          ? row(t, `Stuck${t.detail ? `: ${t.detail}` : "."}`, h("button", { class: "small", onclick: () => openTask(t.id) }, "Have a look"))
          : t.status === "waiting"
            ? row(t, `Asks${t.detail ? `: ${t.detail}` : " for your answer."}`, h("button", { class: "small", onclick: () => (t.quest ? openNeed({ quest: t.quest }) : openTask(t.id)) }, "Answer"))
            : ((far) => row(t, `Working, ${far.words}`, h("span", { class: `taskbar ${far.share === null ? "unknown" : ""}`, role: "img", "aria-label": far.words }, h("i", { style: `width:${far.share ?? 100}%` }))))(progress(t.steps ?? 0, usual, t.subtasks));
    const group = (label: string, cls: string, rows: Node[], empty: string) => [h("h2", { class: `simplelabel ${cls}` }, label), h("div", { class: "simplecard" }, rows.length ? rows : h("p", { class: "note small simpleempty" }, empty))];
    const fact = (label: string, value: string) => h("div", {}, h("span", {}, label), h("em", {}, value));
    const powers: string[] = (bot.powers ?? []).map((p: string) => (POWER_NAMES as Record<string, string>)[p]).filter(Boolean);
    const spent = bot.month?.spent ?? 0;
    fill(
      col,
      h("p", { class: "note small personcrumb" }, h("button", { class: "plain link", onclick: () => go("people") }, "Your team"), ` › ${name}`),
      h(
        "div",
        { class: "row personhero" },
        keycap(bot, 56, needsYou ? "waiting" : now.length ? "working" : "", bot.type),
        h("div", { class: "grow personheroname" }, h("h1", {}, name), h("span", { class: "note" }, [role?.department, boss ? `reports to ${boss}` : role ? "reports to you" : ""].filter(Boolean).join(" · "))),
        h("span", { class: `simplestate ${pill[1]}` }, pill[0]),
        paused ? h("button", { class: "small primary", onclick: () => send("resume") }, "Resume") : h("button", { class: "small", onclick: () => confirm(`Pause the ${name}?\n\nWhat it is doing stops at a clean point and leaves a hand-over note. It starts nothing new until you resume it.`) && send("pause") }, "Pause"),
      ),
      col.querySelector(".askwrap") ?? askBox({ owner: bot.id, placeholder: `Give the ${name} something to do`, onCreated: () => api("GET", "work").then(draw).catch(() => {}) }),
      h(
        "div",
        { class: "persontwo" },
        h(
          "div",
          { class: "personcol" },
          group("Now", needsYou ? "needs" : "", now.map(nowRow), paused ? "Paused. Its tasks wait until you resume it." : "Nothing. It is free."),
          next.length ? group(`Next (${next.length})`, "", next.map((t) => row(t, t.status === "paused" ? "Paused" : t.queue > 1 ? `Number ${t.queue} on its list` : "Starts when it is free", null)), "") : null,
          done.length ? group("Done lately", "", done.slice(0, 5).map((t) => row(t, `Accepted ${ago(t.updatedAt)}`, t.cost >= 0.005 ? h("span", { class: "simplestate" }, money(t.cost)) : null)), "") : null,
        ),
        h(
          "div",
          { class: "personcol" },
          h("div", { class: "card personbox" }, h("b", {}, "This month"), h("div", { class: "personfacts" }, fact("Tasks done", String(done.filter((t) => t.updatedAt.slice(0, 7) === month).length)), fact("Cost", bot.month?.limit ? `${money(spent)} of ${money(bot.month.limit)}` : `${money(spent)}, no limit of its own`))),
          h(
            "div",
            { class: "card personbox" },
            h("b", {}, "What it may do"),
            h("div", { class: "personfacts" }, fact("Before it sends or changes anything", (bot.approvals ?? "ask") === "auto" ? "Does not ask" : "Asks first"), powers.slice(0, 5).map((p) => fact(p, "Yes")), powers.length > 5 ? h("div", {}, h("span", { class: "note small" }, `and ${powers.length - 5} more`)) : null),
          ),
          h("div", { class: "card personbox" }, h("b", {}, "How it works"), h("p", { class: "note small personjob" }, String(bot.instructions ?? "").replace(/\s+/g, " ").trim().slice(0, 180) || "No job description yet."), h("div", { class: "personfacts" }, fact("AI model", bot.model ? (bot.modelInfo?.label ?? bot.model) : "The team's"))),
          h("div", {}, h("button", { class: "small", onclick: edit }, "Change its job, abilities and look")),
        ),
      ),
    );
  };
  draw({ items: (ui.tasks ?? []).length ? ui.tasks : [], pausedAgents: ui.pausedAgents ?? [] });
  try {
    const data = await api("GET", "work");
    if (state.view === "bot" && state.botId === bot.id && col.isConnected) draw(data);
  } catch {}
}
