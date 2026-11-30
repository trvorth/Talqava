# Getting started

Talqava Office is a team of AI agents for your business. You ask in plain words, the agents do the work, and anything that sends, changes or deletes waits for your yes.

## In short

- Install Talqava, agree to the terms, and connect an AI service. The set-up chat walks you through it.
- Your work is kept on your computer. An account is optional.
- Start small: two or three agents, approvals on, and a budget.

## Install Talqava

1. Download the Mac app from the releases page (github.com/Talqava/Talqava/releases) and copy it to Applications. The first time, right-click it and choose **Open**.
2. Or, on a Mac or Linux computer with git and Node.js 22.18 or newer, paste this line into Terminal and press Return:

```bash
curl -fsSL https://raw.githubusercontent.com/Talqava/Talqava/main/install.sh | sh
```

Run the same line again later to update. Your data is kept.

## Agree to the terms

The first screen gives the main points of the Terms of Use. Press **I agree** to carry on. You are asked again only if the terms change. See [Terms and privacy](terms.md).

## The set-up chat

The first time, a short chat with your assistant asks one thing at a time.

1. Choose **Build my team**, **Connect an AI model**, or **Just let me ask something**.
2. For a team, say what your business does in one sentence and press **Continue**.
3. Untick any positions you do not want and press **Add these**. Nothing is added before that.
4. It then points you to what is left, usually connecting an AI model.

**Back** goes one question back. **Skip set-up** closes the chat; you can still do each step yourself.

## Connect an AI service

Your agents need an AI model to think with.

1. Open the account button at the bottom left, then **Connections**, then **AI models**.
2. Pick a service. **Anthropic (Claude)** works best for agent work.
3. Press **Connect**, get a key from that company's website, paste it in, and press **Connect**.
4. Choose a model and press **Use for my team**.

Want something free and private? Install Ollama or LM Studio, start a model, and press **Find models on this computer**. See [AI models](ai-models.md).

## Give your first task

1. Open **Tasks** and type what you want, for example "Find ten wholesale bakeries near us".
2. Check who Talqava suggests for it, or pick someone else.
3. Press **Give the task**.
4. Watch the number on **Inbox**. Agents ask questions and ask for your yes there.
5. When the task is done, open it. Its **Receipt** says what was done and what it cost.

## Find your way around

The strip down the left has **Home**, **Tasks**, **Team**, **Apps**, **Help** and **Inbox**. The round button at the bottom is your account.

- **Home**: ask your assistant anything, and see what needs you. See [Chat](chat.md).
- **Tasks**: work you handed to your team, and work that repeats. See [Tasks and goals](tasks.md).
- **Team**: your agents, who leads whom, and what they know. See [Agents](work-in-progress.md).
- **Apps**: the tools you add, such as Files and Contacts. Talqava starts with none. See [Apps](apps.md).
- **Help**: this guide. Press **/** to search it.
- **Inbox**: everything waiting for your answer. See [Inbox](inbox.md).
- **The account button**: Connections, Security, Activity log, Usage and Settings.

The box at the top of every page finds anything: a file, a task, an agent or a page.

## Parts that are set aside

Some parts are built but hidden until you switch them on, under **Settings**, **More**, **Labs**: the Organization designer, Company features, the full Marketplace, Git repositories, Goals, and the older chart views. Sheets, Slides and Projects are apps now: add them under **Apps**. Nothing is deleted when a part is off.

## Good habits

- **Keep approvals on.** Agents then stop before commands, file changes and sending things.
- **Set budgets.** Each task has one ($1 and 40 steps unless you change it). Add a monthly limit under **Security**.
- **Add a backup model** from a second AI service, so work carries on if one is down.
- **Turn on backups.** See [Backups](backups.md).
- **Look at the Activity log** now and then. See [Activity log](audit-log.md).

## Where to get help

- **Help with this page**, in the account menu, opens the guide for the page you are on.
- Every guide ends with **If something goes wrong**.
- Signed in? **Write to support** is under **Settings**, **General**. See [Your account](account.md).
- Report a problem at github.com/Talqava/Talqava/issues.

## Related guides

- [Words Talqava uses](glossary.md)
- [Chat](chat.md)
- [Look and themes](look.md)
