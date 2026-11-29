// Agreeing to the Terms of Use: one screen, shown before anything else the first time Talqava is opened, and
// again when the terms change.
//
// A part of a screen in a file of its own. It takes the page's building blocks from app.ts.
import { api, app, attempt, brandLogo, fill, h } from "/app.js";
import { showLegal } from "/workspace.js";
import { termsLead, termsPoints } from "/app-lines.js";

/** Shows the screen. `then` runs once the owner has agreed. */
export function showTerms(terms, then) {
  const read = (id, words) => h("button", { class: "plain link", type: "button", onclick: () => showLegal(id) }, words);
  const agree = h("button", { class: "primary" }, "I agree");
  const form = h(
    "form",
    {
      class: "login termsgate",
      onsubmit: (e) => {
        e.preventDefault();
        agree.disabled = true;
        attempt(async () => {
          try {
            await api("POST", "terms");
          } finally {
            agree.disabled = false;
          }
          then();
        }, form);
      },
    },
    h("div", { class: "brand", role: "img", "aria-label": "Talqava Office" }, brandLogo({ mark: 48, word: 18 })),
    h("h2", {}, terms.changed ? "Our terms have changed" : "Before you start"),
    h("p", {}, termsLead(terms)),
    h("ul", {}, termsPoints().map((point) => h("li", {}, point))),
    h("p", { class: "note" }, "Read them in full: ", read("terms", "Terms of Use"), ", ", read("privacy", "Privacy Policy"), ", ", read("acceptable-use", "Acceptable Use Policy"), "."),
    agree,
    h("p", { class: "note small" }, "If you do not agree, close Talqava. You can read these again any time under Settings, About and legal."),
  );
  fill(app, form);
  agree.focus();
}
