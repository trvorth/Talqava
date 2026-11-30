# The app catalog: signing and publishing apps

Talqava Office comes with no apps. Owners add them from the app catalog, and Office adds only what is signed with a key it trusts (`src/local/app-keys.ts`). This page is for whoever signs and publishes apps.

## What is where

| Piece | Where |
| --- | --- |
| The app contract and the `talqava-app` command | `app-sdk/` (to become `@talqava/app-sdk` on npm, repository Talqava/app-sdk) |
| Talqava's own apps, as source | `apps/` (to move to Talqava/apps) |
| The catalog that comes with Office, signed | `app-catalog/` (built by `node scripts/build-apps.ts`) |
| The catalog online | The `apps` bucket of Talqava's Appwrite project: `catalog` and one file per package, readable by anyone (`appwrite/appwrite.config.json`) |
| Keys Office trusts | `src/local/app-keys.ts` |
| Adding, updating, removing, the sealed frame and what an app may ask for | `src/local/apps.ts`, `src/local/routes/apps.ts`, `public/app-frame.ts` |

Office reads both catalogs and offers the newest version of each app. The one that comes with Office means apps can be added with no account and no internet. Office reaches the online one only through the backend adapter (`src/local/backend.ts`), and trusts what it gets only because of the signature.

## Before the first release: the real signing key

Until this is done, everything is signed with the **test key** in `app-sdk/test-keys/`, whose secret half is public. Do not release Office trusting it.

1. On a computer that is not online (or a fresh, offline user account), with Node 22.18 or newer and a copy of this repository:
   `node app-sdk/src/cli.ts keygen talqava-2026 talqava-2026-key.json`
2. Copy `talqava-2026-key.json` to two encrypted USB keys, kept in different places. It never goes on a computer that is online, into a repository, into GitHub, or to anyone else.
3. The command prints the key's public half. In `src/local/app-keys.ts`, replace the `talqava-test` line with `"talqava-2026": "<public half>"`, and update the key test in `test/local/app-catalog.test.ts`.
4. On the offline computer, sign: `node scripts/build-apps.ts --key talqava-2026-key.json`. Bring `app-catalog/` back on a USB key and commit it.

## Publishing a new version of an app

1. Raise `version` in the app's `talqava-app.json`. Commit, and have the change reviewed.
2. On the offline computer, with that commit: `node scripts/build-apps.ts --key talqava-2026-key.json`.
3. Commit `app-catalog/` (Office's own copy).
4. Upload to the `apps` bucket in the Appwrite console: each new `<id>-<version>.tqapp` with the file ID `<id>-<version>`, then `catalog.json` with the file ID `catalog`, replacing the old one. Upload the catalog last, so it never lists a package that is not there yet.

Owners see **Update** on the app's card within a few hours. A version that asks for more permissions says so before it updates.

## Throwing a version away

Sign a catalog without it (move its `.tqapp` out of the folder, then `node app-sdk/src/cli.ts catalog <folder> --key ...`) and upload the catalog. Office never goes back to an older version on its own; owners who already have the version keep it until a newer one is out.

## If the key is lost or leaks

Make a new key as above, add it to `src/local/app-keys.ts` next to the old one, release Office, then sign with the new key only. Once that release is out, remove the old key in the next one.
