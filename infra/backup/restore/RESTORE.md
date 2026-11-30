# Restoring

How to get things back, from one file to everything. The plain-English plan,
with recovery targets and who does what, is the Talqava backup and disaster
recovery plan; this page is the commands.

Every tool here only says what it would do until you add `--apply`. Run it
once without, read the summary, then again with `--apply`.

## Before you start

On a Mac with the `talqava` AWS profile signed in:

```bash
cd infra/backup/restore
python3 -m venv .venv && . .venv/bin/activate && pip install boto3
export AWS_PROFILE=talqava
```

Write the time and what happened in the incident log first. Times below are
ISO 8601. A time with no zone is UTC, so add one: `2026-12-01T09:00-05:00`.

## How versions are kept

| Layer | Where | Kept for | Who restores |
| --- | --- | --- | --- |
| Earlier versions of a file | The person's computer (Files) | 20 per file, 90 days | The person: **Earlier versions**, **Bring back** |
| Deleted files | The person's computer (Files) | 30 days | The person: **Deleted**, **Put back** |
| Nightly backups | The person's computer | Newest 7 | The person: **Restore this one…** |
| Off-site backups | Talqava cloud | Free 3, Plus 30 | The person: **Bring back to this computer** |
| Old and deleted pieces | Main bucket version history | 30 days | Talqava: `tqrestore.py space` |
| Locked copy of every piece | Vault, Ohio | 31 days, cannot be deleted early | Talqava: `tqrestore.py space` or `full` |
| Code, issues, pull requests | Vault, `code-mirror/` | 90 nightly copies | Talqava: `git clone` from a bundle |
| Release files | Vault, `releases/` | Kept | Talqava |
| Account records | Vault, `appwrite-exports/` | 35 nightly, monthly for 90 days | Talqava: `appwrite_restore.py` |

Pieces are sealed on the person's computer and never changed once stored. So
"restoring" a piece means making a deleted one current again. The list of
which pieces make up which file lives on the person's computer and in their
backups, so their files read correctly again once the pieces are back.

## A person lost a file or their computer

They do this themselves; see the Files and Backups guides. Point them to:

1. **Changed or deleted a file:** Files, the file, **Earlier versions** or
   **Deleted**.
2. **New computer:** install Talqava, sign in, Security, Backups, **Kept
   off-site**, **Bring back to this computer**, then **Restore this one…**
   with their passphrase.

Talqava cannot open anything for them: without their passphrase or keys, the
data stays sealed. That is by design.

## A person's cloud copies were deleted by mistake

For example, a bug, a stolen sign-in, or "I deleted the wrong thing" within
30 days. You need their account id (Appwrite console, Auth) and roughly when
things were last right.

```bash
python3 tqrestore.py versions u/<account id>/ --vault            # look first
python3 tqrestore.py space u/<account id>/ --at <time> --ids-out pieces.json
python3 tqrestore.py space u/<account id>/ --at <time> --ids-out pieces.json --apply
```

Then let the app see those pieces again. The app reads only pieces with a row
in Appwrite's `objects` table, so put back the rows from the newest export
taken **before** the delete:

```bash
aws s3 cp s3://talqava-user-data-vault/appwrite-exports/daily/<day>.json.gz .
python3 appwrite_restore.py rows <day>.json.gz --pieces pieces.json --apply
```

It puts back only rows that are missing, and adds only their size to the
space's room. For an organization use `o/<team id>/`. Check with the person
that their files open, then note it in the incident log.

## A person's account was deleted or damaged

Within 35 days, from the nightly export taken before it happened:

```bash
python3 appwrite_restore.py user <day>.json.gz --user <account id>
python3 appwrite_restore.py user <day>.json.gz --user <account id> --apply
```

That brings back the account with the same id, its plan label, preferences,
organization memberships and its rows. Then bring back its folder as above.
Their sign-in codes and sessions are not restored; they sign in again.

## Appwrite lost its data, or the project is gone

1. Make the tables: in a new or emptied Appwrite project, `appwrite push
   tables` and `appwrite push functions` from `appwrite/` in this repo, and
   set the functions' settings again (S3 key and bucket).
2. Fill it from the newest export:

   ```bash
   python3 appwrite_restore.py full <day>.json.gz --project <project id>
   python3 appwrite_restore.py full <day>.json.gz --project <project id> --apply
   ```

   It stops before writing anything if a table is missing.
3. Re-run the Stripe sync so plan labels match what each customer pays.
4. If the project id changed, ship an app update that points at it.
5. Email everyone that they need to sign in again. Anyone who joined after
   the export signs up again.

The restore key needs write access to users, teams and rows. Make it only for
the restore and delete it afterwards. Give it as `APPWRITE_RESTORE_KEY` or
type it when asked; never put it in a file.

## The main bucket is lost or can't be trusted

Rebuild every folder from the vault into a new bucket in Ohio:

```bash
aws s3api create-bucket --bucket talqava-user-data-restore --region us-east-2 \
  --create-bucket-configuration LocationConstraint=us-east-2
aws s3api put-bucket-versioning --bucket talqava-user-data-restore \
  --versioning-configuration Status=Enabled
python3 tqrestore.py full --at <time> --to talqava-user-data-restore
python3 tqrestore.py full --at <time> --to talqava-user-data-restore --apply
```

Then point the support function's `TALQAVA_S3_BUCKET` at the new bucket, give
the product's key access to it (`aws/storage-policy.json`), run the drill
against it, and set up replication from it to the vault (`setup.sh`). The
vault itself is never a restore target.

## GitHub is lost or locked

Every night the code of all three repositories, with full history, plus their
issues and pull requests, is copied to `code-mirror/<day>/` in the vault.

```bash
aws s3 cp s3://talqava-user-data-vault/code-mirror/<day>/Talqava.bundle .
git clone Talqava.bundle Talqava        # every branch and tag is there
git -C Talqava remote set-url origin <new home>
git -C Talqava push --mirror origin
```

Do the same for `apps.bundle` and `app-sdk.bundle`. The `*.jsonl` files beside
them hold issues, pull requests and comments, one per line. Release files are
under `releases/<repo>/<tag>/`.

## Quarterly drill

First week of January, April, July and October:

```bash
python3 tqrestore.py drill --log drills.log
```

It stores a throwaway file, checks it reaches the vault, deletes it, brings it
back byte for byte, checks the vault refuses to delete its copy, and checks
last night's account export is there. It prints PASS or FAIL per check and
exits with 1 if anything failed. Then, by hand:

- Clone last night's code bundle and run `npm ci && npm run check`.
- Load last night's export into a throwaway Appwrite project with
  `appwrite_restore.py full` and check the user count.
- Each recovery-key holder confirms their piece is where it should be.

A failed drill becomes the top fix before anything else ships.

## Tests

```bash
pip install boto3 'moto[s3]'
python3 -m unittest test_restore.py
```

They run the tools against a stand-in for S3 and a fake Appwrite.

## What this does not cover yet

- Losing all of Ohio or the AWS project: that needs a second provider.
- Backups kept in Appwrite's own storage (until they move to S3) are not in
  the nightly export.
- Nothing alerts anyone when the nightly export fails; the drill catches it
  at the latest.
