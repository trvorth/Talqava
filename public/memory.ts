// What the team knows: memory and how it is kept.
//
// A screen in a file of its own. It takes the page's building blocks from app.ts, which shows this screen in turn;
// nothing here runs until the page has started.
import { api, attempt, fill, h, knowledgeParts, loadSpaces, page, refreshList, remember, spaceName, state, ui } from "/app.js";
import { add } from "/messages.js";
import { when } from "/words.js";

/** Everything remembered, one space at a time: add, edit, move and forget entries, and manage the spaces. */
export async function memoryView() {
  if (ui.memSpace === undefined || !["", ...state.spaces.map((s) => s.id)].includes(ui.memSpace)) ui.memSpace = state.space;
  const at = ui.memSpace;
  const name = spaceName(at);
  const again = () => memoryView();
  const col = page(
    "Knowledge",
    `What ${state.config.agentName} remembers between chats. It adds to this on its own, and tells you in the chat when it does. General memory goes into every chat; a project's memory goes only into that project's chats.`,
    knowledgeParts("memory"),
  );
  const entries = await attempt(() => api("GET", "memory"), col);
  if (!entries || state.view !== "memory") return;
  const count = (id) => entries.filter((m) => (m.space || "") === id).length;

  // ----- which space -----
  const newName = h("input", { placeholder: "Name, e.g. a client or a piece of work", maxlength: 40, "aria-label": "Name of the new project" });
  const newForm = h(
    "form",
    {
      class: "row spaceadd",
      hidden: true,
      onsubmit: (e) => {
        e.preventDefault();
        attempt(async () => {
          const made = await api("POST", "spaces", { name: newName.value });
          await loadSpaces();
          ui.memSpace = made.id;
          again();
        }, col);
      },
    },
    newName,
    h("button", { class: "primary" }, "Add project"),
  );
  col.append(
    h(
      "div",
      { class: "spacetabs", role: "tablist", "aria-label": "Projects" },
      [{ id: "", name: "General" }, ...state.spaces].map((sp) =>
        h("button", { role: "tab", class: sp.id === at ? "on" : "", "aria-selected": String(sp.id === at), onclick: () => ((ui.memSpace = sp.id), again()) }, sp.name, h("span", { class: "count" }, String(count(sp.id)))),
      ),
      h("button", { class: "plain", onclick: () => ((newForm.hidden = !newForm.hidden), newName.focus()) }, "＋ New project"),
    ),
    newForm,
  );
  if (at) {
    const rename = h("input", { value: name, maxlength: 40, "aria-label": "Project name" });
    const renameForm = h(
      "form",
      {
        class: "row spaceadd",
        hidden: true,
        onsubmit: (e) => {
          e.preventDefault();
          attempt(async () => {
            await api("PATCH", `spaces/${at}`, { name: rename.value });
            await loadSpaces();
            again();
          }, col);
        },
      },
      rename,
      h("button", { class: "primary" }, "Save name"),
    );
    col.append(
      h(
        "div",
        { class: "row" },
        h("span", { class: "note grow" }, `Used only in chats in ${name}, together with General memory.`),
        h("button", { class: "plain", onclick: () => ((renameForm.hidden = !renameForm.hidden), rename.focus()) }, "Rename"),
        h(
          "button",
          {
            class: "plain danger",
            onclick: () =>
              confirm(`Delete the project “${name}”? Its ${count(at)} ${count(at) === 1 ? "memory is" : "memories are"} deleted for good, and its chats move to General.`) &&
              attempt(async () => {
                await api("DELETE", `spaces/${at}`);
                await Promise.all([loadSpaces(), refreshList()]);
                ui.memSpace = "";
                again();
              }, col),
          },
          "Delete project",
        ),
      ),
      renameForm,
    );
  } else {
    col.append(h("p", { class: "note" }, state.spaces.length ? "Carried into every chat, in every project." : "Carried into every chat. Add a project to keep one client's or piece of work's memory and chats apart."));
  }

  // ----- add -----
  const input = h("textarea", { rows: 2, placeholder: at ? `Something to remember about ${name}` : "Something to remember, e.g. “I write mystery novels under a pen name.”" });
  col.append(
    h(
      "form",
      {
        class: "form",
        onsubmit: (e) => {
          e.preventDefault();
          attempt(async () => {
            await api("POST", "memory", { text: input.value, space: at || undefined });
            again();
          }, col);
        },
      },
      input,
      h("div", {}, h("button", { class: "primary" }, at ? `Remember this in ${name}` : "Remember this")),
    ),
  );

  // ----- the entries -----
  const mine = entries.filter((m) => (m.space || "") === at).reverse(); // newest first
  const list = h("div");
  const filter = h("input", { type: "search", placeholder: `Find in ${name}'s memory`, "aria-label": "Find in memory", hidden: mine.length < 8 });
  const draw = () => {
    const needle = filter.value.trim().toLowerCase();
    const shown = needle ? mine.filter((m) => m.text.toLowerCase().includes(needle)) : mine;
    fill(list, shown.length ? shown.map(card) : h("p", { class: "note" }, mine.length ? "Nothing matches." : at ? `Nothing remembered in ${name} yet.` : "Nothing remembered yet."));
  };
  const card = (m) => {
    const text = h("div", { class: "grow" }, h("div", { class: "mtext" }, m.text), h("div", { class: "note" }, m.updatedAt ? `${when(m.createdAt)}, edited ${when(m.updatedAt)}` : when(m.createdAt)));
    const move = h(
      "select",
      { class: "modelpick", "aria-label": "Move to another project", title: "Move to another project", hidden: !state.spaces.length },
      h("option", { value: at, selected: true }, "Move to…"),
      [{ id: "", name: "General" }, ...state.spaces].filter((sp) => sp.id !== at).map((sp) => h("option", { value: sp.id }, sp.name)),
    );
    move.addEventListener("change", () => attempt(async () => (await api("PATCH", `memory/${m.id}`, { space: move.value || null }), again()), col));
    const row = h(
      "div",
      { class: "row" },
      text,
      h("button", { class: "plain", onclick: () => edit() }, "Edit"),
      move,
      h("button", { class: "plain danger", onclick: () => attempt(async () => (await api("DELETE", `memory/${m.id}`), again()), col) }, "Forget"),
    );
    const node = h("div", { class: "card" }, row);
    const edit = () => {
      const box = h("textarea", { rows: 3 });
      box.value = m.text;
      fill(
        node,
        h(
          "form",
          { class: "form", onsubmit: (e) => (e.preventDefault(), attempt(async () => (await api("PATCH", `memory/${m.id}`, { text: box.value }), again()), col)) },
          box,
          h("div", { class: "row" }, h("button", { class: "primary" }, "Save"), h("button", { type: "button", onclick: () => fill(node, row) }, "Cancel")),
        ),
      );
      box.focus();
    };
    return node;
  };
  filter.addEventListener("input", draw);
  col.append(filter, list);
  draw();
}
