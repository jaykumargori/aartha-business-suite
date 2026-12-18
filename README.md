# AARTHA Business Suite

The main branch is the source of truth for the offline v1.3.0 validation candidate. Edit the shared application in `src/`. The Chrome extension and both desktop installers package the same HTML, styles, scripts and assets.

- `src/browser-db.js` implements local company storage, accounts, license verification and the application API. The public verification key is part of the application.
- `src/folder.js` selects Chrome's File System Access API or the desktop bridge.
- `platforms/chrome-extension/` contains the Manifest V3 manifest and toolbar worker.
- `platforms/desktop/` contains the Electron main process, preload bridge and app icons. Only the main process handles desktop paths.
- `docs/` preserves historical notes and the pilot test plan from the extension.



## Internal testing branch

This branch is an internal-only test build. It reports an unrestricted internal-test license status and skips the 7-day trial and signed-license validity write restrictions so NEXT IT can exercise all workflows without activation. Normal owner/staff login and role/module permissions remain enabled. Do not merge, cherry-pick or distribute these changes as a customer release. Customer licensing remains unchanged on `main`.

## Development

Use Node.js 22.12+ and npm. Run commands from this directory. Run `npm ci` first.

| Command | Result |
| --- | --- |
| npm run dev | Start Electron locally |
| npm test | Exercise both folder adapters against temporary files with simulated Electron, Chrome and IndexedDB APIs |
| npm run build:extension | Generate dist/extension and the Chrome ZIP. Use Load unpacked in chrome://extensions with the generated directory |
| npm run build:mac-intel | On macOS, package the Monterey Intel build with Electron 43 and verify the DMG. Run npm run verify -- mac-intel to check the native runtime and app files |
| npm run build:windows | Generate a Windows x64 NSIS installer |
| npm run build:mac | On macOS, generate the Apple silicon app and DMG, ad hoc sign the app and verify the image |
| npm run verify | Compare the Chrome ZIP and all three desktop app archives to the source files. Pass -- chrome, -- windows or -- mac to check one build |
| npm run build:demo | Generate a separate fictional workspace under dist and print a random login for it. Use a clean profile |

## Data and release checks

Choose a dedicated local directory and create an owner on first launch. Keep a verified backup before upgrades. Use a copy of the workspace during testing. Each client has its own recovery cache. Avoid simultaneous edits to a shared folder. This edition does not synchronize users across devices.

Production builds retain login, trial and license checks. Never commit customer files, backups, license issuance keys or signing credentials. Generated packages stay in dist. The Windows installer is unsigned and the Mac build is not notarized. Before distribution, test the installed application on each target including licensing, invoices, printing, exports, WhatsApp sharing, multi-company switching and recovery. Complete release signing separately.

## Download a main build

[Latest private release](https://github.com/jaykumargori/aartha-business-suite/releases/latest) · [Build history](https://github.com/jaykumargori/aartha-business-suite/actions/workflows/check.yml)

Sign in with repository read access. Under **Assets**, select the Apple Silicon (macOS 13+) or Intel (macOS 12+) DMG, Windows x64 setup EXE or Chrome extension ZIP. Extract the extension ZIP and use **Load unpacked** in Chrome developer mode. GitHub’s source archives are separate from the extension. These are internal builds. The Mac app is ad hoc signed and the Windows installer is unsigned.

Each pull request runs the application, browser layout and Chrome packaging checks. A push to main, including a merge, runs the application and browser checks before packaging all four targets in parallel. Only a fully verified set goes to Releases. Each release identifies its source commit with a `main-<full SHA>` tag and includes SHA-256 checksums. CI derives the packaged version and notes from main history. This workflow does not submit to the Chrome Web Store or install software on customer devices.

If a check or build fails, the previous release stays available. Fix the failure or rerun the failed job in Actions. Temporary packages expire after one day and are cleared after publication. After expiry rerun all jobs. If an interrupted upload leaves an unpublished draft for the same tag, inspect and remove that incomplete draft before retrying.

### Actions usage

Only main uses the standard macOS and Windows runners. Superseded PR runs are cancelled. Runner time, short-lived artifacts and caches count against the repository owner’s shared allowance. For a hard zero-overage limit, check [GitHub billing budgets](https://github.com/settings/billing/budgets) and enforce a zero paid Actions budget with **Stop usage when budget limit is reached**. Builds may pause when the allowance is exhausted.

## Software updates

For Monterey 12.7.6 on Intel, use AARTHA-macOS-x64.dmg. Keep Electron 43 on its latest compatible patch while supported and review its security support before each release. Apple Silicon and Windows retain the current runtime. The first upgrade from 1.3.0 is manual. Save work, close all copies and make an independent backup of the entire workspace before upgrading. Keep company folders outside the installation directory. Install over the existing app without uninstalling it. Test with a copy of a representative workspace before rollout.

In a packaged desktop app open **Settings → Software updates**. An administrator can sign into GitHub under Preferences with repository read access. Automatic startup checks can be turned off. To update without GitHub access, distribute the release's update.json and matching unrenamed installer together. Under Preferences select **Choose update file**, select update.json, review the version and changelog and confirm. Finish Windows setup or replace AARTHA in Applications from the Mac disk image. Reopen and check the installed version and company balances. Installation history records first opens observed on this device.

AARTHA verifies the signed manifest, platform, version, size and SHA-256 before handing off an installer. It checks the active company against disk and copies the company JSON files, registry and licence in the connected workspace to the app user data directory under Updates/before-*. These copies contain sensitive plaintext. Protect the OS account and restrict access. Keep independent backups of other folders, attachments and unsaved work. Avoid concurrent edits from other apps or devices. The next startup verifies the originals and recovery files. On a mismatch, preserve both directories and pending.json, and have support compare the files before restoring anything. There is no automatic overwrite or rollback.

For unpacked Chrome, back up first, replace the extension files at the original path and reload the same extension in chrome://extensions. Keep the existing profile and extension ID. Do not uninstall.

### Release maintenance

After baseline ab12de3, the first main change is 1.4.0. Use one merge or squash per release and a customer-facing PR title. A feat: title increments minor, a breaking title such as feat!: increments major, and other titles increment patch. A fix: title is labelled Fixed. Each first-parent commit advances the version even if CI fails. The bundled log lists up to 30 entries from source history and may include changes without a separately published installer. CI stamps temporary checkouts using node scripts/release.cjs before npm ci. Local unstamped builds retain the source version. Do not rewrite main history.

The signing step uses the repository Actions secret AARTHA_UPDATE_SIGNING_KEY (base64 PKCS#8 Ed25519). Only the matching public key ships. Protect workflow changes and main access. The secret cannot be read back from GitHub. For rotation, ship the next public key in a transition build authenticated with the old key before changing signing keys. Losing the old key requires a trusted manual upgrade. Manifest signing is separate from platform signing. Before rollout verify real downloads and upgrades on both operating systems with test data, including a cancelled installer and a restart.
