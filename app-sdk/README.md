# @talqava/app-sdk

Build apps for [Talqava Office](https://talqava.com). This is the app contract: what an app is, what it may ask Office for, and the tools to check, pack and sign one.

Talqava Office comes with no apps. The owner adds each one from the **app catalog**, after Office shows what the app keeps, what it may use, what it may do and who made it. An app can be removed at any time, and nothing it holds is lost.

> This toolkit lives in `app-sdk/` of [Talqava/Talqava](https://github.com/Talqava/Talqava) until it moves to its own repository, [Talqava/app-sdk](https://github.com/Talqava/app-sdk), and is published to npm as `@talqava/app-sdk`.

## An app is a folder

```
my-app/
  talqava-app.json   what the app is and what it may do
  index.html         its page
  app.js             its code
  app.css            its look
```

### talqava-app.json

```json
{
  "id": "contacts",
  "name": "Contacts",
  "full": "Talqava Contacts",
  "version": "1.0.0",
  "about": "Your customers, leads and suppliers, and the notes about them.",
  "glyph": "contacts",
  "maker": "Talqava",
  "licence": "MIT",
  "source": "https://github.com/Talqava/apps",
  "keeps": "Names, email addresses, phone numbers, companies and notes, on this computer.",
  "uses": "Nothing outside this computer.",
  "team": "Your agents may look people up. Adding someone, changing them or writing a note waits for your yes.",
  "permissions": ["contacts.read", "contacts.write", "team.ask"],
  "screens": "frame",
  "entry": "index.html",
  "office": "0.1.0"
}
```

| Field | What it is |
| --- | --- |
| `id` | 2 to 31 lower case letters, digits and dashes, starting with a letter. Never changes. |
| `version` | `major.minor.patch`. A higher version replaces a lower one, and the app's data is kept. |
| `name`, `full`, `about` | How the app is named and described on the Apps page. Plain words. |
| `keeps`, `uses`, `team` | Shown before the app is added: what it keeps, what outside this computer it uses, and what the owner's agents may do with it. |
| `maker`, `licence`, `source` | Who made it, its licence, and where its code can be read (https). |
| `permissions` | What it may ask Office for (below). An app that needs none lists `[]`. |
| `screens` | `"frame"`: the app's own page, in a sealed frame. `"office"` is only for Talqava's own apps whose screens are still drawn by Office. |
| `entry` | The page Office opens, for `"frame"`. An `"office"` app may name one too, for the screens that have already moved into it. |
| `frames` | For an `"office"` app with an `entry`: which of Office's screens it now draws itself (`office` for All files, `notes`, `docs`, `library`, `workspace`, `sheets`, `slides`). The page learns which one from `info.screen`, and the file Office asked to open from `info.open`. |
| `office` | The oldest Talqava Office it works with. |

Check a manifest with `npx talqava-app check my-app`.

## Permissions

An app may do only what it lists, and Office refuses anything else, whatever the app's code asks.

| Permission | What the owner is told |
| --- | --- |
| `contacts.read` | See the people and companies in Contacts |
| `contacts.write` | Add, change, merge and remove people and companies in Contacts, their tags, fields and lists, and write notes about them |
| `sales.read` | See the deals in your sales pipeline |
| `sales.write` | Add, change and remove deals |
| `files.read` | See your documents, notes, pages and files |
| `files.write` | Make and change documents, notes, pages and files |
| `team.ask` | Hand work to your team. You see the task and say yes before it starts |

Every app also has a small store of its own (`talqava.storage`, up to 1 MB), kept by Office and kept when the app is removed.

When a new version asks for more permissions, Office says what before it updates.

## The sealed frame

An app's page runs in a frame that is sandboxed (scripts only: no same origin, no pop-ups, no forms, no top-level navigation) and whose page rules let it reach no address at all: no `fetch`, no images or fonts from anywhere, no other scripts. Office's server also refuses any request from it. So an app's page:

- talks to Office only through `talqava-app.js` (below);
- puts its images inline (`data:` addresses) and uses the system's fonts;
- loads its own scripts and styles with `<script src="app.js">` and `<link rel="stylesheet" href="app.css">`, which Office puts inline when it opens the page. Scripts are allowed by their SHA-256, so only the signed package's own scripts run;
- does not use `onclick="…"` attributes or `eval`: use `addEventListener`;
- cannot use `alert`, `confirm` or `prompt`: use `talqava.ui.confirm`, or a `<dialog>` of its own;
- sets text with `textContent` (or the `h()` helper in [Contacts](../apps/contacts/app.js)), never `innerHTML` with data in it.

## talqava-app.js

`talqava-app pack` puts this file in every package. Load it before your own script:

```html
<script src="talqava-app.js"></script>
<script src="app.js"></script>
```

It defines `window.talqava`. Every call gives back a promise, and is refused with a plain sentence when the app's permissions do not allow it.

```js
const me = await talqava.ready; // { app, screen, open, version, permissions, hasTeam, kinds } (kinds: the kinds of file an added app opens)

await talqava.contacts.list(q);              // { people, companies }: everyone, or everyone a few words find
await talqava.contacts.find(filter, offset, limit); // { total, people }; filter: { q, kind, tags, company, place, has, addedWithin, quietFor, touchedWithin, starred, field, sort, list }
await talqava.contacts.overview();           // { total, companies, tags, fields, lists, kinds, links, removed }
await talqava.contacts.person(id);           // { person, notes, relations, history, company }
await talqava.contacts.addPerson({ name, emails: [{ label, value }], phones, addresses, links, company, role, kind, tags, custom, ... });
await talqava.contacts.updatePerson(id, { ... }); // only what is given changes; the history says what did
await talqava.contacts.removePerson(id);     // to Recently removed, for 30 days
await talqava.contacts.addNote(id, text);
await talqava.contacts.updateNote(noteId, { text, pinned });
await talqava.contacts.removeNote(noteId);
await talqava.contacts.preview(fileText, mapping); // what a CSV or vCard would bring in; saves nothing
await talqava.contacts.importFile(fileText, { mapping, twins: "skip" | "fill", tag });
await talqava.contacts.exportCsv({ ids } | { filter }); // the file's text; hand it over with ui.save
await talqava.contacts.exportVcard({ ids } | { filter });
await talqava.contacts.company(id);          // { company, people, history }
await talqava.contacts.addCompany({ name, website, industry, phone, email, address, tags, custom });
await talqava.contacts.updateCompany(id, { ... });
await talqava.contacts.removeCompany(id);
await talqava.contacts.removed();            // { people, companies } in Recently removed
await talqava.contacts.restore("person" | "company", id);
await talqava.contacts.forget("person" | "company", id); // Office asks the owner first; refused with "Not removed." if they say no
await talqava.contacts.addTag(name, color);  // also updateTag(id, { name, color }), removeTag(id)
await talqava.contacts.addField({ applies: "person" | "company", label, type, options }); // also updateField, removeField, restoreField
await talqava.contacts.saveList(name, filter, id); // also removeList(id)
await talqava.contacts.relate(a, b, how, note); // how: reports, assistant, partner, referred, family, other; unrelate(linkId)
await talqava.contacts.bulk({ ids } | { filter }, { tag, untag, kind, starred, remove });
await talqava.contacts.twins();              // [{ a, b, why }]; notTwins(a, b)
await talqava.contacts.merge(keepId, goneId, { name: "gone" }); // notes, links and Sales deals move to the one kept

await talqava.sales.list();                 // { deals, stages }
await talqava.sales.add({ title, stage, value, person, closeBy, note });
await talqava.sales.update(id, { ... });
await talqava.sales.remove(id);

await talqava.files.list(kind);             // { files, folders, notebooks, tags }; kind "note", "doc", "sheet", "deck", "page" (the Workspace, in its order) or "" for all but pages
await talqava.files.get(id);                 // one file, with its markdown and rev
await talqava.files.add({ kind, title, folder, tags, markdown, parent }); // kind "note", "doc", "sheet", "deck" or "page"; a note starts private
await talqava.files.save(id, markdown, rev); // saved over rev; an agent's change made meanwhile is merged in
await talqava.files.update(id, { title, folder, tags, pinned, remindAt, parent, icon });
await talqava.files.templates();             // ready-made sets of workspace pages
await talqava.files.addTemplate(id);
await talqava.files.remove(id);              // to Deleted, for 30 days
await talqava.files.clip(url);               // Office reads the web page and keeps it as a private note
await talqava.files.search(q);               // words inside documents, notes, pages, sheets and decks: [{ page, title, heading, text }]
await talqava.files.officeTemplates();       // ready-made documents, sheets and decks; useOfficeTemplate(id) makes a file from one
await talqava.files.suggestions(id);         // changes agents suggested, waiting for the owner
await talqava.files.decide(suggestionId, "accept" | "decline", replace); // replace: use theirs although the file changed since
await talqava.files.importOffice(file, name); // a Word, Excel or PowerPoint file comes in as a document, sheet or deck
await talqava.files.exportOffice(id, "docx" | "xlsx" | "pptx"); // saved to the owner's downloads

await talqava.library.list();               // { files, folders, deleted }
await talqava.library.text(id);              // a readable file's words
await talqava.library.raw(id);               // the file as a Blob, to show
await talqava.library.upload(file, name, folder);
await talqava.library.makeFolder(parent, name);
await talqava.library.move(items, to, name); // items: [{ kind: "file" | "folder", path }]
await talqava.library.remove(items);         // to Deleted, for 30 days
await talqava.library.deleted();             // what is in Deleted; restore(id) puts one back
await talqava.library.purge(id | "all");     // for good: Office asks the owner first; refused with "Not removed." if they say no
await talqava.library.copy(items, to);       // copies; into their own folder they become duplicates
await talqava.library.show({ path } | { id });  // in Finder or Explorer
await talqava.library.launch(id);            // in the computer's own app (documents and media only)
await talqava.library.pick({ multiple, types }); // Office's file picker, no permission needed: [{ id, name, path, type, size, file }]

await talqava.storage.get(key);
await talqava.storage.set(key, value);       // any JSON value
await talqava.storage.remove(key);

await talqava.ui.toast("Saved.");
await talqava.ui.confirm("Remove Dana?", "Their notes go too.", "Remove"); // true or false
await talqava.ui.open("apps");              // one of Office's own pages, or a screen an app draws ("docs", "library", "sheets"...)
await talqava.ui.openFile(id);              // a file in Office's full editor, or "library:<id>" in Office's library (needs files.read)
await talqava.ui.openFile(id, "app");       // where it is worked on: Sheets for a sheet, Slides for a deck, Files for the rest
await talqava.ui.print(html, title);         // the print box for a page the app hands over (no scripts run in it); saves as PDF there
await talqava.ui.save(text, "contacts.csv", "text/csv"); // hands the owner a CSV, vCard, text or JSON file, saved to their downloads
await talqava.team.ask({ name, text });     // fills in a new task; the owner sends it, or not

talqava.onTheme((scheme) => { /* "light" or "dark" */ });
```

### Office's colours

Office gives the page its colours as CSS variables on `:root`, and keeps them current when the owner changes light, dark or the palette: `--bg`, `--panel`, `--raised`, `--field`, `--line`, `--line2`, `--text`, `--soft`, `--muted`, `--accent`, `--accent-ink`, `--accent-glow`, `--on-accent`, `--warn`, `--bad`, `--bad-ink`, `--r-s`, `--r-m`, `--r-l`. Leave the page's background transparent and Office's shows through.

## Packing and signing

```bash
npx talqava-app check my-app
npx talqava-app pack my-app --key key.json --out dist
npx talqava-app catalog dist --key key.json        # dist/catalog.json, listing every .tqapp in dist
npx talqava-app keygen my-key key.json             # a new signing key
```

A package (`<id>-<version>.tqapp`) is JSON: the manifest and every file, signed with Ed25519. The catalog lists each package with its SHA-256, and is signed too. Office accepts only what is signed by a key it trusts, and checks an added app's signature again every time it opens it.

For now only Talqava signs apps for the catalog; apps from other makers come later.

## Licence

MIT. See [LICENSE](LICENSE).
