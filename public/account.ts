// The optional Talqava account: signing in from Settings, and the off-site copy of backups on Security › Backups.
//
// Nothing else in the app changes when someone signs in or out: the account only adds services that need a server.
import { api, attempt, fill, h, toast } from "/app.js";

import { when } from "/words.js";

const size = (n: number) => (n <= 0 ? "nothing" : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1000))} KB`);

/** Settings › General: sign in, who is signed in, and writing to support. */
export function accountSection(): HTMLElement {
  const box = h("div", { class: "accountbox" }, h("p", { class: "note" }, "Loading…"));
  const line = (title: string, about: string, control: Node | null) => h("div", { class: "secline" }, h("div", { class: "seclinewords" }, h("b", {}, title), about ? h("span", { class: "note" }, about) : null), control);

  const draw = async () => {
    let s: any;
    try {
      s = await api("GET", "account");
    } catch (err) {
      return fill(box, h("div", { class: "banner error" }, (err as Error).message));
    }
    if (s.off) return fill(box, h("div", { class: "simplecard" }, line("Talqava account", "Turned off on this computer. Everything in Talqava works without one.", null)));

    if (s.waiting) {
      const code = h("input", { inputmode: "numeric", autocomplete: "one-time-code", maxlength: 7, placeholder: "123456", "aria-label": "The 6-digit code from the email", class: "accountemail" }) as HTMLInputElement;
      const go = () =>
        attempt(async () => {
          const r = await api("POST", "account/sign-in/check", { code: code.value });
          if (r.signedIn) toast(`Signed in as ${r.email}.`);
          draw();
        }, box);
      code.addEventListener("keydown", (e: KeyboardEvent) => e.key === "Enter" && go());
      fill(
        box,
        h(
          "div",
          { class: "simplecard" },
          h(
            "div",
            { class: "secline" },
            h(
              "div",
              { class: "seclinewords" },
              h("b", {}, `Check your email: ${s.waiting.email}`),
              h("span", { class: "note" }, "We sent a 6-digit code. Type it here. The code works for a short time and only once."),
              s.waiting.phrase ? h("span", { class: "note" }, "The email also shows these words. Check they are the same before you type the code:") : null,
              s.waiting.phrase ? h("span", { class: "accountcode" }, s.waiting.phrase) : null,
            ),
            h("button", { class: "small", onclick: () => attempt(async () => (await api("POST", "account/sign-in/cancel"), draw()), box) }, "Cancel"),
          ),
          h("div", { class: "row" }, code, h("button", { class: "small primary", onclick: go }, "Sign in")),
        ),
      );
      return code.focus();
    }

    if (!s.signedIn) {
      const email = h("input", { type: "email", autocomplete: "email", placeholder: "you@example.com", "aria-label": "Your email address", class: "accountemail" });
      const go = () => attempt(async () => (await api("POST", "account/sign-in", { email: email.value }), draw()), box);
      email.addEventListener("keydown", (e: KeyboardEvent) => e.key === "Enter" && go());
      return fill(
        box,
        h(
          "div",
          { class: "simplecard" },
          line("You do not need an account", `Everything in Talqava works without one, and nothing is sent to us. An account adds an off-site copy of your encrypted backups, which we cannot open, and a private way to write to support.`, null),
          h("div", { class: "secline" }, h("div", { class: "seclinewords" }, h("b", {}, "Sign in or make an account"), h("span", { class: "note" }, "We email you a code. There is no password to remember.")), h("span", { class: "row" }, email, h("button", { class: "small primary", onclick: go }, "Email me a code"))),
        ),
      );
    }

    // Signed in. What the service has is fetched as well; the page works from what is kept here if it cannot be reached.
    let d: any = null;
    let problem = "";
    try {
      d = await api("GET", "account/details");
    } catch (err) {
      problem = (err as Error).message;
      const again = await api("GET", "account").catch(() => s);
      if (!again.signedIn) return draw();
    }
    const subject = h("input", { placeholder: "What it is about", "aria-label": "Subject", maxlength: 120 });
    const message = h("textarea", { rows: 4, placeholder: "Your message. We answer by email.", "aria-label": "Message" }) as HTMLTextAreaElement;
    const support = h(
      "details",
      { class: "connmore" },
      h("summary", {}, "Write to support"),
      h("div", { class: "composeform" }, subject, message, h("button", { class: "small primary", onclick: () => attempt(async () => ((r) => (toast(`Sent. We will answer by email to ${r.email}.`), (subject.value = ""), (message.value = "")))(await api("POST", "account/support", { subject: subject.value, message: message.value })), box) }, "Send")),
    );
    const remove = () => {
      const typed = prompt(`Ask for your Talqava account to be deleted?\n\nWe are asked to delete the account and everything ${s.site} keeps for it, including your off-site backups. A person does this, so it is not immediate. You are signed out now. Your data on this computer, and backups in your own folder, are not touched.\n\nType your email address to ask:`);
      if (typed) attempt(async () => (await api("POST", "account/delete", { confirm: typed }), toast("Your request was sent, and you are signed out."), draw()), box);
    };
    fill(
      box,
      problem ? h("div", { class: "banner" }, problem) : null,
      h(
        "div",
        { class: "simplecard" },
        line(`Signed in as ${d?.email ?? s.email}`, `${d?.name ? `${d.name}. ` : ""}Since ${when(s.since)}.${d?.space ? ` Off-site backups use ${size(d.space.used)} of ${size(d.space.cap)}.` : ""}`, h("button", { class: "small", onclick: () => attempt(async () => (await api("POST", "account/sign-out"), toast("Signed out. Nothing on this computer changed."), draw()), box) }, "Sign out")),
        d?.devices?.length ? line("Signed in on", d.devices.map((x: any) => `${x.device || "A computer"}${x.this ? " (this one)" : ""}, last used ${when(x.lastUsed)}`).join("; "), null) : null,
        line("Off-site backup", s.offsite ? "Each nightly backup is also sent off-site." : "Set it up under Security › Backups.", null),
      ),
      support,
      h("p", { class: "note small" }, h("button", { class: "plain link", onclick: remove }, "Ask to delete my account"), ` and everything ${s.site} keeps for it.`),
    );
  };
  draw();
  return box;
}

/** Security › Backups: the off-site copy, for someone signed in. Says how to start for someone who is not. */
export function offsiteSection(): HTMLElement {
  const box = h("section", { class: "isec" }, h("h2", {}, "Off-site copy"));
  const draw = async () => {
    const s = await api("GET", "account").catch(() => null);
    if (!s || s.off) return fill(box);
    if (!s.signedIn)
      return fill(box, h("h2", {}, "Off-site copy"), h("div", { class: "card form" }, h("p", { class: "note" }, `Optional: with a free Talqava account, your backups can also be kept by ${s.site}, still encrypted with your passphrase, so we cannot open them. Sign in under Settings › General. Without an account, keep your backup folder somewhere that is copied off this computer.`)));
    let o: any;
    try {
      o = await api("GET", "account/backups");
    } catch (err) {
      return fill(box, h("h2", {}, "Off-site copy"), h("div", { class: "banner error" }, (err as Error).message));
    }
    const act = (fn: () => Promise<any>, said: (r: any) => string) => attempt(async () => ((r) => (toast(said(r)), draw(), document.dispatchEvent(new CustomEvent("talqava:backups"))))(await fn()), box);
    const send = h("button", { class: "small primary" }, "Send the newest backup now");
    send.addEventListener("click", () => {
      send.disabled = true;
      send.textContent = "Sending…";
      act(() => api("POST", "account/backups"), (r) => (r.already ? `${r.name} was already kept off-site.` : `Sent ${r.name} (${size(r.bytes)}).`)).finally(() => ((send.disabled = false), (send.textContent = "Send the newest backup now")));
    });
    fill(
      box,
      h("h2", {}, "Off-site copy"),
      h(
        "div",
        { class: "card form" },
        h("div", { class: "row" }, h("b", { class: "grow" }, `Kept by ${s.site}`), h("span", { class: `chip ${o.offsite ? "on" : ""}` }, o.offsite ? "Every night" : "By hand")),
        h("p", { class: "note" }, `Your backups, exactly as they are on this computer: encrypted with your passphrase, which never leaves this computer. ${s.site} keeps the newest ${o.space.keep} that fit in ${size(o.space.cap)}. You are using ${size(o.space.used)}.`),
        h("div", { class: "row wrap" }, send, h("label", { class: "power" }, h("input", { type: "checkbox", checked: o.offsite, onchange: (e: Event) => act(() => api("PUT", "account/offsite", { on: (e.target as HTMLInputElement).checked }), (r) => (r.offsite ? "Each nightly backup will also be sent off-site." : "Nightly backups stay on this computer only.")) }), "Send each nightly backup too")),
        o.backups.length
          ? h(
              "div",
              { class: "backuplist" },
              h("div", { class: "label" }, "Kept off-site"),
              o.backups.map((b: any) =>
                h(
                  "div",
                  { class: "row backuprow" },
                  h("div", { class: "grow" }, h("b", {}, when(b.madeAt)), h("span", { class: "note small" }, `, ${size(b.bytes)}, ${b.name}`)),
                  h("button", { class: "small", onclick: () => act(() => api("POST", `account/backups/${b.id}/fetch`), (r) => (r.already ? "That backup is already on this computer." : `Brought back as ${r.name}. Restore it from Your backups above.`)) }, "Bring back to this computer"),
                  h("button", { class: "small plain", onclick: () => confirm(`Remove the off-site copy of ${b.name}? Backups on this computer are not touched.`) && act(() => api("DELETE", `account/backups/${b.id}`), () => "Removed.") }, "Remove"),
                ),
              ),
            )
          : h("p", { class: "note small" }, "Nothing is kept off-site yet."),
        h("p", { class: "note small" }, "To restore from an off-site copy, bring it back to this computer first; then test or restore it as usual. You need your passphrase."),
      ),
    );
  };
  draw();
  return box;
}
