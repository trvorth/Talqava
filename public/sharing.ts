// Settings › General: sharing the organization with other people (see src/local/cloud/link.ts).
//
// Three steps, shown one at a time: set up your keys (once per account), share the organization (or join one you
// were invited to), then the people in it and how the organization gets back in if keys are lost.
import { api, attempt, fill, h, toast } from "/app.js";

const ROLE_WORDS: Record<string, string> = { owner: "Owner", admin: "Administrator", manager: "Manager", member: "Member", auditor: "Auditor" };
const ROLE_ABOUT: Record<string, string> = {
  admin: "Everything except billing and the owner. Lets new people in.",
  manager: "Changes the chart, budgets and routines.",
  member: "Gives tasks and edits pages, documents and notes.",
  auditor: "Reads everything, changes nothing.",
};

/** Shows a recovery code once, with a plain request to print or write it down. */
function showKit(box: HTMLElement, code: string, then: () => void) {
  const print = () => {
    const w = window.open("", "_blank", "width=640,height=480");
    if (!w) return toast("Allow the pop-up to print, or write the code down.");
    w.document.title = "Talqava emergency kit";
    w.document.body.innerHTML = "";
    const add = (tag: string, text: string) => w.document.body.appendChild(Object.assign(w.document.createElement(tag), { textContent: text }));
    add("h1", "Talqava emergency kit");
    add("p", "This code gets you back into your shared organization if you lose your passphrase and every administrator is locked out. Keep it somewhere safe, away from your computer.");
    add("pre", code).setAttribute("style", "font-size:20px;letter-spacing:2px;white-space:pre-wrap");
    add("p", `Printed ${new Date().toLocaleDateString()}.`);
    w.print();
  };
  fill(
    box,
    h(
      "div",
      { class: "simplecard" },
      h("div", { class: "secline" }, h("div", { class: "seclinewords" }, h("b", {}, "Print your emergency kit now"), h("span", { class: "note" }, "This code is shown once and kept nowhere else. Without it, and with every administrator locked out, the organization's shared data can only come back through Talqava recovery, if it is on."), h("span", { class: "accountcode", style: "font-size:15px;word-break:break-all" }, code))),
      h("div", { class: "row" }, h("button", { class: "small primary", onclick: print }, "Print it"), h("button", { class: "small", onclick: () => confirm("Have you printed or written down the code? It will not be shown again.") && then() }, "I have kept it")),
    ),
  );
}

export function sharingSection(): HTMLElement {
  const box = h("div", { class: "accountbox" }, h("p", { class: "note" }, "Loading…"));
  const line = (title: string, about: string, control: Node | null) => h("div", { class: "secline" }, h("div", { class: "seclinewords" }, h("b", {}, title), about ? h("span", { class: "note" }, about) : null), control);
  const act = (fn: () => Promise<any>, said?: (r: any) => string) => attempt(async () => ((r) => (said && toast(said(r)), draw()))(await fn()), box);

  const draw = async () => {
    let s: any;
    try {
      s = await api("GET", "sharing");
    } catch (err) {
      return fill(box, h("div", { class: "banner error" }, (err as Error).message));
    }
    // Switched off until the Team plans open: the section and its heading are not shown at all.
    if (!s.available) return (box.hidden = true), box.previousElementSibling instanceof HTMLElement && (box.previousElementSibling.hidden = true);
    if (!s.signedIn) return fill(box, h("div", { class: "simplecard" }, line("Work together", "Sign in to a Talqava account above to share this organization with other people. Everything is encrypted on your computer first: Talqava cannot read it.", null)));

    // Step 1: keys.
    if (!s.keys.onThisComputer) {
      const pass = h("input", { type: "password", autocomplete: s.keys.onAccount ? "current-password" : "new-password", placeholder: "At least 12 characters", "aria-label": "Your Talqava passphrase" }) as HTMLInputElement;
      if (!s.keys.onAccount)
        return fill(
          box,
          h(
            "div",
            { class: "simplecard" },
            line("Set up your keys", "Shared work is encrypted with keys only you and the people you share with hold. Choose a passphrase to lock them; you type it once on each computer.", h("span", { class: "row" }, pass, h("button", { class: "small primary", onclick: () => act(() => api("POST", "sharing/keys/set-up", { passphrase: pass.value }), (r) => `Keys set up. Your check code is ${r.code}.`) }, "Set up"))),
          ),
        );
      const reset = () => {
        const fresh = prompt("Forgot your passphrase?\n\nMake new keys. Shared organizations let you in again once an administrator opens Talqava. Anything only you could open is lost.\n\nType a new passphrase (at least 12 characters):");
        if (fresh && prompt("Type RESET to make new keys:") === "RESET") act(() => api("POST", "sharing/keys/reset", { passphrase: fresh, confirm: "RESET" }), () => "New keys made. An administrator will let you back in.");
      };
      return fill(
        box,
        h(
          "div",
          { class: "simplecard" },
          line("Unlock your keys on this computer", "Type the passphrase you chose when you set up your keys.", h("span", { class: "row" }, pass, h("button", { class: "small primary", onclick: () => act(() => api("POST", "sharing/keys/unlock", { passphrase: pass.value }), () => "Unlocked.") }, "Unlock"))),
          line("Forgot it?", "Make new keys. Shared organizations let you in again; anything only you could open is lost.", h("button", { class: "small plain", onclick: reset }, "Make new keys")),
        ),
      );
    }

    const joinRows = s.joinable.map((o: any) => line(o.name, `You were added as ${ROLE_WORDS[o.role]}.`, h("button", { class: "small", onclick: () => act(() => api("POST", `sharing/join/${o.id}`), (r) => (r.waiting ? "Joined. Its work arrives once an administrator lets you in." : "Joined.")) }, "Open it here")));

    // Step 2: share the active organization.
    if (!s.cloud) {
      const recovery = h("input", { type: "checkbox", checked: true }) as HTMLInputElement;
      return fill(
        box,
        h(
          "div",
          { class: "simplecard" },
          line(`Share ${s.org.name}`, "Invite people to work in it with you. Their computers keep their own copy and stay in step. Only the people in it can read it.", h("button", { class: "small primary", onclick: () => attempt(async () => ((r) => showKit(box, r.recoveryCode, draw))(await api("POST", "sharing/share", { recovery: recovery.checked })), box) }, "Share it")),
          line("Talqava recovery", "If you lose your printed code and every administrator is locked out, Talqava can let you back in after identity checks and a 7-day notice to everyone. Untick to make sure nobody, not even Talqava, ever can.", h("label", { class: "power" }, recovery, "On")),
          ...joinRows,
          line("Your check code", `${s.keys.code}. Someone letting you in can compare it with theirs.`, null),
        ),
      );
    }

    // Step 3: the people, and the way back in.
    const c = s.cloud;
    const leads = c.role === "owner" || c.role === "admin";
    const email = h("input", { type: "email", placeholder: "name@example.com", "aria-label": "Their email address" }) as HTMLInputElement;
    const role = h("select", { "aria-label": "Their role" }, ...["member", "manager", "admin", "auditor"].map((r) => h("option", { value: r, title: ROLE_ABOUT[r] }, ROLE_WORDS[r]))) as HTMLSelectElement;
    const person = (p: any) =>
      line(
        `${p.name || p.email}${p.you ? " (you)" : ""}`,
        `${ROLE_WORDS[p.role]}. ${!p.joined ? "Invited; has not accepted yet." : p.waiting ? "Waiting to be let in. Opening Talqava here does it." : p.email}`,
        leads && !p.you && p.role !== "owner"
          ? h(
              "span",
              { class: "row" },
              h("select", { "aria-label": `Role of ${p.email}`, onchange: (e: Event) => act(() => api("PUT", `sharing/people/${p.userId}/role`, { role: (e.target as HTMLSelectElement).value }), () => "Role changed.") }, ...["admin", "manager", "member", "auditor"].map((r) => h("option", { value: r, selected: r === p.role }, ROLE_WORDS[r]))),
              c.role === "owner" && p.joined && !p.waiting ? h("button", { class: "small plain", onclick: () => confirm(`Make ${p.email} the owner of this organization? You become an administrator, billing moves to them, and they print a new emergency kit.`) && act(() => api("POST", `sharing/people/${p.userId}/hand-over`), () => "Handed over.") }, "Make owner") : null,
              h("button", { class: "small plain", onclick: () => confirm(`Remove ${p.email}? Their access ends now and the keys are replaced. What they already had on their computer stays with them.`) && act(() => api("DELETE", `sharing/people/${p.userId}`), () => "Removed, and the keys were replaced.") }, "Remove"),
            )
          : null,
      );
    const recover = () => {
      const code = prompt("Type the code from your printed emergency kit:");
      if (code) attempt(async () => ((r) => showKit(box, r.recoveryCode, draw))(await api("POST", "sharing/recover", { code })), box);
    };
    fill(
      box,
      h(
        "div",
        { class: "simplecard" },
        line(`${s.org.name} is shared`, `You are ${ROLE_WORDS[c.role].toLowerCase()}. ${c.plan === "none" ? "No paid plan yet: only you are in it." : `${c.people.filter((p: any) => p.joined).length} of ${c.seats} seats used.`}`, h("button", { class: "small", onclick: () => act(() => api("POST", "sharing/sync"), (r) => (r.waiting ? "Waiting for an administrator to let you in." : `In step. ${r.received} changes came in.${r.newAgents?.length ? ` ${r.newAgents.length} new ${r.newAgents.length === 1 ? "agent" : "agents"} arrived. They ask before every change, and what they may do is off until you switch it on.` : ""}${r.askAgain?.length ? ` ${r.askAgain.length} ${r.askAgain.length === 1 ? "agent was" : "agents were"} given new instructions by someone else, so ${r.askAgain.length === 1 ? "it asks" : "they ask"} before changes again.` : ""}${r.files?.copies.length ? ` ${r.files.copies.length} ${r.files.copies.length === 1 ? "document was" : "documents were"} changed here and elsewhere at once, so both versions are in the library.` : ""}${r.files?.tooBig.length ? ` ${r.files.tooBig.length} ${r.files.tooBig.length === 1 ? "document is" : "documents are"} over 25 MB and stay on this computer only.` : ""}${r.missingAgents.length ? ` ${r.missingAgents.length} positions wait for agents this computer does not have.` : ""}`)) }, "Bring up to date")),
        ...c.people.map(person),
        leads ? line("Invite someone", "They get an email, and join from their own Talqava.", h("span", { class: "row" }, email, role, h("button", { class: "small primary", onclick: () => act(() => api("POST", "sharing/people", { email: email.value, role: role.value }), () => `Invited ${email.value}.`) }, "Invite"))) : null,
      ),
      h(
        "div",
        { class: "simplecard" },
        c.role === "owner" && !c.hasRecoveryKit ? h("div", { class: "banner" }, "There is no printed way back in right now.", h("button", { class: "small primary", onclick: () => attempt(async () => ((r) => showKit(box, r.recoveryCode, draw))(await api("POST", "sharing/recovery-kit")), box) }, "Make and print a new kit")) : null,
        line("Emergency kit", c.role === "owner" ? "Your printed code. Lost it? Make a new one; the old one stops working." : "The owner keeps a printed code for when every administrator is locked out.", c.role === "owner" ? h("span", { class: "row" }, h("button", { class: "small", onclick: () => confirm("Make a new emergency kit? The old printed code stops working.") && attempt(async () => ((r) => showKit(box, r.recoveryCode, draw))(await api("POST", "sharing/recovery-kit")), box) }, "New kit"), h("button", { class: "small plain", onclick: recover }, "Use my printed code")) : null),
        line(
          "Talqava recovery",
          c.recovery ? "On. If every key is lost, Talqava can let the owner back in after identity checks, a 7-day notice to everyone here and two approvals at Talqava." : "Off. Nobody can recover this organization if every key is lost. Not even Talqava.",
          c.role === "owner" ? h("button", { class: "small", onclick: () => confirm(c.recovery ? "Turn Talqava recovery off? If you then lose your printed code and every administrator is locked out, the shared data is gone for good." : "Turn Talqava recovery on? Talqava will keep a sealed, offline copy of this organization's key.") && act(() => api("PUT", "sharing/talqava-recovery", { on: !c.recovery }), () => (c.recovery ? "Talqava recovery is off." : "Talqava recovery is on.")) }, c.recovery ? "Turn off" : "Turn on") : null,
        ),
      ),
      ...joinRows,
      h("p", { class: "note small" }, `Your check code: ${s.keys.code}. `, h("button", { class: "plain link", onclick: () => confirm(`Stop sharing ${s.org.name} on this computer? It stays here as it is now, and stays shared for everyone else.`) && act(() => api("POST", "sharing/unlink"), () => "This computer no longer shares it.") }, "Stop sharing on this computer")),
    );
  };
  draw();
  return box;
}
