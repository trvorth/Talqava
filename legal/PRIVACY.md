# Privacy Policy

*Effective 29 November 2026*

Talqava is software you run on your own computer. **We do not collect your data.** Talqava has no analytics, no tracking and no crash reporting, and you do not need an account to use any of it. Without an account, the one thing it sends to us is a short record, with nothing about you in it, that the Terms of Use were agreed to (see below). If you choose to make a Talqava account, we keep what the section "If you make a Talqava account" lists, and nothing more. This policy explains what Talqava keeps on your computer, what it sends to us, and what it sends to the services you choose to connect.

Talqava is developed by GR Investments LLC. "We" and "us" mean GR Investments LLC. "You" means the person or organization using the Talqava app.

## What stays on your computer

Everything Talqava knows is stored in its data folder on your computer:

- your organizations, positions and groups;
- chats, tasks, their reports, receipts and the activity log;
- memory, skills and schedules;
- workspace pages, Office documents, sheets and notes, their history and their tables;
- library documents, and the text read from them;
- the people you add under Security: their name, email, role, a scrambled form of their password that cannot be turned back into it, and when they signed in;
- your settings, including API keys and sign-ins you add;
- a note in your settings that the Terms of Use were agreed to: which version, when, and the name of the person signed in. The name stays on your computer;
- encrypted backups, when you set them up, in the folder you choose. Only a key made from your passphrase is kept, never the passphrase.

On a Mac, the app keeps this in `~/Library/Application Support/Talqava Agents/data` (or `Talqava/data`). If you run Talqava from the source code or the installer, it is the `data` folder you chose. We cannot see or reach any of it.

**A record of what was sent** is kept in that folder for 30 days: which AI models were called and how much text was sent, the titles and sensitivity levels of pages handed to agents, changes made in connected services, and the names of websites agents called. It holds no content and is sent nowhere; you read it under Security.

**API keys and sign-ins** (for example an Anthropic key, OpenRouter or GitHub) are stored in that folder. Each is tied to the one service it belongs to, is sent only to that service, and is never shown to an AI agent.

## The record that the terms were agreed to

When you press **I agree** on the Terms of Use, Talqava sends a short record to our accounts service (see "Where it is stored" below), so that we can show the terms were agreed to. It holds only:

- a random number made for your copy of Talqava, which says nothing about you or your computer;
- the date of the Terms of Use you agreed to;
- the date and time you agreed;
- the version of Talqava.

It holds no name, email, password, content or settings. Like any request to a website, it reaches us from your internet address; we do not keep that address with the record. If the record cannot be sent (for example you are offline), your agreement still counts on your computer, and Talqava tries again later until it is sent. It is sent again only when the terms change and you agree to the new ones. We keep these records for as long as we may need to show the terms were agreed to.

If you sign in to a Talqava account, the records from your copy of Talqava are filed under your account, so that we can show which terms the account agreed to. Records sent while you are signed in are filed there too. When the account is deleted, the records are kept but no longer linked to you.

## If you make a Talqava account

A Talqava account is optional. Everything in Talqava works without one. An account adds services that need a server: an off-site copy of your backups, and a private way to write to us. Signing in or out does not change anything else Talqava does on your computer.

**What we keep for an account**, on our accounts service:

- your email address, and a display name if you give one;
- when the account was made;
- the computers signed in to it: the name each computer gives itself (such as "Sam's MacBook"), when it signed in, and when it was last used. For each sign-in, the service also records the internet address it came from, the country that address is in, and the kind of system and app that signed in;
- the backups you choose to send off-site. Each is encrypted on your computer with your backup passphrase before it is sent. The passphrase never leaves your computer, so **we cannot open your backups**, and nor can anyone who gets hold of them from us;
- messages you send to support;
- the records that the terms were agreed to, as described above.

**What we do not keep:** passwords (there are none; you sign in with a code we email you), your Talqava data, your API keys, or the content of your backups in a form anyone can read.

**Signing in.** When you ask to sign in, we email a 6-digit code and a short phrase to the address you typed. Talqava shows the same phrase, so you can check the email is really from your request. The code works once, for a short time. Your internet address is also used to stop one address asking for too many sign-in emails.

**How long we keep it.** Until the account is deleted. Off-site backups are kept up to the space your account has (50 MB at the moment) and the newest few (3 at the moment); Talqava removes older ones to make room. A backup you remove is deleted at once.

**Deleting the account.** In Talqava, open Settings and press **Ask to delete my account**, or write to us. This signs you out and sends us a request with your email address. A person then deletes, within 30 days, the account, the list of computers, every off-site backup and your support messages. The records that the terms were agreed to are kept, but no longer linked to you. Your data on your computer, and backups in your own folder, are not touched.

**Where it is stored.** Our accounts service runs on [Appwrite Cloud](https://appwrite.io), which stores account details, off-site backups, support messages and the terms records for us in its New York region, in the United States. Appwrite acts only on our instructions, and also sends the sign-in emails.

**What we use it for:** only to provide these services: to sign you in, keep and return your backups, and answer you. We do not sell it, show you advertising, or use it to train AI models. We share it only with Appwrite, which runs the accounts service for us, or when the law requires us to.

**Your rights.** You can see what we keep for your account, correct your name, remove your off-site backups and ask for the account to be deleted at any time, in the app or by writing to us. Depending on where you live (for example in the EU, the UK or California), you may have further rights under data protection law, such as to receive a copy of your data or to complain to your data protection authority.

## What leaves your computer, and where it goes

Talqava sends information off your computer only to services you choose to use, and only to do the work you ask for:

| When you… | Talqava sends… | To |
| --- | --- | --- |
| Chat, or give an agent a task | Your message, the agent's instructions, and the parts of your memory, workspace pages (and rows of their tables an agent reads) and library documents that match the task (never documents or pages you marked Private) | The AI model provider you chose: Anthropic, OpenRouter, or any provider you add. A model running on your own computer receives it locally, and nothing leaves. |
| Mark an item Confidential or Restricted and limit where that level may go (Security) | Nothing from those items, to any AI service you did not allow for that level | Only the services you allowed |
| Let an agent search or read the web | The search words, or the address of the page | Your AI provider's web search, or the web page's own site |
| Talk to your assistant from Telegram (optional) | What you write to your bot, and what the assistant answers. Your bot's token is sent to Telegram with each request | Telegram |
| Have a recording written out, or speak instead of typing | Nothing you say. It is written out by a speech program on your own computer. The first time, Talqava downloads the speech model you choose; that request carries no information about you beyond what any download does (your internet address) | The whisper.cpp project's files on Hugging Face (huggingface.co), for the one download |
| Press **Show the catalogue** on Add someone, or add an agent from it | A request for the catalogue's list, or for that agent's file. Nothing about you, your team or your work: only what any request to a website carries, such as your internet address | GitHub, where the public catalogue is kept |
| Connect GitHub or a repository | Requests about the repositories you choose, signed with your GitHub sign-in | GitHub |
| Send the audit record to a monitoring system (Security) | Every audit entry: who did what, when, and what it cost. Never keys or passwords. | Only the address you give |
| Press **Read the words in this picture** on a picture in the Library | That picture | Your team's AI service (a Claude model), once, when you press it |
| Press **Read the words** on a picture attached to a note or document | That picture | Your team's AI service (a Claude model), once, when you press it |
| Connect a built-in service: HubSpot, Mailchimp, Slack, Asana, Trello, Calendly, Typeform, Zendesk, GitLab, Xero, Pipedrive, Todoist, Jira, ClickUp, Klaviyo or Square (Connections) | The key you paste, and what an agent reads or changes there: orders, products and customers; contacts, companies and deals; audiences and the people in them; channel messages; tasks and cards; booked meetings; form answers; support tickets; issues and merge requests; invoices, bills, contacts and accounting reports; deals, people and organizations; to-dos; payments, orders and items | Only that service (for WooCommerce, your own shop; for GitLab, gitlab.com or your company's own GitLab) |
| Connect Gmail, Google Calendar, Google Drive, Outlook or OneDrive (Connections) | Your own registered app's ID (and secret), the sign-in tokens, and what an agent reads or changes there: emails and drafts; calendar events; file names and the text of files it reads | Only Google or Microsoft |
| Sign in to a service through Talqava's website (only for services where Connections says the sign-in passes through auth.talqava.com) | The one-time sign-in code, and the sign-in tokens the service returns, as they pass through. Nothing is stored there | Talqava's sign-in service at auth.talqava.com, and the service you are signing in to |
| Connect a WordPress site (Connections) | Your user name and application password, and the posts and pages an agent reads, writes or changes | Only your own site |
| Add a connector (MCP server) | What an agent sends to that connector's tools | That connector's service |
| Store a key for another service | The requests an agent makes to that service, with your key | That service only |
| Use OpenRouter | The name "Talqava" and the address talqava.com, as OpenRouter asks apps to identify themselves. Nothing about you. | OpenRouter |
| Connect an AI service | A request to check the key and list the service's models, with your key | That service only |
| Look at a service's models, or use one | A request for OpenRouter's public list of models and prices, to show what each model costs and can do. It carries no key and nothing about you, only the name "Talqava" and talqava.com. Done at most once a day. | OpenRouter |
| Open Talqava, or look at a service's models | A download of LiteLLM's public list of model prices, to show what each model of a connected service costs and can do. It carries no key and nothing about you. Done at most once a day. | GitHub, where the list is published |
| Sign in to a Talqava account (Settings, optional) | The email address you type, and this computer's name | Talqava's accounts service, run for us by Appwrite in the United States, which emails you a sign-in code |
| Send a backup off-site (Security › Backups, optional, needs an account) | The backup file, encrypted on your computer with your passphrase, which is never sent. We cannot open it | Talqava's accounts service (Appwrite, United States) |
| Write to support from Talqava (Settings, needs an account) | Your message, its subject, and the version of Talqava | Talqava's accounts service (Appwrite, United States) |
| Press **I agree** on the Terms of Use | The record described above: a random number for your copy of Talqava, the date of the terms, when you agreed, and Talqava's version. Nothing about you | Talqava's accounts service (Appwrite, United States). If you are signed in, it is filed under your account |
| Choose backup models | When your chosen model's service is down, busy or out of credit, the same request goes to the next backup's service | The backup's service |
| Add Talqava to the Claude desktop app | Nothing over the internet: Talqava adds itself to Claude's settings on your computer | Your computer |

Each of these services handles what it receives under **its own privacy policy and terms**, not this one. Read them before you connect a service, in particular your AI model provider's, since it receives the content of your chats and tasks.

## Your choices

- **Choose a local model** to keep everything on your computer.
- **Mark documents and pages Private** to keep them from every AI agent and model.
- **Remove a service** at any time under Connections or Settings; Talqava stops sending anything to it.
- **Use Talqava without an account.** Nothing changes, and nothing about you is sent to us.
- **Delete your data** by deleting the data folder (or an organization, a chat, a page or a document inside the app). Without an account there is no copy anywhere else for us to delete; the only thing we hold is the record that the terms were agreed to, which has nothing about you in it.
- **Ask for your Talqava account to be deleted**, if you made one, under Settings. Everything we keep for it is deleted with it, except the records that the terms were agreed to, which are no longer linked to you.

## Children

Talqava is made for businesses and is not directed at children under 13. We do not knowingly collect personal information, from children or anyone else.

## Security

Talqava runs only on your computer by default and refuses requests from other websites. If you run it on a server, protect it with a password and an encrypted connection, as the readme explains. To report a security problem, see our [Security policy](../SECURITY.md).

## Our website, and Google Analytics

This policy covers the Talqava app, and the Talqava accounts service the app uses. Our website, talqava.com, is separate from the app.

**Google Analytics on the website.** Pages of talqava.com that you visit in a web browser use Google Analytics to count visits and see which pages are read. It sets cookies in your browser and sends Google details of your visit: the pages you open, when, roughly where you are (from your internet address), the kind of device and browser, and the site you came from. Google handles this under its own [privacy policy](https://policies.google.com/privacy) and [how Google uses information from sites that use its services](https://policies.google.com/technologies/partner-sites). When you first visit, the website asks whether you allow these cookies. If you are in the European Economic Area, the UK or Switzerland, none are set until you say yes; elsewhere they are set unless you say no. You can change your answer at any time with the "Cookie settings" link at the bottom of every page. You can also stop it by blocking cookies for talqava.com, with a browser that blocks trackers, or with [Google's opt-out add-on](https://tools.google.com/dlpage/gaoptout).

**What Google Analytics does not see:** anything from the Talqava app. The app never loads Google Analytics and sends nothing to Google (unless you connect a Google service yourself, as the table above says). The accounts service the app calls does not load it either, and signing in needs no web page.

## Changes

If Talqava ever starts sending anything more to us, we will say so here and in the app before it happens, and ask you first. We will update the date at the top whenever this policy changes; the history of every change is public on GitHub.

## Contact

Questions about privacy: contact us at [talqava.com/contact](https://talqava.com/contact).
