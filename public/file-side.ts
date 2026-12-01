// An open file: the line above the writing, the toolbar in words, and what opens beside the writing (what the team
// wants to change, asking the team about the file, and who may read and change it).
//
// A part of the Files screens in a file of its own. It takes the page's building blocks from app.ts; nothing here
// runs until a file is opened.
import { activeOrg, api, attempt, fill, go, h, ui } from "/app.js";
import { loadPageSuggestions } from "/mailbox.js";
import { hasApp } from "/apps.js";
import { askBox } from "/tasks.js";
import { shortWhen } from "/words.js";
import { diffText } from "/workspace.js";

/** Whether the list of other files shows beside an open file. It is closed to begin with; the choice is remembered. */
const listOpen = () => {
  try {
    return localStorage.getItem("talqava.filelist") === "1";
  } catch {
    return false;
  }
};

/**
 * The toolbar, in words. The first group changes what the line is (text, a heading, a list, a table); the second
 * changes the words picked out (bold, italic, a link). `editor` gives the editor once it exists.
 */
export function wordTools(editor: () => any, status: Node): HTMLElement {
  const block = (id: string, label: string, title: string) => h("button", { class: "plain small wstool wsword", title, onmousedown: (e: Event) => e.preventDefault(), onclick: () => editor()?.block(id) }, label);
  const mark = (kind: string, label: string) =>
    h("button", { class: "plain small wstool wsword", title: label, onmousedown: (e: Event) => e.preventDefault(), onclick: () => (kind === "link" ? ((url) => url !== null && editor()?.format("link", url.trim()))(prompt("Link to (leave empty to remove the link):", "https://")) : editor()?.format(kind)) }, label);
  const more = h("details", { class: "automenu wsmoretools" }, h("summary", { class: "wsword", title: "More kinds of line" }, "More"));
  const pick = (id: string, label: string) => h("button", { class: "plain", onmousedown: (e: Event) => e.preventDefault(), onclick: () => (more.removeAttribute("open"), editor()?.block(id)) }, label);
  more.append(h("div", { class: "automenulist" }, pick("h3", "Smallest heading"), pick("checklist", "Checklist"), pick("quote", "Quote"), pick("divider", "Line between sections"), pick("code", "Exact text")));
  return h(
    "div",
    { class: "wstoolbar wswords", role: "toolbar", "aria-label": "Formatting" },
    block("text", "Text", "Plain text"),
    block("h1", "Heading", "A section heading"),
    block("h2", "Smaller heading", "A heading inside a section"),
    h("span", { class: "wstoolsep", "aria-hidden": "true" }),
    mark("bold", "Bold"),
    mark("italic", "Italic"),
    h("span", { class: "wstoolsep", "aria-hidden": "true" }),
    block("bullets", "List", "A list with dots"),
    block("numbers", "Numbered list", "Steps in order"),
    block("table", "Table", "Rows and columns"),
    mark("link", "Link"),
    more,
    h("span", { class: "grow" }),
    status,
  );
}

/**
 * What the team wants to change in this file: one card for each change, with who wants it, why, and what would be
 * added and removed. Nothing in the file changes until the owner accepts.
 */
export function suggestionCards(list: any[], reload: () => void): HTMLElement {
  const box = h("div", { class: "wssuggestions" });
  fill(
    box,
    list.map((s) => {
      const lines = h("div", { class: "wsdiff" }, s.diff.map((d: any) => (d.op === "same" ? null : h("div", { class: `wsdiffline ${d.op}` }, h("span", { class: "wsdiffmark", "aria-hidden": "true" }, d.op === "add" ? "+" : "−"), h("span", {}, diffText(d.text))))));
      const decide = (decision: string) =>
        attempt(async () => {
          try {
            await api("POST", `workspace/suggestions/${s.id}`, { decision });
          } catch (err) {
            // The file changed in the same places since the agent read it: the owner chooses.
            if ((err as { status?: number }).status !== 409 || !confirm(`${(err as Error).message}\n\nUse the agent's version of the file? Your newer text stays in the file's history.`)) throw err;
            await api("POST", `workspace/suggestions/${s.id}`, { decision, replace: true });
          }
          loadPageSuggestions();
          reload();
        }, box);
      return h(
        "section",
        { class: "card wssuggestion" },
        h("div", { class: "row" }, h("b", { class: "grow" }, `${s.authorName} wants to change this`), h("span", { class: "note small" }, shortWhen(s.createdAt))),
        s.note ? h("p", { class: "note wswhy" }, `“${s.note}”`) : h("p", { class: "note small" }, "It gave no reason."),
        s.stale ? h("p", { class: "note small" }, "This file changed after the agent read it. Accepting keeps your newer changes where they don't overlap.") : null,
        lines,
        h("div", { class: "row wrap" }, h("button", { class: "primary small", onclick: () => decide("accept") }, "Accept"), h("button", { class: "small", onclick: () => decide("decline") }, "Leave as it is"), s.task ? h("button", { class: "plain small", onclick: () => go("quest", s.task) }, "See the task") : null),
      );
    }),
  );
  return box;
}

/** What opening a file needs from the page that holds it. */
export interface FileParts {
  page: any;
  id: string;
  /** "note", "document" or "page". */
  kindWord: string;
  suggestions: any[];
  reload: () => void;
  patch: (body: Record<string, unknown>) => void;
  /** Choosing only some of the team: the picker the page already has. */
  some: any[];
  /** Levels and sensitivity, for when more people use Talqava. */
  levels: any;
  /** The rest of what is known about the file: comments, project, what links here, what used it. */
  more: any[];
  history: () => void;
  remove: () => void;
}

/**
 * The line above the writing, and what opens beside it. The line says where the file is and holds three buttons:
 * ask the team about this file, who may read and change it, and the rest. Beside the writing, what the team wants
 * to change always shows while there is any; asking and sharing open when their button is pressed.
 */
export function fileSide(f: FileParts): { bar: HTMLElement; aside: HTMLElement; open: boolean } {
  ui.ws.side ??= null;
  const { page } = f;
  // Opening a panel draws the page again, so what was just typed is saved first.
  const set = async (what: string | null) => {
    ui.ws.side = ui.ws.side === what ? null : what;
    await ui.wsFlush?.();
    f.reload();
  };
  ui.body.classList.toggle("noside", !listOpen());
  const listBtn = h(
    "button",
    {
      class: "plain small",
      "aria-pressed": String(listOpen()),
      title: "Show or hide the list of other files beside this one",
      onclick: () => {
        try {
          localStorage.setItem("talqava.filelist", listOpen() ? "0" : "1");
        } catch {}
        ui.body.classList.toggle("noside", !listOpen());
        listBtn.textContent = listOpen() ? "Hide the list" : "Show the list";
        listBtn.setAttribute("aria-pressed", String(listOpen()));
      },
    },
    listOpen() ? "Hide the list" : "Show the list",
  );
  const menu = h("details", { class: "automenu filemenu" }, h("summary", { "aria-label": "More for this file", title: "More" }, "⋯"));
  const pick = (label: string, run: () => void, cls = "") => h("button", { class: `plain ${cls}`, onclick: () => (menu.removeAttribute("open"), run()) }, label);
  menu.append(h("div", { class: "automenulist" }, pick("Earlier versions", f.history), pick("Delete", f.remove, "danger")));
  const team = activeOrg().members?.length > 0;
  const bar = h(
    "div",
    { class: "row wrap filebar" },
    // A file a task made opens even without the Files app; the way back is then to Apps, where Files can be added.
    hasApp("files") ? h("button", { class: "plain small", onclick: () => go("office") }, "‹ Files") : h("button", { class: "plain small", onclick: () => go("apps") }, "‹ Apps"),
    listBtn,
    h("span", { class: "grow" }),
    f.suggestions.length ? h("span", { class: "simplestate wait" }, `${f.suggestions.length} change${f.suggestions.length === 1 ? "" : "s"} to look at`) : null,
    team ? h("button", { class: `small ${ui.ws.side === "ask" ? "on" : ""}`, "aria-pressed": String(ui.ws.side === "ask"), onclick: () => set("ask") }, "Ask your team") : null,
    h("button", { class: `small ${ui.ws.side === "sharing" ? "on" : ""}`, "aria-pressed": String(ui.ws.side === "sharing"), onclick: () => set("sharing") }, "Sharing"),
    menu,
  );

  // ----- asking the team about this file -----
  const ask = () => {
    if (page.access.private) return h("div", { class: "card filebox" }, h("b", {}, "This file is private"), h("p", { class: "note" }, "No agent can read it, so nobody on your team can help with it yet. Open Sharing and let your team read it first."), h("div", {}, h("button", { class: "small", onclick: () => set("sharing") }, "Open Sharing")));
    const told = h("div", { class: "filetold", role: "status" });
    const box = askBox({
      placeholder: `Have your team write or change this ${f.kindWord}`,
      brief: (said) => ({ title: `${said}`.slice(0, 80), description: `${said}\n\nThis is about the ${f.kindWord} “${page.title}” (page ${f.id}). Read it first with the workspace tool. Put what you would change as a suggested change to that page, with one sentence saying why, so the owner can accept it or leave it. Do not write the change anywhere else.` }),
      onCreated: (item) => fill(told, h("div", { class: "banner" }, h("b", {}, `${item.ownerName} has it. `), "Its changes will show here for you to accept. You can keep writing.")),
    });
    const fillBox = (text: string) => {
      const area = box.querySelector("textarea") as HTMLTextAreaElement;
      area.value = text;
      area.dispatchEvent(new Event("input"));
      area.focus();
    };
    return h("div", { class: "filebox fileask" }, h("b", {}, "Ask your team about this file"), box, h("div", { class: "row wrap hometries" }, ["Make it shorter", "Check the spelling and grammar", "Make it friendlier", "What is missing from this?"].map((text) => h("button", { class: "chip hometry", onclick: () => fillBox(text) }, text))), told);
  };

  // ----- who may read and change it, as one question -----
  const sharing = () => {
    const now = page.access.private ? "private" : page.edit === "direct" && !page.protected ? "direct" : "suggest";
    const open = page.access.private ? { access: null } : {};
    const choice = (value: string, title: string, about: string, body: Record<string, unknown>, off = false) =>
      h("label", { class: `pickone ${value === now ? "on" : ""} ${off ? "off" : ""}` }, h("input", { type: "radio", name: "file-sharing", checked: value === now, disabled: off, onchange: () => f.patch(body) }), h("span", {}, h("b", {}, title), h("span", { class: "note small" }, about)));
    const guard = h("button", { class: `autotoggle ${page.protected ? "on" : ""}`, role: "switch", "aria-checked": String(Boolean(page.protected)), "aria-label": "Protected", onclick: () => f.patch({ protected: !page.protected }) });
    return h(
      "div",
      { class: "filebox filesharing" },
      h("b", {}, "What your team may do with this file"),
      h(
        "div",
        { class: "card pickcard" },
        choice("suggest", "Read it, and suggest changes", "You accept or leave each change. This is how files start.", { ...open, edit: "suggest" }),
        choice("direct", "Read it, and change it without asking", page.protected ? "Not while the file is protected." : "For working notes. Each change is kept in the file's earlier versions.", { ...open, edit: "direct" }, Boolean(page.protected)),
        choice("private", "Nothing: keep it private", "No agent can read it, and it is never sent to an AI service.", { access: { private: true } }),
      ),
      h("div", { class: "simplecard" }, h("div", { class: "secline" }, h("div", { class: "seclinewords" }, h("b", {}, "Protected"), h("span", { class: "note" }, "Your team can never change it without asking, whatever is chosen above. For prices, legal and people policies.")), guard)),
      h("details", { class: "taskmore" }, h("summary", {}, "Only some of your team"), h("div", { class: "filefold" }, f.some)),
      h("details", { class: "taskmore" }, h("summary", {}, "For companies with more people: levels and sensitivity"), h("div", { class: "filefold" }, f.levels)),
      h("details", { class: "taskmore" }, h("summary", {}, "More about this file: folder, comments, what uses it"), h("div", { class: "filefold" }, f.more)),
    );
  };

  const parts = [f.suggestions.length ? h("div", { class: "filebox" }, h("b", { class: "simplelabel needs" }, "Changes from your team ", h("span", { class: "simplecount" }, String(f.suggestions.length))), suggestionCards(f.suggestions, f.reload)) : null, ui.ws.side === "ask" && team ? ask() : null, ui.ws.side === "sharing" ? sharing() : null].filter(Boolean);
  const aside = h("aside", { class: "wspanel fileside", hidden: !parts.length }, parts);
  return { bar, aside, open: parts.length > 0 };
}
