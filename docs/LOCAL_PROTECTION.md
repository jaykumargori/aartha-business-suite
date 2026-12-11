# Local protection preview · 1.4.0

Use a disposable or copied workspace for this preview. This release changes the storage format. Older builds cannot open converted files. Keep a second copy of the entire original folder on another physical device and test it before upgrading. Use one writer and a normal local filesystem. Do not use a synchronized folder or network share for concurrent editing.

## Opening a workspace

1. Quit every other instance. For an upgrade, choose a copy of the entire folder, including the company list, license and all company files. The desktop app can remember the last folder, so check the folder name before confirming conversion.
2. Create a strong, unique workspace passphrase and store it separately in an owner-controlled password manager. Everyone who unlocks this folder must be trusted with the entire folder, including its backups. Use a separate folder for a separate trust boundary. Individual user credentials remain necessary for app login.
3. Before converting, the app checks registered company data and writes encrypted company backups. It then converts files in place. If interrupted, preserve the whole folder, including AARTHA_VAULT.json. Reopen the copy using the same passphrase to resume. Verify company names, journals, invoices and balances before accepting the upgrade.
4. On subsequent launches enter the workspace passphrase and then sign in. Closing the app releases the in-memory key. Signing out alone leaves the folder unlocked for the next user. There is no vendor recovery or passphrase reset. Losing the passphrase can make both the database and all backups inaccessible.

The same src/vault.js handles Chrome, macOS and Windows. It derives a non-exportable AES-256-GCM key using PBKDF2-HMAC-SHA256 with 600,000 iterations and a 16-byte random folder salt. Each encryption uses a new 12-byte IV. Authenticated data binds format, salt and file purpose. A .aartha file contains its own salt and can be recovered separately with its original passphrase.

Database files, the company list, local license file, new recovery cache and snapshots, and new backups use authenticated encryption. Previously exported files, old browser caches and recovery vaults, CSV, PDFs, XML, and external copies are outside this conversion. Secure those separately. The folder path, filenames, sizes and timestamps remain visible.

## Backups and restores

- Each signed-in session requests an encrypted backup of the active company every 15 minutes and at logout. A page-close attempt is best effort. Sleep, suspended tabs, closed applications and loss of folder access can delay or prevent backups.
- Folder backups are read from disk, decrypted, checked and compared with the original state. Browser downloads cannot be read back automatically. The five most recent verified internal snapshots are retained per company and folder in that app profile. External files are not automatically pruned. Monitor disk usage and periodically copy verified backups off-device.
- Under Settings, open **Check journals & audit history** to see the most recent verified folder backup in this session and recorded changes. The history records user, operation, time, revision and journal counts. It is a local change history. It does not prove absence of rollback or replace independent accounting review.
- Before restoring, verify the intended company. Importing replaces the active company's data and user accounts. An administrator must be signed in. Restore and both resets require a fresh verified AARTHA_Safety file. If verification fails, resolve the disk or permission issue and try again.
- To rehearse disaster recovery, set up a new empty folder with a temporary owner. In Data Exchange select a backup, confirm replacement and supply the original passphrase when prompted. Sign in using the restored account and compare balances and invoice counts. A backup covers one company. Preserve the whole folder for all companies and licensing.
- Older compatible plain JSON and gzip backups can be imported. Only use trusted files. Plain legacy backups lack authenticated encryption. Unsupported records and unbalanced journals require review in a copy before migration.

## Conflict and interruption handling

A short-lived AARTHA_LOCK.json marker guards writes. Desktop uses exclusive creation. Chrome adds Web Locks where available. File contents are checked against the session's last observed versions. A stale writer must reopen and review the latest committed data before re-entering work. This is not a distributed lock. Avoid concurrent editing across apps and devices.

After a crash, first close all AARTHA tabs and desktop processes on all devices. Back up the complete folder. Only after confirming there is no writer, move any abandoned AARTHA_LOCK.json outside the folder. Reopen, verify the active company and compare against the latest verified backup. Individual file replacement does not make all files a single atomic transaction. If an interrupted save leaves inconsistent records, recover into a separate folder and reconcile before further use.

## Test scope

Run npm test for adapter, migration, conflict and fault-injection scenarios. Run npm run test:native on a graphical Windows or Mac runner for Electron with a temporary profile, simulated folder selection, actual disk IPC, dashboard, audit UI, scheduled checkpoint callback and IndexedDB recovery. The timer callback is invoked immediately for testing. CI builds and verifies each desktop archive and the extension. Interactive installer execution, real disk failure, hardware power loss, large data sets, historical customer data and all GST workflows require separate release testing.
