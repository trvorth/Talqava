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
| `terms` function and table | The record that the terms were agreed to: a random number for the copy of Talqava, the terms' date, when, and the app's version. Filed under the account once its owner signs in | Anyone |

Every table has row security on and no row permissions, so only the functions (with their own short-lived keys) read or write them. No API key is stored anywhere: each function gets one from Appwrite with only the scopes listed in `appwrite.config.json`. Function logging is off, so nobody's messages end up in execution logs.

## Limits to know about

- **Deleting is for the caller's own account only.** The function takes who is asking from their sign-in, never from the request. Appwrite has no permission as narrow as "delete yourself", so its key does hold `users.write`; the code is what keeps it to the caller. It holds no permission over files: backups go with the caller's own sign-in.
- **Only the 50 MB limit for each file is enforced by the server.** The app removes older backups itself to keep 3 within 50 MB in total, but a changed copy of the app could keep more. Watch the storage used.

The `backups` table is not used at present.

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

The functions use [node-appwrite](https://github.com/appwrite/sdk-for-node) (BSD-3-Clause). It runs on Appwrite, not in the app.
