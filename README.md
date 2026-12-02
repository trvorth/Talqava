<p align="center">
  <img src="desktop/assets/icon.svg" width="88" height="88" alt="Talqava logo">
</p>

<h1 align="center">Talqava Office</h1>

<p align="center"><strong>Your AI team, in one office.</strong><br>
You ask, a team of AI agents does the work, and anything that sends, changes or deletes waits for your yes. Open source, on your own Mac, with any AI model.</p>

<p align="center">
  <a href="https://talqava.com">Website</a> ·
  <a href="https://x.com/talqava">News on X</a> ·
  <a href="#get-started">Get started</a> ·
  <a href="guide/getting-started.md">User guide</a> ·
  <a href="CONTRIBUTING.md">Contribute</a> ·
  <a href="https://github.com/Talqava/Talqava/issues">Report a problem</a> ·
  <a href="LICENSE">MIT License</a>
</p>

![Home: one box to ask for anything, and everything you asked for below it](docs/images/home.png)

Talqava Office is a small team of AI agents for the owner of a small business. You say what you need in your own words. An agent with the right job does it in the background and reports back. Before anything is sent, changed or deleted, it stops and asks you. Everything runs on your own computer, with the AI model you choose, and nothing is sent to us.

Talqava is the family name; Talqava Office is the main app, where your team works and your other Talqava apps live.

## What it does

Talqava Office does seven jobs.

- **Ask.** One box on Home. Type what you need, or type @ and a name to give it to someone on your team. Everything you asked for is listed below, with what it cost.
- **Team.** A few agents, each with one job: a bookkeeper, a researcher, someone for marketing. Add someone from a short list when you need another. Each agent remembers what it learns and how you like things done.
- **Tasks.** Work you hand to the team, with what needs you always at the top, and work that repeats by itself: a morning summary, a weekly check. Each repeating job shows when it last ran, what it cost and its monthly limit.
- **Approvals.** One Inbox where you say yes: steps that would send, change or delete something, questions before a task starts, and finished work to accept.
- **Apps.** Tools your business runs on, which your team can work in. **Files** comes with Talqava Office. **Contacts** is the first you can add: the people and companies you deal with, and the notes about them. More are being built.
- **Connections.** Your AI model, and the services you already use (mail, calendar, your website, and others), signed in once. Agents never see your keys.
- **Trust and cost.** A plain record of everything done, by you and by each agent. Spending limits. Encrypted backups you can restore. Rules for what agents may do.

![Tasks: what needs you at the top, and one task open with its report](docs/images/tasks.png)

| Apps | Contacts |
| --- | --- |
| ![Apps: a tile for each app, and apps to add](docs/images/apps.png) | ![Contacts: a list of people, and one person open with a note](docs/images/contacts.png) |

**Kept simple on purpose.** Some parts are built but set aside, and can be switched on under Settings › Labs: spreadsheets and slides, projects and goals, an organization chart with several organizations, people with their own sign-in, and agents that work on code in Git repositories. Each is on its way to becoming an app of its own.

## Get started

### The Mac app

Download the preview for Apple-chip Macs from the [latest release](https://github.com/Talqava/Talqava/releases). It is not yet signed by Apple, so macOS stops it the first time; the release page has the four steps to open it. You can also build it yourself in a few minutes (see [The Mac app, built yourself](#the-mac-app-built-yourself)) or run Talqava Office in your browser with the one-line install below.

### Install it (macOS and Linux)

You need [git](https://git-scm.com) and [Node.js](https://nodejs.org) 22.18 or newer. Then one line:

```bash
curl -fsSL https://raw.githubusercontent.com/Talqava/Talqava/main/install.sh | sh
```

It puts the app in `~/.talqava`, adds a `talqava` command, and opens the app in your browser. Run the same line again to update; your data in `~/.talqava/data` is kept. On Windows, use WSL for now.

### Run it from the source

You need [Node.js](https://nodejs.org) 22.18 or newer.

```bash
npm install
```

```bash
npm start
```

Open <http://localhost:8787> (or start it with `node src/local/main.ts --open` to open it for you). The first time, a short set-up chat asks for an AI model (an Anthropic key, an OpenRouter account, or a free model on your own computer) and what kind of business you run, and suggests a first team. Then type what you need on Home.

Everything Talqava Office knows is in the `data/` folder: your team, sessions, tasks, files, contacts, memory, schedules and settings. Back that folder up and you have backed up everything. Delete it and it starts fresh.

## User guide

Every page in the app has its guide under **Help with this page**, in the account menu at the bottom left. You can also read them here: start with [Getting started](guide/getting-started.md), then [Home and sessions](guide/chat.md), [Tasks](guide/tasks.md), [Repeating work](guide/schedules.md), [Inbox](guide/inbox.md), [Add someone to your team](guide/marketplace.md), [Apps](guide/apps.md), [Files](guide/office.md), [Contacts](guide/contacts.md), [Memory](guide/memory.md), [Skills](guide/skills.md), [Connections](guide/integrations.md), [AI models](guide/ai-models.md), [Security](guide/security.md), [Activity log](guide/audit-log.md) and [Settings](guide/settings.md).

## How it works

### Your team and your work

- **Agents have jobs.** Each agent is a role with instructions, the things it may do, and a model. You add one from a short list, or describe your own.
- **A task is checked before it starts.** One small model call looks for what is missing. If something is, the task waits in your Inbox with plain questions instead of running.
- **One place to say yes.** Approvals, questions and finished work all arrive in the Inbox. A task that fails says why, in words, and can be tried again from where it stopped.
- **Limits.** Every task has a budget it shares with anything handed on from it (a dollar by default). Each repeating job has a monthly limit and never starts a second run while one is going. Spend is estimated from list prices.
- **Nothing is lost.** Every step of a task is written down as it happens. If the app closes mid-task, the task picks up where it stopped.
- **Plain words.** What an agent did is shown as steps anyone can read ("Read a page on example.com", "Wrote report.md"); the exact command is one click away.

### Apps and shared records

An app is a tool for one kind of work. It never has its own sign-in, keys or approvals: those belong to Talqava Office. People and companies are shared records kept by Office itself, so every app means the same person by the same name. Agents may look things up in an app freely; adding or changing a record asks you first. Removing an app keeps its records.

### Tasks on code

This part is set aside by default: switch on **Git repositories** under Settings › Labs. Then connect a repository under **Connections** (GitHub through your browser, or a folder on your computer), and choose it when you give a task. An agent that can change files gets its own branch and working copy, starting from your last commit, so your own files and branches are not touched. When it stops, the task shows the changes: **Keep the changes** makes one commit on the task's branch (merge it when you like), and **Undo** removes the branch and copy as if it never happened. Agents never push, merge or deploy.

Five ready-made tasks (write the changelog, add tests for a file, triage open issues, a morning report, research with sources) are each checked by the app before they count as done: if the check fails, the agent is told exactly what failed and sent back to fix it.

### Files

Files holds what you and your agents write (documents, notes and pages) and the files you bring from your computer. Each file or folder is either open to agents (all of them, or named ones) or private, never seen by any AI. The text of PDF, Word, PowerPoint, Excel, text, Markdown, CSV and web pages is read into a search index kept in each organization's own SQLite database (Node's built-in SQLite, so nothing extra is installed); other files are kept and found by name.

### Models

Everything is under **Connections → AI models**. Pick a service, paste its key, and Talqava checks the key with the service, finds its models and fills in the rest. Connect as many as you like: the team uses one model, and any agent can use another.

- **Model makers:** Anthropic (Claude), OpenAI, Google Gemini, xAI (Grok), Mistral, DeepSeek, Moonshot (Kimi), Alibaba (Qwen) and Cohere. Claude gets Anthropic's web search and connectors.
- **Hosts of open models:** Groq, Together AI, Fireworks, Cerebras, NVIDIA and Hugging Face.
- **One account or your company's own:** OpenRouter (sign in through the web), Microsoft Azure OpenAI, a LiteLLM gateway (which can reach Amazon Bedrock, Google Vertex and others), or any other service with the common "chat completions" format.
- **On this computer, free and private:** Ollama, LM Studio, llama.cpp, Jan and vLLM. **Find models on this computer** connects every one that is running.

Each model's list shows which models can use tools (agents need them), how much text they hold and, where known, their prices. Prices and sizes come from OpenRouter's public list of models, which needs no account. **Backup models** take over, in the order you choose, when a service is down, busy or out of credit; each switch is noted in the activity log. Press **Check this model** for three short tests of which kinds of work a model can do.

Talqava talks to these services itself, in their own formats. No gateway software is bundled or needs installing.

With **cost saving** on (Settings), a lead that plans keeps your main model, an agent doing its part uses a mid-size model, and a quick question uses the small one. With it off, every agent uses your model.

### Connectors and other AI apps

Connectors (MCP servers) are reached from your computer, so they work with every model. A connector's tools ask before changing anything unless the connector marks them read-only. Talqava is also an MCP server: **Add Talqava to Claude** under Connections lets the Claude desktop app see your team, give an agent a task, read the result and use the organization's memory, with the same approvals.

### Safety

Talqava lets an AI run commands, so it has guards:

- **Approvals.** By default it asks before every shell command, file change, API write and browser click. You can allow a tool for the rest of one chat, or switch approvals off.
- **Caution after the web.** Once a task has read a web page or an API reply, every change it wants to make asks first, whatever the agent's approval setting.
- **Workspace.** The file tool cannot read or write outside `data/workspace/`. The shell starts there, but on your own computer a shell command can reach anything your user account can, which is why commands ask first. Use Docker for a hard wall.
- **Secrets.** Each stored key is tied to one host and is filled in outside the model's view. Agents never see your keys.
- **The page.** Without a password it answers only on `localhost` and refuses requests from other websites. It will not start on a network address without a password.

Found a security problem? Please report it privately: see [SECURITY.md](SECURITY.md).

## The Mac app, built yourself

The Mac app is Talqava Office in its own window, with nothing else to install once built. On an Apple-chip Mac with Apple's command-line tools and Node.js 22.18 or newer:

```bash
npm install
```

```bash
./desktop-mac/build.sh
```

The app is written to `desktop-mac/dist/Talqava.app`. Copy it to your Applications folder to use it. It keeps its data in `~/Library/Application Support/Talqava`. A copy you build yourself opens without a warning on the Mac that built it. The download on the releases page is the same app, not yet signed by Apple.

**Windows and Linux (not yet tried by a person).** The older `desktop` folder builds a Windows installer (`npm run dist:win`) and a Linux AppImage (`npm run dist:linux`), each on its own kind of computer. The **Desktop builds** workflow on GitHub builds both and checks that the packaged app's server starts. On Windows, the agents' shell tool needs [Git for Windows](https://git-scm.com). If you try one, please [tell us how it went](https://github.com/Talqava/Talqava/issues/20).

## Run it on a server (always on)

On any small Linux server with Docker:

```bash
cp .env.example .env
```

Edit `.env`: set `ANTHROPIC_API_KEY` and a long `TALQAVA_PASSWORD`. Then:

```bash
docker compose up -d --build
```

The page listens on the server's own `127.0.0.1:8787` only. Reach it from your computer with an SSH tunnel:

```bash
ssh -L 8787:localhost:8787 you@your-server
```

and open <http://localhost:8787>. Tailscale, or an HTTPS reverse proxy such as Caddy in front of it, also work. Do not publish port 8787 to the internet over plain HTTP: the password would travel unencrypted.

## Settings

| Setting | Where | Notes |
| --- | --- | --- |
| AI model | Connections → AI models | Claude, OpenAI, Gemini, Mistral, OpenRouter, Azure, LiteLLM, local models and more |
| API key | Settings or `ANTHROPIC_API_KEY` | For Claude |
| Budget per task | Settings | 40 steps and $1 by default, shared with everything handed on |
| Check before starting | Settings | On by default |
| Cost saving | Settings | Off by default |
| Approvals | Settings | Ask (default) or run everything |
| Appearance | Account menu → Look | Light (default), dark, or match your computer |
| Password | `TALQAVA_PASSWORD` in `.env` | Required off `localhost` |
| Address | `HOST`, `PORT` in `.env` | Default `127.0.0.1:8787` |
| Trusted proxy | `TALQAVA_TRUST_PROXY` in `.env` | The address of a reverse proxy in front of Talqava (e.g. `127.0.0.1`), so "approved networks" judges the real visitor's address from `X-Forwarded-For`. Without it, everyone coming through the proxy counts as this computer |
| Other names | `TALQAVA_HOSTS` in `.env` | Names a reverse proxy on the same machine forwards, comma-separated (e.g. `talqava.example.com`). Talqava on `127.0.0.1` answers only to `localhost` and these |
| Data folder | `TALQAVA_DATA_DIR` in `.env` | Default `./data` |

## For developers

### How the code is laid out

| Folder | What it is |
| --- | --- |
| `src/core` | The shared core: the agent loop, budgets, the system prompt, and the tools every edition has. It reaches storage only through interfaces. |
| `src/core/models` | The model layer: one interface, with an adapter for Claude and one for chat-completions services, prices, and the model check. |
| `src/local` | This edition: file storage, the team (`orgs.ts`), tasks and their journal (`quests.ts`, `work.ts`), files (`library.ts`, `workspace.ts`), contacts (`contacts.ts`), budgets (`spend.ts`), the activity log, connections, the MCP server, and the web server (`server.ts`, with each section of its answers in a file under `routes/`). |
| `public` | The screens: TypeScript served to the browser with its types taken out (`app.ts`, with pieces such as `words.ts` in files of their own), the stylesheets and fonts. |
| `crew` | The six starter agents, one YAML file each. |
| `marketplace` | The ready-made roles behind Add someone, and the ready-made teams (`teams.yaml`). |
| `quests` | The five ready-made checked tasks. |
| `desktop-mac` | The Mac app: one Swift file and a build script. |
| `desktop` | The older Electron app, used for the Windows and Linux builds. |
| `guide` | The user guides, one per page of the app. |
| `evals` | The task test suite and its saved baselines. |
| `test` | Tests for the core and the local edition. |
| `docs` | The architecture map ([open it in a browser](docs/architecture.html)), plans, and the [brand guide](docs/brand/README.md) with the logos. |

The code is TypeScript, run directly by Node: there is no build step. Agents are files: a short YAML file each, with a name, a role, instructions, powers, a model, approvals and a budget. A file with the same name in your data folder's `crew/` folder replaces a starter.

### Tests

```bash
npm run check
```

This type-checks the code and runs the tests, including a few that keep the code healthy: the largest files may only get smaller, and nothing unused is kept (`test/health.test.ts`). The tests run against stand-ins for the AI models and for GitHub, so they need no key and cost nothing. Before a release, run the checked tasks against each model you support:

```bash
npm run eval -- --model local/qwen3:8b
```

A run that scores worse than the saved baseline in `evals/baselines/` exits with an error.

## Contributing

Talqava is open source and contributions are welcome: bug reports, ideas, new marketplace roles, translations of plain-language wording, and code. Start with [CONTRIBUTING.md](CONTRIBUTING.md), and please follow our [Code of Conduct](CODE_OF_CONDUCT.md).

## License

[MIT](LICENSE). Copyright (c) 2026 GR Investments LLC, which develops Talqava. Talqava includes open-source components under their own licences, listed with their notices in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md); how we choose and track them is in our [open-source policy](legal/OPEN_SOURCE_POLICY.md).

Using Talqava is covered by our [Terms of Use](legal/TERMS.md), [Privacy Policy](legal/PRIVACY.md) and [Acceptable Use Policy](legal/ACCEPTABLE_USE.md). In short: Talqava runs on your computer and your data goes only to the services you connect. Without an account, the one thing sent to us is a short record, with nothing about you in it, that the Terms of Use were agreed to; an optional Talqava account adds an off-site copy of your encrypted backups. The app shows all of these under Settings → About and legal, and in the Mac app's Help menu.
