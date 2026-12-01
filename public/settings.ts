// Settings: the assistant, limits, what you use, Labs, and about.
//
// A screen in a file of its own. It takes the page's building blocks from app.ts, which shows this screen in turn;
// nothing here runs until the page has started.
import { LABS, api, applyAccent, attempt, boot, currentAccent, fill, go, h, lab, needsKey, page, renderAreaTabs, renderSide, renderTop, state, swatches, toast, ui } from "/app.js";

import { usesCard } from "/tasks.js";

import { showLegal } from "/workspace.js";

import { accountSection } from "/account.js";
import { sharingSection } from "/sharing.js";

import { shortWhen, when } from "/words.js";

/**
 * AI models: every AI service Talqava can use, in one place. Pick a service, paste its key,
 * and Talqava checks it and finds the service's models. Connected services can be used by
 * the whole team or one agent, and backups take over when a service is down.
 */
export function aiModelsSection(col) {
  const box = h("div", { class: "aimodels" }, h("p", { class: "note" }, "Loading the AI services…"));
  col.append(box);
  let g: any = null;
  const refresh = async () => {
    g = await api("GET", "gateway").catch(() => null);
    state.config = await api("GET", "state").catch(() => state.config);
    if (box.isConnected) draw();
  };
  const short = (url) => (url ? url.replace(/^https?:\/\//, "").replace(/\/v1$/, "") : "");
  const keyLink = (s) => (s.keyUrl ? h("a", { href: s.keyUrl, target: "_blank", rel: "noopener" }, s.keyUrl.replace(/^https:\/\//, "")) : null);
  const modelName = (ref) => {
    const at = ref.indexOf("/");
    const p = g?.connected.find((c) => c.id === ref.slice(0, at));
    return `${ref.slice(at + 1)}${p ? `, ${p.name}` : ""}`;
  };

  const draw = () => {
    if (!g) return fill(box, h("p", { class: "note" }, "The list of AI services could not be loaded."));
    const live = g.connected.filter((c) => !c.standard);
    const connectedIds = new Set<any>(live.map((c) => c.service));
    const findButton = h("button", { class: "small" }, "Find models on this computer");
    findButton.addEventListener("click", () =>
      attempt(async () => {
        findButton.disabled = true;
        findButton.textContent = "Looking…";
        const { found } = await api("POST", "gateway/find-local");
        toast(found.length ? `Connected ${found.map((f) => `${f.name} (${f.models} model${f.models === 1 ? "" : "s"})`).join(", ")}.` : "No model runner is running on this computer. Install Ollama or LM Studio, download a model, then look again.");
        await refresh();
      }, col).finally(() => ((findButton.disabled = false), (findButton.textContent = "Find models on this computer"))),
    );

    fill(
      box,
      // What is connected now.
      h(
        "div",
        { class: "aiconnected" },
        live.length
          ? live.map((c) =>
              h(
                "div",
                { class: "aiconn" },
                h(
                  "div",
                  { class: "grow" },
                  h("div", { class: "row" }, serviceTile(c.name), h("strong", {}, c.name), c.inUse ? h("span", { class: "tag ok" }, "Your team's model") : null),
                  // A model program on this computer is checked now: it may have been closed, or have no models yet.
                  c.live
                    ? h(
                        "div",
                        { class: `note small ${c.live.running && c.live.models ? "" : "warnline"}` },
                        !c.live.running ? `Not running right now. Start ${c.name} to use it.` : c.live.models ? `Running, ${c.live.models} model${c.live.models === 1 ? "" : "s"} on this computer` : `Running, but no models downloaded yet. Download one in ${c.name}, then press Models.`,
                      )
                    : c.health && !c.health.ok
                      ? h("div", { class: "note small warnline" }, `Not working: ${c.health.problem}`)
                      : h("div", { class: "note small" }, [c.address ? short(c.address) : "Connected with your key", c.keys > 1 ? `${c.keys} keys, taking turns` : null, c.health?.ok ? `working, checked ${shortWhen(new Date(c.health.checkedAt).toISOString())}` : null].filter(Boolean).join(", ")),
                ),
                h("button", { class: "small", onclick: () => modelsDialog(c) }, "Models"),
                // More keys for the same service spread the work and keep going when one reaches its rate limit.
                c.hasKey && !c.local && c.service !== "vertex" && c.service !== "anthropic"
                  ? h("button", { class: "small plain", title: "Work is spread across the keys, and when one reaches its rate limit the others keep going.", onclick: () => {
                      const key = prompt(`Paste another ${c.name} key.\n\nWork is spread across the keys, and when one reaches its rate limit the others keep going.`);
                      if (key && key.trim()) attempt(async () => (await api("POST", `gateway/${encodeURIComponent(c.id)}/keys`, { key: key.trim() }), toast(`${c.name} now has another key.`), refresh()), col);
                    } }, "+ Key")
                  : null,
                h("button", { class: "small plain danger", onclick: () => confirm(`Disconnect ${c.name}?\n\nIts key is forgotten on this computer.${c.inUse ? " Your team goes back to Claude." : ""}`) && attempt(async () => (await api("DELETE", `gateway/${encodeURIComponent(c.id)}`), refresh()), col) }, "Disconnect"),
              ),
            )
          : h("p", { class: "banner" }, "No AI service is connected yet. Choose one below: Anthropic (Claude) is the standard, or find free models on this computer."),
      ),
      // Backups, once there is something to choose from.
      live.length ? backupsBox(live) : null,
      // Every service, by group.
      Object.entries(g.groups).map(([group, title]) =>
        h(
          "div",
          { class: "aigroup" },
          h("div", { class: "row" }, h("h4", { class: "grow" }, title), group === "local" ? findButton : null),
          h(
            "div",
            { class: "aigrid" },
            g.services
              .filter((s) => s.group === group)
              .map((s) => {
                const on = connectedIds.has(s.id) && s.id !== "custom";
                return h(
                  "div",
                  { class: `aicard${on ? " on" : ""}` },
                  h("div", { class: "aicardhead" }, serviceTile(s.name), h("strong", { class: "grow" }, s.name), on ? h("span", { class: "tag ok" }, "Connected") : null),
                  h("p", { class: "note small" }, s.about),
                  h(
                    "div",
                    { class: "row" },
                    s.ownSetup === "openrouter"
                      ? h("button", { class: on ? "small" : "small primary", onclick: () => ((ui.integration = "openrouter"), go("integrations")) }, on ? "Manage" : "Set up")
                      : h("button", { class: on ? "small" : "small primary", onclick: () => connectDialog(s) }, on ? "Change key" : "Connect"),
                  ),
                );
              }),
          ),
        ),
      ),
    );
  };

  const backupsBox = (live) => {
    const options: any[] = [];
    const list = g.backups.slice();
    const wrap = h("div", { class: "aibackups card" });
    const save = (next) => attempt(async () => (await api("PUT", "gateway/backups", { backups: next }), refresh()), col);
    const pick = h("select", { "aria-label": "Add a backup model" }, h("option", { value: "" }, "Add a backup model…"));
    // The models of every connected service that can use tools are offered.
    Promise.all(live.map((c) => api("GET", `providers/${encodeURIComponent(c.id)}/models`).then((r) => ({ c, r })).catch(() => null))).then((rows) => {
      for (const row of rows.filter(Boolean)) {
        const ok = (row.r.details ?? []).filter((m) => m.tools !== false).slice(0, 60);
        if (!ok.length) continue;
        pick.append(h("optgroup", { label: row.c.name }, ok.map((m) => h("option", { value: `${row.c.id}/${m.id}`, disabled: list.includes(`${row.c.id}/${m.id}`) || `${row.c.id}/${m.id}` === g.model }, m.id))));
        options.push(row);
      }
    });
    pick.addEventListener("change", () => pick.value && save([...list, pick.value]));
    return fill(
      wrap,
      h("strong", {}, "Backup models"),
      h("p", { class: "note small" }, `If ${modelName(g.model)} cannot answer (its service is down, busy or out of credit), the first backup answers instead, then the next. Each switch is noted in the activity log.`),
      list.length
        ? h(
            "ol",
            { class: "aibackuplist" },
            list.map((ref, i) =>
              h(
                "li",
                {},
                h("span", { class: "grow" }, modelName(ref)),
                i > 0 ? h("button", { class: "plain small", "aria-label": "Move up", onclick: () => save([...list.slice(0, i - 1), ref, list[i - 1], ...list.slice(i + 1)]) }, "↑") : null,
                h("button", { class: "plain small danger", onclick: () => save(list.filter((r) => r !== ref)) }, "Remove"),
              ),
            ),
          )
        : h("p", { class: "note small" }, "No backups yet."),
      list.length < 4 ? pick : null,
    );
  };

  const connectDialog = (s) => {
    // Google Vertex AI takes the service account's key file, not a pasted key: the file is read here and sent as text.
    const keyFile = s.id === "vertex" ? h("input", { type: "file", accept: ".json,application/json", "aria-label": "Service account key file (.json)" }) : null;
    const key = keyFile ? { value: "" } : s.needsKey || s.id === "custom" || s.id === "litellm" ? h("input", { type: "password", autocomplete: "off", placeholder: s.keyPrefix ? `${s.keyPrefix}…` : s.needsKey ? "Paste the key" : "Key, if it needs one", "aria-label": "Key" }) : null;
    keyFile?.addEventListener("change", async () => (key.value = keyFile.files?.[0] ? await keyFile.files[0].text() : ""));
    const address = s.addressHint ? h("input", { placeholder: s.addressHint, "aria-label": "Address" }) : null;
    const name = s.id === "custom" ? h("input", { placeholder: "Its name, e.g. Portkey", "aria-label": "Name", maxlength: 60 }) : null;
    const status = h("p", { class: "note", role: "status" });
    const go = h("button", { class: "primary" }, "Connect");
    const close = () => (dialog.close(), dialog.remove());
    const form = h(
      "form",
      {
        class: "form",
        onsubmit: async (e) => {
          e.preventDefault();
          go.disabled = true;
          status.textContent = `Checking with ${s.name}…`;
          try {
            const r = await api("POST", `gateway/${encodeURIComponent(s.id)}/connect`, { key: key?.value, address: address?.value, name: name?.value });
            close();
            toast(r.models ? `${s.name} is connected: ${r.models} model${r.models === 1 ? "" : "s"} ready.` : `${s.name} is connected. ${r.note ?? ""}`);
            await refresh();
            const c = g?.connected.find((x) => x.id === r.provider);
            if (c) modelsDialog(c);
          } catch (err) {
            status.textContent = (err as Error).message;
            status.className = "note bad";
            go.disabled = false;
          }
        },
      },
      h("p", { class: "note" }, s.about),
      s.group === "local"
        ? h("p", { class: "note small" }, `Start ${s.name} on this computer, then press Connect. `, s.keyUrl ? ["Don't have it? Get it at ", keyLink(s), "."] : null)
        : s.keyUrl
          ? h("p", { class: "note small" }, "Get a key at ", keyLink(s), ", then paste it here. It is kept on this computer and sent only to ", s.name, ".")
          : null,
      name,
      address,
      keyFile ? h("label", {}, "Service account key file (.json)", keyFile) : key,
      keyFile ? h("p", { class: "note small" }, "In Google Cloud: IAM → Service accounts → choose or create one with the Vertex AI User role → Keys → Add key → JSON. The file is kept on this computer; only a signed sign-in request goes to Google.") : null,
      status,
      h("div", { class: "row" }, h("button", { type: "button", class: "plain", onclick: close }, "Cancel"), go),
    );
    const dialog = h("dialog", { class: "needs aidialog" }, h("h2", {}, `Connect ${s.name}`), form);
    dialog.addEventListener("cancel", () => dialog.remove());
    document.body.append(dialog);
    dialog.showModal();
    (name ?? address ?? key)?.focus();
  };

  const modelsDialog = async (c) => {
    const list = h("div", { class: "aimodellist" }, h("p", { class: "note" }, "Loading its models…"));
    const filter = h("input", { placeholder: "Find a model", "aria-label": "Find a model" });
    const typed = h("input", { placeholder: "Or type a model's name", "aria-label": "Model name" });
    const close = () => (dialog.close(), dialog.remove());
    const use = (id) =>
      attempt(async () => {
        state.config = await api("PUT", "settings", { model: `${c.id}/${id}` });
        close();
        toast(`Your team now uses ${id}. Agents you gave a model of their own keep theirs.`);
        await refresh();
        settingsView();
      }, col);
    const dialog = h(
      "dialog",
      { class: "needs aidialog wide" },
      h("div", { class: "row" }, h("h2", { class: "grow" }, `${c.name}: models`), h("button", { class: "plain small", "aria-label": "Close", onclick: close }, "✕")),
      h("p", { class: "note small" }, "Models that can use tools work for agents; they are listed first. Prices are per million words-pieces (tokens) going in and out, from the service's list prices."),
      filter,
      list,
      h("form", { class: "row", onsubmit: (e) => (e.preventDefault(), typed.value.trim() && use(typed.value.trim())) }, typed, h("button", { class: "small" }, "Use this")),
    );
    dialog.addEventListener("cancel", () => dialog.remove());
    document.body.append(dialog);
    dialog.showModal();
    const r = await api("GET", `providers/${encodeURIComponent(c.id)}/models`).catch((err) => ({ details: [], note: err.message }));
    const money = (n) => (n === 0 ? "free" : `$${n < 1 ? n.toFixed(2) : n.toFixed(n < 10 ? 2 : 0)}`);
    const show = () => {
      const q = filter.value.trim().toLowerCase();
      const rows = (r.details ?? []).filter((m) => !q || m.id.toLowerCase().includes(q)).slice(0, 200);
      fill(
        list,
        r.note ? h("p", { class: "note" }, r.note) : null,
        rows.length
          ? rows.map((m) =>
              h(
                "div",
                { class: "aimodel" },
                h(
                  "div",
                  { class: "grow" },
                  h("code", {}, m.id),
                  h(
                    "div",
                    { class: "note small" },
                    [m.tools === true ? "Works for agents" : m.tools === false ? "Cannot use tools" : "Not known if it can use tools", m.contextTokens ? `holds ${Math.round(m.contextTokens / 1000)}k tokens` : null, m.memory ? `${(m.memory.bytes / 1024 ** 3).toFixed(1)} GB` : null, m.prices ? (m.prices.input === 0 && m.prices.output === 0 ? "free" : `${money(m.prices.input)} in, ${money(m.prices.output)} out`) : null].filter(Boolean).join(", "),
                  ),
                  m.memory?.fit === "too-big" ? h("div", { class: "note small bad" }, "Too big for this computer's memory: it would be very slow or not run. Choose a smaller one.") : m.memory?.fit === "tight" ? h("div", { class: "note small warn" }, "Only just fits in this computer's memory: close other apps while it works.") : null,
                ),
                g.model === `${c.id}/${m.id}`
                  ? h("span", { class: "tag ok" }, "In use")
                  : h("button", { class: "small", onclick: () => (m.memory?.fit !== "too-big" || confirm(`${m.id} is too big for this computer's memory, so it would be very slow or not run at all.\n\nUse it anyway?`)) && use(m.id) }, "Use for my team"),
              ),
            )
          : r.note
            ? null
            : h("p", { class: "note" }, q ? "No model matches." : "It lists no models. Type the model's name below."),
      );
    };
    filter.addEventListener("input", show);
    show();
  };

  refresh();
}

/** The palettes in palettes.css: id, name, and the page ground in light and in dark (for the chip's two-tone dot). */
const PALETTES: [string, string, string, string][] = [
  ["talqava", "Talqava", "#f7f9f8", "#0a0a0a"],
  ["slate", "Slate", "#f3f5f9", "#131519"],
  ["paper", "Paper", "#f3f1ec", "#161513"],
  ["graphite", "Graphite", "#ffffff", "#000000"],
];
const SETTINGS_TABS: [string, string][] = [["general", "General"], ["agents", "How agents work"], ["more", "More"]];
/** How carefully agents think, by the names an owner would use. */
const EFFORT_WORDS: Record<string, [string, string]> = {
  low: ["Quick", "Cheapest. Good for simple, everyday work."],
  medium: ["Balanced", "What most work needs."],
  high: ["Thorough", "Thinks longer and costs more. For work that has to be right."],
  xhigh: ["Most thorough", "The longest thinking and the highest cost. For hard problems."],
};

/**
 * Settings, in three short tabs: how Talqava looks and what the assistant is called; how agents work, as questions
 * answered by picking a sentence; and the rest. Every choice saves as it is made. Spending limits, approvals and
 * privacy are on Security, the one place for each, and linked from here.
 */
export function settingsView() {
  const c = state.config;
  const col = page("Settings", "");
  col.querySelector("p.lead, p.note")?.remove();
  if (!SETTINGS_TABS.some(([id]) => id === ui.settingsTab)) ui.settingsTab = "general";
  const set = (patch: Record<string, unknown>, said = "Saved.") =>
    attempt(async () => {
      state.config = await api("PUT", "settings", patch);
      document.title = "Talqava Office";
      renderSide();
      toast(said);
      settingsView();
    }, col);
  const line = (title: string, about: string, control: Node | null) => h("div", { class: "secline" }, h("div", { class: "seclinewords" }, h("b", {}, title), about ? h("span", { class: "note" }, about) : null), control);
  /** A question answered by picking one sentence. */
  const choose = (title: string, options: [string, string, string][], current: string, pick: (value: string) => void) =>
    h(
      "div",
      { class: "card pickcard" },
      h("b", {}, title),
      options.map(([value, label, about]) => h("label", { class: `pickone ${value === current ? "on" : ""}` }, h("input", { type: "radio", name: `pick-${title}`, checked: value === current, onchange: () => pick(value) }), h("span", {}, h("b", {}, label), h("span", { class: "note small" }, about)))),
    );
  const toggle = (on: boolean, label: string, flip: (next: boolean) => void) => h("button", { class: `autotoggle ${on ? "on" : ""}`, role: "switch", "aria-checked": String(on), "aria-label": label, onclick: () => flip(!on) });

  const bar = h("div", { class: "row wrap simplechips", role: "tablist", "aria-label": "Parts of Settings" }, SETTINGS_TABS.map(([id, label]) => h("button", { class: `chip ${ui.settingsTab === id ? "on" : ""}`, role: "tab", "aria-selected": String(ui.settingsTab === id), onclick: () => ((ui.settingsTab = id), settingsView()) }, label)));
  col.append(bar);
  if (needsKey(c)) col.append(h("div", { class: "banner" }, "To get started, connect an AI model: ", h("button", { class: "plain link", onclick: () => ((ui.integration = "ai-models"), go("integrations")) }, "open Connections"), "."));

  if (ui.settingsTab === "general") {
    const themeRow = h("div", { class: "row wrap simplechips", role: "radiogroup", "aria-label": "Light or dark" });
    const drawTheme = () =>
      fill(
        themeRow,
        [["light", "Light"], ["dark", "Dark"], ["system", "Match my computer"]].map(([id, label]) => {
          const on = (window.talqavaTheme?.choice ?? "light") === id;
          return h("button", { class: `chip ${on ? "on" : ""}`, role: "radio", "aria-checked": String(on), onclick: () => (window.talqavaTheme?.set(id), drawTheme()) }, label);
        }),
      );
    drawTheme();
    // The palette of greys under the light or dark look; each chip shows its day and night grounds.
    const paletteRow = h("div", { class: "row wrap simplechips", role: "radiogroup", "aria-label": "Palette" });
    const drawPalette = () =>
      fill(
        paletteRow,
        PALETTES.map(([id, label, day, night]) => {
          const on = (window.talqavaTheme?.palette ?? "talqava") === id;
          return h("button", { class: `chip palettechip ${on ? "on" : ""}`, role: "radio", "aria-checked": String(on), onclick: () => (window.talqavaTheme?.setPalette(id), drawPalette()) }, h("span", { class: "palettedot", style: `--day: ${day}; --night: ${night}`, "aria-hidden": "true" }), label);
        }),
      );
    drawPalette();
    // The accent is a per-person choice, kept in this browser, so it changes at once.
    const accentRow = h("div", { class: "setaccent" });
    const drawAccent = () => fill(accentRow, swatches(currentAccent(), (name) => (applyAccent(name), drawAccent()), "Accent colour"));
    drawAccent();
    const name = h("input", { value: c.agentName, maxlength: 40, class: "setname", "aria-label": "What your assistant is called" });
    name.addEventListener("change", () => name.value.trim() && name.value.trim() !== c.agentName && set({ agentName: name.value.trim() }, `Your assistant is now called ${name.value.trim()}.`));
    const provider = c.providers.find((p) => p.id === c.model.slice(0, c.model.indexOf("/")))?.name ?? "";
    // Checking the model: three short tests of whether it can do an agent's work.
    const checkBox = h("div", { class: "setcheck" });
    const showCheck = (result) => {
      if (!result) return fill(checkBox);
      const mark = (ok, label) => h("span", { class: ok ? "state ok" : "state bad" }, `${ok ? "✓" : "✗"} ${label}  `);
      fill(checkBox, h("div", { class: "note small" }, `Checked ${when(result.checkedAt)}: `, mark(result.instructions, "follows instructions"), mark(result.tools, "uses tools"), mark(result.multiStep, "chains steps"), ` Good for: ${result.recommended.join(", ")}.`));
    };
    showCheck(c.modelChecks?.[c.model]);
    const checkButton = h("button", { type: "button", class: "plain small" }, "Check this model");
    checkButton.addEventListener("click", () =>
      attempt(async () => {
        checkButton.disabled = true;
        checkButton.textContent = "Checking…";
        try {
          showCheck(await api("POST", "model-check", { model: c.model }));
          state.config = await api("GET", "state");
        } finally {
          checkButton.disabled = false;
          checkButton.textContent = "Check this model";
        }
      }, col),
    );
    col.append(
      h("h2", { class: "simplelabel" }, "How Talqava looks"),
      h("div", { class: "simplecard" }, line("Light or dark", "Light is how Talqava starts.", themeRow), line("Palette", "The greys behind everything: Talqava's own, cool Slate, warm Paper, or high-contrast Graphite.", paletteRow), line("Accent colour", "The colour of buttons and highlights.", accentRow)),
      h("h2", { class: "simplelabel" }, "Your assistant"),
      h(
        "div",
        { class: "simplecard" },
        line("What it is called", "The name it answers to on Home.", name),
        line("The AI model your team uses", `${c.model.slice(c.model.indexOf("/") + 1)}${provider ? `, ${provider}` : ""}.`, h("span", { class: "row" }, checkButton, h("button", { class: "small", onclick: () => ((ui.integration = "ai-models"), go("integrations")) }, "Change in Connections"))),
      ),
      checkBox,
      h("h2", { class: "simplelabel" }, "Talqava account (optional)"),
      accountSection(),
      h("h2", { class: "simplelabel" }, "Work together"),
      sharingSection(),
      h("h2", { class: "simplelabel" }, "Kept somewhere else"),
      h("div", { class: "simplecard" }, line("Spending limits, approvals and privacy", "One place for each, so there is never a second setting that disagrees.", h("button", { class: "small", onclick: () => ((ui.securityTab = "agents"), go("security")) }, "Open Security"))),
    );
    return;
  }

  if (ui.settingsTab === "agents") {
    const efforts: [string, string, string][] = c.efforts.map((e) => [e, EFFORT_WORDS[e]?.[0] ?? e, EFFORT_WORDS[e]?.[1] ?? ""]);
    col.append(
      h(
        "div",
        { class: "pickgrid" },
        choose("Before a task starts", [["on", "Check that nothing is missing", "It asks you first instead of guessing. Costs a fraction of a cent."], ["off", "Just start", "Faster, but it may spend on a task it cannot finish."]], c.checkFirst === false ? "off" : "on", (v) => set({ checkFirst: v === "on" })),
        choose("How carefully agents think", efforts, c.effort, (v) => set({ effort: v })),
        choose("For bigger tasks", [["leads", "Show me a plan for work I give a lead", "You approve a short plan before a lead's team begins."], ["all", "Show me a plan for every task", "Every task waits for your yes to its plan."], ["never", "Go ahead without a plan", "The agent decides how to do it."]], c.planFirst ?? "leads", (v) => set({ planFirst: v })),
        choose("When a task gets stuck", [["on", "Try once more with a stronger model", "Then stop and tell you. Costs a little more for that one try."], ["off", "Stop and tell me", "Nothing more is spent."]], c.moveUp === false ? "off" : "on", (v) => set({ moveUp: v === "on" })),
        choose("Saving money on simple steps", [["off", "Every agent uses my model", "The same quality everywhere."], ["balanced", "Match the model to the work", "Leads keep your model; easier parts use a cheaper one."], ["cheapest", "Cheaper models wherever they can do it", "The lowest cost; some answers may be weaker."]], c.savings ?? "off", (v) => set({ savings: v })),
      ),
      h("div", { class: "simplecard" }, line("A daily note from each lead", "One message a day in your Inbox on what their team did. It is built from your tasks, so it costs nothing.", toggle(c.checkIn !== false, "A daily note from each lead", (next) => set({ checkIn: next })))),
    );
    return;
  }

  // More: what is rarely touched.
  const steps = h("input", { type: "number", min: 1, max: 500, step: 1, value: c.budget?.steps ?? 40, class: "seclimit", "aria-label": "Steps in one run" });
  steps.addEventListener("change", () => Number(steps.value) >= 1 && set({ budget: { ...c.budget, steps: Number(steps.value) } }, `One run stops after ${Number(steps.value)} steps.`));
  const legal = h("div", { class: "legallinks" });
  api("GET", "legal").then((docs) => legal.isConnected && fill(legal, docs.map((d) => h("button", { class: "small", onclick: () => showLegal(d.id) }, d.title)))).catch(() => {});
  col.append(
    h("h2", { class: "simplelabel" }, "A hard stop"),
    h("div", { class: "simplecard" }, line("Steps in one run", "The most times an agent may turn to the AI model in one run before it stops and asks to continue. 40 suits most work.", steps)),
    h("h2", { class: "simplelabel" }, "What you use"),
    usesCard(),
    h("h2", { class: "simplelabel" }, "Labs"),
    h("p", { class: "note" }, "Talqava Office is your AI team: asking, tasks, approvals and connections. These parts are outside that, and are set aside until each has an app of its own. Switch one on to show it here meanwhile. Nothing is deleted when one is off: whatever you made with it is kept, and agents can still use it."),
    h(
      "div",
      { class: "labslist" },
      LABS.map(([id, name, about, home]) =>
        h(
          "label",
          { class: "power lab" },
          h("input", {
            type: "checkbox",
            checked: lab(id),
            onchange: (e) => attempt(async () => ((state.config = await api("PUT", "settings", { labs: LABS.map(([x]) => x).filter((x) => (x === id ? e.target.checked : lab(x))) })), renderTop(), renderAreaTabs(), toast(`${name}: ${e.target.checked ? "shown" : "set aside"}.`)), col),
          }),
          h("span", {}, h("b", {}, name), h("span", { class: "note small" }, about), h("span", { class: "note small labhome" }, home ? `Will move to ${home}.` : "An older page of Talqava Office.")),
        ),
      ),
    ),
    h("h2", { class: "simplelabel" }, "About and legal"),
    h("p", { class: "note" }, "Talqava is open-source software under the MIT licence, developed by GR Investments LLC. It runs on your computer and sends your data only to the services you connect, such as your AI model provider. Without a Talqava account, the one thing sent to us is a record, with nothing about you in it, that the Terms of Use were agreed to."),
    h("p", { class: "note small" }, TRADEMARKS),
    h("p", { class: "note small" }, "Files your agents work on are kept in ", h("code", {}, c.workspace), ". Everything else Talqava knows is in ", h("code", {}, c.dataDir), "."),
    c.terms?.accepted ? h("p", { class: "note small termsagreed" }, `✓ ${c.terms.agreedBy || "The owner"} agreed to the Terms of Use${c.terms.effective ? ` dated ${c.terms.effective}` : ""} on ${new Date(c.terms.agreedAt).toLocaleString(undefined, { dateStyle: "long", timeStyle: "short" })}.`) : null,
    legal,
  );
}

/** Said wherever other companies' services are named: their names are used only to say Talqava works with them. */
const TRADEMARKS = "Product and company names are trademarks of their owners and are used only to say which services Talqava can connect to. Talqava is not affiliated with or endorsed by them.";

/**
 * A small tile for an AI service, in Talqava's own style: its initials on the brand's dark tile. Companies' own logos
 * are not shown; most of their brand rules allow their names in text, but not their logos without permission.
 */
function serviceTile(name) {
  const words = String(name).replace(/\(.*\)/, "").trim().split(/\s+/).filter(Boolean);
  const letters = (words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? "?").slice(0, 2)).toUpperCase();
  return h("span", { class: "svctile", "aria-hidden": "true" }, letters);
}

boot();
