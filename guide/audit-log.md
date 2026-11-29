# Activity log

The Activity log is a complete record of what happens in Talqava: every change you make and every action each agent takes. For each one it shows who did it, what they did, whether it worked and what it cost. It is kept on your computer, and keys and passwords are never written into it.

## What you'll see

The Activity log reads as a diary: one line for each thing you or an agent did, in plain words, under the day it happened.

- **Activity log** at the top, with a **⋯** menu on the right: **Save the record as a file**, **Show the technical records**, and **Show when the app was opened**.
- A box to **find something**, such as "invoice" or a name. Press Return to search.
- Five ways to narrow the list: **Everything**, **Your agents**, **You**, **Did not work** (with how many, in red, when any did not) and **Cost money**. Beside them, how far back to look: **Last 24 hours**, **Last 7 days** (the starting choice), **Last 30 days** or **All time**.
- The list, newest first, under **Today**, **Yesterday**, the weekday, then the date. Each line shows the time to the minute, who did it, what they did as a sentence ("You added Ava Lin to Contacts", "The Bookkeeper drafted a reply"), and its cost if it cost money. A line that did not work is red and says **Did not work**.
- **The same thing done several times in a row is one line**: "You added Ava Lin to Contacts, and 2 more like it". Open it to see each one.
- At the foot: **This record has not been altered. Checked just now.**, with **What does that mean?**

Click a line to open it. You see when it happened, who did it, the task it was part of, whether it worked and what it cost, with **Open the task** or **Open the session**. **The exact record**, folded underneath, is the entry as it was written, for an auditor.

**Two kinds of record are kept and left out of the list.** The app's own technical records of each request (the same thing is nearly always recorded in plain words beside it), and the lines that only say the app was opened. Both stay in the record and in the saved file, and the **⋯** menu shows them.

## Key ideas

- **Why it matters.** Agents act for you. The activity log lets you check exactly what they did, when, and at what cost, so nothing happens out of sight.
- **What is recorded.** Your own changes (settings, your organization, the library, integrations), each tool an agent uses, each approval it asks for and your answer, every problem, and what each run cost. When a backup model takes over because your main AI service is down, that switch is recorded too.
- **Who "Talqava" is.** Some lines are by the app itself rather than by you or an agent, for example an automatic step.
- **Secrets stay out.** Anything that looks like a key, token or password is hidden before a line is saved.
- **It only grows.** Lines are added, never edited. Very large logs are kept in an older file and a new one is started.
- **Costs are estimates.** Spending is worked out from each AI service's list prices. Your AI provider's bill is the real figure.

**The record is sealed.** Each entry is sealed to the one before it. At the foot of the page, **This record has not been altered** means Talqava has just checked every sealed entry and none was changed, removed or added by hand. If the record was edited outside Talqava, a red message at the top says so and near which entry. Entries written before this feature existed are counted as "not covered". The seal's key is kept on this computer, so it shows quiet edits; it cannot stop someone with full use of this computer and the skill to forge the seal as well.

## How to…

### See what one agent did this week

1. Press the account button at the bottom left, then **Activity log**.
2. Press **Your agents**, and type the agent's job in the find box if you want only one.
3. Leave the time on **Last 7 days**.
4. Click any line to see the detail.

### Find what went wrong

1. Press **Did not work**. The number beside it says how many.
2. Each such line is red.
3. Open a line and press **Open the task** to see the whole task.

### Check what you have spent

1. Press **Cost money**.
2. Choose how far back, for example **Last 30 days**.
3. Each line shows what it cost. For totals by model and by agent, open **Usage**.

### Find a command, file or task

1. Type a word into the search box, such as a file name or part of a task title.
2. Press Enter.

### Keep a copy or share it with your accountant

1. Choose how far back, and find something if you want only part of it.
2. Press **⋯**, then **Save the record as a file**. A spreadsheet file is saved.
3. The file holds up to 5,000 lines, technical records included, with the time, who, kind, what, detail, task, cost and whether it worked.

## Tips

- Check **Approvals** now and then to see what agents asked to do and what you allowed.
- Use **All agents** under **Who** to hide your own changes and see only agent work.
- The page shows the newest 1,000 lines. Narrow the filters to see older ones, or use **Export CSV**.

## If something goes wrong

- **"Nothing recorded for these filters."** Nothing matches. Set **When** to **All time**, **Kind** to **Everything** and **Who** to **Everyone**, and clear the search.
- **"Showing the newest 1,000 of …"** There is more than the page shows. Narrow the filters, or export.
- **Export CSV is greyed out.** There are no lines to export for the current filters.
- **A red box instead of the list.** The log could not be loaded. Reopen the page; if it persists, restart Talqava.

- **"The audit record does not match its seals."** The log file was changed outside Talqava: edited by hand, restored from an old copy, or damaged. Entries before the point named are still good. If you restored the data folder from a backup on purpose, that explains it.

## Related guides

- [Settings](settings.md) (how agents work)
- [Security](security.md) (approvals and spending limits)
- [Tasks](tasks.md)
- [Inbox](inbox.md)
- [Connections](integrations.md)
- [Getting started](getting-started.md)
