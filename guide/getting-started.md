# Getting started

Talqava Office (Talqava for short) is a team of AI agents for your business. You ask in plain words, the agents do the work and report back, anything that sends, changes or deletes waits for your yes, and they stop at the limits you set. This guide takes you from installing the app to your first finished task, then gives a short tour of every page.

## What Talqava is

Think of Talqava as an office for a team of AI assistants, each in a role you choose: a bookkeeper, a marketing lead, a researcher. Each agent knows your mission, who it reports to and what it may spend. Leads split work and hand parts to the people below them. Before an agent spends money, it checks it has what it needs, and it asks you before anything risky.

Talqava is not an AI itself. It uses an AI service you connect, such as Claude from Anthropic, or a free model running on your own computer. Everything else (your organization, tasks, documents and memory) is kept on your computer.

## Your first five steps

### 1. Install and open Talqava

A preview of the Mac app can be downloaded from the project's releases page on GitHub (github.com/Talqava/Talqava/releases); it is not yet signed by Apple, and the page says how to open it. The other simple way is the one-line install. You need git and Node.js (version 22.18 or newer) on your Mac or Linux computer first. Then open the Terminal app, paste this line and press Return:

```bash
curl -fsSL https://raw.githubusercontent.com/Talqava/Talqava/main/install.sh | sh
```

It installs Talqava and opens it in your web browser. Run the same line again later to update; your data is kept.

If you have been given the Talqava Mac app, copy it to your Applications folder. The first time, right-click it and choose **Open**.

### Agree to the terms

The very first screen asks you to agree to the Terms of Use. It gives the main points at the top, and under them you can read the Terms of Use, the Privacy Policy and the Acceptable Use Policy in full. Press **I agree** to carry on. You are asked once; if the terms change in a later version, you are asked again. Your answer is saved in your settings, and Settings, About and legal shows when you agreed. A short record with nothing about you in it (a random number for your copy of Talqava, the date of the terms, when you agreed, and Talqava's version) is sent to talqava.com so we can show the terms were agreed to; if you are offline it is sent later. You can read all three again under **Settings**, **About and legal**.

### The set-up chat

The first time, Talqava opens on a short chat with your assistant. It asks one thing at a time:

1. **Where do you want to start?** Choose **Build my team**, **Connect an AI model**, or **Just let me ask something** to skip.
2. For your team, say what your business does in one sentence (or press one of the examples), and press **Continue**.
3. Talqava lists the positions it suggests, all ticked. Untick any you do not want and press **Add these**. Nothing is added before that.
4. It then points you to the one thing left, usually connecting an AI model.

**Back** takes you one question back. The panel on the right shows what is done. **Skip set-up** closes the chat for good; you can still do each step yourself, as described below, and **Set up** on the home screen opens the team questions again while you have no team.

### 2. Connect an AI service

Your agents need an AI model to think with.

1. Press the account button at the bottom left, then **Connections**, and choose **AI models**. (The set-up chat takes you there.) Pick a service: **Anthropic (Claude)** is the standard and works best for agent work.
2. Press **Connect**, follow the link to get a key from that company's website, paste it in, and press **Connect**.
3. Choose a model and press **Use for my team**.

Prefer something free and private? Install Ollama or LM Studio, download a model, start it, and press **Find models on this computer**. Your key stays on your computer and is only sent to its own service. See [AI models](ai-models.md) for more.

### 3. Build your organization

1. The set-up chat does this with you. To do it yourself, open **Team**, then **Organization**. At first it is just you.
2. Under **What is your organization for?**, write your mission in one sentence, for example "We sell handmade furniture online and deliver across the UK." Every agent is told it.
3. Press **Suggest positions**, then accept the ones you want. Nothing is added until you choose it.
4. Or drag a role or a ready-made team onto the chart, or add agents from the **Marketplace**.

Start with two or three positions. You can always add more. See [Organization](organization.md).

### 4. Give your first task

1. Open **Tasks** and type what you want in the box at the top, for example "Find ten wholesale bakeries near us", with what a good result looks like.
2. Read who Talqava suggests for it, and choose someone else if you prefer.
3. Press **Give the task**. **More choices** has the priority and the project. (You can also give a task to one agent from its page under **Team**.)

With **Check first** on (the standard setting), the agent first checks it has what it needs. If something is missing, it asks you plain questions in your Inbox instead of guessing.

### 5. Answer, review and finish

1. Watch the number on **Inbox**. Agents report there, ask questions, and ask for your approval before risky steps such as changing files.
2. Open a message and answer, or press approve or decline.
3. When the task is done, open it to read the result. Its **Receipt** shows what was done, what was not, what it cost, and which agent spent it.

That's it: you have run your first task. From here, add more agents, set budgets, and share documents in the Library.

## A tour of the menu

The menu is a narrow strip of icons down the left side. Point at an icon to see its name. It follows one idea: **you ask, agents do the work, you stay in control.** The first time you open Talqava, a short welcome says the same; **Show the welcome again**, under the ideas on a new session, brings it back.

Some places hold a few pages, shown as tabs across the top. Talqava remembers the tab you last used in each place. When a guide says "open **Connections**" or any other page, find its place in the list below, or type the page's name in the box at the top.

In a narrow window or on a phone the strip stays where it is, and pages with two columns stack into one.

The box at the top finds anything: files by name or by the words inside, tasks, chats, agents, and any page of the app.

The strip at the left has five places, each with its name under its icon: **Home**, **Tasks**, **Team**, **Apps** and **Inbox**. The round button at the bottom is your account.

**Home**: Where Talqava opens. A greeting, then one sentence on how things stand, such as "2 things need you. Your team is working on 3 things, and has spent $1.20 today." The two things that have waited longest for you sit directly under it, each with the button that opens it in the Inbox. On your first day, three steps lead to a first result: **Connect an AI model**, **Add your first agent** and **Give it something to do**; they go once all three are done. Then the box: type what you need and press **Ask**. Plain words go to your assistant; start with **@** and an agent's name to give that agent a task. Under the box are a few things to try, chosen by what you have connected; pressing one puts it in the box. Below is everything you asked, newest first.

**Inbox** (near the bottom of the strip, with a number when something waits on you): the one place you act on what needs you: plans to approve, questions, finished work to accept, changes agents want to make, and reminders. A **Review**, **Answer** or **Read and accept** button anywhere else in the app opens that item here.

**Tasks**: All the work, in two tabs (three once you use projects).
- **Tasks**: the work you handed to your team, as one list in three groups: **Needs you**, **Being worked on** and **Done this week**. **Board** shows the same tasks in columns, with search. See [Tasks](tasks.md).
- **Repeating**: work your agents do by themselves on a schedule, such as a morning news digest every weekday. See [Repeating jobs](schedules.md).
- **By project** appears once a project has tasks in it, or when you switch on **Projects** under Settings › Labs: one card for each piece of work, with its goal, how far along it is, what it has cost and whether it needs you. See [Projects](projects.md).

**Team**: Who does the work, and what they know. Its tabs:
- **People**: one sentence on where the team stands, then one card for each agent, grouped by who leads whom. A card names the task that agent is on, what it got done this week and what it cost this month, with the one button that fits: **Give a task**, **Read it** or **Answer**. A card with an amber edge is waiting for you. Clicking a card opens that agent's page: a box for giving it work, what it is doing now, what is next and what it did lately, and beside those its month, what it may do and how it works. **Change its job, abilities and look** opens the full form. **Add someone** opens a short list of twelve jobs to add, with a search for the rest. See [Add someone](marketplace.md).
- **Who reports to whom** is one press away from People: your team's groups, where you add positions, set who reports to whom and set budgets. The chart, list, access and memory views of it are set aside under Settings › Labs (**Organization chart views**). The older **Work in progress** page (every running task, the week's figures by department, ready-made tasks) is set aside the same way; Tasks shows the work.
- **What they know**: what your agents know, in two parts you switch between at the top. **Memory** is what they should always remember (see [Memory](memory.md)); **Skills** are procedures they wrote down for themselves (see [Skills](skills.md)).

**Apps**: The tools your business runs on. **Files** is the first app and comes with Talqava Office; more will appear on this page for you to add. Click an app to open it, and **Apps** at the top of the app to come back.

**Files** (an app): What you make and what your agents work from, in one place.
- Before you have made anything, the page shows only the ways to start: a document, a note, files from your computer, or a template.
- **All files** lists everything together, newest change first. Files come in two kinds: **Written in Talqava** (documents, notes and pages alike) and **From your computer**. Buttons above the list show one kind at a time, and the search box finds what is written here by the words inside.
- **Start something** has two ways in: **Write something**, and **Files from your computer**. At the foot of the page, **Folders, notebooks and the older pages for one kind of file** opens the separate pages for Documents, Notes, Workspace pages and the Library. See [Office](office.md), [Workspace](workspace.md) and [Library](library.md).

**The box at the top** of every page finds anything: a file, a task, an agent, a page of the app.

**The account button**, the round one at the very bottom. It opens a menu with:
- **Connections**: connect AI models, other services, and keys.
- **Security**: who can open Talqava and what each person may do, which AI services may receive sensitive information, rules every agent must follow, alerts, and backups. See [Security](security.md).
- **Activity log**: a full record of every operation, by you and by each agent, sealed so that changes to it show.
- **Usage**: what your team has spent this month, how that stands against your monthly limit, and where it went: who spent it, on what, the things that cost the most, and day by day. Choose **This month**, **Last month** or **Last 3 months**. With no limit yet, you can set one there. The counts behind the figures are one fold away. The figures are estimates from list prices: your bill from the AI service is what counts.
- **Settings**: how Talqava looks, what your assistant is called, and how agents work. Spending limits, approvals and privacy are on Security.

**Help**: Opens these guides, at the page that explains the screen you are on.

## Labs: parts that are set aside

To keep Talqava simple, some parts are built but hidden until you switch them on. Open the account button at the bottom left, then **Settings**, and scroll to **Labs**:

- **Sheets and Slides**: spreadsheets that calculate and presentation decks, under Files.
- **Organization designer**: example structures to copy, how you run the organization, and each position's goals and decisions.
- **Company features**: people with their own sign-in and roles, single sign-on, rules for sensitive information, record-keeping rules and a feed for a monitoring system, under Security.
- **Company templates and playbooks**, in the Marketplace.
- **Git repositories**: let agents work on code in repositories on this computer, under Connections.

Nothing is deleted when a part is off. Whatever you made with it is kept, agents can still use it, and it comes back when you switch it on. A part you were already using (people and sign-in, a connected repository, a record-keeping rule) stays visible without the switch. Other guides describe these parts as if they are switched on.

## Good habits from day one

- **Keep approvals on.** With **Ask**, agents stop before commands, file changes and writes to other services.
- **Two things hold whatever you choose.** Some commands are never run, even if you told an agent not to ask: wiping a disk or your home folder, switching the computer off, taking administrator rights, running a program straight from a web address, reading the passwords saved on your computer. And a key or password that Talqava holds is taken out of anything a tool returns before the AI model or the session's record sees it. Neither is a sandbox: a script an agent runs can still do what it likes, which is why approvals matter.
- **Set budgets.** Every task has a budget ($1 and 40 steps unless you change it). Give each agent and group a monthly budget too: at 80% you get a warning, at 100% no new work starts.
- **Add a backup model** from a second AI service, so work carries on if one is down.
- **Share only what agents need.** Keep sensitive files private in the Library.
- **Glance at the Activity log** now and then to see what your agents did.
- **Back up your data.** Everything Talqava knows is in its data folder on your computer. Copy that folder and you have backed up everything.

## Words

Every word Talqava uses, in one place: [Words Talqava uses](glossary.md).

## Where to get help

- Open **Help with this page** from the account button at the bottom left for the guide to the page you are on. **Show the welcome again** is in the same menu.
- Each page's guide has an **If something goes wrong** section with the common messages and fixes.
- For news about the product, follow Talqava on X (x.com/talqava): the account button at the bottom left has **Follow us on X**.
- Visit talqava.com, or report a problem on the project's GitHub page (github.com/Talqava/Talqava/issues).
