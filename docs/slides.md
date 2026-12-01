# Slides

Slides is the presentation maker of Talqava Office: pitches, updates, lessons and talks. It is an app (`apps/slides`,
signed into `app-catalog/`) that runs in its own sealed frame. A deck is a file Office keeps (`talqava.files`), so
removing the app never deletes one.

A deck stays readable text that agents can write: slides split by a line of three dashes, each with `# Title`, its
words in Markdown and `Notes:` for the presenter. A slide's settings are lines that start with `!`; PowerPoint export
and older copies of Office leave them off the slide.

| Line | On | What it does |
| --- | --- | --- |
| `!layout title` | any slide | title, section, content, two, quote, big, image or blank |
| `!bg #0b3954` or `!bg library:42` | any slide | a background colour, or a picture from the library |
| `!hidden` | any slide | skipped when presenting, and hidden in PowerPoint |
| `!build` | any slide | its points appear one at a time when presenting |
| `!image library:42 words` | any slide | a picture from the library |
| `!chart <sheet id> <chart title>` | any slide | a chart from a sheet, always as the sheet is now |
| `!col` | two columns | where the second column starts |
| `!theme ocean` | first slide | plain, ink, paper, ocean, forest, sunset, bold or slate |
| `!accent #e8590c`, `!font serif` | first slide | the deck's own accent colour and font over the theme's |
| `!transition fade` | first slide | none, fade or slide, between slides |
| `!footer words`, `!numbers`, `!date` | first slide | a footer, slide numbers and today's date on every slide but the first |

The requirements were written after studying four MIT-licensed projects: reveal.js, Slidev, Marp and impress.js. Ideas
were taken from them, not code. Tests: `test/local/app-catalog.test.ts` (the app) and `test/local/officefiles.test.ts`
(PowerPoint files).

| | Requirement | Status |
| --- | --- | --- |
| P1 | Slides down the side: drag to reorder, duplicate, hide, remove, add after any slide; a sorter shows every slide at once. | Done |
| P2 | Layouts: title, title and text, two columns, section, picture, quote, big number, blank. Changing layout keeps the words. | Done |
| P3 | Editing with bold, italic, points, numbered points, headings, tables; Tab moves a point in; undo and redo. | Done, in fields under the slide rather than on the slide itself |
| P4 | Eight themes, the deck's own accent colour and font, and a colour or picture background on any slide. | Done |
| P5 | Pictures from the computer, kept in the library under Slides pictures, placed by the layout. | Done |
| P6 | Charts from Sheets, always showing the sheet as it is now. | Done |
| P7 | Points that appear one at a time; fade or slide between slides. | Done |
| P8 | Presenter view: the slide, the next slide or point, the notes, a timer with pause, and the clock. | Done, in the same window (an app's frame may not open a second window) |
| P9 | Full screen, keys and clicks, black or white screen on B or W, a slide by number, every slide on O. | Done |
| P10 | Slide numbers, a footer and the date for the whole deck. 16:9 or 4:3. | Done for 16:9; 4:3 is still to come |
| P11 | Speaker notes for every slide. | Done |
| P12 | An outline: the whole deck as text to change at once (View, Outline). | Done |
| P13 | PowerPoint (.pptx) in and out; print or save as PDF as slides, handouts or notes pages. | Done |
| P14 | Agents' suggested changes shown slide by slide, looked at as a presentation, then accepted or declined. | Done |

Ready-made decks on the app's home: a pitch, a project update, a team meeting and a lesson. Each deck's card shows its
first slide.

Still to come: 4:3 slides, typing on the slide itself, and an audience window on a second screen.
