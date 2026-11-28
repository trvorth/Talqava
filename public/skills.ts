// Skills: how things are done here, written down for agents.
//
// A screen in a file of its own. It takes the page's building blocks from app.ts, which shows this screen in turn;
// nothing here runs until the page has started.
import { api, attempt, fill, h, knowledgeParts, page, state, toast } from "/app.js";
import { when } from "/words.js";

/** Writes a new skill, or changes one: its name, when it is for, and its steps. */
function skillDialog(existing = null) {
  const name = h("input", { value: existing?.name ?? "", placeholder: "e.g. monthly-invoice-check", maxlength: 60, "aria-label": "Name" });
  const description = h("input", { value: existing?.description ?? "", placeholder: "When to use it, in one line", maxlength: 300, "aria-label": "When it is for" });
  const content = h("textarea", { rows: 12, placeholder: "The steps, in order, as you would explain them to a new colleague.", "aria-label": "Steps" }, existing?.content ?? "");
  const status = h("p", { class: "note", role: "status" });
  const dialog = h("dialog", { class: "aidialog" });
  const close = () => (dialog.close(), dialog.remove());
  fill(
    dialog,
    h(
      "form",
      {
        class: "form",
        onsubmit: async (e) => {
          e.preventDefault();
          try {
            await api("PUT", `skills/${encodeURIComponent(existing?.name ?? "")}`, { name: name.value, description: description.value, content: content.value });
            close();
            toast(existing ? "Skill saved." : "Skill added. Agents can follow it from now on.");
            skillsView();
          } catch (err) {
            status.textContent = err.message;
            status.className = "note bad";
          }
        },
      },
      h("h3", {}, existing ? `Change “${existing.name}”` : "New skill"),
      h("label", {}, "Name", name),
      h("label", {}, "When it is for", description),
      h("label", {}, "Steps", content),
      status,
      h("div", { class: "row" }, h("button", { class: "primary" }, "Save"), h("button", { type: "button", class: "plain", onclick: close }, "Cancel")),
    ),
  );
  document.body.append(dialog);
  dialog.showModal();
}

export async function skillsView() {
  const col = page("Knowledge", `Procedures ${state.config.agentName} follows: written down by an agent after working out how to do something, or by you.`, knowledgeParts("skills"));
  const skills = await attempt(() => api("GET", "skills"), col);
  if (!skills) return;
  col.append(h("div", { class: "row" }, h("button", { class: "primary", onclick: () => skillDialog() }, "+ New skill")));
  if (!skills.length) col.append(h("p", { class: "note" }, "No skills yet. Write one with + New skill, or ask an agent to “save that as a skill” after a task you'll want again."));
  for (const s of skills) {
    col.append(
      h(
        "details",
        { class: "tool" },
        h("summary", {}, h("span", { class: "name" }, s.name), h("span", { class: "what" }, s.description)),
        h(
          "div",
          { class: "body" },
          h("pre", {}, s.content),
          h("button", { onclick: () => skillDialog(s) }, "Change"),
          " ",
          h("button", { class: "danger", onclick: () => confirm(`Delete the skill “${s.name}”?`) && attempt(async () => (await api("DELETE", `skills/${encodeURIComponent(s.name)}`), skillsView()), col) }, "Delete"),
        ),
      ),
    );
  }
}
