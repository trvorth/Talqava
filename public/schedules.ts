// Repeating work: automations, their run history and cost, and ready-made briefings.
//
// A screen in a file of its own. It takes the page's building blocks from app.ts, which shows this screen in turn;
// nothing here runs until the page has started.
import { activeOrg, api, app, attempt, fill, go, h, libDialog, page, state, toast, tokens, ui } from "/app.js";
import { add } from "/messages.js";
import { costWords, money, when } from "/words.js";

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/**
 * A plain way to say when something runs: every day, weekday, week, month, every few minutes or
 * hours, or once. It writes the schedule the app understands; "Custom" takes one typed by hand.
 */
function whenPicker(initial = "0 9 * * 1-5") {
  const kind = h("select", { "aria-label": "How often" }, [
    ["daily", "Every day"],
    ["weekdays", "Every weekday (Monday to Friday)"],
    ["weekly", "Every week"],
    ["monthly", "Every month"],
    ["hours", "Every few hours"],
    ["minutes", "Every few minutes"],
    ["once", "Once"],
    ["custom", "Custom (advanced)"],
  ].map(([v, l]) => h("option", { value: v }, l)));
  const time = h("input", { type: "time", value: "09:00", "aria-label": "Time" });
  // Monday first, as a working week reads.
  const day = h("select", { "aria-label": "Day of the week" }, [1, 2, 3, 4, 5, 6, 0].map((i) => h("option", { value: i }, WEEKDAYS[i])));
  const nth = (n) => `${n}${n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th"}`;
  // Days 1 to 28, which every month has.
  const date = h("select", { "aria-label": "Day of the month" }, Array.from({ length: 28 }, (_, i) => h("option", { value: i + 1 }, nth(i + 1))));
  const count = h("input", { type: "number", min: 1, max: 59, value: 2, "aria-label": "How many", style: "width: 80px" });
  const once = h("input", { type: "datetime-local", "aria-label": "Date and time" });
  const custom = h("input", { placeholder: "e.g. every 30m, at 2027-01-15T09:00, or 0 9 * * 1-5", "aria-label": "Custom schedule", class: "mono" });
  const words = (t) => h("span", { class: "note" }, t);
  const row = h("div", { class: "row wrap whenrow" });
  const hm = () => {
    const [hh, mm] = (time.value || "09:00").split(":").map(Number);
    return [mm, hh];
  };
  const draw = () => {
    const k = kind.value;
    fill(
      row,
      kind,
      k === "weekly" ? [words("on"), day] : null,
      k === "monthly" ? [words("on the"), date] : null,
      ["daily", "weekdays", "weekly", "monthly"].includes(k) ? [words("at"), time] : null,
      k === "hours" ? [words("every"), count, words("hours")] : null,
      k === "minutes" ? [words("every"), count, words("minutes")] : null,
      k === "once" ? [words("on"), once] : null,
      k === "custom" ? custom : null,
    );
    count.max = k === "hours" ? 23 : 59;
  };
  kind.addEventListener("change", draw);
  // Opens on what the schedule already is, when it is one of these.
  const t = String(initial).trim();
  let m;
  if ((m = /^every\s+(\d+)\s*(m|h)\w*$/i.exec(t))) (kind.value = m[2].toLowerCase() === "h" ? "hours" : "minutes"), (count.value = m[1]);
  else if ((m = /^every\s+1\s*d\w*$/i.exec(t))) kind.value = "daily";
  else if ((m = /^at\s+(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})/i.exec(t))) (kind.value = "once"), (once.value = m[1]);
  else if ((m = /^(\d{1,2}) (\d{1,2}) (\*|\d{1,2}) \* (\*|1-5|[0-7])$/.exec(t)) && Number(m[3] === "*" ? 1 : m[3]) <= 28) {
    time.value = `${String(m[2]).padStart(2, "0")}:${String(m[1]).padStart(2, "0")}`;
    if (m[3] !== "*" && m[4] === "*") (kind.value = "monthly"), (date.value = m[3]);
    else if (m[3] === "*" && m[4] === "*") kind.value = "daily";
    else if (m[3] === "*" && m[4] === "1-5") kind.value = "weekdays";
    else if (m[3] === "*") (kind.value = "weekly"), (day.value = String(Number(m[4]) % 7));
    else (kind.value = "custom"), (custom.value = t);
  } else if (t) (kind.value = "custom"), (custom.value = t);
  draw();
  return {
    node: row,
    value() {
      const [mm, hh] = hm();
      const n = Math.max(1, Math.round(Number(count.value) || 1));
      switch (kind.value) {
        case "daily": return `${mm} ${hh} * * *`;
        case "weekdays": return `${mm} ${hh} * * 1-5`;
        case "weekly": return `${mm} ${hh} * * ${day.value}`;
        case "monthly": return `${mm} ${hh} ${date.value} * *`;
        case "hours": return `every ${n}h`;
        case "minutes": return `every ${n}m`;
        case "once": return once.value ? `at ${once.value}` : "";
        default: return custom.value.trim();
      }
    },
  };
}

/** Who does a schedule: the Talqava assistant, or an agent on the chart (each run is then a task in its queue). */
function whoPicker(current = "") {
  const org = activeOrg();
  return h(
    "select",
    { "aria-label": "Who does it" },
    h("option", { value: "" }, `${state.config.agentName} (the assistant), in a chat`),
    org.members.length ? h("optgroup", { label: `Agents in ${org.name}: a task in their queue` }, org.members.map((m) => h("option", { value: m.bot, selected: m.bot === current }, `${m.title}, ${m.department}`))) : null,
  );
}

/** Adds a schedule, or changes one. */
function scheduleForm(col, job = null, done) {
  const name = h("input", { placeholder: "e.g. Morning news digest", value: job?.name ?? "", maxlength: 80 });
  const when = whenPicker(job?.schedule ?? "0 9 * * 1-5");
  // Opened from a position's panel, a new automation starts out belonging to that position.
  const who = whoPicker(job?.owner ?? ui.routineFor ?? "");
  ui.routineFor = null;
  const prompt = h("textarea", { rows: 4, placeholder: "What should be done each time? Write it as you would to a new colleague, e.g. “Read the news about our industry and send me the five things that matter, with links.”" }, job?.prompt ?? "");
  return h(
    "form",
    {
      class: "form",
      onsubmit: (e) => {
        e.preventDefault();
        const body = { name: name.value, schedule: when.value(), prompt: prompt.value, owner: who.value || null };
        attempt(async () => (await api(job ? "PATCH" : "POST", job ? `jobs/${job.id}` : "jobs", body), done()), col);
      },
    },
    h("label", {}, "Name", name),
    h("label", {}, "When", when.node),
    h("label", {}, "Who does it", who),
    h("label", {}, "Instructions", prompt),
    h("div", { class: "row" }, job ? h("button", { type: "button", class: "plain", onclick: done }, "Cancel") : null, h("button", { class: "primary" }, job ? "Save changes" : "Add automation")),
  );
}

/** How a run turned out, as a word and a colour. */
const OUTCOME_WORDS = { done: ["Done", "ok"], working: ["Working", ""], waiting: ["Needs you", "wait"], failed: ["Did not work", "bad"], skipped: ["Left out", "bad"] };

/** Automations › Start a briefing: ready-made reports for the Inbox, switched on with one press. */
function briefingGallery(host, data, col) {
  state.briefings = data;
  const again = () => jobsView();
  const card = (b) => {
    const on = b.on;
    const act = (fn, done) => attempt(async () => (await fn(), done && toast(done), again()), col);
    return h(
      "article",
      { class: `briefcard ${on?.enabled ? "on" : ""}` },
      h("div", { class: "brieftop" }, h("b", { class: "grow" }, b.name), on ? h("span", { class: `briefstate ${on.enabled ? "on" : ""}` }, on.enabled ? "On" : "Paused") : null),
      h("p", { class: "briefabout" }, b.about),
      h("p", { class: "note small" }, `${b.when}, ${costWords(b.costs)}${on && b.sender ? `, sent by the ${b.sender.title}` : ""}`),
      b.needs?.length ? h("p", { class: `note small ${b.ready ? "" : "briefneeds"}` }, b.ready ? `Reads ${b.needs.filter((n) => n.connected).map((n) => n.name).join(" and ")}` : `Needs ${b.needs.map((n) => n.name).join(" or ")}`) : null,
      b.review ? h("p", { class: "note small" }, "Drafts for you; nothing is sent. It waits for your yes.") : null,
      b.quiet ? h("p", { class: "note small" }, "Quiet unless there is something to say.") : null,
      on && b.ask?.value && !b.ask.list ? h("p", { class: "note small" }, `Watching: ${b.ask.value}`) : null,
      h(
        "div",
        { class: "row wrap brieffoot" },
        on
          ? [
              on.enabled ? h("button", { class: "small", onclick: () => act(() => api("PATCH", `jobs/${on.job}`, { enabled: false }), `${b.name} is paused.`) }, "Pause") : h("button", { class: "small primary", onclick: () => act(() => api("PATCH", `jobs/${on.job}`, { enabled: true }), `${b.name} is on again.`) }, "Switch back on"),
              h("button", { class: "small", title: b.ask ? "Change its answer and when it arrives" : "Change when it arrives", onclick: () => briefingEdit(b).then((ok) => ok && again()) }, "Edit"),
              h("button", { class: "small", title: "Send one now", onclick: () => attempt(async () => ((r) => (toast(r.skipped ?? "One is on its way to your Inbox."), again()))(await api("POST", `jobs/${on.job}/run`, {})), col) }, "Send one now"),
              h("button", { class: "plain link small", onclick: () => confirm(`Switch ${b.name} off for good? You can switch it on again later.`) && act(() => api("DELETE", `jobs/briefings/${b.id}`), `${b.name} is switched off.`) }, "Switch off"),
            ]
          : b.ready
            ? h("button", { class: "small primary", onclick: () => briefingOn(b).then((ok) => ok && again()) }, "Switch on")
            : h("button", { class: "small", onclick: () => ((ui.integration = `service:${b.needs[0].id}`), go("integrations")) }, `Connect ${b.needs.length === 1 ? b.needs[0].name : "a service"} first`),
      ),
    );
  };
  // The free ones first: they work for everyone on day one. A group opens by itself when something in it is on.
  const order = ["Your own work", "The outside world", "Money", "Customers", "Marketing", "Running the business", "People and renewals"];
  const groups = [...new Set<any>(data.briefings.map((b) => b.group))].sort((x, y) => order.indexOf(x) - order.indexOf(y));
  const onCount = data.briefings.filter((b) => b.on?.enabled).length;
  // A short shelf first: the ones most owners want on day one, and whatever is already on.
  const STARTERS = ["monday-plan", "friday-wrap", "end-of-day", "morning-news", "watch-list", "competitor-watch", "overdue-invoices", "newsletter-draft"];
  const shelf = [...data.briefings.filter((b) => b.on), ...STARTERS.map((id) => data.briefings.find((b) => b.id === id && !b.on)).filter(Boolean)];
  const everything = h("details", { class: "briefall", open: Boolean(ui.briefAll) }, h("summary", {}, h("b", {}, `All ${data.briefings.length}, by kind`)));
  everything.addEventListener("toggle", () => (ui.briefAll = everything.open));
  everything.append(
    ...[
    groups.map((g, i) => {
      const mine = data.briefings.filter((b) => b.group === g);
      const live = mine.filter((b) => b.on).length;
      return h("details", { class: "briefgroup", open: live > 0 }, h("summary", {}, h("b", {}, g), h("span", { class: "note small" }, `, ${mine.length}${live ? `, ${live} on` : ""}`)), h("div", { class: "briefgrid" }, mine.map(card)));
    }),
    ].flat(),
  );
  fill(
    host,
    h("p", { class: "note" }, `Ready-made automations. Each sends a report to your Inbox. Switch one on with one press; pause it any time.${onCount ? ` ${onCount} ${onCount === 1 ? "is" : "are"} on.` : ""}`),
    h("div", { class: "briefgrid briefshelf" }, shelf.map(card)),
    everything,
    data.planned?.length ? h("p", { class: "note small" }, `Planned, once their service is connected: ${data.planned.join("; ")}.`) : null,
  );
}

/** The times a briefing can arrive, in plain words, as the automation's timing. */
const BRIEF_TIMES = [
  ["every 30m", "Every 30 minutes"], ["every 1h", "Every hour"], ["0 6 * * 1-5", "Weekdays at 6:00"], ["0 9 * * *", "Every day at 9:00"], ["0 17 * * 1-5", "Weekdays at 5:00 pm"], ["0 9 * * 0", "Sundays at 9:00"], ["0 9 * * 5", "Fridays at 9:00"],
  ["0 7 * * *", "Every day at 7:00"], ["30 7 * * *", "Every day at 7:30"], ["0 8 * * *", "Every day at 8:00"], ["0 17 * * *", "Every day at 5:00 pm"], ["0 18 * * *", "Every day at 6:00 pm"],
  ["30 7 * * 1-5", "Weekdays at 7:30"], ["0 8 * * 1-5", "Weekdays at 8:00"], ["0 9 * * 1-5", "Weekdays at 9:00"], ["30 17 * * 1-5", "Weekdays at 5:30 pm"],
  ["0 8 * * 1", "Mondays at 8:00"], ["0 9 * * 1", "Mondays at 9:00"], ["0 9 * * 2", "Tuesdays at 9:00"], ["0 9 * * 4", "Thursdays at 9:00"], ["0 10 * * 5", "Fridays at 10:00"], ["0 15 * * 5", "Fridays at 3:00 pm"], ["0 16 * * 5", "Fridays at 4:00 pm"], ["0 9 * * 6", "Saturdays at 9:00"],
  ["0 8 1 * *", "The 1st of each month at 8:00"], ["0 9 1 * *", "The 1st of each month at 9:00"], ["0 8 2 * *", "The 2nd of each month at 8:00"], ["0 9 1 1,4,7,10 *", "The 1st of January, April, July and October"],
];

/** Editing a briefing that is on: its one answer (or its list), and when it arrives. */
/** Who sends a briefing and which AI model it uses: two choices, filled from the team and the connected AI services. */
async function briefingChoices(b, prefix) {
  const c = state.config;
  const team = (await api("GET", "jobs/briefings").catch(() => ({ team: [] }))).team ?? [];
  const sender = h("select", { id: `${prefix}-sender`, "aria-label": "Who sends it" }, team.map((m) => h("option", { value: m.bot, selected: m.bot === b.sender?.bot }, m.department ? `${m.title} (${m.department})` : m.title)));
  if (b.kind === "free") return { sender, model: null };
  const label = (ref) => {
    const slash = ref.indexOf("/");
    const provider = c.providers.find((p) => p.id === ref.slice(0, slash));
    const name = ref.slice(slash + 1);
    return provider?.kind === "anthropic" ? `Claude, ${c.models.find((m) => m.id === name)?.label || name}` : `${provider?.name || ref.slice(0, slash)}, ${name}`;
  };
  const model = h("select", { id: `${prefix}-model`, "aria-label": "AI model" });
  const show = (refs) => fill(model, h("option", { value: "", selected: !b.model }, "The sender's usual model"), [...new Set<any>([...(b.model ? [b.model] : []), c.model, ...refs])].map((ref) => h("option", { value: ref, selected: ref === b.model }, label(ref))));
  show([]);
  // The models of every connected AI service, as the chat's own picker lists them.
  Promise.all(
    c.providers.map(async (p) => {
      if (p.kind === "anthropic") return c.hasApiKey ? c.models.map((m) => `${p.id}/${m.id}`) : [];
      const listed = await api("GET", `providers/${encodeURIComponent(p.id)}/models`).catch(() => ({ models: [] }));
      return listed.models.map((m) => `${p.id}/${m}`);
    }),
  ).then((lists) => {
    const had = model.value;
    show(lists.flat());
    model.value = had;
  });
  return { sender, model };
}

export async function briefingEdit(b) {
  const choice = await briefingChoices(b, "briefing-edit");
  const topic = !b.ask ? null : b.ask.list ? h("textarea", { id: "briefing-edit-topic", rows: 7, placeholder: b.ask.placeholder, maxlength: 4000, "aria-label": b.ask.label }, b.ask.value || "") : h("input", { id: "briefing-edit-topic", value: b.ask.value || "", placeholder: b.ask.placeholder, maxlength: 300, "aria-label": b.ask.label });
  const now = b.on?.schedule || b.schedule;
  const times = BRIEF_TIMES.some(([v]) => v === now) ? BRIEF_TIMES : [[now, "As set under your automations"], ...BRIEF_TIMES];
  const time = h("select", { id: "briefing-edit-time", "aria-label": "When it arrives" }, times.map(([v, label]) => h("option", { value: v, selected: v === now }, label)));
  const body = h(
    "div",
    { class: "composeform briefdialog" },
    topic ? h("label", {}, b.ask.label, topic, h("span", { class: "note small" }, b.ask.hint ? b.ask.hint : b.ask.list ? "One on each line: a name, a comma, then the date." : b.ask.required ? "Say it in a few words." : "Leave it empty to follow your mission.")) : null,
    h("label", {}, "When it arrives", time),
    h("label", {}, "Who sends it", choice.sender),
    choice.model ? h("label", {}, "AI model", choice.model, h("span", { class: "note small" }, "Used for this briefing only. A smaller model costs less; a larger one reads and writes better.")) : null,
    h("p", { class: "note small" }, "The change applies from the next one. Press Send one now on the card to see it straight away."),
  );
  const got = await libDialog(`Edit ${b.name}`, body, [["Save", () => ({ topic: topic?.value.trim() ?? b.ask?.value ?? "", schedule: time.value, sender: choice.sender.value, ...(choice.model ? { model: choice.model.value } : {}) }), true]]);
  if (!got) return false;
  if (b.ask?.required && !got.topic) return (toast(`${b.name} needs an answer.`), false);
  try {
    await api("PATCH", `jobs/briefings/${b.id}`, got);
    toast(`${b.name} is changed.`);
    return true;
  } catch (err) {
    toast(err.message);
    return false;
  }
}

/** Switching a briefing on: at most one question, and what an owner wants to know before saying yes. */
async function briefingOn(b) {
  if (!b.sender) return (toast("A briefing is sent by someone on your team. Set up your team first, under Team."), false);
  const org = activeOrg();
  const choice = await briefingChoices(b, "briefing");
  const topic = !b.ask ? null : b.ask.list ? h("textarea", { id: "briefing-topic", rows: 5, placeholder: b.ask.placeholder, maxlength: 4000, "aria-label": b.ask.label }, b.ask.value || "") : h("input", { id: "briefing-topic", value: b.ask.value || "", placeholder: b.ask.placeholder, maxlength: 300, "aria-label": b.ask.label });
  const fact = (label, value) => h("div", { class: "brieffact" }, h("span", {}, label), h("b", {}, value));
  const body = h(
    "div",
    { class: "composeform briefdialog" },
    h("p", { class: "note" }, b.about),
    topic ? h("label", {}, b.ask.label, topic, h("span", { class: "note small" }, b.ask.hint ? b.ask.hint : b.ask.list ? "A name, a comma, then the date. You can change the list later with Edit." : b.ask.required ? "Say it in a few words." : org.mission ? "Leave it empty to follow your mission." : "Say it in a few words.")) : null,
    h(
      "div",
      { class: "brieffacts" },
      fact("Arrives", b.when),
      fact("Where", b.review ? "Your Inbox, under Waiting on you" : "Your Inbox, under Updates"),
      b.needs?.length ? fact("Reads", b.needs.filter((n) => n.connected).map((n) => n.name).join(" and ")) : null,
      fact("Costs", b.kind === "free" ? "Nothing: it uses no AI model" : costWords(b.costs)),
      fact("Can it change anything?", b.kind === "free" ? "No. It only reads what Talqava holds." : b.review ? "No. It drafts; you decide what is sent." : "No. It reads and writes to you."),
      b.grants?.length ? fact("Also", `Lets whoever sends it ${b.grants.map((g) => (g === "web" ? "search the web" : g === "connectors" ? "use your connected services" : g)).join(" and ")}, if they cannot already`) : null,
    ),
    h("label", {}, "Who sends it", choice.sender, h("span", { class: "note small" }, `Talqava suggests your ${b.sender.title}. Choose someone else if this is their work.`)),
    choice.model ? h("label", {}, "AI model", choice.model, h("span", { class: "note small" }, "Used for this briefing only. A smaller model costs less; a larger one reads and writes better.")) : null,
    h("p", { class: "note small" }, b.quiet ? "It writes to you only when there is something to say; otherwise it stays quiet." : b.review ? "The first one arrives now. Reply to it with numbers to act: 1 send, 2 skip." : "The first one arrives now, so you can see it."),
  );
  const got = await libDialog(b.name, body, [["Switch on", () => ({ topic: topic?.value.trim() ?? "", sender: choice.sender.value, ...(choice.model ? { model: choice.model.value } : {}) }), true]]);
  if (!got) return false;
  if (b.ask?.required && !got.topic) return (toast(`${b.name} needs an answer first.`), false);
  try {
    const r = await api("POST", `jobs/briefings/${b.id}/on`, got);
    toast(r.problem ? `${b.name} is on, but the first one could not start: ${r.problem}` : `${b.name} is on. The first one is on its way to your Inbox.`);
    return true;
  } catch (err) {
    toast(err.message);
    return false;
  }
}

/** Usage: what the AI models cost, day by day, and which model and who it went to. */
export async function usageView() {
  const span = [7, 30, 90, 365].includes(ui.usageDays) ? ui.usageDays : 30;
  const pick = h("select", { id: "usage-days", "aria-label": "Period", onchange: (e) => ((ui.usageDays = Number(e.target.value)), usageView()) }, [[7, "Last 7 days"], [30, "Last 30 days"], [90, "Last 90 days"], [365, "Last 12 months"]].map(([v, label]) => h("option", { value: v, selected: v === span }, label)));
  const body = h("div", { class: "usagebody" });
  const col = page("Usage", "What your AI models were asked to do and what it cost, day by day, and which model and who it went to.", h("div", { class: "row" }, h("span", { class: "grow" }), pick), body);
  const u = await attempt(() => api("GET", `usage?days=${span}`), col);
  if (!u || state.view !== "usage") return;
  if (!u.since) return fill(body, h("div", { class: "card" }, h("b", {}, "Nothing to show yet."), h("p", { class: "note" }, "Each time a model answers, from now on, it is counted here: which model, who asked, and what it cost.")));
  const tokens = (n) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));
  const top = Math.max(...u.byDay.map((d) => d.cost), 0.0001);
  const dayWords = (key) => new Date(`${key}T12:00:00`).toLocaleDateString([], { day: "numeric", month: "short" });
  const fact = (value, label) => h("div", { class: "usagefact" }, h("b", {}, value), h("span", {}, label));
  const table = (title, firstHead, rows) =>
    h(
      "section",
      { class: "usagepart" },
      h("h3", {}, title),
      rows.length
        ? h("div", { class: "tablewrap" }, h("table", { class: "autotable" }, h("thead", {}, h("tr", {}, [firstHead, "Answers", "Sent", "Written", "Cost"].map((x) => h("th", {}, x)))), h("tbody", {}, rows.map((r) => h("tr", {}, h("td", {}, h("b", {}, r.name)), h("td", { class: "autonum" }, String(r.calls)), h("td", { class: "autonum" }, `${tokens(r.input + r.cached)} tokens`), h("td", { class: "autonum" }, `${tokens(r.output)} tokens`), h("td", { class: "autonum" }, money(r.cost)))))))
        : h("p", { class: "note" }, "Nothing in this period."),
    );
  fill(
    body,
    h("div", { class: "usagefacts" }, fact(money(u.total.cost), "spent in this period"), fact(String(u.total.calls), u.total.calls === 1 ? "answer from a model" : "answers from models"), fact(tokens(u.total.input + u.total.cached), "tokens sent"), fact(tokens(u.total.output), "tokens written")),
    h(
      "section",
      { class: "usagepart" },
      h("h3", {}, "Day by day"),
      h(
        "div",
        { class: "usagechart", role: "img", "aria-label": `Cost for each of the last ${u.byDay.length} days. The most in one day was ${money(top)}.` },
        u.byDay.map((d) => h("div", { class: "usagebar", title: `${dayWords(d.day)}: ${money(d.cost)}, ${d.calls} answer${d.calls === 1 ? "" : "s"}` }, h("i", { style: `height: ${d.cost ? Math.max(3, Math.round((d.cost / top) * 100)) : 0}%` }))),
      ),
      h("div", { class: "usageaxis" }, h("span", {}, dayWords(u.byDay[0].day)), h("span", {}, `Most in a day: ${money(top < 0.001 ? 0 : top)}`), h("span", {}, dayWords(u.byDay.at(-1).day))),
    ),
    table("By AI model", "Model", u.models),
    table("By who asked", "Who", u.who),
    h("p", { class: "note small" }, `Counted since ${dayWords(u.since)}. Costs are estimates from each service's list prices; your bill from the service is what counts.${u.unpriced ? " A model with no known price shows its tokens and $0.00." : ""} Nothing that was said is kept here.`),
  );
}

/** Automations: every automation and briefing in one table, with a history of runs and the ready-made ones a press away. */
export async function jobsView() {
  // Three tabs: the ones you have (on or paused, each with its switch), what they did, and ready-made ones to add.
  const TABS = [["all", "Yours"], ["runs", "What ran"], ["ready", "Ready-made"]];
  const tab = TABS.some(([id]) => id === ui.autoTab) ? ui.autoTab : "all";
  const tabs = h("div", { class: "autotabs", role: "tablist", "aria-label": "Automations" });
  const body = h("div", { class: "autobody" });
  const add = h("button", { class: "primary", onclick: () => ((ui.autoTab = "new"), jobsView()) }, "+ New automation");
  const col = page(
    "Repeating work",
    "Work that runs by itself: a morning news digest, a weekly report, a check that your website is up. Each one belongs to a position on your team, or to the assistant.",
    h("div", { class: "autobar" }, tabs, add),
    body,
    h("p", { class: "note small" }, "Automations run while Talqava is open. In the Mac app, closing the window keeps Talqava running; choosing Quit stops it. A run missed while it was stopped happens once when you open Talqava again."),
  );
  const [jobs, data] = await Promise.all([attempt(() => api("GET", "jobs"), col), api("GET", "jobs/briefings").catch(() => null)]);
  if (!jobs || state.view !== "jobs") return;
  state.briefings = data ?? state.briefings;
  const briefOf = (j) => (j.briefing ? data?.briefings.find((b) => b.id === j.briefing) : null);
  const count = { all: jobs.length, active: jobs.filter((j) => j.enabled).length, paused: jobs.filter((j) => !j.enabled).length, ready: data?.briefings.length ?? 0 };
  fill(tabs, TABS.map(([id, label]) => h("button", { class: `autotab ${tab === id ? "on" : ""}`, role: "tab", "aria-selected": String(tab === id), onclick: () => ((ui.autoTab = id), jobsView()) }, label, count[id] !== undefined ? h("span", { class: "autocount" }, String(count[id])) : null)));
  const again = () => jobsView();
  const act = (fn, done) => attempt(async () => (await fn(), done && toast(done), again()), col);

  // A new one, written by hand: the form takes the page until it is saved or cancelled.
  if (ui.autoTab === "new") {
    add.hidden = true;
    return fill(body, h("div", { class: "card form" }, h("h3", {}, "New automation"), scheduleForm(col, null, () => ((ui.autoTab = "all"), jobsView())), h("button", { class: "plain", onclick: () => ((ui.autoTab = "all"), jobsView()) }, "Cancel")), h("p", { class: "note" }, "Or switch on a ready-made one: ", h("button", { class: "plain link", onclick: () => ((ui.autoTab = "ready"), jobsView()) }, `see all ${count.ready}`), "."));
  }
  if (tab === "ready") {
    const gallery = h("section", { class: "briefgallery" });
    fill(body, gallery);
    return data ? briefingGallery(gallery, data, col) : fill(gallery, h("p", { class: "note" }, "The ready-made automations could not be loaded. Try again."));
  }
  if (tab === "runs") {
    const runs = await attempt(() => api("GET", "jobs/runs"), col);
    if (!runs || state.view !== "jobs") return;
    if (!runs.length) return fill(body, h("p", { class: "note" }, "Nothing has run yet. Each run is listed here from now on, with what it made."));
    return fill(
      body,
      h(
        "div",
        { class: "tablewrap" },
        h(
          "table",
          { class: "autotable" },
          h("thead", {}, h("tr", {}, ["Automation", "When", "Result", "Cost", ""].map((x) => h("th", {}, x)))),
          h(
            "tbody",
            {},
            runs.map((r) =>
              h(
                "tr",
                {},
                h("td", {}, h("b", {}, r.name), r.gone ? h("span", { class: "autoby" }, "Since deleted") : null),
                h("td", { class: "autonum" }, when(r.at)),
                h("td", {}, h("span", { class: `autoout ${OUTCOME_WORDS[r.outcome]?.[1] ?? ""}` }, OUTCOME_WORDS[r.outcome]?.[0] ?? "Done"), h("span", { class: r.outcome === "failed" || r.outcome === "skipped" ? "autobad" : "autoby" }, r.words ?? "")),
                h("td", { class: "autonum" }, r.cost >= 0.0005 ? money(r.cost) : r.outcome === "done" ? "free" : "—"),
                h("td", { class: "autoend" }, r.taskId ? h("button", { class: "small", onclick: () => ((ui.taskOpen = r.taskId), go("tasks")) }, "Open") : r.conversationId ? h("button", { class: "small", onclick: () => go("chat", r.conversationId) }, "Open") : null),
              ),
            ),
          ),
        ),
      ),
    );
  }
  const shown = jobs.filter((j) => (tab === "active" ? j.enabled : tab === "paused" ? !j.enabled : true));
  if (!shown.length) {
    return fill(
      body,
      h("div", { class: "card autoempty" }, h("b", {}, tab === "all" ? "Nothing runs by itself yet." : tab === "active" ? "Nothing is switched on." : "Nothing is paused."), tab === "all" ? h("p", { class: "note" }, "Start with a ready-made one, such as the Monday plan (free) or the morning news.") : null, tab === "all" ? h("div", { class: "row" }, h("button", { class: "primary", onclick: () => ((ui.autoTab = "ready"), jobsView()) }, "See the ready-made ones")) : null),
    );
  }
  const row = (j) => {
    const b = briefOf(j);
    const who = b ? `${b.kind === "free" ? "No AI model" : j.ownerName ? `${j.ownerName}${b.model ? `, ${b.model.split("/").pop()}` : ""}` : "A position no longer on the chart"}${b.review ? ", drafts, you decide" : ""}${b.quiet ? ", quiet unless there is news" : ""}` : j.owner ? (j.ownerName ? `${j.ownerName}, as a task in their queue` : "Its position is no longer on the chart, so the assistant does it") : `${state.config.agentName}, in a chat`;
    const toggle = h("button", { class: `autotoggle ${j.enabled ? "on" : ""}`, role: "switch", "aria-checked": String(j.enabled), "aria-label": `${j.name}: ${j.enabled ? "on" : "paused"}`, title: j.enabled ? "On. Press to pause." : "Paused. Press to switch on.", onclick: () => act(() => api("PATCH", `jobs/${j.id}`, { enabled: !j.enabled }), `${j.name} is ${j.enabled ? "paused" : "on"}.`) });
    const menu = h("details", { class: "automenu" }, h("summary", { "aria-label": `More for ${j.name}`, title: "More" }, "⋯"));
    const pick = (label, run, cls = "") => h("button", { class: `plain ${cls}`, onclick: () => (menu.removeAttribute("open"), run()) }, label);
    const edit = h("tr", { class: "autoedit", hidden: true }, h("td", { colspan: 7 }));
    menu.append(
      h(
        "div",
        { class: "automenulist" },
        pick(b ? "Send one now" : "Run now", () =>
          attempt(async () => {
            const r = await api("POST", `jobs/${j.id}/run`, {});
            if (r.skipped) return toast(r.skipped), again();
            if (b) return toast("One is on its way to your Inbox.");
            if (r.taskId) (ui.taskOpen = r.taskId), go("tasks");
            else if (r.conversationId) go("chat", r.conversationId);
          }, col),
        ),
        pick(j.limit ? `Monthly limit: ${money(j.limit)}…` : "Set a monthly limit…", async () => {
          const box = h("input", { id: "auto-limit", inputmode: "decimal", value: j.limit ? String(j.limit) : "", placeholder: "No limit", "aria-label": "Most it may spend a month, in US dollars" });
          const said = await libDialog(`The most “${j.name}” may spend a month`, h("div", { class: "composeform" }, h("label", {}, "US dollars a month", box), h("p", { class: "note small" }, `So far this month: ${money(j.spent || 0)}. Once it reaches the limit, its timed runs are left out until the month turns or you raise it, and your Inbox says so. Leave it empty for no limit of its own.`)), [["Save", () => ({ v: box.value.trim() }), true]]);
          if (said) act(() => api("PATCH", `jobs/${j.id}`, { limit: said.v === "" ? null : Number(said.v.replace(/^\$/, "")) }), said.v === "" ? "It has no limit of its own now." : "Limit saved.");
        }),
        pick("Edit", () => (b ? briefingEdit(b).then((ok) => ok && again()) : ((edit.hidden = false), fill(edit.firstChild, h("div", { class: "card form" }, h("h4", {}, `Change “${j.name}”`), scheduleForm(col, j, again)))))),
        j.lastTaskId ? pick("Open the last run", () => ((ui.taskOpen = j.lastTaskId), go("tasks"))) : j.lastConversationId ? pick("Open the last run", () => go("chat", j.lastConversationId)) : null,
        pick(b ? "Switch off for good" : "Delete", () => confirm(b ? `Switch ${j.name} off for good? You can switch it on again later.` : `Delete the automation “${j.name}”?\n\nPast runs are kept.`) && act(() => api("DELETE", b ? `jobs/briefings/${b.id}` : `jobs/${j.id}`), b ? `${j.name} is switched off.` : "Deleted."), "danger"),
      ),
    );
    return [
      h(
        "tr",
        { class: j.enabled ? "" : "paused" },
        h("td", {}, h("div", { class: "autofirst" }, h("span", { class: `autodot ${j.enabled ? "on" : ""}`, "aria-hidden": "true" }), h("div", { class: "autoname" }, h("b", {}, j.name), h("span", { class: "autoby" }, who)))),
        h("td", {}, b?.when ?? j.plain),
        h("td", { class: "autonum" }, j.enabled ? when(j.nextRunAt) : "paused"),
        h("td", { class: "autonum" }, j.lastRunAt ? when(j.lastRunAt) : "not yet", j.last && j.last.outcome !== "done" ? h("span", { class: `autoout ${OUTCOME_WORDS[j.last.outcome]?.[1] ?? ""}`, title: j.last.words }, OUTCOME_WORDS[j.last.outcome]?.[0]) : null),
        h("td", { class: "autonum", title: costWords(j.costs) }, costWords(j.costs, { short: true }), j.limit ? h("span", { class: `autoby ${(j.spent || 0) >= j.limit ? "autobad" : ""}` }, `${money(j.spent || 0)} of ${money(j.limit)} this month`) : null),
        h("td", { class: "autoend" }, toggle),
        h("td", { class: "autoend" }, menu),
      ),
      edit,
    ];
  };
  fill(body, h("div", { class: "tablewrap" }, h("table", { class: "autotable" }, h("thead", {}, h("tr", {}, ["Name", "When", "Next run", "Last run", "Cost", "", ""].map((x) => h("th", {}, x)))), h("tbody", {}, shown.flatMap(row)))));
}
