// One agent's page: its job, what it may do, its model and its limits.
//
// A screen in a file of its own. It takes the page's building blocks from app.ts, which shows this screen in turn;
// nothing here runs until the page has started.
import { POWER_NAMES, SYMBOLS, TINTS, api, attempt, fill, go, h, keycap, legendOf, loadCrew, remember, roleLine, state, tileOf, ui } from "/app.js";
import { cap } from "/workdesk.js";
import { personView } from "/person.js";
import { money } from "/words.js";

export function botView() {
  ui.body.className = "body questview";
  const isNew = state.botId === "new";
  const existing = state.crew?.bots.find((b) => b.id === state.botId);
  if (!isNew && !existing) return go("people");
  // Someone on the team opens on their page (their work, what they may do); the form below is one button away.
  if (!isNew && ui.botEdit !== existing.id) return personView(existing, () => ((ui.botEdit = existing.id), botView()));
  const draft = structuredClone(
    existing ?? {
      id: "",
      name: "",
      type: "scout",
      title: "",
      group: "",
      character: { legend: "", texture: "dots", color: "green" },
      instructions: "",
      model: undefined,
      powers: ["web", "memory"],
      approvals: "ask",
      budget: { steps: state.config.budget.steps, spend: state.config.budget.spend },
      source: "personal",
    },
  );
  const fileNote =
    isNew || existing.source === "personal"
      ? isNew
        ? "Say what its job is and what it may do. You can change everything later."
        : "Its job, what it may do, and its limits."
      : "Saving makes your own copy of this agent; the one it started from stays as it is.";
  const save = h("button", { class: "primary" }, "Save");
  const head = h(
    "div",
    { class: "subhead" },
    h("button", { onclick: () => (isNew ? go("people") : ((ui.botEdit = null), botView())) }, isNew ? "Back to your team" : "Back"),
    h("div", { class: "titles" }, h("h1", {}, isNew ? "Create an agent" : `Edit ${existing.name}`), h("div", { class: "sub" }, fileNote)),
    !isNew && existing.source === "personal"
      ? h(
          "button",
          {
            class: "plain danger",
            onclick: () =>
              confirm(`Remove your version of ${existing.name}? The standard agent of the same name comes back.`) &&
              attempt(async () => {
                await api("DELETE", `crew/${existing.id}`);
                await loadCrew();
                go("people");
              }, head),
          },
          "Remove my version",
        )
      : null,
    save,
  );

  // ----- portrait -----
  const portrait = h("aside", { class: "portrait" });
  // An agent with no initials yet gets them from its title or name as it is typed.
  const initialsOf = (text) => String(text).trim().split(/\s+/).filter((w) => /^[A-Za-z0-9]/.test(w) && !/^(of|the|and|for)$/i.test(w)).map((w) => w[0].toUpperCase()).slice(0, 3).join("");
  let ownLegend = Boolean(draft.character.legend) && !isNew;
  if (!draft.character.legend) draft.character.legend = isNew ? "?" : legendOf(draft.character, draft.type);
  const autoLegend = () => {
    if (ownLegend) return;
    const made = initialsOf(draft.title || draft.name);
    if (made) (draft.character.legend = made), (legendInput.value = made);
  };
  const legendInput = h("input", {
    id: "legend",
    value: draft.character.legend,
    maxlength: 6,
    autocomplete: "off",
    style: "text-align: center; font-weight: 600; font-size: 16px; max-width: 120px",
    oninput: (e) => {
      const chars = [...e.target.value.replace(/\s/g, "")].slice(0, 3).join("");
      if (chars) {
        ownLegend = true;
        draft.character.legend = chars;
        drawPortrait();
      }
    },
  });
  const drawPortrait = () => {
    const auto = tileOf({ ...draft, character: { ...draft.character, symbol: undefined, tint: undefined } });
    const chosenSymbol = SYMBOLS[draft.character.symbol] ? draft.character.symbol : "auto";
    const chosenTint = TINTS[draft.character.tint] ? draft.character.tint : "auto";
    const pick = (key, value) => ((draft.character[key] = value === "auto" ? undefined : value), drawPortrait());
    fill(portrait,
      keycap(draft, 150, ""),
      h("h2", {}, draft.name || "New agent"),
      h("div", { class: "type" }, roleLine({ name: draft.name, group: draft.group }, draft.title) || "Role not set"),
      h("p", { class: "label", style: "margin-top: 22px" }, `Symbol: ${chosenSymbol === "auto" ? `Automatic (${SYMBOLS[auto.symbol][0]})` : SYMBOLS[chosenSymbol][0]}`),
      h(
        "div",
        { class: "lookrow", role: "group", "aria-label": "Symbol" },
        ["auto", ...Object.keys(SYMBOLS)].map((key) =>
          h(
            "button",
            { type: "button", class: `look ${chosenSymbol === key ? "on" : ""}`, title: key === "auto" ? "Automatic, from the role" : SYMBOLS[key][0], "aria-label": key === "auto" ? "Automatic" : SYMBOLS[key][0], "aria-pressed": String(chosenSymbol === key), onclick: () => pick("symbol", key) },
            keycap({ ...draft, character: { ...draft.character, symbol: key === "auto" ? auto.symbol : key } }, 30, ""),
          ),
        ),
      ),
      h("p", { class: "label", style: "margin-top: 14px" }, `Colour: ${chosenTint === "auto" ? `Its department's (${TINTS[auto.tint][0]})` : TINTS[chosenTint][0]}`),
      h(
        "div",
        { class: "swatches", role: "group", "aria-label": "Colour" },
        ["auto", ...Object.keys(TINTS)].map((key) =>
          h("button", {
            type: "button",
            class: `swatch ${chosenTint === key ? "on" : ""}`,
            title: key === "auto" ? "Its department's colour" : TINTS[key][0],
            "aria-label": key === "auto" ? "Its department's colour" : TINTS[key][0],
            "aria-pressed": String(chosenTint === key),
            style: `--swatch: ${TINTS[key === "auto" ? auto.tint : key][1]}${key === "auto" ? "; outline: 1px dashed var(--soft); outline-offset: 2px" : ""}`,
            onclick: () => pick("tint", key),
          }),
        ),
      ),
      h("p", { class: "note small" }, "The colour shows the agent's department. Green, amber and red are kept for what the agent is doing: working, waiting on you, or stuck."),
      h("label", { class: "label", for: "legend", style: "display: block; margin-top: 22px" }, "Initials"),
      legendInput,
      h("p", { class: "note small" }, "One to three characters, such as HS for Head of Sales. They show on the tile when it uses the Initials symbol, and in short lists."),
    );
    // The symbol, colour and initials are a choice for later: folded under the tile, and kept open once opened.
    const fold = h("details", { class: "lookfold", open: lookOpen }, h("summary", {}, "Change how it looks"));
    fold.append(...[...portrait.children].slice(3));
    fold.addEventListener("toggle", () => (lookOpen = fold.open));
    portrait.append(fold);
  };
  let lookOpen = false;
  drawPortrait();

  // ----- job -----
  const name = h("input", { value: draft.name, placeholder: "e.g. Head of Partnerships", maxlength: 40, oninput: (e) => ((draft.name = e.target.value), autoLegend(), drawPortrait()) });
  const title = h("input", { value: draft.title && draft.title !== cap(draft.type) ? draft.title : "", placeholder: "e.g. Head of Partnerships", maxlength: 50, oninput: (e) => ((draft.title = e.target.value), autoLegend(), drawPortrait()) });
  const types = ["scout", "scribe", "maker", "keeper", "counter", "spark"];
  const TYPE_WORDS = { scout: "Research and analysis", scribe: "Writing and communications", maker: "Software engineering", keeper: "Operations and oversight", counter: "Numbers and data", spark: "Strategy and planning" };
  const type = h(
    "select",
    {
      onchange: (e) => {
        draft.type = e.target.value;
        drawPortrait();
      },
    },
    [...new Set<any>([...types, draft.type])].map((t) => h("option", { value: t, selected: t === draft.type }, TYPE_WORDS[t] ?? cap(t))),
  );
  const instructions = h("textarea", { rows: 7, placeholder: "What this role is responsible for and how it works. Plain sentences work best." }, draft.instructions);

  // ----- model -----
  const providers = state.config.providers;
  const current = draft.model;
  const useDefault = h("input", { type: "radio", name: "model", checked: !current });
  const useOwn = h("input", { type: "radio", name: "model", checked: Boolean(current) });
  const slash = current ? current.indexOf("/") : -1;
  const provider = h(
    "select",
    { onfocus: () => (useOwn.checked = true) },
    providers.map((p) => h("option", { value: p.id, selected: current ? current.slice(0, slash) === p.id : p.id !== "anthropic" }, p.name)),
  );
  const modelName = h("input", { value: current ? current.slice(slash + 1) : "", list: "bot-models", placeholder: "Model name, e.g. qwen3:8b or claude-sonnet-5-5", onfocus: () => (useOwn.checked = true) });
  const botModels = h("datalist", { id: "bot-models" });
  const listModels = () => api("GET", `providers/${encodeURIComponent(provider.value)}/models`).then((r) => fill(botModels, r.models.map((m) => h("option", { value: m })))).catch(() => {});
  provider.addEventListener("change", listModels);
  listModels();
  const checks = h("div");
  const showCheck = () => {
    const ref = useOwn.checked ? `${provider.value}/${modelName.value.trim()}` : state.config.model;
    const result = state.config.modelChecks?.[ref];
    fill(checks, 
      result
        ? h(
            "div",
            { class: "checks" },
            h("b", {}, "Model check"),
            [
              [result.instructions, "Follows instructions"],
              [result.tools, "Uses tools"],
              [result.multiStep, "Chains several steps"],
            ].map(([ok, label]) => h("div", {}, h("span", { class: ok ? "yes" : "no" }, ok ? "✓ " : "! "), label)),
            h("div", { class: "muted" }, result.recommended.includes(cap(draft.type)) ? `Suitable for ${(TYPE_WORDS[draft.type] ?? "this kind of work").toLowerCase()}.` : `Not recommended for ${(TYPE_WORDS[draft.type] ?? "this kind of work").toLowerCase()}. Suitable for: ${result.recommended.map((r) => (TYPE_WORDS[r.toLowerCase()] ?? r).toLowerCase()).join(", ")}.`),
          )
        : h("p", { class: "note" }, "This model has not been checked yet. Check it under Settings."),
    );
  };
  for (const el of [provider, modelName, useDefault, useOwn]) el.addEventListener("change", showCheck);
  showCheck();

  // ----- powers -----
  const powerBoxes = Object.keys(POWER_NAMES).filter((p) => p !== "browser").map((p) => [p, h("input", { type: "checkbox", checked: draft.powers.includes(p) })]);

  // ----- limits -----
  const approvals = h(
    "select",
    {},
    h("option", { value: "ask", selected: draft.approvals !== "auto" }, "Ask before any change (default)"),
    h("option", { value: "auto", selected: draft.approvals === "auto" }, "Run everything without asking"),
  );
  const spend = h("input", { type: "number", min: 0, max: 100, step: 0.05, value: draft.budget?.spend ?? "" });
  const steps = h("input", { type: "number", min: 1, max: 500, step: 1, value: draft.budget?.steps ?? "" });

  const group = h("input", { value: draft.group || "", placeholder: "e.g. Sales", maxlength: 30, list: "team-groups", autocomplete: "off", oninput: (e) => ((draft.group = e.target.value), drawPortrait()) });
  const groupList = h("datalist", { id: "team-groups" }, [...new Set<any>((state.crew?.bots ?? []).map((b) => b.group))].map((g) => h("option", { value: g })));
  const monthly = h("input", { type: "number", min: 0, max: 10000, step: 0.5, value: draft.monthly ?? "", placeholder: "No limit" });
  save.addEventListener("click", () =>
    attempt(async () => {
      const body = {
        group: group.value.trim(),
        ...(monthly.value !== "" ? { monthly: Number(monthly.value) } : {}),
        name: name.value.trim(),
        title: title.value.trim() || name.value.trim(),
        type: type.value,
        character: draft.character,
        instructions: instructions.value.trim(),
        model: useOwn.checked && modelName.value.trim() ? `${provider.value}/${modelName.value.trim()}` : "default",
        powers: powerBoxes.filter(([, box]) => box.checked).map(([p]) => p),
        approvals: approvals.value,
        budget: { ...(steps.value ? { steps: Number(steps.value) } : {}), ...(spend.value !== "" ? { spend: Number(spend.value) } : {}) },
      };
      const saved = await api("PUT", `crew/${isNew ? "new" : existing.id}`, body);
      await loadCrew();
      state.selectedBot = saved.id;
      remember("talqava.bot", saved.id);
      go("people");
    }, head),
  );

  fill(ui.body, 
    head,
    h(
      "div",
      { class: "editor" },
      portrait,
      h(
        "div",
        { class: "editcards" },
        h("section", { class: "card" }, h("h3", {}, "Its job"), isNew ? h("label", { class: "field" }, "Name", name) : h("label", { class: "field" }, "Job title", title), h("label", { class: "field" }, "Instructions: what it is responsible for, in plain sentences", instructions)),
        h(
          "section",
          { class: "card" },
          h("h3", {}, "What it may do"),
          powerBoxes.map(([p, box]) => h("label", { class: "power" }, box, POWER_NAMES[p])),
          h("p", { class: "note" }, "An agent can only do what is ticked here. It still asks you before it sends, changes or deletes anything, unless you choose otherwise below."),
        ),
        h(
          "section",
          { class: "card" },
          h("h3", {}, "Limits"),
          h("label", { class: "field" }, "Before it changes anything", approvals),
          h("label", { class: "field" }, "The most it may spend a month, in US dollars", monthly),
          h("p", { class: "note small" }, existing?.month ? `Spent this month: ${money(existing.month.spent)}. At its limit it starts no new work until you raise it or the month turns.` : "At its limit it starts no new work until you raise it or the month turns."),
        ),
        h(
          "details",
          { class: "card agentmore" },
          h("summary", {}, "Advanced: its name, department, AI model and per-task limits"),
          isNew ? h("label", { class: "field" }, "Job title, if different from its name", title) : h("label", { class: "field" }, "Name", name),
          h("label", { class: "field" }, "Department", group, groupList),
          h("label", { class: "field" }, "Kind of work", type),
          h("h3", {}, "AI model"),
          h("label", { class: "choice" }, useDefault, h("span", {}, h("b", {}, "The team's model"), h("div", { class: "note" }, `The one chosen in Settings: ${state.config.model}`))),
          h("label", { class: "choice" }, useOwn, h("span", { class: "grow" }, h("b", {}, "A model of its own"), h("div", { class: "form" }, provider, modelName, botModels))),
          checks,
          h("h3", {}, "For each task"),
          h("div", { class: "row" }, h("label", { class: "field grow" }, "The most one task may spend ($)", spend), h("label", { class: "field grow" }, "The most steps in one task", steps)),
        ),
      ),
    ),
  );
  if (isNew) name.focus();
}
