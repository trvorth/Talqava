// Files: the one button for adding a file, and dropping files onto the page.
//
// A part of the Files screen in a file of its own. It takes the page's building blocks from app.ts; nothing here
// runs until the Files page is opened.
import { attempt, go, h, toast } from "/app.js";

/**
 * The New button and its menu: the four ways to add a file. It also makes the page take files dropped on it, which
 * are copied into Talqava the same as adding them in the library. `team` is null when there is nobody to ask.
 */
export function addMenu(col: HTMLElement, does: { write: () => void; team: (() => void) | null; again: () => void }): HTMLElement {
  const menu = h("details", { class: "automenu newmenu" }, h("summary", { "aria-label": "New file" }, "New"));
  const way = (title: string, about: string, run: () => void) => h("button", { class: "plain newway", onclick: () => (menu.removeAttribute("open"), run()) }, h("b", {}, title), h("span", { class: "note small" }, about));
  menu.append(
    h(
      "div",
      { class: "automenulist newmenulist" },
      way("Write something", "A letter, a note, a plan, a policy", does.write),
      way("Add files from your computer", "PDFs, Word and Excel files, pictures. Or drop them on this page.", () => go("library")),
      does.team ? way("Have your team make it", "Say what you need; it comes back as a file", does.team) : null,
      way("Start from a template", "A proposal, a quote, meeting notes, a budget", () => ((t) => t && ((t.open = true), t.scrollIntoView({ block: "start", behavior: "smooth" })))(col.querySelector("#files-templates") as HTMLDetailsElement | null)),
    ),
  );
  col.ondragover = (e) => (e.dataTransfer?.types.includes("Files") ? (e.preventDefault(), col.classList.add("dropping")) : undefined);
  col.ondragleave = () => col.classList.remove("dropping");
  col.ondrop = (e) => {
    const dropped = [...(e.dataTransfer?.files ?? [])];
    col.classList.remove("dropping");
    if (!dropped.length) return;
    e.preventDefault();
    attempt(async () => {
      let added = 0;
      for (const file of dropped) {
        const res = await fetch(`/api/library/upload?name=${encodeURIComponent(file.name)}&folder=`, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: file });
        if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? `“${file.name}” could not be added.`);
        added++;
      }
      toast(`${added} file${added === 1 ? "" : "s"} added. ${added === 1 ? "It stays" : "They stay"} on this computer.`);
      does.again();
    }, col);
  };
  return menu;
}
