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
      /** People a filter finds: { q, kind, tags, company, place, has, addedWithin, quietFor, touchedWithin, starred, field, sort, list }. Gives { total, people }. */
      find: (filter = {}, offset = 0, limit = 200) => call("contacts.find", filter, offset, limit),
      /** Companies, tags, fields, saved lists, kinds and how many people there are. */
      overview: () => call("contacts.overview"),
      person: (id) => call("contacts.person", id),
      addPerson: (p) => call("contacts.addPerson", p),
      updatePerson: (id, p) => call("contacts.updatePerson", id, p),
      removePerson: (id) => call("contacts.removePerson", id),
      addNote: (id, text) => call("contacts.addNote", id, text),
      updateNote: (noteId, patch) => call("contacts.updateNote", noteId, patch),
      removeNote: (noteId) => call("contacts.removeNote", noteId),
      importCsv: (csv) => call("contacts.importCsv", csv),
      /** What a CSV or vCard file would bring in, before anything is saved. mapping: a field id per CSV column. */
      preview: (text, mapping) => call("contacts.preview", text, mapping),
      /** options: { mapping, twins: "skip" | "fill", tag } */
      importFile: (text, options = {}) => call("contacts.importFile", text, options),
      /** selection: { ids } or { filter }. Gives the file's text. */
      exportCsv: (selection = {}) => call("contacts.exportCsv", selection),
      exportVcard: (selection = {}) => call("contacts.exportVcard", selection),
      company: (id) => call("contacts.company", id),
      addCompany: (c) => call("contacts.addCompany", c),
      updateCompany: (id, c) => call("contacts.updateCompany", id, c),
      removeCompany: (id) => call("contacts.removeCompany", id),
      /** Recently removed: people and companies kept for 30 days. */
      removed: () => call("contacts.removed"),
      restore: (what, id) => call("contacts.restore", what, id),
      forget: (what, id) => call("contacts.forget", what, id),
      addTag: (name, color) => call("contacts.addTag", name, color),
      updateTag: (id, patch) => call("contacts.updateTag", id, patch),
      removeTag: (id) => call("contacts.removeTag", id),
      addField: (f) => call("contacts.addField", f),
      updateField: (id, patch) => call("contacts.updateField", id, patch),
      removeField: (id) => call("contacts.removeField", id),
      restoreField: (id) => call("contacts.restoreField", id),
      saveList: (name, filter, id) => call("contacts.saveList", name, filter, id),
      removeList: (id) => call("contacts.removeList", id),
      relate: (a, b, how, note) => call("contacts.relate", a, b, how, note),
      unrelate: (linkId) => call("contacts.unrelate", linkId),
      /** change: { tag, untag, kind, starred, remove } */
      bulk: (selection, change) => call("contacts.bulk", selection, change),
      twins: () => call("contacts.twins"),
      notTwins: (a, b) => call("contacts.notTwins", a, b),
      /** pick: which single fields to take from the one that goes, e.g. { name: "gone" } */
      merge: (keep, gone, pick = {}) => call("contacts.merge", keep, gone, pick),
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
      /** Finds words inside documents, notes, pages, sheets and decks: [{ page, title, heading, text }]. */
      search: (q) => call("files.search", q),
      /** Ready-made documents, sheets and decks, and making a new file from one. */
      officeTemplates: () => call("files.officeTemplates"),
      useOfficeTemplate: (id) => call("files.useOfficeTemplate", id),
      /** Ready-made sets of workspace pages, and adding one. */
      templates: () => call("files.templates"),
      addTemplate: (id) => call("files.addTemplate", id),
      /** Changes agents suggested to a file, waiting for the owner, and the owner's answer ("accept" or "decline"). */
      suggestions: (id) => call("files.suggestions", id),
      decide: (suggestionId, decision, replace = false) => call("files.decide", suggestionId, decision, replace),
      /** Brings in a Word, Excel or PowerPoint file (a File or Blob) as a document, sheet or deck. */
      importOffice: (file, name) => call("files.importOffice", file, name),
      /** Saves a file to the computer's downloads as "docx", "xlsx" or "pptx". */
      exportOffice: (id, kind) => call("files.exportOffice", id, kind),
    },
    /** Files from the computer, in the library. Opening one in the computer's own apps, and who may use it, stay with Office (ui.openFile("library:<id>")). */
    library: {
      list: () => call("library.list"),
      text: (id) => call("library.text", id),
      /** The file itself, as a Blob, to show with URL.createObjectURL. */
      raw: (id) => call("library.raw", id),
      /** Adds a File (or Blob) under name, which may carry sub-folders, into folder ("" for the top). */
      upload: (file, name, folder = "", replace = false) => call("library.upload", file, name, folder, replace),
      makeFolder: (parent, name) => call("library.makeFolder", parent, name),
      /** items: [{ kind: "file" | "folder", path }]; name renames a single item. */
      move: (items, to, name) => call("library.move", items, to, name),
      remove: (items) => call("library.remove", items),
      /** Saves files and folders to the computer's downloads: one file as it is, more as a zip. */
      download: (items) => call("library.download", items),
      /** Stars, a colour and tags on a file or folder: { starred, color, tags }. */
      mark: (path, patch) => call("library.mark", path, patch),
      /** Notes that a file was opened, for Recent. */
      opened: (path) => call("library.opened", path),
      /** Earlier versions of a file, newest first, and bringing one back (what is there now is kept as a version). */
      versions: (path) => call("library.versions", path),
      restoreVersion: (path, id) => call("library.restoreVersion", path, id),
      /** Finds words inside the files, as agents do. */
      search: (q) => call("library.search", q),
      /** What takes up room: by folder, by kind, and the largest files. */
      summary: () => call("library.summary"),
      /** Deleted files and folders, kept 30 days; putting one back, or removing it for good ("all" for everything). */
      deleted: () => call("library.deleted"),
      restore: (id) => call("library.restore", id),
      purge: (id) => call("library.purge", id),
      /** Copies files and folders into a folder; into their own folder, it makes duplicates. */
      copy: (items, to) => call("library.copy", items, to),
      /** Shows a folder ({ path }) or a file ({ id }) in the computer's own file browser. */
      show: (where) => call("library.show", where),
      /** Opens a document, picture, song or video in the computer's own app for it. */
      launch: (id) => call("library.launch", id),
      /**
       * Office's file picker: the owner chooses from their library and only that comes back, as
       * [{ id, name, path, type, size, file }] with the file as a Blob. Needs no permission. [] if they cancel.
       * options: { multiple: true, types: ["pdf", "docx"] }
       */
      pick: (options = {}) => call("library.pick", options),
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
      /**
       * Opens a file in Office's full editor: who may see it, comments, attachments and history. With where "app", it
       * opens where it is usually worked on instead: in the app that draws its kind (Sheets for a sheet), or in Office.
       * A library file is "library:<id>".
       */
      openFile: (id, where = "") => call("ui.openFile", id, where),
      /** Hands the owner a file to keep (a CSV, a vCard, a text file): Office saves it where their browser saves downloads. */
      save: (text, name, type = "text/plain") => call("ui.save", { text, name, type }),
      /** Opens the print box for a page the app hands over as HTML (no scripts run in it); it can be saved as a PDF there. */
      print: (html, title = "") => call("ui.print", { html, title }),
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
