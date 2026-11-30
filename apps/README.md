# Talqava's own apps

The apps Talqava makes for Talqava Office, one folder each. Office comes with none added; the owner adds them from the app catalog. How an app is built is in [the app toolkit](../app-sdk/README.md).

| App | Screens | What it may do |
| --- | --- | --- |
| [Contacts](contacts/) | Its own, in a sealed frame | See and change Contacts; fill in a task for the team |
| [Sales](sales/) | Its own, in a sealed frame | See and change deals; see Contacts; fill in a task for the team |
| [Files](files/) | All files, Notes, Documents, Library and Workspace, in its own sealed frame | See, make and change documents, notes, pages and files |
| [Sheets](sheets/) | Its own, in a sealed frame: a full spreadsheet (formulas, formats, charts, filters, Excel) | See, make and change files; fill in a task for the team |
| [Slides](slides/) | Its own, in a sealed frame: a full presentation maker (layouts, themes, presenter view, PowerPoint) | See, make and change files; fill in a task for the team |
| [Projects](projects/) | Still drawn by Office | See files; fill in a task for the team |

These folders live in [Talqava/Talqava](https://github.com/Talqava/Talqava) until they move to [Talqava/apps](https://github.com/Talqava/apps).

After changing an app, raise its `version` and run `node scripts/build-apps.ts`, which packs and signs every app here into `app-catalog/`, the catalog that comes with Office. The tests fail while `app-catalog/` and these folders differ.

What an app holds is never kept in the app: Contacts' people are in Office's own records, so updating or removing the app never touches them.
