# Organizations, sync and shared encryption

The full design, with its reasoning and the decisions Ricky made, is the doc "Talqava organizations, multi-user and sync
design". This file is the short version for people working on the code.

## The pieces

| File | What it does |
| --- | --- |
| `src/local/cloud/crypto.ts` | Identities (X25519 + Ed25519), sealing keys for one holder, AES-256-GCM, passphrase locking (scrypt), printed recovery codes, 2-of-3 shares. Only algorithms browsers also have. |
| `src/local/cloud/keys.ts` | Organization key rings: create, let members in, rotate on removal, owner recovery by printed code, Talqava recovery on or off, Talqava's offline release. |
| `src/local/cloud/sync.ts` | The sync engine: outbox, push, pull, field-level merge, text conflicts kept, tombstones, encrypted files, the routines lease. |
| `src/local/cloud/backend.ts` | The `CloudBackend` interface the one backend adapter implements. No provider names. |
| `src/local/cloud/recovery.ts` | The public half of Talqava's recovery key (not made yet) and the words shown about it. |
| `scripts/recovery-key.ts` | Makes Talqava's recovery key on an offline computer, and releases an organization's keys after a verified request. |
| `src/local/cloud/link.ts` | Links the app's organizations to shared ones: keys in the keychain, sharing, joining, the org chart synced both ways, people, handover, recovery. |
| `src/local/cloud/agents.ts` | The agents holding positions travel with the chart. Their abilities, approvals and model stay on each computer: one that arrives has nothing switched on, and one whose instructions someone else changed asks before changes again. |
| `src/local/cloud/library-sync.ts` | The library folder between computers: documents up to 25 MB, encrypted one by one, under ids the backend cannot read names from. Both versions kept when two people change one at once; a removed document is moved to the hidden `.Removed` folder. Per-document access settings stay on each computer for now. |
| `src/local/cloud/database-sync.ts` | Pages (with their text) and memory between computers. Private pages, pins and reminders stay on each computer; someone else's edit becomes the next revision here; a page deleted elsewhere goes to Deleted. History, suggestions, comments and attachments are not shared yet. |
| `src/local/routes/sharing.ts`, `public/sharing.ts` | Settings › General › Work together. |
| `test/local/cloud-memory.ts` | An in-memory `CloudBackend` for tests, enforcing the same rules the real one must. |

The backend never receives a secret key or a readable record. It sees public keys, roles, who belongs where, sealed
envelopes and ciphertext, with a little plain metadata per entry (organization, scope, kind, id, clock, key version,
author, device).

## What the backend must enforce

| Role | Invite | Change roles, remove | Grant keys (write envelopes) | Billing | Push |
| --- | --- | --- | --- | --- | --- |
| owner | yes | yes | yes | yes | every kind |
| admin | yes | yes | yes | no | every kind |
| manager | no | no | no | no | every kind |
| member | no | no | no | no | page, file, task, approval, memory, chat, log |
| auditor | no | no | no | no | nothing |

This is `ROLE_RULES` and `mayPush()` in `backend.ts`. Also:

- Invites stop at the organization's paid seats. Pending invites do not count.
- `getEnvelopes` returns only the caller's own envelopes, plus `recovery:owner` ones for the owner.
- `updateOrganization`: `keyVersion` by owners and admins; `recovery`, `ownerRecovery` and `name` by the owner only.
- `deleteEnvelopes` by the owner only.
- `push` checks the role may write each kind and that `author` is the caller, then gives each entry the organization's
  next sequence number. Sequence numbers never repeat or go backwards.
- `publishIdentity` with new public keys keeps the old ones in `previous` and deletes that person's envelopes in every
  organization.
- `removeMember` ends access at once and deletes the person's envelopes. The owner cannot be removed.

## Not built yet

- Switched off: everything here, Settings included, stays hidden unless `TALQAVA_TEAMS=on` (`teamsSwitchedOn()` in `link.ts`).
- The adapter's implementation of `CloudBackend` (the accounts work owns the adapter and the backend setup), and the
  one call that hands it to `useCloud()` with the signed-in session. Until then Work together says "Not available".
- Syncing tasks (they need a rule for which computer works on each one, so two never run it), page history,
  suggestions, comments and attachments, and per-document library access. The chart, agents, library folder, pages
  and memory sync now.
- A storage limit per organization (only the 25 MB per document cap exists).
- Invites by email: they wait for an email service for talqava.com.
- The web app and the Windows build.
- Talqava's recovery key itself: it is made once, offline, with Ricky, using `scripts/recovery-key.ts new`.
