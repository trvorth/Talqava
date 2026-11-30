// talqava-app.js: what an app's page uses to talk to Talqava Office.
//
// An app's page runs in a sealed frame. It cannot reach the internet, this computer or Office's own pages; the only
// way out is a message to Office, which does what the app asks only when the app's permissions allow it. This file
// wraps those messages in plain functions that give back promises:
//
//   const me = await talqava.ready;                 // { app, version, permissions, hasTeam }
//   const { people } = await talqava.contacts.list("dana");
//   await talqava.ui.toast("Saved.");
//
// It also keeps the page in Office's colours: light, dark and the owner's palette, as CSS variables on :root (see
// THEME_VARS in the README). `talqava pack` puts this file in every package; load it before the app's own script.
(() => {
  "use strict";
  const waiting = new Map();
  let next = 1;
  let started;
  const ready = new Promise((resolve) => (started = resolve));
  const themeWatchers = [];

  const applyTheme = (vars, scheme) => {
    const root = document.documentElement;
    for (const [k, v] of Object.entries(vars || {})) if (/^--[a-z0-9-]+$/.test(k) && typeof v === "string") root.style.setProperty(k, v);
    root.style.colorScheme = scheme === "dark" ? "dark" : "light";
    root.dataset.theme = scheme === "dark" ? "dark" : "light";
    for (const fn of themeWatchers) fn(scheme);
  };

  window.addEventListener("message", (e) => {
    // Only Office, the page this frame sits in, speaks to the app.
    if (e.source !== window.parent) return;
    const m = e.data;
    if (!m || m.talqava !== 1) return;
    if (m.event === "hello") return applyTheme(m.theme, m.scheme), started(m.info);
    if (m.event === "theme") return applyTheme(m.theme, m.scheme);
    const w = waiting.get(m.id);
    if (!w) return;
    waiting.delete(m.id);
    if (m.ok) w.resolve(m.value);
    else w.reject(new Error(m.error || "Office could not do that."));
  });

  /** Asks Office for one thing. Every helper below is this with a name. */
  const call = (name, ...args) =>
    new Promise((resolve, reject) => {
      const id = next++;
      waiting.set(id, { resolve, reject });
      window.parent.postMessage({ talqava: 1, id, call: name, args }, "*");
    });

  const talqava = {
    ready,
    call,
    /** Runs fn now with the current scheme ("light" or "dark") and again whenever it changes. */
    onTheme: (fn) => themeWatchers.push(fn),
    contacts: {
      list: (q = "") => call("contacts.list", q),
      person: (id) => call("contacts.person", id),
      addPerson: (p) => call("contacts.addPerson", p),
      updatePerson: (id, p) => call("contacts.updatePerson", id, p),
      removePerson: (id) => call("contacts.removePerson", id),
      addNote: (id, text) => call("contacts.addNote", id, text),
      importCsv: (csv) => call("contacts.importCsv", csv),
      updateCompany: (id, c) => call("contacts.updateCompany", id, c),
      removeCompany: (id) => call("contacts.removeCompany", id),
    },
    sales: {
      list: () => call("sales.list"),
      add: (d) => call("sales.add", d),
      update: (id, d) => call("sales.update", id, d),
      remove: (id) => call("sales.remove", id),
    },
    /** Documents and notes. Who may see one is changed in Office itself (ui.openFile), never by an app. */
    files: {
      list: (kind = "") => call("files.list", kind),
      get: (id) => call("files.get", id),
      add: (f) => call("files.add", f),
      save: (id, markdown, baseRev) => call("files.save", id, markdown, baseRev),
      update: (id, patch) => call("files.update", id, patch),
      remove: (id) => call("files.remove", id),
      clip: (url) => call("files.clip", url),
      /** Ready-made sets of workspace pages, and adding one. */
      templates: () => call("files.templates"),
      addTemplate: (id) => call("files.addTemplate", id),
    },
    /** Files from the computer, in the library. Opening one in the computer's own apps, and who may use it, stay with Office (ui.openFile("library:<id>")). */
    library: {
      list: () => call("library.list"),
      text: (id) => call("library.text", id),
      /** The file itself, as a Blob, to show with URL.createObjectURL. */
      raw: (id) => call("library.raw", id),
      /** Adds a File (or Blob) under name, which may carry sub-folders, into folder ("" for the top). */
      upload: (file, name, folder = "") => call("library.upload", file, name, folder),
      makeFolder: (parent, name) => call("library.makeFolder", parent, name),
      /** items: [{ kind: "file" | "folder", path }]; name renames a single item. */
      move: (items, to, name) => call("library.move", items, to, name),
      remove: (items) => call("library.remove", items),
    },
    /** A small store of the app's own, kept by Office and kept when the app is removed. */
    storage: {
      get: (key) => call("storage.get", key),
      set: (key, value) => call("storage.set", key, value),
      remove: (key) => call("storage.remove", key),
    },
    ui: {
      toast: (text) => call("ui.toast", text),
      /** Office's own question box. Resolves true or false. */
      confirm: (title, text, yes = "OK") => call("ui.confirm", { title, text, yes }),
      /** Opens one of Office's own pages, e.g. "apps". */
      open: (page) => call("ui.open", page),
      /** Opens a document or note in Office's full editor: who may see it, comments, attachments and history. */
      openFile: (id) => call("ui.openFile", id),
    },
    team: {
      /** Opens Office's new-task box with this filled in; the owner sends it, or not. */
      ask: (task) => call("team.ask", task),
    },
  };
  Object.freeze(talqava.contacts), Object.freeze(talqava.sales), Object.freeze(talqava.files), Object.freeze(talqava.library), Object.freeze(talqava.storage), Object.freeze(talqava.ui), Object.freeze(talqava.team);
  window.talqava = Object.freeze(talqava);
  window.parent.postMessage({ talqava: 1, event: "loaded" }, "*");
})();
