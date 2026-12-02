// The Inbox: what waits on the owner, updates from the team, and the archive.
//
// A screen in a file of its own. It takes the page's building blocks from app.ts, which shows this screen in turn;
// nothing here runs until the page has started.
import { activeOrg, api, attempt, botStyle, fill, go, h, handoverCard, inboxItems, isLive, keycap, libDialog, loadCrew, loadOrgs, loadQuests, ownTasks, planCard, refreshList, renderRecent, roleOf, seenUpdates, state, toast, ui, whyChain } from "/app.js";
import { approvalAsk, stepWords } from "/messages.js";
import { departmentOf } from "/workdesk.js";
import { openTask } from "/tasks.js";
import { renderOverview } from "/sessions.js";
import { diffText, openPage } from "/workspace.js";
import { briefingEdit } from "/schedules.js";
import { renderMarkdown } from "/markdown.js";
import { NAMES, money, shortWhen, when } from "/words.js";
import { dayGroup, inboxSummary, kindOfWaiting } from "/home-lines.js";

// Every task the person assigned is a message thread from the agent doing it; approvals, failures and budget
// stops arrive as messages too. The person reads, saves (stars), archives and deletes them like email. Only
// those marks are stored (on this computer); the messages are built from the tasks each time.

// In the inbox an agent goes by its job title, as everywhere else in the app. The owner can give it a person's name
// instead (Rename); the suggested names are picked from the agent's id, so a suggestion stays the same every time.
const FIRST_NAMES = ["Maya", "Noah", "Ava", "Liam", "Zara", "Ethan", "Priya", "Lucas", "Sofia", "Omar", "Chloe", "Mateo", "Amara", "Daniel", "Leila", "Kenji", "Grace", "Ravi", "Nora", "Diego", "Hana", "Samuel", "Isla", "Arjun", "Elena", "Theo", "Yara", "Marcus", "Ines", "Jonah", "Mei", "Felix", "Aisha", "Leo", "Camila", "Owen", "Nadia", "Hugo", "Ruby", "Tariq", "Freya", "Kofi", "Lina", "Rafael", "June", "Idris", "Sana", "Elias"];
const LAST_NAMES = ["Brooks", "Chen", "Patel", "Rivera", "Okafor", "Novak", "Kim", "Hughes", "Silva", "Moreau", "Haddad", "Larsen", "Ito", "Mensah", "Costa", "Fischer", "Reyes", "Sato", "Walsh", "Kaur", "Bennett", "Duarte", "Lindqvist", "Nakamura", "Adeyemi", "Byrne", "Castillo", "Dubois"];
const nameHash = (text, seed) => [...text].reduce((h, c) => (Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0), seed);
const defaultAgentName = (id) => `${FIRST_NAMES[nameHash(id, 2166136261) % FIRST_NAMES.length]} ${LAST_NAMES[nameHash(id, 374761393) % LAST_NAMES.length]}`;
/** The name an agent goes by in the inbox: the one the owner gave it, or its job title, as everywhere else. */
const agentRole = (bot) => (bot ? activeOrg()?.members?.find((m) => m.bot === bot.id)?.title || bot.title || bot.name : "Your workspace");
export const agentName = (bot) => (bot ? state.mail?.names?.[bot.id] || agentRole(bot) : "Talqava");

/** Changes agents suggested to workspace pages, waiting for the owner. */
export async function loadPageSuggestions() {
  const before = JSON.stringify((state.pageSuggestions ?? []).map((s) => s.id));
  const rowsBefore = JSON.stringify((state.rowChanges ?? []).map((c) => c.id));
  const remindersBefore = JSON.stringify((state.reminders ?? []).map((r) => r.id));
  [state.pageSuggestions, state.rowChanges, state.reminders] = await Promise.all([api("GET", "workspace/suggestions").catch(() => state.pageSuggestions ?? []), api("GET", "workspace/tables/waiting").catch(() => state.rowChanges ?? []), api("GET", "workspace/reminders").catch(() => state.reminders ?? [])]);
  if (state.view === "inbox" && (JSON.stringify(state.reminders.map((r) => r.id)) !== remindersBefore || JSON.stringify(state.pageSuggestions.map((s) => s.id)) !== before || JSON.stringify(state.rowChanges.map((c) => c.id)) !== rowsBefore)) renderInbox();
}

export async function loadMail() {
  loadPageSuggestions();
  try {
    [state.mail, state.workItems, state.serviceProblems, state.checkIn, state.briefings] = await Promise.all([api("GET", "inbox"), api("GET", "work").then((w) => w.items).catch(() => state.workItems ?? []), api("GET", "gateway/problems").catch(() => state.serviceProblems ?? []), api("GET", "work/checkin").catch(() => state.checkIn ?? null), api("GET", "jobs/briefings").catch(() => state.briefings ?? null)]);
    state.autoJobs = await api("GET", "jobs").catch(() => state.autoJobs ?? []);
  } catch {
    state.mail ??= { messages: {}, names: {} };
  }
}

const MONTH_START = () => `${new Date().toISOString().slice(0, 7)}-01T00:00:00.000Z`;

/** Every message: one per task the person assigned, plus whatever else needs them. Newest activity first. */
export function mailMessages() {
  const out: any[] = [];
  const own = ownTasks();
  const needs = inboxItems().needs;
  // A plan to approve, a question before starting, or finished work to review is shown as that, with its buttons, instead of as the task's ordinary message.
  const ACTION = new Set<any>(["plan", "asking", "taskreview"]);
  const actionFor = new Set<any>(needs.filter((n) => n.q && ACTION.has(n.kind)).map((n) => n.q));
  for (const q of own) {
    if (actionFor.has(q)) continue;
    // A watching briefing that found nothing new answers with two words, and the owner is not disturbed.
    if (!isLive(q) && /^\W*NOTHING NEW\W*$/i.test(String(q.said ?? ""))) continue;
    const live = isLive(q);
    const failed = q.status === "failed" || q.status === "budget" || (q.check && !q.check.passed) || (!live && q.chain?.stopped > 0);
    const label = q.approvals?.length || q.status === "asking" ? "needs" : failed ? "failed" : live ? "working" : "done";
    const snippet = q.status === "failed" && q.note ? q.note : q.said || (live ? "Working on it now." : "Finished without a written report.");
    out.push({ id: `task:${q.id}`, kind: "task", q, bot: q.bot, subject: q.title, snippet, at: q.updatedAt, activityAt: live && !q.approvals?.length ? q.createdAt : q.updatedAt, label });
  }
  for (const n of needs) {
    if (n.q && own.includes(n.q) && !ACTION.has(n.kind)) continue;
    // A part of a task the person assigned reports inside that task's message; only a part waiting for approval (or for a review of its changes) writes on its own.
    if (n.q?.parent && n.kind !== "approval" && n.kind !== "review") continue;
    const q = n.q;
    if (n.kind === "approval") out.push({ id: `need:approval:${q.id}:${n.approval.id}`, kind: "need", need: n, q, bot: q.bot, subject: `Approval needed: ${NAMES[n.approval.name] || n.approval.name} for “${q.title}”`, snippet: n.approval.name === "bash" ? n.approval.input.command : JSON.stringify(n.approval.input), at: q.updatedAt, activityAt: q.updatedAt, label: "needs" });
    else if (n.kind === "plan") out.push({ id: `need:plan:${q.id}:${q.plan.version}`, kind: "need", need: n, q, bot: q.bot, subject: `Plan to approve: ${q.title}`, snippet: q.plan.summary ?? "", at: q.plan.at ?? q.updatedAt, activityAt: q.updatedAt, label: "needs" });
    else if (n.kind === "asking") out.push({ id: `need:asking:${q.id}`, kind: "need", need: n, q, bot: q.bot, subject: `Needs your answer before starting: ${q.title}`, snippet: q.note || "I need something from you before I start.", at: q.updatedAt, activityAt: q.updatedAt, label: "needs" });
    else if (n.kind === "taskreview") out.push({ id: `need:taskreview:${n.t.id}:${q.updatedAt}`, kind: "need", need: n, q, bot: q.bot, subject: `To review: #${n.t.number} ${n.t.title}`, snippet: q.said ? q.said.replace(/\s+/g, " ").slice(0, 160) : "Finished. Accept it, or send it back with a comment.", at: q.updatedAt, activityAt: q.updatedAt, label: "needs" });
    else if (n.kind === "review") out.push({ id: `need:review:${q.id}`, kind: "need", need: n, q, bot: q.bot, subject: `Ready for your review: ${q.title}`, snippet: `${q.changedFiles ?? "Some"} file${q.changedFiles === 1 ? "" : "s"} changed on ${q.branch}.`, at: q.updatedAt, activityAt: q.updatedAt, label: "needs" });
    else if (n.kind === "check") out.push({ id: `need:check:${q.id}`, kind: "need", need: n, q, bot: q.bot, subject: `Did not pass its check: ${q.title}`, snippet: "The result did not pass its check. Open the task to see why.", at: q.updatedAt, activityAt: q.updatedAt, label: "failed" });
    else if (n.kind === "failed") out.push({ id: `need:failed:${q.id}`, kind: "need", need: n, q, bot: q.bot, subject: `Could not finish: ${q.title}`, snippet: q.note || "The task failed.", at: q.updatedAt, activityAt: q.updatedAt, label: "failed" });
    else if (n.kind === "budget") out.push({ id: `need:budget:${q.id}`, kind: "need", need: n, q, bot: q.bot, subject: `Stopped at its budget: ${q.title}`, snippet: "Reply “continue” to keep going.", at: q.updatedAt, activityAt: q.updatedAt, label: "failed" });
    else if (n.kind === "chat") out.push({ id: `need:chat:${n.c.id}`, kind: "need", need: n, bot: null, subject: "A chat is waiting for you to allow a step", snippet: n.c.title, at: n.c.updatedAt ?? MONTH_START(), activityAt: n.c.updatedAt ?? MONTH_START(), label: "needs" });
    else if (n.kind === "monthly") out.push({ id: `need:monthly:${n.bot.id}:${MONTH_START().slice(0, 7)}`, kind: "need", need: n, bot: n.bot, subject: "I have reached my monthly budget", snippet: `${money(n.bot.month.spent)} of ${money(n.bot.month.limit)}. I start no new work until you raise it.`, at: MONTH_START(), activityAt: MONTH_START(), label: "needs" });
    else if (n.kind === "auto") out.push({ id: `need:auto:${n.j.id}:${n.j.last.at}`, kind: "need", need: n, bot: null, subject: n.j.last.outcome === "skipped" ? `${n.j.name} was left out this time` : `${n.j.name} did not work`, snippet: n.j.last.words, at: n.j.last.at, activityAt: n.j.last.at, label: "failed" });
    else if (n.kind === "service") out.push({ id: `need:service:${n.p.id}:${n.p.problem.slice(0, 40)}`, kind: "need", need: n, bot: null, subject: `${n.p.name} is not working`, snippet: n.p.problem, at: new Date().toISOString(), activityAt: new Date().toISOString(), label: "needs" });
    else if (n.kind === "monthlynear") out.push({ id: `need:monthlynear:${n.bot.id}:${MONTH_START().slice(0, 7)}`, kind: "need", need: n, bot: n.bot, subject: "I am close to my monthly limit", snippet: `${money(n.bot.month.spent)} of ${money(n.bot.month.limit)} used. At the limit I start no new work until the month turns.`, at: MONTH_START(), activityAt: MONTH_START(), label: "needs" });
    else if (n.kind === "totalnear") out.push({ id: `need:totalnear:${MONTH_START().slice(0, 7)}`, kind: "need", need: n, bot: null, subject: "Your team is close to this month's limit", snippet: "Past 80%. At the limit no agent starts new work until you raise it or the month turns.", at: MONTH_START(), activityAt: MONTH_START(), label: "needs" });
    else if (n.kind === "total") out.push({ id: `need:total:${MONTH_START().slice(0, 7)}`, kind: "need", need: n, bot: null, subject: "Your agents have reached this month's budget", snippet: "No agent starts new work until you raise it or the month turns.", at: MONTH_START(), activityAt: MONTH_START(), label: "needs" });
  }
  // The leads' daily check-in: one message a day, built from the tasks.
  if (state.checkIn?.groups?.length) {
    const day = new Date();
    const at = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 8).toISOString();
    const g = state.checkIn.groups;
    const n = (k) => g.reduce((sum, x) => sum + x[k].length, 0);
    out.push({ id: `checkin:${at.slice(0, 10)}`, kind: "checkin", bot: null, subject: "Daily check-in from your leads", snippet: `${n("moved")} moved, ${n("stuck")} stuck or waiting, ${n("next")} up next, across ${g.length} group${g.length === 1 ? "" : "s"}.`, at, activityAt: at, label: n("stuck") ? "needs" : "done" });
  }
  // A briefing built from your own tasks (the Monday plan, the Friday wrap-up): the latest of each kind.
  for (const d of state.briefings?.digests ?? []) {
    const def = (state.briefings.briefings ?? []).find((b) => b.id === d.id);
    const bot = state.crew?.bots.find((b) => b.id === def?.sender?.bot) ?? null;
    out.push({ id: `digest:${d.id}:${d.at.slice(0, 10)}`, kind: "digest", digest: d, briefing: def ?? null, bot, subject: `${d.name}, ${new Date(d.at).toLocaleDateString(undefined, { weekday: "long" })}`, snippet: d.text.split("\n")[0], at: d.at, activityAt: d.at, label: "done" });
  }
  // A change an agent suggested to a workspace page waits in the inbox too.
  for (const sg of state.pageSuggestions ?? []) {
    const bot = state.crew?.bots.find((b) => b.id === sg.author) ?? null;
    out.push({ id: `page:${sg.id}`, kind: "pagechange", suggestion: sg, bot, subject: `Suggested change: “${sg.pageTitle}”`, snippet: sg.note || "A change to a workspace page, for you to accept or decline.", at: sg.createdAt, activityAt: sg.createdAt, label: "needs" });
  }
  // A reminder you set on a note or document, once its time has come.
  for (const r of state.reminders ?? []) out.push({ id: `remind:${r.id}:${r.remindAt}`, kind: "reminder", reminder: r, bot: null, subject: `Reminder: “${r.title}”`, snippet: "You asked to be reminded of this.", at: r.remindAt, activityAt: r.remindAt, label: "needs" });
  // So does a change an agent asked for in a workspace table.
  for (const ch of state.rowChanges ?? []) {
    const bot = state.crew?.bots.find((b) => b.id === ch.author) ?? null;
    out.push({ id: `row:${ch.id}`, kind: "rowchange", change: ch, bot, subject: `Table change: “${ch.tableName}”`, snippet: ch.words, at: ch.createdAt, activityAt: ch.createdAt, label: "needs" });
  }
  // A position an agent proposed waits in the inbox for the owner's answer.
  for (const org of state.orgs?.orgs ?? [])
    for (const p of org.proposals ?? []) {
      const bot = state.crew?.bots.find((b) => b.id === p.by) ?? null;
      out.push({ id: `proposal:${p.id}`, kind: "proposal", proposal: p, org, bot, subject: `Proposal: add a ${p.title}`, snippet: p.why, at: p.createdAt, activityAt: p.createdAt, label: "needs" });
    }
  return out;
}

/** The owner's answer to a position an agent proposed. Declining asks, optionally, why: the agent is told and does not ask again. */
export async function answerProposal(org, p, decision, where) {
  let answer = "";
  if (decision === "decline") {
    const why = h("input", { maxlength: 300, placeholder: "e.g. Not this quarter; the Head of Sales covers it.", "aria-label": "Why not" });
    const got = await libDialog(`Decline the ${p.title}?`, h("div", { class: "composeform" }, h("p", { class: "note" }, `The ${p.byName} won't propose it again. You can say why, so they know.`), h("label", {}, "Why not (optional)", why)), [["Decline", () => ({ answer: why.value.trim() }), true]]);
    if (!got) return;
    answer = got.answer;
  }
  return attempt(async () => {
    await api("POST", `orgs/${org.id}/proposals/${p.id}`, { decision, answer });
    await Promise.all([loadOrgs(), loadCrew()]);
  }, where);
}

export const markOf = (m) => state.mail?.messages?.[m.id] ?? {};
/** Unread: never opened, or something new happened since it was opened. Before the inbox kept marks, the last visit counts. */
const isUnread = (m) => {
  const mark = markOf(m);
  const seen = mark.readAt || (state.mail && Object.keys(state.mail.messages ?? {}).length ? "" : seenUpdates());
  return !seen || String(m.activityAt) > seen;
};
export const LABEL_WORDS = { needs: "Needs you", failed: "Problem", working: "In progress", done: "Done" };

export function syncInboxCount() {
  if (!ui.inboxCount) return;
  if (!state.mail && !ui.mailLoading) ui.mailLoading = loadMail().then(() => syncInboxCount());
  const n = mailMessages().filter((m) => waitsOnYou(m) && !markOf(m).archived && !markOf(m).deletedAt).length;
  ui.inboxCount.hidden = !n;
  ui.inboxCount.textContent = String(n);
  renderRecent();
  renderOverview();
}

async function mailMark(ids, set) {
  if (!ids.length) return;
  try {
    state.mail = await api("PATCH", "inbox", { ids, ...set });
  } catch (err) {
    ui.mailNote = (err as Error).message;
  }
  renderInbox();
  syncInboxCount();
}

/** The briefing a message came from, if any: one built from the tasks, or the task a briefing's last run made. */
function briefingFor(m) {
  if (m.kind === "digest") return m.briefing;
  if (m.kind !== "task" || !m.q) return null;
  return (state.briefings?.briefings ?? []).find((b) => b.on?.lastTaskId && (state.workItems ?? []).some((w) => w.id === b.on.lastTaskId && w.quest === m.q.id)) ?? null;
}

/** The Inbox's three lists. A message is in exactly one: it waits on the owner, it is news, or it is put away. */
const waitsOnYou = (m) => m.label === "needs" || m.label === "failed";
const INBOX_TABS: [string, string, (m: any, mark: any) => boolean][] = [
  ["waiting", "Waiting for you", (m, k) => waitsOnYou(m) && !k.archived && !k.deletedAt],
  ["updates", "Updates", (m, k) => !waitsOnYou(m) && !k.archived && !k.deletedAt],
  ["done", "Dealt with", (m, k) => k.archived && !k.deletedAt],
];
/** What kind of thing a waiting message is: a decision said one of a few ways, or something to fix. */
function waitingKind(m: any) {
  return kindOfWaiting(m.kind === "need" ? m.need.kind : m.label === "failed" && !["pagechange", "rowchange", "proposal", "reminder"].includes(m.kind) ? "failed" : m.kind);
}

export function inboxView() {
  ui.body.className = "body";
  ui.log = null;
  ui.mailTab ??= "waiting";
  ui.mailBody ??= {};
  ui.mailDraft ??= {};
  ui.mailListKey = ui.mailReadKey = null;
  // The search box is made once, so typing is never interrupted when new messages arrive.
  const find = h("input", { type: "search", class: "inboxfind", placeholder: "Search…", value: ui.mailFind ?? "", "aria-label": "Search the Inbox" });
  find.addEventListener("input", () => ((ui.mailFind = find.value), (ui.mailOpen = null), renderInbox()));
  ui.mailTabs = h("div", { class: "inboxtabs", role: "tablist", "aria-label": "Inbox" });
  ui.mailList = h("div", { class: "inboxlist" });
  ui.mailRead = h("article", { class: "inboxread mailread" });
  ui.mailSum = h("p", { class: "lead" });
  ui.mailTools = h("span", { class: "inboxtools" });
  ui.inbox = h("div", { class: "inbox2" }, h("div", { class: "inboxhead" }, h("h1", {}, "Inbox"), ui.mailSum, h("div", { class: "inboxbar" }, ui.mailTabs, ui.mailTools, find)), h("div", { class: "inboxpanes" }, ui.mailList, ui.mailRead));
  fill(ui.body, h("main", { class: "center" }, ui.inbox));
  // Opened from elsewhere on one message: show the list it is in.
  ui.mailJump = Boolean(ui.mailOpen);
  renderInbox();
  Promise.all([loadCrew(), loadMail()]).then(() => state.view === "inbox" && (renderInbox(), syncInboxCount()));
}

export function renderInbox() {
  if (state.view !== "inbox" || !ui.mailList) return;
  const all = mailMessages().filter((m) => !markOf(m).purged && !markOf(m).deletedAt);
  const words = (ui.mailFind ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const haystack = (m) => `${agentName(m.bot)} ${agentRole(m.bot)} ${m.subject} ${m.snippet}`.toLowerCase();
  const inTab = (id) => all.filter((m) => INBOX_TABS.find(([x]) => x === id)![2](m, markOf(m)));
  if (ui.mailJump && ui.mailOpen) {
    const target = all.find((m) => m.id === ui.mailOpen);
    if (target) ui.mailTab = INBOX_TABS.find(([, , test]) => test(target, markOf(target)))?.[0] ?? ui.mailTab;
  }
  const tab = INBOX_TABS.some(([id]) => id === ui.mailTab) ? ui.mailTab : "waiting";
  const newest = (x, y) => String(y.at).localeCompare(String(x.at));
  const shown = (words.length ? all.filter((m) => words.every((w) => haystack(m).includes(w))) : inTab(tab)).sort(newest);
  const who = (m) => (m.bot ? agentName(m.bot) : "Talqava");
  const refresh = async () => (await Promise.all([loadQuests(), refreshList(), loadCrew(), loadMail()]), renderInbox(), syncInboxCount());

  // ----- the three tabs -----
  const waiting = inTab("waiting").length;
  const unread = inTab("updates").filter(isUnread).length;
  fill(
    ui.mailTabs,
    INBOX_TABS.map(([id, label]) =>
      h(
        "button",
        { class: `inboxtab ${id === tab && !words.length ? "on" : ""}`, role: "tab", "aria-selected": String(id === tab && !words.length), onclick: () => ((ui.mailTab = id), (ui.mailOpen = null), (ui.mailJump = false), (ui.mailFind = ""), ui.inbox.querySelector(".inboxfind") && (ui.inbox.querySelector(".inboxfind").value = ""), renderInbox()) },
        label,
        id === "waiting" && waiting ? h("span", { class: "inboxcount" }, String(waiting)) : id === "updates" && unread ? h("span", { class: "inboxcount quiet", title: "Not read yet" }, String(unread)) : null,
      ),
    ),
  );

  // One sentence on how much waits and since when; on Updates, one button reads them all.
  const sum = inboxSummary(waiting, inTab("waiting").map((m: any) => String(m.at)).sort()[0] ?? null);
  fill(ui.mailSum, h("b", {}, sum.lead), sum.rest ? ` ${sum.rest}` : "");
  const unreadIds = inTab("updates").filter(isUnread).map((m: any) => m.id);
  fill(ui.mailTools, tab === "updates" && !words.length && unreadIds.length ? h("button", { class: "plain link small", onclick: () => mailMark(unreadIds, { read: true }) }, "Mark all as read") : null);

  // Typing an answer is never interrupted by a refresh.
  const typing = ui.inbox.contains(document.activeElement) && /^(TEXTAREA|INPUT)$/.test(document.activeElement?.tagName ?? "") && !document.activeElement?.classList.contains("inboxfind");
  const cardsMode = tab === "waiting" && !words.length;
  ui.inbox.classList.toggle("deciding", cardsMode);

  if (cardsMode) {
    // ----- waiting on you: every decision is a card, answered in place -----
    const key = JSON.stringify([ui.mailNote, shown.map((m) => [m.id, m.subject, m.snippet, m.at, m.label, m.q?.approvals?.length, m.q?.plan?.version, agentName(m.bot)])]);
    if (key === ui.mailListKey || (typing && ui.mailListKey)) return;
    ui.mailListKey = key;
    ui.mailReadKey = null;
    const card = (m) => {
      const node = h("section", { class: `inboxcard ${ui.mailOpen === m.id ? "open" : ""}`, id: `inbox-${m.id.replace(/[^\w-]/g, "_")}`, style: m.bot ? botStyle(m.bot) : "" });
      const act = (fn) => attempt(async () => (await fn(), await refresh()), node);
      const put = () => mailMark([m.id], { archived: true, read: true });
      const approvalOf = m.kind === "need" && m.need.kind === "approval" ? m.need.approval : null;
      // Deleting a step that waits for a yes answers "Don't allow" first, so the agent is not left waiting on a card nobody can see.
      const remove = () =>
        attempt(async () => {
          if (approvalOf) await api("POST", `conversations/${m.q.id}/approvals/${approvalOf.id}`, { decision: "deny" }).catch(() => {});
          await mailMark([m.id], { deleted: true });
          toast(approvalOf ? "Deleted, and the step was not allowed. The task is kept." : m.q ? "Deleted. The task is kept, and still shows under Tasks." : "Deleted from the Inbox.", { label: "Undo", run: () => mailMark([m.id], { deleted: false }) });
          if (approvalOf) await refresh();
        }, node);
      const meta = [who(m), m.q && m.kind === "need" ? `for “${m.q.title}”` : ""].filter(Boolean).join(", ");
      let title = m.subject.replace(/^(Approval needed|Plan to approve|Needs your answer before starting|To review|Ready for your review|Did not pass its check|Could not finish|Stopped at its budget|Suggested change|Table change|Proposal|Reminder): /, "");
      let body;
      let reply: any = null;
      if (m.kind === "need" && m.need.kind === "approval") {
        const ap = m.need.approval;
        title = stepWords(ap).ask;
        body = approvalAsk(ap, { who: who(m), decide: (decision) => act(() => api("POST", `conversations/${m.q.id}/approvals/${ap.id}`, { decision })), extra: h("button", { class: "plain link small", onclick: () => go("quest", m.q.id) }, "Open the task") });
        body.querySelector(".askcardhead")?.remove();
      } else {
        const parts = readMail(m);
        body = parts[3];
        reply = parts[4] ?? null;
      }
      fill(
        node,
        h("div", { class: "inboxcardtop" }, m.bot ? keycap(m.bot, 28, "", m.bot.type) : h("span", { class: "sysavatar", "aria-hidden": "true" }, "T"), h("div", { class: "grow" }, h("span", { class: `inboxkind ${waitingKind(m).tone}` }, waitingKind(m).words), h("b", {}, title), h("span", { class: "note small" }, meta)), h("span", { class: "note small inboxwhen" }, shortWhen(m.at))),
        h("div", { class: "inboxcardbody" }, body, reply),
        h(
          "div",
          { class: "inboxcardfoot" },
          h("span", { class: "grow" }),
          // A problem with nothing left to decide can be archived.
          m.label === "failed" || m.kind === "task" ? h("button", { class: "plain link small", title: "Move it to Dealt with. The task and its work are kept.", onclick: put }, "Mark as dealt with") : null,
          h("button", { class: "plain link small", title: approvalOf ? "Answers Don't allow, then removes this card. The task is kept." : m.q ? "Removes this card from the Inbox. The task is kept, and still shows under Tasks." : "Removes this card from the Inbox.", onclick: remove }, "Delete"),
        ),
      );
      return node;
    };
    const working = all.filter((m) => m.label === "working").sort(newest).slice(0, 5);
    fill(
      ui.mailList,
      ui.mailNote ? h("div", { class: "banner error" }, ui.mailNote) : null,
      shown.length
        ? shown.map(card)
        : [
            h("div", { class: "inboxcalm" }, h("span", { class: "inboxcalmmark", "aria-hidden": "true" }, "✓"), h("b", {}, "Nothing is waiting for you."), h("span", { class: "note" }, working.length ? `Your team is working on ${working.length === 1 ? "1 thing" : `${working.length} things`}. A number appears on Inbox when one needs your yes.` : "When an agent needs your yes, it shows here.")),
            working.length ? h("div", { class: "inboxrows calmrows" }, working.map((m) => h("button", { class: "plain inboxrow", onclick: () => ((ui.mailTab = "updates"), (ui.mailOpen = m.id), renderInbox()) }, m.bot ? keycap(m.bot, 22, "working", m.bot.type) : null, h("span", { class: "grow" }, h("b", {}, m.subject), h("span", { class: "note small" }, `${who(m)}, working`))))) : null,
          ],
    );
    ui.mailNote = null;
    fill(ui.mailRead);
    if (ui.mailJump && ui.mailOpen) ui.mailList.querySelector(".inboxcard.open")?.scrollIntoView({ block: "nearest" });
    ui.mailJump = false;
    return;
  }

  // ----- updates, done and search: a list on the left, the message on the right -----
  ui.mailJump = false;
  const wide = window.matchMedia("(min-width: 900px)").matches;
  // Nothing opens by itself: a message is read when the owner clicks it.
  const open = shown.find((m) => m.id === ui.mailOpen) ?? null;
  const row = (m) =>
    h(
      "button",
      { class: `plain inboxrow ${isUnread(m) ? "unread" : ""} ${open?.id === m.id ? "open" : ""}`, style: m.bot ? botStyle(m.bot) : "", onclick: () => openMail(m) },
      m.bot ? keycap(m.bot, 22, m.label === "working" ? "working" : "", m.bot.type) : h("span", { class: "sysavatar", "aria-hidden": "true" }, "T"),
      h("span", { class: "grow" }, h("b", {}, m.subject), h("span", { class: "note small" }, [who(m), waitsOnYou(m) ? "waiting for you" : m.label === "working" ? "working" : "", shortWhen(m.at)].filter(Boolean).join(", "))),
      h("span", { class: "inboxnews" }, waitsOnYou(m) ? waitingKind(m).words : briefingFor(m) ? "Repeating" : m.label === "working" ? "Working" : m.label === "done" ? "Done" : "Update"),
    );
  /** Rows under the day they belong to. A search shows one list, since it runs across every day. */
  const byDay = (list: any[]) => {
    if (words.length) return h("div", { class: "inboxrows" }, list.map(row));
    const days = ["Today", "Yesterday", "Earlier this week", "Older"].map((day) => [day, list.filter((m: any) => dayGroup(m.at) === day)] as [string, any[]]).filter(([, xs]) => xs.length);
    return days.map(([day, xs]) => [h("div", { class: "label inboxday" }, day), h("div", { class: "inboxrows" }, xs.map(row))]);
  };
  const listKey = JSON.stringify([ui.mailNote, tab, words, open?.id, shown.map((m) => [m.id, m.subject, m.at, m.label, isUnread(m), agentName(m.bot)])]);
  if (listKey !== ui.mailListKey) {
    ui.mailListKey = listKey;
    const empty = words.length ? "Nothing matches that search." : tab === "updates" ? "No updates yet. When your team finishes or reports on work, it shows here." : "Nothing here yet. What you have answered, or marked as dealt with, is kept here.";
    fill(ui.mailList, ui.mailNote ? h("div", { class: "banner error" }, ui.mailNote) : null, words.length ? h("p", { class: "note small" }, `${shown.length} result${shown.length === 1 ? "" : "s"} across the Inbox`) : null, shown.length ? byDay(shown) : h("div", { class: "inboxcalm" }, h("span", { class: "note" }, empty)));
  }
  ui.mailNote = null;
  ui.inbox.classList.toggle("reading", Boolean(open && ui.mailOpen));

  // The open message is kept as it is while a reply is being typed.
  if (open && typing && ui.mailRead.dataset.id === open.id) return;
  const readKey = JSON.stringify([open?.id, open?.at, open?.label, open?.snippet, open && markOf(open), open?.q?.approvals?.length, open?.q?.activity?.name, open?.q?.chain, open && agentName(open.bot)]);
  if (readKey === ui.mailReadKey && ui.mailRead.dataset.id === (open?.id ?? "")) return;
  ui.mailReadKey = readKey;
  ui.mailRead.dataset.id = open?.id ?? "";
  if (!open) return fill(ui.mailRead, shown.length && wide ? h("div", { class: "inboxpick" }, h("b", {}, "Click a message to read it."), h("span", { class: "note small" }, ((n) => (n ? `${n} not read yet.` : "You have read them all."))(shown.filter(isUnread).length))) : null);
  const parts = readMail(open);
  const put = markOf(open).archived;
  const brief = briefingFor(open);
  fill(
    ui.mailRead,
    h(
      "div",
      { class: "inboxreadtools" },
      h("button", { class: "plain small inboxback", onclick: () => ((ui.mailOpen = null), renderInbox()) }, "← Back"),
      brief ? h("span", { class: "briefmark", title: `${brief.name}: ${brief.when}` }, "Briefing") : null,
      brief?.on?.enabled ? h("button", { class: "plain link small", title: "Stop sending it until you switch it back on, under Tasks › Repeating jobs", onclick: () => attempt(async () => (await api("PATCH", `jobs/${brief.on.job}`, { enabled: false }), toast(`${brief.name} is paused. Switch it back on under Tasks › Repeating jobs.`), await loadMail(), renderInbox())) }, "Pause") : null,
      brief?.on ? h("button", { class: "plain link small", title: "Change its answer or when it arrives", onclick: () => briefingEdit(brief).then(async (ok) => ok && (await loadMail(), renderInbox())) }, "Edit") : null,
      h("span", { class: "grow" }),
      h("button", { class: "plain link small", title: "Show it as not read yet", onclick: () => ((ui.mailOpen = null), (ui.mailReadKey = null), mailMark([open.id], { read: false })) }, "Mark unread"),
      h("button", {
        class: "small",
        title: "Delete this message. The task and its work are kept.",
        onclick: () => {
          const id = open.id;
          ui.mailOpen = null;
          mailMark([id], { deleted: true }).then(() => toast("Deleted. The task and its work are kept.", { label: "Undo", run: () => mailMark([id], { deleted: false }) }));
        },
      }, "Delete"),
      put
        ? h("button", { class: "small", title: "Move it back to Updates", onclick: () => mailMark([open.id], { archived: false }) }, "Move back")
        : h("button", { class: "small primary", title: "Move it to Dealt with. The task and its work are kept.", onclick: () => ((ui.mailOpen = null), mailMark([open.id], { archived: true, read: true })) }, "Mark as dealt with"),
    ),
    parts.slice(1),
  );
}

function openMail(m) {
  ui.mailOpen = m.id;
  if (isUnread(m)) mailMark([m.id], { read: true });
  else renderInbox();
}

/** The full text of the agent's last message in a task, fetched once per change. */
async function mailFullText(q) {
  const cached = ui.mailBody[q.id];
  if (cached && cached.at === q.updatedAt) return cached.text;
  const conv = await api("GET", `conversations/${q.id}`).catch(() => null);
  let text = "";
  for (const message of [...(conv?.messages ?? [])].reverse()) {
    if (message.role !== "assistant" || !Array.isArray(message.content)) continue;
    text = message.content.filter((b) => b.type === "text").map((b) => b.text).join("\n\n").trim();
    if (text) break;
  }
  ui.mailBody[q.id] = { at: q.updatedAt, text };
  return text;
}

function readMail(m) {
  const mark = markOf(m);
  const q = m.q;
  const back = h("button", { class: "plain small", onclick: () => ((ui.mailOpen = null), renderInbox()) }, "← Back");
  const tools = h(
    "div",
    { class: "readtools" },
    back,
    h("span", { class: "grow" }),
    mark.deletedAt
      ? h("button", { class: "small", onclick: () => mailMark([m.id], { deleted: false }) }, "Restore")
      : [
          h("button", { class: "small", onclick: () => ((ui.mailOpen = mark.archived ? m.id : null), mailMark([m.id], { archived: !mark.archived })) }, mark.archived ? "Move to Inbox" : "Mark as dealt with"),
          h("button", { class: "small", onclick: () => ((ui.mailOpen = null), mailMark([m.id], { deleted: true })) }, "Delete"),
          h("button", { class: "small", onclick: () => ((ui.mailOpen = null), mailMark([m.id], { read: false })) }, "Mark unread"),
          h("button", { class: `small ${mark.starred ? "on" : ""}`, "aria-pressed": String(Boolean(mark.starred)), onclick: () => mailMark([m.id], { starred: !mark.starred }) }, mark.starred ? "★ Saved" : "☆ Save"),
        ],
  );

  // The sender, whose name can be changed right here.
  const nameBox = h("span", { class: "fromname" });
  const showName = () =>
    fill(
      nameBox,
      h("b", {}, agentName(m.bot)),
      m.bot
        ? h("button", {
            class: "plain small rename",
            title: "Give this agent another name",
            onclick: () => {
              const input = h("input", { class: "renamebox", value: state.mail?.names?.[m.bot.id] ?? "", placeholder: `A name, e.g. ${defaultAgentName(m.bot.id)}`, "aria-label": "Agent's name", maxlength: "40" });
              const save = async (value) => {
                try {
                  state.mail = await api("PUT", `inbox/names/${encodeURIComponent(m.bot.id)}`, { name: value });
                } catch (err) {
                  ui.mailNote = (err as Error).message;
                }
                (document.activeElement as HTMLElement | null)?.blur();
                renderInbox();
              };
              input.addEventListener("keydown", (e) => (e.key === "Enter" ? save(input.value.trim()) : e.key === "Escape" ? showName() : null));
              fill(nameBox, input, h("button", { class: "small primary", onclick: () => save(input.value.trim()) }, "Save"), state.mail?.names?.[m.bot.id] ? h("button", { class: "plain small", title: `Back to its job title, ${agentRole(m.bot)}`, onclick: () => save("") }, "Use job title") : null);
              setTimeout(() => (input.focus(), input.select()), 0);
            },
          }, "Rename")
        : null,
    );
  showName();
  const from = h("div", { class: "readfrom", style: m.bot ? botStyle(m.bot) : "" }, m.bot ? keycap(m.bot, 44, isLive(q ?? {}) ? "working" : "", m.bot.type) : h("span", { class: "sysavatar big", "aria-hidden": "true" }, "T"), h("div", { class: "grow" }, nameBox, h("div", { class: "note small" }, `${m.bot && state.mail?.names?.[m.bot.id] ? `${agentRole(m.bot)}, ` : ""}${m.bot ? `${departmentOf(m.bot.id)}, ` : ""}to me`)), h("span", { class: "mtime" }, new Date(m.at).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })));

  const body = h("div", { class: "readbody" });
  // `done`: a line to say once it worked (it was being passed and never shown).
  const act = (fn, done?) => attempt(async () => (await fn(), await Promise.all([loadQuests(), refreshList(), loadCrew(), loadMail()]), renderInbox(), syncInboxCount(), done && toast(done)), body);
  if (m.kind === "reminder") {
    const r = m.reminder;
    const clear = (open) =>
      attempt(async () => {
        await api("PATCH", `workspace/pages/${r.id}`, { remindAt: null });
        await loadPageSuggestions();
        ui.mailOpen = null;
        syncInboxCount();
        open ? openPage(r.id) : renderInbox();
      }, body);
    fill(body, h("p", {}, `You asked to be reminded of “${r.title}” at ${when(r.remindAt)}.`), h("div", { class: "row" }, h("button", { class: "primary", onclick: () => clear(true) }, "Open it"), h("button", { onclick: () => clear(false) }, "Done")), h("p", { class: "note small" }, "Either button clears the reminder."));
    return [tools, h("h2", { class: "readsubject" }, m.subject, h("span", { class: `mlabel ${m.label}` }, LABEL_WORDS[m.label])), from, body];
  }
  if (m.kind === "rowchange") {
    const ch = m.change;
    const decide = (decision) =>
      attempt(async () => {
        await api("POST", `workspace/tables/${ch.table}/changes/${ch.id}`, { decision });
        await loadPageSuggestions();
        ui.mailOpen = null;
        renderInbox();
        syncInboxCount();
      }, body);
    fill(
      body,
      h("p", {}, `I'd like to change the table “${ch.tableName}” on the workspace page “${ch.pageTitle}”.${ch.note ? ` ${ch.note}` : ""}`),
      h("p", { class: "card" }, ch.words),
      h("p", { class: "note small" }, "The table stays as it is until you accept. To let agents change this table without asking, set its page to take agents' changes straight away."),
      h("div", { class: "row" }, h("button", { class: "primary", onclick: () => decide("accept") }, "Accept"), h("button", { onclick: () => decide("decline") }, "Decline"), h("button", { class: "plain", onclick: () => openPage(ch.page) }, "Open the page")),
    );
    return [tools, h("h2", { class: "readsubject" }, m.subject, h("span", { class: `mlabel ${m.label}` }, LABEL_WORDS[m.label])), from, body];
  }
  if (m.kind === "pagechange") {
    const sg = m.suggestion;
    const decide = (decision) =>
      attempt(async () => {
        await api("POST", `workspace/suggestions/${sg.id}`, { decision });
        await loadPageSuggestions();
        ui.mailOpen = null;
        renderInbox();
        syncInboxCount();
      }, body);
    fill(
      body,
      h("p", {}, `I'd like to change the workspace page “${sg.pageTitle}”.${sg.note ? ` ${sg.note}` : ""}`),
      sg.stale ? h("p", { class: "note small" }, "The page changed after I read it. Accepting keeps your newer changes where they don't overlap with mine.") : null,
      h("div", { class: "wsdiff" }, sg.diff.map((d) => (d.op === "same" ? null : h("div", { class: `wsdiffline ${d.op}` }, h("span", { class: "wsdiffmark", "aria-hidden": "true" }, d.op === "add" ? "+" : "−"), h("span", {}, diffText(d.text)))))),
      h("p", { class: "note small" }, "Nothing changes on the page until you accept."),
      h("div", { class: "row" }, h("button", { class: "primary", onclick: () => decide("accept") }, "Accept"), h("button", { onclick: () => decide("decline") }, "Decline"), h("button", { class: "plain", onclick: () => openPage(sg.page) }, "Open the page")),
    );
    return [tools, h("h2", { class: "readsubject" }, m.subject, h("span", { class: `mlabel ${m.label}` }, LABEL_WORDS[m.label])), from, body];
  }
  if (m.kind === "proposal") {
    const p = m.proposal;
    const after = () => ((ui.mailOpen = null), renderInbox(), syncInboxCount());
    fill(
      body,
      h("p", {}, `I'd like to add a ${p.title} to ${p.group}, reporting to ${p.reportsTo === p.by ? "me" : (m.org.members.find((x) => x.bot === p.reportsTo)?.title ?? "you")}.`),
      h("blockquote", { class: "proposalwhy" }, p.why),
      h("p", { class: "note small" }, "Nothing changes until you approve. You can move or remove the position afterwards, like any other."),
      h("div", { class: "row" }, h("button", { class: "primary", onclick: () => answerProposal(m.org, p, "approve", body).then(after) }, "Approve"), h("button", { onclick: () => answerProposal(m.org, p, "decline", body).then(after) }, "Decline"), h("button", { class: "plain", onclick: () => go("team") }, "See the chart")),
    );
    return [tools, h("h2", { class: "readsubject" }, m.subject, h("span", { class: `mlabel ${m.label}` }, LABEL_WORDS[m.label])), from, body];
  }
  if (m.kind === "digest") {
    fill(body, h("div", { class: "md" }, renderMarkdown(m.digest.text)), h("p", { class: "note small" }, "Built from your tasks as they stood when it was sent. It uses no AI model, so it costs nothing."));
    return [tools, h("h2", { class: "readsubject" }, m.subject), from, body];
  }
  if (m.kind === "checkin") {
    const row = (t) => h("li", {}, h("button", { class: "plain link", onclick: () => openTask(t.id) }, `#${t.number} ${t.title}`), h("span", { class: "note small" }, `, ${t.owner}${t.why ? `, ${t.why}` : ""}`));
    const part = (label, list, empty) => [h("div", { class: "label" }, label), list.length ? h("ul", { class: "checkinlist" }, list.map(row)) : h("p", { class: "note small" }, empty)];
    fill(
      body,
      h("p", {}, "What each group moved since yesterday morning, what is stuck or waiting on you, and what is next. It is built from your tasks, so it costs nothing."),
      (state.checkIn?.groups ?? []).map((g) => h("section", { class: "checkin" }, h("h3", {}, g.leadName ? `${g.leadName}, ${g.group}` : g.group), part("Moved", g.moved, "Nothing finished since yesterday."), part("Stuck or waiting on you", g.stuck, "Nothing is stuck."), part("Next", g.next, "Nothing is queued."))),
      h("p", { class: "note small" }, "Switch the daily check-in off under Settings."),
    );
    return [tools, h("h2", { class: "readsubject" }, m.subject, h("span", { class: `mlabel ${m.label}` }, LABEL_WORDS[m.label])), from, body];
  }
  if (m.kind === "need") {
    const n = m.need;
    if (n.kind === "approval") {
      const a = n.approval;
      const decide = (decision) => act(() => api("POST", `conversations/${q.id}/approvals/${a.id}`, { decision }), decision === "deny" ? "Not allowed. The agent has been told." : decision === "always" ? "Allowed, and for the rest of this task." : "Allowed. The agent carries on.");
      fill(body, h("p", {}, `For “${q.title}”:`), approvalAsk(a, { who: roleOf(q.bot.id)?.title || q.bot.name, bot: q.bot, decide, extra: h("button", { class: "plain link small", onclick: () => go("quest", q.id) }, "Open the task") }));
    } else if (n.kind === "plan") fill(body, planCard(q, () => act(async () => {})), h("button", { class: "plain small", onclick: () => go("quest", q.id) }, "Open the task"));
    else if (n.kind === "asking") {
      const answer = h("textarea", { rows: 4, placeholder: "Your answer. The task starts once you send it.", "aria-label": "Answer" });
      fill(
        body,
        h("div", { class: "md readreport" }, q.said ? renderMarkdown(q.said) : h("p", {}, q.note || "I need something from you before I start.")),
        answer,
        q.grant?.length ? h("div", { class: "banner" }, h("b", {}, "One press fixes this. "), `Let the ${q.bot.title || q.bot.name} ${q.grant.map((g) => g.words).join(", and ")}. `, h("button", { class: "small primary", onclick: () => act(() => api("POST", `conversations/${q.id}/grant`), "Switched on. The task has started.") }, "Allow and start")) : null,
        h("div", { class: "row" }, h("button", { class: "primary", onclick: () => (answer.value.trim() ? act(() => api("POST", `conversations/${q.id}/messages`, { text: answer.value.trim() }), "Sent. The task has started.") : (toast("Type your answer first."), answer.focus())) }, "Send and start"), h("button", { class: "plain", onclick: () => go("quest", q.id) }, "Open the task")),
      );
    } else if (n.kind === "taskreview") {
      const why = h("textarea", { rows: 3, placeholder: "What should change? Sending it back wakes the agent.", "aria-label": "What should change" });
      fill(
        body,
        h("div", { class: "md readreport" }, q.said ? renderMarkdown(q.said) : h("p", {}, "Finished without a written report.")),
        why,
        h(
          "div",
          { class: "row" },
          h("button", { class: "primary", onclick: () => act(() => api("POST", `work/${n.t.id}/accept`), "Accepted. The task is done.") }, "Accept"),
          h("button", { onclick: () => (why.value.trim() ? act(() => api("POST", `work/${n.t.id}/comment`, { text: why.value.trim() }), "Sent back with your comment.") : (toast("Say what should change, then send it back."), why.focus())) }, "Send back with this comment"),
          h("button", { class: "plain", onclick: () => go("quest", q.id) }, "Open the task"),
        ),
      );
    } else if (n.kind === "chat") fill(body, h("p", {}, `The chat “${n.c.title}” is waiting for you to allow a step.`), h("button", { class: "primary", onclick: () => go("chat", n.c.id) }, "Open the chat"));
    else if (n.kind === "monthly") fill(body, h("p", {}, `I have spent ${money(n.bot.month.spent)} of my ${money(n.bot.month.limit)} monthly budget, so I won't start new work until you raise it or the month turns.`), h("button", { class: "primary", onclick: () => go("bot", n.bot.id) }, "Raise my budget"));
    else if (n.kind === "auto") fill(body, h("p", {}, n.j.last.outcome === "skipped" ? `The repeating job “${n.j.name}” did not run at its time. ${n.j.last.words}` : `The repeating job “${n.j.name}” ran but did not work: ${n.j.last.words}`), h("p", { class: "note small" }, "The next one runs at its usual time. You can also run it now from Repeating jobs."), h("button", { class: "primary", onclick: () => ((ui.autoTab = "runs"), go("jobs")) }, "Open the run history"));
    else if (n.kind === "service") fill(body, h("p", {}, `${n.p.name} stopped working: ${n.p.problem}`), h("p", { class: "note small" }, n.p.integration ? "Your team cannot use it until you sign in again. The account keeps its settings, and work that was waiting on it can be tried again." : "Tasks on its models will fail, or go to a backup model if you set one, until it is fixed. A new key usually fixes it."), h("button", { class: "primary", onclick: () => ((ui.integration = n.p.integration ?? "ai-models"), go("integrations")) }, n.p.integration ? "Sign in again" : "Open AI models"));
    else if (n.kind === "monthlynear") fill(body, h("p", {}, `I have used ${money(n.bot.month.spent)} of my ${money(n.bot.month.limit)} for this month, which is past 80%. At the limit I start no new work until you raise it or the month turns. Nothing has stopped yet.`), h("button", { class: "primary", onclick: () => ((ui.usagePart = "limits"), go("usage")) }, "See the limits"));
    else if (n.kind === "totalnear") fill(body, h("p", {}, "All your agents together have used more than 80% of this month's limit. At the limit no agent starts new work until you raise it or the month turns. Nothing has stopped yet."), h("button", { class: "primary", onclick: () => ((ui.usagePart = "limits"), go("usage")) }, "See the limits"));
    else if (n.kind === "total") fill(body, h("p", {}, "All your agents together have reached this month's budget. No agent starts new work until you raise it or the month turns."), h("button", { class: "primary", onclick: () => ((ui.usagePart = "limits"), go("usage")) }, "Change the limit"));
    else fill(body, h("p", {}, m.snippet), h("button", { class: "primary", onclick: () => go("quest", q.id) }, n.kind === "review" ? "Review the changes" : "Open the task"));
    return [tools, h("h2", { class: "readsubject" }, m.subject, h("span", { class: `mlabel ${m.label}` }, LABEL_WORDS[m.label])), from, body];
  }

  // A task: what the agent wrote, what it is doing, what it cost.
  const live = isLive(q);
  const report = h("div", { class: "md readreport" }, q.said ? renderMarkdown(q.said) : null);
  mailFullText(q).then((text) => text && report.isConnected && fill(report, renderMarkdown(text)));
  const approvals = (q.approvals ?? []).map((a) =>
    approvalAsk(a, { who: roleOf(q.bot.id)?.title || q.bot.name, bot: q.bot, decide: (decision) => act(() => api("POST", `conversations/${q.id}/approvals/${a.id}`, { decision })) }),
  );
  const parts = q.chain?.tasks > 1 ? `${q.chain.finished} of ${q.chain.tasks - 1} parts done${q.chain.working ? `, ${q.chain.working} under way` : ""}${q.chain.stopped ? `, ${q.chain.stopped} stopped` : ""}` : "";
  fill(
    body,
    approvals,
    live && !q.approvals?.length ? h("div", { class: "readnow" }, h("i", { class: "dot", "aria-hidden": "true" }), q.activity ? `Working on it: ${NAMES[q.activity.name] || q.activity.name}` : "Working on it now.") : null,
    q.status === "failed" && q.note ? h("div", { class: "banner error" }, q.note) : null,
    handoverCard(q),
    !live && q.chain?.stopped ? h("div", { class: "banner" }, `${q.chain.stopped} part${q.chain.stopped === 1 ? "" : "s"} of this task stopped before finishing${q.chain.cost >= q.chain.budget ? `, because the task reached its ${money(q.chain.budget)} budget` : ""}. The receipt shows which, and what each cost. Reply “continue” to carry on, or raise the budget per task under Settings.`) : null,
    whyChain(q),
    q.said || !live ? report : null,
    !q.said && !live && q.status !== "failed" ? h("p", { class: "note" }, "I finished without writing a report.") : null,
    h("div", { class: "readfacts" }, [parts, q.chain ? `${money(q.chain.cost)} for the whole task` : q.cost ? money(q.cost) : "", LABEL_WORDS[m.label]].filter(Boolean).map((x) => h("span", {}, x)), h("span", { class: "grow" }), h("button", { class: "plain small", onclick: () => ((state.openReceipt = q.id), go("quest", q.id)) }, "See the receipt"), h("button", { class: "plain small", onclick: () => go("quest", q.id) }, "Open the task")),
  );
  // Replying continues the task: the agent reads the reply and carries on.
  const reply = h("textarea", { rows: 3, placeholder: `Reply to ${state.mail?.names?.[m.bot?.id] ? agentName(m.bot).split(" ")[0] : `the ${agentName(m.bot)}`}… (they will continue the task)`, "aria-label": "Reply" }, ui.mailDraft[q.id] ?? "");
  reply.addEventListener("input", () => (ui.mailDraft[q.id] = reply.value));
  const sendBtn = h("button", { class: "primary small" }, "Send");
  sendBtn.addEventListener("click", () => {
    const text = reply.value.trim();
    if (!text) return reply.focus();
    sendBtn.disabled = true;
    attempt(async () => {
      await api("POST", `conversations/${q.id}/messages`, { text });
      ui.mailDraft[q.id] = "";
      reply.value = "";
      ui.mailNote = null;
      await loadQuests();
      reply.blur();
      renderInbox();
    }, body).finally(() => (sendBtn.disabled = false));
  });
  reply.addEventListener("keydown", (e) => (e.metaKey || e.ctrlKey) && e.key === "Enter" && sendBtn.click());
  const replyBox = live ? h("p", { class: "note small" }, "You can reply once they have finished, or open the task to follow along.") : h("div", { class: "readreply" }, reply, h("div", { class: "row" }, sendBtn, h("span", { class: "note small" }, "Replying asks them to carry on, which uses their budget.")));
  return [tools, h("h2", { class: "readsubject" }, m.subject, m.label !== "done" ? h("span", { class: `mlabel ${m.label}` }, LABEL_WORDS[m.label]) : null), from, body, replyBox];
}
