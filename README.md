# AARTHA Business Suite

**1.6.0 [optional Google Drive preview](docs/GOOGLE_DRIVE.md).** Read the [local protection and recovery guide](docs/LOCAL_PROTECTION.md) before opening a workspace. Test with a copy. Conversion changes files in place. Edit the shared application in `src/`. The Chrome extension and both desktop installers package the same HTML, styles, scripts and assets.

- `src/browser-db.js` implements local company storage, accounts, license verification and the application API. The public verification key is part of the application.
- `src/folder.js` selects Chrome's File System Access API or the desktop bridge.
- `platforms/chrome-extension/` contains the Manifest V3 manifest and toolbar worker.
- `platforms/desktop/` contains the Electron main process, preload bridge and app icons. Only the main process handles desktop paths.
- `docs/` preserves historical notes and the pilot test plan from the extension.

## Development

Use Node.js 22.12+ and npm. Run commands from this directory. Run `npm ci` first.

| Command | Result |
| --- | --- |
| npm run dev | Start Electron locally |
| npm test | Exercise both folder adapters against temporary files with simulated Electron, Chrome and IndexedDB APIs |
| npm run test:native | Run the isolated Electron test on macOS or Windows |
| npm run build:extension | Generate dist/extension and the Chrome ZIP. Use Load unpacked in chrome://extensions with the generated directory |
| npm run build:windows | Generate a Windows x64 NSIS installer |
| npm run build:mac | On macOS, generate the Apple silicon app and DMG, ad hoc sign the app and verify the image |
| npm run verify | Compare the Chrome ZIP and both desktop app archives to the source files. Pass -- chrome, -- windows or -- mac to check one build |
| npm run build:demo | Generate a separate fictional workspace under dist and print a random login and workspace passphrase for it. Use a clean profile |

## Data and release checks

Choose a dedicated local directory and create an owner on first launch. Keep a verified backup before upgrades. Use a copy of the workspace during testing. Each client has its own recovery cache. Avoid simultaneous edits to a shared folder. This edition does not synchronize users across devices.

Production builds retain login, trial and license checks. Never commit customer files, backups, license issuance keys or signing credentials. Generated packages stay in dist. The Windows installer is unsigned and the Mac build is not notarized. Before distribution, test the installed application on each target including licensing, invoices, printing, exports, WhatsApp sharing, multi-company switching and recovery. Complete release signing separately.
