# Settings

Settings is where you choose how Talqava looks, what your assistant is called, and how your agents go about their work. Every choice saves as you make it: there is no Save button. Spending limits, approvals and privacy are on **Security**, the one place for each. Connecting AI services and other services is under **Connections**; see [AI models](ai-models.md) and [Connections](integrations.md).

## What you'll see

The account button at the bottom left, then **Settings**. The page has three tabs:

- **General**
  - **How Talqava looks**: light or dark, and an accent colour. Talqava starts in the light look.
  - **Your assistant**: what it is called, and the AI model your team uses, with **Check this model** and **Change in Connections**.
  - **Kept somewhere else**: **Open Security** takes you to spending limits, approvals and privacy.
- **How agents work**: five questions, each answered by picking a sentence, and one switch for the leads' daily note.
- **More**: the most steps in one run, **What you use**, **Labs**, and **About and legal** with where your files and data are kept on this computer.

If no AI service is connected yet, a banner at the top links to **Connections**.

## Key ideas

- **One place for each setting.** The monthly limit, the limit for one task, whether agents ask first, and hiding personal details are set under **Security › What agents may do**, and nowhere else, so two settings can never disagree. **Usage** shows how you stand against the monthly limit.
- **The team's model** is chosen in **Connections**. Settings shows it and lets you test it.
- **Choices take effect on work that starts next.** A task already running finishes the way it began.

## How to…

### Change the look

1. On **General**, choose **Light**, **Dark** or **Match my computer**.
2. Click a colour to change the accent colour used for buttons and highlights. It changes at once, in this browser or app window.

### Rename your assistant

On **General**, type the new name under **What it is called** and press Enter or click elsewhere.

### Test a model before relying on it

1. Choose the model under **Connections** (**Change in Connections** takes you there).
2. On **General**, press **Check this model**. It runs three short tests in under a minute and costs a few cents at most.
3. Read the result: **follows instructions**, **uses tools**, **chains steps**, and **Good for**.

### Choose how agents work

Open **How agents work** and pick one sentence under each question.

1. **Before a task starts**: **Check that nothing is missing** (the default) or **Just start**. With the check, the agent first makes sure it has the information, documents or access it needs. If something is missing it asks you in your Inbox instead of spending money guessing. The check shows on the task's receipt.
2. **How carefully agents think**: **Quick**, **Balanced**, **Thorough** or **Most thorough**. More thorough thinks longer and costs more. This applies to Claude models; other models think the way they always do.
3. **For bigger tasks**: **Show me a plan for work I give a lead** (the default), **Show me a plan for every task**, or **Go ahead without a plan**. The agent sends you a plan (the steps, who does each, and its cost estimate) and changes nothing until you approve it or ask for changes.
4. **When a task gets stuck**: **Try once more with a stronger model** (the default) or **Stop and tell me**. A task is stuck when it tries the same step again and again, or every step fails. With the first choice, it carries on once with the strongest model you set up that costs clearly more than the one it was using, within the same budget. A model on your own computer never moves up to one online. If it is still stuck, it stops and leaves a hand-over note.
5. **Saving money on simple steps**: **Every agent uses my model**, **Match the model to the work**, or **Cheaper models wherever they can do it**. With the second, and Claude Opus or Fable as your model, leads who plan keep your model, team members doing their own part use Claude Sonnet 5.5 (about half the price), and quick questions between agents use Claude Haiku 5.5. The third also gives leads Sonnet. With another AI service, the cheaper models come from your **backup models**, so Talqava never uses a model you did not choose: add cheaper backups under Connections to make it work. An agent you gave a model of its own keeps it, and the receipt shows which model did each step.
6. **A daily note from each lead**: with it on (the default), your Inbox gets one message a day: for every group, what moved since yesterday, what is stuck or waiting on you, and what is next. It is built from your tasks, so it costs nothing.

### Set spending limits, approvals and privacy

On **General**, press **Open Security**. Under **Spending, asking and privacy** you set the monthly limit for all agents together, the most one task may spend, whether agents ask before they act, and whether personal details are hidden from AI services. See [Security](security.md).

### Change how many steps one run may take

On **More**, under **A hard stop**, type a number in **Steps in one run**. 40 suits most work. A run that reaches it stops and asks to continue.

### How Talqava keeps long tasks cheap

Every step of a task sends the whole conversation to the AI service again, so long tasks cost more per step as they go. Talqava does three things for you, with nothing to switch on:

- **Shortening old steps.** Once an agent has used a large result, such as a long web page or file, later steps send a short version of it: its start and end, and a note that it was shortened. The newest results always go whole, and the agent can run the step again if it needs all of it. With Claude, Anthropic does this on its side. You still see every result in full in the chat.
- **Reading from cache.** The AI service remembers the parts of the conversation it has already read and charges about a tenth of the price for them.
- **A size limit on each result.** No single result can fill the conversation.

At the top of a chat, the line of tokens and cost shows how much was read **from cache**, and about how much shortening old steps **saved**. Point at the line for an explanation. A task's receipt shows the same for the whole task.

### Bring back a part that was set aside

On **More**, under **Labs**, tick the part. Nothing is deleted when one is off: whatever you made with it is kept, and agents can still use it.

### Read the licence and policies

On **More**, under **About and legal**, press **Terms of Use**, **Privacy Policy**, **Acceptable Use Policy**, **Licence (MIT)**, **Security policy**, **Open-source policy**, **Approved licence list** or **Third-party notices**. Talqava runs on your computer and sends nothing to its makers; your data goes only to the services you connect.

## Tips

- Keep **Check that nothing is missing** on, and agents asking first, while you get to know your agents.
- Start with a small limit per task. Raise it only for tasks that keep stopping short.
- Set a spending limit on the AI service's own website too, as a second safety net.

## If something goes wrong

- **"Choose a model" or "Add your Anthropic key" before a task starts.** The model is not connected. Press **Open AI models** in that message, connect the service, then try the task again.
- **A task keeps stopping short.** It reached its limit. Say "continue" in the task, or raise the limit for one task under **Security › What agents may do**.
- **Nothing happens when I change how carefully agents think.** That choice only applies to Claude models.

## Related guides

- [Security](security.md) (spending limits, approvals and privacy)
- [AI models](ai-models.md) (connecting AI services and backups)
- [Connections](integrations.md)
- [Activity log](audit-log.md)
- [Organization](organization.md) (monthly budgets for groups)
- [Inbox](inbox.md) (approvals and questions)
- [Getting started](getting-started.md)
