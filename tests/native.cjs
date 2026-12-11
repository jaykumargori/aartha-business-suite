// Start the real Electron entry point with an isolated user profile and folder picker.
const { app, dialog } = require("electron");
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os"),
  assert = require("node:assert/strict");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "aartha-native-"));
const folder = path.join(root, "company");
fs.mkdirSync(folder);
app.setPath("userData", root);
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
const timeout = setTimeout(() => {
  console.error("Native test timed out");
  app.exit(1);
}, 60000);
app.once("browser-window-created", (_, win) => {
  win.webContents.once("did-finish-load", async () => {
    try {
      const result = await win.webContents.executeJavaScript(`(async()=>{
    const db=window.AARTHA_DB
    await db.api('/api/status')
    const pending=db.chooseFolder()
    const until=Date.now()+10000
    while(!document.querySelector('.vault-dialog')&&Date.now()<until)await new Promise(r=>setTimeout(r,25))
    const secret=crypto.randomUUID()
    for(const input of document.querySelectorAll('.vault-dialog input'))input.value=secret
    document.querySelector('.vault-dialog form').requestSubmit()
    await pending
    const owner={username:'owner',password:crypto.randomUUID(),company_name:'Disposable native test'}
    await db.api('/api/setup','POST',owner)
    const timer=window.setInterval
    let periodic
    window.setInterval=(cb,ms,...rest)=>{
      if(ms===900000)periodic=cb
      return timer(cb,ms,...rest)
    }
    await loadApp()
    window.setInterval=timer
    if(document.querySelector('#appShell').classList.contains('hidden'))throw Error('Dashboard failed')
    await db.api('/api/customers','POST',{name:'Native customer'})
    await periodic()
    const [point]=await db.getRecoverySnapshots()
    const automatic=(await db.api('/api/integrity')).lastBackup
    if(!point||point.reason!=='periodic'||!automatic?.saved)throw Error('Scheduled checkpoint failed')
    await openIntegrity()
    if(!document.getElementById('modalRoot').textContent.includes('POST /api/customers'))throw Error('Missing customer audit')
    closeModal()
    await db.api('/api/customers','POST',{name:'Temporary addition'})
    await db.restoreRecoverySnapshot(point.id)
    await db.api('/api/login','POST',owner)
    const data=await db.api('/api/bootstrap')
    return {customers:data.data.customers.length,backup:automatic.name,points:(await db.getRecoverySnapshots()).length}
   })()`);
      assert.equal(result.customers, 1);
      assert.ok(result.points > 0);
      assert.ok(fs.existsSync(path.join(folder, result.backup)));
      assert.ok(
        fs.readdirSync(folder).some((f) => f.startsWith("AARTHA_Safety_")),
      );
      assert.ok(!fs.existsSync(path.join(folder, "AARTHA_LOCK.json")));
      for (const f of fs.readdirSync(folder))
        assert(
          !fs
            .readFileSync(path.join(folder, f), "utf8")
            .includes("Native customer"),
        );
      console.log(
        process.platform,
        "PASS native dashboard, encryption, IPC, IndexedDB recovery, automatic and safety backups",
      );
      clearTimeout(timeout);
      app.exit(0);
    } catch (e) {
      console.error(e);
      app.exit(1);
    }
  });
});
require("../platforms/desktop/main.js");
