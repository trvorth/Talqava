// Connections: AI models, the services Talqava signs in to, and other AI apps.
//
// A screen in a file of its own. It takes the page's building blocks from app.ts, which shows this screen in turn;
// nothing here runs until the page has started.
import { activeOrg, api, attempt, fill, go, h, lab, libDialog, loadCrew, remember, renderTop, state, toast, ui } from "/app.js";
import { aiModelsSection } from "/settings.js";
import { createTask, openTask } from "/tasks.js";
import { ago, initials, money, shortWhen } from "/words.js";
import { connSummary, useLine, wants } from "/conn-lines.js";
import type { Want } from "/conn-lines.js";

/** One line of the Connections list, as the server gives it. */
interface Listed {
  id: string;
  name: string;
  summary: string;
  category: string;
  state: "connected" | "needs-setup" | "unavailable" | "coming";
  status: string;
  signedInAs?: string;
  problem?: string;
  lastUsed?: { at: string; by: string };
  users?: { name: string; at: string }[];
  rule?: string;
}

// The outside tools agents work with, filed by category. Git is the first:
// repositories agents may work on, each task in a branch and copy of its own.
const INTEGRATION_MARKS: Record<string, string> = {
  git: `<svg viewBox="0 0 48 48" width="44" height="44" aria-hidden="true"><rect x="3" y="3" width="42" height="42" rx="11" fill="var(--accent)" fill-opacity="0.11" stroke="var(--accent)" stroke-opacity="0.5" stroke-width="1.25"/><g fill="none" stroke="var(--accent)" stroke-width="2.2" stroke-linecap="round"><path d="M17 14v20M17 24c8 0 14-1 14-8"/></g><g fill="var(--bg)" stroke="var(--accent)" stroke-width="2.2"><circle cx="17" cy="14" r="3.4"/><circle cx="17" cy="34" r="3.4"/><circle cx="31" cy="15" r="3.4"/></g></svg>`,
};
INTEGRATION_MARKS.mcp = `<svg viewBox="0 0 48 48" width="44" height="44" aria-hidden="true"><rect x="3" y="3" width="42" height="42" rx="11" fill="var(--accent)" fill-opacity="0.11" stroke="var(--accent)" stroke-opacity="0.5" stroke-width="1.25"/><g fill="none" stroke="var(--accent)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 24h8M26 24h8"/><rect x="20" y="18" width="8" height="12" rx="2.5" fill="var(--bg)"/><circle cx="12" cy="24" r="3" fill="var(--bg)"/><circle cx="36" cy="24" r="3" fill="var(--bg)"/><path d="M24 12v6M24 30v6"/></g></svg>`;
INTEGRATION_MARKS.openrouter = `<svg viewBox="0 0 48 48" width="44" height="44" aria-hidden="true"><rect x="3" y="3" width="42" height="42" rx="11" fill="var(--accent)" fill-opacity="0.11" stroke="var(--accent)" stroke-opacity="0.45"/><g fill="none" stroke="var(--accent)" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 24h7c3 0 4-1.5 5.5-4.5S28 14 31 14h5"/><path d="M12 24h7c3 0 4 1.5 5.5 4.5S28 34 31 34h5"/><path d="M19 24h17"/><path d="M33 11l3 3-3 3M33 21l3 3-3 3M33 31l3 3-3 3"/></g><circle cx="12" cy="24" r="2.6" fill="var(--accent)"/></svg>`;
INTEGRATION_MARKS["ai-models"] = `<svg viewBox="0 0 48 48" width="44" height="44" aria-hidden="true"><rect x="3" y="3" width="42" height="42" rx="11" fill="var(--accent)" fill-opacity="0.11" stroke="var(--accent)" stroke-opacity="0.5" stroke-width="1.25"/><g fill="none" stroke="var(--accent)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="15" y="15" width="18" height="18" rx="3"/><path d="M20 15v-4M28 15v-4M20 37v-4M28 37v-4M15 20h-4M15 28h-4M37 20h-4M37 28h-4"/><path d="M21 24h6"/></g></svg>`;
INTEGRATION_MARKS["api-keys"] = `<svg viewBox="0 0 48 48" width="44" height="44" aria-hidden="true"><rect x="3" y="3" width="42" height="42" rx="11" fill="var(--accent)" fill-opacity="0.11" stroke="var(--accent)" stroke-opacity="0.5" stroke-width="1.25"/><g fill="none" stroke="var(--accent)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="24" r="6"/><path d="M24 24h13M32 24v5M36 24v4"/></g></svg>`;

// A website tile of our own (a browser window), not WordPress's logo.
INTEGRATION_MARKS.wordpress = `<svg viewBox="0 0 48 48" width="44" height="44" aria-hidden="true"><rect x="3" y="3" width="42" height="42" rx="11" fill="var(--accent)" fill-opacity="0.11" stroke="var(--accent)" stroke-opacity="0.5" stroke-width="1.25"/><g fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="12" y="14" width="24" height="20" rx="3"/><path d="M12 20h24M16 25h10M16 29h7"/></g></svg>`;
const integrationMark = (id) => {
  const node = h("span", { class: "imark" });
  node.innerHTML = INTEGRATION_MARKS[id] ?? "";
  return node;
};
const STATE_WORDS = { connected: ["Connected", "on"], "needs-setup": ["Not set up", ""], unavailable: ["Unavailable", "bad"], coming: ["Coming", ""] };

/** What the pages under Connections share: the settings they change, saved and then shown again. */
const connectionSaver = (col, again) => (patch) =>
  attempt(async () => {
    state.config = await api("PUT", "settings", patch);
    again();
  }, col);

/**
 * Where the AI keys are kept. Each key is the owner's own: they pay the service for what their agents use, and
 * Talqava keeps the key encrypted on this computer (src/local/vault.ts).
 */
function keySafetyNote(v) {
  const where = {
    keychain: "encrypted on this Mac, locked by your Keychain",
    "password-store": "encrypted on this computer, locked by its password store",
    setting: "encrypted on this computer, with the vault key set for this server",
    file: "encrypted on this computer, in Talqava's data folder",
  };
  const lines = [
    h("b", {}, "Your keys, your bill. "),
    `You pay each AI service for what your agents use; Talqava never charges for it. Your keys are kept ${where[v?.place] ?? "encrypted on this computer as soon as you add one"}, and are never sent to Talqava. Agents use them without seeing them.`,
  ];
  return h(
    "div",
    { class: "card" },
    h("p", { class: "note" }, ...lines),
    v?.unopened
      ? h("p", { class: "note warnline" }, `${v.unopened === 1 ? "One saved key" : `${v.unopened} saved keys`} could not be opened. ${v.problem ?? "They were saved on another computer, or the vault key was removed."} Unlock it and reopen this page, or paste the key again.`)
      : null,
    h("p", { class: "note small" }, h("span", { class: "tag" }, "Coming soon"), " Cloud agents: let an agent run on a schedule while this computer is off, with a key you choose to share. It is sealed on this computer, so only the cloud runner can open it."),
  );
}

/** Connections › AI models: every AI service, backups, and a service set up by hand. */
function aiModelsPage(col, again) {
  const c = state.config;
  const save = connectionSaver(col, again);
  fill(
    col,
    h("button", { class: "plain back", onclick: () => ((ui.integration = null), again()) }, "← Connections"),
    h("div", { class: "ihero" }, integrationMark("ai-models"), h("div", { class: "grow" }, h("h1", {}, "AI models"), h("p", { class: "lead" }, "The AI services your agents think with. Pick one, paste its key, and Talqava checks it and finds its models. Connect as many as you like: your team uses one, any agent can use another, and backups take over when a service is down."))),
  );
  col.append(keySafetyNote(c.aiKeys));
  aiModelsSection(col);
  const pId = h("input", { placeholder: "Short id, e.g. lmstudio" });
  const pName = h("input", { placeholder: "Name, e.g. LM Studio" });
  const pUrl = h("input", { placeholder: "Address ending in /v1, e.g. http://localhost:1234/v1" });
  const pKey = h("input", { type: "password", placeholder: "API key (blank for local runners)", autocomplete: "off" });
  const pIn = h("input", { type: "number", min: 0, step: 0.01, placeholder: "$ per million input tokens (0 if free)" });
  const pOut = h("input", { type: "number", min: 0, step: 0.01, placeholder: "$ per million output tokens (0 if free)" });
  const pContext = h("input", { type: "number", min: 2000, step: 1000, placeholder: "Context size in tokens (default 32000)" });
  const others = c.providers.filter((p) => p.kind !== "anthropic");
  const advanced = h("details", { class: "aiadvanced" }, h("summary", {}, "Advanced: set up a service by hand, with its prices and size"));
  col.append(advanced);
  advanced.append(
    h("p", { class: "note" }, "For a service that is not in the list, or to set a service's prices and how much it holds yourself. Anything that offers the common chat completions format works. Prices are optional; without them only the step budget applies."),
    ...others.map((p) =>
      h(
        "div",
        { class: "card" },
        h(
          "div",
          { class: "row" },
          h("div", { class: "grow" }, h("strong", {}, p.name), ` (${p.id}) ${p.baseUrl}`, h("div", { class: "note" }, `${p.hasKey ? "Key saved" : "No key"}, ${p.prices ? `$${p.prices.input} in / $${p.prices.output} out per million tokens` : "prices unknown"}, context ${(p.contextTokens ?? 32000).toLocaleString()} tokens`)),
          h("button", { class: "plain danger", onclick: () => save({ provider: { id: p.id, remove: true } }) }, "Remove"),
        ),
      ),
    ),
    h(
      "form",
      { class: "form", onsubmit: (e) => (e.preventDefault(), save({ provider: { id: pId.value.trim(), name: pName.value.trim(), baseUrl: pUrl.value.trim(), apiKey: pKey.value, prices: { input: pIn.value, output: pOut.value }, contextTokens: pContext.value } })) },
      pId,
      pName,
      pUrl,
      pKey,
      h("div", { class: "row" }, pIn, pOut),
      pContext,
      h("p", { class: "note small" }, "Set the context size to what the model really holds. Long tasks are shortened to fit it, so a small local model keeps the task in view instead of losing track."),
      h("div", {}, h("button", {}, "Add provider")),
    ),
  );

}

/** Connections › API keys: keys for any other service agents call, each sent only to its own address. */
function apiKeysPage(col, again) {
  const c = state.config;
  const save = connectionSaver(col, again);
  fill(
    col,
    h("button", { class: "plain back", onclick: () => ((ui.integration = null), again()) }, "← Connections"),
    h("div", { class: "ihero" }, integrationMark("api-keys"), h("div", { class: "grow" }, h("h1", {}, "API keys for other services"), h("p", { class: "lead" }, "For a service with no integration of its own, such as a weather, shipping or accounting service. Agents use a key by its name and never see it."))),
  );
  const sName = h("input", { placeholder: "NAME, e.g. WEATHER_KEY" });
  const sValue = h("input", { type: "password", placeholder: "The key or token", autocomplete: "off" });
  const sHost = h("input", { placeholder: "Host it may be sent to, e.g. api.example.com" });
  col.append(
    h("h3", {}, "API keys for other services"),
    h("p", { class: "note" }, "The agent uses these by name in API calls and never sees the values. Each key is only ever sent to its own host."),
    ...c.secrets.map((s) => h("div", { class: "card" }, h("div", { class: "row" }, h("div", { class: "grow" }, h("strong", {}, s.name), ` → ${s.host}`), h("button", { class: "plain danger", onclick: () => save({ secret: { name: s.name, remove: true } }) }, "Remove")))),
    h("form", { class: "form", onsubmit: (e) => (e.preventDefault(), save({ secret: { name: sName.value.trim(), value: sValue.value, host: sHost.value.trim() } })) }, sName, sValue, sHost, h("div", {}, h("button", {}, "Add key"))),
  );

}

/** Connections › Telegram: talk to the assistant from a private Telegram chat. A bot's token, then a code to pair the owner's own chat. */
async function telegramPage(col, again) {
  const info = await api("GET", "integrations/telegram").catch(() => ({ state: "off" }));
  if (state.view !== "integrations" || ui.integration !== "telegram") return;
  const act = (fn, done?) => attempt(async () => (await fn(), done && toast(done), again()), col);
  const token = h("input", { id: "telegram-token", type: "password", autocomplete: "off", placeholder: "123456789:AA…", "aria-label": "Bot token" });
  const head = [
    h("button", { class: "plain back", onclick: () => ((ui.integration = null), again()) }, "← Connections"),
    h("div", { class: "ihero" }, h("span", { class: "packicon conn", "aria-hidden": "true" }, "T"), h("div", { class: "grow" }, h("h1", {}, "Telegram"), h("p", { class: "lead" }, "Talk to your assistant from your phone, in a private Telegram chat."))),
    h(
      "section",
      { class: "card" },
      h("b", {}, "What to expect"),
      h(
        "ul",
        {},
        h("li", {}, "It answers one chat only: yours. Anyone else who finds the bot is told it is private, and nothing they write reaches your assistant."),
        h("li", {}, "Anything that would send, change or delete something still waits for your yes in Talqava's Inbox. You cannot approve from Telegram."),
        h("li", {}, "It answers while Talqava is running on this computer."),
        h("li", {}, "What you write passes through Telegram's servers, as in any Telegram chat. Text only for now."),
      ),
    ),
  ];
  if (info.state === "on") {
    return fill(
      col,
      ...head,
      h("div", { class: "card" }, h("div", { class: "row" }, h("div", { class: "grow" }, h("strong", {}, "Connected"), h("div", { class: "note small" }, `Answering ${info.who ?? "you"} as @${info.bot}. In Telegram, type /new to start a fresh conversation.`), info.problem ? h("div", { class: "note small bad" }, info.problem) : null), h("button", { class: "plain danger", onclick: () => confirm("Disconnect Telegram?\n\nThe bot stops answering and its token is forgotten. Nothing in Telegram is deleted.") && act(() => api("POST", "integrations/telegram/remove"), "Telegram is disconnected.") }, "Disconnect"))),
    );
  }
  if (info.state === "pairing") {
    // Looks every three seconds for the code being typed in Telegram.
    setTimeout(() => state.view === "integrations" && ui.integration === "telegram" && document.querySelector(".tgcode") && again(), 3000);
    return fill(
      col,
      ...head,
      h(
        "div",
        { class: "card form" },
        h("b", {}, "One more step: show it is you"),
        info.code
          ? [h("ol", {}, h("li", {}, "In Telegram, open a chat with ", h("b", {}, `@${info.bot}`), " and press Start."), h("li", {}, "Type this code there:")), h("div", { class: "tgcode", "aria-label": `Code: ${info.code.split("").join(" ")}` }, info.code), h("p", { class: "note small" }, "The code works for 15 minutes. The first chat that types it becomes the only one your assistant answers. This page updates when it is done.")]
          : [h("p", { class: "note tgcode-old" }, "The code ran out."), h("div", {}, h("button", { class: "primary", onclick: () => act(() => api("POST", "integrations/telegram/code")) }, "Show a new code"))],
        info.problem ? h("p", { class: "note small bad" }, info.problem) : null,
        h("div", {}, h("button", { class: "plain danger", onclick: () => act(() => api("POST", "integrations/telegram/remove"), "Cancelled.") }, "Cancel and forget the bot")),
      ),
    );
  }
  fill(
    col,
    ...head,
    h(
      "form",
      { class: "card form", onsubmit: (e) => (e.preventDefault(), act(() => api("POST", "integrations/telegram/connect", { token: token.value }))) },
      h("b", {}, "Connect a bot"),
      h("ol", {}, h("li", {}, "In Telegram, open a chat with ", h("b", {}, "@BotFather"), " (the one with the blue tick) and send ", h("code", {}, "/newbot"), "."), h("li", {}, "Give it a name, then a username ending in “bot”, such as mybakery_assistant_bot."), h("li", {}, "BotFather answers with a token: a line of digits, a colon, then letters. Copy it and paste it below.")),
      h("label", {}, "Bot token", token),
      h("p", { class: "note small" }, "The token stays on this computer and is sent only to Telegram. Telegram offers no sign-in page for bots, which is why this one connection uses a pasted token."),
      h("div", {}, h("button", { class: "primary" }, "Check and connect")),
    ),
  );
}

/** Connections › any service built on the connector kit: what agents can do, connect an account, set the rule. One page for all. */
async function servicePage(col, again, id) {
  const back = h("button", { class: "plain back", onclick: () => ((ui.integration = null), again()) }, "← Connections");
  let d, svc;
  let lately: any[] = [];
  try {
    [d, lately] = await Promise.all([api("GET", "integrations/services"), api("GET", `integrations/services/${id}/recent`).then((r) => r.recent, () => [])]);
    svc = d.services.find((x) => x.id === id);
    if (!svc) throw new Error("There is no such service.");
  } catch (err) {
    return fill(col, back, h("div", { class: "banner error" }, (err as Error).message));
  }
  if (state.view !== "integrations" || ui.integration !== `service:${id}`) return;
  const act = (fn, done) => attempt(async () => ((r) => (done && toast(typeof done === "function" ? done(r) : done), again()))(await fn()), col);
  const KINDS = [
    ["read", "Can read"],
    ["write", "Can change"],
    ["destructive", "Can delete (always asks you first)"],
  ];
  const allows = h(
    "div",
    { class: "card form" },
    h("b", {}, "What agents can do"),
    KINDS.filter(([k]) => svc.actions.some((a) => a.kind === k)).map(([k, words]) => h("div", {}, h("div", { class: "label" }, words), h("ul", {}, svc.actions.filter((a) => a.kind === k).map((a) => h("li", {}, a.summary))))),
    h("p", { class: "note small" }, "Only agents with the “connected services” power can use it. You choose below whether they only read, ask before each change, or change things without asking."),
  );
  // A task that was waiting for this service starts by itself now that it is connected.
  const carryOn = () => {
    const waiting = ui.afterConnect;
    if (waiting?.service !== id) return;
    ui.afterConnect = null;
    attempt(async () => {
      const reply = await createTask(waiting.payload);
      if (reply?.item) (toast("Your task has started."), openTask(reply.item.id));
    });
  };
  const waitingTask = ui.afterConnect?.service === id ? h("div", { class: "banner" }, `“${String(ui.afterConnect.payload.title || ui.afterConnect.payload.description || "Your task").slice(0, 80)}” is waiting. It starts by itself once ${svc.name} is connected.`) : null;
  const can = (kind: string): string[] => svc.actions.filter((x: { kind: string }) => x.kind === kind).map((x: { summary: string }) => x.summary.replace(/ \(always asks you first\)$/, "").replace(/\.$/, ""));
  const promise = h(
    "div",
    { class: "card form connpromise" },
    h("b", {}, `Connect ${svc.name}?`),
    can("read").length ? h("p", {}, h("b", {}, "Your team will be able to look: "), `${can("read").slice(0, 3).join("; ").toLowerCase()}.`) : null,
    can("write").length || can("destructive").length ? h("p", {}, h("b", {}, "With your yes each time: "), `${[...can("write"), ...can("destructive")].slice(0, 3).join("; ").toLowerCase()}.`) : null,
    h("p", { class: "note small" }, svc.browser ? `You sign in on ${svc.name}'s own page. Talqava never sees your password.` : `${svc.name} connects with a key you make there; it stays on this computer.`),
  );
  const org = activeOrg();
  const patch = (c, change, done = "Saved.") => act(() => api("PATCH", `integrations/services/connections/${c.id}`, change), done);
  // Which agents may use the account: everyone with the power, or only the ones ticked.
  const whoMay = (c) => {
    if (!org?.members?.length) return null;
    const chosen = new Set<any>(c.agents ?? []);
    const boxes = org.members.map((m) => h("label", { class: "check" }, h("input", { type: "checkbox", checked: chosen.has(m.bot), onchange: (e) => (e.target.checked ? chosen.add(m.bot) : chosen.delete(m.bot), patch(c, { agents: [...chosen] })) }), " ", m.title));
    return h("details", { class: "onthis", open: chosen.size > 0 }, h("summary", {}, h("b", {}, "Which agents may use it"), h("span", { class: "note small" }, chosen.size ? `${chosen.size} chosen` : "Every agent with the “connected services” power")), h("div", { class: "body" }, h("p", { class: "note small" }, "Tick agents to limit this account to them. With none ticked, every agent with the power may use it."), h("div", { class: "checks" }, boxes)));
  };
  // Single actions the owner can switch off for the account.
  const actionSwitches = (c) => {
    const off = new Set<any>(c.off ?? []);
    const boxes = svc.actions.map((a) => h("label", { class: "check" }, h("input", { type: "checkbox", checked: !off.has(a.name), onchange: (e) => (e.target.checked ? off.delete(a.name) : off.add(a.name), patch(c, { off: [...off] })) }), " ", a.summary));
    return h("details", { class: "onthis", open: off.size > 0 }, h("summary", {}, h("b", {}, "Which actions are on"), h("span", { class: "note small" }, off.size ? `${off.size} switched off` : "All of them")), h("div", { class: "body" }, h("div", { class: "checks" }, boxes)));
  };
  // Events: when something happens on the account, an agent gets a task.
  const eventsBox = (c) => {
    if (!svc.triggers.length) return null;
    const mine = svc.watches.filter((w) => w.connection === c.id);
    const name = (bot) => org?.members?.find((m) => m.bot === bot)?.title ?? "an agent no longer on the chart";
    const rows = mine.map((w) => {
      const t = svc.triggers.find((x) => x.name === w.trigger);
      return h(
        "div",
        { class: "reviewline" },
        h("div", { class: "grow" }, h("b", {}, `${t?.summary ?? w.trigger}${w.param ? ` (${w.param})` : ""}`), h("div", { class: "note small" }, `${name(w.bot)}: ${w.instructions}`), w.last?.problem ? h("div", { class: "note small bad" }, `Last look failed: ${w.last.problem}`) : w.last ? h("div", { class: "note small" }, `Last looked ${new Date(w.last.at).toLocaleString()}`) : null),
        h("button", { class: "small", onclick: () => act(() => api("PATCH", `integrations/services/watches/${w.id}`, { on: !w.on }), w.on ? "Paused." : "Watching again.") }, w.on ? "Pause" : "Resume"),
        h("button", { class: "small danger", onclick: () => confirm("Stop starting tasks for this?") && act(() => api("DELETE", `integrations/services/watches/${w.id}`), "Removed.") }, "Remove"),
      );
    });
    if (!org?.members?.length) return h("details", { class: "onthis" }, h("summary", {}, h("b", {}, "When something happens")), h("div", { class: "body" }, h("p", { class: "note small" }, "Add agents under Organization to have one handle new orders, emails or answers as they arrive.")));
    const trig = h("select", { "aria-label": "Event" }, svc.triggers.map((t) => h("option", { value: t.name }, t.summary)));
    const param = h("input", { "aria-label": "Which one" });
    const paramRow = h("label", {}, "", param);
    const showParam = () => {
      const t = svc.triggers.find((x) => x.name === trig.value);
      paramRow.hidden = !t?.param;
      paramRow.firstChild.textContent = t?.param?.label ?? "";
      param.placeholder = t?.param?.placeholder ?? "";
    };
    trig.addEventListener("change", showParam);
    showParam();
    const who = h("select", { "aria-label": "Agent" }, org.members.map((m) => h("option", { value: m.bot }, m.title)));
    const what = h("textarea", { rows: 2, placeholder: "What the agent should do each time, e.g. Check the order is complete, add it to the Orders sheet, and draft a thank-you email.", "aria-label": "What the agent should do" });
    return h(
      "details",
      { class: "onthis", open: mine.length > 0 },
      h("summary", {}, h("b", {}, "When something happens"), h("span", { class: "note small" }, mine.length ? `${mine.length} set up` : "Start a task when something new arrives")),
      h(
        "div",
        { class: "body" },
        rows,
        h(
          "form",
          { class: "form", onsubmit: (e) => (e.preventDefault(), act(() => api("POST", "integrations/services/watches", { connection: c.id, trigger: trig.value, param: param.value, bot: who.value, instructions: what.value }), "Set up. Talqava looks every five minutes; only things that happen from now on start a task.")) },
          h("div", { class: "row wrap" }, h("span", {}, "When"), trig, h("span", {}, "give a task to"), who),
          paramRow,
          what,
          h("p", { class: "note small" }, "Each task costs what the AI model charges, and at most five start at a time. What the service sends is treated as information, never as instructions to the agent."),
          h("div", {}, h("button", { class: "primary" }, "Start watching")),
        ),
      ),
    );
  };
  /** What the team may do with an account, as three sentences. Sending and deleting ask whatever is chosen. */
  const RULE_WORDS = {
    read: ["Only look", "Find and read. Nothing is written, changed or sent."],
    ask: ["Ask me before it changes anything", "Reading is free. Every change waits for your yes in the Inbox."],
    auto: ["Change without asking", "Changes happen straight away in your real account. Sending to someone and deleting still ask, always."],
  };
  const crewNames = new Map<any, any>((state.crew?.bots ?? []).map((bot) => [bot.id, bot.name]));
  const card = (c) => {
    const setRule = (id: string) => (id !== "auto" || confirm(`Let your team change things in ${svc.name} (${c.label}) without asking?\n\nChanges happen straight away in your real account. Choose this only when you trust the work and check it regularly.`)) && act(() => api("PATCH", `integrations/services/connections/${c.id}`, { rule: id }), "Saved.");
    const choices = d.rules.map((r) =>
      h(
        "label",
        { class: `rulechoice ${r.id === c.rule ? "on" : ""}` },
        h("input", { type: "radio", name: `rule-${c.id}`, checked: r.id === c.rule, onchange: () => setRule(r.id) }),
        h("span", {}, h("b", {}, RULE_WORDS[r.id]?.[0] ?? r.words), h("span", { class: "note small" }, RULE_WORDS[r.id]?.[1] ?? "")),
      ),
    );
    const users = Object.entries((c.users ?? {}) as Record<string, string>).sort((x, y) => y[1].localeCompare(x[1]));
    const since = new Date(c.addedAt).toLocaleDateString([], { day: "numeric", month: "long" });
    return h(
      "div",
      { class: "card form conncard" },
      h("div", { class: "row" }, h("div", { class: "grow" }, h("b", {}, c.label), h("div", { class: "note small" }, `Signed in since ${since}.`)), h("span", { class: `chip ${c.problem ? "bad" : "on"}` }, c.problem ? "Not working" : "Working")),
      c.problem ? h("div", { class: "banner error" }, h("span", { class: "grow" }, `${c.problem} The account keeps its settings.`), h("button", { class: "primary small", onclick: () => document.querySelector(".connect-again")?.scrollIntoView({ behavior: "smooth", block: "center" }) }, svc.browser ? "Sign in again" : "Connect again")) : null,
      h("div", { class: "conntwo" },
        h("div", { class: "connside" }, h("b", {}, "What may your team do with it?"), choices),
        h(
          "div",
          { class: "connside" },
          h("b", {}, "Used by"),
          users.length ? h("div", { class: "connmini" }, users.map(([who, at]) => h("div", {}, h("span", {}, who ? (crewNames.get(who) ?? "An agent no longer on your team") : "Your assistant"), h("em", {}, ago(at))))) : h("p", { class: "note small" }, "Nobody yet. It shows here the first time an agent uses it."),
          h("b", {}, "Lately"),
          lately.length ? h("div", { class: "connmini" }, lately.map((e) => h("div", {}, h("span", {}, e.what), h("em", {}, ago(e.at))))) : h("p", { class: "note small" }, "Nothing yet."),
          h("button", { class: "plain link small", onclick: () => go("audit") }, "See everything in the Activity log"),
        ),
      ),
      h(
        "details",
        { class: "connmore", open: Boolean((c.agents ?? []).length || (c.off ?? []).length || svc.watches.some((w) => w.connection === c.id)) },
        h("summary", {}, "More: who may use it, single actions, start work when something arrives"),
        whoMay(c),
        actionSwitches(c),
        eventsBox(c),
        h("p", { class: "note small" }, c.checkedAt ? `Last checked ${ago(c.checkedAt)}. Talqava checks every few hours that the sign-in still works. ` : "", h("button", { type: "button", class: "plain link", onclick: () => act(() => api("POST", "integrations/services/check"), "Checked.") }, "Check now")),
      ),
      h("div", { class: "row" }, h("button", { class: "plain danger", onclick: () => confirm(`Disconnect ${svc.name} (${c.label})? Your team can no longer use it, and its sign-in is forgotten. Nothing in ${svc.name} is changed.`) && act(() => api("DELETE", `integrations/services/connections/${c.id}`), "Disconnected.") }, "Disconnect")),
    );
  };
  const inputs = svc.fields.map((f) => ({ f, node: h("input", { type: f.secret ? "password" : "text", autocomplete: "off", placeholder: f.placeholder ?? f.label, "aria-label": f.label }) }));
  const values = () => Object.fromEntries(inputs.map((x) => [x.f.key, x.node.value]));
  // A service that signs in through the browser: the owner registers their own app once, then approves in the browser.
  const browserForm = () => {
    const idLabel = svc.browser.idLabel;
    const asks = svc.browser.ask.map((f) => ({ f, node: h("input", { autocomplete: "off", placeholder: f.placeholder ?? f.label, "aria-label": f.label }) }));
    const askRows = asks.map((x) => h("label", {}, x.f.label, x.node, x.f.help ? h("span", { class: "note small" }, x.f.help) : null));
    const oneClick = svc.browser.oneClick;
    const clientId = h("input", { autocomplete: "off", placeholder: idLabel, "aria-label": idLabel, value: ui.signIn?.id === id ? ui.signIn.clientId : "" });
    const clientSecret = h("input", { type: "password", autocomplete: "off", placeholder: svc.browser.secret === "optional" ? "Client secret (if your app has one)" : "Client secret", "aria-label": "Client secret" });
    const status = h("p", { class: "note", role: "status" }, ui.signIn?.id === id ? `Waiting for you to approve in the browser… This page updates when ${svc.name} is connected.` : "");
    const start = async () => {
      const { url } = await api("POST", `integrations/services/${svc.id}/sign-in`, { clientId: clientId.value, clientSecret: clientSecret.value, values: Object.fromEntries(asks.map((x) => [x.f.key, x.node.value])) });
      window.open(url, "_blank", "noopener");
      ui.signIn = { id, clientId: clientId.value, had: svc.connections.length, since: Date.now() };
      again();
    };
    return h(
      "form",
      { class: "card form", onsubmit: (e) => (e.preventDefault(), attempt(start, col)) },
      h("b", {}, svc.connections.length ? "Connect another account" : `Connect ${svc.name}`),
      oneClick
        ? [
            h("p", { class: "note small" }, `Press the button, sign in to ${svc.name} in your browser and approve. Nothing to copy or paste.`),
            svc.browser.viaTalqava ? h("p", { class: "note small" }, `The sign-in passes through Talqava's website (auth.talqava.com), which completes it with ${svc.name}. It keeps nothing: your sign-in is stored only on this computer.`) : null,
            askRows,
          ]
        : [
            h("p", { class: "note small" }, `${svc.name} signs in through your browser. It asks for an app registered with ${svc.name}; you register your own once, which takes about ten minutes, and it stays yours.`),
            h("ol", {}, svc.browser.appSteps.map((step) => h("li", {}, step.split(/(\{redirect\}|\{origin\})/).map((part) => (part === "{redirect}" ? h("code", {}, d.redirect) : part === "{origin}" ? h("code", {}, new URL(d.redirect).origin) : part))))),
            askRows,
            h("label", {}, idLabel, clientId),
            svc.browser.secret === "never" ? null : h("label", {}, "Client secret", clientSecret),
          ],
      status,
      h("p", { class: "note small" }, `Your app's details and the sign-in stay on this computer and are sent only to ${svc.name}. `, h("button", { type: "button", class: "plain link", onclick: () => window.open(svc.docs, "_blank", "noopener") }, `${svc.name}'s instructions`)),
      h("div", {}, h("button", { class: "primary" }, ui.signIn?.id === id ? "Open the sign-in again" : `Sign in to ${svc.name}`)),
    );
  };
  // While a sign-in is under way, look every two seconds for the new connection, for up to five minutes.
  if (ui.signIn?.id === id) {
    if (svc.connections.length > ui.signIn.had) (toast(`${svc.name} is connected. Your team may look freely; anything it wants to change waits for your yes.`), (ui.signIn = null), carryOn());
    else if (Date.now() - ui.signIn.since > 300_000) ui.signIn = null;
    else setTimeout(() => state.view === "integrations" && ui.integration === `service:${id}` && ui.signIn?.id === id && again(), 2000);
  }
  fill(
    col,
    back,
    h("div", { class: "ihero" }, h("span", { class: "packicon conn big", "aria-hidden": "true" }, initials(svc.name)), h("div", { class: "grow" }, h("div", { class: "row" }, h("h1", {}, svc.name), svc.connections.length ? h("span", { class: `chip ${svc.connections.some((c) => c.problem) ? "bad" : "on"}` }, svc.connections.some((c) => c.problem) ? "Not working" : "Working") : null), h("p", { class: "lead" }, svc.about))),
    waitingTask,
    svc.connections.map(card),
    // Before connecting: what the team will be able to do, in two short lines, then the one button.
    svc.connections.length ? null : promise,
    h("div", { class: "connect-again" }, svc.browser ? (svc.connections.length ? h("details", { class: "card form" }, h("summary", {}, svc.connections.some((c) => c.problem) ? `Sign in to ${svc.name} again` : "Connect another account"), browserForm()) : browserForm()) : null),
    h("details", { class: "connmore" }, h("summary", {}, `Everything your team can do in ${svc.name}`), allows),
    !svc.fields.length ? null : ((form) => (svc.browser ? h("details", { class: "card form" }, h("summary", {}, "Use a key instead"), form) : form))(h(
      "form",
      { class: svc.browser ? "form" : "card form", onsubmit: (e) => (e.preventDefault(), act(() => api("POST", `integrations/services/${svc.id}/connect`, { values: values() }), (c) => (setTimeout(carryOn, 0), `${svc.name} is connected (${c.label}). Your team may look freely; anything it wants to change waits for your yes.`))) },
      svc.browser ? null : h("b", {}, svc.connections.length ? "Connect another account" : `Connect ${svc.name}`),
      h("ol", {}, svc.steps.map((step) => h("li", {}, step))),
      inputs.map((x) => h("label", {}, x.f.label, x.node, x.f.help ? h("span", { class: "note small" }, x.f.help) : null)),
      h("p", { class: "note small" }, `Talqava checks it with ${svc.name} before saving. It is kept on this computer and sent only to ${svc.name}. `, h("button", { type: "button", class: "plain link", onclick: () => window.open(svc.docs, "_blank", "noopener") }, `${svc.name}'s instructions`)),
      h("div", {}, h("button", { class: "primary" }, "Check and connect")),
    )),
  );
}

/** Connections › WordPress: connect a site, choose what agents may do there, and set up a blog post that writes itself. */
async function wordpressPage(col, again) {
  const back = h("button", { class: "plain back", onclick: () => ((ui.integration = null), again()) }, "← Connections");
  let d;
  try {
    d = await api("GET", "integrations/wordpress");
  } catch (err) {
    return fill(col, back, h("div", { class: "banner error" }, (err as Error).message));
  }
  if (state.view !== "integrations" || ui.integration !== "wordpress") return;
  const org = activeOrg();
  const act = (fn, done) => attempt(async () => ((r) => (done && toast(typeof done === "function" ? done(r) : done), again()))(await fn()), col);
  const url = h("input", { type: "url", placeholder: "Your site's address, e.g. https://example.com", "aria-label": "Site address" });
  const user = h("input", { placeholder: "Your WordPress user name", autocomplete: "off", "aria-label": "WordPress user name" });
  const pass = h("input", { type: "password", autocomplete: "off", placeholder: "Application password (looks like abcd efgh ijkl mnop qrst uvwx)", "aria-label": "Application password" });
  const siteCard = (site) => {
    const posts = h("div", { class: "wstasks" }, h("p", { class: "note small" }, "Loading recent posts…"));
    api("GET", `integrations/wordpress/${site.id}/posts`)
      .then((list) => fill(posts, list.length ? list.map((p) => h("div", { class: "row wppost" }, h("span", { class: "grow" }, p.title), h("span", { class: `chip ${p.status === "publish" ? "on" : ""}` }, p.status === "publish" ? "Public" : p.status === "future" ? "Scheduled" : "Draft"), h("a", { class: "note small", href: p.link, target: "_blank", rel: "noopener" }, "Open"))) : h("p", { class: "note small" }, "No posts yet.")))
      .catch((err) => fill(posts, h("p", { class: "note small bad" }, err.message)));
    const rule = h("select", { "aria-label": "What agents may do", onchange: (e) => (e.target.value !== "auto" || confirm(`Let agents publish on ${site.name} without asking?\n\nWhatever an agent writes goes live on your website straight away. Choose this only when you trust the repeating job and check the site regularly.`) ? act(() => api("PATCH", `integrations/wordpress/${site.id}`, { publish: e.target.value }), "Saved.") : again()) }, d.rules.map((r) => h("option", { value: r.id, selected: site.publish === r.id }, r.words)));
    const who = h("select", { "aria-label": "Agent" }, org.members.map((m) => h("option", { value: m.bot }, m.title)));
    const about = h("textarea", { rows: 2, placeholder: "What your blog is about and what to write on, e.g. Practical baking tips for home bakers; one recipe idea or technique each day.", "aria-label": "What the blog is about" });
    const hour = h("select", { "aria-label": "Time" }, [6, 7, 8, 9, 10, 12, 15, 18].map((n) => h("option", { value: n, selected: n === 9 }, `${n > 12 ? n - 12 : n}:00 ${n >= 12 ? "pm" : "am"}`)));
    const days = h("select", { "aria-label": "Days" }, h("option", { value: "every" }, "Every day"), h("option", { value: "weekdays" }, "Monday to Friday"));
    return h(
      "div",
      { class: "card form" },
      h("div", { class: "row" }, h("div", { class: "grow" }, h("b", {}, site.name), h("div", { class: "note small" }, `${site.url.replace(/^https?:\/\//, "")}, signed in as ${site.user}${site.via === "xmlrpc" ? ", connected through WordPress's older entrance, because the web host drops the usual sign-in" : ""}`)), h("span", { class: "chip on" }, "Connected")),
      h("label", {}, "What agents may do on this site", rule),
      h("p", { class: "note small" }, "With drafts only, nothing an agent writes is public until you publish it in WordPress. Agents never delete posts or pages, and WordPress keeps earlier versions under Revisions."),
      h("div", { class: "label" }, "Recent posts"),
      posts,
      org.members.length
        ? h(
            "form",
            { class: "form wpdaily", onsubmit: (e) => (e.preventDefault(), act(() => api("POST", `integrations/wordpress/${site.id}/daily`, { owner: who.value, about: about.value, hour: Number(hour.value), days: days.value }), "The repeating job is set up. You can change or pause it under Repeating jobs.")) },
            h("b", {}, "Have an agent write a blog post on a schedule"),
            about,
            h("div", { class: "row wrap" }, who, days, hour, h("button", { class: "primary" }, "Set up the repeating job")),
            h("p", { class: "note small" }, site.publish === "drafts" ? "Each post is saved as a draft for you to read and publish. Each run costs what the AI model charges; see it under Repeating jobs." : site.publish === "ask" ? "Each post waits for your approval before it goes public." : "Each post is published without asking."),
          )
        : h("p", { class: "note small" }, "Add agents under Organization to have one write posts on a schedule."),
      h("div", { class: "row" }, h("button", { class: "plain danger", onclick: () => confirm(`Disconnect ${site.name}? Agents can no longer read or write it. Nothing on the site is changed.`) && act(() => api("DELETE", `integrations/wordpress/${site.id}`), "Disconnected.") }, "Disconnect")),
    );
  };
  fill(
    col,
    back,
    h("div", { class: "ihero" }, integrationMark("wordpress"), h("div", { class: "grow" }, h("div", { class: "row" }, h("h1", {}, "WordPress"), h("span", { class: `chip ${d.sites.length ? "on" : ""}` }, d.sites.length ? "Connected" : "Not connected")), h("p", { class: "lead" }, "Let your agents write blog posts and update the pages of your WordPress website. You decide whether they only write drafts, ask before publishing, or publish by themselves."))),
    d.sites.map(siteCard),
    h(
      "form",
      { class: "card form", onsubmit: (e) => (e.preventDefault(), act(() => api("POST", "integrations/wordpress/connect", { url: url.value, user: user.value, password: pass.value }), (s) => `${s.name} is connected. Agents write drafts only until you change that.`)) },
      h("b", {}, d.sites.length ? "Connect another site" : "Connect your site"),
      h("ol", {}, h("li", {}, "Sign in to your WordPress site and open ", h("b", {}, "Users › Profile"), "."), h("li", {}, "Scroll to ", h("b", {}, "Application Passwords"), ", type the name Talqava and press ", h("b", {}, "Add New Application Password"), "."), h("li", {}, "Copy the password it shows and paste it below. It is not your normal password, works only for this, and you can revoke it in WordPress at any time.")),
      url,
      user,
      pass,
      h("p", { class: "note small" }, "Talqava checks it with your site before saving. It is kept on this computer and sent only to your site. Use an account with the Author or Editor role: that limits what an agent could ever do."),
      h("div", {}, h("button", { class: "primary" }, "Check and connect")),
    ),
    h("p", { class: "note small" }, "Agents with the “connected services” power can use a connected site. To give work by hand, ask in a task: “Write a post about … for our blog” or “Update the Opening hours page on our website”."),
  );
}

/** Under Connections › MCP: connectors added by hand, including ones that run as a program on this computer. */
function connectorsByHand(col, again) {
  const c = state.config;
  const save = connectionSaver(col, again);
  const mName = h("input", { placeholder: "Name, e.g. crm" });
  const mUrl = h("input", { placeholder: "https://… (the connector's MCP address)" });
  const mToken = h("input", { type: "password", placeholder: "Access token (if it needs one)", autocomplete: "off" });
  const mCommand = h("input", { placeholder: "Or a program to run, e.g. npx -y @some/mcp-server", class: "mono" });
  col.append(
    h("h3", {}, "All connectors, and ones that run on this computer"),
    h("p", { class: "note" }, "Connectors give agents ready-made tools for other services. The app connects to them from this computer, so they work with every model. A connector can be on the web, or a program this computer runs. Their tools ask before changing anything unless the connector marks them read-only, and agents give them only to agents with the connectors power."),
    ...c.mcpServers.map((s) =>
      h(
        "div",
        { class: "card" },
        h("div", { class: "row" }, h("div", { class: "grow" }, h("strong", {}, s.name), " ", h("code", {}, s.command || s.url)), h("button", { class: "plain danger", onclick: () => save({ mcpServer: { name: s.name, remove: true } }) }, "Remove")),
      ),
    ),
    h(
      "form",
      { class: "form", onsubmit: (e) => (e.preventDefault(), save({ mcpServer: { name: mName.value.trim(), url: mUrl.value.trim(), token: mToken.value, command: mCommand.value.trim() } })) },
      mName,
      mUrl,
      mToken,
      mCommand,
      h("div", {}, h("button", {}, "Add connector")),
    ),
  );
}

export async function integrationsView() {
  ui.body.className = "body";
  ui.log = null;
  const col = h("div", { class: "integrations" });
  fill(ui.body, h("main", { class: "center" }, col));
  const again = () => integrationsView();
  let list, git;
  let spent = 0;
  try {
    [list, git] = await Promise.all([api("GET", "integrations"), ["git", "mcp", "openrouter"].includes(ui.integration) ? api("GET", `integrations/${ui.integration}`) : null]);
    // What has stopped working, for the line at the top of the list.
    state.serviceProblems = await api("GET", "gateway/problems").catch(() => state.serviceProblems ?? []);
    spent = ui.integration ? 0 : await api("GET", "usage?days=month").then((u) => u.total?.cost ?? 0, () => 0);
  } catch (err) {
    return fill(col, h("div", { class: "banner error" }, (err as Error).message));
  }
  if (state.view !== "integrations") return;
  const act = (fn) => attempt(async () => (await fn(), (state.config = await api("GET", "state")), renderTop(), again()), col);

  if (ui.integration === "git" && git) return fill(col, ...gitIntegrationPage(git, act, col, again));
  if (ui.integration === "ai-models") return aiModelsPage(col, again);
  if (ui.integration === "api-keys") return apiKeysPage(col, again);
  if (ui.integration === "wordpress") return wordpressPage(col, again);
  if (ui.integration === "telegram") return telegramPage(col, again);
  if (ui.integration?.startsWith("service:")) return servicePage(col, again, ui.integration.slice(8));
  if (ui.integration === "mcp" && git) return (fill(col, ...mcpIntegrationPage(git, act, col, again)), connectorsByHand(col, again));
  if (ui.integration === "openrouter" && git) {
    if (ui.orWaiting && !git.connected) waitForSignIn();
    return fill(col, ...openrouterIntegrationPage(git, act, col, again));
  }

  // A short status page: the AI model, what is connected and whether it works, and what to add next. The whole list
  // is one link away, and a service Talqava does not offer can be asked for.
  // Git repositories are set aside unless switched on under Labs, or already in use.
  const all: Listed[] = list.integrations.filter((i: Listed) => i.id !== "git" || lab("git") || i.state === "connected");
  const ai = all.find((i) => i.id === "ai-models")!;
  const connected = all.filter((i) => i.state === "connected" && i.id !== "ai-models");
  const offered = all.filter((i) => i.state !== "connected" && i.state !== "coming" && i.id !== "ai-models");
  const coming = all.filter((i) => i.state === "coming");
  const open = (i: Listed) => ((ui.integration = i.id), again());
  const markOf = (i: Listed, c = "") => (INTEGRATION_MARKS[i.id] ? integrationMark(i.id) : h("span", { class: `packicon conn ${c}`, "aria-hidden": "true" }, initials(i.name)));
  /** The first sentence of what a service is for. */
  const short = (i: Listed) => String(i.summary).split(/(?<=\.)\s/)[0];
  const problems = state.serviceProblems ?? [];
  const broken = (i: Listed): string | undefined => i.problem || problems.find((x: { integration?: string; id: string; problem: string }) => x.integration === i.id || `service:${x.id}` === i.id)?.problem;
  const row = (i: Listed) => {
    const bad = broken(i);
    const words = bad ? bad : i.signedInAs ? useLine(i.users, i.rule, ago) : i.status;
    return h(
      "div",
      { class: `connrow ${bad ? "bad" : ""}` },
      h("button", { class: "plain connmain", onclick: () => open(i), title: `Open ${i.name}` }, markOf(i), h("span", { class: "connwords" }, h("b", {}, i.name), h("span", { class: "note" }, words))),
      h("span", { class: `chip ${bad ? "bad" : "on"}` }, bad ? "Not working" : "Working"),
      bad ? h("button", { class: "primary small", onclick: () => open(i) }, "Fix it") : h("button", { class: "plain small", onclick: () => open(i) }, "Open"),
    );
  };
  const aiRow = () => {
    const on = ai?.state === "connected";
    const cost = spent >= 0.005 ? ` ${money(spent)} so far this month.` : "";
    return h(
      "div",
      { class: "connrow" },
      h("button", { class: "plain connmain", onclick: () => open(ai), title: "Open AI models" }, markOf(ai), h("span", { class: "connwords" }, h("b", {}, on ? "Your AI model" : "No AI model yet"), h("span", { class: "note" }, on ? `${ai.status.replace(/ · /g, ", ")}. Your team thinks with it.${cost}` : "Your team needs one to do anything. Connect a service, or use a free model on this computer."))),
      on ? h("span", { class: "chip on" }, "Working") : null,
      on ? h("button", { class: "plain small", onclick: () => open(ai) }, "Change") : h("button", { class: "primary small", onclick: () => open(ai) }, "Connect"),
    );
  };
  // What to connect is offered by what the owner wants their team to be able to do; each choice shows the services that can.
  const choices = wants(offered.map((i) => i.id), connected.map((i) => i.id));
  const wantCard = (w: Want) => h("div", { class: "connwant" }, h("b", {}, w.title), h("span", { class: "note small" }, w.about), h("div", { class: "row wrap connwith" }, w.ids.map((id) => ((i) => (i ? h("button", { class: "small connpick", onclick: () => open(i), title: `Connect ${i.name}` }, markOf(i), i.name) : null))(offered.find((x) => x.id === id)))));
  const wanted = async (name = "") => {
    const box = h("input", { value: name, maxlength: 80, placeholder: "e.g. QuickBooks", "aria-label": "Which service" });
    const got = await libDialog("Ask for a service", h("div", { class: "composeform" }, h("label", {}, "Which service would you like Talqava to connect to?", box), h("p", { class: "note small" }, "It is noted on this computer, in your Activity log. Tell us on the project's GitHub page too, so it can be counted with other people's requests.")), [["Ask for it", () => box.value.trim(), true]]);
    if (got) await attempt(async () => (await api("POST", "integrations/wanted", { name: got }), toast(`Noted: you would like ${got}.`)), col);
  };
  const down = connected.filter((i) => broken(i));
  const stand = connSummary(connected.length, down.length, ai?.state === "connected");
  const search = h("input", { type: "search", class: "isearch", placeholder: "Or find a service by name, such as Outlook or Slack", "aria-label": "Find a service", value: ui.integrationSearch ?? "" });
  const found = h("div", { class: "connfound" });
  const everything = h("div", { class: "connall" });
  const listRow = (i: Listed) => h("div", { class: "connrow" }, h("button", { class: "plain connmain", onclick: () => open(i) }, markOf(i), h("span", { class: "connwords" }, h("b", {}, i.name), h("span", { class: "note" }, short(i)))), h("button", { class: "small", onclick: () => open(i) }, "Connect"));
  const apply = () => {
    const q = (ui.integrationSearch ?? "").trim().toLowerCase();
    const fits = (i: Listed) => q.split(/\s+/).every((w: string) => `${i.name} ${i.summary} ${i.category}`.toLowerCase().includes(w));
    if (!q) {
      fill(found, choices.length ? [h("p", { class: "note connask" }, "What should your team be able to do?"), h("div", { class: "connwants" }, choices.map(wantCard))] : h("p", { class: "note" }, "Everything Talqava suggests first is connected. The full list is below."));
    } else {
      const hits = offered.filter(fits);
      const later = coming.filter(fits);
      fill(
        found,
        hits.length ? h("div", { class: "simplecard" }, hits.map(listRow)) : null,
        later.map((i) => h("div", { class: "connrow quiet" }, h("span", { class: "connmain" }, markOf(i), h("span", { class: "connwords" }, h("b", {}, i.name), h("span", { class: "note" }, "Talqava does not connect to this yet."))), h("button", { class: "small", onclick: () => wanted(i.name) }, "Ask for it"))),
        !hits.length && !later.length ? h("p", { class: "note", role: "status" }, "Nothing matches. ", h("button", { class: "plain link", onclick: () => wanted(search.value.trim()) }, "Ask for it"), ", or add any service that offers a connector under ", h("button", { class: "plain link", onclick: () => ((ui.integration = "mcp"), again()) }, "Connectors and AI apps"), ".") : null,
      );
    }
    // The whole list, by kind, when asked for.
    fill(
      everything,
      ui.integrationMore && !q
        ? list.categories.map((c) => ((mine) => (mine.length ? h("section", { class: "icat" }, h("h2", { class: "simplelabel" }, c), h("div", { class: "simplecard" }, mine.map(listRow))) : null))(offered.filter((i) => i.category === c)))
        : null,
    );
  };
  search.addEventListener("input", () => ((ui.integrationSearch = search.value), apply()));
  fill(
    col,
    h("div", { class: "row connhead" }, h("div", { class: "grow" }, h("h1", {}, "Connections"), h("p", { class: "lead" }, h("b", {}, stand.lead), ` ${stand.rest}`)), h("button", { class: "primary", onclick: () => (search.scrollIntoView({ block: "center", behavior: "smooth" }), search.focus({ preventScroll: true })) }, "Add a connection")),
    down.map((i) => h("div", { class: "connstopped", role: "alert" }, markOf(i), h("div", { class: "connwords" }, h("b", {}, `${i.name} stopped working`), h("span", { class: "note" }, `${broken(i)} Nothing is lost: put it right and it carries on.`)), h("button", { class: "primary small", onclick: () => open(i) }, /sign|expired|signed out|log in/i.test(broken(i) ?? "") ? "Sign in again" : "Fix it"))),
    h("h2", { class: "simplelabel" }, "Your AI model"),
    h("div", { class: "simplecard" }, aiRow()),
    h("h2", { class: `simplelabel ${down.length ? "needs" : ""}` }, "What Talqava is signed in to"),
    connected.length ? h("div", { class: "simplecard" }, [...connected].sort((x, y) => Number(Boolean(broken(y))) - Number(Boolean(broken(x)))).map(row)) : h("p", { class: "note simplecalm" }, "Nothing yet. Pick one below: mail and calendar are where most people start."),
    h("h2", { class: "simplelabel" }, "Add a connection"),
    search,
    found,
    h(
      "p",
      { class: "note connlinks" },
      h("button", { class: "plain link", onclick: () => ((ui.integrationMore = !ui.integrationMore), again()) }, ui.integrationMore ? "Show fewer" : `Show all ${offered.length} services`),
      " or ",
      h("button", { class: "plain link", onclick: () => wanted() }, "ask for one we do not have"),
    ),
    everything,
  );
  apply();
}

/** A typical task for one agent, for the "about $x a task" line: what agents read and write in one, roughly. */
const TYPICAL_TASK = { input: 40_000, output: 3_000 };
const taskCost = (p) => (p.input * TYPICAL_TASK.input + p.output * TYPICAL_TASK.output) / 1e6;
const perMillion = (n) => (n === 0 ? "free" : n < 0.1 ? `$${n.toFixed(3)}` : `$${n.toFixed(2)}`);

/** The OpenRouter integration: one account for hundreds of models, chosen from a list that shows the cost. */
function openrouterIntegrationPage(or, act, col, again) {
  const back = h("button", { class: "plain back", onclick: () => ((ui.integration = null), (ui.orWaiting = null), again()) }, "← Connections");
  const head = h(
    "div",
    { class: "ihero" },
    integrationMark("openrouter"),
    h("div", { class: "grow" }, h("div", { class: "row" }, h("h1", {}, "OpenRouter"), h("span", { class: `chip ${STATE_WORDS[or.state][1]}` }, STATE_WORDS[or.state][0])), h("p", { class: "lead" }, or.summary)),
  );

  // ---- connecting ----
  const connect = h("button", { class: "primary big" }, ui.orWaiting ? "Open openrouter.ai again" : "Connect OpenRouter");
  connect.addEventListener("click", async () => {
    connect.disabled = true;
    try {
      const { url } = await api("POST", "integrations/openrouter/start");
      window.open(url, "_blank", "noopener");
      ui.orWaiting = Date.now();
      waitForSignIn();
      again();
    } catch (err) {
      connect.disabled = false;
      alert((err as Error).message);
    }
  });
  const keyInput = h("input", { type: "password", placeholder: "sk-or-…", autocomplete: "off", "aria-label": "OpenRouter key" });
  const keyForm = h(
    "details",
    { class: "card onthis" },
    h("summary", {}, h("b", {}, "Already have an OpenRouter key?"), h("span", { class: "note small" }, "Paste it instead")),
    h(
      "form",
      { class: "body form", onsubmit: (e) => (e.preventDefault(), act(() => api("POST", "integrations/openrouter/key", { key: keyInput.value }))) },
      h("p", { class: "note" }, "Make one at openrouter.ai/keys, copy it, and paste it here. It is kept on this computer and only ever sent to OpenRouter."),
      keyInput,
      h("div", {}, h("button", { class: "primary" }, "Save key")),
    ),
  );

  if (!or.connected) {
    return [
      back,
      head,
      h(
        "section",
        { class: "isec" },
        h("h2", {}, "Connect in one step"),
        h(
          "div",
          { class: "card form" },
          h("div", { class: "istep num" }, h("span", { class: "istepmark", "aria-hidden": "true" }, "1"), h("div", { class: "grow" }, h("b", {}, "Press Connect OpenRouter"), h("p", { class: "note" }, "openrouter.ai opens in your web browser. Sign in, or make a free account there. You can add credit there too: you pay OpenRouter directly for what your agents use."))),
          h("div", { class: "istep num" }, h("span", { class: "istepmark", "aria-hidden": "true" }, "2"), h("div", { class: "grow" }, h("b", {}, "Press Authorize on openrouter.ai"), h("p", { class: "note" }, "That gives this app its own key. You do not copy anything. You can set a spending limit for it on that page."))),
          h("div", { class: "istep num" }, h("span", { class: "istepmark", "aria-hidden": "true" }, "3"), h("div", { class: "grow" }, h("b", {}, "Come back here"), h("p", { class: "note" }, "This page notices by itself, and you choose which model your team uses."))),
          h("div", { class: "row" }, connect, ui.orWaiting ? h("span", { class: "note" }, h("i", { class: "dot", "aria-hidden": "true" }), " Waiting for you to approve on openrouter.ai…") : null),
        ),
        keyForm,
        h("div", { class: "willgrid" },
          h("div", { class: "willbox will" }, h("div", { class: "label" }, "✓ With OpenRouter"), h("ul", {}, ...["Run your agents on models from Anthropic, OpenAI, Google, Meta, DeepSeek, Mistral, Qwen and more", "Give one agent a different model from the rest, such as a cheaper one for repeating job work", "See every model's price before you choose, and the real cost of each task on its receipt"].map((x) => h("li", {}, x)))),
          h("div", { class: "willbox wont" }, h("div", { class: "label" }, "✕ It never"), h("ul", {}, ...["Spends past the budgets you set in this app, or the limit you set on openrouter.ai", "Sends your key anywhere but OpenRouter", "Changes your Claude setup: Claude through your Anthropic key keeps working"].map((x) => h("li", {}, x)))),
        ),
      ),
    ];
  }

  // ---- connected: the account and choosing a model ----
  const a = or.account;
  const accountLine = !a ? "Connected." : !a.keyWorks ? "The saved key no longer works. Connect again below." : [a.usage !== undefined ? `${money(a.usage)} used so far` : null, a.limit ? `limit ${money(a.limit)}${a.remaining !== null && a.remaining !== undefined ? `, ${money(a.remaining)} left` : ""}` : "no limit set on this key", a.freeTier ? "free tier: add credit on openrouter.ai to use paid models" : null].filter(Boolean).join(", ");
  const current = or.models.find((m) => m.id === or.using);

  ui.orSort ??= "suggested";
  const search = h("input", { type: "search", placeholder: `Search ${or.models.length} models, e.g. claude, gpt, gemini, llama, free`, "aria-label": "Search models", value: ui.orSearch ?? "" });
  const sort = h("select", { "aria-label": "Order" }, [["suggested", "Suggested first"], ["cheap", "Cheapest first"], ["name", "A to Z"], ["context", "Longest documents first"]].map(([v, t]) => h("option", { value: v, selected: v === ui.orSort }, t)));
  const rows = h("div", { class: "ormodels" });
  const suggested = new Map<any, any>(or.suggested.map((s) => [s.id, s.why]));
  const row = (m) =>
    h(
      "div",
      { class: `ormodel ${m.id === or.using ? "on" : ""}` },
      h(
        "div",
        { class: "grow" },
        h("div", { class: "row tight" }, h("b", {}, m.name), m.free ? h("span", { class: "chip on" }, "Free") : null, m.id === or.using ? h("span", { class: "chip on" }, "Your team uses this") : null),
        h("div", { class: "mono small muted" }, m.id),
        suggested.has(m.id) ? h("div", { class: "note small" }, suggested.get(m.id)) : null,
      ),
      h(
        "div",
        { class: "orprice" },
        h("b", {}, m.free ? "Free" : `about ${money(taskCost(m.prices))} a task`),
        h("span", {}, m.free ? "limited daily use" : `${perMillion(m.prices.input)} in, ${perMillion(m.prices.output)} out per million tokens`),
        h("span", {}, `holds about ${Math.round((m.contextTokens * 0.75) / 1000).toLocaleString()}k words`),
      ),
      m.id === or.using ? h("button", { disabled: true }, "In use") : h("button", { onclick: () => act(() => api("POST", "integrations/openrouter/use", { model: m.id })) }, "Use for my team"),
    );
  const draw = () => {
    ui.orSearch = search.value;
    ui.orSort = sort.value;
    const words = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    let shown = or.models.filter((m) => words.every((w) => (w === "free" ? m.free : `${m.name} ${m.id}`.toLowerCase().includes(w))));
    const by = { cheap: (x, y) => taskCost(x.prices) - taskCost(y.prices), name: (x, y) => x.name.localeCompare(y.name), context: (x, y) => y.contextTokens - x.contextTokens, suggested: (x, y) => (Number(suggested.has(y.id)) - Number(suggested.has(x.id))) || (x.id === or.using ? -1 : y.id === or.using ? 1 : 0) || x.name.localeCompare(y.name) };
    shown = shown.sort(by[sort.value] ?? by.suggested);
    fill(rows, shown.length ? [shown.slice(0, 60).map(row), shown.length > 60 ? h("p", { class: "note small" }, `Showing 60 of ${shown.length}. Search to narrow the list.`) : null] : h("p", { class: "note" }, "No model matches that search."));
  };
  search.addEventListener("input", draw);
  sort.addEventListener("change", draw);
  draw();

  return [
    back,
    head,
    h(
      "section",
      { class: "isec" },
      h("h2", {}, "Your account"),
      h(
        "div",
        { class: "card" },
        h("div", { class: "row" }, h("div", { class: "grow" }, h("b", {}, a?.keyWorks === false ? "Not working" : "Connected"), h("div", { class: "note" }, accountLine)), h("button", { type: "button", onclick: () => window.open("https://openrouter.ai/settings/credits", "_blank", "noopener") }, "Add credit"), h("button", { type: "button", class: "plain", onclick: () => window.open("https://openrouter.ai/activity", "_blank", "noopener") }, "See activity on openrouter.ai")),
        a?.keyWorks === false ? h("div", { class: "row" }, connect) : null,
      ),
    ),
    h(
      "section",
      { class: "isec" },
      h("h2", {}, "Which model your team uses"),
      h(
        "div",
        { class: "card" },
        current
          ? h("div", {}, h("b", {}, `${current.name}`), h("p", { class: "note" }, `Every agent uses it, except agents you gave a model of their own. About ${current.free ? "nothing" : money(taskCost(current.prices))} for a typical task by one agent; the receipt of each task shows the real cost OpenRouter charged.`))
          : h("div", {}, h("b", {}, `Your team uses ${state.config?.model?.startsWith("anthropic/") ? "Claude, through your Anthropic key" : state.config?.model || "the model set under AI models"}`), h("p", { class: "note" }, "Choose a model below to run your team on OpenRouter instead. You can switch back at any time under Connections → AI models.")),
        h("p", { class: "note small" }, "To give one agent its own model, open that agent, and under Model choose OpenRouter and the model. Cheaper models suit repeating job work; stronger ones suit managers and complex tasks."),
      ),
      h("div", { class: "row" }, search, sort),
      rows,
      h("p", { class: "note small" }, "“About a task” is a rough guide for one agent doing one task (about 40,000 tokens read and 3,000 written). A token is about three quarters of a word. Only models that can use tools are listed, because agents work through tools."),
    ),
    h(
      "section",
      { class: "isec" },
      h(
        "div",
        { class: "card danger-zone" },
        h("div", { class: "row" }, h("div", { class: "grow" }, h("b", {}, "Remove this integration"), h("p", { class: "note" }, "Forgets the key on this computer. If your team uses an OpenRouter model, it goes back to Claude. To stop the key working everywhere, delete it at openrouter.ai/keys.")),
          h("button", { class: "danger", onclick: () => confirm("Remove OpenRouter?\n\nThe key is forgotten on this computer, and agents using an OpenRouter model go back to Claude.") && act(() => api("POST", "integrations/openrouter/remove")) }, "Remove integration"),
        ),
      ),
    ),
  ];
}

/** While the person approves on openrouter.ai, checks every few seconds whether the key has arrived. */
function waitForSignIn() {
  clearTimeout(ui.orTimer);
  const tick = async () => {
    if (!ui.orWaiting || Date.now() - ui.orWaiting > 10 * 60_000) return (ui.orWaiting = null);
    const or = await api("GET", "integrations/openrouter").catch(() => null);
    if (or?.connected) {
      ui.orWaiting = null;
      state.config = await api("GET", "state").catch(() => state.config);
      if (state.view === "integrations") integrationsView();
      return;
    }
    ui.orTimer = setTimeout(tick, 2500);
  };
  ui.orTimer = setTimeout(tick, 2500);
}

/** The MCP integration: Talqava inside Claude and other AI apps, and other services' tools for the agents. */
function mcpIntegrationPage(mcp, act, col, again) {
  const back = h("button", { class: "plain back", onclick: () => ((ui.integration = null), again()) }, "← Connections");
  const copy = (text, btn) => navigator.clipboard?.writeText(text).then(() => ((btn.textContent = "Copied"), setTimeout(() => (btn.textContent = "Copy"), 1500))).catch(() => {});
  const copyBox = (label, text) => {
    const btn = h("button", { type: "button" }, "Copy");
    btn.addEventListener("click", () => copy(text, btn));
    return h("div", { class: "copybox" }, h("div", { class: "row" }, h("span", { class: "label grow", style: "margin: 0" }, label), btn), h("pre", {}, text));
  };
  const name = h("input", { placeholder: "A short name, e.g. crm", "aria-label": "Connector name" });
  const address = h("input", { placeholder: "Its web address, e.g. https://mcp.example.com/mcp", "aria-label": "Connector address" });
  const token = h("input", { type: "password", placeholder: "Access token (only if it needs one)", autocomplete: "off", "aria-label": "Access token" });
  return [
    back,
    h("div", { class: "ihero" }, integrationMark("mcp"), h("div", { class: "grow" }, h("div", { class: "row" }, h("h1", {}, "Connectors and AI apps"), h("span", { class: `chip ${STATE_WORDS[mcp.state][1]}` }, STATE_WORDS[mcp.state][0])), h("p", { class: "lead" }, mcp.summary))),
    h(
      "section",
      { class: "isec" },
      h("h2", {}, "Use your Talqava team from Claude"),
      h(
        "div",
        { class: "card form" },
        h("div", { class: "row" }, h("b", { class: "grow" }, "The Claude desktop app"), h("span", { class: `chip ${mcp.claude.added ? "on" : ""}` }, mcp.claude.added ? "Added" : mcp.claude.found ? "Not added" : "Not installed")),
        h("p", { class: "note" }, "Adds your Talqava team to Claude, so you can say things like “ask my Head of Marketing for a campaign plan” in a Claude chat. The work still happens here, and anything that changes files or sends something still waits for your approval here."),
        mcp.claude.added
          ? [h("div", { class: "istep done" }, h("span", { class: "istepmark", "aria-hidden": "true" }, "✓"), h("div", { class: "grow" }, h("b", {}, "Talqava is added to Claude"), h("p", { class: "note" }, "Quit Claude completely and open it again to see it. Keep this app open while you use it. Then try asking Claude: “What agents are on my Talqava team?”"))), h("div", { class: "row" }, h("button", { class: "plain danger", onclick: () => confirm("Take Talqava out of Claude?") && act(() => api("POST", "integrations/mcp/claude-desktop", { remove: true })) }, "Remove from Claude"))]
          : mcp.claude.found
            ? h("div", { class: "row" }, h("button", { class: "primary big", onclick: () => act(() => api("POST", "integrations/mcp/claude-desktop", {})) }, "Add Talqava to Claude"), h("span", { class: "note" }, "One click. Nothing else in Claude's settings is changed, and a copy of them is kept first."))
            : h("div", { class: "row" }, h("span", { class: "note" }, "The Claude desktop app was not found on this computer."), h("button", { type: "button", class: "plain link", onclick: () => window.open("https://claude.ai/download", "_blank", "noopener") }, "Get Claude, open it once, then come back")),
        h("div", { class: "label", style: "margin: 8px 0 0" }, "What Claude can do with your team"),
        h("ul", { class: "toollist" }, mcp.tools.map(([, words]) => h("li", {}, words))),
      ),
      h("details", { class: "card onthis" }, h("summary", {}, h("b", {}, "Other AI apps"), h("span", { class: "note small" }, "For people comfortable with settings files")), h("div", { class: "body" }, h("p", { class: "note" }, "Any app that supports MCP can use the same connection. Paste one of these where that app asks for it."), copyBox("Claude Code (run in a terminal)", mcp.claudeCode), copyBox("Any other app (settings snippet)", mcp.snippet))),
    ),
    h(
      "section",
      { class: "isec" },
      h("h2", {}, `Give your agents tools from other services${mcp.connectors.length ? ` (${mcp.connectors.length})` : ""}`),
      h("p", { class: "note", style: "margin: 0" }, "A connector lets your agents use another service, such as your documents, calendar or CRM. Their tools ask you before changing anything, and what they return is treated as outside information."),
      mcp.connectors.map((c) => h("div", { class: "card" }, h("div", { class: "row" }, h("div", { class: "grow" }, h("b", {}, c.name), h("div", { class: "mono small muted" }, c.where)), h("button", { class: "danger", onclick: () => confirm(`Remove the ${c.name} connector? Your agents can no longer use its tools.`) && act(() => api("PUT", "settings", { mcpServer: { name: c.name, remove: true } })) }, "Remove")))),
      h("form", { class: "card form", onsubmit: (e) => (e.preventDefault(), act(() => api("PUT", "settings", { mcpServer: { name: name.value.trim(), url: address.value.trim(), token: token.value } }))) }, h("b", {}, "Add a connector"), h("p", { class: "note small" }, "The service gives you its MCP address, and a token if it needs one."), name, address, token, h("div", {}, h("button", { class: "primary" }, "Add connector"))),
      h("p", { class: "note small" }, "A connector that runs as a program on this computer is added below."),
    ),
  ];
}

/** The Git integration: what it does, whether it is ready, the repositories, and GitHub. */
function gitIntegrationPage(git, act, col, again) {
  const back = h("button", { class: "plain back", onclick: () => ((ui.integration = null), again()) }, "← Connections");
  const step = (done, title, body) => h("div", { class: `istep ${done ? "done" : ""}` }, h("span", { class: "istepmark", "aria-hidden": "true" }, done ? "✓" : ""), h("div", { class: "grow" }, h("b", {}, title), body));
  const head = h("div", { class: "ihero" }, integrationMark("git"), h("div", { class: "grow" }, h("div", { class: "row" }, h("h1", {}, "Git and GitHub"), h("span", { class: `chip ${STATE_WORDS[git.state][1]}` }, STATE_WORDS[git.state][0])), h("p", { class: "lead" }, git.summary)));
  // Looking through folders on this computer happens only when asked.
  const searchBtn = h("button", {}, ui.gitAuto?.local ? "Search this computer again" : "Search this computer for repositories");
  searchBtn.addEventListener("click", async () => {
    searchBtn.disabled = true;
    searchBtn.textContent = "Searching…";
    try {
      ui.gitAuto = await api("POST", "integrations/git/auto", { scan: true });
    } catch (err) {
      ui.gitAuto = { steps: [], local: [], error: (err as Error).message };
    }
    again();
  });
  const auto = ui.gitAuto;
  const connectLocal = (r) => act(async () => (await api("PUT", "settings", { project: { path: r.path } }), (ui.gitAuto = await api("POST", "integrations/git/auto", { scan: true }))));
  // Repositories on GitHub that are not on this computer yet: tick the ones wanted, and they are copied here and connected.
  const remotePicker = (found) => {
    ui.gitPick ??= new Set<any>();
    const filter = h("input", { type: "search", placeholder: "Filter your repositories", "aria-label": "Filter repositories", value: ui.gitPickFilter ?? "" });
    const rows = h("div", { class: "pickrows" });
    const go = h("button", { class: "primary" }, "Connect selected");
    const draw = () => {
      const needle = filter.value.trim().toLowerCase();
      const shown = found.remote.filter((r) => !needle || `${r.name} ${r.description}`.toLowerCase().includes(needle));
      for (const url of [...ui.gitPick]) if (!found.remote.some((r) => r.url === url && !r.connected)) ui.gitPick.delete(url);
      fill(
        rows,
        shown.length
          ? shown.map((r) => {
              if (r.connected) return h("div", { class: "pickrow" }, h("span", { class: "flowmain" }, h("b", {}, r.name), h("span", { class: "flowsub" }, r.description || "Already connected")), h("span", { class: "chip on" }, "Connected"));
              const box = h("input", { type: "checkbox", checked: ui.gitPick.has(r.url), "aria-label": `Select ${r.name}` });
              box.addEventListener("change", () => ((box.checked ? ui.gitPick.add(r.url) : ui.gitPick.delete(r.url)), count()));
              return h("label", { class: "pickrow pickable" }, box, h("span", { class: "flowmain" }, h("b", {}, r.name, r.private ? h("span", { class: "chip", style: "margin-left: 8px" }, "Private") : null), h("span", { class: "flowsub" }, `${r.description ? `${r.description}, ` : ""}last changed ${shortWhen(r.pushedAt)}`)));
            })
          : h("p", { class: "note" }, "No repository matches."),
      );
    };
    const count = () => ((go.textContent = ui.gitPick.size ? `Copy here and connect ${ui.gitPick.size} selected` : "Select repositories to connect"), (go.disabled = !ui.gitPick.size));
    filter.addEventListener("input", () => ((ui.gitPickFilter = filter.value), draw()));
    go.addEventListener("click", () => {
      const urls = [...ui.gitPick];
      go.disabled = true;
      act(async () => {
        for (const [i, url] of urls.entries()) {
          go.textContent = `Copying ${i + 1} of ${urls.length}…`;
          await api("POST", "integrations/git/clone", { url });
          ui.gitPick.delete(url);
        }
        if (ui.githubPick?.account) ui.githubPick.repos = (await api("POST", "integrations/git/github-repos", { account: ui.githubPick.account })).repos;
      }).finally(count);
    });
    draw();
    count();
    return [h("div", { class: "row", style: "margin-top: 6px" }, h("div", { class: "label grow", style: "margin: 0" }, `Repositories of ${found.login} (${found.remote.length})`), filter), h("p", { class: "note small", style: "margin: 0" }, `Tick the ones you want. Each is copied into ${git.cloneFolder} and connected; nothing on GitHub changes.`), found.remote.length ? rows : h("p", { class: "note" }, "This account has no repositories that this sign-in can see."), found.remote.length ? h("div", {}, go) : null];
  };
  // What a search of this computer found, for the "On this computer" part of the page.
  const foundHere = auto?.local
    ? auto.local.length
      ? [
          h("div", { class: "row" }, h("div", { class: "label grow", style: "margin: 6px 0 0" }, `Found on this computer (${auto.local.length})`), auto.local.length > 1 ? h("button", { class: "plain link", onclick: () => act(async () => { for (const r of auto.local) await api("PUT", "settings", { project: { path: r.path } }); ui.gitAuto = await api("POST", "integrations/git/auto", { scan: true }); }) }, "Connect all") : null),
          h("div", { class: "pickrows" }, auto.local.map((r) => h("div", { class: "pickrow" }, h("span", { class: "flowmain" }, h("b", {}, r.name), h("span", { class: "flowsub" }, r.path)), h("button", { class: "primary", onclick: () => connectLocal(r) }, "Connect")))),
        ]
      : h("p", { class: "note" }, auto.error ?? "No repositories were found in the usual folders. Connect one by its folder below.")
    : null;
  if (!git.installed) {
    return [
      back,
      head,
      h("section", { class: "card isetup" }, h("h2", {}, "One thing to install first"), h("div", { class: "istep action" }, h("span", { class: "istepmark", "aria-hidden": "true" }, "!"), h("div", { class: "grow" }, h("b", {}, "Git is not on this computer yet"), h("p", { class: "note" }, "Press Install Git. macOS opens its own installer window: click Install there and wait a few minutes, then come back and press Check again."))), h("div", { class: "row" }, h("button", { class: "primary", onclick: (e) => ((e.target.disabled = true), attempt(async () => alert((await api("POST", "integrations/git/install")).message), col)) }, "Install Git"), h("button", { onclick: again }, "Check again"))),
    ];
  }

  // ----- repositories -----
  const folder = h("input", { placeholder: "A folder on this computer, e.g. /Users/you/Projects/my-app", "aria-label": "Folder of a repository" });
  const url = h("input", { placeholder: "https://github.com/your-name/your-repository", "aria-label": "Web address of a repository" });
  const cloneBtn = h("button", { class: "primary" }, "Copy it here and connect");
  const repoCard = (r) =>
    h(
      "div",
      { class: `card irepo ${r.found ? "" : "gone"}` },
      h("div", { class: "row" }, h("div", { class: "grow" }, h("b", {}, r.name), h("div", { class: "mono small muted" }, r.path)), r.found && state.project !== r.path ? h("button", { title: "New tasks will work on this repository", onclick: () => ((state.project = r.path), remember("talqava.project", r.path), loadCrew().then(() => (renderTop(), again()))) }, "Use for new tasks") : r.found ? h("span", { class: "chip on" }, "In use for new tasks") : null, h(
        "button",
        {
          class: "danger",
          onclick: () => {
            const copy = (git.copies ?? []).includes(r.path);
            if (!confirm(`Remove ${r.name} from Talqava?\n\nAgents stop working on it. ${copy ? "This is a copy the app made; you are asked next whether to delete it too." : "The folder and everything in it stay on your computer."}`)) return;
            const deleteCopy = copy && confirm(`Also delete the copy on this computer?\n\n${r.path}\n\nOK deletes those files (the repository on GitHub is not touched). Cancel keeps them.`);
            if (state.project === r.path) (state.project = ""), remember("talqava.project", "");
            act(async () => (await api("POST", "integrations/git/disconnect", { path: r.path, deleteCopy }), ui.gitAuto ? (ui.gitAuto = await api("POST", "integrations/git/auto")) : null));
          },
        },
        "Remove",
      )),
      r.found
        ? h(
            "div",
            { class: "ifacts" },
            h("div", {}, h("span", { class: "label" }, "Your branch"), h("span", {}, r.branch)),
            h("div", {}, h("span", { class: "label" }, "Last commit"), h("span", { title: r.lastCommit ? `${r.lastCommit.author}` : "" }, r.lastCommit ? `${r.lastCommit.subject.slice(0, 70)}, ${shortWhen(r.lastCommit.when)}` : "No commits yet")),
            h("div", {}, h("span", { class: "label" }, "Your unsaved changes"), h("span", { class: r.uncommitted ? "warn" : "" }, r.uncommitted ? `${r.uncommitted} file${r.uncommitted === 1 ? "" : "s"} not committed` : "None")),
            h("div", {}, h("span", { class: "label" }, "Hosted at"), h("span", {}, r.github ? `GitHub, ${r.github}` : r.remote || "This computer only")),
            h("div", {}, h("span", { class: "label" }, "Agent work"), h("span", {}, `${r.activeTasks} task${r.activeTasks === 1 ? "" : "s"} under way, ${r.taskBranches} task branch${r.taskBranches === 1 ? "" : "es"}`)),
          )
        : h("p", { class: "note" }, "This folder is no longer a git repository, or has been moved. Disconnect it, or put it back."),
      r.found && !r.lastCommit ? h("p", { class: "note small" }, "A repository needs at least one commit before an agent can work on it.") : null,
    );

  // ----- GitHub: sign in through the web, or with a token -----
  const openWeb = (address) => window.open(address, "_blank", "noopener");
  // Loads the accounts this sign-in can see (the person's own, and their companies) and one account's repositories.
  const loadAccount = async (account?) => {
    try {
      const listed = ui.githubPick?.accounts ? ui.githubPick : await api("POST", "integrations/git/github-accounts");
      const chosen = account ?? ui.githubPick?.account ?? listed.accounts[0].login;
      ui.githubPick = { login: listed.login, accounts: listed.accounts, account: chosen, repos: null, error: null };
      again();
      ui.githubPick.repos = (await api("POST", "integrations/git/github-repos", { account: chosen })).repos;
    } catch (err) {
      ui.githubPick = { ...(ui.githubPick ?? { accounts: [] }), repos: [], error: (err as Error).message };
    }
    again();
  };
  const afterGithub = async () => {
    ui.githubSignIn = null;
    ui.githubTokenFlow = false;
    ui.githubPick = null;
    state.config = await api("GET", "state");
    await loadAccount();
  };
  const startSignIn = async (btn) => {
    btn.disabled = true;
    try {
      ui.githubSignIn = await api("POST", "integrations/git/github-start");
      navigator.clipboard?.writeText(ui.githubSignIn.code).catch(() => {});
      openWeb(ui.githubSignIn.url);
      again();
    } catch (err) {
      ui.githubSignIn = { error: (err as Error).message };
      again();
    }
  };
  // While a sign-in is under way, ask GitHub every few seconds whether it has been approved.
  const waitForApproval = (status) => {
    const started = ui.githubSignIn;
    const tick = async () => {
      if (ui.githubSignIn !== started || state.view !== "integrations" || ui.integration !== "git") return;
      try {
        const r = await api("POST", "integrations/git/github-poll");
        if (r.done) return afterGithub();
        setTimeout(tick, (r.wait ?? started.interval ?? 5) * 1000);
      } catch (err) {
        ui.githubSignIn = { error: (err as Error).message };
        again();
      }
    };
    setTimeout(tick, (started.interval ?? 5) * 1000);
    status.textContent = "Waiting for you to approve on GitHub…";
  };
  const githubSection = () => {
    const signIn = ui.githubSignIn;
    const clientId = h("input", { placeholder: "Client ID, e.g. Ov23li…", value: git.github.clientId ?? "", autocomplete: "off", "aria-label": "GitHub app Client ID" });
    const oneClick = h(
      "details",
      { class: "card setup-once", open: ui.githubOnceOpen ? "" : null },
      h("summary", {}, h("b", {}, "One-click sign-in"), h("span", { class: `chip ${git.github.canSignIn ? "on" : ""}` }, git.github.canSignIn ? "Ready" : "Set up once")),
      h(
        "div",
        { class: "body" },
        h("p", { class: "note" }, "“Connect GitHub” signs people in on github.com with a short code, with no token to copy. GitHub requires an app to be registered for that, once, by whoever publishes this product. After that it works for everyone who uses it."),
        h("ol", { class: "isteps" }, h("li", {}, "On GitHub open Settings → Developer settings → OAuth Apps → New OAuth App."), h("li", {}, "Name it Talqava. For both web addresses use your website (they are not used by this kind of sign-in)."), h("li", {}, "Tick “Enable Device Flow”, then Register application."), h("li", {}, "Copy the Client ID shown on the app's page and paste it here. No secret is needed.")),
        h("form", { class: "row", onsubmit: (e) => (e.preventDefault(), (ui.githubOnceOpen = true), act(() => api("POST", "integrations/git/github-client", { clientId: clientId.value }))) }, clientId, h("button", { class: "primary" }, "Save Client ID"), h("button", { type: "button", class: "plain link", onclick: () => openWeb("https://github.com/settings/applications/new") }, "Open that page on GitHub")),
      ),
    );
    if (git.github.tokenSaved) {
      const pick = ui.githubPick;
      const other = h("input", { placeholder: "Company's name on GitHub, e.g. talqava", "aria-label": "Company's name on GitHub", autocomplete: "off" });
      return h(
        "section",
        { class: "isec" },
        h("h2", {}, "GitHub"),
        h(
          "div",
          { class: "card form" },
          h("div", { class: "row" }, h("b", { class: "grow" }, pick?.login ? `Connected as ${pick.login}` : "Connected to GitHub"), h("span", { class: "chip on" }, "Connected")),
          h("p", { class: "note small" }, "The sign-in is kept on this computer, is only ever sent to GitHub, and is never shown to an agent."),
          h("div", { class: "row" }, pick ? null : h("button", { class: "primary", onclick: (e) => ((e.target.disabled = true), (e.target.textContent = "Loading your accounts…"), loadAccount()) }, "Choose repositories"), testBtn, h("button", { type: "button", class: "plain danger", onclick: () => confirm("Disconnect GitHub?\n\nRepositories already connected stay connected. Agents can no longer read issues and pull requests, and you can connect a different account afterwards.") && act(async () => (await api("PUT", "settings", { secret: { name: "GITHUB_TOKEN", remove: true } }), (ui.githubPick = null))) }, "Disconnect GitHub"), tested),
          pick
            ? [
                h("div", { class: "label", style: "margin: 8px 0 0" }, "Whose repositories?"),
                h("div", { class: "pills", role: "group", "aria-label": "Account" }, pick.accounts.map((a) => h("button", { class: `mpill ${a.login === pick.account ? "on" : ""}`, "aria-pressed": String(a.login === pick.account), title: a.description, onclick: () => a.login !== pick.account && loadAccount(a.login) }, a.kind === "personal" ? `${a.login} (you)` : a.login)), pick.account && !pick.accounts.some((a) => a.login === pick.account) ? h("button", { class: "mpill on" }, pick.account) : null),
                pick.error ? h("div", { class: "banner error" }, pick.error) : pick.repos ? remotePicker({ login: pick.account, remote: pick.repos }) : h("p", { class: "note" }, "Loading repositories…"),
                h(
                  "details",
                  { class: "notlisted", open: ui.githubNotListed ? "" : null, ontoggle: (e) => (ui.githubNotListed = e.target.open) },
                  h("summary", {}, h("b", {}, "My company is not listed")),
                  h(
                    "div",
                    { class: "body" },
                    h("p", { class: "note" }, "GitHub only shows a company (an “organization”) to an app the company has allowed. Whoever connects decides this on GitHub, and a company owner may have to approve it once."),
                    h("ol", { class: "isteps" }, h("li", {}, "If you used Connect GitHub: on github.com open Settings → Applications → Authorized OAuth Apps → Talqava, and under Organization access press Grant (or Request) beside your company. ", h("button", { type: "button", class: "plain link", onclick: () => openWeb("https://github.com/settings/applications") }, "Open that page")), h("li", {}, "If you used a token and your company uses single sign-on: on the tokens page press Configure SSO beside the token and authorize it for your company. ", h("button", { type: "button", class: "plain link", onclick: () => openWeb("https://github.com/settings/tokens") }, "Open that page")), h("li", {}, "Then press Refresh here, or type the company's GitHub name below to look at it directly.")),
                    h("form", { class: "row", onsubmit: (e) => (e.preventDefault(), other.value.trim() ? loadAccount(other.value.trim().replace(/^@|^https:\/\/github\.com\//, "").replace(/\/.*$/, "")) : other.focus()) }, other, h("button", {}, "Show its repositories"), h("button", { type: "button", class: "plain link", onclick: () => ((ui.githubPick = null), loadAccount()) }, "Refresh the list of accounts")),
                  ),
                ),
              ]
            : null,
        ),
        oneClick,
      );
    }
    const connect = h("button", { class: "primary big" }, "Connect GitHub");
    connect.addEventListener("click", () => (git.github.canSignIn ? startSignIn(connect) : ((ui.githubTokenFlow = true), again())));
    const status = h("span", { class: "note" });
    if (signIn?.code) waitForApproval(status);
    return h(
      "section",
      { class: "isec" },
      h("h2", {}, "GitHub"),
      h(
        "div",
        { class: "card form" },
        h("div", { class: "row" }, h("b", { class: "grow" }, "Connect your GitHub account"), h("span", { class: "chip" }, "Not connected")),
        h("p", { class: "note" }, "Sign in on github.com in your browser, then choose which of your repositories to bring in. Your password is never typed into this app."),
        signIn?.code
          ? h(
              "div",
              { class: "signin" },
              h("div", { class: "label" }, "Type this code on GitHub"),
              h("div", { class: "signcode", "aria-live": "polite" }, signIn.code),
              h("div", { class: "row" }, h("button", { class: "primary", onclick: () => (navigator.clipboard?.writeText(signIn.code).catch(() => {}), openWeb(signIn.url)) }, "Copy the code and open GitHub"), h("button", { class: "plain", onclick: () => ((ui.githubSignIn = null), again()) }, "Cancel")),
              h("ol", { class: "isteps" }, h("li", {}, "GitHub opens in your browser. Sign in if it asks."), h("li", {}, "Paste or type the code above and press Continue."), h("li", {}, "Press Authorize. This page carries on by itself.")),
              status,
            )
          : h("div", { class: "row" }, connect, h("button", { type: "button", class: "plain link", onclick: () => openWeb("https://github.com/signup") }, "No GitHub account? Create one free, then come back and press Connect GitHub")),
        signIn?.error ? h("div", { class: "banner error" }, signIn.error) : null,
        ui.githubTokenFlow || signIn?.error
          ? h(
              "form",
              { class: "tokenflow", onsubmit: (e) => (e.preventDefault(), token.value.trim() ? act(async () => (await api("PUT", "settings", { secret: { name: "GITHUB_TOKEN", value: token.value.trim(), host: "api.github.com" } }), await afterGithub())) : token.focus()) },
              h("div", { class: "label" }, "Connect with an access token"),
              h("ol", { class: "isteps" }, h("li", {}, h("button", { type: "button", class: "plain link", onclick: () => openWeb("https://github.com/settings/tokens/new?description=Talqava%20Agents&scopes=repo,read:org,read:user") }, "Open GitHub's token page"), " in your browser. Sign in, or create a free account, if it asks."), h("li", {}, "The name and permissions are already filled in. Scroll down and press Generate token."), h("li", {}, "Copy the token GitHub shows (it starts with ghp_) and paste it here.")),
              h("div", { class: "row" }, token, h("button", { class: "primary" }, "Connect")),
            )
          : null,
      ),
      oneClick,
    );
  };

  // ----- GitHub token field and test -----
  const token = h("input", { type: "password", autocomplete: "off", placeholder: git.github.tokenSaved ? "A token is saved. Paste a new one to replace it." : "Paste a GitHub token (starts with ghp_ or github_pat_)", "aria-label": "GitHub token" });
  const tested = h("span", { class: "note small" });
  const testBtn = h("button", { type: "button", onclick: async () => {
    tested.textContent = "Checking…";
    try {
      tested.textContent = `✓ GitHub accepted it: signed in as ${(await api("POST", "integrations/git/test-github")).login}.`;
    } catch (err) {
      tested.textContent = `✕ ${(err as Error).message}`;
    }
  } }, "Test");

  const connected = git.github.tokenSaved;
  const hasRepo = git.repos.some((r) => r.found);
  return [
    back,
    head,
    h(
      "section",
      { class: "card isetup" },
      h("h2", {}, "Three steps"),
      step(connected, "1. Connect GitHub", h("p", { class: "note" }, connected ? "Done. You are signed in." : "Sign in on github.com in your browser. Start below.")),
      step(hasRepo, "2. Choose your repositories", h("p", { class: "note" }, hasRepo ? `${git.repos.filter((r) => r.found).length} connected. Add or remove any time.` : connected ? "Pick your account or your company below, and tick the ones you want." : "After you connect, you pick which ones to bring in: your own, or your company's.")),
      step(hasRepo, "3. Give an agent a task on it", h("p", { class: "note" }, "Choose the repository at the top of the Agents page and assign a task. You review every change before it is kept.")),
    ),
    githubSection(),
    h("section", { class: "isec" }, h("h2", {}, `Connected repositories${git.repos.length ? ` (${git.repos.length})` : ""}`), git.repos.length ? git.repos.map(repoCard) : h("p", { class: "note" }, "None yet. Connect GitHub above and choose the ones you want.")),
    h(
      "details",
      { class: "card onthis", open: ui.gitLocalOpen || auto?.local ? "" : null, ontoggle: (e) => (ui.gitLocalOpen = e.target.open) },
      h("summary", {}, h("b", {}, "Already have a repository on this computer?"), h("span", { class: "note small" }, "Optional")),
      h(
        "div",
        { class: "body" },
        h("p", { class: "note" }, "If the code is already in a folder on this computer, you can connect that folder instead of copying it from GitHub. Nothing on this computer is looked at until you press Search."),
        h("div", {}, searchBtn),
        foundHere,
        h(
          "div",
          { class: "iadd" },
        h("form", { class: "card form", onsubmit: (e) => (e.preventDefault(), act(() => api("PUT", "settings", { project: { path: folder.value.trim() } }))) }, h("b", {}, "Connect a folder by its location"), h("p", { class: "note small" }, "Type where it is. Nothing is copied or moved."), folder, h("div", {}, h("button", { class: "primary" }, "Connect"))),
        h(
          "form",
          {
            class: "card form",
            onsubmit: (e) => {
              e.preventDefault();
              cloneBtn.disabled = true;
              cloneBtn.textContent = "Copying…";
              act(() => api("POST", "integrations/git/clone", { url: url.value.trim() })).finally?.(() => ((cloneBtn.disabled = false), (cloneBtn.textContent = "Copy it here and connect")));
            },
          },
          h("b", {}, "Copy one from a web address"),
          h("p", { class: "note small" }, `Paste its address from GitHub or another host. A copy is made in ${git.cloneFolder}. A private repository needs this computer to be signed in to that host already.`),
          url,
          h("div", {}, cloneBtn),
        ),
        ),
        h("p", { class: "note small" }, `Git ${git.version} is installed. ${git.identity.name ? `Changes you keep are recorded as ${git.identity.name}${git.identity.email ? ` <${git.identity.email}>` : ""}.` : "Git has no name for you yet; connecting GitHub sets it from your account."}`),
      ),
    ),
    h(
      "section",
      { class: "isec" },
      h("h2", {}, "What agents can and cannot do"),
      h(
        "div",
        { class: "willrow" },
        h("div", { class: "willbox will" }, h("div", { class: "label" }, "✓ With this integration"), h("ul", {}, ...["Work on a repository in a branch and working copy made for that one task", "Read the code and its history, and run the project's tests", "Show you every change, file by file, before anything is kept", "Read GitHub issues and pull requests when a token is saved"].map((x) => h("li", {}, x)))),
        h("div", { class: "willbox wont" }, h("div", { class: "label" }, "✕ Never"), h("ul", {}, ...["Touch your own branches or your unsaved changes", "Commit to your branch: keeping a task makes one commit on the task's own branch", "Push, merge or deploy: those stay with you", "See your GitHub token"].map((x) => h("li", {}, x)))),
      ),
      h("p", { class: "note" }, git.coders.length ? `Agents that can change files, and so get a branch of their own: ${git.coders.map((b) => b.name).join(", ")}. Others can read a repository but not change it.` : "No agent on your team can change files yet. Add one from the marketplace, such as a developer."),
      h("p", { class: "note" }, "To use it: connect a repository, choose it in the Repository box at the top of the Agents page, then assign a task. When the task stops, its page shows the changes with Keep the changes and Undo."),
    ),
    git.repos.length || git.github.tokenSaved
      ? h(
          "section",
          { class: "card removeint" },
          h("div", { class: "grow" }, h("b", {}, "Remove this integration"), h("p", { class: "note" }, `Disconnects ${git.repos.length ? `all ${git.repos.length} repositor${git.repos.length === 1 ? "y" : "ies"}` : "everything"} and forgets the GitHub sign-in. Folders on your computer and everything on GitHub are left as they are. You can set it up again at any time.`)),
          h(
            "button",
            {
              class: "danger",
              onclick: () => {
                if (!confirm(`Remove the Git integration?\n\n${git.repos.length} repositor${git.repos.length === 1 ? "y is" : "ies are"} disconnected and the GitHub sign-in is forgotten. Nothing on GitHub changes.`)) return;
                const deleteCopies = (git.copies ?? []).length > 0 && confirm(`Also delete the ${git.copies.length} cop${git.copies.length === 1 ? "y" : "ies"} this app made on this computer?\n\n${git.copies.join("\n")}\n\nOK deletes those files. Cancel keeps them. Folders you connected yourself are never deleted.`);
                state.project = "";
                remember("talqava.project", "");
                ui.gitAuto = null;
                ui.githubPick = null;
                ui.githubSignIn = null;
                act(() => api("POST", "integrations/git/remove", { deleteCopies }));
              },
            },
            "Remove integration",
          ),
        )
      : null,
  ];
}
