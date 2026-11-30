# Backups

Talqava can back up everything every night, encrypted with a passphrase only you know. With an optional account, it can also keep a copy off-site.

## In short

- Set up backups once under **Security**, **Backups**. Then they happen every night while Talqava is open.
- Without your passphrase, nobody can open a backup, including you. Write it down.
- The off-site copy needs a Talqava account. It stays encrypted, so we cannot open it.

## Set up backups

1. Open **Security**, then **Backups**.
2. Type a passphrase of at least 12 characters and press **Set up backups**.
3. Write the passphrase down somewhere safe.
4. Press **Back up now** to make the first one.

The newest 7 backups are kept. You can change the folder to one that is copied off this computer, such as a synced drive.

## Check a backup works

Press **Test a restore** now and then. Talqava opens the newest backup with your passphrase and reads every file back, without changing anything.

## Keep a copy off-site

1. Sign in under **Settings**, **General**. See [Your account](account.md).
2. Open **Security**, **Backups**, and find **Off-site copy**.
3. Tick **Send each nightly backup too**.
4. To send one straight away, press **Send the newest backup now**.

The copy is exactly the backup on this computer, encrypted with your passphrase, which never leaves this computer. The card says how much space you are using. **Remove** deletes an off-site copy without touching the ones here.

## Get your data back

1. Under **Your backups**, press **Restore this one…** and type your passphrase.
2. Quit Talqava and open it again. Everything goes back to how it was in that backup.

What you had before is kept in a folder named `data-before-restore-…`. Until you reopen Talqava, **Call it off** cancels. Afterwards, **Put it back** undoes the restore.

To look inside a backup without changing anything, press **Restore into a new folder**.

## Restore from the off-site copy

1. Under **Kept off-site**, press **Bring back to this computer** beside the backup.
2. It now shows under **Your backups**. Test or restore it as usual, with your passphrase.

## If something goes wrong

- **Forgot the passphrase.** A backup cannot be opened without it. Set up backups again with a new one; older backups stay locked.
- **"Nothing is kept off-site yet."** Press **Send the newest backup now**, or tick **Send each nightly backup too**.
- **No backup last night.** Talqava was closed, or the computer was asleep. Press **Back up now**.

## Related guides

- [Your account](account.md)
- [Security](security.md)
