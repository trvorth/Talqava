// Agreeing to the Terms of Use: one page, shown before anything else the first time Talqava is opened, and
// again when the terms change.
//
// The page uses the whole window: the main points at the top, then the Terms of Use, the Privacy Policy and the
// Acceptable Use Policy in full, one at a time, in a reader that scrolls. The I agree button stays in view at the
// bottom. A part of a screen in a file of its own. It takes the page's building blocks from app.ts.
import { api, app, attempt, brandLogo, fill, h } from "/app.js";
import { renderMarkdown } from "/markdown.js";
import { termsLead, termsPoints } from "/app-lines.js";

/** The documents agreed to, in the order their tabs are shown. */
const DOCS = [
  ["terms", "Terms of Use"],
  ["privacy", "Privacy Policy"],
  ["acceptable-use", "Acceptable Use Policy"],
];
/** A link inside one document to another opens it in the same reader. */
const FILES: Record<string, string> = { "TERMS.md": "terms", "PRIVACY.md": "privacy", "ACCEPTABLE_USE.md": "acceptable-use" };

/** Shows the page. `then` runs once the owner has agreed. */
export function showTerms(terms: { effective?: string; changed?: boolean }, then: () => void) {
  const reader = h("article", { class: "md legaldoc termsdoc", tabindex: "0", "aria-live": "polite" });
  const tabs = DOCS.map(([id, title]) => h("button", { type: "button", role: "tab", class: "termstab", "data-doc": id, onclick: () => open(id) }, title));
  const kept = new Map<string, string>();

  async function open(id: string) {
    for (const tab of tabs) tab.setAttribute("aria-selected", String(tab.dataset.doc === id));
    reader.setAttribute("aria-label", DOCS.find(([d]) => d === id)?.[1] ?? "");
    if (!kept.has(id)) {
      fill(reader, h("p", { class: "note" }, "Opening…"));
      try {
        const doc = await api("GET", `legal/${encodeURIComponent(id)}`);
        kept.set(id, doc.markdown);
      } catch {
        return fill(reader, h("p", { class: "note" }, "This document could not be opened. You can read it later under Settings, About and legal."));
      }
    }
    // The document's own first heading is the tab's name, already shown.
    fill(reader, renderMarkdown((kept.get(id) ?? "").replace(/^#\s+[^\n]*\n+/, "")));
    reader.scrollTop = 0;
  }
  reader.addEventListener("click", (e: MouseEvent) => {
    const a = (e.target as HTMLElement).closest("a[href]") as HTMLAnchorElement | null;
    if (!a) return;
    const href = a.getAttribute("href") ?? "";
    const name = (a.dataset.doc ?? href).split(/[/#]/).filter(Boolean).find((p) => FILES[p]);
    if (name) return e.preventDefault(), open(FILES[name]);
    if (/^https?:/.test(href)) a.target = "_blank";
  });

  const agree = h("button", { class: "primary termsagree" }, "I agree");
  const page = h(
    "form",
    {
      class: "termspage",
      onsubmit: (e: Event) => {
        e.preventDefault();
        agree.disabled = true;
        attempt(async () => {
          try {
            await api("POST", "terms");
          } finally {
            agree.disabled = false;
          }
          then();
        }, page);
      },
    },
    h(
      "div",
      { class: "termsscroll" },
      h(
        "div",
        { class: "termsinner" },
        h("div", { class: "brand", role: "img", "aria-label": "Talqava Office" }, brandLogo({ mark: 40, word: 16 })),
        h("h1", {}, terms.changed ? "Our terms have changed" : "Before you start"),
        h("p", { class: "termslead" }, termsLead(terms)),
        h("ul", { class: "termspoints" }, termsPoints().map((point) => h("li", {}, point))),
        h("h2", {}, "Read them in full"),
        h("div", { class: "termstabs", role: "tablist", "aria-label": "Documents" }, tabs),
        reader,
      ),
    ),
    h(
      "div",
      { class: "termsfoot" },
      h(
        "div",
        { class: "termsinner row" },
        h("p", { class: "note small grow" }, `By choosing I agree, you accept the Terms of Use${terms.effective ? ` dated ${terms.effective}` : ""}, the Privacy Policy and the Acceptable Use Policy. Your answer is saved in your settings, and a record with nothing about you in it is sent to talqava.com. If you do not agree, close Talqava.`),
        agree,
      ),
    ),
  );
  fill(app, page);
  open("terms");
  agree.focus();
}
