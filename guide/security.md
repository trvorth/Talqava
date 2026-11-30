# Security

Security is where you set what agents may do and spend, keep backups, and, if others will use Talqava, decide who can sign in and what each person may do.

## In short

- Spending limits, approvals and privacy are set here, under **What agents may do**, and nowhere else.
- Some things agents can never get around, whatever is switched on.
- **Stop all agents**, at the top right, pauses every agent at once.

## What you'll see

On your own, the page opens with one sentence and a bar, such as "5 of 7 protections are on." Then four tabs:

- **Your protections**: what is **Worth switching on**, each with its control on the same line, then what is **On**. **Save a security report** lists every setting in force.
- **What agents may do**: four questions (changes, the web, running commands, connected services), then **Spending, asking and privacy**.
- **Backups**: when the last backup was, and **Back up now**. See [Backups](backups.md).
- **People**: roles, and the form that turns on sign-in for other people.

## Set spending limits and approvals

1. Open **What agents may do**.
2. Under **Spending, asking and privacy**, type an amount for **All agents together, in a month**, and for **One task, with everything handed on from it**. Leave a box empty for no limit.
3. Keep **Agents ask before they run a command, change a file or send anything** on.
4. Switch on **Hide personal details from AI services** if you like.

At the monthly limit, nothing new starts until you raise it or the month turns. **Usage**, in the account menu, shows how you stand.

## Usage and limits

**Usage**, in the account menu, shows what your team has spent this month against your limit, how that compares with last month, and where the month is heading.

- **What cost the most** opens each thing's receipt in place: who did each part, each answer from the AI model, and what it cost.
- **Limits** lists every limit together: everyone in a month, one task, and each agent's own, with how far each has got. They are the same settings as on this page.
- Your Inbox tells you when an agent, or your whole team, passes 80% of a monthly limit, and again when the limit is reached.
- **Ways to spend less** says what a change would have saved this month, worked out from your own figures.

## What agents cannot get around

Talqava enforces these in its own code, not by asking the AI to behave:

- A step that sends, changes or deletes waits for your yes, unless you let that agent run without asking.
- A short list of dangerous commands is never run.
- Keys and passwords saved in Talqava are taken out of anything a tool returns.
- Spending stops at a task's budget and at the monthly limit.
- A chat from Telegram has no command line.

## Less common rules

**Less common rules**, on **What agents may do**, opens the full set of guardrails:

- Approved websites and services only.
- **Always ask a person first** for every change, with no "always allow".
- Who approves each kind of step, or **Two people must approve**.
- The most one task may spend, the longest it may run, and a daily limit for everyone.
- Pause an agent that keeps getting stuck.
- Only Marketplace items an owner approved.

An agent's own settings can be stricter than these, never looser.

## Sensitive information

Every page, document, note and Library file has a level: **Public**, **Internal** (the start), **Confidential** or **Restricted**. Under **Sensitive information**, choose for each level where it may be sent: any AI service, only approved ones, only models on this computer, or none. **Use the recommended settings** is a good start.

Talqava also notices when a file looks more sensitive than its level, such as card numbers or payroll, and offers to raise it. That check runs on this computer.

**What was sent** lists, for each day, which AI services were called, which pages agents read, and what changed in connected services. It never shows the content.

## Let other people sign in

1. On **People**, type your name, email and a password of at least 12 characters.
2. Press **Turn on people and sign-in**. You are now the Owner.
3. Under **People**, use **Add a person** with their name, email, role and a first password.

Roles: **Owner** and **Administrator** can do everything; **Manager** gives and approves work and changes the chart; **Member** gives tasks and edits files; **Auditor** reads everything and changes nothing. Turn on **Require a second step for everyone** for a code from a phone app as well as the password.

These parts are set aside under **Settings**, **More**, **Labs**, **Company features**, until you use them: single sign-on, approved networks, keeping records for a set time, legal hold, access reviews, and sending events to a monitoring system.

## If something goes wrong

- **"Too many wrong passwords."** Wait 15 minutes, or ask an administrator for a new password.
- **"That code is not right."** Codes change every 30 seconds. Check the phone's clock is set automatically.
- **An agent could not read something Confidential.** Its AI service is not allowed that level. Change the level, or approve the service.
- **"Your role does not allow that."** Ask an owner or administrator.

## Related guides

- [Backups](backups.md)
- [Activity log](audit-log.md)
- [Settings](settings.md)
