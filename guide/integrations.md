# Connections

Connections let your agents work in the tools your business already uses: email, calendars, files, your website, and dozens of others. Each one says plainly what agents can and cannot do with it.

## In short

- Open the account button at the bottom left, then **Connections**.
- A new connection starts at **Ask me before it changes anything**. Sending and deleting always ask.
- Your keys and sign-ins stay on this computer and are only sent to their own service.

## What you'll see

One sentence on how many connections you have and whether any needs you. Then:

- **A connection that stopped working**, first, in red, with **Sign in again** or **Fix it**.
- **Your AI model**, with what it has cost this month and **Change**.
- **What Talqava is signed in to**: each connection, who used it this week, what your team may do with it, and **Working** or **Not working**.
- **Add a connection**: search for a service, or answer **What should your team be able to do?**

A red dot on your account button means a connection needs you.

## Connect a service

1. Under **Add a connection**, press **Connect** on a suggestion, or search for the service.
2. Read what your team will be able to do with it.
3. Sign in on the service's own page. Talqava never sees your password.
4. Back in Talqava, it shows **Working**.

Some services need you to register a free app with them first. The service's page lists the steps.

## Choose what your team may do

On a connection's page, **What may your team do with it?** has three choices:

- **Only look**
- **Ask me before it changes anything** (how a new connection starts)
- **Change without asking**

Under **More** you can limit it to some agents, switch off single actions, or start a task when something arrives.

## Start a task when something happens

1. On a connected account, open **When something happens**.
2. Choose the event (a new payment, email, booking or form answer), the agent, and what it should do.
3. Press **Start watching**.

Talqava looks every five minutes. Only new things start a task, and at most five at a time.

## Email, calendar and files

- **Gmail** and **Outlook**: read email and write drafts. Sending always asks you first.
- **Google Calendar** and **Outlook's calendar**: see and add events. Removing always asks.
- **Google Drive** and **OneDrive**: find and read files, and save new text files. Existing files are never replaced.

A personal Google account asks you to sign in again every seven days. With Google Workspace there is no limit.

## Your WordPress website

1. In WordPress, open **Users**, **Profile**, and add an **Application Password** named Talqava.
2. In Talqava, choose **WordPress**, type your site address and user name, paste the password, and press **Check and connect**.
3. Choose whether agents write drafts only (the start), ask before each publish, or publish without asking.

Agents never delete anything. **Have an agent write a blog post on a schedule** sets up a regular post.

## Telegram

Write to your assistant from your phone.

1. In Telegram, message **@BotFather**, send `/newbot`, and copy the token.
2. In Talqava, choose **Telegram**, paste the token, and press **Check and connect**.
3. Open your bot in Telegram, press **Start**, and type the 6-digit code shown.

It answers only you. Approvals still happen in Talqava.

## Code, connectors and keys

- **Git and GitHub**: connect repositories so agents can work on code in a separate copy. Agents never push, merge or deploy. Set aside under Labs until used.
- **OpenRouter**: one account for hundreds of models. See [AI models](ai-models.md).
- **Connectors and AI apps**: give agents tools from another service, or **Add Talqava to Claude** to use your team from the Claude app.
- **API keys for other services**: store a key by name, tied to one host. Agents never see the value.

## If something goes wrong

- **"Not working."** The service stopped accepting the sign-in. Press **Sign in again**. Nothing is lost.
- **"WordPress refused that."** Make a new application password and paste it again.
- **"That address does not answer as a WordPress site."** Use the exact address your browser shows, starting with `https://`.
- **"The code ran out before it was approved."** Press **Connect GitHub** for a new code.

## Related guides

- [AI models](ai-models.md)
- [Repeating jobs](schedules.md)
- [Security](security.md)
