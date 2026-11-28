// Settings: the assistant, limits, what you use, Labs, and about.
//
// A screen in a file of its own. It takes the page's building blocks from app.ts, which shows this screen in turn;
// nothing here runs until the page has started.
import { LABS, NEON, api, app, applyAccent, attempt, boot, currentAccent, fill, go, h, lab, look, needsKey, page, renderAreaTabs, renderSide, renderTop, state, swatches, toast, tokens, ui } from "/app.js";
import { within } from "/workdesk.js";
import { usesCard } from "/tasks.js";
import { connect } from "/sessions.js";
import { showLegal } from "/workspace.js";
import { agentName } from "/mailbox.js";
import { money, shortWhen, when } from "/words.js";

/**
 * AI models: every AI service Talqava can use, in one place. Pick a service, paste its key,
 * and Talqava checks it and finds the service's models. Connected services can be used by
 * the whole team or one agent, and backups take over when a service is down.
 */
export function aiModelsSection(col) {
  const box = h("div", { class: "aimodels" }, h("p", { class: "note" }, "Loading the AI services…"));
  col.append(box);
  let g = null;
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
            status.textContent = err.message;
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

export function settingsView() {
  const c = state.config;
  const col = page("Settings", "How your agents work, what they may spend, and how Talqava looks. AI models and other services are connected under Connections, in the account menu at the bottom left.");
  const save = (patch) =>
    attempt(async () => {
      state.config = await api("PUT", "settings", patch);
      document.title = state.config.agentName;
      renderSide();
      settingsView();
    }, col);
  const select = (options, value) => h("select", {}, options.map(([id, label]) => h("option", { value: id, selected: id === value }, label)));

  if (needsKey(c)) {
    col.append(h("div", { class: "banner" }, "To get started, connect an AI service: ", h("button", { class: "plain link", onclick: () => ((ui.integration = "ai-models"), go("integrations")) }, "Connections → AI models"), ". Anthropic (Claude), OpenAI, Google Gemini and many more, or free models on this computer."));
  }

  // The accent is a per-person choice, kept in this browser, so it changes at once without saving.
  const accentLabel = h("span", {}, NEON[currentAccent()][0]);
  const accentRow = h("div");
  const drawAccent = () => fill(accentRow, swatches(currentAccent(), (name) => (applyAccent(name), (accentLabel.textContent = NEON[name][0]), drawAccent()), "Accent colour"));
  drawAccent();
  const themeRow = h("div", { class: "themepick", role: "radiogroup", "aria-label": "Appearance" });
  const drawTheme = () =>
    fill(
      themeRow,
      [["light", "Light"], ["dark", "Dark"], ["system", "Match my computer"]].map(([id, label]) => {
        const on = (window.talqavaTheme?.choice ?? "light") === id;
        return h("button", { class: on ? "on" : "", role: "radio", "aria-checked": String(on), onclick: () => (window.talqavaTheme?.set(id), drawTheme()) }, h("span", { class: `themeswatch ${id}`, "aria-hidden": "true" }), label);
      }),
    );
  drawTheme();
  col.append(
    h("h3", {}, "Look"),
    h("p", { class: "note" }, "Appearance. Light is the look Talqava starts in; Match my computer switches between light and dark with it."),
    themeRow,
    h("p", { class: "note" }, "Accent colour: ", accentLabel, ". Used for buttons and highlights. Each agent is shown as a tile in its department's colour, with a symbol for its role; you can change both when you edit the agent."),
    accentRow,
  );


  const name = h("input", { value: c.agentName });
  const ref = () => c.model;
  const effort = select(c.efforts.map((e) => [e, e]), c.effort);
  const savings = select([["off", "Off: every agent uses my model"], ["balanced", "Balanced: match the model to the work"], ["cheapest", "Cheapest: cheaper models wherever they can do it"]], c.savings ?? "off");
  const checkFirst = select([["on", "On: check first, and ask me if something is missing"], ["off", "Off: start without checking"]], c.checkFirst === false ? "off" : "on");
  const privacy = select([["off", "Off: send conversations as they are"], ["mask", "On: hide email addresses, phone and card numbers"]], c.privacy ?? "off");
  const checkIn = select([["on", "On: one message a day in my Inbox"], ["off", "Off"]], c.checkIn === false ? "off" : "on");
  const moveUp = select([["on", "On: try once with a stronger model I set up"], ["off", "Off: stop and leave a hand-over note"]], c.moveUp === false ? "off" : "on");
  const planFirst = select([["leads", "Tasks I give to a lead: plan first, for my approval"], ["all", "Every task I give: plan first, for my approval"], ["never", "Never: start straight away"]], c.planFirst ?? "leads");
  const mode = select(
    [
      ["ask", "Ask me before it runs a command, changes a file or sends anything"],
      ["auto", "Run everything without asking"],
    ],
    c.approvalMode,
  );
  const steps = h("input", { type: "number", min: 1, max: 500, step: 1, value: c.budget?.steps ?? 40 });
  const spend = h("input", { type: "number", min: 0, max: 100, step: 0.01, value: c.budget?.spend ?? "", placeholder: "No limit" });
  const monthlyAll = h("input", { type: "number", min: 0, max: 100000, step: 1, value: c.monthlyBudget ?? "", placeholder: "No limit" });

  const checkBox = h("div", {});
  const showCheck = (result) => {
    if (!result) return fill(checkBox, h("p", { class: "note" }, "Not checked yet. The check takes under a minute and costs a few cents at most on a paid model."));
    const mark = (ok, label) => h("span", { class: ok ? "state ok" : "state bad" }, `${ok ? "✓" : "✗"} ${label}  `);
    fill(checkBox, 
      h(
        "div",
        { class: "card" },
        h("div", {}, h("strong", {}, result.label), h("span", { class: "note" }, `, checked ${when(result.checkedAt)}`)),
        h("div", {}, mark(result.instructions, "follows instructions"), mark(result.tools, "uses tools"), mark(result.multiStep, "chains steps")),
        h("div", { class: "note" }, `Good for: ${result.recommended.join(", ")}`),
        result.notes.map((note) => h("div", { class: "note" }, note)),
      ),
    );
  };
  showCheck(c.modelChecks?.[c.model]);
  const checkButton = h("button", { type: "button" }, "Check this model");
  checkButton.addEventListener("click", () =>
    attempt(async () => {
      checkButton.disabled = true;
      checkButton.textContent = /^(local|ollama|lmstudio|llamacpp|jan|vllm)\//.test(ref()) ? "Checking… a model on this computer can take a minute to load" : "Checking…";
      try {
        showCheck(await api("POST", "model-check", { model: ref() }));
        state.config = await api("GET", "state");
      } finally {
        checkButton.disabled = false;
        checkButton.textContent = "Check this model";
      }
    }, col),
  );

  col.append(
    h("h3", {}, "Agent"),
    h(
      "form",
      {
        class: "form",
        onsubmit: (e) => (
          e.preventDefault(),
          save({ agentName: name.value, effort: effort.value, savings: savings.value, checkFirst: checkFirst.value === "on", planFirst: planFirst.value, privacy: privacy.value, moveUp: moveUp.value === "on", checkIn: checkIn.value === "on", approvalMode: mode.value, budget: { steps: Number(steps.value), spend: spend.value === "" ? null : Number(spend.value) }, monthlyBudget: monthlyAll.value === "" ? null : Number(monthlyAll.value) })
        ),
      },
      h("label", {}, "Name", name),
      // The team's model is chosen in one place, under Connections → AI models; here it is shown, and checked.
      h(
        "div",
        { class: "row wrap" },
        h("span", { class: "grow" }, "Your team's model: ", h("b", {}, c.model.slice(c.model.indexOf("/") + 1)), `, ${c.providers.find((p) => p.id === c.model.slice(0, c.model.indexOf("/")))?.name ?? ""}`),
        h("button", { type: "button", class: "small", onclick: () => ((ui.integration = "ai-models"), go("integrations")) }, "Change it under Connections → AI models"),
      ),
      h("div", { class: "row" }, checkButton),
      checkBox,
      h("label", {}, "Effort, for Claude (higher thinks longer and costs more)", effort),
      h("h4", {}, "Before a task starts"),
      h("p", { class: "note small" }, "Two separate steps, in this order. Step 1 asks whether the agent has what it needs; step 2 asks whether you agree with how it will do the work."),
      h("label", {}, "1. Missing information check", checkFirst),
      h("p", { class: "note small" }, "The agent first checks it has what your task needs (information, a repository, documents, access). If something is missing, it asks you in your Inbox instead of spending money guessing. The check costs a few cents at most and shows on the receipt."),
      h("label", {}, "2. Plan for your approval", planFirst),
      h("p", { class: "note small" }, "The agent looks into the task and sends you a plan: the steps, who does each, and its cost estimate. It changes nothing and hands nothing on until you approve it, or ask for changes. A lead is an agent with people reporting to it."),
      h("h4", {}, "Models and cost"),
      h("label", {}, "Cost saving for your team of agents", savings),
      h("p", { class: "note small" }, "Balanced, with Claude Opus or Fable as your model: managers who plan and check keep your model, team members doing their own part use Claude Sonnet 5.5 (about half the price), and quick questions between agents use Claude Haiku 5.5 (about a fortieth). Cheapest also gives managers Sonnet. With another service, the cheaper models come from your backup models, so Talqava never uses a model you didn't choose. An agent you gave a model of its own keeps it, a stuck task can still move up, and the receipt shows which model did each step. Off uses your model for everything."),
      h("label", {}, "Leads' daily check-in", checkIn),
      h("p", { class: "note small" }, "Each day your Inbox gets one message: for every group, what moved since yesterday, what is stuck or waiting on you, and what is next. It is built from your tasks, so it costs nothing."),
      h("label", {}, "When a task gets stuck", moveUp),
      h("p", { class: "note small" }, "Stuck means trying the same step again and again, or every step failing. With this on, the task first carries on once with the strongest model you set up (your team's model or a backup) that costs clearly more than the one in use, within the same budget. A model on this computer never moves up to one online. The receipt shows which model did each step."),
      h("label", {}, "Privacy: hide personal details from AI services", privacy),
      h("p", { class: "note small" }, "With this on, email addresses, phone numbers, card numbers and US Social Security numbers are replaced with placeholders such as [EMAIL 1] before anything is sent to an AI service, and put back in the answer, so an agent can still email the right person. Your chats keep the real details. It doesn't catch names, street addresses or details inside pictures, and models on this computer send nothing out, so they see everything."),
      h("label", {}, "Approvals", mode),
      h("p", { class: "note" }, "With “ask”, an automation that needs approval waits until you open its chat and answer. “Run everything” is only sensible when the agent runs in Docker or on a machine with nothing you'd mind losing."),
      h("h4", {}, "Budgets"),
      h("label", {}, "Steps per run (model calls)", steps),
      h("label", {}, "Budget per task, in US dollars", spend),
      h("p", { class: "note small" }, "Budget per task: the most one task and everything handed on from it may spend together; each run of an agent stops there too. A run stops before going over either limit, and you can say “continue”. Agents and groups can have their own limits on their pages."),
      h("label", {}, "Monthly budget for all agents together, in US dollars", monthlyAll),
      h("p", { class: "note small" }, "When all your agents together reach it in a calendar month, none starts new work until you raise it or the month turns. Leave it empty for no limit. Spend is estimated from list prices; your provider's bill is the real figure."),
      h("div", {}, h("button", { class: "primary" }, "Save")),
    ),
  );

  // Each setting shows its choice; a long explanation folds under "What this does", so the page can be read at a glance.
  for (const note of [...col.querySelectorAll("p.note")] as any[]) {
    if (note.textContent.length < 170 || note.closest("details")) continue;
    const fold = h("details", { class: "why" }, h("summary", {}, "What this does"));
    note.replaceWith(fold);
    fold.append(note);
  }

  // Simple to begin with: the AI model, whether agents ask first, and the monthly budget. Every other setting is
  // one press away under Advanced, in the same form, so Save still saves them all.
  const form: any = col.querySelector("form.form");
  if (form) {
    const advanced = h("details", { class: "advancedset" }, h("summary", {}, ""));
    let keep = false;
    let moved = 0;
    const last = form.lastElementChild;
    for (const el of [...form.children] as any[]) {
      if (el === last) break;
      const text = el.textContent ?? "";
      if (el.tagName === "LABEL") keep = /^(Approvals|Monthly budget)/.test(text);
      else if (el.tagName === "H4") keep = false;
      else if (el.classList.contains("row") && text.startsWith("Your team's model")) keep = true;
      if (keep) continue;
      if (el.tagName === "LABEL") moved += 1;
      advanced.append(el);
    }
    advanced.firstChild.textContent = `Advanced: ${moved} more settings`;
    last.before(advanced);
  }

  // About Talqava, its licence, privacy policy, terms and other policies.
  const legal = h("div", { class: "legallinks" });
  api("GET", "legal").then((docs) => legal.isConnected && fill(legal, docs.map((d) => h("button", { class: "small", onclick: () => showLegal(d.id) }, d.title)))).catch(() => {});
  col.append(
    h("h3", {}, "About and legal"),
    h("p", { class: "note" }, "Talqava is open-source software under the MIT licence, developed by GR Investments LLC. It runs on your computer and sends nothing to us: your data goes only to the services you connect, such as your AI model provider."),
    h("p", { class: "note small" }, TRADEMARKS),
    h("p", { class: "note small" }, "Files your agents work on are kept in ", h("code", {}, c.workspace), ". Everything else Talqava knows is in ", h("code", {}, c.dataDir), "."),
    legal,
  );
  // Last on the page: the parts of Talqava that are set aside.
  col.append(
    h("h3", {}, "What you use"),
    usesCard(),
    h("h3", {}, "Labs"),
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
