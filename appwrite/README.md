# Talqava's accounts service

The optional Talqava account, the off-site copy of backups, support messages and the record that the Terms of Use were agreed to all run on one [Appwrite](https://appwrite.io) project. This folder sets that project up. The app reaches it only through its backend adapter, `src/local/backend-appwrite.ts` (the rule is in `src/local/backend.ts`).

Talqava works without any of this. Nothing here sees what is in a backup: backups are encrypted on the owner's computer, with a passphrase that never leaves it, before they are sent.

## What is in the project

| Piece | What it is for | Who may use it |
| --- | --- | --- |
| Email code sign-in | Signing in with a 6-digit code and a matching phrase. No passwords | Anyone with an email address |
| `backups` bucket | Encrypted backups, up to 50 MB each, `.tqbackup` only | Signed-in people add files; each file is readable and removable only by its owner |
| `support` function and table | Messages to support, filed with the sender's account and email, and emailed to the `support` topic when an email provider is set up | Signed-in people send; only the team reads |
| `support` function: `{ "action": "delete-account" }` | Deletes the caller's own account at once: backups, support messages, then the account. Terms records are kept, unlinked | Signed-in people, for their own account only |
| `support` function, when a backup arrives or goes | Keeps each account within its plan, noted in the `backups` table | Runs on bucket events |
| `support` function: `{ "action": "storage", "op": ... }` | Cloud storage on Amazon S3 for Files, synced Contacts, backups and organization sync: checks the caller, their organization and their plan's room, then hands out single-use S3 addresses (15 minutes, one object, exact size). The bytes go straight to S3, already encrypted on the computer. Account deletion removes the person's S3 folder | Signed-in people, for their own space and organizations they have joined |
| `objects` and `spaces` tables | Each stored piece's id, space and size (never a name or content); each space's total, and an organization's plan and seats | Only the function |
| `terms` function and table | The record that the terms were agreed to: a random number for the copy of Talqava, the terms' date, when, and the app's version. Filed under the account once its owner signs in | Anyone |

Every table has row security on and no row permissions, so only the functions (with their own short-lived keys) read or write them. No API key is stored anywhere: each function gets one from Appwrite with only the scopes listed in `appwrite.config.json`. Function logging is off, so nobody's messages end up in execution logs.

## Limits to know about

- **Deleting is for the caller's own account only.** The function takes who is asking from their sign-in, never from the request. Appwrite has no permission as narrow as "delete yourself", so its key does hold `users.write`; the code is what keeps it to the caller. Backups go with the caller's own sign-in.
- **Backup limits are enforced by the server.** When a backup arrives, the `support` function removes the same account's oldest arrivals until the plan's limits hold (free: 3 copies within 50 MB). Its key's permission over files is for this. A file that names no owner is removed. The limits come from the account's label, which only the team can set: to add a paid plan, add it to `PLANS` in `functions/support/src/main.js` and in `src/local/backend-appwrite.ts`, and give paying accounts its label. Plus is 5 GB and 30 copies. A single backup over 50 MB also needs a larger file limit on the bucket (Appwrite Pro) and on the `bytes` column of the `backups` table.
- **Uploads that never finish** are removed by the `support` function whenever a backup arrives from anyone, if they began over two hours ago. Between arrivals nothing removes them. Appwrite's free plan has no schedules; on a paid plan, also set the function's schedule to `17 * * * *` and it runs every hour, with no change to the code.

## Cloud storage on Amazon S3

All user data in the cloud lives in one private S3 bucket in us-east-2 (owner's decision, 30 November 2026): a person's under `u/<account id>/`, an organization's under `o/<team id>/`. Appwrite keeps only accounts, sign-in, plans and the two small tables above. The function signs S3 addresses itself (`functions/support/src/s3.js`, AWS Signature Version 4, no AWS SDK); its key may reach that one bucket only (`../aws/storage-policy.json`).

To set it up, with the owner's yes, run `../aws/storage-setup.sh` from a computer signed in to the Talqava AWS account. Then, in the Appwrite console under Functions > support > Settings > Variables, set `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` (shown once by the script), `TALQAVA_S3_BUCKET` and `TALQAVA_S3_REGION`. Until those are set, storage answers "Cloud storage is not set up yet." Space per plan is in `SPACE` in `functions/support/src/storage.js`; an organization's plan and seats go in its `spaces` row (`o-<team id>`), written by billing only.

## Setting it up

With the [Appwrite CLI](https://appwrite.io/docs/tooling/command-line/installation), from this folder:

```bash
appwrite login
appwrite push all
```

`appwrite.config.json` holds the project's ID. For your own Appwrite, change `projectId`, then run the app with `TALQAVA_ACCOUNT_URL=https://your-appwrite/v1` and `TALQAVA_ACCOUNT_PROJECT=<your project ID>`. `TALQAVA_ACCOUNT_URL=off` turns accounts off, and `TALQAVA_TERMS_RECORD_URL=off` stops the terms record.

Two things are set in the Appwrite console rather than here:

- **Email.** Appwrite Cloud sends the sign-in codes itself. To email support messages, add an email provider under Messaging and subscribe the team to the `support` topic. Until then, messages wait in the `support` table.
- **Custom SMTP and email templates**, if the sign-in email should come from a Talqava address.

The live copy of `support` was deployed minified from `functions/support/src/main.js`; `appwrite push functions` replaces it with the file as it is here.

Before pushing `support`, make sure the folder holds every part of it (accounts, backups, cloud storage and organizations): a push replaces the whole function, so a part missing here disappears from the live one.

Each function push also gives the function a public web address (`appwrite proxy list-rules` shows it). The app never uses it, so delete it after the push with `appwrite proxy delete-rule --rule-id <id>`.

The functions use [node-appwrite](https://github.com/appwrite/sdk-for-node) (BSD-3-Clause). It runs on Appwrite, not in the app.
