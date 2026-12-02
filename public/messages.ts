// How a conversation is drawn: messages, steps of the work, and approvals.
//
// A screen in a file of its own. It takes the page's building blocks from app.ts, which shows this screen in turn;
// nothing here runs until the page has started.
import { activeOrg, api, attempt, botStyle, fill, h, keycap, refreshList, roleOf, state, ui } from "/app.js";
import { chatBotOf, speaker, submit } from "/sessions.js";
import { renderMarkdown } from "/markdown.js";
import { NAMES, plainStep } from "/words.js";

function nearBottom() {
  return ui.scroll.scrollHeight - ui.scroll.scrollTop - ui.scroll.clientHeight < 120;
}

export function onEvent(event) {
  const stick = nearBottom();
  switch (event.type) {
    case "sync":
      renderConversation(event.conversation, event.live);
      break;
    case "user":
      addUser(event.text);
      ui.title.textContent = event.title;
      break;
    case "delta":
      streamDelta(event);
      break;
    case "reset":
      clearStream();
      break;
    case "assistant":
      clearStream();
      addAssistant(event.content);
      break;
    case "tool_result":
      fillResult(event.result);
      break;
    case "approval":
      addApproval(event.approval);
      break;
    case "approval_done":
      document.getElementById(`approval-${event.id}`)?.remove();
      break;
    case "status":
      setRunning(event.running);
      if (event.usage) showUsage(event.usage);
      if (!event.running) clearStream();
      refreshList();
      break;
    case "resumed":
    case "notice":
      ui.log.append(h("div", { class: "banner" }, event.text));
      break;
    case "stopped": {
      // The plain notice just shown becomes the banner with a Continue button.
      const last = ui.log.lastElementChild;
      if (last?.classList.contains("banner") && last.textContent === event.text) last.remove();
      ui.log.append(stopBanner(event.text));
      break;
    }
    case "error":
      ui.log.append(errorBanner(event.text));
      break;
  }
  if (stick || event.type === "sync" || event.type === "user") ui.scroll.scrollTop = ui.scroll.scrollHeight;
}

/** An answer that failed, kept on the chat in plain words, with a button that asks again. Nothing is added to the chat. */
function errorBanner(text) {
  const again = state.view === "chat" && state.convId;
  return h(
    "div",
    { class: "banner error failbanner", role: "alert" },
    h("div", { class: "grow" }, h("b", {}, "That did not work. "), String(text), h("div", { class: "note small" }, again ? "Nothing is lost. Try again asks the same thing once more." : "Nothing is lost. Try the task again from its page.")),
    again ? h("button", { class: "primary small", onclick: (e) => attempt(async () => (e.currentTarget.closest(".failbanner")?.remove(), await api("POST", `conversations/${state.convId}/retry`)), ui.log) }, "Try again") : null,
  );
}

/** Why a run stopped before finishing, kept on the chat, with a button that carries on. */
function stopBanner(text) {
  const words = String(text).replace(/\s*Say “?"?continue"?”?[^.]*\.\s*$/i, "").trim();
  return h(
    "div",
    { class: "banner stopbanner" },
    h("div", { class: "grow" }, h("b", {}, "It stopped before finishing. "), words, h("div", { class: "note small" }, "Nothing is lost. Continue to let it carry on from here, or raise the limit under Settings → Budgets.")),
    h("button", { class: "primary small", onclick: (e) => (e.currentTarget.closest(".stopbanner")?.remove(), (ui.input.value = "continue"), submit()) }, "Continue"),
  );
}

function renderConversation(conv, live) {
  fill(ui.log, );
  ui.cards.clear();
  ui.stream = null;
  ui.working = null;
  ui.title.textContent = conv.title;
  showUsage(conv.usage);
  for (const message of conv.messages) {
    if (message.role === "assistant") addAssistant(message.content);
    else if (typeof message.content === "string") addUser(message.content);
    else for (const block of message.content) if (block.type === "tool_result") fillResult(block);
  }
  // A new chat with one bot starts by saying who it is and where it sits.
  const withBot = state.view === "chat" ? chatBotOf(conv.id) : undefined;
  if (withBot && !conv.messages.length) {
    const role = roleOf(withBot.id);
    const reports = activeOrg().members.filter((m) => m.manager === withBot.id).map((m) => (state.crew?.bots ?? []).find((b) => b.id === m.bot)?.name).filter(Boolean);
    ui.log.append(
      h(
        "div",
        { class: "empty", style: botStyle(withBot) },
        keycap(withBot, 88, "", withBot.type),
        h("h2", {}, `You're chatting with ${withBot.name}.`),
        h("p", {}, `${role ? `${role.title}, ${role.department}. ` : ""}${withBot.instructions.split(/(?<=[.!?])\s/)[0]}`),
        reports.length ? h("p", { class: "note" }, `${withBot.name} leads ${reports.join(", ")} and can hand them tasks. Their reports come back into this chat.`) : null,
      ),
    );
  }
  if (conv.lastStop && !live.running) ui.log.append(stopBanner(conv.lastStop.text));
  if (conv.lastError && !live.running) ui.log.append(errorBanner(conv.lastError.text));
  setRunning(live.running);
  for (const delta of live.partial) streamDelta(delta);
  for (const approval of live.approvals) addApproval(approval);
}

function showUsage(usage) {
  const total = (usage?.input || 0) + (usage?.output || 0);
  const dollars = (n) => (n > 0 && n < 0.01 ? "under $0.01" : `$${n.toFixed(2)}`);
  const cached = usage?.cached && usage.input ? `, ${Math.round((usage.cached / usage.input) * 100)}% from cache` : "";
  const saved = usage?.saved >= 0.001 ? `, about ${dollars(usage.saved)} saved` : "";
  ui.meta.textContent = total ? (usage?.cost ? `About ${dollars(usage.cost)}` : "Free") : "";
  ui.meta.title = `${total.toLocaleString()} tokens${cached}${saved}. ` + "Read from cache: parts of the chat the AI service had already read, charged at about a tenth of the price. Shortening old steps: large outputs the agent has already used are sent shortened in later steps.";
}

export function setRunning(running) {
  state.running = running;
  ui.send.textContent = running ? "Stop" : "Send";
  ui.send.classList.toggle("primary", !running);
  ui.working?.remove();
  ui.working = running ? h("div", { class: "working" }, h("span", { class: "dot" }), "Working…") : null;
  if (ui.working) ui.log.append(ui.working);
}

// New content goes above the "Working…" line so that line stays last.
export function add(node) {
  if (ui.working?.isConnected) ui.working.before(node);
  else ui.log.append(node);
  return node;
}

/** How a report from a hand-off begins (REPORT_MARK in src/local/quests.ts). */
const REPORT_MARK = "[Report from ";

function addUser(text) {
  if (!text.startsWith(REPORT_MARK)) return add(h("div", { class: "msg user" }, text));
  // Reports that came back from bots a task was handed to: shown as theirs, not as something the person typed.
  const body = text.replace(/\n\n\[[^\]]*\]\s*$/, "");
  for (const part of body.split(/\n\n(?=\[Report from )/)) {
    const head = /^\[Report from ([^·\]]+) · ([\s\S]*?) · ([^·\]]*)\]\n?/.exec(part);
    const who = head?.[1].trim() ?? "An agent";
    const bot = (state.crew?.bots ?? []).find((b) => b.name === who);
    add(
      h(
        "div",
        { class: "report", style: bot ? botStyle(bot) : "" },
        h("div", { class: "rhead" }, bot ? keycap(bot, 28, "", bot.type) : null, h("b", {}, `${who} reported back`), h("span", { class: "mono small muted" }, head ? `${head[2].trim().slice(0, 70)}, ${head[3].trim()}` : "")),
        h("div", { class: "md" }, renderMarkdown(head ? part.slice(head[0].length) : part)),
      ),
    );
  }
}

export function summarize(name, input: any = {}) {
  if (name === "bash") return input.command || "restart";
  if (name === "str_replace_based_edit_tool") return `${input.command || ""} ${input.path || ""}`;
  if (name === "http_request") return `${input.method || ""} ${input.url || ""}`;
  if (name === "web_search") return input.query || "";
  if (name === "web_fetch") return input.url || "";
  if (name === "memory") return input.text || `${input.action || ""} ${input.id || ""}`;
  if (name === "skill" || name === "schedule") return `${input.action || ""} ${input.name || ""}`;
  if (name === "conversation_search") return input.query || "";
  if (name === "assign_task") return `to ${input.to || "an agent"}: ${input.task || ""}`;
  if (name === "browser") return `${input.action || ""} ${input.url || input.target || ""}`;
  const text = JSON.stringify(input);
  return text === "{}" ? "" : text;
}



function toolCard(id, name, input, done) {
  const stateEl = h("span", { class: `state ${done ? "ok" : ""}` }, done ? "done" : "working…");
  const body = h("div", { class: "body" }, h("div", { class: "label" }, "The exact step"), h("pre", {}, typeof input === "string" ? input : JSON.stringify(input, null, 2)));
  const card = h("details", { class: "tool", "data-words": plainStep(name, input) }, h("summary", {}, h("span", { class: "what plain" }, plainStep(name, input)), stateEl), body);
  ui.cards.set(id, { card, body, stateEl, name, input });
  return card;
}

/**
 * The steps of one piece of work are kept together under a single line ("7 steps, Read prices.pdf"), closed to
 * begin with, so a conversation reads as what was said and what came of it. Opening it shows each step in plain
 * words; opening a step shows exactly what was run.
 */
function addStep(node, words?) {
  const last = ui.working?.isConnected ? ui.working.previousElementSibling : ui.log.lastElementChild;
  let box: any = last?.classList?.contains("worklog") ? last : null;
  if (!box) {
    box = h("details", { class: "worklog" }, h("summary", {}, h("span", { class: "worksum" }), h("span", { class: "workshow" })));
    box.steps = 0;
    add(box);
  }
  box.append(node);
  if (words) {
    box.steps += 1;
    box.last = words;
  }
  box.querySelector(".worksum").textContent = box.steps ? `${box.steps} step${box.steps === 1 ? "" : "s"}, ${box.last}` : "Thought it through";
  return node;
}

/**
 * What the agent saved to memory, shown in the conversation as it happens,
 * with Edit and Undo, so nothing is remembered behind the person's back.
 */
function memoryNote(id, input: any = {}) {
  if (!["add", "update", "remove"].includes(input.action)) return toolCard(id, "memory", input, false);
  const label = h("span", { class: "mlabel" }, { add: "Remembering…", update: "Updating memory…", remove: "Forgetting…" }[input.action]);
  const text = h("span", { class: "mtext" }, input.text || "");
  const actions = h("span", { class: "mactions" });
  const node = h("div", { class: "memnote" }, h("span", { class: "mmark", "aria-hidden": "true" }, "◆"), h("div", { class: "grow" }, label, text), actions);
  const edit = (entryId) => {
    const box = h("textarea", { rows: 2 }, text.textContent);
    const done = () => (box.replaceWith(text), fill(actions, buttons(entryId)));
    box.value = text.textContent;
    text.replaceWith(box);
    box.focus();
    fill(
      actions,
      h("button", {
        class: "plain",
        onclick: () =>
          attempt(async () => {
            const saved = await api("PATCH", `memory/${entryId}`, { text: box.value });
            text.textContent = saved.text;
            label.textContent = "Memory edited";
            done();
          }, node),
      }, "Save"),
      h("button", { class: "plain", onclick: done }, "Cancel"),
    );
  };
  const buttons = (entryId) => [
    h("button", { class: "plain", onclick: () => edit(entryId) }, "Edit"),
    h("button", {
      class: "plain",
      title: "Remove this from memory",
      onclick: () =>
        attempt(async () => {
          await api("DELETE", `memory/${entryId}`);
          label.textContent = "Removed from memory";
          node.classList.add("gone");
          fill(actions);
        }, node),
    }, "Undo"),
  ];
  ui.cards.set(id, {
    onResult(block) {
      const out = resultText(block.content);
      if (block.is_error) {
        label.textContent = "Could not save to memory";
        node.classList.add("gone");
        node.append(h("div", { class: "note small" }, out));
        return;
      }
      const saved = /\(id ([a-z0-9]+)\) in (.+)\.$/.exec(out);
      if (input.action === "remove") label.textContent = "Removed from memory";
      else label.textContent = `${input.action === "add" ? "Remembered" : "Memory updated"}${saved ? `, ${saved[2]}` : ""}`;
      if (saved && input.action !== "remove") fill(actions, buttons(saved[1]));
    },
  });
  return node;
}

function resultText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return content ? JSON.stringify(content, null, 2) : "";
  return content
    .map((part) => {
      if (part.type === "text") return part.text;
      if (part.type === "image") return "[image]";
      if (part.type === "web_search_result") return `${part.title}\n${part.url}`;
      return "";
    })
    .filter(Boolean)
    .join("\n\n");
}

function fillResult(block) {
  const entry = ui.cards.get(block.tool_use_id);
  if (!entry) return;
  if (entry.onResult) return entry.onResult(block);
  const failed = block.is_error || /error$/.test(block.content?.type || "");
  entry.stateEl.textContent = failed ? "failed" : "done";
  entry.stateEl.className = `state ${failed ? "bad" : "ok"}`;
  const text = resultText(block.content);
  if (text) entry.body.append(h("div", { class: "label" }, "Result"), h("pre", {}, text));
  // A file the agent changed can be put back as it was before this step.
  if (!failed && entry.name === "str_replace_based_edit_tool" && entry.input?.command !== "view" && state.view === "chat" && state.convId) {
    const conv = state.convId;
    const undo = h("button", { class: "small" }, "Undo this change");
    undo.onclick = () => attempt(async () => {
      const r = await api("POST", `conversations/${conv}/undo`, { step: block.tool_use_id });
      undo.replaceWith(h("div", { class: "note small" }, r.text));
    }, entry.body);
    entry.body.append(undo);
  }
}

function addAssistant(content) {
  const box = h("div", { class: "msg" });
  const steps: any[] = [];
  for (const block of content) {
    if (block.type === "text" && block.text.trim()) {
      box.append(h("div", { class: "md" }, renderMarkdown(block.text)));
    } else if (block.type === "thinking" && block.thinking?.trim()) {
      steps.push([h("details", { class: "think" }, h("summary", {}, "Thought about it"), h("div", { class: "body" }, block.thinking)), ""]);
    } else if (block.type === "tool_use" && block.name === "memory") {
      const note = memoryNote(block.id, block.input);
      // What it saves to memory is said in the conversation itself; only a look at memory is a step.
      if (note.classList.contains("tool")) steps.push([note, plainStep(block.name, block.input)]);
      else box.append(note);
    } else if (block.type === "tool_use" || block.type === "mcp_tool_use") {
      steps.push([toolCard(block.id, block.name, block.input, false), plainStep(block.name, block.input)]);
    } else if (block.type === "server_tool_use") {
      steps.push([toolCard(block.id, block.name, block.input, true), plainStep(block.name, block.input)]);
    } else if (/_tool_result$/.test(block.type) && block.tool_use_id) {
      fillResult(block);
    }
  }
  if (box.childNodes.length) add(box);
  // The steps go under one line, after what was said.
  for (const [node, words] of steps) addStep(node, words);
}

function streamDelta(delta) {
  if (!ui.stream) {
    ui.stream = { box: h("div", { class: "msg" }), text: "", thinking: "", md: null, think: null, tool: null };
    add(ui.stream.box);
  }
  const s = ui.stream;
  if (delta.kind === "thinking") {
    s.thinking += delta.text;
    if (!s.think) s.box.prepend((s.think = h("div", { class: "note" })));
    s.think.textContent = "Thinking it through…";
  } else if (delta.kind === "text") {
    s.text += delta.text;
    if (!s.md) s.box.append((s.md = h("div", { class: "md" })));
    if (!s.queued) {
      s.queued = true;
      requestAnimationFrame(() => {
        s.queued = false;
        fill(s.md, renderMarkdown(s.text));
      });
    }
  } else if (delta.kind === "tool") {
    s.box.append(h("div", { class: "note" }, "Getting the next step ready…"));
  }
}

function clearStream() {
  ui.stream?.box.remove();
  ui.stream = null;
}

/** A step an agent asks about, in plain words: the question to put to the owner, and one line on what exactly. */
export function stepWords(approval) {
  const name = approval.name;
  const input = approval.input ?? {};
  const cut = (v, n = 160) => ((t) => (t.length > n ? `${t.slice(0, n)}…` : t))(String(v ?? "").replace(/\s+/g, " ").trim());
  if (name === "bash") return { ask: "Run a command on this computer?", what: String(input.command ?? "").length > 400 ? `${cut(input.command, 400)} (cut short: read all of it in the details)` : cut(input.command, 400) };
  if (name === "str_replace_based_edit_tool") return { ask: input.command === "view" ? "Read a file?" : "Change a file?", what: cut(input.path) };
  if (name === "http_request") {
    let host = "";
    try {
      host = new URL(String(input.url)).hostname;
    } catch {}
    return { ask: /^(GET|HEAD)$/i.test(String(input.method ?? "GET")) ? `Read from ${host || "a web address"}?` : `Send data to ${host || "a web address"}?`, what: cut(`${input.method || "GET"} ${input.url || ""}`) };
  }
  if (name === "browser") return { ask: "Use the browser?", what: cut(`${input.action || ""} ${input.url || input.target || ""}`) };
  if (name === "assign_task") return { ask: "Hand part of the work to someone else?", what: cut(`to ${input.to || "an agent"}: ${input.task || ""}`) };
  // A connected service's step is named "<service>__<what it does>".
  const [service, action] = name.split("__");
  // Who and where it goes come first and in full, lists included; anything left out is said to be (F99).
  const RECIPIENT = /^(to|cc|bcc|guests?|attendees?|invitees?|recipients?|emails?|people|members?|users?|channel|chat|url|host|domain|address|send|invite|notify|share_with|with)$/i;
  const shown = Object.entries(input).filter(([, v]) => v !== null && v !== "" && (typeof v !== "object" || Array.isArray(v)));
  const ordered = [...shown.filter(([k]) => RECIPIENT.test(k)), ...shown.filter(([k]) => !RECIPIENT.test(k))];
  const first = ordered.filter(([k], i) => RECIPIENT.test(k) || i < 4);
  const valueOf = (k, v) => (Array.isArray(v) ? v.map((x) => (typeof x === "object" ? JSON.stringify(x) : String(x))).join(", ") : String(v));
  const rest = Object.keys(input).length - first.length;
  const said = [...first.map(([k, v]) => `${k.replace(/_/g, " ")}: ${RECIPIENT.test(k) ? valueOf(k, v) : cut(valueOf(k, v), 70)}`), ...(rest > 0 ? [`and ${rest} more in the details`] : [])].join(", ");
  if (action) return { ask: `${service[0].toUpperCase()}${service.slice(1)}: ${action.replace(/_/g, " ")}?`, what: said };
  return { ask: `Use ${NAMES[name] || name}?`, what: summarize(name, input) ? cut(summarize(name, input)) : said };
}

/**
 * The card an agent's question is shown as, wherever it appears: who asks, the question in plain words, one line on
 * what exactly, the full details folded away, and one clear button. Nothing happens until the owner presses it.
 */
export function approvalAsk(approval, { who, bot = null, decide, always = "", extra = null, id = "" }: any) {
  const words = stepWords(approval);
  const full = approval.name === "bash" ? String(approval.input?.command ?? "") : JSON.stringify(approval.input ?? {}, null, 2);
  return h(
    "section",
    { class: "askcard", ...(id ? { id } : {}), role: "group", "aria-label": `${who} asks: ${words.ask}` },
    h("div", { class: "askcardhead" }, bot ? keycap(bot, 24, "", bot.type) : null, h("div", { class: "grow" }, h("b", {}, words.ask), h("span", { class: "note small" }, `${who} is asking before doing this.`))),
    // What the step would really do, worked out by the tool itself (who an email goes to, what it says).
    approval.detail ? h("p", { class: "askcardwhat askcarddetail" }, approval.detail) : words.what ? h("p", { class: "askcardwhat" }, words.what) : null,
    approval.reason ? h("p", { class: "note small" }, approval.reason) : null,
    h("details", { class: "askcardmore" }, h("summary", {}, "Show the details"), h("pre", {}, full)),
    h(
      "div",
      { class: "askcardfoot" },
      h("span", { class: "note small grow" }, "Nothing happens until you say so."),
      extra,
      h("button", { class: "plain", onclick: () => decide("deny") }, "Don't allow"),
      h("button", { class: "primary", onclick: () => decide("allow") }, "Allow"),
    ),
    always && !approval.reason && approval.rememberable !== false ? h("button", { class: "plain link small askcardalways", onclick: () => decide("always") }, always) : null,
  );
}

function addApproval(approval) {
  if (document.getElementById(`approval-${approval.id}`)) return;
  const decide = (decision) => attempt(() => api("POST", `conversations/${state.convId}/approvals/${approval.id}`, { decision }));
  add(approvalAsk(approval, { who: speaker(), bot: chatBotOf(), decide, always: `Always allow ${NAMES[approval.name] || approval.name.replace(/__/g, ": ").replace(/_/g, " ")} in this chat`, id: `approval-${approval.id}` }));
}
