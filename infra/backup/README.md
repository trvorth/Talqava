# Backups

How Talqava keeps a second copy of what people store with it, and what is and
is not running yet. Everything here is set up with `setup.sh`, one step at a
time, and every step is safe to run again. No keys are kept in this folder.

## What is running

- **The main store keeps old versions** (`talqava-user-data`, Ohio). If a file
  is changed or deleted, the earlier version stays for 30 days and can be
  brought back. The key the product uses cannot remove old versions.
- Uploads that never finish are cleared after 1 day. That rule was there
  before, and is kept instead of the 7 days first planned.

## What is written but not set up

These steps have **never been run**. They wait for a decision on where the
second copy lives.

| Step | What it makes |
| --- | --- |
| `vault` | The second copy, `talqava-user-data-vault`. Every copy is locked for 30 days and nobody can delete it early, AWS support included. |
| `replication` | Copies every new file to the vault. |
| `export` | A nightly copy of the Appwrite accounts and tables, at 03:00 New York time. |
| `run-export` | Takes that nightly copy straight away. |

**Why they wait.** The plan puts the vault in Oregon. AWS refuses that: a
project on the new AWS experience can only store files in its own Region
(Ohio). Turning on AWS's advanced features lifts the limit, but it cannot be
undone and it removes the project's spend limit. The steps after it depend on
the vault. They stop if the vault is missing or belongs to anyone else, so
nothing can be sent to a stranger's bucket of the same name.

To use another Region, set `VAULT_REGION` when running the steps.

## How long things are kept, once it is all running

- Copies of files: deleted files leave the vault about 31 days later.
- Nightly exports: 35 days. Monthly exports: 365 days. The vault then holds the
  old version for 31 days more before it is gone for good.
- So a file or account somebody deletes stays in the backups for a while. The
  privacy wording has to say so before this is used for real people.

## The Appwrite key

The nightly export needs its own read-only key with these scopes and no others:
`users.read`, `teams.read`, `databases.read`, `tables.read`, `rows.read`.
(`collections.read` and `documents.read` are the older names. Talqava's
database uses tables and rows.) Passwords and password hashes are left out of
the export. Files are not in it either: they are copied by replication.

Store it without it reaching the screen or the shell history. Copy the key,
then:

```bash
pbpaste | aws secretsmanager put-secret-value --profile talqava --region us-east-2 --secret-id talqava/appwrite-export-key --secret-string file:///dev/stdin
```
