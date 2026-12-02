# Changelog

What changed in Talqava, newest first. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions will follow [Semantic Versioning](https://semver.org) once the first release is out.

## Unreleased

### Added

- **Choose the AI model for a task.** The box where you give an agent a task, and the full New task form, have an **AI model** choice: the agent's usual model, or any model from the AI services you connected with your own keys. The task runs on the one you choose, and a model whose service is not connected is caught before the task is made.

- **Your AI keys are kept encrypted.** The keys you paste under Connections › AI models (your own Anthropic, OpenAI or other key, billed to you by that service) are no longer written to the settings file as they are. Each is encrypted, and the key that opens them is kept in your Mac's Keychain (or the computer's password store on Linux). Keys saved before are encrypted the next time Talqava starts. Encrypted backups still hold them, so a backup restored on another computer keeps working.
- **Sheets is a full spreadsheet app.** It opens in its own sealed frame, with a grid that scrolls smoothly over 10,000 rows, frozen rows and columns, resizing by dragging, formulas that suggest functions as you type and point at cells you click, 177 functions, copy and paste with Excel and Google Sheets, paste values only, the fill handle, 200 steps of undo, number formats in any currency, fonts, colours, borders, merging, a format painter, colour rules and colour scales, checks on cells (lists, numbers, dates, checkboxes), sorting by several columns, filters, find and replace across sheets, named ranges, notes, several sheets in a file, six kinds of chart, and Excel, CSV, printing and PDF. It starts from six ready-made sheets, and changes your team suggests are shown cell by cell for your yes. See [docs/sheets.md](docs/sheets.md).
- **Slides is a full presentation app.** Eight layouts and eight themes, the deck's own accent colour and font, colour or picture backgrounds, pictures from your computer, charts from your sheets that stay up to date, points that appear one at a time, fade or slide between slides, a footer with slide numbers and the date, hidden slides, a sorter to drag slides into order, an outline to change the whole deck as text, and find and replace. Present full screen with a presenter view (the next slide, your notes, a timer and the clock), a black or white screen, and every slide on **O**. PowerPoint in and out, and printing slides, handouts or notes pages. It starts from four ready-made decks, and each deck's card shows its first slide. See [docs/slides.md](docs/slides.md).
- **All files is in the Files app.** One list of everything: documents, notes, workspace pages, sheets, decks and the files from your computer, with what your team suggests on top. Show one kind at a time, sort by name, last change or kind, and search names and the words inside every kind of file. **+ New** starts any kind of file, brings in files from your computer, or Word, Excel and PowerPoint files, and templates and asking your team are on the same page. Each file opens where it is worked on: a sheet in Sheets, a deck in Slides, a file from your computer in the Library.

- **The app catalog.** Apps now come from Talqava's app catalog: a signed list of apps, each one signed too. Office checks the signature before an app is added and every time it opens, so an app changed after it was signed is refused. The apps Talqava makes come with Office, so they can be added with no account and no internet; newer versions come from the catalog online. The **Add** box now also lists what an app may do, its version, and a link to its code, and an app card shows **Update** when a newer version is out (saying first if it asks to do more). Adding and removing apps is for owners and administrators.
- **Contacts is an app of its own.** Contacts' screens now run in a sealed frame that cannot reach the internet, your computer or the rest of Office. It works through Office, which lets it do only what it listed when you added it: see and change Contacts, and fill in a task for your team that you then send. Your people, companies and notes are where they were.
- **Sales.** A new app for your sales pipeline: a column for each stage (New lead, Talking, Proposal sent), a card for each deal with who it is with, what it is worth and when it should close, and what you won in the last 30 days. Deals use the people in Contacts, and are kept beside them, so removing Sales keeps them. Agents can look at the pipeline, and adding or changing a deal asks you first.
- **Notes, Documents, the Library and the Workspace moved into the Files app.** They now open in the Files app's own sealed frame. Workspace pages sit inside one another as before, can be moved with **Inside**, and the ready-made sets of pages can be added from the Workspace's front page. In the Library you browse folders, add files and whole folders from your computer (or drop them on the page), see pictures, video, sound and text files, and rename, move or delete; opening a file in your computer's own apps, and choosing who may use it, open Office's library. Both write with Office's own editor: headings, lists, to-dos, tables and links to other files, saving as you type. Notes keep their notebooks, tags, search, pinning and saving a web page as a note; Documents keep their folders, the list of who can read each one, changes from your team waiting for you, and asking your team to write one. A note is still private until you share it, and the app cannot share one or any document: the **⋯** menu opens a file in Office's full editor, where sharing, changes from your team, comments, attachments, history and Word files are as before.
- **Sheets, Slides and Projects are apps.** They were switches under Settings › Labs; now you add them from Apps like any other app. If you had them switched on, they are added for you.
- **The app toolkit** (`app-sdk/`, to become the `@talqava/app-sdk` package): how an app describes itself (`talqava-app.json`), what it may ask for, the `talqava-app.js` file an app's page uses to talk to Office, and the `talqava-app` command that checks, packs and signs apps and the catalog.
- **Help is a page of its own.** The user guide used to open in a small window over the app. Now **Help** is on the strip at the left and opens a full page: the guides in six groups on the left, the guide in the middle at a width that is easy to read, and its headings on the right. A search box at the top (press **/**) finds any part of any guide as you type, with the words marked. Every guide was rewritten short: each starts with the answer and an **In short** box, then numbered steps. New guides cover the terms screen, the optional account, backups and the off-site copy, and Look and themes.
- **Palettes.** Settings, General has a new **Palette** choice beside Light or dark: **Talqava** (the standard greys), **Slate** (cool blue-grey), **Paper** (a warm page by day, warm graphite at night) or **Graphite** (pure white and true black). Each works in light and dark, keeps the green, and every text colour passes the WCAG AA contrast minimum. In the Mac app the window's top strip takes the palette's colour too.
- **Agents from the public catalogue.** Add someone has a new section, **From the catalogue**: agents other owners have shared at [github.com/Talqava/catalogue](https://github.com/Talqava/catalogue), each tested there before it is listed. Nothing is fetched until you press **Show the catalogue**. Before an agent is added you see its instructions in full, and Talqava Office checks its file again on your computer: it must be the file the catalogue tested, ask before changing anything, have a spending limit, and use no commands, stored keys, browser or connections.
- **Agreeing to the terms.** The first time Talqava opens, it asks you to agree to the Terms of Use on a page that uses the whole window: the main points at the top, then the terms, the Privacy Policy and the Acceptable Use Policy in full, with I agree always in view. You are asked again only when the terms change. The answer is saved in your settings (Settings, About and legal shows when you agreed) and recorded in the activity log. A short record with nothing about you in it (a random number for this copy, the date of the terms, when, and the version) is sent to talqava.com so we can show the terms were agreed to; if you are offline it goes later.

### Security

Fixes from the 2026-12-01 security scan.

- **Check commands and opening files are for administrators.** A task's check command typed by a member is ignored, a check set to "ask" is not run without a person, and the command that runs is logged. Opening a library file in its own app is for the owner and administrators, and only for document kinds, judged by the file's real extension. *(F6, F7, F31)*
- **Stored keys stay out of the model's sight in web requests.** A request that carries a stored key always asks first, only goes over https, refuses addresses with a name and password in them, refuses redirects to plain http, and hides the key in every encoded form a service might echo it back in, including in error messages. *(F42, F75, F77)*
- **A legal hold also keeps deleted pages and earlier file versions**, however old. *(F23, F68)*
- **Only administrators see connector addresses and command lines** in the app's settings. Goals and projects are logged as the person who changed them, and a request can no longer switch the log entry off. *(F80, F86)*
- **Cloud function (needs deploying):** deleting an account removes only that account's own backups, so nobody can block someone else's deletion; a backup shared beyond its owner is removed; support messages are limited to 5 an hour and 20 a day; and a removed upload's address can no longer store an uncounted file. *(F45, F46, F65)*
- **The activity log names who really did it.** When people are set up, task starts, plan and step approvals, work items and other changes made by a signed-in person are logged under their name, not as the owner. Library deletions, restores and copies made through apps, and account changes (off-site backups on or off, deleting an off-site backup, renaming, support messages) are now logged too. A key inside a long command is hidden before the line is shortened. The activity export keeps formula-like text as text. *(F88, F95, F98, F101, F103, F110)*
- **A legal hold keeps page history and sensitivity.** Page saves no longer prune old versions while a hold is on, and a library document keeps its sensitivity level when it is deleted and put back, or copied. *(F111, F112)*
- **Agents' shells and output carry no Talqava secrets.** The shell no longer inherits Talqava's settings (the vault key among them) or anything named like a key, token or password. Every secret-named setting (SSO client secret, audit feed secret, account session, extra AI keys), the vault key and each line of a Google service-account key are hidden from tool output. The GitHub token goes to git through its environment, not its command line. *(F93, F100, F118, F119)*
- **A repository's agent files can't hand out more power.** An agent from a repository's `.crew/` folder gets no more powers than the agent it replaces, and keeps that agent's model; a new one never gets connected accounts, APIs or the browser. *(F62)*
- **Approval cards show every recipient.** Who and where a step goes (to, cc, guests, URLs) is listed in full, lists included, and the card says when more is in the details. Long commands show 400 characters and say when they are cut. *(F99)*
- **Files 1.3.3: dragging from another web page can't move library items.** The Files app keeps what is being dragged in memory and ignores drag data it did not start. Sheets 2.0.2 and Slides 2.0.2 pick up the sheet engine's hardening. Catalog re-signed with the test key. *(F120)*
- **The data folder is private to this account** on macOS and Linux. *(F125)*
- **Cloud function (needs deploying):** a self-made Appwrite team gets no cloud space until billing gives it a plan, and one account can hold at most two unfinished backup uploads. *(F121, F122)*
- Already fixed by earlier work in this branch: web response size caps and cloud-metadata blocking after DNS lookup *(F59, F76, F94)*, the outside-content and "every change asks" checks for workspace, sheet, table, memory and skill changes *(F71, F78, F114, F115)*, Outlook draft previews *(F73)*, symlinks in the file tool *(F33)*, and account deletion under a legal hold *(F102)*.

- **Sheets: a CSV you download can't carry live formulas.** Text that starts with `=`, `+`, `-` or `@` is written with a `'` in front, so Excel or LibreOffice shows it as text instead of running it. **Split into columns** keeps such text as text too.
- **Sheets: every change an agent suggests is shown before you accept.** Changes to locks, named ranges, formats, rules, checks, filters, hidden rows, notes and charts are now listed beside cell changes, and a suggestion that takes the lock off your cells can't be accepted.
- **Slides and Files can't be frozen by a hostile file.** Decks with long runs of blank lines, brackets or stray line breaks, and pages with a table cell spanning billions of columns or a line of a million spaces, open normally.
- **Hostile files, web pages and formulas can't freeze Talqava.** Word, Excel and PowerPoint files, vCards, contact spreadsheets, web pages and long Markdown are read in one pass, zip files have size limits, and a sheet formula has limits on dates, text length and total work.
- **"May not leave" now covers everything an agent reads.** Search results, workspace pages, passages put into an agent's instructions, past chats and work handed on to another agent all count. Once a task has read something you keep in, it can't open web addresses or run shell commands either, and a file it writes starts at the level it read.
- **Past chats are only searched where the AI service may see them,** and an agent's memory changes stay inside its own project.
- **Changing a live WordPress post asks like publishing does,** and opening a Zendesk ticket for a customer or subscribing someone in Mailchimp always asks first, because both send email.
- **Signing in to an account again keeps your limits** on which agents may use it and which actions are off. "Never delete" also takes deleting tools away from connectors you add yourself.
- **Sign-in gives nothing away and can't be used to lock people out.** Every failed sign-in gets the same answer, wrong tries lock out the address they come from rather than the account, and re-typing your password or code in a session has the same limit. The single-password sign-in brake is per address too.
- **Talqava on your own computer answers only to its own names.** A web page that points its own name at your computer is refused, the desktop apps use a new secret each time they start so other accounts and programs on the computer can't use Talqava's port, and someone not signed in can't send large requests or flood the activity log. If you reach Talqava through a reverse proxy, set `TALQAVA_HOSTS` (and `TALQAVA_TRUST_PROXY` for approved networks).
- **Roles are tighter.** Members no longer see the Telegram pairing code, security alerts, access reviews, the security overview, guardrail refusals or recent use of connected accounts. Settings that start programs or turn off approvals, and sharing and account changes, ask for your password again and, with two administrators on, a second one, who now sees what the change holds. Only the owner can choose the single sign-on provider, and an owner with a second step signs in with it.
- **Second steps, Telegram and single sign-on are harder to take over.** Replacing a second step needs your password and current code first, the Telegram pairing code is voided after five wrong guesses, and a single sign-on started in one browser can't be finished in another.
- **Legal hold is checked wherever something is deleted,** not only for one kind of request. Chats now count toward the monthly and daily spending limits. The activity log keeps older files when it rotates and notices if its start is cut off.
- **Section access is inherited.** An agent set to "No access" on a page can't read the pages under it, and an agent that can only read a page can't add pages under it.

### Changed

- **Office starts with no apps.** A new copy of Talqava Office has nothing under **Apps** until you add it: Files and Contacts are both added from the Apps page, after it says what each keeps and may use. Each app's card has **Remove**, and removing one deletes nothing: add it again and everything is there. If you used Talqava before, Files stays added for you. Files your agents make for a task still open from that task without the Files app, and agents still keep their work in the library and workspace.
- **Warning colour in light mode** is a little darker, so amber text is easier to read (4.8:1 contrast, up from 4.1:1).
- **Terms of Use.** The terms now say plainly that Talqava comes as it is with no obligation of support, fixes or updates; that every charge from your AI provider and other services is yours, including when a limit in Talqava fails to stop the spending; that what your agents do is your responsibility; and that agents and add-ons written by others are not guaranteed by us. The warranty and liability sections are fuller.

### Fixed

- **The monthly limit for all agents opens the right place.** When all your agents together reach this month's limit, the Inbox card's button (now **Change the limit**) and the notice on Tasks open **Usage**, **Limits**, where that limit is set. They used to open Team and Settings, which do not have it.

## 0.1.0 (preview), 29 November 2026

The first preview release, with an unsigned Mac app for Apple-chip Macs: [release notes and download](https://github.com/Talqava/Talqava/releases/tag/v0.1.0).

### Talqava Office

The app is now called Talqava Office, and does seven jobs: ask, team, tasks, approvals, apps, connections, and trust and cost. Everything else is set aside under Settings › Labs until it has an app of its own; nothing was deleted.

- **Five places** on the strip at the left: Home, Tasks, Team, Apps and Inbox. The account button holds Connections, Security, the Activity log, Usage and Settings.
- **Home** is one box to ask for anything, with everything you asked for listed below and what each cost.
- **Apps** ([#288](https://github.com/Talqava/Talqava/pull/288), [#289](https://github.com/Talqava/Talqava/pull/289)): Files is the first app. Contacts can be added: people, companies and notes, kept as shared records. Agents look people up freely and ask before they add or change anyone.
- **Tasks**: what needs you is always at the top; one task shows one line of who and when, one button, and the rest folded away ([#285](https://github.com/Talqava/Talqava/pull/285)). Repeating work shows its run history, what it costs and a monthly limit.
- **Inbox** is the one place you say yes. A task that fails says why and can be tried again from where it stopped.
- **Plain words**: what an agent did is shown as steps anyone can read; times are said as "10 minutes ago" and "yesterday".
- **Add someone** puts an agent on your team in one step, from a short list.
- **Backups** can be restored in place, with an undo.
- **Light by default**, with dark and "match my computer" as choices. The Mac window follows the look.
- **Follow us on X** in the account menu and the Mac Help menu ([#284](https://github.com/Talqava/Talqava/pull/284)).

### Under the hood

- The screens' wording helpers are in a file of their own with tests; a health test keeps the largest files from growing and fails on unused code or styles ([#291](https://github.com/Talqava/Talqava/pull/291), [#292](https://github.com/Talqava/Talqava/pull/292)).
- About 300 lines of unused styles and 100 lines of dead code removed.

### Organizations ([#8](https://github.com/Talqava/Talqava/pull/8), [#9](https://github.com/Talqava/Talqava/pull/9))

- An organization starts with only the owner, who builds it one position at a time.
- Positions, groups with a lead, goal and monthly budget, solid "reports to" and dotted "also works with" lines, drawn by dragging; Groups, Chart and List views; undo and a history of every change.
- Suggested positions from the mission, to accept or skip; examples to copy that never remove or redraw anything; ready-made teams dropped under any position.
- Work rules read from the lines: hand work down, request it from other groups' leads, ask anyone a question, escalate to a manager.
- Every task knows why it exists: the mission, its group's goal and the tasks above it.
- Leads can propose a new position; it waits in the inbox until the owner approves or declines.
- Export an organization as one readable file, and import it as a new one.

### Work, budgets and records

- A check before each task starts: an agent asks for what is missing instead of spending the budget guessing.
- One budget per task, shared with everything handed on from it; monthly budgets per agent, per group and for all agents.
- An audit log of every operation, and a receipt for every task.
- A Gmail-style inbox of messages from agents, with names the owner can change.

### Knowledge

- The Library: a file manager for the organization's documents, each folder or file open to agents or private, searched through each organization's own database.
- Shared memory for the organization, each group and each agent; agents start from the memory, library passages and skills that match their task.

### Models and integrations

- Any model: Claude, OpenRouter, or a local model runner, with a model check ([#2](https://github.com/Talqava/Talqava/pull/2)).
- Git and GitHub through the web, connectors (MCP servers), and Talqava as an MCP server for Claude and other AI apps.
- Cost saving: a model matched to each kind of work, when the owner switches it on.

### The app

- A desktop window layout and a Mac app, renamed Talqava ([#4](https://github.com/Talqava/Talqava/pull/4)).
- Agents as keycap characters ([#5](https://github.com/Talqava/Talqava/pull/5)); the official logo and colours.
- The crew: agents as files, tasks on their own branch, a journal that survives restarts, checked core tasks ([#3](https://github.com/Talqava/Talqava/pull/3)).
