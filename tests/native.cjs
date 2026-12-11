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
const drive = path.join(root, "Mock Drive"),
  external = path.join(root, "External");
fs.mkdirSync(drive);
fs.mkdirSync(external);
dialog.showOpenDialog = async (_, options) => ({
  canceled: false,
  filePaths: [
    options.title.includes("Google Drive")
      ? drive
      : options.title.includes("separate")
        ? external
        : folder,
  ],
});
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
    setPage('settings')
    const control=Array.from(document.querySelectorAll('button')).find(el=>el.textContent.includes('Backup schedule & security'))
    if(!control)throw Error('No owner button')
    control.click()
    const waitFor=async fn=>{
      const stop=Date.now()+8000
      while(!fn()&&Date.now()<stop)await new Promise(r=>setTimeout(r,30))
      if(!fn())throw Error('Expected Settings control did not appear')
    }
    await waitFor(()=>document.getElementById('showRecovery'))
    document.getElementById('showRecovery').click()
    const reveal=document.querySelector('.vault-dialog[open] form')
    reveal.elements.pass.value=secret
    reveal.elements.login.value=owner.password
    reveal.requestSubmit()
    const limit=Date.now()+6000
    while(!reveal.querySelector('textarea')&&Date.now()<limit)await new Promise(r=>setTimeout(r,25))
    if(reveal.querySelector('textarea')?.value!==await db.backups.recoveryCode(secret,owner.password))throw Error('Unexpected recovery text')
    reveal.closest('dialog').querySelector('[type=button]').click()
    await new Promise(r=>setTimeout(r,100))
    if(document.querySelector('.vault-dialog textarea'))throw Error('Recovery text still displayed')
    for(const mode of ['hourly','daily']){
      const plan=document.getElementById('backupPlan')
      plan.elements.mode.value=mode
      plan.elements.mode.dispatchEvent(new Event('change'))
      plan.elements.minute.value='8'
      plan.elements.clock.value='17:09'
      plan.requestSubmit()
      const settings=await db.backups.status()
      if(settings.time!==(mode==='hourly'?'00:08':'17:09'))throw Error('UI clock mismatch')
      await waitFor(()=>document.querySelector('#backupPlan')!==plan)
    }
    await openBackupSettings()
    const form=document.querySelector('#backupPlan')
    if(!form)throw Error('Backup settings unavailable')
    form.elements.mode.value='change'
    form.requestSubmit()
    if((await db.backups.status()).mode!=='change')throw Error('Schedule did not save')
    closeModal()
    await db.backups.destination('drive',true)
    await db.backups.destination('local',true)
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
    const prefs=await db.backups.status()
    if(prefs.targets.drive.pending.length||prefs.targets.local.pending.length)throw Error('Copy was not verified')
    if(!(await db.backups.check(await db.backups.receipt())).verified)throw Error('Receipt failed')
    const code=await db.backups.recoveryCode(secret,owner.password)
    if(!code.startsWith('AARTHA-R1-'))throw Error('Owner recovery failed')
    return {customers:data.data.customers.length,backup:automatic.name,points:(await db.getRecoverySnapshots()).length}
   })()`);
      assert.equal(result.customers, 1);
      assert.ok(result.points > 0);
      for (const dir of [external, drive]) {
        assert.deepEqual(
          fs.readFileSync(path.join(dir, result.backup)),
          fs.readFileSync(path.join(folder, result.backup)),
        );
        assert(fs.readdirSync(dir).length >= 3);
      }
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
      const reloaded = new Promise((resolve) =>
        win.webContents.once("did-finish-load", resolve),
      );
      await win.webContents.executeJavaScript(
        "lastActivity=Date.now()-61*60000;expiredSession()",
      );
      await reloaded;
      const locked = await win.webContents.executeJavaScript(`(async()=>{
        const end=Date.now()+6000
        while(!document.querySelector('.vault-dialog')&&Date.now()<end)await new Promise(r=>setTimeout(r,30))
        return document.querySelector('.vault-dialog h2')?.textContent==='Unlock workspace' && document.querySelector('#appShell').classList.contains('hidden')&&!sessionStorage.getItem('aartha-session')
      })()`);
      assert(locked, "Expected fresh workspace unlock after inactivity");
      console.log(
        process.platform,
        "PASS Settings navigation, recovery key display and dismissal, hourly/daily form, native dashboard, encryption, IPC, IndexedDB recovery, automatic and safety backups, simulated Drive and external folders, recovery key, audit receipts and idle lock",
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
