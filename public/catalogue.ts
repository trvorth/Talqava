// The public catalogue on Add someone: agents other people have shared, tested before they were listed.
//
// A part of a screen in a file of its own. It takes the page's building blocks from app.ts; nothing here runs
// until the page has started. The list is fetched only when the owner asks to see it, because the request goes
// to GitHub.
import { POWER_NAMES, api, attempt, fill, h, keycap, loadCrew, loadOrgs, toast, ui } from "/app.js";
import { money } from "/words.js";
import { catalogueLine, madeBy } from "/app-lines.js";

/** Before adding: everything the agent is told and allowed, read from its own file. Resolves true when the owner says Add. */
async function cataloguePreview(listing) {
  const p = await api("GET", `marketplace/catalogue/${listing.id}/preview`);
  return new Promise<boolean>((resolve) => {
    const done = (yes) => (dialog.close(), dialog.remove(), resolve(yes));
    const can = p.powers.map((x) => POWER_NAMES[x] || x).join(", ") || "only the conversation";
    const dialog = h(
      "dialog",
      { class: "needs pvdialog" },
      h("h2", {}, p.onTeam ? `${p.title} is on your team` : `Add the ${p.title} to your team?`),
      h("p", { class: "note" }, `${madeBy(p)}, version ${p.version}, ${p.licence} licence, free`),
      h("p", {}, p.summary),
      h(
        "div",
        { class: "row wrap", style: "align-items: stretch" },
        p.will.length ? h("div", { class: "willbox will" }, h("div", { class: "label" }, "It will"), h("ul", {}, p.will.map((w) => h("li", {}, w)))) : null,
        p.wont.length ? h("div", { class: "willbox wont" }, h("div", { class: "label" }, "It will never"), h("ul", {}, p.wont.map((w) => h("li", {}, w)))) : null,
      ),
      h("p", { class: "note small" }, `Can use: ${can}. Asks you before changing anything. Up to ${p.spendPerTask != null ? money(p.spendPerTask) : "your default limit"} a task. Uses the AI model you chose.`),
      h("div", { class: "label" }, "Its instructions, in full"),
      h("pre", { class: "instructions", style: "white-space: pre-wrap; max-height: 220px; overflow-y: auto" }, p.instructions),
      h("p", { class: "note small" }, p.madeByTalqava ? "Talqava wrote this agent." : "Someone outside Talqava wrote this agent. It was tested before it was listed, and checked again on this computer just now, but read its instructions before you add it."),
      h(
        "div",
        { class: "row", style: "justify-content: flex-end" },
        h("button", { class: "plain", onclick: () => done(false) }, p.onTeam ? "Close" : "Cancel"),
        p.onTeam ? null : h("button", { class: "primary", onclick: () => done(true) }, "Add to your team"),
      ),
    );
    dialog.addEventListener("cancel", () => resolve(false));
    document.body.append(dialog);
    dialog.showModal();
  });
}

/**
 * The section itself. `whenAdded` is called after an agent joins the team, so the page around it can redraw.
 * Until the owner presses the button, nothing is fetched.
 */
export function catalogueSection(whenAdded) {
  const box = h("section", { class: "cataloguebox" });
  const load = async (again = false) => {
    fill(box, heading(), h("p", { class: "note" }, "Fetching the catalogue…"));
    try {
      ui.catalogue = await api("GET", `marketplace/catalogue${again ? "?again=1" : ""}`);
      draw();
    } catch (err) {
      // Nothing was fetched: the offer comes back with the reason under it, so it can be tried again.
      draw();
      box.append(h("div", { class: "banner error" }, (err as Error).message));
    }
  };
  const heading = () => h("h2", {}, "From the catalogue");
  const intro = () =>
    h(
      "div",
      { class: "card" },
      h("p", {}, "Agents other owners have shared, free. Each one is tested before it is listed, and checked again on this computer before it is added."),
      h("div", { class: "row wrap" }, h("button", { class: "small", onclick: () => load() }, "Show the catalogue"), h("span", { class: "note small" }, "This fetches the list from GitHub.")),
    );
  const add = (listing, button) =>
    attempt(async () => {
      if (!(await cataloguePreview(listing))) return;
      button.disabled = true;
      const bot = await api("POST", `marketplace/catalogue/${listing.id}/add`);
      await Promise.all([loadCrew(), loadOrgs()]);
      listing.onTeam = bot.id;
      toast(`${listing.title} is on your team.`);
      draw();
      whenAdded?.(bot);
    }, box);
  const card = (listing) => {
    const button = listing.onTeam ? h("button", { class: "small", disabled: true }, "✓ On your team") : h("button", { class: "small" }, "Add");
    if (!listing.onTeam) button.addEventListener("click", () => add(listing, button));
    return h(
      "article",
      { class: "card personcard" },
      h(
        "button",
        { class: "plain personhead", onclick: () => attempt(() => cataloguePreview(listing).then((yes) => (yes ? add(listing, button) : null)), box), title: "Read what this agent does, what it may do and its instructions" },
        keycap({ id: listing.id, title: listing.title, listing: { category: listing.category }, character: {} }, 44, ""),
        h("span", { class: "personname" }, h("b", {}, listing.title), h("span", { class: "note small" }, madeBy(listing))),
      ),
      h("p", { class: "note small personnow" }, listing.summary),
      h("div", { class: "row personend" }, h("span", { class: "grow note small" }, "Tested"), button),
    );
  };
  const draw = () => {
    const list = ui.catalogue;
    if (!list) return void fill(box, heading(), intro());
    fill(
      box,
      heading(),
      h("p", { class: "note" }, catalogueLine(list), " ", h("button", { class: "plain link small", onclick: () => load(true) }, "Check for new ones")),
      list.listings.length ? h("div", { class: "persongrid" }, list.listings.map(card)) : null,
    );
  };
  draw();
  return box;
}
