# Backups

How Talqava keeps a second copy of what people store with it, and what is and
is not running yet. Everything here is set up with `setup.sh`, one step at a
time, and every step is safe to run again. No keys are kept in this folder.

## What is running

All of it is in Ohio (us-east-2).

- **The main store keeps old versions** (`talqava-user-data`). If a file is
  changed or deleted, the earlier version stays for 30 days and can be brought
  back. The key the product uses cannot remove old versions. Uploads that never
  finish are cleared after 1 day.
- **A locked second copy** (`talqava-user-data-vault`). Every new file is copied
  there, and each copy is locked for 30 days: nobody can delete it early.
- **A nightly copy of the Appwrite accounts and tables**, at 03:00 New York
  time (function `talqava-appwrite-export`). It fails with a clear message
  until its key is stored, and nothing alerts anyone when it fails.

| Step | What it makes |
| --- | --- |
| `main` | Versioning and the 30-day rule on the main store. |
| `vault` | The locked second copy. |
| `replication` | The rule that copies every new file to the vault. |
| `export` | The nightly Appwrite copy. The stored key is never overwritten. |
| `run-export` | Takes that copy straight away. |
| `alert` | Emails ricky@talqava.com when the nightly export fails (confirm AWS's first email). Not run yet. |
| `mirror` | Lets the nightly GitHub job (`.github/workflows/backup-mirror.yml`) copy all three repositories, their issues and pull requests, and every release file into the vault. Not run yet. |

Tested when it was set up: a test file reached the vault within half a minute,
and AWS refused to delete its locked copy. A full export has not been run yet.

**Where the vault is.** Ohio, the same Region as the main store. Oregon and
Virginia were considered, but AWS does not let a project on the new AWS
experience store files outside its own Region. So the vault protects against
deletion, mistakes and a stolen key. It does not protect against losing the
whole Region or the AWS project itself; that needs a second provider.

The steps stop if the vault is missing or belongs to anyone else, so nothing
can be sent to a stranger's bucket of the same name.

## Getting things back

The restore tools and the step-by-step for each kind of loss, plus the
quarterly drill, are in [restore/RESTORE.md](restore/RESTORE.md).

## How long things are kept, once it is all running

- Copies of files: deleted files leave the vault about 31 days later.
- Nightly exports: 35 days. Monthly exports: 90 days. Code copies: 90 days. Release files: kept. The vault then holds the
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
