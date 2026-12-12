# Optional Google Drive backup

Local storage remains primary. Direct uploads are disabled until the company owner connects Google Drive in Settings → Backup schedule & security. The existing synced folder option has separate controls. Enabling both can create two copies.

## Configuration before client testing

Use a single Google Cloud project for both client types. Enable Drive API, configure Google Auth Platform, add the tester under Audience and register the drive.file scope. Keep the app in Testing for the pilot.

* Create a Desktop app client. Download its installed-client JSON outside this repository. Select it at the first connection on Windows or macOS. The default browser handles OAuth with PKCE and a temporary localhost callback. Electron safeStorage protects the saved configuration and refresh token in the local user profile. Keep the downloaded JSON private. Client provisioning is required on each fresh desktop installation.
* The registered Chrome extension client uses ID oenebmgielpffiegfkdkjialghidgdmg. The checked-in public key stabilizes the unpacked extension ID. The manifest contains the public Chrome client ID and requests only drive.file. A new extension ID has separate settings and recovery storage. Keep the prior extension installed, close its workspace, and test the new build against a separate copy.
* Use one account per device profile. Company preferences pin the Drive account ID. Disconnect stops pending uploads for the current company and clears device credentials across companies. To revoke the grant, remove AARTHA in Google Account connections. Existing Drive files remain.

## Operation and recovery

After local verification the app queues each manual or scheduled encrypted backup, including change-triggered backups. A failed upload leaves the local file intact. Keep the app unlocked on that company to retry. Check Retry / refresh to see the latest result. Never remove a queued local file. Transfers have a 20 MiB limit and a 28-second request timeout. No automatic cloud deletion or synchronization is performed. Monitor Drive capacity, especially with frequent changes.

Files appear in My Drive. Filenames expose time and type. Only app-tagged, owned, unshared files are listed. Upload compares the local SHA-256 digest against Drive metadata. Restore checks the downloaded digest and authenticated encryption, validates the data, and requires a local safety backup before replacement. The list covers all companies in this account. Use a temporary company in a clean test folder for a recovery drill, choose the file by timestamp, provide the original passphrase or recovery key and log in with the restored credentials.

## Verification

Run npm test for simulated API and OAuth tests, including a real local callback listener. npm run test:native covers native settings and folder copies. Neither command contacts Google. For a separate transport check, run node tests/drive-roundtrip.cjs prepare, transfer only the generated .aartha file, then run node tests/drive-roundtrip.cjs restore TEMP_DIRECTORY DOWNLOADED_FILE. Keep test-only.json local. This standalone test does not validate the app's OAuth grant.

Before release, use the registered clients to repeat a fictional backup in each packaged app. Confirm file ownership, offline retry, correct account, cross-platform restore and login, then disconnect. Record live results separately from simulated tests.

### Live desktop OAuth test

Run `npx --no-install electron tests/live-drive.cjs "/path/to/desktop-client.json"` in a local checkout with dependencies installed. Select the approved test account. This opt-in test creates one private encrypted fictional file in My Drive, uses a temporary Electron profile, refreshes the token, downloads and compares bytes, performs a desktop restore and checks the downloaded file against the Chrome storage adapter. It clears the temporary local credentials after the run. The test leaves the encrypted test file on Drive. The randomly generated passphrase is discarded. This test uses desktop sign-in and simulated platform storage bridges. Test chrome.identity separately in the installed extension.
