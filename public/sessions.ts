// Home and sessions: the ask box, the list of what was asked, and one conversation.
//
// A screen in a file of its own. It takes the page's building blocks from app.ts, which shows this screen in turn;
// nothing here runs until the page has started.
import { activeOrg, api, attempt, botStyle, fill, go, h, heroVideo, icon, keycap, libDialog, loadCrew, loadOrgs, loadSpaces, needsKey, refreshList, roleLine, roleOf, sendQuest, setSpace, spaceName, state, toast, ui } from "/app.js";
import { onEvent, setRunning } from "/messages.js";
import { TASK_IDEAS, departmentOf, navFooter } from "/workdesk.js";
import { newTaskDialog } from "/tasks.js";
import { loadMail, mailMessages, markOf } from "/mailbox.js";
import { micButton } from "/speech.js";
import { ago, money } from "/words.js";
import { greeting, homeSummary, kindOfWaiting, suggestions } from "/home-lines.js";

export function conversationPane({ tools = false }: any = {}) {
  ui.log = h("div", { class: "col" });
  ui.scroll = h("div", { class: "scroll" }, ui.log);
  ui.input = h("textarea", { rows: 1, placeholder: `Message ${speaker()}…` });
  ui.send = h("button", { class: "primary" }, "Send");
  ui.cards = new Map<any, any>();
  ui.stream = null;
  ui.working = null;
  ui.input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      submit();
    }
  });
  ui.input.addEventListener("input", () => {
    ui.input.style.height = "auto";
    ui.input.style.height = `${Math.min(ui.input.scrollHeight, 240)}px`;
  });
  ui.send.addEventListener("click", () => (state.running ? attempt(() => api("POST", `conversations/${state.convId}/stop`)) : submit()));
  state.running = false;
  // In a chat, the box carries one choice, which AI model answers, beside the microphone and send. How hard it thinks is under Settings.
  if (tools) {
    return h("div", { class: "convo" }, ui.scroll, h("div", { class: "compose" }, h("div", { class: "col composebox" }, ui.input, h("div", { class: "composetools" }, h("span", { class: "askchip", title: "It asks you before it sends, changes or deletes anything, unless you told it otherwise." }, "Asks before it changes anything"), h("span", { class: "grow" }), chatBotOf() ? null : modelPicker(), state.canSpeak ? micButton(ui.input, "chatmic") : null, ui.send))));
  }
  return h("div", { class: "convo" }, ui.scroll, h("div", { class: "compose" }, h("div", { class: "col" }, ui.input, state.canSpeak ? micButton(ui.input, "chatmic") : null, ui.send)));
}

/**
 * Beside the chat: what is waiting on the owner, what is being worked on, and what got done today. The same items
 * as the Inbox, in three short lists, so the owner never has to leave the conversation to see where things stand.
 */
export function renderOverview() {
  if (!ui.over?.isConnected) return;
  let mail: any[] = [];
  try {
    // What the owner archived or deleted in the Inbox is out of the way here too, so this panel and the Inbox agree.
    mail = mailMessages().filter((m) => !markOf(m).archived && !markOf(m).deletedAt);
  } catch {}
  const today = new Date().toDateString();
  const needs = mail.filter((m) => m.label === "needs" || m.label === "failed");
  const working = mail.filter((m) => m.label === "working");
  const done = mail.filter((m) => m.label === "done" && new Date(m.activityAt ?? m.at).toDateString() === today);
  // With nothing waiting, running or done, the panel is not shown at all: an empty column says nothing.
  const quiet = !needs.length && !working.length && !done.length;
  ui.over.hidden = quiet;
  ui.body.classList.toggle("over", !quiet);
  if (quiet) return fill(ui.over);
  const open = (m) => ((ui.mailOpen = m.id), go("inbox"));
  const who = (m) => (m.bot ? roleOf(m.bot.id)?.title || m.bot.name : "");
  const card = (m, note, cls = "") => h("button", { class: `plain overcard ${cls}`, onclick: () => open(m), title: m.subject }, h("span", { class: "overrow" }, m.bot ? keycap(m.bot, 20, "", m.bot.type) : null, h("span", { class: "overname" }, m.subject)), h("span", { class: "note small" }, [who(m), note].filter(Boolean).join(", ")));
  const group = (title, list, body) => h("section", { class: "overgroup" }, h("div", { class: "label overlabel" }, h("span", { class: "grow" }, title), h("span", {}, String(list.length))), body);
  fill(
    ui.over,
    h("div", { class: "overhead" }, h("b", { class: "grow" }, "Overview"), h("button", { class: "plain link small", onclick: () => go("inbox") }, "Inbox")),
    [
          group("Waiting on you", needs, needs.length ? needs.slice(0, 5).map((m) => card(m, m.label === "failed" ? "stopped; needs a look" : "needs your yes", "wait")) : h("p", { class: "note small" }, "Nothing. You're up to date.")),
          group("Working", working, working.length ? working.slice(0, 5).map((m) => card(m, m.snippet ? String(m.snippet).slice(0, 60) : "")) : h("p", { class: "note small" }, "Nothing is running.")),
          done.length ? group("Done today", done, done.slice(0, 6).map((m) => h("button", { class: "plain overdone", onclick: () => open(m), title: m.subject }, m.subject))) : null,
        ],
  );
}

/**
 * One place to act on what needs the owner: the Inbox. Everywhere else says that something is waiting and leads
 * there, so an approval, an answer or a review is always given in the same place, in the same way.
 */
function waitingOnOwner(): any[] {
  try {
    return mailMessages().filter((m) => (m.label === "needs" || m.label === "failed") && !markOf(m).archived && !markOf(m).deletedAt);
  } catch {
    return [];
  }
}
/** Opens one waiting thing in the Inbox: the one for this task or this chat, or the Inbox itself when it is not found. */
export async function openNeed({ quest = null, chat = null }: { quest?: string | null; chat?: string | null } = {}) {
  if (!state.mail) await loadMail().catch(() => {});
  const found = waitingOnOwner().find((m) => (quest && m.q?.id === quest) || (chat && m.need?.c?.id === chat));
  if (found) ui.mailOpen = found.id;
  go("inbox");
}
/** A waiting thing's kind, whatever sort of message carries it. */
const kindOf = (m: any) => kindOfWaiting(m.kind === "need" ? m.need.kind : m.label === "failed" && !["pagechange", "rowchange", "proposal", "reminder"].includes(m.kind) ? "failed" : m.kind);
const PREFIX = /^(Approval needed|Plan to approve|Needs your answer before starting|To review|Ready for your review|Did not pass its check|Could not finish|Stopped at its budget|Suggested change|Table change|Proposal|Reminder): /;

/**
 * What needs the owner, on Home: the two that have waited longest, each with the button that opens it in the Inbox.
 * The Inbox holds the rest. Nothing when nothing waits.
 */
function needsCard() {
  const waiting = waitingOnOwner().slice().sort((a, b) => String(a.at).localeCompare(String(b.at)));
  if (!waiting.length) return null;
  const open = (m: any) => ((ui.mailOpen = m.id), go("inbox"));
  const row = (m: any) => {
    const kind = kindOf(m);
    const who = m.bot ? roleOf(m.bot.id)?.title || m.bot.title || m.bot.name : "Talqava";
    return h("div", { class: "simplerow needs" }, h("button", { class: "plain simplerowmain", onclick: () => open(m), title: m.subject }, m.bot ? keycap(m.bot, 36, kind.tone === "fix" ? "stuck" : "waiting", m.bot.type) : h("span", { class: "simpletile", "aria-hidden": "true" }, icon("inbox")), h("span", { class: "simplewords" }, h("b", {}, m.subject.replace(PREFIX, "")), h("span", { class: "note small" }, `${who} · ${kind.words.toLowerCase()} · ${ago(m.at)}`))), h("button", { class: kind.tone === "yes" ? "small primary" : "small", onclick: () => open(m) }, kind.button));
  };
  return h("div", { class: "simplecard homeneeds", role: "status" }, waiting.slice(0, 2).map(row), waiting.length > 2 ? h("button", { class: "plain link small simplemore", onclick: () => go("inbox") }, `And ${waiting.length - 2} more in your Inbox`) : null);
}

/** How a session stands, as words in its colour. */
const SESSION_WORDS = { waiting: ["Needs your yes", "wait"], working: ["Working", "ok"], stopped: ["Did not finish", "bad"], done: ["Done", ""], idle: ["Done", ""] };

/**
 * Sessions: everything the owner has asked for, as one list. The box to ask for something new is at the top, what
 * needs the owner is marked and has its button, and each line says who did it and how it stands in plain words.
 */
export async function sessionsView() {
  ui.body.className = "body";
  ui.log = null;
  const col = h("div", { class: "col page simplepage" });
  fill(ui.body, h("main", { class: "center" }, col));
  const again = () => state.view === "sessions" && (drawTop(), draw());
  // The box: what is typed here starts a new session, as on the New page.
  const ask = h("input", { id: "sessions-ask", type: "text", placeholder: "Ask your assistant anything. Type @ and a name to hand it to someone on your team.", "aria-label": "Start something new", autocomplete: "off" });
  const send = () => {
    const text = ask.value.trim();
    if (!text) return ask.focus();
    ui.pendingAsk = text;
    go("chat");
  };
  const box = h("form", { class: "card simpleask", onsubmit: (e) => (e.preventDefault(), send()) }, ask, h("div", { class: "row wrap simpleasktools" }, h("span", { class: "note small grow" }, "It asks you before it sends, changes or deletes anything."), state.config && !needsKey(state.config) ? modelPicker() : null, h("button", { class: "primary" }, "Ask")));
  const list = h("div", { class: "simplelist" });
  const lead = h("p", { class: "lead" });
  const needSlot = h("div", { class: "homeneedslot" });
  // A few things to try: pressing one puts it in the box, ready to send or change.
  const tries = h("div", { class: "row wrap hometries", role: "group", "aria-label": "Things to try" });
  const drawTop = () => {
    const sessions = state.sessions ?? [];
    const sum = homeSummary(waitingOnOwner().length, sessions.filter((x) => x.state === "working").length, ui.homeSpent ?? 0, money);
    fill(lead, h("b", {}, sum.lead), ` ${sum.rest}`);
    fill(needSlot, needsCard());
    const connected = (id: RegExp) => (ui.homeLinks ?? []).some((i: any) => i.state === "connected" && id.test(i.id));
    fill(tries, suggestions({ team: activeOrg().members?.length > 0, mail: connected(/gmail|outlook/), calendar: connected(/calendar|outlook/), tasks: sessions.some((x) => x.kind === "task") }).map((text) => h("button", { class: "chip hometry", onclick: () => ((ask.value = text), ask.focus()) }, text)));
  };
  // The first day: the three things between a new owner and a first result. Gone once all three are done.
  const setupCard = () => {
    const steps: [string, string, boolean, string, () => void][] = [
      ["Connect an AI model", "Your team thinks with it. Pick a service and paste its key, or use a free model on this computer.", !needsKey(state.config), "Connect", () => ((ui.integration = "ai-models"), go("integrations"))],
      ["Add your first agent", "Pick a job, such as a bookkeeper or an assistant. Adding one is free.", !state.orgs || activeOrg().members?.length > 0, "Pick a job", () => go("market")],
      ["Give it something to do", "One sentence is enough. It asks before it sends or changes anything.", (state.sessions ?? []).some((x) => x.kind === "task"), "Give a task", () => go("tasks")],
    ];
    if (steps.every((x) => x[2])) return null;
    const next = steps.findIndex((x) => !x[2]);
    return h(
      "div",
      { class: "simplecard homesteps" },
      steps.map(([title, about, done, label, run], i) => h("div", { class: `secline homestep ${done ? "done" : i === next ? "now" : ""}` }, h("span", { class: "homestepmark", "aria-hidden": "true" }, done ? "✓" : String(i + 1)), h("div", { class: "seclinewords" }, h("b", {}, title), h("span", { class: "note" }, done ? "Done." : about)), !done && i === next ? h("button", { class: "small primary", onclick: run }, label) : null)),
    );
  };
  const setupSlot = h("div", { class: "simplesetslot" });
  const change = (x, patch, done?) =>
    attempt(async () => {
      await api("PATCH", `conversations/${x.id}`, patch);
      await refreshList();
      again();
      if (done) toast(done);
    }, col);
  const open = (x) => (x.kind === "task" ? ((ui.questFrom = "sessions"), go("quest", x.id)) : go("chat", x.id));
  const row = (x) => {
    const who = x.kind === "task" ? x.bot : x.chatBot ? (state.crew?.bots ?? []).find((b) => b.id === x.chatBot) : null;
    const [words, tone] = SESSION_WORDS[x.state] ?? SESSION_WORDS.idle;
    const mood = x.state === "waiting" ? "waiting" : x.state === "working" ? "working" : x.state === "stopped" ? "stuck" : "";
    const menu = h("details", { class: "sessmenu" }, h("summary", { "aria-label": `More for ${x.title}`, title: "Pin, rename, archive" }, "⋯"));
    const pick = (label, run, cls = "") => h("button", { class: `plain ${cls}`, onclick: () => (menu.removeAttribute("open"), run()) }, label);
    menu.append(
      h(
        "div",
        { class: "automenulist" },
        x.archived ? null : pick(x.pinned ? "Unpin" : "Pin to the top", () => change(x, { pinned: !x.pinned })),
        pick("Rename…", async () => {
          const name = h("input", { id: "session-name", value: x.title, maxlength: 80, "aria-label": "Name" });
          const said = await libDialog("Rename this session", h("div", { class: "composeform" }, h("label", {}, "Name", name)), [["Save", () => name.value.trim(), true]]);
          if (said && said !== x.title) change(x, { title: said });
        }),
        pick(x.archived ? "Bring back" : "Archive", () => change(x, { archived: !x.archived }, x.archived ? "Brought back." : "Archived. Find it under Show archived sessions.")),
      ),
    );
    return h(
      "div",
      { class: `simplerow ${x.state === "waiting" ? "needs" : ""}` },
      h(
        "button",
        { class: "plain simplerowmain", onclick: () => open(x), title: x.title },
        who ? keycap(who, 36, mood, who.type) : h("span", { class: "simpletile", "aria-hidden": "true" }, icon("chat")),
        h("span", { class: "simplewords" }, h("b", {}, x.pinned ? `★ ${x.title}` : x.title), h("span", { class: "note small" }, `${who ? who.title || who.name : "Your assistant"}${x.scheduled ? ", by itself on its schedule" : ""}, ${ago(x.updatedAt)}`)),
        h("span", { class: `simplestate ${tone}` }, x.cost >= 0.005 && !tone ? `${words}, ${money(x.cost)}` : words),
      ),
      x.state === "waiting" ? h("button", { class: "small", onclick: () => openNeed(x.kind === "task" ? { quest: x.id } : { chat: x.id }) }, "Review") : null,
      menu,
    );
  };
  const draw = () => {
    const all = (state.sessions ?? []).filter((x) => (x.space || "") === state.space || x.kind === "task");
    const live = all.filter((x) => !x.archived);
    const is = { all: () => true, needs: (x) => x.state === "waiting" || x.state === "stopped", working: (x) => x.state === "working", done: (x) => x.state === "done" || x.state === "idle" };
    const f = is[ui.sessFilter] ? ui.sessFilter : "all";
    const shown = live.filter(is[f]);
    const today = new Date().toDateString();
    const sort = (xs) => xs.slice().sort((a, b) => Number(b.pinned) - Number(a.pinned));
    const now = sort(shown.filter((x) => x.pinned || new Date(x.updatedAt).toDateString() === today));
    const earlier = shown.filter((x) => !x.pinned && new Date(x.updatedAt).toDateString() !== today).slice(0, 80);
    const archived = all.filter((x) => x.archived);
    const group = (label, xs) => (xs.length ? h("section", { class: "simplegroup" }, h("h2", { class: "simplelabel" }, label), h("div", { class: "simplecard" }, xs.map(row))) : null);
    const chip = (id, label) => ((n) => (n || id === "all" || f === id ? h("button", { class: `simplechip ${f === id ? "on" : ""}`, "aria-pressed": String(f === id), onclick: () => ((ui.sessFilter = id), draw()) }, `${label} ${n}`) : null))(live.filter(is[id]).length);
    fill(
      list,
      live.length ? h("div", { class: "row wrap simplechips", role: "group", "aria-label": "Show" }, chip("all", "All"), chip("needs", "Needs you"), chip("working", "Working"), chip("done", "Done")) : null,
      group("Today", now),
      group("Earlier", earlier),
      live.length ? (shown.length ? null : h("p", { class: "note" }, "Nothing here right now.")) : h("p", { class: "note" }, state.space ? `Nothing in ${spaceName(state.space)} yet. Ask for something above to start.` : "Nothing yet. Ask for something above to start your first session."),
      archived.length ? h("button", { class: "plain link small", onclick: () => ((ui.showArchived = !ui.showArchived), draw()) }, ui.showArchived ? "Hide archived sessions" : `Show ${archived.length} archived session${archived.length === 1 ? "" : "s"}`) : null,
      ui.showArchived ? group("Archived", archived) : null,
    );
  };
  const spaces = state.spaces?.length ? h("select", { class: "simplespace", "aria-label": "Project", title: "Show one project's sessions" }, h("option", { value: "", selected: !state.space }, "General"), state.spaces.map((sp) => h("option", { value: sp.id, selected: sp.id === state.space }, sp.name))) : null;
  spaces?.addEventListener("change", () => (setSpace(spaces.value), draw()));
  const first = state.me?.person ? state.me.person.name.split(" ")[0] : "";
  fill(col, h("div", { class: "row wrap simplehead" }, h("div", { class: "grow" }, h("h1", {}, greeting(new Date().getHours(), first)), lead), spaces), needSlot, setupSlot, box, tries, list);
  drawTop();
  fill(setupSlot, setupCard());
  draw();
  // What today has cost, and which services are connected (for the sentence at the top and the things to try).
  const extras = Promise.all([api("GET", "usage?days=7").then((r) => (ui.homeSpent = r.byDay?.at(-1)?.cost ?? 0)), ui.homeLinks ? null : api("GET", "integrations").then((list) => (ui.homeLinks = Array.isArray(list) ? list : (list?.integrations ?? [])))]).catch(() => {});
  await Promise.all([refreshList(), extras, state.crew ? null : loadCrew().catch(() => {}), state.orgs ? null : loadOrgs().catch(() => {}), state.mail ? null : loadMail().catch(() => {})]);
  if (state.view === "sessions") fill(setupSlot, setupCard());
  again();
}

export function chatView() {
  ui.body.className = "body two over";
  ui.chatSide = h("aside", { class: "side" });
  const withBot = chatBotOf();
  ui.title = h("h1", {}, "New session");
  ui.meta = h("span", { class: "meta" });
  ui.remove = h("button", { class: "plain", title: "Delete this conversation", onclick: deleteChat, hidden: !state.convId }, "Delete");
  // An open chat shows the space it belongs to, wherever it was opened from.
  const open = state.convs.find((c) => c.id === state.convId);
  if (open && (open.space || "") !== state.space) setSpace(open.space);
  ui.move = moveChatPicker();
  ui.pin = h("button", { class: "plain", hidden: true, onclick: () => pinChat({ id: state.convId }, !state.convs.find((c) => c.id === state.convId)?.pinned) }, "Pin");
  syncPin();
  const pane = conversationPane({ tools: true });
  fill(ui.body, ui.chatSide, h("main", { class: "center flush" }, h("div", { class: "chathead", style: withBot ? botStyle(withBot) : "" }, h("button", { class: "plain backhome", onclick: () => go("sessions"), title: "Back to Home, where all your sessions are" }, "‹ Home"), withBot ? keycap(withBot, 28, "", withBot.type) : null, ui.title, withBot ? h("span", { class: "small muted", title: "This chat is with one agent, in its role. It uses that agent's instructions, powers, model and limits." }, roleLine(withBot, roleOf(withBot.id)?.title)) : null, ui.meta, ui.move, ui.pin, ui.remove), pane));
  ui.over = h("aside", { class: "overpane", "aria-label": "Overview" });
  ui.body.append(ui.over);
  renderOverview();
  if (!state.mail) loadMail().then(renderOverview).catch(() => {});
  renderChatList();
  setRunning(false);
  if (state.convId) connect(state.convId);
  else {
    // Something typed in the box on the Sessions page: it is sent now, as the first message of this new session.
    if (ui.pendingAsk) {
      ui.input.value = ui.pendingAsk;
      ui.pendingAsk = null;
      setTimeout(() => submit(), 0);
    }
    // A new session is where everything starts: what is missing to get going, a few things to try, and the box.
    if (!state.crew || !state.orgs) Promise.all([state.crew ? null : loadCrew(), state.orgs ? null : loadOrgs()]).then(() => state.view === "chat" && !state.convId && !ui.input.value && chatView()).catch(() => {});
    const bots = state.crew?.bots ?? [];
    const noModel = needsKey(state.config);
    const noTeam = Boolean(state.orgs) && !activeOrg().members?.length;
    const first = state.me?.person ? state.me.person.name.split(" ")[0] : "";
    const fromTeam: any[] = [];
    for (const b of bots) {
      const idea = (TASK_IDEAS[departmentOf(b.id)] ?? TASK_IDEAS[b.group] ?? [])[0];
      if (idea && !fromTeam.some((x) => x.idea === idea || x.dept === (departmentOf(b.id) ?? b.group))) fromTeam.push({ dept: departmentOf(b.id) ?? b.group ?? "Team", idea, bot: b });
      if (fromTeam.length === 3) break;
    }
    const ideas = fromTeam.length === 3 ? fromTeam : ["Summarize the news on a topic I care about", "Help me write an email", "Explain something step by step", "Find and compare options for me"].map((idea) => ({ dept: "", idea: `${idea}: `, bot: null }));
    const steps = [
      ["1", "Connect an AI model", "Your agents think with it. Pick a service and paste its key, or use a free model on this computer.", !noModel, () => ((ui.integration = "ai-models"), go("integrations"))],
      ["2", "Set up your team", "Say what your business does; Talqava suggests who you need.", !noTeam, () => ((ui.setup = { step: "mission" }), go("setup"))],
    ];
    ui.log.append(
      h(
        "div",
        { class: "empty hero" },
        heroVideo(),
        h("h2", {}, first ? `What do you need done, ${first}?` : "What do you need done?"),
        h("p", {}, noModel ? "One thing first: connect an AI model, so your team can think." : bots.length ? "Ask in your own words. Type @ and a name to give someone on your team a task; plain words go to your assistant." : "Ask in your own words. I can search the web, work with files and remember what matters to you."),
        noModel || noTeam ? h("div", { class: "card form askset" }, steps.filter((x) => !x[3]).map(([n, title, about, , run]) => h("div", { class: "istep" }, h("span", { class: "istepmark", "aria-hidden": "true" }, n), h("div", { class: "grow" }, h("b", {}, title), h("div", { class: "note small" }, about)), h("button", { class: n === "1" || !noModel ? "primary" : "", onclick: run }, n === "1" ? "Connect" : "Set up")))) : null,
        state.space
          ? h("p", { class: "note" }, `This session is in ${spaceName(state.space)}. I use ${spaceName(state.space)}'s memory along with your general memory, and what I learn here stays in ${spaceName(state.space)}.`)
          : null,
        h(
          "div",
          { class: "ideas" },
          ideas.map((x) => h("button", { title: "Puts this in the box, for you to change or send", onclick: () => ((ui.input.value = x.bot ? `@${x.bot.id} ${x.idea}` : x.idea), ui.input.focus()) }, x.idea.replace(/: $/, ""))),
        ),
        h("p", { class: "note small" }, bots.length ? h("button", { class: "plain link", onclick: () => newTaskDialog() }, "Give a task with more options") : null),
      ),
    );
  }
  ui.input.focus();
}

/**
 * Choose the AI model right where you chat. Lists Claude's models and every
 * model the other providers (Ollama, LM Studio and so on) say they have.
 */
/**
 * Which AI model answers, chosen in the message box. The button names the model in use; pressing it opens a short
 * list, not every model there is: the one in use, the ones kept (starred), the ones used lately and the backups.
 * Everything else is found by typing a few letters, or by opening a service. A long list is never shown at once.
 */
function modelPicker() {
  const c = state.config;
  const parts = (ref) => {
    const slash = ref.indexOf("/");
    const provider = c.providers.find((p) => p.id === ref.slice(0, slash));
    const name = ref.slice(slash + 1);
    const claude = provider?.kind === "anthropic";
    return { name: claude ? c.models.find((m) => m.id === name)?.label || name : name.split("/").pop(), service: claude ? "Claude" : provider?.name || ref.slice(0, slash), id: provider?.id ?? ref.slice(0, slash) };
  };
  const kept = (key) => {
    try {
      return JSON.parse(localStorage.getItem(key) ?? "[]").filter((x) => typeof x === "string");
    } catch {
      return [];
    }
  };
  const keep = (key, list) => {
    try {
      localStorage.setItem(key, JSON.stringify(list.slice(0, 12)));
    } catch {}
  };
  const button = h("button", { type: "button", class: "modelbtn", "aria-haspopup": "dialog", "aria-expanded": "false", title: "The AI model that answers. Press to choose another." });
  const name = () => fill(button, h("span", { class: "modelbtnname" }, parts(state.config.model).name), h("span", { class: "modelbtnmore", "aria-hidden": "true" }, "⌄"));
  name();
  // Every model of every connected service, fetched once when the list is first opened.
  let all: any = null;
  const load = async () =>
    (all ??= (
      await Promise.all(
        c.providers.map(async (p) => {
          if (p.kind === "anthropic") return c.hasApiKey ? c.models.map((m) => `${p.id}/${m.id}`) : [];
          const listed = await api("GET", `providers/${encodeURIComponent(p.id)}/models`).catch(() => ({ models: [] }));
          return listed.models.map((m) => `${p.id}/${m}`);
        }),
      )
    ).flat());
  const choose = (ref, box) =>
    attempt(async () => {
      state.config = await api("PUT", "settings", { model: ref });
      keep("talqava.models.recent", [ref, ...kept("talqava.models.recent").filter((x) => x !== ref)]);
      name();
      box.close();
    });
  button.addEventListener("click", () => {
    const open: any = document.querySelector(".modelmenu");
    if (open) return open.close();
    const box: any = h("div", { class: "modelmenu", role: "dialog", "aria-label": "Choose the AI model" });
    const find = h("input", { type: "search", class: "modelfind", placeholder: "Find a model by name", "aria-label": "Find a model", autocomplete: "off" });
    const list = h("div", { class: "modellist" });
    let openService = "";
    const row = (ref) => {
      const m = parts(ref);
      const starred = kept("talqava.models.kept").includes(ref);
      const star = h("button", { type: "button", class: `modelstar ${starred ? "on" : ""}`, "aria-pressed": String(starred), "aria-label": starred ? `Stop keeping ${m.name} in the short list` : `Keep ${m.name} in the short list`, title: starred ? "Kept in your short list. Press to take it out." : "Keep in your short list" }, starred ? "★" : "☆");
      star.addEventListener("click", (e) => {
        e.stopPropagation();
        keep("talqava.models.kept", starred ? kept("talqava.models.kept").filter((x) => x !== ref) : [ref, ...kept("talqava.models.kept")]);
        draw();
      });
      const on = ref === state.config.model;
      return h("div", { class: `modelrow ${on ? "on" : ""}` }, h("button", { type: "button", class: "modelrowmain", "aria-current": on ? "true" : null, onclick: () => choose(ref, box) }, h("span", { class: "modelrowname" }, m.name), h("span", { class: "modelrowby" }, m.service), on ? h("span", { class: "modelrowon" }, "In use") : null), star);
    };
    const group = (title, refs) => (refs.length ? [h("div", { class: "modelgroup" }, title), ...refs.map(row)] : []);
    const draw = () => {
      const q = find.value.trim().toLowerCase();
      const known = new Set<any>(all ?? []);
      const have = (ref) => !all || known.has(ref) || ref === state.config.model;
      if (q) {
        const hits = (all ?? []).filter((ref) => q.split(/\s+/).every((w) => ref.toLowerCase().includes(w) || parts(ref).service.toLowerCase().includes(w)));
        return fill(list, hits.length ? [...hits.slice(0, 40).map(row), hits.length > 40 ? h("p", { class: "note small modelnote" }, `${hits.length - 40} more. Type more of the name.`) : null] : h("p", { class: "note small modelnote" }, all ? "No model with that name. Add a service under Add or set up models." : "Looking…"));
      }
      const current = state.config.model;
      const starred = kept("talqava.models.kept").filter((r) => r !== current && have(r));
      const recent = kept("talqava.models.recent").filter((r) => r !== current && !starred.includes(r) && have(r)).slice(0, 4);
      const backups = (c.backups ?? []).filter((r) => r !== current && !starred.includes(r) && !recent.includes(r));
      const services = c.providers.map((p) => ({ p, refs: (all ?? []).filter((r) => r.startsWith(`${p.id}/`)) })).filter((x) => x.refs.length);
      fill(
        list,
        ...group("In use", [current]),
        ...group("Kept", starred),
        ...group("Used lately", recent),
        ...group("Backups", backups),
        services.length ? h("div", { class: "modelgroup" }, "Every model, by service") : all ? null : h("p", { class: "note small modelnote" }, "Looking for your services' models…"),
        services.flatMap(({ p, refs }) => {
          const isOpen = openService === p.id;
          const head = h("button", { type: "button", class: "modelservice", "aria-expanded": String(isOpen), onclick: () => ((openService = isOpen ? "" : p.id), draw()) }, h("span", { class: "grow" }, p.kind === "anthropic" ? "Claude" : p.name), h("span", { class: "modelrowby" }, `${refs.length} model${refs.length === 1 ? "" : "s"}`), h("span", { "aria-hidden": "true" }, isOpen ? "⌄" : "›"));
          return isOpen ? [head, ...refs.slice(0, 60).map(row), refs.length > 60 ? h("p", { class: "note small modelnote" }, `${refs.length - 60} more. Find one by typing its name above.`) : null] : [head];
        }),
      );
    };
    const away = (e) => !box.contains(e.target) && !button.contains(e.target) && box.close();
    const key = (e) => e.key === "Escape" && (box.close(), button.focus());
    box.close = () => (box.remove(), button.setAttribute("aria-expanded", "false"), document.removeEventListener("pointerdown", away, true), document.removeEventListener("keydown", key, true));
    find.addEventListener("input", draw);
    fill(box, find, list, h("button", { type: "button", class: "plain link small modeladd", onclick: () => (box.close(), (ui.integration = "ai-models"), go("integrations")) }, "Add or set up models…"));
    document.body.append(box);
    // Opens above the button, within the window.
    const at = button.getBoundingClientRect();
    box.style.left = `${Math.max(12, Math.min(at.left, window.innerWidth - 372))}px`;
    box.style.bottom = `${Math.max(12, window.innerHeight - at.top + 8)}px`;
    button.setAttribute("aria-expanded", "true");
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("keydown", key, true);
    draw();
    find.focus();
    load().then(() => box.isConnected && draw());
  });
  return button;
}

/** Moves the open chat to another space. Hidden until the chat exists. */
function moveChatPicker() {
  const pick = h(
    "select",
    { class: "modelpick", "aria-label": "Project of this chat", title: "The project this chat belongs to. Choose another to move it.", hidden: !state.convId || !state.spaces.length },
    h("option", { value: "", selected: !state.space }, "In General"),
    state.spaces.map((sp) => h("option", { value: sp.id, selected: sp.id === state.space }, `In ${sp.name}`)),
  );
  pick.addEventListener("change", () =>
    attempt(async () => {
      await api("PATCH", `conversations/${state.convId}`, { space: pick.value || null });
      setSpace(pick.value);
      await refreshList();
      renderChatList();
    }),
  );
  return pick;
}

/** The project picker at the top of the chat list, with a button to add one. Chats and memory are shown per project. */
function spacePicker() {
  if (ui.addingSpace) {
    const name = h("input", { placeholder: "Name, e.g. a client or a piece of work", maxlength: 40, "aria-label": "Name of the new project" });
    const cancel = () => ((ui.addingSpace = false), renderChatList(true));
    const form = h(
      "form",
      {
        class: "spaceform",
        onsubmit: (e) => {
          e.preventDefault();
          attempt(async () => {
            const made = await api("POST", "spaces", { name: name.value });
            ui.addingSpace = false;
            await loadSpaces();
            setSpace(made.id);
            go("chat");
          }, form);
        },
      },
      h("span", { class: "sidelabel" }, "New project"),
      name,
      h("p", { class: "note small" }, "A project keeps its own chats and memory, apart from the rest."),
      h("div", { class: "row" }, h("button", { class: "primary" }, "Create project"), h("button", { type: "button", onclick: cancel }, "Cancel")),
    );
    setTimeout(() => name.focus(), 0);
    return form;
  }
  const pick = h(
    "select",
    { "aria-label": "Project", title: "A project keeps its own chats and memory, apart from the rest." },
    h("option", { value: "", selected: !state.space }, "General"),
    state.spaces.map((sp) => h("option", { value: sp.id, selected: sp.id === state.space }, sp.name)),
    state.spaces.length ? h("option", { value: "+manage" }, "Manage projects…") : null,
  );
  pick.addEventListener("change", () => {
    if (pick.value === "+manage") return go("memory");
    setSpace(pick.value);
    go("chat");
  });
  return h(
    "div",
    { class: "projects" },
    h("label", { class: "sidelabel" }, "Project", pick),
    h("button", { class: "newproject", onclick: () => ((ui.addingSpace = true), renderChatList(true)) }, "＋ New project"),
  );
}

/** Pins or unpins a chat. Pinned chats stay at the top of their project's list. */
async function pinChat(c, pinned) {
  await attempt(async () => {
    await api("PATCH", `conversations/${c.id}`, { pinned });
    await refreshList();
    renderChatList(true);
    if (c.id === state.convId) syncPin();
  }, ui.chatSide);
}

/** Deletes a chat from the list, whichever chat is open. */
async function deleteChatFromList(c) {
  if (!confirm(`Delete the chat “${c.title}”? This cannot be undone.`)) return;
  await attempt(async () => {
    await api("DELETE", `conversations/${c.id}`);
    await refreshList();
    if (c.id === state.convId) go("chat");
    else renderChatList(true);
  }, ui.chatSide);
}

/** The pin button in the open chat's header says what a click will do. */
function syncPin() {
  if (!ui.pin) return;
  const open = state.convs.find((c) => c.id === state.convId);
  ui.pin.hidden = !state.convId;
  ui.pin.textContent = open?.pinned ? "Unpin" : "Pin";
  ui.pin.title = open?.pinned ? "Stop keeping this chat at the top of the list" : "Keep this chat at the top of the list";
}

export function renderChatList(force = false) {
  if (!ui.chatSide || state.view !== "chat") return;
  if (!force && ui.chatSide.contains(document.activeElement) && document.activeElement?.matches("input, select")) return; // not while the person is choosing or typing
  if (!force && ui.chatSide.querySelector(".sessmenu[open]")) return; // nor while a session's menu is open
  // One list of sessions: every chat and every task you started, newest first. Each can be pinned, renamed and archived.
  const all = (state.sessions ?? state.convs.map((c) => ({ ...c, kind: "chat", state: c.needsApproval ? "waiting" : c.running ? "working" : "idle" }))).filter((x) => (x.space || "") === state.space || x.kind === "task");
  const open = (x) => (x.kind === "task" ? ((ui.questFrom = "sessions"), go("quest", x.id)) : go("chat", x.id));
  const change = (x, patch, done?) =>
    attempt(async () => {
      await api("PATCH", `conversations/${x.id}`, patch);
      await refreshList();
      renderChatList(true);
      if (x.id === state.convId) syncPin();
      if (done) toast(done);
    }, ui.chatSide);
  const rename = async (x) => {
    const box = h("input", { id: "session-name", value: x.title, maxlength: 80, "aria-label": "Name" });
    const name = await libDialog("Rename this session", h("div", { class: "composeform" }, h("label", {}, "Name", box)), [["Save", () => box.value.trim(), true]]);
    if (name && name !== x.title) change(x, { title: name }).then(() => x.id === state.convId && ui.title && (ui.title.textContent = name));
  };
  const STATE_WORDS2 = { waiting: "Waiting for you", working: "Working", stopped: "Stopped before it finished" };
  const row = (x) => {
    const menu = h("details", { class: "sessmenu" }, h("summary", { "aria-label": `More for ${x.title}`, title: "Pin, rename, archive" }, "⋯"));
    const pick = (label, run, cls = "") => h("button", { class: `plain ${cls}`, onclick: () => (menu.removeAttribute("open"), run()) }, label);
    menu.append(
      h(
        "div",
        { class: "automenulist" },
        x.archived ? null : pick(x.pinned ? "Unpin" : "Pin to the top", () => change(x, { pinned: !x.pinned })),
        pick("Rename…", () => rename(x)),
        pick(x.archived ? "Bring back" : "Archive", () => change(x, { archived: !x.archived }, x.archived ? "Brought back." : "Archived. Find it under Show archived.")),
        x.kind === "chat" ? pick("Delete…", () => deleteChatFromList(x), "danger") : null,
      ),
    );
    const who = x.kind === "task" ? x.bot : chatBotOf(x.id);
    return h(
      "div",
      { class: `chatrow sessrow ${x.id === state.convId ? "on" : ""} ${x.pinned ? "pinned" : ""}` },
      h(
        "button",
        { class: `navlink ${x.id === state.convId ? "on" : ""}`, title: x.kind === "task" ? `${x.bot?.title || x.bot?.name || "An agent"}: ${x.title}` : x.title, onclick: () => open(x) },
        who ? keycap(who, 18, "", who.type) : h("span", { class: "sesskind", "aria-hidden": "true" }, icon("chat")),
        h("span", { class: "title" }, x.title),
        STATE_WORDS2[x.state] ? h("i", { class: `dot ${x.state === "waiting" ? "wait" : x.state === "stopped" ? "bad" : ""}`, title: STATE_WORDS2[x.state] }) : null,
      ),
      menu,
    );
  };
  const shown = all.filter((x) => !x.archived);
  const archived = all.filter((x) => x.archived);
  const today = new Date().toDateString();
  const pinned = shown.filter((x) => x.pinned);
  const now = shown.filter((x) => !x.pinned && new Date(x.updatedAt).toDateString() === today);
  const earlier = shown.filter((x) => !x.pinned && new Date(x.updatedAt).toDateString() !== today).slice(0, 60);
  const part = (label, list) => (list.length ? [h("div", { class: "listlabel" }, label), ...list.map(row)] : null);
  // Before the first session there is nothing to list: the page is the question and the box, and nothing else.
  // The list of sessions is Home's; an open session is only the conversation, with the way back at its head.
  const bare = true;
  ui.chatSide.hidden = bare;
  ui.body.classList.toggle("noside", bare);
  fill(ui.chatSide,
    spacePicker(),
    h(
      "div",
      { class: "chatlist" },
      part("Pinned", pinned),
      part("Today", now),
      part("Earlier", earlier),
      shown.length ? null : h("p", { class: "note small", style: "padding: 0 8px" }, state.space ? `Nothing in ${spaceName(state.space)} yet.` : "No sessions yet. Ask for something to start one."),
      archived.length ? h("button", { class: "plain link small sessarch", onclick: () => ((ui.showArchived = !ui.showArchived), renderChatList(true)) }, ui.showArchived ? "Hide archived" : `Show archived (${archived.length})`) : null,
      ui.showArchived ? part("Archived", archived) : null,
    ),
    navFooter("chat"),
  );
}

export async function submit() {
  const text = ui.input.value.trim();
  if (!text || state.running) return;
  // In a new session, "@name …" gives that agent a task; plain words go to the assistant.
  if (!state.convId) {
    const bots = state.crew?.bots ?? [];
    const mention = /^@([\w-]+)\s+([\s\S]+)$/.exec(text);
    const bot = mention ? bots.find((b) => b.id === mention[1].toLowerCase() || b.name.toLowerCase().replace(/\s+/g, "-").startsWith(mention[1].toLowerCase()) || b.name.toLowerCase().startsWith(mention[1].toLowerCase())) : null;
    if (mention && !bot) return toast(`Nobody on your team is called “${mention[1]}”. Open Team to see their names, or ask without the @.`);
    if (bot) return (ui.input.value = ""), sendQuest(bot, mention![2].trim());
  }
  await attempt(async () => {
    if (!state.convId) {
      const conv = await api("POST", "conversations", state.space ? { space: state.space } : {});
      state.convId = conv.id;
      if (ui.remove) ui.remove.hidden = false;
      if (ui.move) ui.move.hidden = !state.spaces.length;
      fill(ui.log, );
      connect(conv.id);
      await new Promise<any>((resolve) => state.source.addEventListener("open", resolve, { once: true }));
    }
    await api("POST", `conversations/${state.convId}/messages`, { text });
    ui.input.value = "";
    ui.input.style.height = "auto";
    refreshList().then(() => (renderChatList(), syncPin()));
  });
}

async function deleteChat() {
  if (!confirm("Delete this chat? This cannot be undone.")) return;
  await attempt(async () => {
    await api("DELETE", `conversations/${state.convId}`);
    await refreshList();
    go("chat");
  });
}

export function connect(id) {
  state.source?.close();
  state.source = new EventSource(`/api/conversations/${id}/events`);
  state.source.onmessage = (e) => {
    if (state.convId === id && ui.log) onEvent(JSON.parse(e.data));
  };
}

/** Who is talking in the open conversation: the quest's bot, or the agent. */
/** The bot a chat is with, when it is a chat with one bot in its role. */
export const chatBotOf = (id = state.convId) => {
  const botId = state.convs.find((c) => c.id === id)?.bot;
  return botId ? (state.crew?.bots ?? []).find((b) => b.id === botId) : undefined;
};
export const speaker = () => (state.view === "quest" ? (state.quests.find((q) => q.id === state.convId)?.bot.name ?? "the agent") : (chatBotOf()?.name ?? state.config.agentName));

/** Opens a chat with one bot, in its role. */
export async function chatWith(bot, where?) {
  await attempt(async () => {
    const conv = await api("POST", "conversations", { bot: bot.id, ...(state.space ? { space: state.space } : {}) });
    await refreshList();
    go("chat", conv.id);
  }, where);
}
