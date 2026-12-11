# Local protection preview · 1.5.0

Use a disposable or copied workspace for this preview. This release changes the storage format. Older builds cannot open converted files. Keep a second copy of the entire original folder on another physical device and test it before upgrading. Use one writer and a normal local filesystem. Do not use a synchronized folder or network share for concurrent editing.

## Opening a workspace

1. Quit every other instance. For an upgrade, choose a copy of the entire folder, including the company list, license and all company files. The desktop app can remember the last folder, so check the folder name before confirming conversion.
2. Create a strong, unique workspace passphrase and store it separately in an owner-controlled password manager. Everyone who unlocks this folder must be trusted with the entire folder, including its backups. Use a separate folder for a separate trust boundary. Individual user credentials remain necessary for app login.
3. Before converting, the app checks registered company data and writes encrypted company backups. It then converts files in place. If interrupted, preserve the whole folder, including AARTHA_VAULT.json. Reopen the copy using the same passphrase to resume. Verify company names, journals, invoices and balances before accepting the upgrade.
4. On subsequent launches unlock the folder with its passphrase or recovery key, then sign in with your individual user credentials. Signing out locks this app instance. Close other open sessions separately. Idle locking defaults to 15 minutes and discards unsaved forms. A suspended process checks again when it resumes.

## Owner setup

In Settings, open **Backup schedule & security**. Schedule and destinations are specific to the current company and app profile on this device. Configure each company separately. Clearing the profile removes those preferences and retry lists.

- **Recovery key.** Use Reveal recovery key and confirm your owner login password and original workspace passphrase. Create this key before losing the passphrase. The displayed key disappears after 60 seconds but remains valid for this workspace and backups encrypted with its key. Store it separately on protected offline media. The key is equivalent to the workspace decryption key. Do not sync it to Drive, include it in backups or share it with staff. All companies in the folder share the same key. It does not reset an account password. There is no vendor escrow. Losing both secrets can permanently prevent recovery.
- **Schedules.** Choose every 15 minutes, hourly at a selected minute, daily at a local time, or after every saved change. Save the schedule before choosing a folder. Each change creates a full backup file. Consider hourly backups for large, frequently updated companies. Check free space regularly. During an active session the scheduler checks every 30 seconds. A missed hourly or daily run creates a single current backup on resuming. The app cannot back up while closed, asleep or locked.
- **Second local copy.** Select a dedicated folder on another physical drive. Use Back up now, confirm the latest copy and rehearse a restore before disconnecting it.
- **Google Drive.** Optional and off by default. Sign in to Google Drive for desktop, then choose a private folder in My Drive, preferably mirrored locally. AARTHA writes only encrypted backup files there. Google handles synchronization. Check the Drive client to confirm uploads. AARTHA has no Google account credentials and does not verify remote delivery. Keep the live database outside synchronized folders. File sizes and timestamps are visible.
- **Retry.** The local backup remains primary. When a copy fails, keep the original file. Pending copies are retried while the company is active. Reconnect the folder if permission was lost. Turning off a destination stops retries and leaves existing files alone. Local safety backups and internal snapshots stay local. The download action saves only to the browser download location.
- **Audit receipts.** New events include a digest of the business records. Each save creates an authenticated checkpoint of the history in the local app profile. Export an encrypted .audit checkpoint to independent storage and verify it against the same workspace and company later. This compares the earlier history prefix even after additional events. It cannot establish a trustworthy timeline if the app, folder and all independent receipts are replaced together. Preserve the original folder for verification. A portable company restore continues the destination history.

The same src/vault.js handles Chrome, macOS and Windows. It derives a non-exportable AES-256-GCM key using PBKDF2-HMAC-SHA256 with 600,000 iterations and a 16-byte random folder salt. Each encryption uses a new 12-byte IV. Authenticated data binds format, salt and file purpose. A .aartha file contains its own salt and can be recovered separately with its original passphrase.

Database files, the company list, local license file, new recovery cache and snapshots, and new backups use authenticated encryption. Previously exported files, old browser caches and recovery vaults, CSV, PDFs, XML, and external copies are outside this conversion. Secure those separately. The folder path, filenames, sizes and timestamps remain visible.

## Backups and restores

- The default schedule requests an encrypted backup of the active company every 15 minutes and at logout. A page-close attempt is best effort. Sleep, suspended tabs, closed applications and loss of folder access can delay or prevent backups.
- Folder backups are read from disk, decrypted, checked and compared with the original state. Browser downloads cannot be read back automatically. The five most recent verified internal snapshots are retained per company and folder in that app profile. External files are not automatically pruned. Monitor disk usage and periodically copy verified backups off-device.
- Under Settings, open **Check journals & audit history** to see the most recent verified folder backup in this session and recorded changes. The history records user, operation, time, revision and journal counts. Verify exported receipts periodically. Keep independent accounting records.
- Before restoring, verify the intended company. Importing replaces the active company's data and user accounts. An administrator must be signed in. Restore and both resets require a fresh verified AARTHA_Safety file. If verification fails, resolve the disk or permission issue and try again.
- To rehearse disaster recovery, set up a new empty folder with a temporary owner. In Data Exchange select a backup, confirm replacement and supply the original passphrase when prompted. Sign in using the restored account and compare balances and invoice counts. A backup covers one company. Preserve the whole folder for all companies and licensing.
- Older compatible plain JSON and gzip backups can be imported. Only use trusted files. Plain legacy backups lack authenticated encryption. Unsupported records and unbalanced journals require review in a copy before migration.

## Conflict and interruption handling

A short-lived AARTHA_LOCK.json marker guards writes. Desktop uses exclusive creation. Chrome adds Web Locks where available. File contents are checked against the session's last observed versions. A stale writer must reopen and review the latest committed data before re-entering work. This is not a distributed lock. Avoid concurrent editing across apps and devices.

After a crash, first close all AARTHA tabs and desktop processes on all devices. Back up the complete folder. Only after confirming there is no writer, move any abandoned AARTHA_LOCK.json outside the folder. Reopen, verify the active company and compare against the latest verified backup. Individual file replacement does not make all files a single atomic transaction. If an interrupted save leaves inconsistent records, recover into a separate folder and reconcile before further use.

## Test scope

Run npm test for adapter, migration, conflict and fault-injection scenarios. Run npm run test:native on a graphical Windows or Mac runner for Electron with a temporary profile, simulated folder selection, actual disk IPC, dashboard, audit UI, scheduled checkpoint callback and IndexedDB recovery. The timer callback is invoked immediately for testing. CI builds and verifies each desktop archive and the extension. Interactive installer execution, real disk failure, hardware power loss, large data sets, historical customer data and all GST workflows require separate release testing.
