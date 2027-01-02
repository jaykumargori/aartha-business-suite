/* AARTHA Offline Edition — browser-native local data adapter.
   No Python server, no external network, no third-party libraries. */
(function(){
'use strict';
// Set only inside the AARTHA Cloud server, which runs this file for staff (see cloudStaffAction).
const SERVER=(typeof window!=='undefined'&&window.AARTHA_SERVER)||null;
const DB_NAME='AARTHA_CHROME_LOCAL'; const DB_VERSION=1; const STORE='records';
let idb=null, state=null, dirHandle=null, sessionUser=null, saveQueue=Promise.resolve(), useLocalStorage=false, lastSafetyBackupAt=0, licenseRecord=null, companyRegistry=[], activeCompanyId='company-1', activeDataFileName='AARTHA_DATA.json';
let cloudSession=null, cloudModeActive=false, cloudBootError=null, cloudRevisions={};
// Performance caches. All are validated against the live state arrays, so a
// company switch, restore or reset automatically invalidates them.
const idCache=new Map(), rowCache=new Map();
let accountNameCache=null, validatedAccessControls=new WeakSet(), defaultAccessControlBase=null, migrationDirty=false;
let lastLicenseFingerprint=null, lastRegistryFingerprint=null;
let lastCommittedJson=null, lastCommittedRevision=-1, lastCommittedUpdatedAt='', lastCommittedCompany=null;
// Keeping a second copy of a large workspace JSON string in the renderer heap
// costs hundreds of MB. Retain it only for small workspaces; callers that need
// the just-saved JSON (backup/snapshot) receive it directly from persist().
const MAX_RETAINED_COMMITTED_JSON=2*1024*1024;
function invalidateRuntimeCaches(){idCache.clear();rowCache.clear();accountNameCache=null;}
function resetCommitted(){lastCommittedJson=null;lastCommittedRevision=-1;lastCommittedUpdatedAt='';lastCommittedCompany=null;}
function setState(next){state=next;invalidateRuntimeCaches();resetCommitted();return state;}
function markCommitted(json,st=state){lastCommittedJson=typeof json==='string'&&json.length<=MAX_RETAINED_COMMITTED_JSON?json:null;lastCommittedRevision=Number(st?.revision||0);lastCommittedUpdatedAt=String(st?.updated_at||'');lastCommittedCompany=activeCompanyId;}
function committedMetaMatches(){return lastCommittedCompany===activeCompanyId&&lastCommittedRevision===Number(state?.revision||0)&&lastCommittedUpdatedAt===String(state?.updated_at||'');}
function stateMatchesCommitted(){return lastCommittedJson!==null&&!migrationDirty&&committedMetaMatches();}
function currentStateJson(){return stateMatchesCommitted()?lastCommittedJson:JSON.stringify(state);}
function decodeWorkspaceValue(raw){if(typeof raw==='string'){try{return {state:JSON.parse(raw),json:raw}}catch(e){return {state:null,json:null}}}return {state:raw||null,json:null};}
function workspaceMetaFor(st){return {revision:Number(st?.revision||0),updated_at:String(st?.updated_at||''),company_id:activeCompanyId,has_users:Array.isArray(st?.users)&&st.users.length>0};}
function metaMatches(meta,st){return !!(meta&&typeof meta==='object'&&Number(meta.revision||0)===Number(st?.revision||0)&&String(meta.updated_at||'')===String(st?.updated_at||'')&&meta.company_id===activeCompanyId&&Boolean(meta.has_users)===(Array.isArray(st?.users)&&st.users.length>0));}
function captureRollback(){if(stateMatchesCommitted())return null;return structuredClone(state);}
function restoreRollback(before){if(before===null)state=JSON.parse(lastCommittedJson);else{state=before;resetCommitted();}invalidateRuntimeCaches();}
// Targeted rollback for high-frequency bill/payment saves on large workspaces:
// shallow-copy the affected row arrays and the few records that are mutated in
// place, instead of cloning the whole workspace (which spikes memory for 25k+
// invoice records). Unaffected rows are never modified by these code paths.
function captureTxnRollback(tables){
 const arrays={};
 for(const t of tables)if(Array.isArray(state[t]))arrays[t]=state[t].slice();
 const objects=new Map();
 const saveObject=obj=>{if(obj&&typeof obj==='object'&&!objects.has(obj))objects.set(obj,{...obj})};
 return {arrays,objects,saveObject};
}
function restoreTxnRollback(before){
 for(const [t,arr] of Object.entries(before.arrays))state[t]=arr;
 for(const [obj,copy] of before.objects){for(const k of Object.keys(obj))if(!Object.prototype.hasOwnProperty.call(copy,k))delete obj[k];Object.assign(obj,copy)}
 invalidateRuntimeCaches();
}
const CLOUD_SHOP_KEY='aartha:cloud-shop', CLOUD_STORAGE_KEY='aartha:cloud-connection', CLOUD_MODE_KEY='aartha:storage-mode', CLOUD_DEFAULT_ORIGIN='https://aarthabusinesssuite.com';
const LICENSE_PUBLIC_KEY_SPKI='MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE+93gJTfEhaTmxkfWQ7PvB8suAi2Z/ZytCeVWX7K96aY2Q9qrreFRYoUeBG5Bb0pR3tWhQVJpokcHIprNo8OhQw==';
const LICENSE_KEY_ID='AARTHA-2026-P256-01';
// Activation codes from superadmin are answered with a lease signed by this key.
const CENTRAL_LICENSE={api:'https://aarthabusinesssuite.com/admin/api/license',keyId:'AARTHA-CLOUD-P256-01',spki:'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE1HkKIbQD8ZKtTI94XWFT5Vl+/eGtQVEgStbwZVWIa1Ih3y2IQrAjFagepGG90SO0Oi5T4Fv7XBKiY4UYY1csoQ=='};
function isOwnerRole(role){return String(role||'').trim().toLowerCase()==='owner';}
function isAdminRole(role){const r=String(role||'').trim().toLowerCase();return r==='owner'||r==='admin';}

const ACCESS_MODULES=['sales','purchases','quotations','inventory','service','crm','expenses','loans','investments','accounts','attendance','tasks','insurance','mediclaim','reports','data'];
const ACCESS_ACTIONS=['view','create','edit','delete','approve','print','export'];
const ACCESS_ROLES=['Owner','Admin','Manager','Accountant','Sales Executive','Service Staff','Inventory Staff','Staff','Custom Role'];
const accessRoleKey=role=>String(role||'Staff').trim().toLowerCase();
function buildDefaultAccessControl(){
 const modules=Object.fromEntries(ACCESS_MODULES.map(k=>[k,true]));
 const roles={};
 for(const role of ACCESS_ROLES){const m={};for(const mod of ACCESS_MODULES){m[mod]=Object.fromEntries(ACCESS_ACTIONS.map(a=>[a,false]))}roles[accessRoleKey(role)]=m}
 const grant=(role,mods,actions)=>{for(const mod of mods)for(const action of actions)roles[accessRoleKey(role)][mod][action]=true};
 const all=ACCESS_ACTIONS;
 grant('Owner',ACCESS_MODULES,all);grant('Admin',ACCESS_MODULES,all);
 grant('Manager',ACCESS_MODULES,['view','create','edit','approve','print','export']);
 grant('Accountant',['sales','purchases','crm','expenses','loans','investments','accounts','reports'],['view','create','edit','approve','print','export']);
 grant('Sales Executive',['sales','quotations','crm','tasks'],['view','create','edit','print']);
 grant('Service Staff',['service','inventory','tasks'],['view','create','edit','print']);
 grant('Inventory Staff',['inventory','purchases'],['view','create','edit','print','export']);
 grant('Staff',['service','tasks','attendance'],['view','create','edit']);
 return {modules,roles};
}
function defaultAccessControl(){
 if(!defaultAccessControlBase)defaultAccessControlBase=buildDefaultAccessControl();
 return structuredClone(defaultAccessControlBase);
}
function ensureAccessControl(){
 const existing=state.access_control;
 if(existing&&typeof existing==='object'&&validatedAccessControls.has(existing))return existing;
 const defaults=defaultAccessControl();
 let changed=false;
 if(!state.access_control||typeof state.access_control!=='object'){state.access_control=defaults;changed=true}
 const cfg=state.access_control;
 if(!cfg.modules||typeof cfg.modules!=='object'){cfg.modules={};changed=true}
 if(!cfg.roles||typeof cfg.roles!=='object'){cfg.roles={};changed=true}
 for(const mod of ACCESS_MODULES)if(typeof cfg.modules[mod]!=='boolean'){cfg.modules[mod]=true;changed=true}
 for(const role of ACCESS_ROLES){const key=accessRoleKey(role);if(!cfg.roles[key]){cfg.roles[key]=structuredClone(defaults.roles[key]);changed=true}else for(const mod of ACCESS_MODULES){if(!cfg.roles[key][mod]){cfg.roles[key][mod]={};changed=true}for(const action of ACCESS_ACTIONS)if(typeof cfg.roles[key][mod][action]!=='boolean'){cfg.roles[key][mod][action]=defaults.roles[key][mod][action];changed=true}}}
 if(changed){migrationDirty=true;invalidateRuntimeCaches();}
 validatedAccessControls.add(cfg);
 return cfg;
}
function userCanAccess(user,module,action='view'){
 return effectiveAccess(ensureAccessControl(),user,module,action);
}
// Use the same role and override rules for access previews and local API checks.
function effectiveAccess(cfg,user,module,action='view'){
 if(!ACCESS_MODULES.includes(module)||cfg.modules[module]!==true)return false;
 const role=accessRoleKey(user?.role);
 if(role==='owner'||role==='admin')return true;
 const base=cfg.roles[role]||cfg.roles.staff||{};
 let allowed=base[module]?.[action]===true;
 const override=user?.permission_overrides?.[module]?.[action];
 if(override==='allow'||override===true)allowed=true;
 if(override==='deny'||override===false)allowed=false;
 return allowed;
}
function requireAdminAccess(){if(!sessionUser||!isAdminRole(sessionUser.role))throw new Error('Owner or Admin access is required.')}
function auditAccessChange(action,before,after,reason=''){
 push('audit_logs',{entity_type:'access_control',entity_id:0,action,reason:String(reason||''),before:structuredClone(before||{}),after:structuredClone(after||{}),changed_by:sessionUser?.display_name||sessionUser?.username||'User',changed_at:now()});
}
const TABLE_MODULES={sales:'sales',purchases:'purchases',quotations:'quotations',expenses:'expenses',loans:'loans',loan_schedule:'loans',loan_payments:'loans',investments:'investments',investment_flows:'investments',service_jobs:'service',service_job_parts:'service',service_job_events:'service',products:'inventory',serials:'inventory',stock_movements:'inventory',inventory_adjustments:'inventory',customers:'crm',vendors:'crm',employees:'attendance',attendance:'attendance',tasks:'tasks',accounts:'accounts',account_groups:'accounts',journal_entries:'accounts',journal_lines:'accounts'};
function moduleForApi(path,body={}){
 if(path==='/api/admin/delete-entry'){
  const t=String(body.table||'');if(t==='policies'){const p=row('policies',Number(body.id));return String(p?.policy_type||'').toLowerCase().includes('mediclaim')?'mediclaim':'insurance'}return TABLE_MODULES[t]||null;
 }
 if(path==='/api/import-csv')return body.kind==='products'?'inventory':'crm';
 if(path==='/api/reminders/action'){const k=String(body.key||'');if(k.startsWith('policy:')){const id=Number(k.split(':')[1]||0),p=row('policies',id);return String(p?.policy_type||'').toLowerCase().includes('mediclaim')?'mediclaim':'insurance'}return k.startsWith('emi:')?'loans':k.startsWith('receivable:')?'sales':'tasks'}
 if(path==='/api/policies'||/^\/api\/policies\//.test(path)){
  let type=String(body.policy_type||'').toLowerCase();const m=path.match(/\/(\d+)$/);if(!type&&m)type=String(row('policies',Number(m[1]))?.policy_type||'').toLowerCase();return type.includes('mediclaim')?'mediclaim':'insurance';
 }
 if(/^\/api\/(sales|sale-items|sales\/)/.test(path))return 'sales';
 if(/^\/api\/(purchases|purchase-items|purchases\/)/.test(path))return 'purchases';
 if(/^\/api\/quotations/.test(path))return 'quotations';
 if(/^\/api\/(service-jobs|service-job)/.test(path))return 'service';
 if(/^\/api\/expenses/.test(path))return 'expenses';
 if(/^\/api\/(loans|loan-schedule|loan-payments)/.test(path))return 'loans';
 if(/^\/api\/(investments|investment-flows)/.test(path))return 'investments';
 if(/^\/api\/(products|serials|stock|inventory)/.test(path))return 'inventory';
 if(/^\/api\/(customers|vendors)/.test(path))return 'crm';
 if(/^\/api\/(employees|attendance)/.test(path))return 'attendance';
 if(/^\/api\/tasks/.test(path))return 'tasks';
 if(/^\/api\/(accounts|account-groups|journal|vouchers)/.test(path)||path==='/api/transactions/payment-batch')return 'accounts';
 if(/^\/api\/challans/.test(path))return 'inventory';
 if(/^\/api\/(tally|import-csv)/.test(path))return 'data';
 if(/^\/api\/reports/.test(path))return 'reports';
 return null;
}
function actionForApi(method,path){
 if(path==='/api/admin/delete-entry')return 'delete';
 if(method==='GET')return 'view';
 if(method==='PATCH'||method==='PUT'||method==='DELETE')return method==='DELETE'?'delete':'edit';
 if(method==='POST'&&/(receipt|payment|cancel|reverse|edit|update|approve)/i.test(path))return 'edit';
 return 'create';
}
function enforceModuleApiAccess(path,method,body){
 if(!sessionUser)return;
 const module=moduleForApi(path,body||{});if(!module)return;
 const action=actionForApi(method,path);
 if(!userCanAccess(sessionUser,module,action))throw new Error('Access denied: '+module+' · '+action+' permission is not enabled for your account.');if(method==='PATCH'&&body?.approval_status!==undefined&&!userCanAccess(sessionUser,module,'approve'))throw new Error('Access denied: '+module+' · approve permission is not enabled for your account.');
}
function userBootData(){return limitToAccess(bootData())}
// What the signed-in person may see. The Cloud server sends staff only this much.
function limitToAccess(d){
 const can=m=>userCanAccess(sessionUser,m,'view');
 if(!can('sales')){d.sales=[];d.sale_items=[];d.recent_sales=[]}
 if(!can('purchases')){d.purchases=[];d.purchase_items=[];d.recent_purchases=[]}
 if(!can('quotations')){d.quotations=[];d.quotation_items=[]}
 if(!can('service')){d.service_jobs=[];d.service_job_events=[];d.service_job_parts=[]}
 if(!can('expenses'))d.expenses=[];
 if(!can('loans')){d.loans=[];d.loan_schedule=[];d.loan_payments=[]}
 if(!can('investments')){d.investments=[];d.investment_flows=[]}
 if(!can('attendance')){d.employees=[];d.attendance=[]}
 if(!can('tasks')){d.tasks=[];d.reminder_actions=[]}
 if(!can('insurance')&&!can('mediclaim'))d.policies=[];
 else d.policies=(d.policies||[]).filter(x=>String(x.policy_type||'').toLowerCase().includes('mediclaim')?can('mediclaim'):can('insurance'));
 if(!can('inventory')){d.serials=[];d.stock_movements=[];d.inventory_adjustments=[];d.challans=[]}
 if(!can('inventory')&&!can('sales')&&!can('purchases')&&!can('service')){d.products=[];d.serials=[];d.stock_movements=[];d.inventory_adjustments=[]}
 if(!can('crm')&&!can('sales')&&!can('purchases')&&!can('service')){d.customers=[];d.vendors=[]}
 else {if(!can('crm')&&!can('sales')&&!can('service'))d.customers=[];if(!can('crm')&&!can('purchases'))d.vendors=[]}
 if(!can('accounts')){
  // Keep only cash/bank account names needed by operational payment forms.
  // Hide balances, account groups and journal detail unless Accounts access is granted.
  d.accounts=(d.accounts||[]).filter(a=>['Cash','Bank'].includes(String(a.type||''))).map(a=>({...a,opening_balance:0,debit:0,credit:0,closing_balance:0}));
  d.account_groups=[];d.journal_entries=[];d.journal_lines=[];
 }
 if(!can('sales')&&!can('purchases'))d.payments=[];
 if(!isAdminRole(sessionUser?.role))d.users=[];
 if(!can('data')){d.tally_import_log=[];d.tally_imported_vouchers=[]}
 // Change history holds copies of the records, so it follows the same rules.
 if(!isAdminRole(sessionUser?.role))d.audit_logs=(d.audit_logs||[]).filter(x=>{const m={sale:'sales',purchase:'purchases'}[x.entity_type]||TABLE_MODULES[x.entity_type]||(x.entity_type==='policies'?'insurance':'');return m&&can(m)&&(m!=='insurance'||can('mediclaim'))});
 return d;
}
const key='workspace';
const tables=['customers','vendors','products','sales','sale_items','purchases','purchase_items','payments','serials','stock_movements','quotations','quotation_items','expenses','loans','loan_schedule','loan_payments','investments','investment_flows','employees','attendance','tasks','policies','service_jobs','accounts','account_groups','journal_entries','journal_lines','tally_import_log','tally_imported_vouchers','reminder_actions','challans','users','service_job_events','service_job_parts','inventory_adjustments','audit_logs'];
const money=n=>Math.round((Number(n)||0)*100)/100;
const isoToday=()=>{if(SERVER?.today)return SERVER.today;const d=new Date();return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,10)};
const now=()=>new Date().toISOString();
const STATE_CODES={'jammu and kashmir':'01','himachal pradesh':'02','punjab':'03','chandigarh':'04','uttarakhand':'05','haryana':'06','delhi':'07','rajasthan':'08','uttar pradesh':'09','bihar':'10','sikkim':'11','arunachal pradesh':'12','nagaland':'13','manipur':'14','mizoram':'15','tripura':'16','meghalaya':'17','assam':'18','west bengal':'19','jharkhand':'20','odisha':'21','orissa':'21','chhattisgarh':'22','madhya pradesh':'23','gujarat':'24','dadra and nagar haveli and daman and diu':'26','maharashtra':'27','andhra pradesh':'37','karnataka':'29','goa':'30','lakshadweep':'31','kerala':'32','tamil nadu':'33','puducherry':'34','andaman and nicobar islands':'35','telangana':'36','ladakh':'38','other territory':'97','foreign country':'96'};
function stateCode(value,gstin=''){const g=String(gstin||'').trim();if(/^\d{2}/.test(g))return g.slice(0,2);const v=String(value||'').trim().toLowerCase().replace(/\s+/g,' ');if(/^\d{2}$/.test(v))return v;return STATE_CODES[v]||'';}
function xmlEscape(v){return String(v??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&apos;');}
function amountSide(v,fallback='Dr'){let raw=String(v??'').trim(),side=fallback;const hasSide=/\b(?:Dr|Cr)\b/i.test(raw);if(/\bCr\b/i.test(raw))side='Cr';if(/\bDr\b/i.test(raw))side='Dr';const numeric=Number(raw.replace(/,/g,'').replace(/(Dr|Cr)/ig,'').trim())||0;const n=Math.abs(numeric);if(!hasSide&&numeric<0)side='Dr';else if(!hasSide&&numeric>0)side='Cr';return {amount:money(n),side}}
function tallyDate(v){const x=String(v||'').replace(/[^0-9]/g,'');return x.length>=8?`${x.slice(0,4)}-${x.slice(4,6)}-${x.slice(6,8)}`:'';}
function groupNature(parent){const p=String(parent||'').toLowerCase();if(p.includes('debtor')||p.includes('cash')||p.includes('bank')||p.includes('asset')||p.includes('stock')||p.includes('investment')||p.includes('advance'))return {type:p.includes('bank')?'Bank':p.includes('cash')?'Cash':'Current Asset',normal:'Dr'};if(p.includes('creditor')||p.includes('liabilit')||p.includes('duties')||p.includes('tax')||p.includes('loan')||p.includes('payable'))return {type:'Current Liability',normal:'Cr'};if(p.includes('capital')||p.includes('reserve')||p.includes('equity'))return {type:'Capital',normal:'Cr'};if(p.includes('income')||p.includes('sales'))return {type:'Income',normal:'Cr'};if(p.includes('expense')||p.includes('purchase')||p.includes('cost'))return {type:'Expense',normal:'Dr'};if(p.includes('fixed'))return {type:'Fixed Asset',normal:'Dr'};return {type:'Other',normal:'Dr'};}

const defaultGroups=[
{name:'Capital Account',nature:'Capital',normal_balance:'Cr'},{name:'Current Assets',nature:'Asset',normal_balance:'Dr'},{name:'Bank Accounts',nature:'Asset',normal_balance:'Dr'},{name:'Cash-in-Hand',nature:'Asset',normal_balance:'Dr'},{name:'Fixed Assets',nature:'Asset',normal_balance:'Dr'},{name:'Investments',nature:'Asset',normal_balance:'Dr'},{name:'Loans & Advances (Asset)',nature:'Asset',normal_balance:'Dr'},{name:'Sundry Debtors',nature:'Asset',normal_balance:'Dr'},{name:'Stock-in-Hand',nature:'Asset',normal_balance:'Dr'},{name:'Current Liabilities',nature:'Liability',normal_balance:'Cr'},{name:'Sundry Creditors',nature:'Liability',normal_balance:'Cr'},{name:'Duties & Taxes',nature:'Liability',normal_balance:'Cr'},{name:'Loans (Liability)',nature:'Liability',normal_balance:'Cr'},{name:'Sales Accounts',nature:'Income',normal_balance:'Cr'},{name:'Direct Incomes',nature:'Income',normal_balance:'Cr'},{name:'Indirect Incomes',nature:'Income',normal_balance:'Cr'},{name:'Purchase Accounts',nature:'Expense',normal_balance:'Dr'},{name:'Direct Expenses',nature:'Expense',normal_balance:'Dr'},{name:'Indirect Expenses',nature:'Expense',normal_balance:'Dr'},{name:'Suspense A/c',nature:'Other',normal_balance:'Dr'}];
const defaultAccounts=[
['Cash','Cash-in-Hand','Cash','Dr'],['Bank - Main','Bank Accounts','Bank','Dr'],['Accounts Receivable','Sundry Debtors','Current Asset','Dr'],['Inventory','Stock-in-Hand','Current Asset','Dr'],['Input GST','Duties & Taxes','Current Asset','Dr'],['Input CGST','Duties & Taxes','Current Asset','Dr'],['Input SGST','Duties & Taxes','Current Asset','Dr'],['Input IGST','Duties & Taxes','Current Asset','Dr'],['Accounts Payable','Sundry Creditors','Current Liability','Cr'],['Sales','Sales Accounts','Income','Cr'],['Service Income','Sales Accounts','Income','Cr'],['Output GST','Duties & Taxes','Current Liability','Cr'],['Output CGST','Duties & Taxes','Current Liability','Cr'],['Output SGST','Duties & Taxes','Current Liability','Cr'],['Output IGST','Duties & Taxes','Current Liability','Cr'],['Purchase / Service Expense','Purchase Accounts','Expense','Dr'],['Cost of Goods Sold','Direct Expenses','Expense','Dr'],['Interest Expense','Indirect Expenses','Expense','Dr'],['Loan Payable','Loans (Liability)','Liability','Cr'],['Investments','Investments','Asset','Dr'],['Investor Capital','Capital Account','Capital','Cr'],['Opening Balance Difference','Capital Account','Capital','Cr'],['Discount Allowed','Indirect Expenses','Expense','Dr'],['Discount Received','Indirect Incomes','Income','Cr']];
const fresh=()=>{const o={schema:'aartha-browser-db',version:2,revision:0,updated_at:now(),company:{id:1,name:'NEXT IT | THE TECH STORE',gstin:'',phone:'',email:'',address:'',state:'',currency:'INR'}};tables.forEach(t=>o[t]=[]);o.account_groups=defaultGroups.map((x,i)=>({...x,id:i+1}));o.accounts=defaultAccounts.map((x,i)=>({id:i+1,name:x[0],group_name:x[1],type:x[2],normal_balance:x[3],opening_balance:0,opening_side:x[3],is_system:true}));return o};
function migrateState(){
 let changed=false;
 for(const t of tables)if(!Array.isArray(state[t])){state[t]=[];changed=true}
 if(!Array.isArray(state.account_groups)||!state.account_groups.length){state.account_groups=defaultGroups.map((x,i)=>({...x,id:i+1}));changed=true}
 if(!Array.isArray(state.accounts)){state.accounts=[];changed=true}
 const accountNames=new Set(state.accounts.map(a=>String(a.name||'').toLowerCase()));
 for(const x of defaultAccounts){const key=x[0].toLowerCase();if(!accountNames.has(key)){state.accounts.push({id:nextId('accounts'),name:x[0],group_name:x[1],type:x[2],normal_balance:x[3],opening_balance:0,opening_side:x[3],is_system:true});accountNames.add(key);changed=true}}
 ensureAccessControl();
 if(Number(state.version)!==2){state.version=2;changed=true}
 if(changed){migrationDirty=true;invalidateRuntimeCaches();}
}
function openIDB(){return new Promise((resolve,reject)=>{const r=indexedDB.open(DB_NAME,DB_VERSION);r.onupgradeneeded=()=>{const d=r.result;if(!d.objectStoreNames.contains(STORE))d.createObjectStore(STORE)};r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error||new Error('AARTHA local storage could not be opened.'))})}
function get(k){if(useLocalStorage){try{return Promise.resolve(JSON.parse(localStorage.getItem('aartha:'+k)||'null'))}catch(e){return Promise.reject(e)}}return new Promise((resolve,reject)=>{const t=idb.transaction(STORE,'readonly'),r=t.objectStore(STORE).get(k);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)})}
function put(k,v){if(useLocalStorage){try{if(k==='folderHandle')return Promise.resolve();localStorage.setItem('aartha:'+k,JSON.stringify(v));return Promise.resolve()}catch(e){return Promise.reject(new Error('AARTHA local storage is full or unavailable. Download a backup and remove old test data. '+e.message))}}return new Promise((resolve,reject)=>{const t=idb.transaction(STORE,'readwrite');t.objectStore(STORE).put(v,k);t.oncomplete=()=>resolve();t.onerror=()=>reject(t.error);t.onabort=()=>reject(t.error||new Error('Local database save failed.'))})}
function putMany(entries){if(useLocalStorage){return (async()=>{for(const [k,v] of entries){if(k==='folderHandle')continue;localStorage.setItem('aartha:'+k,JSON.stringify(v))}})()}return new Promise((resolve,reject)=>{const t=idb.transaction(STORE,'readwrite');const store=t.objectStore(STORE);for(const [k,v] of entries)store.put(v,k);t.oncomplete=()=>resolve();t.onerror=()=>reject(t.error);t.onabort=()=>reject(t.error||new Error('Local database save failed.'))})}
async function cacheWorkspace(st=state,json=null){const serialized=useLocalStorage?st:(json!==null?json:JSON.stringify(st));await putMany([['cacheCompanyId',activeCompanyId],['workspaceMeta',workspaceMetaFor(st)],[key,serialized]]);return typeof serialized==='string'?serialized:null;}
const clientId=(globalThis.crypto?.randomUUID?.()||('tab-'+Date.now()+'-'+Math.random().toString(36).slice(2)));
const changeChannel=typeof BroadcastChannel!=='undefined'?new BroadcastChannel('aartha-workspace-live-v1'):null;
function announceChange(){try{changeChannel?.postMessage({type:'workspace-updated',source:clientId,revision:Number(state?.revision||0),updated_at:state?.updated_at||now()})}catch(e){console.warn('AARTHA live update notification unavailable:',e)}}
async function persist(){state.updated_at=now();state.revision=Number(state.revision||0)+1;
 if(SERVER){SERVER.saved=true;return null}
 if(cloudRequested()){await cloudPersist();markCommitted(null,state);migrationDirty=false;announceChange();return null}
 // Computer folder is primary; each company has a separate database file.
 const json=JSON.stringify(state);
 if(dirHandle){await mirrorLicenseFile();await mirrorFile(json);await syncActiveCompanyMeta();await mirrorCompanyRegistry()}
 await cacheWorkspace(state,json);
 markCommitted(json,state);migrationDirty=false;
 announceChange();return json}
async function refreshFromStorage(){
 if(cloudRequested()&&cloudModeActive)return {revision:Number(cloudRevisions[activeCompanyId]||0),updated_at:state?.updated_at||'',changed:false};
 try{
  const meta=await get('workspaceMeta').catch(()=>null);
  if(!migrationDirty&&metaMatches(meta,state)&&committedMetaMatches())return {revision:Number(state?.revision||0),updated_at:state?.updated_at||''};
  const raw=await get(key);
  const decoded=decodeWorkspaceValue(raw),latest=decoded.state;
  if(latest&&Number(latest.revision||0)>=Number(state?.revision||0)&&((latest.updated_at||'')>=(state?.updated_at||''))){
   const alreadySame=metaMatches(meta,state)&&Number(latest.revision||0)===Number(state?.revision||0)&&String(latest.updated_at||'')===String(state?.updated_at||'');
   if(!alreadySame){
    state=latest;invalidateRuntimeCaches();migrateState();
    const sid=Number(sessionStorage.getItem('aartha-session')||0);sessionUser=state.users.find(x=>Number(x.id)===sid&&x.active!==0)||null;
    resetCommitted();if(!migrationDirty)markCommitted(decoded.json!==null?decoded.json:JSON.stringify(latest),state);
   }
   if(!metaMatches(meta,state))await put('workspaceMeta',workspaceMetaFor(state)).catch(()=>{});
  }
  return {revision:Number(state?.revision||0),updated_at:state?.updated_at||''};
 }catch(e){console.warn('AARTHA could not refresh the local workspace:',e);throw e}
}
async function permission(handle,request){if(!handle)return false;try{let p=await handle.queryPermission({mode:'readwrite'});if(p==='granted')return true;if(request){p=await handle.requestPermission({mode:'readwrite'});return p==='granted'}return false}catch{return false}}
async function mirrorFile(json){if(!dirHandle)throw new Error('No computer data folder is connected.');const ok=await permission(dirHandle,false);if(!ok)throw new Error('AARTHA cannot write to the selected computer folder. Reconnect the data folder and grant read/write permission before saving.');const fh=await dirHandle.getFileHandle(activeDataFileName||'AARTHA_DATA.json',{create:true});const w=await fh.createWritable();try{await w.write(json!==undefined?json:JSON.stringify(state));await w.close()}catch(e){try{await w.abort()}catch{}throw new Error('Could not commit '+(activeDataFileName||'AARTHA_DATA.json')+' to the computer folder: '+(e.message||e))}}
function newLicenseRecord(){return {schema:'aartha-license-file',format_version:1,product:'AARTHA',installation_id:(globalThis.crypto?.randomUUID?.()||('aartha-'+Date.now()+'-'+Math.random().toString(36).slice(2))),activation:null,trial_started_at:now(),updated_at:now()}}
async function readLicenseRecordFromFolder(handle){try{const fh=await handle.getFileHandle('AARTHA_LICENSE.json');const raw=JSON.parse(await(await fh.getFile()).text());if(raw?.schema==='aartha-license-file'&&raw.installation_id)return raw;if(raw?.schema==='aartha-license-record'){const legacy=newLicenseRecord();legacy.legacy_record=raw.license_record||null;return legacy}throw new Error('AARTHA_LICENSE.json has an unknown format. It was not overwritten.')}catch(e){if(e.name==='NotFoundError')return null;throw e}}
function licenseFingerprint(r){return JSON.stringify([r?.installation_id||'',r?.activation||null,r?.trial_started_at||'',Array.isArray(r?.consumed_license_ids)?r.consumed_license_ids:[],r?.legacy_record||null,r?.central||null,r?.company_name||'',r?.company_gstin||''])}
function licenseMirrorRecord(){if(!licenseRecord)licenseRecord=newLicenseRecord();return {schema:'aartha-license-file',format_version:1,product:'AARTHA',installation_id:licenseRecord.installation_id,activation:licenseRecord.activation||null,trial_started_at:licenseRecord.trial_started_at||now(),consumed_license_ids:Array.isArray(licenseRecord.consumed_license_ids)?licenseRecord.consumed_license_ids:[],legacy_record:licenseRecord.legacy_record||null,central:licenseRecord.central||null,company_name:state?.company?.name||'',company_gstin:state?.company?.gstin||'',updated_at:licenseRecord.updated_at||now()}}
async function loadLicenseRecord(){let disk=null;if(dirHandle&&await permission(dirHandle,false))disk=await readLicenseRecordFromFolder(dirHandle);const cached=await get('licenseRecord').catch(()=>null);licenseRecord=disk||cached||newLicenseRecord();if(!licenseRecord.installation_id)licenseRecord.installation_id=newLicenseRecord().installation_id;if(!licenseRecord.trial_started_at)licenseRecord.trial_started_at=now();if(!Array.isArray(licenseRecord.consumed_license_ids))licenseRecord.consumed_license_ids=licenseRecord.activation?.payload?.license_id?[String(licenseRecord.activation.payload.license_id)]:[];lastLicenseFingerprint=disk?licenseFingerprint(disk):null;if(dirHandle&&await permission(dirHandle,false))await mirrorLicenseFile();if(!useLocalStorage)await put('licenseRecord',licenseRecord).catch(()=>{})}
async function mirrorLicenseFile(){if(!dirHandle)return;const record=licenseMirrorRecord(),fp=licenseFingerprint(record);if(lastLicenseFingerprint===fp)return;licenseRecord.updated_at=now();record.updated_at=licenseRecord.updated_at;const fh=await dirHandle.getFileHandle('AARTHA_LICENSE.json',{create:true});const w=await fh.createWritable();try{await w.write(JSON.stringify(record));await w.close();await put('licenseRecord',licenseRecord);lastLicenseFingerprint=fp}catch(e){try{await w.abort()}catch{}throw new Error('Could not save AARTHA_LICENSE.json: '+(e.message||e))}}
function b64ToBytes(v){const raw=atob(String(v||'').replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(String(v||'').length/4)*4,'='));return Uint8Array.from(raw,c=>c.charCodeAt(0))}
async function verifySignedLicense(envelope){try{if(!envelope||envelope.schema!=='aartha-signed-license'||!envelope.payload||!envelope.signature||envelope.key_id!==LICENSE_KEY_ID)return {valid:false,reason:'Invalid license file or signing key.'};const key=await crypto.subtle.importKey('spki',b64ToBytes(LICENSE_PUBLIC_KEY_SPKI),{name:'ECDSA',namedCurve:'P-256'},false,['verify']);const bytes=new TextEncoder().encode(JSON.stringify(envelope.payload));const ok=await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},key,b64ToBytes(envelope.signature),bytes);if(!ok)return {valid:false,reason:'Digital signature verification failed.'};const x=envelope.payload;if(x.product!=='AARTHA'||x.installation_id!==licenseRecord?.installation_id)return {valid:false,reason:'This license belongs to a different AARTHA installation.'};if(!['solo','office'].includes(String(x.edition_code||'')))return {valid:false,reason:'This edition is not supported by this offline build.'};const t=Date.now(),from=x.valid_from?Date.parse(x.valid_from):0,to=x.expires_at?Date.parse(x.expires_at):null;if(from&&t<from)return {valid:false,reason:'This license is not valid yet.',state:'not-yet-valid'};if(to&&t>to)return {valid:false,reason:'This license has expired.',state:'expired'};return {valid:true,state:'active',payload:x}}catch(e){return {valid:false,reason:'License could not be verified: '+(e.message||e)}}}
function licenseBridge(){try{return (typeof window!=='undefined'&&window.desktop?.license)||webLicense}catch(e){return webLicense}}
// Activation codes in Chrome and the web app. The desktop app has its own, stricter
// copy of these checks outside the page (platforms/desktop/cloud-license.js).
let webLicenseSyncing=null;
async function saveWebLicense(central){licenseRecord.central=central;await mirrorLicenseFile();if(!useLocalStorage)await put('licenseRecord',licenseRecord).catch(()=>{})}
async function callLicenseServer(path,body,token){
 const r=await fetch(CENTRAL_LICENSE.api+path,{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify({product:'business-suite',installation_id:licenseRecord.installation_id,app_version:window.AARTHA_RELEASE?.version||'',platform:'browser',edition:'Business Suite',...body}),signal:AbortSignal.timeout(15000)});
 const data=await r.json().catch(()=>({}));return {ok:r.ok&&!data.error,status:r.status,data}}
async function webLeaseValid(envelope){try{const x=envelope?.payload;if(envelope?.schema!=='aartha-cloud-lease'||envelope.key_id!==CENTRAL_LICENSE.keyId||x?.product!=='business-suite'||x.installation_id!==licenseRecord.installation_id)return false;const key=await crypto.subtle.importKey('spki',b64ToBytes(CENTRAL_LICENSE.spki),{name:'ECDSA',namedCurve:'P-256'},false,['verify']);return await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},key,b64ToBytes(envelope.signature),new TextEncoder().encode(JSON.stringify(x)))}catch(e){return false}}
const webLicense={
 async status(){
  const c=licenseRecord?.central,id=licenseRecord?.installation_id||'';
  if(!c)return {enrolled:false,locked:true,state:'unlicensed',label:'Not activated',reason:'Enter the activation code issued by AARTHA to start making changes.',installation_id:id};
  const x=c.lease?.payload||{},nowMs=Date.now(),expires=Date.parse(x.expires_at||''),demo=x.plan_type==='demo';
  const facts={enrolled:true,installation_id:id,plan_type:x.plan_type||null,demo_days:x.demo_days??null,expires_at:x.expires_at||null,days_remaining:Number.isFinite(expires)?Math.max(0,Math.ceil((expires-nowMs)/86400000)):null,client_name:x.client_name||'',last_sync_at:c.synced_at||null};
  const locked=(state,label,reason)=>({...facts,locked:true,state,label,reason});
  if(c.revoked)return locked('revoked','Installation not authorized',c.revoked);
  if(!(await webLeaseValid(c.lease)))return locked('invalid','License invalid','The saved license could not be verified. Enter your activation code again.');
  if(!webLicenseSyncing&&!(nowMs-Date.parse(c.synced_at)<30*60*1000)&&!(nowMs-(c.tried_at||0)<5*60*1000)){c.tried_at=nowMs;webLicenseSyncing=webLicense.sync('periodic').catch(()=>{}).finally(()=>{webLicenseSyncing=null})}
  if(nowMs<Date.parse(x.server_time)-5*60*1000||x.status==='clock_tampered')return locked('clock_tampered','Device clock change detected','Correct the clock on this device, then sync the license.');
  if(x.status!=='active')return locked(['revoked','suspended','expired'].includes(x.status)?x.status:'invalid','License '+(x.status||'invalid'),'Contact AARTHA to restore access. Your data is still available for viewing, backup and export.');
  if(nowMs>expires)return locked('expired','License expired','This license has expired. Your data is still available for viewing, backup and export.');
  if(!(nowMs<=Date.parse(x.valid_until)))return locked('offline-expired','Online verification required','Connect to the internet and sync the license to continue making changes.');
  return {...facts,locked:false,state:'active',reason:'',label:demo?`Demo license · ${facts.days_remaining} day${facts.days_remaining===1?'':'s'} remaining`:x.plan_type==='enterprise'?'Enterprise license':'License active'}},
 async enroll(code){
  if(!licenseRecord)await loadLicenseRecord();
  const r=await callLicenseServer('/enroll',{code}).catch(()=>null);
  if(!r)return {ok:false,error:'Could not reach the AARTHA license service. Check the internet connection.'};
  if(!r.ok||!r.data.lease||!r.data.device_token)return {ok:false,error:r.data.error||'Activation failed ('+r.status+').'};
  await saveWebLicense({device_token:r.data.device_token,lease:r.data.lease,synced_at:now()});
  return {ok:true,status:await webLicense.status()}},
 async sync(event='manual'){
  const c=licenseRecord?.central;if(!c?.device_token)return {ok:false,skipped:true,status:await webLicense.status()};
  const r=await callLicenseServer('/sync',{event,sent_at:now()},c.device_token).catch(()=>null);
  if(!r)return {ok:false,offline:true,error:'Could not reach the AARTHA license service. Check the internet connection.'};
  // Another activation or a reset may have happened meanwhile.
  if(licenseRecord.central!==c)return {ok:true,status:await webLicense.status()};
  if(r.ok&&r.data.lease){await saveWebLicense({device_token:c.device_token,lease:r.data.lease,synced_at:now()});return {ok:true,status:await webLicense.status()}}
  const error=r.data.error||'License sync failed ('+r.status+').';
  if([401,403,404].includes(r.status))await saveWebLicense({...c,revoked:error});
  return {ok:false,error}}
};
function centralLicenseConfig(){const payload=licenseRecord?.activation?.payload||{};return {app_edition:'Business Suite',storage_mode:dirHandle?'computer-file-primary':'computer-folder-required',local_license_state:licenseRecord?.activation?'active':'unlicensed',local_license_key_id:payload.key_id||'',local_license_id:payload.license_id||'',local_license_edition:payload.edition_name||payload.edition_code||'',local_license_expires_at:payload.expires_at||'',local_activation_present:Boolean(licenseRecord?.activation)}}
async function getCentralLicenseStatus(){try{return await licenseBridge().status()||null}catch(e){return null}}
// The server keeps the trial dates of each computer. Browsers have no lasting ID, so they get no trial.
let trialTriedAt=-Infinity;
async function startFreeTrial(){const bridge=licenseBridge();if(typeof bridge.startTrial!=='function'||Date.now()-trialTriedAt<30000)return null;trialTriedAt=Date.now();try{return (await bridge.startTrial())?.status||null}catch(e){return null}}
async function enrollCentralLicense(code){const result=await licenseBridge().enroll(String(code||'').trim(),{local_config:centralLicenseConfig()});if(!result?.ok)throw new Error(result?.error||'License activation failed.');return result.status}
async function syncCentralLicense(event='manual'){const bridge=licenseBridge(),before=await getCentralLicenseStatus();if(before&&!before.enrolled&&!licenseRecord?.activation&&typeof bridge.startTrial==='function'){const result=await bridge.startTrial();if(!result?.ok&&!result?.skipped)throw new Error(result?.error||'The free trial could not be started.');return result.status}const result=await bridge.sync(event,{local_config:centralLicenseConfig()});if(!result?.ok&&!result?.skipped)throw new Error(result?.error||'License sync failed.');return result.status||{enrolled:false,label:'Not activated'}}
async function getLicenseStatus(){if(cloudRequested())return cloudModeActive&&cloudSession?cloudLicenseStatus():{state:'cloud-signed-out',locked:true,label:'Not signed in to AARTHA Cloud',source:'cloud'};let central=await getCentralLicenseStatus();
 // An older signed key keeps working until an activation code replaces it.
 if(!central?.enrolled&&licenseRecord?.activation)return await getLegacyLicenseStatus();
 if(central?.state==='unlicensed')central=await startFreeTrial()||central;
 // Until there is an activation, show the ID that older AARTHA- keys are made for.
 if(central&&!central.enrolled&&licenseRecord?.installation_id)central={...central,installation_id:licenseRecord.installation_id};
 return central?{...central,source:'central'}:{state:'unlicensed',locked:true,label:'Not activated',reason:'The license could not be checked. Restart AARTHA.',source:'central'}}
const LOCKED_LICENSE_STATES=['expired','invalid','not-yet-valid','trial-expired','revoked','suspended','clock_tampered','offline-expired','unlicensed'];
async function getLegacyLicenseStatus(){const v=await verifySignedLicense(licenseRecord.activation);return {state:v.valid?'active':(v.state||'invalid'),label:v.valid?'Active':(v.state==='expired'?'Expired':v.state==='not-yet-valid'?'Not yet valid':'Invalid license'),reason:v.reason||'',installation_id:licenseRecord.installation_id,payload:licenseRecord.activation.payload||null}}
async function createLicenseRequest(){if(!sessionUser||!isAdminRole(sessionUser.role))throw new Error('Administrator login required to create a license request.');if(!licenseRecord)await loadLicenseRecord();return {schema:'aartha-license-request',format_version:1,product:'AARTHA',app_version:window.AARTHA_RELEASE?.version||'1.3.0',installation_id:licenseRecord.installation_id,company_name:state.company?.name||'',company_gstin:state.company?.gstin||'',requested_at:now(),requested_by:sessionUser.display_name||sessionUser.username||'Administrator'}}
// With nobody signed in, a key may only replace a license that is already locked.
// The key itself is signed for this installation, so it carries its own proof.
async function requireActivationAccess(){
 if(sessionUser&&isAdminRole(sessionUser.role))return;
 const current=await getLicenseStatus();
 if(sessionUser||!(current.locked||LOCKED_LICENSE_STATES.includes(current.state)))throw new Error('Administrator login required to activate a license.');
 if(!dirHandle||!(await permission(dirHandle,false)))throw new Error('Reconnect your AARTHA computer data folder before activating the license.');
}
async function activateLicense(envelope){await requireActivationAccess();if((await getCentralLicenseStatus())?.enrolled)throw new Error('This installation uses an AARTHA Cloud license. Enter the activation code that starts with AAR-.');const v=await verifySignedLicense(envelope);if(!v.valid)throw new Error(v.reason);const licenseId=String(envelope?.payload?.license_id||'');if(!licenseId)throw new Error('This license key has no license ID.');if(!Array.isArray(licenseRecord.consumed_license_ids))licenseRecord.consumed_license_ids=[];if(licenseRecord.consumed_license_ids.includes(licenseId))throw new Error('This license key has already been activated once. Ask AARTHA for a new license key if you need a replacement.');licenseRecord.consumed_license_ids.push(licenseId);licenseRecord.activation=envelope;licenseRecord.legacy_record=null;await mirrorLicenseFile();try{await licenseBridge().sync('local_config',{local_config:centralLicenseConfig()})}catch(e){}return await getLicenseStatus()}
async function readWorkspaceFromFolderRaw(handle,fileName='AARTHA_DATA.json'){const fh=await handle.getFileHandle(fileName);const text=await(await fh.getFile()).text();const raw=JSON.parse(text);if(raw?.schema!=='aartha-browser-db'||!Array.isArray(raw.users))throw new Error(fileName+' exists but is not a valid AARTHA workspace. Keep it untouched and choose the correct data folder.');return {state:raw,raw:text}}
async function readWorkspaceFromFolder(handle,fileName='AARTHA_DATA.json'){return (await readWorkspaceFromFolderRaw(handle,fileName)).state}
function registryFingerprint(active,companies){return JSON.stringify({active:active||'',companies:(companies||[]).map(x=>[x.id,x.name,x.data_file,x.created_at||''])})}
async function readCompanyRegistry(handle){try{const fh=await handle.getFileHandle('AARTHA_COMPANIES.json');const raw=JSON.parse(await(await fh.getFile()).text());if(raw?.schema!=='aartha-company-registry'||!Array.isArray(raw.companies))throw new Error('AARTHA_COMPANIES.json is invalid. It was not overwritten.');lastRegistryFingerprint=registryFingerprint(raw.active_company_id,raw.companies);return raw.companies}catch(e){if(e.name==='NotFoundError'){lastRegistryFingerprint=null;return null}throw e}}
async function mirrorCompanyRegistry(){if(!dirHandle||!companyRegistry.length)return;const fp=registryFingerprint(activeCompanyId,companyRegistry);if(lastRegistryFingerprint===fp)return;const fh=await dirHandle.getFileHandle('AARTHA_COMPANIES.json',{create:true}),w=await fh.createWritable();const payload={schema:'aartha-company-registry',format_version:1,active_company_id:activeCompanyId,updated_at:now(),companies:companyRegistry};try{await w.write(JSON.stringify(payload));await w.close();lastRegistryFingerprint=fp}catch(e){try{await w.abort()}catch{}throw new Error('Could not save company list: '+(e.message||e))}}
async function syncActiveCompanyMeta(){let c=companyRegistry.find(x=>x.id===activeCompanyId);let changed=false;if(!c){c={id:activeCompanyId,name:state.company?.name||'Company',data_file:activeDataFileName,created_at:now()};companyRegistry.push(c);changed=true}const name=state.company?.name||'New Company (details required)';if(c.name!==name){c.name=name;changed=true}if(c.data_file!==activeDataFileName){c.data_file=activeDataFileName;changed=true}if(changed)c.updated_at=now();return changed}
async function ensureCompanyRegistry(){if(!dirHandle)return;let list=await readCompanyRegistry(dirHandle);if(list&&list.length){companyRegistry=list;const saved=await get('activeCompanyId').catch(()=>null);activeCompanyId=(companyRegistry.some(x=>x.id===saved)?saved:null)||companyRegistry[0].id;const rec=companyRegistry.find(x=>x.id===activeCompanyId);activeDataFileName=rec.data_file||'AARTHA_DATA.json';return}let old=null;try{old=await readWorkspaceFromFolder(dirHandle,'AARTHA_DATA.json')}catch(e){if(e.name!=='NotFoundError')throw e}if(old){setState(old);migrationDirty=false;migrateState();activeCompanyId='company-1';activeDataFileName='AARTHA_DATA.json';companyRegistry=[{id:activeCompanyId,name:state.company?.name||'Company 1',data_file:activeDataFileName,created_at:now()}];await mirrorCompanyRegistry();await put('activeCompanyId',activeCompanyId)}else{companyRegistry=[];activeCompanyId='company-1';activeDataFileName='AARTHA_DATA.json'}}
async function deleteInactiveCompany(body) {
  requireAdminAccess();
  if (!dirHandle || !(await permission(dirHandle, true)))
    throw Error('Reconnect the company folder.');
  const original = companyRegistry,
    target = original.find((c) => c.id === body?.company_id);
  if (!target || target.id === activeCompanyId || original.length < 2)
    throw Error(
      'Choose an inactive company. The active company cannot be deleted.',
    );
  if (!target.name || body.confirmation !== target.name)
    throw Error('Type the exact company name.');
  const file = target.data_file;
  if (
    !/^AARTHA_(DATA|COMPANY_[a-zA-Z0-9_-]+)\.json$/.test(file) ||
    original.some(
      (c) =>
        c !== target &&
        (c.id === target.id ||
          c.data_file.toLowerCase() === file.toLowerCase()),
    )
  )
    throw Error('Unsafe company file reference.');
  const read = async (name) =>
    (await (await dirHandle.getFileHandle(name)).getFile()).text();
  const raw = await read(file);
  const data = await parseBackupBytes(new TextEncoder().encode(raw));
  if (
    data.company?.name !== target.name ||
    !data.users.some(
      (u) =>
        u.username === sessionUser.username &&
        u.active !== 0 &&
        isAdminRole(u.role),
    )
  )
    throw Error(
      'An active administrator account in both companies is required.',
    );
  const backup =
    'AARTHA_Backup_' +
    new Date().toISOString().replace(/[:.]/g, '-') +
    '.aartha';
  const handle = await dirHandle.getFileHandle(backup, { create: true });
  const writer = await handle.createWritable();
  try {
    await writer.write(raw);
    await writer.close();
  } catch (e) {
    await writer.abort?.().catch(() => {});
    throw e;
  }
  if ((await read(backup)) !== raw || (await read(file)) !== raw)
    throw Error('Company backup verification failed. No company was deleted.');
  const registry = JSON.parse(await read('AARTHA_COMPANIES.json'));
  if (
    registry.active_company_id !== activeCompanyId ||
    JSON.stringify(registry.companies) !== JSON.stringify(original)
  )
    throw Error('Company list changed. Reopen the workspace.');
  companyRegistry = original.filter((c) => c !== target);
  try {
    await mirrorCompanyRegistry();
  } catch (e) {
    companyRegistry = original;
    throw e;
  }
  try {
    if (dirHandle.removeVerifiedCompany)
      await dirHandle.removeVerifiedCompany(file, backup);
    else {
      if ((await read(file)) !== raw)
        throw Error('Company changed. Reopen the workspace.');
      await dirHandle.removeEntry(file);
    }
  } catch (e) {
    companyRegistry = original;
    await mirrorCompanyRegistry();
    throw e;
  }
  announceChange();
  return { ok: true, backup };
}
async function switchCompanyRecord(id){const rec=companyRegistry.find(x=>x.id===String(id));if(!rec)throw new Error('Company not found.');await persist();const previousUser=sessionUser?.username||'admin';activeCompanyId=rec.id;activeDataFileName=rec.data_file||'AARTHA_DATA.json';const disk=await readWorkspaceFromFolderRaw(dirHandle,activeDataFileName);setState(disk.state);migrationDirty=false;migrateState();sessionUser=state.users.find(x=>x.username===previousUser&&x.active!==0)||state.users.find(x=>isAdminRole(x.role)&&x.active!==0)||null;if(!sessionUser)throw new Error('Your login is not available in this company. Contact the administrator.');sessionStorage.setItem('aartha-session',String(sessionUser.id));await put('activeCompanyId',activeCompanyId);await syncActiveCompanyMeta();await mirrorCompanyRegistry();await mirrorLicenseFile();const json=migrationDirty?JSON.stringify(state):disk.raw;if(migrationDirty)await mirrorFile(json);const cached=await cacheWorkspace(state,useLocalStorage?null:json);if(cached!==null)markCommitted(cached,state);migrationDirty=false;return {ok:true,company:state.company?.name||rec.name,active_company_id:activeCompanyId}}
// ---- AARTHA Cloud Mode (opt-in remote storage) -----------------------------
// Cloud auth is completely separate from local workspace users. Local data is
// never replaced or deleted when Cloud Mode is selected.
function storageGetValue(k){try{return typeof localStorage!=='undefined'?localStorage.getItem(k):null}catch(e){return null}}
function storageSetValue(k,v){try{if(typeof localStorage!=='undefined')localStorage.setItem(k,v)}catch(e){}}
function storageRemoveValue(k){try{if(typeof localStorage!=='undefined'){if(typeof localStorage.removeItem==='function')localStorage.removeItem(k);else localStorage.setItem(k,'')}}catch(e){}}
function isWebCloudHost(){try{if(typeof location==='undefined'||!location)return false;const proto=String(location.protocol||''),host=String(location.hostname||'');return /^https?:$/.test(proto)&&(host==='aarthabusinesssuite.com'||host.endsWith('.aarthabusinesssuite.com'))}catch(e){return false}}
function cloudRequested(){const mode=storageGetValue(CLOUD_MODE_KEY);if(mode==='cloud')return true;if(mode==='local')return false;return isWebCloudHost()}
function cloudReadConnection(){try{const raw=storageGetValue(CLOUD_STORAGE_KEY);const v=raw?JSON.parse(raw):null;return v&&typeof v==='object'?v:null}catch(e){return null}}
function cloudWriteConnection(v){if(v)storageSetValue(CLOUD_STORAGE_KEY,JSON.stringify(v));else storageRemoveValue(CLOUD_STORAGE_KEY)}
function cloudForgetConnection(){storageRemoveValue(CLOUD_STORAGE_KEY)}
function cloudToken(){return cloudReadConnection()?.token||''}
function cloudApiBase(){
 const override=storageGetValue('aartha:cloud-origin');
 if(override){const clean=String(override).replace(/\/+$/,'');if(/^https?:\/\//i.test(clean))return clean.endsWith('/api/cloud')?clean:clean+'/api/cloud'}
 const loc=typeof location!=='undefined'?location:null;
 if(loc&&/^https?:$/.test(String(loc.protocol||''))&&(loc.hostname==='aarthabusinesssuite.com'||String(loc.hostname||'').endsWith('.aarthabusinesssuite.com')))return '/api/cloud';
 return CLOUD_DEFAULT_ORIGIN+'/api/cloud';
}
function cloudOriginLabel(){const base=cloudApiBase();return base.startsWith('/')?String((typeof location!=='undefined'&&location.origin)||CLOUD_DEFAULT_ORIGIN):base.replace(/\/api\/cloud$/,'')}
function cloudLicenseLabel(state){return ({active:'Cloud license active',suspended:'License suspended',revoked:'License revoked',expired:'License expired'})[state]||('License '+state)}
function cloudLicenseStatus(){
 const state=cloudSession?.licenseState||'active',active=state==='active';
 return {state,label:cloudLicenseLabel(state),locked:!active,source:'cloud',active,reason:active?'':'The Business Suite license is '+state+'. Cloud data is read-only until the license is active again.'};
}
function cloudRoleToLocal(role){const r=String(role||'').toLowerCase();return r==='owner'?'Owner':r==='admin'?'Admin':'Manager'}
function cloudSanitizeState(){if(!state||typeof state!=='object')return state;delete state.license;delete state.licence;state.users=[];return state}
// Moved team members keep the role and permission exceptions of each company.
function cloudAccountUser(){const a=cloudSession?.account||{},access=a.access?.[activeCompanyId];return {id:'cloud-account',username:a.username||a.email||'cloud',display_name:a.name||a.email||'Cloud user',role:access?.role||cloudRoleToLocal(a.role),permission_overrides:access?.permission_overrides||{},active:1,_cloud:true}}
function cloudFolderLabel(){return 'AARTHA Cloud · '+(cloudSession?.workspace?.name||cloudSession?.account?.client_name||'Workspace')}
function cloudPublicState(){
 return {cloud_mode:true,origin:cloudOriginLabel(),api_base:cloudApiBase(),authenticated:!!cloudModeActive,account:cloudSession?.account||null,workspace:cloudSession?.workspace||null,license_state:cloudSession?.licenseState||null,connection_error:cloudBootError||null};
}
function cloudCompanyMeta(){
 const list=Array.isArray(cloudSession?.companies)?cloudSession.companies:[];
 if(!list.length){if(!cloudModeActive)return [];const id=activeCompanyId||'company-1';return [{id,name:state?.company?.name||cloudSession?.workspace?.name||'Company',data_file:'AARTHA_CLOUD.json',created_at:now(),active:true,revision:Number(cloudRevisions[id]||0)}]}
 return list.map(c=>({id:c.id,name:c.name||'Company',data_file:'AARTHA_CLOUD.json',created_at:c.created_at||now(),revision:Number(c.revision||0),active:!!cloudModeActive&&c.id===activeCompanyId}));
}
function cloudBootstrapUser(){
 const u=cloudAccountUser();
 return {id:u.id,username:u.username,display_name:u.display_name,role:u.role,cloud_role:cloudSession?.account?.role||'',permissions:{modules:Object.fromEntries(ACCESS_MODULES.map(m=>[m,userCanAccess(sessionUser,m,'view')])),actions:Object.fromEntries(ACCESS_MODULES.map(m=>[m,Object.fromEntries(ACCESS_ACTIONS.map(a=>[a,userCanAccess(sessionUser,m,a)]))]))}};
}
async function cloudHttp(path,{method='GET',body=null,auth=true}={}){
 if(typeof fetch!=='function')throw new Error('AARTHA Cloud requires network access in this environment.');
 const headers={'Accept':'application/json'},token=auth?cloudToken():'';
 if(auth&&token)headers['Authorization']='Bearer '+token;
 if(body!==null&&body!==undefined)headers['Content-Type']='application/json';
 let res;
 try{res=await fetch(cloudApiBase()+path,{method,headers,body:body!==null&&body!==undefined?JSON.stringify(body):undefined})}
 catch(e){const err=new Error('AARTHA Cloud is unreachable. Check the internet connection and try again.');err.code='cloud_network';err.cause=e;throw err}
 let data=null;try{data=await res.json()}catch(e){}
 if(!res.ok){const err=new Error((data&&data.error)||('AARTHA Cloud request failed (HTTP '+res.status+').'));err.status=res.status;err.code=data?.code||('http_'+res.status);err.data=data||null;throw err}
 return data||{};
}
async function cloudFetchCompany(id){const res=await cloudHttp('/companies/'+encodeURIComponent(id));return res.company}
function cloudApplyCompany(company){
 if(!company||!company.id)throw new Error('AARTHA Cloud returned an invalid company snapshot.');
 setState(company.data&&typeof company.data==='object'&&!Array.isArray(company.data)?company.data:fresh());
 if(!state.company||typeof state.company!=='object')state.company={...fresh().company,name:company.name||'Company'};
 migrateState();cloudSanitizeState();
 activeCompanyId=company.id;activeDataFileName='AARTHA_CLOUD.json';
 cloudRevisions[company.id]=Number(company.revision||0);
 const list=Array.isArray(cloudSession.companies)?cloudSession.companies:[];
 const row=list.find(c=>c.id===company.id);
 if(row){row.name=company.name||row.name;row.revision=Number(company.revision||row.revision||0);row.updated_at=company.updated_at||row.updated_at}
 else list.push({id:company.id,name:company.name||'Company',revision:Number(company.revision||0),created_at:company.created_at||now(),updated_at:company.updated_at||now()});
 cloudSession.companies=list;
 sessionUser=cloudAccountUser();
}
async function cloudLoadSession(){
 const me=await cloudHttp('/auth/me');
 cloudSession={token:cloudToken(),account:me.account,workspace:me.workspace,companies:Array.isArray(me.companies)?me.companies:[],licenseState:me.license_state||'active'};
 cloudModeActive=true;cloudBootError=null;
 if(me.workspace?.login_name)storageSetValue(CLOUD_SHOP_KEY,me.workspace.login_name);
 const companies=cloudSession.companies,wsActive=String(me.workspace?.active_company_id||'');
 activeCompanyId=companies.some(c=>c.id===wsActive)?wsActive:(companies[0]?.id||'company-1');
 activeDataFileName='AARTHA_CLOUD.json';
 cloudRevisions={};companies.forEach(c=>cloudRevisions[c.id]=Number(c.revision||0));
 sessionUser=cloudAccountUser();
 if(companies.some(c=>c.id===activeCompanyId)){
  const company=await cloudFetchCompany(activeCompanyId);
  cloudApplyCompany(company);
 }else{
  setState(fresh());state.company={...state.company,name:me.workspace?.name||state.company.name};
  migrateState();cloudSanitizeState();sessionUser=cloudAccountUser();cloudRevisions[activeCompanyId]=0;
 }
 return cloudSession;
}
async function cloudInitialize(){
 if(!cloudRequested())return {ok:false,skipped:true};
 cloudBootError=null;
 const conn=cloudReadConnection();
 if(!conn||!conn.token){cloudModeActive=false;cloudSession=null;sessionUser=null;return {ok:false,signed_out:true}}
 try{await cloudLoadSession();return {ok:true}}
 catch(err){
  cloudModeActive=false;cloudSession=null;sessionUser=null;
  cloudBootError=err.message||'AARTHA Cloud could not be opened.';
  if([401,403,404].includes(err.status))cloudForgetConnection();
  return {ok:false,error:cloudBootError};
 }
}
// On a device that already knows the shop, the plain username is enough.
function cloudLoginId(value){const text=String(value||'').trim(),shop=storageGetValue(CLOUD_SHOP_KEY);return text&&!text.includes('@')&&shop?text+'@'+shop:text}
async function cloudLogin(email,password){
 const res=await cloudHttp('/auth/login',{method:'POST',body:{email:cloudLoginId(email),password:String(password||'')},auth:false});
 cloudWriteConnection({token:res.token});
 try{await cloudLoadSession()}catch(err){if([401,403,404].includes(err.status))cloudForgetConnection();throw err}
 return {ok:true,account:cloudSession.account,workspace:cloudSession.workspace,companies:cloudCompanyMeta(),license_state:cloudSession.licenseState};
}
async function cloudSetup(payload){
 const body={code:String(payload?.code||'').trim(),email:String(payload?.email||'').trim(),name:String(payload?.name||'').trim(),password:String(payload?.password||'')};
 const res=await cloudHttp('/auth/setup',{method:'POST',body,auth:false});
 cloudWriteConnection({token:res.token});
 try{await cloudLoadSession()}catch(err){if([401,403,404].includes(err.status))cloudForgetConnection();throw err}
 return {ok:true,account:cloudSession.account,workspace:cloudSession.workspace,companies:cloudCompanyMeta(),license_state:cloudSession.licenseState};
}
async function cloudLogout(){
 if(cloudToken()){try{await cloudHttp('/auth/logout',{method:'POST',body:{}})}catch(e){console.warn('AARTHA Cloud sign-out request failed; clearing this device session.',e)}}
 cloudForgetConnection();
 cloudModeActive=false;cloudSession=null;cloudBootError=null;sessionUser=null;
 cloudRevisions={};companyRegistry=[];activeCompanyId='company-1';activeDataFileName='AARTHA_CLOUD.json';setState(fresh());
 return {ok:true};
}
// Staff get only what they may see, so they cannot save the whole company.
// Their changes are sent as actions; the server checks them and runs them on the full data.
const NO_STAFF_ACTIONS=Symbol();
const cloudStaff=()=>!SERVER&&cloudModeActive&&!isAdminRole(sessionUser?.role);
async function cloudStaffAction(path,method,body){
 const id=activeCompanyId;
 let res;
 try{res=await cloudHttp('/companies/'+encodeURIComponent(id)+'/actions',{method:'POST',body:{path,method,body,today:isoToday()}})}
 catch(err){
  if(err.status===401){
   cloudForgetConnection();cloudModeActive=false;cloudSession=null;sessionUser=null;
   try{window.dispatchEvent(new CustomEvent('aartha-cloud-signed-out'))}catch(e){}
   throw new Error('Your AARTHA Cloud session has expired. Please sign in again.');
  }
  // A server from before staff actions: save the older way until it is updated.
  if(err.status===404&&err.message==='Not found.')return NO_STAFF_ACTIONS;
  throw err;
 }
 cloudApplyCompany(res.company);announceChange();
 return res.result;
}
// ---- Used by the AARTHA Cloud server only ----
function serverOpen({company,data,account,access}){
 cloudModeActive=true;activeCompanyId=company.id;
 cloudSession={account:{...account,access:access?{[company.id]:access}:null},licenseState:'active',companies:[company]};
 setState(data);migrateState();cloudSanitizeState();sessionUser=cloudAccountUser();
 if(isAdminRole(sessionUser.role))throw new Error('Only for staff accounts.');
}
function serverView(input){
 serverOpen(input);
 const d=limitToAccess(Object.fromEntries(tables.map(t=>[t,state[t]||[]])));
 delete d.recent_sales;delete d.recent_purchases;
 return {schema:state.schema,version:state.version,revision:state.revision,created_at:state.created_at,updated_at:state.updated_at,company:state.company,access_control:state.access_control,...d};
}
async function serverAction(input,{path,method,body}){
 serverOpen(input);
 if(!moduleForApi(path,body))throw new Error('Owner or Admin access is required.');
 const result=await dispatchApi(path,method,body);
 return {result,data:state,saved:!!SERVER.saved};
}
async function cloudPersist(){
 if(!cloudModeActive||!cloudSession)throw new Error('Please sign in to your AARTHA Cloud workspace.');
 if((cloudSession.licenseState||'active')!=='active')throw new Error('The Business Suite license is '+cloudSession.licenseState+'. Cloud data is read-only until the license is active again.');
 let id=String(activeCompanyId||'');
 if(!/^[A-Za-z0-9._:-]{1,80}$/.test(id)){id='company-'+Date.now().toString(36);activeCompanyId=id}
 const rec=(cloudSession.companies||[]).find(c=>c.id===id);
 const baseRevision=cloudRevisions[id]??(rec?Number(rec.revision||0):0);
 const name=String(state.company?.name||rec?.name||'Company').trim()||'Company';
 cloudSanitizeState();
 let res;
 try{res=await cloudHttp('/companies/'+encodeURIComponent(id),{method:'PUT',body:{name,data:state,base_revision:baseRevision}})}
 catch(err){
  if(err.status===409){
   try{const latest=await cloudFetchCompany(id);cloudApplyCompany(latest)}catch(e){}
   try{window.dispatchEvent(new CustomEvent('aartha-cloud-conflict'))}catch(e){}
   throw new Error('This company was changed on another device. The workspace has been refreshed to the latest saved version; reapply your change.');
  }
  if(err.status===401){
   cloudForgetConnection();cloudModeActive=false;cloudSession=null;sessionUser=null;
   try{window.dispatchEvent(new CustomEvent('aartha-cloud-signed-out'))}catch(e){}
   throw new Error('Your AARTHA Cloud session has expired. Please sign in again.');
  }
  throw err;
 }
 const revision=Number(res.company?.revision||baseRevision+1);
 cloudRevisions[id]=revision;
 const list=Array.isArray(cloudSession.companies)?cloudSession.companies:[];
 const existing=list.find(c=>c.id===id);
 if(existing){existing.name=res.company?.name||name;existing.revision=revision;existing.updated_at=res.company?.updated_at||existing.updated_at}
 else list.push({id,name:res.company?.name||name,revision,created_at:res.company?.created_at||now(),updated_at:res.company?.updated_at||now()});
 cloudSession.companies=list;
 if(baseRevision===0&&cloudSession.workspace&&String(cloudSession.workspace.active_company_id||'')!==id){
  try{const ws=await cloudHttp('/workspace',{method:'PUT',body:{active_company_id:id}});if(ws.workspace)cloudSession.workspace=ws.workspace}catch(e){}
 }
 return res;
}
async function cloudRefresh(){
 if(!cloudRequested())return {changed:false};
 if(!cloudModeActive||!cloudSession)throw new Error('Please sign in to your AARTHA Cloud workspace.');
 let info;
 try{info=await cloudHttp('/workspace')}
 catch(err){
  if(err.status===401){cloudForgetConnection();cloudModeActive=false;cloudSession=null;sessionUser=null;try{window.dispatchEvent(new CustomEvent('aartha-cloud-signed-out'))}catch(e){}}
  throw err;
 }
 cloudSession.account=info.account||cloudSession.account;
 cloudSession.workspace=info.workspace||cloudSession.workspace;
 cloudSession.licenseState=info.license_state||cloudSession.licenseState;
 const list=Array.isArray(info.companies)?info.companies:[];
 const wsActive=String(info.workspace?.active_company_id||'');
 let target=wsActive&&list.some(c=>c.id===wsActive)?wsActive:(list.some(c=>c.id===activeCompanyId)?activeCompanyId:(list[0]?.id||activeCompanyId));
 const prevRevision=Number(cloudRevisions[target]||0);
 const rec=list.find(c=>c.id===target);
 cloudSession.companies=list;
 cloudRevisions={};for(const c of list)cloudRevisions[c.id]=Number(c.revision||0);
 let changed=false;
 if(rec&&(target!==activeCompanyId||Number(rec.revision||0)!==prevRevision||!state)){
  const company=await cloudFetchCompany(rec.id);
  cloudApplyCompany(company);
  changed=true;
 }else{
  sessionUser=cloudAccountUser();
  if(state?.company)state.company.name=state.company.name||cloudSession.workspace?.name||'';
 }
 return {changed,revision:Number(cloudRevisions[activeCompanyId]||0),updated_at:state?.updated_at||'',license_state:cloudSession.licenseState,account:cloudSession.account,workspace:cloudSession.workspace,companies:cloudCompanyMeta()};
}
async function cloudSwitchCompany(id){
 if(!cloudModeActive||!cloudSession)throw new Error('Please sign in to your AARTHA Cloud workspace.');
 const rec=(cloudSession.companies||[]).find(c=>String(c.id)===String(id));
 if(!rec)throw new Error('Company not found in this cloud workspace.');
 if(rec.id===activeCompanyId)return {ok:true,company:state.company?.name||rec.name,active_company_id:activeCompanyId};
 const company=await cloudFetchCompany(rec.id);
 if((cloudSession.licenseState||'active')==='active'){
  try{const res=await cloudHttp('/workspace',{method:'PUT',body:{active_company_id:rec.id}});if(res.workspace)cloudSession.workspace=res.workspace}catch(err){if(err.status!==403)throw err}
 }
 cloudApplyCompany(company);
 announceChange();
 return {ok:true,company:state.company?.name||rec.name,active_company_id:activeCompanyId};
}
async function cloudCreateCompany(body){
 if(!cloudModeActive||!cloudSession)throw new Error('Please sign in to your AARTHA Cloud workspace.');
 if((cloudSession.licenseState||'active')!=='active')throw new Error('The Business Suite license is '+cloudSession.licenseState+'. Cloud data is read-only until the license is active again.');
 if(!sessionUser||!isAdminRole(sessionUser.role))throw new Error('Administrator login required to create a company.');
 const name=String(body?.name||'').trim();if(!name)throw new Error('Enter the new company name.');
 const list=Array.isArray(cloudSession.companies)?cloudSession.companies:[];
 if(list.some(x=>String(x.name||'').trim().toLowerCase()===name.toLowerCase()))throw new Error('A company with this name already exists.');
 const id='company-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,6);
 setState(fresh());
 state.company={id:1,name,gstin:String(body.gstin||''),phone:String(body.phone||''),email:String(body.email||''),address:String(body.address||''),state:String(body.state||''),currency:'INR'};
 migrateState();cloudSanitizeState();
 activeCompanyId=id;activeDataFileName='AARTHA_CLOUD.json';cloudRevisions[id]=0;sessionUser=cloudAccountUser();
 await persist();
 announceChange();
 return {ok:true,company:state.company,active_company_id:activeCompanyId};
}
async function cloudDeleteCompany(body){
 if(!cloudModeActive||!cloudSession)throw new Error('Please sign in to your AARTHA Cloud workspace.');
 if((cloudSession.licenseState||'active')!=='active')throw new Error('The Business Suite license is '+cloudSession.licenseState+'. Cloud data is read-only until the license is active again.');
 const id=String(body?.company_id||body?.id||'');
 const rec=(cloudSession.companies||[]).find(c=>c.id===id);
 if(!rec)throw new Error('Company not found in this cloud workspace.');
 if(id===activeCompanyId)throw new Error('Switch to another company before deleting the active company.');
 if(String(body?.confirmation||'').trim()!==String(rec.name||''))throw new Error('Type the exact company name to confirm deletion.');
 await cloudHttp('/companies/'+encodeURIComponent(id),{method:'DELETE'});
 cloudSession.companies=(cloudSession.companies||[]).filter(c=>c.id!==id);
 delete cloudRevisions[id];
 try{const ws=await cloudHttp('/workspace');cloudSession.workspace=ws.workspace||cloudSession.workspace;cloudSession.companies=ws.companies||cloudSession.companies}catch(e){}
 return {ok:true,cloud:true};
}
// ---- Move this computer's workspace to AARTHA Cloud ----
const CLOUD_MOVED_KEY='aartha:moved-to-cloud', CLOUD_COMPANY_LIMIT=12000000;
function movedToCloud(){try{return JSON.parse(storageGetValue(CLOUD_MOVED_KEY)||'null')}catch(e){return null}}
function requireMoveAccess(){
 if(cloudRequested())throw new Error('This device already uses AARTHA Cloud. Switch to the local workspace and sign in as the Owner to move it.');
 if(!sessionUser||!isOwnerRole(sessionUser.role))throw new Error('Sign in as the Owner to move this workspace to AARTHA Cloud.');
}
// Reads every company from the data folder. Users are matched by username across companies.
async function readMoveSource(){
 requireMoveAccess();
 if(!dirHandle||!(await permission(dirHandle,false)))throw new Error('Reconnect your AARTHA computer data folder first.');
 const list=companyRegistry.length?companyRegistry:[{id:activeCompanyId,name:state.company?.name,data_file:activeDataFileName}];
 const companies=[],people=new Map();
 for(const rec of [...list].sort((x,y)=>(y.id===activeCompanyId)-(x.id===activeCompanyId))){
  const source=rec.id===activeCompanyId?structuredClone(state):await readWorkspaceFromFolder(dirHandle,rec.data_file);
  const users=source.users||[];
  for(const u of users){
   const username=String(u.username||'').trim().toLowerCase();if(!username)continue;
   let person=people.get(username);
   if(!person){person={username,display_name:u.display_name||username,password_hash:u.password_hash,salt:u.salt,access:[]};people.set(username,person)}
   person.access.push({company_id:rec.id,role:ACCESS_ROLES.find(x=>accessRoleKey(x)===accessRoleKey(u.role))||'Staff',active:u.active!==0,permission_overrides:u.permission_overrides||{}});
  }
  delete source.license;delete source.licence;source.users=[];
  const json=JSON.stringify(source),bytes=new TextEncoder().encode(json).length;
  const name=String(source.company?.name||rec.name||'Company').trim()||'Company';
  if(bytes>CLOUD_COMPANY_LIMIT)throw new Error('"'+name+'" is too large for AARTHA Cloud ('+(bytes/1e6).toFixed(1)+' MB, limit 12 MB). Nothing was moved.');
  companies.push({id:rec.id,name,data:source,json,records:tables.reduce((n,t)=>n+(t==='users'?0:(source[t]||[]).length),0)});
 }
 const owner=people.get(String(sessionUser.username).toLowerCase());
 if(!owner)throw new Error('Your Owner login was not found in this workspace.');
 people.delete(owner.username);
 return {companies,owner,members:[...people.values()]};
}
async function cloudMovePlan(){
 const {companies,members}=await readMoveSource();
 return {companies:companies.map(c=>({name:c.name,records:c.records})),people:members.length+1};
}
async function cloudMove(body){
 requireMoveAccess();
 const progress=text=>{try{window.dispatchEvent(new CustomEvent('aartha-cloud-move',{detail:text}))}catch(e){}};
 progress('Saving a backup on this computer…');
 await createBackupFile();
 const source=await readMoveSource();
 progress('Opening your Cloud workspace…');
 const session=await cloudHttp('/move/open',{method:'POST',auth:false,body:{code:String(body?.code||'').trim(),owner:source.owner}});
 cloudWriteConnection({token:session.token});
 await cloudHttp('/move/start',{method:'POST',body:{company_ids:source.companies.map(c=>c.id)}});
 const saved=(await cloudHttp('/workspace')).companies||[];
 for(const [i,c] of source.companies.entries()){
  progress('Uploading '+c.name+' ('+(i+1)+' of '+source.companies.length+')…');
  await cloudHttp('/companies/'+encodeURIComponent(c.id),{method:'PUT',body:{name:c.name,data:c.data,migration:true,base_revision:Number(saved.find(x=>x.id===c.id)?.revision||0)}});
  progress('Checking '+c.name+'…');
  if(JSON.stringify((await cloudFetchCompany(c.id)).data)!==c.json)throw new Error('The Cloud copy of "'+c.name+'" does not match this computer. Nothing was switched; try again.');
 }
 progress('Adding your team…');
 const done=await cloudHttp('/move/finish',{method:'POST',body:{company_ids:source.companies.map(c=>c.id),active_company_id:activeCompanyId,members:source.members}});
 storageSetValue(CLOUD_MOVED_KEY,JSON.stringify({at:now(),login:done.logins[0].login}));
 return {ok:true,companies:done.companies,members:done.members,logins:done.logins};
}
// Opens Cloud without a page reload, which the desktop window blocks.
async function enterMovedCloud(){
 storageSetValue(CLOUD_MODE_KEY,'cloud');
 try{sessionStorage.removeItem('aartha-session')}catch(e){}
 resetCommitted();migrationDirty=false;await cloudLoadSession();announceChange();
}
async function cloudTeam(path,method,body){
 requireAdminAccess();
 if(path==='/api/access-control'){
  const {members}=await cloudHttp('/members?company_id='+encodeURIComponent(activeCompanyId));
  return {config:structuredClone(ensureAccessControl()),users:members,audit:(state.audit_logs||[]).slice().reverse()};
 }
 const id=path.split('/')[3],{reason,...input}=body||{};
 const before=id?(await cloudHttp('/members?company_id='+encodeURIComponent(activeCompanyId))).members.find(m=>m.id===id):{};
 const res=await cloudHttp('/members'+(id?'/'+id:''),{method,body:{...input,company_id:activeCompanyId}});
 const pick=u=>({display_name:u?.display_name,username:u?.username,email:u?.email,role:u?.role,active:u?.active,permission_overrides:u?.permission_overrides||{}});
 auditAccessChange(id?'USER_UPDATED':'USER_CREATED',id?pick(before):{},pick(id?res.member:{...input,active:1}),String(reason||''));
 // The member is already saved; losing only the log entry must not look like a failure.
 try{await persist()}catch(e){console.warn('AARTHA could not record the team change in the activity log:',e)}
 return {ok:true,id:id||res.id};
}
function cloudStatusPayload(){
 return {setup_required:false,cloud_mode:true,cloud_authenticated:!!cloudModeActive,data_folder:cloudFolderLabel(),database_file:'AARTHA_CLOUD.json',license:cloudModeActive?cloudLicenseStatus():{state:'cloud-signed-out',label:'Not signed in to AARTHA Cloud',locked:true,source:'cloud'},storage_mode:'cloud',cloud:cloudPublicState()};
}
function cloudBootstrapPayload(){
 if(!cloudModeActive||!cloudSession)throw new Error('Please sign in to your AARTHA Cloud workspace.');
 return {company:state.company||{name:cloudSession.workspace?.name||'Your Business'},companies:cloudCompanyMeta(),active_company_id:activeCompanyId,metrics:userMetrics(),data:userBootData(),data_folder:cloudFolderLabel(),license:cloudLicenseStatus(),user:cloudBootstrapUser(),cloud:{account:cloudSession.account||null,workspace:cloudSession.workspace||null,license_state:cloudSession.licenseState||'active',api_base:cloudApiBase(),origin:cloudOriginLabel(),empty_workspace:!(cloudSession.companies||[]).length,saved_companies:(cloudSession.companies||[]).length}};
}
function useCloudMode(){storageSetValue(CLOUD_MODE_KEY,'cloud');try{if(typeof location!=='undefined'&&location&&typeof location.reload==='function'){location.reload();return true}}catch(e){}return true}
async function useLocalMode(){
 if(cloudToken()){try{await cloudHttp('/auth/logout',{method:'POST',body:{}})}catch(e){}}
 cloudForgetConnection();storageSetValue(CLOUD_MODE_KEY,'local');
 cloudModeActive=false;cloudSession=null;cloudBootError=null;sessionUser=null;cloudRevisions={};
 try{if(typeof location!=='undefined'&&location&&typeof location.reload==='function'){location.reload();return true}}catch(e){}
 return true;
}
async function cloudDispatch(path,method='GET',body=null){
 const get=method==='GET',post=method==='POST';
 if(path==='/api/cloud/status'&&get)return {handled:true,result:cloudStatusPayload()};
 if((path==='/api/cloud/login'||path==='/api/login')&&post)return {handled:true,result:await cloudLogin(body?.email,body?.password)};
 if(path==='/api/cloud/setup'&&post)return {handled:true,result:await cloudSetup(body||{})};
 if((path==='/api/cloud/logout'||path==='/api/logout')&&post)return {handled:true,result:await cloudLogout()};
 if(path==='/api/cloud/refresh'&&post)return {handled:true,result:await cloudRefresh()};
 if(cloudModeActive&&((path==='/api/access-control'&&get)||(path==='/api/users'&&post)||(/^\/api\/users\/[\w-]+$/.test(path)&&method==='PATCH')))return {handled:true,result:await cloudTeam(path,method,body)};
 if(path==='/api/complete-reset'&&post)throw new Error('Complete Reset is not available for AARTHA Cloud workspaces. Use Clear Data / Fresh Start instead.');
 if(path==='/api/backup-now'&&post){if(!cloudStaff())await persist();return {handled:true,result:{ok:true,file:cloudFolderLabel()}}};
 if(path==='/api/status'&&get)return {handled:true,result:cloudStatusPayload()};
 if(path==='/api/bootstrap'&&get)return {handled:true,result:cloudBootstrapPayload()};
 if(path==='/api/setup'&&post)throw new Error('Cloud workspaces are created with an AARTHA Cloud access code. Choose "Set up Cloud workspace" on the sign-in screen.');
 if(path==='/api/companies/switch'&&post)return {handled:true,result:await cloudSwitchCompany(body?.company_id)};
 if(path==='/api/companies'&&get){if(!cloudModeActive)throw new Error('Please sign in to your AARTHA Cloud workspace.');return {handled:true,result:{companies:cloudCompanyMeta(),active_company_id:activeCompanyId}}}
 if(path==='/api/companies'&&post)return {handled:true,result:await cloudCreateCompany(body||{})};
 if(path==='/api/companies'&&method==='DELETE')return {handled:true,result:await cloudDeleteCompany(body||{})};
 if(path==='/api/change-data-folder'&&post)throw new Error('Cloud workspaces are stored in AARTHA Cloud. Switch to Local workspace in Settings → Data & cloud storage to choose a computer folder.');
 if(path==='/api/open-data-folder'&&get)return {handled:true,result:{ok:false}};
 if(['/api/license/central/enroll','/api/license/central/sync','/api/license/activate','/api/license/request'].includes(path)&&post)throw new Error('The Business Suite license for a Cloud workspace is managed centrally by AARTHA and syncs automatically from AARTHA Cloud.');
 return {handled:false};
}

async function load(){
 let cachedRaw=null,diskJson=null,loadedFromDisk=false,diskStateMatches=false,initialMeta=null,initialCacheCompanyId=null;
 resetCommitted();migrationDirty=false;
 try{
  idb=await openIDB();
  try{dirHandle=await workspaceFolder.restore(get)||null}catch{}
  if(cloudRequested()||!(dirHandle&&await permission(dirHandle,false))){
   const raw=await get(key);const decoded=decodeWorkspaceValue(raw);state=decoded.state||fresh();cachedRaw=decoded.json;
  }
 }catch(err){
  console.warn('IndexedDB unavailable for this local AARTHA file; using localStorage fallback.',err);useLocalStorage=true;idb=null;
  try{state=JSON.parse(localStorage.getItem('aartha:'+key)||'null')||fresh()}catch(e){throw new Error('AARTHA cannot open its temporary recovery cache. Reconnect your AARTHA computer data folder or restore a portable backup.')}
 }
 if(!cloudRequested()&&dirHandle&&await permission(dirHandle,false)){
  try{
   await ensureCompanyRegistry();
   if(companyRegistry.length){
    const disk=await readWorkspaceFromFolderRaw(dirHandle,activeDataFileName),diskState=disk.state;
    const meta=await get('workspaceMeta').catch(()=>null),cacheCompanyId=await get('cacheCompanyId').catch(()=>null);
    initialMeta=meta;initialCacheCompanyId=cacheCompanyId;
    let adoptDisk=false;
    const diskTime=String(diskState.updated_at||'');
    if(meta&&typeof meta==='object'){
     const metaTime=String(meta.updated_at||'');
     adoptDisk=cacheCompanyId!==activeCompanyId||!meta.has_users||diskTime>metaTime||(diskTime===metaTime&&Number(diskState.revision||0)>=Number(meta.revision||0));
     if(!adoptDisk){
      const raw=await get(key),decoded=decodeWorkspaceValue(raw);
      if(decoded.state){state=decoded.state;cachedRaw=decoded.json}else adoptDisk=true;
     }
    }else{
     const raw=await get(key),decoded=decodeWorkspaceValue(raw),cacheState=decoded.state,cacheTime=String(cacheState?.updated_at||'');
     adoptDisk=!cacheState||cacheCompanyId!==activeCompanyId||!cacheState?.users?.length||diskTime>cacheTime||(diskTime===cacheTime&&Number(diskState.revision||0)>=Number(cacheState.revision||0));
     if(!adoptDisk){state=cacheState;cachedRaw=decoded.json}
    }
    if(adoptDisk){state=diskState;diskJson=disk.raw;loadedFromDisk=true;diskStateMatches=true}
    else if(state&&Number(diskState.revision||0)===Number(state.revision||0)&&String(diskState.updated_at||'')===String(state.updated_at||''))diskStateMatches=true;
    if(cacheCompanyId!==activeCompanyId)await put('cacheCompanyId',activeCompanyId).catch(()=>{});
    const savedActive=await get('activeCompanyId').catch(()=>null);
    if(savedActive!==activeCompanyId)await put('activeCompanyId',activeCompanyId).catch(()=>{});
   }else{
    const raw=await get(key),decoded=decodeWorkspaceValue(raw);state=decoded.state||fresh();cachedRaw=decoded.json;
   }
  }catch(e){
   if(e.name==='NotFoundError'){
    if(!state){const raw=await get(key),decoded=decodeWorkspaceValue(raw);state=decoded.state||fresh();cachedRaw=decoded.json}
   }else{throw new Error('AARTHA could not read the selected company database. No file was overwritten. '+(e.message||e))}
  }
 }
 if(!Array.isArray(state?.users))state=fresh();
 invalidateRuntimeCaches();migrationDirty=false;migrateState();
 if(!cloudRequested())await loadLicenseRecord();
 const sid=Number(sessionStorage.getItem('aartha-session')||0);sessionUser=state.users.find(x=>x.id===sid&&x.active!==0)||null;
 if(!cloudRequested()&&dirHandle&&await permission(dirHandle,false)){
  try{
   const migrated=!!migrationDirty;
   let serializedJson=null;
   if(state.users.length){
    if(!((loadedFromDisk||diskStateMatches)&&!migrated)){serializedJson=migrated||!stateMatchesCommitted()?JSON.stringify(state):currentStateJson();await mirrorFile(serializedJson)}
    await syncActiveCompanyMeta();await mirrorCompanyRegistry();
   }
   await mirrorLicenseFile();
   const currentMeta=await get('workspaceMeta').catch(()=>null);
   const cacheCompanyId=await get('cacheCompanyId').catch(()=>null);
   if(migrated||!(metaMatches(currentMeta,state)&&cacheCompanyId===activeCompanyId)){
    if(serializedJson===null){if(loadedFromDisk&&diskJson!==null&&!migrated)serializedJson=diskJson;else if(cachedRaw!==null&&cachedRaw!==undefined&&!migrated)serializedJson=cachedRaw;else serializedJson=JSON.stringify(state)}
    const cached=await cacheWorkspace(state,useLocalStorage?null:serializedJson);
    if(cached!==null)markCommitted(cached,state);
   }else if(serializedJson!==null){
    markCommitted(serializedJson,state);
   }else{
    const cachedJson=loadedFromDisk?diskJson:(cachedRaw!==null&&cachedRaw!==undefined?cachedRaw:null);
    if(cachedJson!==null)markCommitted(cachedJson,state);
   }
  }catch(e){console.warn('AARTHA migration could not be committed to the computer folder:',e)}
 }else if(!cloudRequested()&&!useLocalStorage){
  const existingMeta=await get('workspaceMeta').catch(()=>null);
  if(!metaMatches(existingMeta,state))await put('workspaceMeta',workspaceMetaFor(state)).catch(()=>{});
 }
 if(cloudRequested()){
  const cloudBoot=await cloudInitialize();if(cloudBoot&&cloudBoot.error)console.warn('AARTHA Cloud could not open the cloud workspace:',cloudBoot.error);
 }else if(!loadedFromDisk&&cachedRaw!==null&&cachedRaw!==undefined&&!useLocalStorage&&!migrationDirty){
  markCommitted(cachedRaw,state);
 }
 migrationDirty=false;
}
function folderLabel(){if(dirHandle)return `${dirHandle.name} (${dirHandle? 'computer data folder':'AARTHA'})`;return useLocalStorage?'AARTHA local storage (temporary fallback)':'AARTHA recovery cache — computer data folder not connected'}
async function chooseFolder(){
 const h=await workspaceFolder.pick();if(!h)throw new Error('Folder selection cancelled.');if(!(await permission(h,true)))throw new Error('AARTHA did not grant write permission to the selected folder.');
 const priorHandle=dirHandle;dirHandle=h;
 let list=await readCompanyRegistry(h);
 if(list&&list.length){
  companyRegistry=list;const saved=await get('activeCompanyId').catch(()=>null);
  activeCompanyId=(companyRegistry.some(x=>x.id===saved)?saved:null)||companyRegistry[0].id;
  const rec=companyRegistry.find(x=>x.id===activeCompanyId);activeDataFileName=rec.data_file||'AARTHA_DATA.json';
  setState(await readWorkspaceFromFolder(h,activeDataFileName));migrationDirty=false;migrateState();
 }else{
  let existing=null;try{existing=await readWorkspaceFromFolder(h,'AARTHA_DATA.json')}catch(e){if(e.name!=='NotFoundError')throw e}
  if(existing){
   const loadDisk=!state.users?.length||confirm(`An AARTHA_DATA.json already exists in “${h.name}”. Choose OK to use the computer file as the primary workspace, or Cancel to copy the current AARTHA workspace into this folder.`);
   if(loadDisk){setState(existing);migrationDirty=false;migrateState()}
   companyRegistry=[{id:'company-1',name:state.company?.name||'Company 1',data_file:'AARTHA_DATA.json',created_at:now()}];activeCompanyId='company-1';activeDataFileName='AARTHA_DATA.json';
  }else{companyRegistry=[];activeCompanyId='company-1';activeDataFileName='AARTHA_DATA.json'}
 }
 if(!useLocalStorage){try{await workspaceFolder.remember(put,h);await put('activeCompanyId',activeCompanyId);await put('cacheCompanyId',activeCompanyId)}catch(e){console.warn('Folder handle could not be cached; you may need to reconnect it next time.',e)}}
 lastLicenseFingerprint=null;lastRegistryFingerprint=null;
 await loadLicenseRecord();
 let json=null;
 if(state.users?.length){json=JSON.stringify(state);await mirrorFile(json);await syncActiveCompanyMeta();await mirrorCompanyRegistry()}
 await mirrorLicenseFile();
 if(json===null)json=JSON.stringify(state);
 const cached=await cacheWorkspace(state,useLocalStorage?null:json);
 if(cached!==null)markCommitted(cached,state);
 migrationDirty=false;
 return {ok:true,data_folder:folderLabel(),source:'computer-file-primary'}
}
function nextId(table){
 const rows=state[table]||[];const cached=idCache.get(table);
 if(cached&&cached.rows===rows&&cached.len===rows.length)return cached.max+1;
 let max=0;for(let i=0;i<rows.length;i++){const id=Number(rows[i]?.id)||0;if(id>max)max=id;}
 idCache.set(table,{rows,len:rows.length,max});return max+1;
}
function row(table,id){
 const rows=state[table]||[];const n=Number(id),k=table+':'+n;const hit=rowCache.get(k);
 if(hit&&hit.rows===rows&&hit.len===rows.length&&hit.value&&Number(hit.value.id)===n)return hit.value;
 let value=null;for(let i=rows.length-1;i>=0;i--){const x=rows[i];if(Number(x.id)===n){value=x;break}}
 if(rowCache.size>8192)rowCache.clear();
 rowCache.set(k,{rows,len:rows.length,value});return value;
}
function push(table,obj){
 const rows=state[table];const id=nextId(table);const x={id,...obj};rows.push(x);
 const cached=idCache.get(table);if(cached&&cached.rows===rows){cached.len=rows.length;if(Number(x.id)>cached.max)cached.max=Number(x.id)}else idCache.delete(table);
 if(table==='accounts'&&accountNameCache&&accountNameCache.rows===rows)accountNameCache.map.set(String(x.name||'').toLowerCase(),x);
 return x.id;
}
function account(name,type){
 name=(name||'Bank - Main').trim();const key=name.toLowerCase();
 let cache=accountNameCache;
 if(!cache||cache.rows!==state.accounts){const map=new Map();for(const x of state.accounts){const k=String(x.name||'').toLowerCase();if(!map.has(k))map.set(k,x)}cache={rows:state.accounts,map};accountNameCache=cache}
 let a=cache.map.get(key);
 if(!a){a={id:nextId('accounts'),name,type:type||'Bank',normal_balance:['Income','Liability','Current Liability','Capital'].includes(type)?'Cr':'Dr'};state.accounts.push(a);const ic=idCache.get('accounts');if(ic&&ic.rows===state.accounts){ic.len=state.accounts.length;if(Number(a.id)>ic.max)ic.max=Number(a.id)}cache.map.set(key,a)}
 return a;
}
function journal(dt,ref,narration,lines){const cleaned=lines.filter(x=>money(x[2])||money(x[3]));const dr=money(cleaned.reduce((a,x)=>a+money(x[2]),0)),cr=money(cleaned.reduce((a,x)=>a+money(x[3]),0));if(Math.abs(dr-cr)>.02)throw new Error(`Accounting entry is not balanced (Dr ${dr}, Cr ${cr}).`);const id=push('journal_entries',{entry_date:dt,reference:ref||'',narration:narration||'',created_at:now()});cleaned.forEach(x=>{const a=account(x[0],x[1]);push('journal_lines',{entry_id:id,account_id:a.id,debit:money(x[2]),credit:money(x[3])})});return id}
function addMaster(kind,d,onMutate){const allowed=['customers','vendors','products'];if(!allowed.includes(kind))throw new Error('Unsupported master type.');const name=String(d.name||'').trim();if(!name)throw new Error('Name is required.');if(kind!=='products'){const gst=String(d.gstin||'').trim().toUpperCase();const old=state[kind].find(x=>normalName(x.name)===normalName(name)&&(!gst||!x.gstin||String(x.gstin).trim().toUpperCase()===gst));if(old){if(onMutate)onMutate(old);['phone','email','gstin','address','state','contact_person','pan'].forEach(k=>{if(d[k]&&(!old[k]||String(old[k]).trim()===''))old[k]=d[k]});if(d.opening_balance!==undefined&&(!old.opening_balance||Number(old.opening_balance)===0)){old.opening_balance=money(d.opening_balance);old.opening_side=d.opening_side||old.opening_side||'Dr'}return old.id}const duplicateHints=state[kind].filter(x=>(gst&&String(x.gstin||'').trim().toUpperCase()===gst)||(d.phone&&String(x.phone||'').replace(/\D/g,'')===String(d.phone).replace(/\D/g,''))).map(x=>x.id);return push(kind,{name,phone:d.phone||'',email:d.email||'',gstin:d.gstin||'',address:d.address||'',state:d.state||'',opening_balance:money(d.opening_balance||0),opening_side:d.opening_side||'Dr',contact_person:d.contact_person||'',pan:d.pan||'',possible_duplicate_of:duplicateHints,created_at:now()})}
const kind2=d.kind==='service'?'service':'product',barcode=String(d.barcode||'').trim();if(state.products.some(x=>x.name.trim().toLowerCase()===name.toLowerCase()&&x.kind===kind2))throw new Error(`${name} already exists in the catalogue.`);if(barcode&&state.products.some(x=>String(x.barcode||'').trim().toLowerCase()===barcode.toLowerCase()))throw new Error(`Barcode / SKU ${barcode} is already assigned to another item.`);return push('products',{name,kind:kind2,hsn:d.hsn||'',barcode,unit:d.unit||'Nos',gst_percent:money(d.gst_percent??18),rate:money(d.rate),purchase_rate:money(d.purchase_rate),stock:money(d.stock),serial_tracked:!!(d.serial_tracked===true||['1','true','yes','on'].includes(String(d.serial_tracked).toLowerCase())),reorder_level:money(d.reorder_level??2),created_at:now()})}
function calcItems(items,billType,taxMode='INTRA'){if(!Array.isArray(items)||!items.length)throw new Error('Add at least one product or service line.');let sub=0,tax=0,cgst=0,sgst=0,igst=0,out=[];for(const x of items){const p=row('products',x.product_id);if(!p)throw new Error('A selected product or service no longer exists.');const qty=Number(x.qty||0),rate=money(x.rate??p.rate),discount=money(x.discount),gst=billType==='GST'?money(x.gst_percent??p.gst_percent):0,hsn=String(x.hsn||p.hsn||'').trim();if(!Number.isFinite(qty)||!Number.isFinite(rate)||qty<=0||rate<0||discount<0||discount>qty*rate)throw new Error(`Check quantity, rate and discount for ${p.name}.`);if(gst<0||gst>100)throw new Error(`GST rate for ${p.name} must be between 0 and 100.`);if(billType==='GST'&&!hsn)throw new Error(`Enter HSN / SAC for ${p.name} on a GST bill.`);const taxable=money(qty*rate-discount),tx=money(taxable*gst/100),lineCgst=billType==='GST'&&taxMode==='INTRA'?money(tx/2):0,lineSgst=billType==='GST'&&taxMode==='INTRA'?money(tx-lineCgst):0,lineIgst=billType==='GST'&&taxMode==='INTER'?tx:0,amount=money(taxable+tx);let serials=x.serials||[];if(typeof serials==='string')serials=serials.split(/[\n,]/).map(z=>z.trim()).filter(Boolean);if(p.kind==='product'&&p.serial_tracked){if(Math.abs(qty-Math.round(qty))>.0001||serials.length!==Math.round(qty))throw new Error(`${p.name}: enter exactly ${Math.round(qty)} serial number(s).`);if(new Set(serials).size!==serials.length)throw new Error('Duplicate serial numbers in the same line.')}out.push({p,qty,rate,discount,gst,hsn,unit:p.unit||'Nos',taxable,tax:tx,cgst:lineCgst,sgst:lineSgst,igst:lineIgst,amount,serials});sub+=taxable;tax+=tx;cgst+=lineCgst;sgst+=lineSgst;igst+=lineIgst}return {items:out,sub:money(sub),tax:money(tax),cgst:money(cgst),sgst:money(sgst),igst:money(igst),total:money(sub+tax),tax_mode:taxMode}}
function addPayment(context,id,date,rows,total,partyAccount){let paid=0;for(const p of(rows||[])){const amount=money(p.amount);if(amount<=0)continue;const method=p.method||'Bank Transfer',acc=p.account||(method==='Cash'?'Cash':'Bank - Main'),ref=p.reference||'';paid=money(paid+amount);push('payments',{context_type:context,context_id:id,pay_date:date,method,account_name:acc,amount,reference:ref});account(acc,method==='Cash'||acc.toLowerCase()==='cash'?'Cash':'Bank');if(context==='sale')journal(date,`SALE-${id}`,`Receipt against sales ${id}`,[[acc,acc.toLowerCase()==='cash'?'Cash':'Bank',amount,0],[partyAccount,'Current Asset',0,amount]]);else journal(date,`PURCHASE-${id}`,`Payment against purchase ${id}`,[[partyAccount,'Current Liability',amount,0],[acc,acc.toLowerCase()==='cash'?'Cash':'Bank',0,amount]])}if(paid>total+.01)throw new Error('Payments cannot exceed the bill total.');return paid}
function createTxn(isSale,d){
 const before=captureTxnRollback(['customers','vendors','products','sales','purchases','sale_items','purchase_items','payments','journal_entries','journal_lines','accounts','stock_movements','serials','challans','audit_logs']);
 try {
  const date=d.date||isoToday(), billType=d.bill_type==='GST'?'GST':'Non-GST';
  let partyId=Number(isSale?d.customer_id:d.vendor_id)||0;
  if(!partyId){const nd=isSale?d.new_customer:d.new_vendor;if(!nd?.name)throw new Error(`Select or add a ${isSale?'customer':'vendor'}.`);partyId=addMaster(isSale?'customers':'vendors',nd,before.saveObject)}
  const party=row(isSale?'customers':'vendors',partyId);if(!party)throw new Error('Selected party does not exist.');
  const linkedChallan=Number(d.challan_id||0)?row('challans',Number(d.challan_id)):null;
  if(d.challan_id&&!linkedChallan)throw new Error('The linked challan could not be found.');
  if(linkedChallan){
   const expectedDirection=isSale?'Outward':'Inward';
   if(linkedChallan.direction!==expectedDirection)throw new Error('This challan type cannot be linked to this invoice.');
   if(linkedChallan.status==='Invoiced'||linkedChallan.linked_transaction_id)throw new Error('This challan has already been invoiced.');
   if(Number(linkedChallan.party_id)!==partyId)throw new Error('The invoice party must match the challan party.');
  }
  const companyState=stateCode(state.company?.state,state.company?.gstin),placeState=stateCode(d.place_of_supply_state||party.state,party.gstin);if(billType==='GST'&&!companyState)throw new Error('Set your business State in Settings before entering a GST bill.');if(billType==='GST'&&!placeState)throw new Error('Select Place of Supply state for this GST bill.');const taxMode=companyState&&placeState?(companyState===placeState?'INTRA':'INTER'):'UNKNOWN';if(billType==='GST'&&taxMode==='UNKNOWN')throw new Error('Unable to determine whether this is an intra-state or inter-state supply. Check company and party state.');
  const c=calcItems(d.items,billType,taxMode), table=isSale?'sales':'purchases';
  if(linkedChallan)before.saveObject(linkedChallan);
  for(const x of c.items)before.saveObject(x.p);
  if((isSale||linkedChallan)&&c.items.some(x=>x.p.kind==='product'&&(x.serials||[]).length)){
   const serialByNo=new Map();
   for(const sr of state.serials||[]){if(!sr)continue;const list=serialByNo.get(sr.serial_no);if(list)list.push(sr);else serialByNo.set(sr.serial_no,[sr])}
   for(const x of c.items){
    if(x.p.kind!=='product')continue;
    for(const sn of x.serials||[]){
     const candidates=serialByNo.get(sn)||[];
     const sr=isSale&&!linkedChallan?candidates.find(z=>z.serial_no===sn):candidates.find(z=>z.serial_no===sn&&z.product_id===x.p.id);
     if(sr)before.saveObject(sr);
    }
   }
  }
  if(linkedChallan){
   const billGoods=new Map();c.items.filter(x=>x.p.kind==='product').forEach(x=>billGoods.set(x.p.id,money((billGoods.get(x.p.id)||0)+x.qty)));
   const challanGoods=new Map();(linkedChallan.items||[]).forEach(x=>challanGoods.set(Number(x.product_id),money((challanGoods.get(Number(x.product_id))||0)+Number(x.qty||0))));
   if(billGoods.size!==challanGoods.size||[...challanGoods].some(([id,qty])=>Math.abs((billGoods.get(id)||0)-qty)>.001))throw new Error('Invoice product quantities must match the linked challan. You can add service lines, but do not change received/dispatched goods quantities.');
  }
  if(!isSale&&d.vendor_invoice_no&&state.purchases.some(x=>x.vendor_id===partyId&&String(x.vendor_invoice_no||'').trim().toLowerCase()===String(d.vendor_invoice_no).trim().toLowerCase()))throw new Error('This supplier invoice number is already recorded for this vendor.');
  const docno=String((isSale?d.invoice_no:d.bill_no)||`${isSale?'SI':'PI'}-${String(nextId(table)).padStart(5,'0')}`);
  if(state[table].some(x=>(isSale?x.invoice_no:x.bill_no)===docno))throw new Error('This bill number already exists.');
  const id=nextId(table), dateVal=date; let received=0;
  if(isSale){
   push('sales',{id,invoice_no:docno,bill_date:dateVal,customer_id:partyId,customer_gstin:party.gstin||'',customer_state:party.state||'',bill_type:billType,place_of_supply_state:d.place_of_supply_state||party.state||state.company.state||'',tax_mode:c.tax_mode,subtotal:c.sub,tax:c.tax,cgst:c.cgst,sgst:c.sgst,igst:c.igst,total:c.total,received:0,balance:c.total,status:'Unpaid',outward_challan_id:linkedChallan?.id||null,due_date:d.due_date||'',notes:d.notes||'',created_at:now()});
   for(const x of c.items){
    push('sale_items',{sale_id:id,product_id:x.p.id,description:x.p.name,kind:x.p.kind,hsn:x.hsn,unit:x.unit,qty:x.qty,rate:x.rate,discount:x.discount,gst_percent:x.gst,taxable:x.taxable,tax:x.tax,cgst:x.cgst,sgst:x.sgst,igst:x.igst,amount:x.amount,serials:x.serials});
    if(x.p.kind==='product'&&!linkedChallan){
     x.p.stock=money(Number(x.p.stock||0)-x.qty);
     push('stock_movements',{product_id:x.p.id,movement_date:dateVal,movement_type:'Sale',reference:docno,qty_in:0,qty_out:x.qty,balance_after:x.p.stock,note:'Sale invoice'});
     for(const sn of x.serials){const old=state.serials.find(z=>z.serial_no===sn);if(old){if(old.product_id!==x.p.id||!['In Stock','On Challan'].includes(old.status))throw new Error(`Serial ${sn} is not available for this product.`);old.status='Sold';old.sale_id=id}else push('serials',{product_id:x.p.id,serial_no:sn,status:'Sold',purchase_id:null,sale_id:id,note:'Manually recorded at sale'})}
    } else if(x.p.kind==='product'&&linkedChallan){
     for(const sn of x.serials){const old=state.serials.find(z=>z.serial_no===sn&&z.product_id===x.p.id);if(!old||old.status!=='On Challan'||Number(old.outward_challan_id)!==Number(linkedChallan.id))throw new Error(`Serial ${sn} is not part of the linked outward challan.`);old.status='Sold';old.sale_id=id}
    }
   }
   const salesLines=[['Accounts Receivable','Current Asset',c.total,0],['Sales','Income',0,c.sub]];if(c.cgst)salesLines.push(['Output CGST','Current Liability',0,c.cgst]);if(c.sgst)salesLines.push(['Output SGST','Current Liability',0,c.sgst]);if(c.igst)salesLines.push(['Output IGST','Current Liability',0,c.igst]);journal(dateVal,docno,`Sales invoice ${docno}`,salesLines);
   const cost=c.items.filter(x=>x.p.kind==='product').reduce((a,x)=>a+x.qty*Number(x.p.purchase_rate||0),0);
   if(cost)journal(dateVal,docno,`Cost of goods sold ${docno}`,[['Cost of Goods Sold','Expense',cost,0],['Inventory','Current Asset',0,cost]]);
  } else {
   push('purchases',{id,bill_no:docno,vendor_invoice_no:d.vendor_invoice_no||'',bill_date:dateVal,vendor_id:partyId,vendor_gstin:party.gstin||'',vendor_state:party.state||'',bill_type:billType,place_of_supply_state:d.place_of_supply_state||party.state||state.company.state||'',tax_mode:c.tax_mode,subtotal:c.sub,tax:c.tax,cgst:c.cgst,sgst:c.sgst,igst:c.igst,total:c.total,paid:0,balance:c.total,status:'Unpaid',inward_challan_id:linkedChallan?.id||null,due_date:d.due_date||'',notes:d.notes||'',created_at:now()});
   for(const x of c.items){
    push('purchase_items',{purchase_id:id,product_id:x.p.id,description:x.p.name,kind:x.p.kind,hsn:x.hsn,unit:x.unit,qty:x.qty,rate:x.rate,discount:x.discount,gst_percent:x.gst,taxable:x.taxable,tax:x.tax,cgst:x.cgst,sgst:x.sgst,igst:x.igst,amount:x.amount,serials:x.serials});
    if(x.p.kind==='product'){
     const old=Number(x.p.stock||0),cost=Number(x.p.purchase_rate||0),unitCost=x.qty?money(x.taxable/x.qty):x.rate;
     if(linkedChallan){const preReceipt=old-x.qty;x.p.purchase_rate=preReceipt>0?money((preReceipt*cost+x.qty*unitCost)/old):unitCost;for(const sn of x.serials){const serial=state.serials.find(z=>z.serial_no===sn&&z.product_id===x.p.id);if(!serial||serial.status!=='In Stock'||Number(serial.inward_challan_id)!==Number(linkedChallan.id))throw new Error(`Serial ${sn} is not part of the linked inward challan.`);serial.purchase_id=id}}
     else{x.p.purchase_rate=(old+x.qty)?money((old*cost+x.qty*unitCost)/(old+x.qty)):unitCost;x.p.stock=money(old+x.qty);push('stock_movements',{product_id:x.p.id,movement_date:dateVal,movement_type:'Purchase',reference:docno,qty_in:x.qty,qty_out:0,balance_after:x.p.stock,note:'Purchase bill'});for(const sn of x.serials){if(state.serials.some(z=>z.serial_no===sn))throw new Error(`Serial number already exists: ${sn}`);push('serials',{product_id:x.p.id,serial_no:sn,status:'In Stock',purchase_id:id,sale_id:null,note:'Purchased'})}}
    }
   }
   const goods=c.items.filter(x=>x.p.kind==='product').reduce((a,x)=>a+x.taxable,0),services=c.items.filter(x=>x.p.kind==='service').reduce((a,x)=>a+x.taxable,0);
   const purchaseLines=[['Inventory','Current Asset',goods,0],['Purchase / Service Expense','Expense',services,0],['Accounts Payable','Current Liability',0,c.total]];if(c.cgst)purchaseLines.push(['Input CGST','Current Asset',c.cgst,0]);if(c.sgst)purchaseLines.push(['Input SGST','Current Asset',c.sgst,0]);if(c.igst)purchaseLines.push(['Input IGST','Current Asset',c.igst,0]);journal(dateVal,docno,`Purchase bill ${docno}`,purchaseLines);
  }
  if(linkedChallan){linkedChallan.status='Invoiced';linkedChallan.linked_transaction_id=id;linkedChallan.linked_transaction_type=isSale?'sale':'purchase';linkedChallan.invoiced_at=now();}
  received=addPayment(isSale?'sale':'purchase',id,dateVal,d.payments,c.total,isSale?'Accounts Receivable':'Accounts Payable');
  const record=row(table,id);if(isSale)record.received=received;else record.paid=received;
  record.balance=money(c.total-received);record.status=record.balance<=.009?'Paid':received>0?'Part-paid':'Unpaid';
  billAudit('CREATE',isSale?'sales':'purchases',id,{}, {...record,items:billItems(isSale,id)},'Bill created');
  return {id,[isSale?'invoice_no':'bill_no']:docno,balance:record.balance,total:c.total,linked_challan_id:linkedChallan?.id||null};
 } catch(e){restoreTxnRollback(before);throw e}
}

function createChallan(direction,d){
 const before=captureRollback();
 try{
  const dir=String(direction||'').toLowerCase()==='inward'?'Inward':'Outward';
  const table='challans',partyTable=dir==='Inward'?'vendors':'customers';
  let partyId=Number(d.party_id||0);
  if(!partyId&&d.new_party_name){partyId=addMaster(partyTable,{name:d.new_party_name,gstin:d.gstin||'',phone:d.phone||'',email:d.email||'',state:d.state||'',address:d.address||''})}
  const party=row(partyTable,partyId);if(!party)throw new Error(`Select or create a ${dir==='Inward'?'vendor':'customer'} for this challan.`);
  const challanNo=String(d.challan_no||`${dir==='Inward'?'IN':'OUT'}-${String(nextId(table)).padStart(5,'0')}`).trim();
  if(state.challans.some(x=>x.direction===dir&&String(x.challan_no).toLowerCase()===challanNo.toLowerCase()))throw new Error('This challan number already exists.');
  if(!Array.isArray(d.items)||!d.items.length)throw new Error('Add at least one product to the challan.');
  const id=nextId(table),items=[];
  for(const line of d.items){
   const p=row('products',line.product_id);if(!p||p.kind!=='product')throw new Error('Challans can contain stock products only.');
   const qty=Number(line.qty||0);if(!Number.isFinite(qty)||qty<=0)throw new Error(`Enter a valid quantity for ${p.name}.`);
   let serials=Array.isArray(line.serials)?line.serials:String(line.serials||'').split(/[\n,]/).map(x=>x.trim()).filter(Boolean);
   if(p.serial_tracked&&(Math.abs(qty-Math.round(qty))>.0001||serials.length!==Math.round(qty)))throw new Error(`${p.name}: enter exactly ${Math.round(qty)} serial number(s).`);
   if(new Set(serials).size!==serials.length)throw new Error('Duplicate serial numbers in this challan.');
   const oldStock=Number(p.stock||0);
   if(dir==='Inward'){
    for(const sn of serials){if(state.serials.some(z=>String(z.serial_no).toLowerCase()===String(sn).toLowerCase()))throw new Error(`Serial ${sn} already exists in the serial register.`);push('serials',{product_id:p.id,serial_no:sn,status:'In Stock',purchase_id:null,sale_id:null,inward_challan_id:id,note:'Received through inward challan'})}
    p.stock=money(oldStock+qty);
    push('stock_movements',{product_id:p.id,movement_date:d.date||isoToday(),movement_type:'Inward Challan',reference:challanNo,qty_in:qty,qty_out:0,balance_after:p.stock,note:'Goods received before supplier invoice'});
   }else{
    for(const sn of serials){let sr=state.serials.find(z=>String(z.serial_no).toLowerCase()===String(sn).toLowerCase());if(sr){if(sr.product_id!==p.id||sr.status!=='In Stock')throw new Error(`Serial ${sn} is not available for outward movement.`);sr.status='On Challan';sr.outward_challan_id=id}else push('serials',{product_id:p.id,serial_no:sn,status:'On Challan',purchase_id:null,sale_id:null,outward_challan_id:id,note:'Dispatched through outward challan'})}
    p.stock=money(oldStock-qty);
    push('stock_movements',{product_id:p.id,movement_date:d.date||isoToday(),movement_type:'Outward Challan',reference:challanNo,qty_in:0,qty_out:qty,balance_after:p.stock,note:'Goods dispatched before sales invoice'});
   }
   items.push({product_id:p.id,description:p.name,hsn:p.hsn||'',unit:p.unit||'Nos',qty,serials,rate:money(line.rate||0)});
  }
  const rec={id,direction:dir,challan_no:challanNo,challan_date:d.date||isoToday(),party_id:partyId,party_name:party.name,items,status:dir==='Inward'?'Received':'Dispatched',linked_transaction_id:null,linked_transaction_type:'',notes:d.notes||'',created_at:now()};state.challans.push(rec);
  return {id,challan_no:challanNo,direction:dir,status:rec.status};
 }catch(e){restoreRollback(before);throw e}
}

function addAccount(d){const name=String(d.name||'').trim();if(!name)throw new Error('Ledger name is required.');if(state.accounts.some(x=>x.name.trim().toLowerCase()===name.toLowerCase()))throw new Error('A ledger with this name already exists.');const group=String(d.group_name||'Current Assets'),g=state.account_groups.find(x=>x.name.toLowerCase()===group.toLowerCase());if(!g)throw new Error('Select a valid ledger group.');const type=d.type||g.nature||'Other',normal=d.normal_balance||g.normal_balance||(['Income','Liability','Current Liability','Capital'].includes(type)?'Cr':'Dr');return push('accounts',{name,group_name:group,type,normal_balance:normal,opening_balance:money(d.opening_balance||0),opening_side:d.opening_side||normal,is_system:false,created_at:now()})}
function manualVoucher(d){const date=d.date||isoToday(),lines=(d.lines||[]).map(x=>({account:row('accounts',x.account_id),debit:money(x.debit),credit:money(x.credit)}));if(lines.length<2||lines.some(x=>!x.account))throw new Error('Select at least two valid ledger accounts.');if(lines.some(x=>x.debit>0&&x.credit>0)||lines.some(x=>x.debit<0||x.credit<0))throw new Error('Each voucher line must have either a debit or a credit amount.');const dr=money(lines.reduce((a,x)=>a+x.debit,0)),cr=money(lines.reduce((a,x)=>a+x.credit,0));if(dr<=0||Math.abs(dr-cr)>.01)throw new Error(`Voucher must balance. Debit ${dr.toFixed(2)} and credit ${cr.toFixed(2)}.`);const ref=String(d.reference||`JV-${String(nextId('journal_entries')).padStart(5,'0')}`);const id=push('journal_entries',{entry_date:date,reference:ref,narration:d.narration||'',voucher_type:d.voucher_type||'Journal',created_at:now()});for(const x of lines)push('journal_lines',{entry_id:id,account_id:x.account.id,debit:x.debit,credit:x.credit});return {id,reference:ref,debit:dr,credit:cr};}
function decodeXmlFile(file){return file.arrayBuffer().then(buf=>{const b=new Uint8Array(buf);if(b.length>=2&&b[0]===0xff&&b[1]===0xfe)return new TextDecoder('utf-16le').decode(b.subarray(2));if(b.length>=2&&b[0]===0xfe&&b[1]===0xff)return new TextDecoder('utf-16be').decode(b.subarray(2));if(b.length>8&&b[1]===0&&b[3]===0)return new TextDecoder('utf-16le').decode(b);if(b.length>8&&b[0]===0&&b[2]===0)return new TextDecoder('utf-16be').decode(b);return new TextDecoder('utf-8').decode(b)});}
function xmlCleanParse(xml){xml=String(xml||'').replace(/&#(?:x([0-9a-f]+)|(\d+));/gi,(m,h,d)=>{const cp=h?parseInt(h,16):parseInt(d,10);return Number.isFinite(cp)&&(cp===9||cp===10||cp===13||(cp>=32&&cp<=0xD7FF)||(cp>=0xE000&&cp<=0xFFFD)||(cp>=0x10000&&cp<=0x10FFFF))?m:''}).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g,'');const doc=new DOMParser().parseFromString(xml,'application/xml');if(doc.getElementsByTagName('parsererror').length)throw new Error('This file is not well-formed Tally XML. Re-export from TallyPrime as XML (Data Interchange).');return doc;}
function tagValues(node,tag){return [...(node?.getElementsByTagName(tag)||[])].map(x=>String(x.textContent||'').trim()).filter(Boolean)}
function tagText(node,tag){return tagValues(node,tag)[0]||''}
function firstText(node,...tags){for(const tag of tags){const v=tagText(node,tag);if(v)return v}return ''}
function tagName(node){return String(node?.getAttribute('NAME')||tagText(node,'NAME')||'').trim()}
function directList(node,tags){return [...(node?.children||[])].filter(x=>tags.includes(x.tagName))}
function normalName(v){return String(v||'').normalize('NFKC').trim().replace(/\s+/g,' ').toLocaleLowerCase('en-IN')}
function parseMoney(v){const n=String(v??'').replace(/,/g,'').match(/[-+]?(?:\d+\.?\d*|\.\d+)/);return n?money(Math.abs(Number(n[0]))):0}
function parseQuantity(v){const n=String(v??'').replace(/,/g,'').match(/[-+]?(?:\d+\.?\d*|\.\d+)/);return n?Math.abs(Number(n[0])):0}
function parseUnit(v){const m=String(v||'').trim().match(/^[+-]?[\d,.]+\s+(.+)$/);return m?m[1].trim():'Nos'}
function groupChain(parent,groupMap){const chain=[];let name=String(parent||'').trim(),guard=0;while(name&&guard++<20){chain.push(name);const g=groupMap.get(normalName(name));name=g?.parent||''}return chain}
function groupNatureResolved(parent,groupMap){const chain=groupChain(parent,groupMap),joined=chain.join(' ').toLowerCase();
 if(joined.includes('bank accounts')||joined.includes('bank account'))return {type:'Bank',normal:'Dr'};
 if(joined.includes('cash in hand')||joined.includes('cash-in-hand'))return {type:'Cash',normal:'Dr'};
 if(joined.includes('sundry debtors')||joined.includes('current assets')||joined.includes('fixed assets')||joined.includes('stock in hand')||joined.includes('investments')||joined.includes('loans & advances'))return {type:joined.includes('fixed assets')?'Fixed Asset':'Current Asset',normal:'Dr'};
 if(joined.includes('sundry creditors')||joined.includes('current liabilities')||joined.includes('duties')||joined.includes('loans (liability)')||joined.includes('bank od'))return {type:'Current Liability',normal:'Cr'};
 if(joined.includes('capital account')||joined.includes('reserves & surplus'))return {type:'Capital',normal:'Cr'};
 const nearest=groupMap.get(normalName(parent));
 if(nearest?.isRevenue==='Yes')return nearest.isDeemedPositive==='Yes'?{type:'Expense',normal:'Dr'}:{type:'Income',normal:'Cr'};
 if(joined.includes('sales accounts')||joined.includes('direct incomes')||joined.includes('indirect incomes')||joined.includes('service'))return {type:'Income',normal:'Cr'};
 if(joined.includes('purchase accounts')||joined.includes('expense')||joined.includes('cost'))return {type:'Expense',normal:'Dr'};
 if(nearest?.isDeemedPositive)return nearest.isDeemedPositive==='Yes'?{type:'Other',normal:'Dr'}:{type:'Other',normal:'Cr'};
 return groupNature(parent);
}
function isUnderTallyGroup(parent,target,groupMap){return groupChain(parent,groupMap).some(x=>normalName(x)===normalName(target))}
function parseTallyXML(xml,fileName='Tally.xml'){
 const doc=xmlCleanParse(xml);
 const groups=[...doc.getElementsByTagName('GROUP')].map(n=>({name:tagName(n),parent:firstText(n,'PARENT'),nature:firstText(n,'NATURE'),isRevenue:firstText(n,'ISREVENUE'),isDeemedPositive:firstText(n,'ISDEEMEDPOSITIVE'),guid:firstText(n,'GUID')})).filter(x=>x.name);
 const groupMap=new Map(groups.map(g=>[normalName(g.name),g]));
 const ledgers=[...doc.getElementsByTagName('LEDGER')].map(n=>{
  // TallyPrime may store addresses in ADDRESS.LIST and legacy OLDADDRESS.LIST.
  const addr=[...tagValues(n,'ADDRESS'),...tagValues(n,'OLDADDRESS')].map(x=>String(x||'').trim()).filter(Boolean);
  const uniqueAddress=[...new Set(addr)];
  const parent=firstText(n,'PARENT');
  const pinCandidates=[...tagValues(n,'PINCODE'),...tagValues(n,'OLDPINCODE')];
  const pin=pinCandidates.find(x=>/^\d{6}$/.test(String(x).trim()))||'';
  const gst=firstText(n,'PARTYGSTIN','GSTIN').replace(/\s+/g,'').toUpperCase();
  return {name:tagName(n),parent,opening:firstText(n,'OPENINGBALANCE'),closing:firstText(n,'CLOSINGBALANCE'),gstin:gst,phone:firstText(n,'LEDGERMOBILE','LEDGERPHONE','PHONE','MOBILE','CONTACTMOBILE'),email:firstText(n,'EMAIL','EMAILID','EMAILADDRESS'),address:uniqueAddress.join(', '),state:firstText(n,'PRIORSTATENAME','OLDLEDSTATENAME','LEDSTATENAME','STATENAME','STATE'),mailingName:firstText(n,'MAILINGNAME','OLDMAILINGNAME'),pincode:pin,country:firstText(n,'OLDCOUNTRYNAME','COUNTRYNAME','COUNTRY','COUNTRYOFRESIDENCE')||'India',pan:firstText(n,'INCOMETAXNUMBER','PAN'),registrationType:firstText(n,'GSTREGISTRATIONTYPE'),guid:firstText(n,'GUID'),isCustomer:isUnderTallyGroup(parent,'Sundry Debtors',groupMap),isVendor:isUnderTallyGroup(parent,'Sundry Creditors',groupMap),nature:groupNatureResolved(parent,groupMap)};
 }).filter(x=>x.name);
 const units=[...doc.getElementsByTagName('UNIT')].map(n=>({name:tagName(n),originalName:firstText(n,'ORIGINALNAME'),simple:firstText(n,'ISSIMPLEUNIT'),base:firstText(n,'BASEUNITS'),additional:firstText(n,'ADDITIONALUNITS'),conversion:firstText(n,'CONVERSION'),decimalPlaces:firstText(n,'DECIMALPLACES')})).filter(x=>x.name);
 const stocks=[...doc.getElementsByTagName('STOCKITEM')].map(n=>({name:tagName(n),parent:firstText(n,'PARENT'),unit:firstText(n,'BASEUNITS','UNIT')||'Nos',hsn:firstText(n,'HSNCODE','HSN'),gst:firstText(n,'GSTRATE','RATEOFVAT'),qty:firstText(n,'OPENINGBALANCE','OPENINGQTY','OPENINGQUANTITY'),rate:firstText(n,'OPENINGRATE'),value:firstText(n,'OPENINGVALUE'),sku:firstText(n,'PARTNUMBER','STOCKITEMCODE'),guid:firstText(n,'GUID')})).filter(x=>x.name);
 const vouchers=[...doc.getElementsByTagName('VOUCHER')].map(n=>{
  // Only voucher-level ledger lists. Item ACCOUNTINGALLOCATIONS are intentionally excluded;
  // they are dimensions of stock lines, not additional ledger postings.
  const entryNodes=directList(n,['ALLLEDGERENTRIES.LIST','LEDGERENTRIES.LIST']);
  const entries=entryNodes.map(l=>({ledger:firstText(l,'LEDGERNAME'),amount:firstText(l,'AMOUNT'),deemed:firstText(l,'ISDEEMEDPOSITIVE'),isPartyLedger:firstText(l,'ISPARTYLEDGER'),billAllocations:[...l.getElementsByTagName('BILLALLOCATIONS.LIST')].map(b=>({name:firstText(b,'NAME'),type:firstText(b,'BILLTYPE'),amount:firstText(b,'AMOUNT')})).filter(b=>b.name||b.amount)})).filter(x=>x.ledger);
  const invNodes=directList(n,['ALLINVENTORYENTRIES.LIST','INVENTORYENTRIES.LIST']);
  const items=invNodes.map(i=>{const q=firstText(i,'BILLEDQTY','ACTUALQTY'),rate=firstText(i,'RATE'),batches=[...i.getElementsByTagName('BATCHALLOCATIONS.LIST')].map(b=>({batch:firstText(b,'BATCHNAME'),godown:firstText(b,'GODOWNNAME'),tracking:firstText(b,'TRACKINGNUMBER'),qty:firstText(b,'ACTUALQTY')}));return {item:firstText(i,'STOCKITEMNAME'),qty:q,unit:parseUnit(q),rate,rate_value:parseMoney(rate),amount:firstText(i,'AMOUNT'),hsn:firstText(i,'HSNCODE','HSN'),gst:firstText(i,'GSTRATE'),deemed:firstText(i,'ISDEEMEDPOSITIVE'),batches};}).filter(x=>x.item);
  const party=firstText(n,'PARTYLEDGERNAME','PARTYNAME')||entries.find(x=>String(x.isPartyLedger).toLowerCase()==='yes')?.ledger||'';
  return {date:tallyDate(firstText(n,'DATE')),type:firstText(n,'VOUCHERTYPENAME')||n.getAttribute('VCHTYPE')||'Journal',number:firstText(n,'VOUCHERNUMBER','REFERENCE'),reference:firstText(n,'REFERENCE'),guid:firstText(n,'GUID'),party,narration:firstText(n,'NARRATION'),isInvoice:firstText(n,'ISINVOICE'),entries,items};
 }).filter(x=>x.date&&(x.entries.length||x.items.length));
 const company=firstText(doc,'SVCURRENTCOMPANY')||firstText(doc,'COMPANYNAME');
 if(!groups.length&&!ledgers.length&&!stocks.length&&!vouchers.length)throw new Error('No Tally groups, ledgers, stock items or vouchers were found.');
 return {fileName,company,groups,ledgers,units,stocks,vouchers};
}
let pendingTally=null;
function tallyVoucherCategory(v,pending=pendingTally){
 const kind=voucherKind(v.type);if(kind==='sale')return 'sales';if(kind==='purchase')return 'purchase';
 const t=String(v.type||'').toLowerCase();if(/contra|bank transfer/.test(t))return 'bank';if(/receipt/.test(t))return 'receipts';
 const party=voucherPartyEntry(v);const expenseNames=new Set((pending?.ledgers||[]).filter(l=>/expense|purchase|direct cost|indirect cost/i.test(String(l.parent||''))).map(l=>normalName(l.name)));
 const hasExpense=(v.entries||[]).some(e=>expenseNames.has(normalName(e.ledger))||/expense|freight|rent|salary|repair|office cost/i.test(String(e.ledger||'')));
 if(/payment/.test(t))return hasExpense?'expenses':'payments';
 if(/journal|debit note|expense/.test(t)&&hasExpense)return 'expenses';
 return 'other';
}
async function previewTallyFile(file){if(!file||file.size>100*1024*1024)throw new Error('Choose a Tally XML file smaller than 100 MB.');const xml=await decodeXmlFile(file);const parsed=parseTallyXML(xml,file.name);pendingTally=parsed;const parties=parsed.ledgers.filter(x=>x.isCustomer||x.isVendor),voucherCategories={sales:0,purchase:0,expenses:0,receipts:0,payments:0,bank:0,other:0};parsed.vouchers.forEach(v=>voucherCategories[tallyVoucherCategory(v,parsed)]++);return {company:parsed.company,fileName:file.name,groups:parsed.groups.length,ledgers:parsed.ledgers.length,units:parsed.units.length,stocks:parsed.stocks.length,vouchers:parsed.vouchers.length,customers:parsed.ledgers.filter(x=>x.isCustomer).length,vendors:parsed.ledgers.filter(x=>x.isVendor).length,bankLedgers:parsed.ledgers.filter(x=>/bank|cash/i.test(x.parent||'')).length,expenseLedgers:parsed.ledgers.filter(x=>/expense|purchase|cost/i.test(x.parent||'')).length,withMobile:parties.filter(x=>x.phone).length,withGSTIN:parties.filter(x=>x.gstin).length,withAddress:parties.filter(x=>x.address).length,voucherCategories,ledgerPreview:parsed.ledgers.slice(0,12),partyPreview:parties.slice(0,12),voucherPreview:parsed.vouchers.slice(0,8),bytes:file.size};}
function upsertTallyParty(kind,l,ob,includeOpening){
 const list=state[kind],keyName=normalName(l.name);let rec=list.find(x=>normalName(x.name)===keyName),created=false;
 const fields={mailing_name:l.mailingName||l.name,phone:l.phone||'',email:l.email||'',gstin:l.gstin||'',address:l.address||'',state:l.state||'',pincode:l.pincode||'',country:l.country||'India',pan:l.pan||'',registration_type:l.registrationType||'',tally_guid:l.guid||'',tally_parent:l.parent||'',source:'TallyPrime'};
 if(!rec){rec={id:nextId(kind),name:l.name,...fields,opening_balance:includeOpening?ob.amount:0,opening_side:includeOpening?ob.side:(l.nature?.normal||'Dr'),created_at:now()};list.push(rec);created=true;}
 else {for(const [k,v] of Object.entries(fields)){if(v&&(!rec[k]||k==='source'||k==='tally_parent'||k==='tally_guid'))rec[k]=v;}if(includeOpening&&(!rec.source||String(rec.source).startsWith('TallyPrime'))){rec.opening_balance=ob.amount;rec.opening_side=ob.side;}if(!rec.source)rec.source='TallyPrime';}
 return {id:rec.id,created,record:rec};
}
function upsertTallyAccount(l,ob,includeOpening){
 const keyName=normalName(l.name),n=l.nature||groupNature(l.parent);let rec=state.accounts.find(x=>normalName(x.name)===keyName),created=false;
 const meta={group_name:l.parent||'Primary',type:n.type,normal_balance:n.normal||'Dr',source:'TallyPrime',source_company:pendingTally?.company||'',tally_guid:l.guid||'',gstin:l.gstin||'',phone:l.phone||'',email:l.email||'',address:l.address||'',state:l.state||'',mailing_name:l.mailingName||l.name};
 if(!rec){rec={id:nextId('accounts'),name:l.name,...meta,opening_balance:includeOpening?ob.amount:0,opening_side:includeOpening?ob.side:meta.normal_balance,is_system:false,created_at:now()};state.accounts.push(rec);created=true;}
 else {if(rec.source==='TallyPrime'){Object.assign(rec,meta);if(includeOpening){rec.opening_balance=ob.amount;rec.opening_side=ob.side;}}else{for(const [k,v] of Object.entries(meta)){if(v&&!rec[k])rec[k]=v;}}}
 return {record:rec,created};
}
function voucherAmount(entry){return parseMoney(entry?.amount)}
function voucherSide(entry){if(entry?.deemed)return String(entry.deemed).toLowerCase()==='yes'?'Dr':'Cr';const n=Number(String(entry?.amount||'').replace(/,/g,''));return n<0?'Dr':'Cr'}
function voucherKind(type){const t=String(type||'').toLowerCase();if(/sales/.test(t)&&!/(return|order|quotation|delivery note)/.test(t))return 'sale';if(/purchase/.test(t)&&!/(return|order|receipt note)/.test(t))return 'purchase';return ''}
function voucherPartyEntry(v){return v.entries.find(e=>String(e.isPartyLedger).toLowerCase()==='yes')||v.entries.find(e=>normalName(e.ledger)===normalName(v.party))||null}
function ensureImportedProduct(it){let p=state.products.find(x=>x.kind==='product'&&normalName(x.name)===normalName(it.item));if(!p){const id=push('products',{name:it.item,kind:'product',hsn:it.hsn||'',unit:it.unit||'Nos',gst_percent:parseMoney(it.gst)||0,rate:it.rate_value||0,purchase_rate:0,stock:0,serial_tracked:false,reorder_level:2,source:'TallyPrime',created_at:now()});p=row('products',id);}else{if(!p.hsn&&it.hsn)p.hsn=it.hsn;if(!p.unit&&it.unit)p.unit=it.unit;if(!p.source)p.source='TallyPrime'}return p}
function upsertImportedDocument(v,kind,companyName,oldImport,includeOpening){
 const isSale=kind==='sale',partyEntry=voucherPartyEntry(v),partyName=v.party||partyEntry?.ledger||'';if(!partyName)throw new Error('Party ledger could not be identified.');
 const partyLedger=pendingTally.ledgers.find(x=>normalName(x.name)===normalName(partyName));const minimal=partyLedger||{name:partyName,parent:isSale?'Sundry Debtors':'Sundry Creditors',isCustomer:isSale,isVendor:!isSale,nature:{type:isSale?'Current Asset':'Current Liability',normal:isSale?'Dr':'Cr'}};
 const ob=amountSide(minimal.opening||'',minimal.nature?.normal|| (isSale?'Dr':'Cr'));
 const master=upsertTallyParty(isSale?'customers':'vendors',minimal,ob,includeOpening);
 const partyId=master.id,docNo=String(v.number||v.reference||`${kind==='sale'?'T-SI':'T-PI'}-${Date.now()}`),table=isSale?'sales':'purchases';
 const total=voucherAmount(partyEntry)||Math.max(...v.entries.map(voucherAmount),0);
 const taxEntries=v.entries.filter(e=>/(\bcgst\b|\bsgst\b|\butgst\b|\bigst\b|\bgst\b)/i.test(e.ledger));
 const cgst=money(taxEntries.filter(e=>/cgst/i.test(e.ledger)).reduce((s,e)=>s+voucherAmount(e),0));
 const sgst=money(taxEntries.filter(e=>/sgst|utgst/i.test(e.ledger)).reduce((s,e)=>s+voucherAmount(e),0));
 const igst=money(taxEntries.filter(e=>/igst/i.test(e.ledger)).reduce((s,e)=>s+voucherAmount(e),0));
 let tax=money(taxEntries.reduce((s,e)=>s+voucherAmount(e),0));
 const otherLedgerLines=v.entries.filter(e=>normalName(e.ledger)!==normalName(partyName)&&!taxEntries.includes(e));
 const rawItems=v.items.map(it=>({source:it,product:ensureImportedProduct(it),qty:parseQuantity(it.qty),rate:it.rate_value||parseMoney(it.rate),amount:voucherAmount(it)})).filter(x=>x.qty>0);
 const lineSubtotal=money(rawItems.reduce((s,x)=>s+(x.amount||x.qty*x.rate),0));
 let serviceLines=[];
 if(!rawItems.length){
  const candidates=otherLedgerLines.filter(e=>{const nm=e.ledger.toLowerCase();return isSale?(voucherSide(e)==='Cr'&&/(sales|service|income)/.test(nm)):(voucherSide(e)==='Dr'&&/(purchase|expense|service|freight|repair)/.test(nm));});
  serviceLines=candidates.map(e=>({name:e.ledger,amount:voucherAmount(e)})).filter(x=>x.amount>0);
 }
 let subtotal=lineSubtotal||money(serviceLines.reduce((s,x)=>s+x.amount,0));
 if(!subtotal)subtotal=money(Math.max(0,total-tax));
 const otherAdjustment=money(total-subtotal-tax);
 if(!tax&&otherAdjustment>0&&String(v.isInvoice).toLowerCase()==='yes'){
  // Keep an unclassified difference separate instead of incorrectly labelling it GST.
 }
 const billType=tax>0?'GST':'Non-GST';const taxMode=igst>0?'INTER':(cgst>0||sgst>0?'INTRA':'UNKNOWN');
 const list=state[table],sourceKey=`${companyName||''}|${v.type}|${v.number}|${v.date}`;
 let doc=list.find(x=>x.source_tally_key===sourceKey);
 if(!doc){
  const used=list.some(x=>(isSale?x.invoice_no:x.bill_no)===docNo);
  const displayNo=used?`TALLY-${docNo}`:docNo;
  const id=nextId(table);
  if(isSale){doc={id,invoice_no:displayNo,source_voucher_no:docNo,bill_date:v.date,customer_id:partyId,customer_gstin:master.record.gstin||'',customer_state:master.record.state||'',bill_type:billType,place_of_supply_state:master.record.state||state.company.state||'',tax_mode:taxMode,subtotal,tax,cgst,sgst,igst,total:money(total||subtotal+tax),other_adjustment:otherAdjustment,received:0,balance:money(total||subtotal+tax),status:'Unpaid',notes:`Imported from TallyPrime · ${v.narration||''}`.trim(),source_tally_key:sourceKey,source_tally_type:v.type,source_tally_guid:v.guid||'',created_at:now()};state.sales.push(doc);}
  else{doc={id,bill_no:displayNo,source_voucher_no:docNo,vendor_invoice_no:v.reference||'',bill_date:v.date,vendor_id:partyId,vendor_gstin:master.record.gstin||'',vendor_state:master.record.state||'',bill_type:billType,place_of_supply_state:master.record.state||state.company.state||'',tax_mode:taxMode,subtotal,tax,cgst,sgst,igst,total:money(total||subtotal+tax),other_adjustment:otherAdjustment,paid:0,balance:money(total||subtotal+tax),status:'Unpaid',notes:`Imported from TallyPrime · ${v.narration||''}`.trim(),source_tally_key:sourceKey,source_tally_type:v.type,source_tally_guid:v.guid||'',created_at:now()};state.purchases.push(doc);}
  if(rawItems.length){for(const x of rawItems){const taxable=x.amount||money(x.qty*x.rate),gstRate=parseMoney(x.source.gst)||((rawItems.length===1&&subtotal>0)?money(tax/subtotal*100):0),lineTax=money(taxable*gstRate/100);const product=x.product;if(isSale){state.sale_items.push({sale_id:id,product_id:product.id,description:product.name,kind:'product',hsn:x.source.hsn||product.hsn||'',unit:x.source.unit||product.unit||'Nos',qty:x.qty,rate:x.rate,discount:0,gst_percent:gstRate,taxable,tax:lineTax,cgst:0,sgst:0,igst:0,amount:money(taxable+lineTax),serials:[],tally_batches:x.source.batches||[]});}else{state.purchase_items.push({purchase_id:id,product_id:product.id,description:product.name,kind:'product',hsn:x.source.hsn||product.hsn||'',unit:x.source.unit||product.unit||'Nos',qty:x.qty,rate:x.rate,discount:0,gst_percent:gstRate,taxable,tax:lineTax,cgst:0,sgst:0,igst:0,amount:money(taxable+lineTax),serials:[],tally_batches:x.source.batches||[]});}}
  }else{const label=serviceLines[0]?.name||v.narration||'Imported service / accounting voucher';const product=state.products.find(x=>x.kind==='service'&&normalName(x.name)===normalName(label))||row('products',push('products',{name:label,kind:'service',hsn:'',unit:'Nos',gst_percent:subtotal?money(tax/subtotal*100):0,rate:subtotal,purchase_rate:0,stock:0,serial_tracked:false,created_at:now(),source:'TallyPrime'}));const line={product_id:product.id,description:label,kind:'service',hsn:product.hsn||'',unit:'Nos',qty:1,rate:subtotal,discount:0,gst_percent:subtotal?money(tax/subtotal*100):0,taxable:subtotal,tax,cgst,sgst,igst,amount:money(subtotal+tax),serials:[]};if(isSale)state.sale_items.push({sale_id:id,...line});else state.purchase_items.push({purchase_id:id,...line});}
  if(!oldImport){for(const x of rawItems){const product=x.product;if(isSale){product.stock=money(Number(product.stock||0)-x.qty);push('stock_movements',{product_id:product.id,movement_date:v.date,movement_type:'Tally Sales',reference:docNo,qty_in:0,qty_out:x.qty,balance_after:product.stock,note:'Imported historic TallyPrime sales voucher.'});}else{const old=Number(product.stock||0);product.stock=money(old+x.qty);if(x.rate)product.purchase_rate=x.rate;push('stock_movements',{product_id:product.id,movement_date:v.date,movement_type:'Tally Purchase',reference:docNo,qty_in:x.qty,qty_out:0,balance_after:product.stock,note:'Imported historic TallyPrime purchase voucher.'});}}}
 }
 return {record:doc,sourceKey,partyName};
}
function commitTallyImport(options={}){
 if(!pendingTally)throw new Error('Choose and preview a Tally XML file first.');const before=captureRollback();
 try{
  const p=pendingTally,legacyMasters=options.masters===true;
  const doLedgers=options.accounts!==undefined?!!options.accounts:legacyMasters;
  const doParties=options.parties!==undefined?!!options.parties:legacyMasters;
  const doStocks=options.stock_items!==undefined?!!options.stock_items:legacyMasters;
  const doVouchers=!!options.vouchers;
  const includeOpening=options.opening_ledgers!==undefined?!!options.opening_ledgers:options.opening!==false;
  const includeStockOpening=options.opening_stock!==undefined?!!options.opening_stock:options.opening!==false;
  let groupsAdded=0,ledgerAdded=0,customersAdded=0,vendorsAdded=0,stockAdded=0,vouchersAdded=0,salesAdded=0,purchasesAdded=0,paymentsLinked=0,duplicates=0,updated=0,errors=[];
  const groupMap=new Map(p.groups.map(g=>[normalName(g.name),g]));
  if(doLedgers){
   for(const g of p.groups){const n=groupNatureResolved(g.parent||g.name,groupMap);const exist=state.account_groups.find(x=>normalName(x.name)===normalName(g.name));if(!exist){push('account_groups',{name:g.name,parent:g.parent,nature:g.isRevenue==='Yes'?(g.isDeemedPositive==='Yes'?'Expense':'Income'):n.type,normal_balance:g.isDeemedPositive==='Yes'?'Dr':'Cr',source:'TallyPrime'});groupsAdded++;}else if(exist.source==='TallyPrime'){exist.parent=g.parent;exist.normal_balance=g.isDeemedPositive==='Yes'?'Dr':'Cr';}}
  }
  if(doLedgers||doParties){
   for(const l of p.ledgers){l.nature=groupNatureResolved(l.parent,groupMap);const ob=amountSide(l.opening,l.nature.normal);const isParty=!!(l.isCustomer||l.isVendor);if(doLedgers||doParties&&isParty){const a=upsertTallyAccount(l,ob,includeOpening);if(a.created)ledgerAdded++;else updated++;}
    if(doParties&&l.isCustomer){const x=upsertTallyParty('customers',l,ob,includeOpening);if(x.created)customersAdded++;else updated++;}
    if(doParties&&l.isVendor){const x=upsertTallyParty('vendors',l,ob,includeOpening);if(x.created)vendorsAdded++;else updated++;}
   }
  }
  if(doStocks){
   for(const x of p.stocks){let product=state.products.find(y=>y.kind==='product'&&normalName(y.name)===normalName(x.name));if(product){if(!product.hsn&&x.hsn)product.hsn=x.hsn;if(!product.unit&&x.unit)product.unit=x.unit;duplicates++;continue;}const qty=parseQuantity(x.qty),rate=parseMoney(x.rate),value=parseMoney(x.value);const id=push('products',{name:x.name,kind:'product',unit:x.unit||'Nos',hsn:x.hsn||'',gst_percent:parseMoney(x.gst),purchase_rate:rate,rate:0,stock:includeStockOpening?qty:0,serial_tracked:false,reorder_level:2,source:'TallyPrime',created_at:now()});if(includeStockOpening&&qty)push('stock_movements',{product_id:id,movement_date:isoToday(),movement_type:'Opening Balance',reference:'TallyPrime XML',qty_in:qty,qty_out:0,balance_after:qty,note:`Imported TallyPrime opening stock value ${value}`});stockAdded++;}
  }
  if(doVouchers){
   const fromDate=String(options.voucher_from_date||''),toDate=String(options.voucher_to_date||''),selectedCats=Array.isArray(options.voucher_categories)?options.voucher_categories.map(x=>String(x).toLowerCase()):[];
   const eligible=p.vouchers.filter(v=>(!fromDate||v.date>=fromDate)&&(!toDate||v.date<=toDate)&&(!selectedCats.length||selectedCats.includes(tallyVoucherCategory(v,p))));
   // First pass: create actual AARTHA Sales and Purchase register records.
   for(const v of eligible){const kind=voucherKind(v.type);if(!kind)continue;const key=`${p.company||''}|${v.type}|${v.number}|${v.date}`,old=state.tally_imported_vouchers.find(x=>x.external_key===key);if(old&&(old.sale_id||old.purchase_id)) {duplicates++;continue;}try{const rec=upsertImportedDocument(v,kind,p.company||'',!!old,includeOpening);if(!old){const parsed=v.entries.map(e=>({ledger:e.ledger,side:voucherSide(e),amount:voucherAmount(e)})).filter(x=>x.ledger&&x.amount>0);const lines=parsed.map(x=>{const acc=state.accounts.find(a=>normalName(a.name)===normalName(x.ledger));return [x.ledger,acc?.type||'Other',x.side==='Dr'?x.amount:0,x.side==='Cr'?x.amount:0]});let jid=0;if(lines.length>=2){const dr=money(lines.reduce((a,x)=>a+x[2],0)),cr=money(lines.reduce((a,x)=>a+x[3],0));if(Math.abs(dr-cr)<=.02&&dr>0)jid=journal(v.date,`TALLY-${v.type}-${v.number}`,`${v.type} ${v.number} imported from TallyPrime · ${v.narration}`,lines);else errors.push(`${v.type} ${v.number}: invoice imported to Sales/Purchase register, but the source ledger lines did not balance as parsed.`)}push('tally_imported_vouchers',{external_key:key,source_company:p.company||'',voucher_type:v.type,voucher_number:v.number,voucher_date:v.date,party:v.party,narration:v.narration,journal_entry_id:jid,sale_id:kind==='sale'?rec.record.id:null,purchase_id:kind==='purchase'?rec.record.id:null,inventory_lines:v.items,created_at:now()});}else{old.sale_id=kind==='sale'?rec.record.id:null;old.purchase_id=kind==='purchase'?rec.record.id:null;old.migrated_to_register=true;updated++;}if(kind==='sale')salesAdded++;else purchasesAdded++;}catch(e){errors.push(`${v.type} ${v.number}: ${e.message}`)}}
   // Second pass: import remaining balanced vouchers once and link receipt/payment allocations where possible.
   for(const v of eligible){const kind=voucherKind(v.type);if(kind)continue;const key=`${p.company||''}|${v.type}|${v.number}|${v.date}`;let old=state.tally_imported_vouchers.find(x=>x.external_key===key);let journalId=old?.journal_entry_id||0;
    const isReceipt=/receipt/i.test(v.type),isPayment=/payment/i.test(v.type),partyEnt=voucherPartyEntry(v);
    if((isReceipt||isPayment)&&partyEnt){const partyName=v.party||partyEnt.ledger,partyList=isReceipt?state.customers:state.vendors,party=partyList.find(x=>normalName(x.name)===normalName(partyName));const allocations=partyEnt.billAllocations||[];for(const al of allocations){const bill=String(al.name||'').trim();if(!bill||!/agst ref/i.test(al.type||''))continue;const doc=isReceipt?state.sales.find(x=>normalName(x.invoice_no)===normalName(bill)||normalName(x.source_voucher_no)===normalName(bill)):state.purchases.find(x=>normalName(x.bill_no)===normalName(bill)||normalName(x.source_voucher_no)===normalName(bill));if(!doc||party&&((isReceipt&&doc.customer_id!==party.id)||(!isReceipt&&doc.vendor_id!==party.id)))continue;const amount=Math.min(voucherAmount(al),Number(doc.balance||0));if(amount<=0)continue;const counterpart=v.entries.find(e=>e!==partyEnt);const accountName=counterpart?.ledger||'Tally Cash/Bank';push('payments',{context_type:isReceipt?'sale':'purchase',context_id:doc.id,pay_date:v.date,method:'Imported from TallyPrime',account_name:accountName,amount,reference:v.number||bill,source_tally_key:key});if(isReceipt){doc.received=money(Number(doc.received||0)+amount);doc.balance=money(Math.max(0,doc.total-doc.received));}else{doc.paid=money(Number(doc.paid||0)+amount);doc.balance=money(Math.max(0,doc.total-doc.paid));}doc.status=doc.balance<=.009?'Paid':(isReceipt?doc.received:doc.paid)>0?'Part-paid':'Unpaid';paymentsLinked++;}}
    if(!old){const parsed=v.entries.map(e=>({ledger:e.ledger,side:voucherSide(e),amount:voucherAmount(e)})).filter(x=>x.ledger&&x.amount>0);const dr=money(parsed.filter(x=>x.side==='Dr').reduce((s,x)=>s+x.amount,0)),cr=money(parsed.filter(x=>x.side==='Cr').reduce((s,x)=>s+x.amount,0));if(parsed.length>=2&&Math.abs(dr-cr)<=.02&&dr>0){const lines=parsed.map(x=>{let a=state.accounts.find(y=>normalName(y.name)===normalName(x.ledger));if(!a){const pLedger=p.ledgers.find(y=>normalName(y.name)===normalName(x.ledger));const nature=pLedger?.nature||groupNature(pLedger?.parent||'');a=push('accounts',{name:x.ledger,type:nature.type,group_name:pLedger?.parent||'Suspense A/c',normal_balance:nature.normal,opening_balance:0,opening_side:nature.normal,is_system:false,source:'TallyPrime voucher'});}return [x.ledger,a.type,x.side==='Dr'?x.amount:0,x.side==='Cr'?x.amount:0]});journalId=journal(v.date,`TALLY-${v.type}-${v.number}`,`${v.type} ${v.number} imported from TallyPrime · ${v.narration}`,lines);vouchersAdded++;}else errors.push(`${v.type} ${v.number}: ledger postings are incomplete or unbalanced; voucher journal was skipped.`);push('tally_imported_vouchers',{external_key:key,source_company:p.company||'',voucher_type:v.type,voucher_number:v.number,voucher_date:v.date,party:v.party,narration:v.narration,journal_entry_id:journalId,inventory_lines:[],created_at:now()});}else if(!old.journal_entry_id&&journalId===0){old.migration_pending_journal=true;}
   }
  }
  push('tally_import_log',{file_name:p.fileName,source_company:p.company||'',groups_added:groupsAdded,ledgers_added:ledgerAdded,customers_added:customersAdded,vendors_added:vendorsAdded,stock_items_added:stockAdded,vouchers_added:vouchersAdded,sales_added:salesAdded,purchases_added:purchasesAdded,payments_linked:paymentsLinked,duplicates,updated,errors,imported_at:now()});pendingTally=null;return {groupsAdded,ledgerAdded,customersAdded,vendorsAdded,stockAdded,vouchersAdded,salesAdded,purchasesAdded,paymentsLinked,duplicates,updated,errors};
 }catch(e){restoreRollback(before);throw e}
}
function tallySignedBalance(amount,side){const n=money(amount);return n?(side==='Dr'?-n:n).toFixed(2):'0.00'}
function exportTallyMasters(){
 const company=state.company?.name||'AARTHA Company',messages=[];
 const standardGroups=new Set(defaultGroups.map(x=>x.name.toLowerCase()));
 for(const g of state.account_groups.filter(x=>!standardGroups.has(String(x.name||'').toLowerCase()))){
  if(!g.name)continue;
  messages.push(`<TALLYMESSAGE xmlns:UDF="TallyUDF"><GROUP NAME="${xmlEscape(g.name)}" ACTION="Create"><NAME>${xmlEscape(g.name)}</NAME><PARENT>${xmlEscape(g.parent||'Primary')}</PARENT></GROUP></TALLYMESSAGE>`)
 }
 const partyNames=new Set();
 const usedUnits=[...new Set(state.products.filter(x=>x.kind==='product').map(x=>String(x.unit||'Nos').trim()).filter(Boolean))];
 const standardUnits=new Set(['nos','no','pcs','pc','kg','kgs','g','gm','mtr','m','ltr','l','box','set','dozen','dz','sqft','sq ft']);
 for(const u of usedUnits.filter(x=>!standardUnits.has(x.toLowerCase()))){messages.push(`<TALLYMESSAGE xmlns:UDF="TallyUDF"><UNIT NAME="${xmlEscape(u)}" ACTION="Create"><NAME>${xmlEscape(u)}</NAME><ISSIMPLEUNIT>Yes</ISSIMPLEUNIT><ORIGINALNAME>${xmlEscape(u)}</ORIGINALNAME><DECIMALPLACES>2</DECIMALPLACES></UNIT></TALLYMESSAGE>`)}
 for(const t of ['customers','vendors'])for(const p of state[t]){
  const parent=t==='customers'?'Sundry Debtors':'Sundry Creditors';partyNames.add(p.name.toLowerCase());
  const ob=tallySignedBalance(p.opening_balance||0,p.opening_side||'Dr');
  messages.push(`<TALLYMESSAGE xmlns:UDF="TallyUDF"><LEDGER NAME="${xmlEscape(p.name)}" ACTION="Create"><NAME>${xmlEscape(p.name)}</NAME><PARENT>${parent}</PARENT><MAILINGNAME.LIST TYPE="String"><MAILINGNAME>${xmlEscape(p.name)}</MAILINGNAME></MAILINGNAME.LIST><PARTYGSTIN>${xmlEscape(p.gstin||'')}</PARTYGSTIN><LEDGERPHONE>${xmlEscape(p.phone||'')}</LEDGERPHONE><EMAIL>${xmlEscape(p.email||'')}</EMAIL><ADDRESS.LIST TYPE="String"><ADDRESS>${xmlEscape(p.address||'')}</ADDRESS></ADDRESS.LIST><COUNTRYNAME>India</COUNTRYNAME><LEDSTATENAME>${xmlEscape(p.state||'')}</LEDSTATENAME><OPENINGBALANCE>${ob}</OPENINGBALANCE></LEDGER></TALLYMESSAGE>`)
 }
 for(const a of state.accounts){
  if(partyNames.has(String(a.name||'').toLowerCase()))continue;
  const parent=a.group_name||({'Bank':'Bank Accounts','Cash':'Cash-in-Hand','Current Asset':'Current Assets','Current Liability':'Current Liabilities','Income':'Sales Accounts','Expense':'Indirect Expenses','Capital':'Capital Account','Liability':'Loans (Liability)','Fixed Asset':'Fixed Assets'}[a.type]||'Suspense A/c');
  const ob=tallySignedBalance(a.opening_balance||0,a.opening_side||a.normal_balance||'Dr');
  messages.push(`<TALLYMESSAGE xmlns:UDF="TallyUDF"><LEDGER NAME="${xmlEscape(a.name)}" ACTION="Create"><NAME>${xmlEscape(a.name)}</NAME><PARENT>${xmlEscape(parent)}</PARENT><OPENINGBALANCE>${ob}</OPENINGBALANCE></LEDGER></TALLYMESSAGE>`)
 }
 for(const p of state.products.filter(x=>x.kind==='product')){
  const qty=Number(p.stock||0),unit=p.unit||'Nos';
  const opening=qty>0?`<OPENINGBALANCE>${qty} ${xmlEscape(unit)}</OPENINGBALANCE><OPENINGRATE>${money(p.purchase_rate||0).toFixed(2)}</OPENINGRATE><OPENINGVALUE>${money(qty*Number(p.purchase_rate||0)).toFixed(2)}</OPENINGVALUE>`:'';
  messages.push(`<TALLYMESSAGE xmlns:UDF="TallyUDF"><STOCKITEM NAME="${xmlEscape(p.name)}" ACTION="Create"><NAME>${xmlEscape(p.name)}</NAME><PARENT>Primary</PARENT><BASEUNITS>${xmlEscape(unit)}</BASEUNITS><HSNCODE>${xmlEscape(p.hsn||'')}</HSNCODE>${opening}<GSTDETAILS.LIST><GSTDETAILS><TAXABILITY>Taxable</TAXABILITY><STATEWISEDETAILS.LIST><STATEWISEDETAILS><STATENAME>Any</STATENAME><RATEDETAILS.LIST><RATEDETAILS><GSTRATEDUTYHEAD>Integrated Tax</GSTRATEDUTYHEAD><GSTRATE>${Number(p.gst_percent||0)}</GSTRATE></RATEDETAILS></RATEDETAILS.LIST></STATEWISEDETAILS></STATEWISEDETAILS.LIST></GSTDETAILS></GSTDETAILS.LIST></STOCKITEM></TALLYMESSAGE>`)
 }
 const xml=`<?xml version="1.0" encoding="UTF-8"?><ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA><REQUESTDESC><REPORTNAME>All Masters</REPORTNAME><STATICVARIABLES><SVCURRENTCOMPANY>${xmlEscape(company)}</SVCURRENTCOMPANY></STATICVARIABLES></REQUESTDESC><REQUESTDATA>${messages.join('')}</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`;
 download(`AARTHA_TallyPrime_Masters_${isoToday()}.xml`,new Blob([xml],{type:'application/xml;charset=utf-8'}));
 return {groups:state.account_groups.filter(x=>!standardGroups.has(String(x.name||'').toLowerCase())).length,ledgers:state.accounts.length+state.customers.length+state.vendors.length,units:usedUnits.filter(x=>!standardUnits.has(x.toLowerCase())).length,stockItems:state.products.filter(x=>x.kind==='product').length};
}
function exportTallyVouchers(){
 const company=state.company?.name||'AARTHA Company',messages=[];
 const moneyXml=n=>Number(n||0).toFixed(2),dt=d=>String(d||isoToday()).replace(/-/g,''),qty=(n,u)=>`${Number(n||0)} ${xmlEscape(u||'Nos')}`;
 const ledger=(name,amount,debit,party=false,billName='',billType='New Ref')=>`<LEDGERENTRIES.LIST><LEDGERNAME>${xmlEscape(name)}</LEDGERNAME><ISDEEMEDPOSITIVE>${debit?'Yes':'No'}</ISDEEMEDPOSITIVE>${party?'<ISPARTYLEDGER>Yes</ISPARTYLEDGER><ISLASTDEEMEDPOSITIVE>Yes</ISLASTDEEMEDPOSITIVE>':''}<AMOUNT>${debit?'-':''}${moneyXml(amount)}</AMOUNT>${party?`<BILLALLOCATIONS.LIST><NAME>${xmlEscape(billName)}</NAME><BILLTYPE>${billType}</BILLTYPE><AMOUNT>${debit?'-':''}${moneyXml(amount)}</AMOUNT></BILLALLOCATIONS.LIST>`:''}</LEDGERENTRIES.LIST>`;
 for(const s of state.sales){
  const party=row('customers',s.customer_id)?.name||'Customer';const items=state.sale_items.filter(x=>x.sale_id===s.id);
  const goods=items.filter(x=>x.kind==='product'),services=items.filter(x=>x.kind==='service');
  let lines=ledger(party,s.total,true,true,s.invoice_no,'New Ref');
  for(const x of services)lines+=ledger('Service Income',x.taxable,false);
  for(const [name,val] of [['Output CGST',s.cgst],['Output SGST',s.sgst],['Output IGST',s.igst]])if(val)lines+=ledger(name,val,false);
  let inv='';for(const x of goods){const rate=Number(x.qty)?Number(x.rate):0;inv+=`<ALLINVENTORYENTRIES.LIST><STOCKITEMNAME>${xmlEscape(x.description)}</STOCKITEMNAME><ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE><RATE>${moneyXml(rate)}/${xmlEscape(x.unit||'Nos')}</RATE><AMOUNT>${moneyXml(x.taxable)}</AMOUNT><ACTUALQTY>${qty(x.qty,x.unit)}</ACTUALQTY><BILLEDQTY>${qty(x.qty,x.unit)}</BILLEDQTY><ACCOUNTINGALLOCATIONS.LIST><LEDGERNAME>Sales</LEDGERNAME><ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE><AMOUNT>${moneyXml(x.taxable)}</AMOUNT></ACCOUNTINGALLOCATIONS.LIST></ALLINVENTORYENTRIES.LIST>`}
  messages.push(`<TALLYMESSAGE><VOUCHER VCHTYPE="Sales" ACTION="Create" OBJVIEW="Invoice Voucher View"><DATE>${dt(s.bill_date)}</DATE><VOUCHERTYPENAME>Sales</VOUCHERTYPENAME><VOUCHERNUMBER>${xmlEscape(s.invoice_no)}</VOUCHERNUMBER><PERSISTEDVIEW>Invoice Voucher View</PERSISTEDVIEW><ISINVOICE>Yes</ISINVOICE><OBJVIEW>Invoice Voucher View</OBJVIEW><NARRATION>${xmlEscape(s.notes||'AARTHA sales invoice')}</NARRATION>${lines}${inv}</VOUCHER></TALLYMESSAGE>`)
 }
 for(const p of state.purchases){
  const party=row('vendors',p.vendor_id)?.name||'Vendor';const items=state.purchase_items.filter(x=>x.purchase_id===p.id);
  const goods=items.filter(x=>x.kind==='product'),services=items.filter(x=>x.kind==='service');
  let lines=ledger(party,p.total,false,true,p.vendor_invoice_no||p.bill_no,'New Ref');
  for(const x of services)lines+=ledger('Purchase / Service Expense',x.taxable,true);
  for(const [name,val] of [['Input CGST',p.cgst],['Input SGST',p.sgst],['Input IGST',p.igst]])if(val)lines+=ledger(name,val,true);
  let inv='';for(const x of goods){const rate=Number(x.qty)?Number(x.rate):0;inv+=`<ALLINVENTORYENTRIES.LIST><STOCKITEMNAME>${xmlEscape(x.description)}</STOCKITEMNAME><ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><RATE>${moneyXml(rate)}/${xmlEscape(x.unit||'Nos')}</RATE><AMOUNT>-${moneyXml(x.taxable)}</AMOUNT><ACTUALQTY>${qty(x.qty,x.unit)}</ACTUALQTY><BILLEDQTY>${qty(x.qty,x.unit)}</BILLEDQTY><ACCOUNTINGALLOCATIONS.LIST><LEDGERNAME>Purchase / Service Expense</LEDGERNAME><ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><AMOUNT>-${moneyXml(x.taxable)}</AMOUNT></ACCOUNTINGALLOCATIONS.LIST></ALLINVENTORYENTRIES.LIST>`}
  messages.push(`<TALLYMESSAGE><VOUCHER VCHTYPE="Purchase" ACTION="Create" OBJVIEW="Invoice Voucher View"><DATE>${dt(p.bill_date)}</DATE><VOUCHERTYPENAME>Purchase</VOUCHERTYPENAME><VOUCHERNUMBER>${xmlEscape(p.bill_no)}</VOUCHERNUMBER><PERSISTEDVIEW>Invoice Voucher View</PERSISTEDVIEW><ISINVOICE>Yes</ISINVOICE><OBJVIEW>Invoice Voucher View</OBJVIEW><NARRATION>${xmlEscape(p.notes||'AARTHA purchase bill')}</NARRATION>${lines}${inv}</VOUCHER></TALLYMESSAGE>`)
 }
 for(const p of state.payments){
  const sale=p.context_type==='sale',r=(sale?state.sales:state.purchases).find(x=>x.id===p.context_id);if(!r)continue;
  const party=row(sale?'customers':'vendors',sale?r.customer_id:r.vendor_id)?.name||'Party',amt=Number(p.amount||0),bank=p.account_name||'Bank - Main';
  let lines=sale?ledger(bank,amt,true)+ledger(party,amt,false,true,r.invoice_no||'', 'Agst Ref'):ledger(party,amt,true,true,r.vendor_invoice_no||r.bill_no||'','Agst Ref')+ledger(bank,amt,false);
  messages.push(`<TALLYMESSAGE><VOUCHER VCHTYPE="${sale?'Receipt':'Payment'}" ACTION="Create" OBJVIEW="Accounting Voucher View"><DATE>${dt(p.pay_date)}</DATE><VOUCHERTYPENAME>${sale?'Receipt':'Payment'}</VOUCHERTYPENAME><VOUCHERNUMBER>${xmlEscape(p.reference||`${sale?'RC':'PY'}-${p.id}`)}</VOUCHERNUMBER><PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW><ISINVOICE>No</ISINVOICE><NARRATION>${xmlEscape(`${p.method||''} against ${sale?r.invoice_no:r.bill_no}`)}</NARRATION>${lines}</VOUCHER></TALLYMESSAGE>`)
 }
 const xml=`<?xml version="1.0" encoding="UTF-8"?><ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Import</TALLYREQUEST><TYPE>Data</TYPE><ID>Vouchers</ID></HEADER><BODY><DESC></DESC><DATA>${messages.join('')}</DATA></BODY></ENVELOPE>`;
 download(`AARTHA_TallyPrime_Vouchers_${isoToday()}.xml`,new Blob([xml],{type:'application/xml;charset=utf-8'}));return {vouchers:messages.length};
}
function ledgerTrialBalance(){
 const totals=new Map();
 for(const l of state.journal_lines||[]){const k=Number(l.account_id);let t=totals.get(k);if(!t){t={d:0,c:0};totals.set(k,t)}t.d+=Number(l.debit||0);t.c+=Number(l.credit||0)}
 return state.accounts.map(a=>{const t=totals.get(Number(a.id))||{d:0,c:0};const deb=money(Number(a.opening_side==='Dr'?a.opening_balance:0)+t.d),cred=money(Number(a.opening_side==='Cr'?a.opening_balance:0)+t.c);return {...a,debit:deb,credit:cred,net:money(deb-cred)}});
}
function gstSummary(){
 const entries=[],customerNames=new Map(),vendorNames=new Map(),saleItems=new Map(),purchaseItems=new Map();
 for(const c of state.customers||[]){const k=Number(c.id);if(!customerNames.has(k))customerNames.set(k,c.name)}
 for(const c of state.vendors||[]){const k=Number(c.id);if(!vendorNames.has(k))vendorNames.set(k,c.name)}
 for(const i of state.sale_items||[]){const k=i.sale_id;let arr=saleItems.get(k);if(!arr){arr=[];saleItems.set(k,arr)}arr.push(i)}
 for(const i of state.purchase_items||[]){const k=i.purchase_id;let arr=purchaseItems.get(k);if(!arr){arr=[];purchaseItems.set(k,arr)}arr.push(i)}
 for(const [kind,docs] of [['Outward',state.sales],['Inward',state.purchases]]){
  const names=kind==='Outward'?customerNames:vendorNames,itemsMap=kind==='Outward'?saleItems:purchaseItems;
  for(const x of docs||[]){
   if(x.bill_type!=='GST'||x.status==='Cancelled')continue;
   const items=itemsMap.get(x.id)||[];
   entries.push({kind,date:x.bill_date,reference:x.invoice_no||x.bill_no,party:(kind==='Outward'?names.get(Number(x.customer_id)):names.get(Number(x.vendor_id))),taxable:x.subtotal,cgst:x.cgst||0,sgst:x.sgst||0,igst:x.igst||0,total:x.tax||0,mode:x.tax_mode||'',rateBreakup:items.map(i=>({rate:i.gst_percent,taxable:i.taxable,cgst:i.cgst||0,sgst:i.sgst||0,igst:i.igst||0,hsn:i.hsn}))});
  }
 }
 return entries;
}
async function hashPassword(password,salt){const enc=new TextEncoder(),s=salt||[...crypto.getRandomValues(new Uint8Array(16))].map(x=>x.toString(16).padStart(2,'0')).join('');if(!crypto?.subtle)throw new Error('Secure password hashing is unavailable in this AARTHA context.');const keymat=await crypto.subtle.importKey('raw',enc.encode(password),'PBKDF2',false,['deriveBits']);const bits=await crypto.subtle.deriveBits({name:'PBKDF2',salt:Uint8Array.from(s.match(/.{2}/g).map(x=>parseInt(x,16))),iterations:210000,hash:'SHA-256'},keymat,256);return {digest:[...new Uint8Array(bits)].map(x=>x.toString(16).padStart(2,'0')).join(''),salt:s}}
async function checkPassword(pw,u){if(cloudRequested()&&cloudModeActive&&cloudSession){try{await cloudHttp('/auth/verify',{method:'POST',body:{password:String(pw||'')}});return true}catch(e){if(e.status===403)return false;throw e}}const x=await hashPassword(pw,u.salt);return x.digest===u.password_hash}
function investmentAccruedInterest(inv,asOf=isoToday()){
 if(inv.investment_type!=='Money Lent at Interest')return 0;
 const rate=Number(inv.annual_interest_rate||0);if(rate<=0)return 0;
 const events=(state.investment_flows||[]).filter(f=>f.investment_id===inv.id&&f.flow_type==='Principal Repaid').sort((a,b)=>String(a.flow_date).localeCompare(String(b.flow_date)));
 let principal=Number(inv.amount||0),last=String(inv.date_made||asOf),gross=0;
 for(const ev of events){if(ev.flow_date>asOf)continue;const days=Math.max(0,(Date.parse(ev.flow_date+'T00:00:00Z')-Date.parse(last+'T00:00:00Z'))/86400000);gross+=principal*rate/100*days/365;principal=Math.max(0,principal-Number(ev.amount||0));last=ev.flow_date}
 const days=Math.max(0,(Date.parse(asOf+'T00:00:00Z')-Date.parse(last+'T00:00:00Z'))/86400000);gross+=principal*rate/100*days/365;
 const paid=(state.investment_flows||[]).filter(f=>f.investment_id===inv.id&&f.flow_type==='Interest Received'&&f.flow_date<=asOf).reduce((a,f)=>a+Number(f.amount||0),0);
 return money(Math.max(0,gross-paid));
}
function metrics(){
 const month=isoToday().slice(0,7);let salesMonth=0,purchasesMonth=0,receivables=0,payables=0,lowStock=0,openTasks=0,activeLoans=0;
 for(const x of state.sales||[]){if(x.bill_date?.slice(0,7)===month)salesMonth+=Number(x.total||0);receivables+=Number(x.balance||0)}
 for(const x of state.purchases||[]){if(x.bill_date?.slice(0,7)===month)purchasesMonth+=Number(x.total||0);payables+=Number(x.balance||0)}
 for(const x of state.customers||[])receivables+=x.opening_side==='Dr'?Number(x.opening_balance||0):-Number(x.opening_balance||0);
 for(const x of state.vendors||[])payables+=x.opening_side==='Cr'?Number(x.opening_balance||0):-Number(x.opening_balance||0);
 for(const x of state.products||[])if(x.kind==='product'&&Number(x.stock)<=Number(x.reorder_level))lowStock++;
 let cashbank=0;
 const accountTypes=new Map();
 for(const a of state.accounts||[]){const k=Number(a.id);if(!accountTypes.has(k))accountTypes.set(k,a)}
 for(const l of state.journal_lines||[]){const a=accountTypes.get(Number(l.account_id));if(a&&['Cash','Bank'].includes(a.type))cashbank+=a.normal_balance==='Dr'?Number(l.debit)-Number(l.credit):Number(l.credit)-Number(l.debit)}
 for(const x of state.tasks||[])if(x.status!=='Done')openTasks++;
 for(const x of state.loans||[])if(x.status==='Active')activeLoans++;
 return {sales_month:money(salesMonth),purchases_month:money(purchasesMonth),receivables:money(receivables),payables:money(payables),low_stock:lowStock,cash_bank:money(cashbank),sales_count:state.sales.length,purchase_count:state.purchases.length,open_tasks:openTasks,active_loans:activeLoans};
}
function userMetrics(){
 const all=metrics(),can=m=>userCanAccess(sessionUser,m,'view');
 return {
  ...all,
  sales_month:can('sales')?all.sales_month:0,
  purchases_month:can('purchases')?all.purchases_month:0,
  receivables:can('sales')?all.receivables:0,
  payables:can('purchases')?all.payables:0,
  low_stock:can('inventory')?all.low_stock:0,
  cash_bank:can('accounts')?all.cash_bank:0,
  sales_count:can('sales')?all.sales_count:0,
  purchase_count:can('purchases')?all.purchase_count:0,
  open_tasks:can('tasks')?all.open_tasks:0,
  active_loans:can('loans')?all.active_loans:0
 };
}
function bootData(){
 const data={};tables.forEach(t=>data[t]=state[t]||[]);
 const customerNames=new Map(),vendorNames=new Map(),productNames=new Map();
 for(const c of state.customers||[]){const k=Number(c.id);if(!customerNames.has(k))customerNames.set(k,c.name)}
 for(const v of state.vendors||[]){const k=Number(v.id);if(!vendorNames.has(k))vendorNames.set(k,v.name)}
 for(const p of state.products||[]){const k=Number(p.id);if(!productNames.has(k))productNames.set(k,p.name)}
 data.recent_sales=state.sales.slice(-7).reverse().map(x=>({...x,customer:customerNames.get(Number(x.customer_id))||''}));
 data.recent_purchases=state.purchases.slice(-7).reverse().map(x=>({...x,vendor:vendorNames.get(Number(x.vendor_id))||''}));
 const accountTotals=new Map();
 for(const l of state.journal_lines||[]){const k=Number(l.account_id);let t=accountTotals.get(k);if(!t){t={debit:0,credit:0};accountTotals.set(k,t)}t.debit+=Number(l.debit||0);t.credit+=Number(l.credit||0)}
 data.accounts=state.accounts.map(a=>{const t=accountTotals.get(Number(a.id))||{debit:0,credit:0};return {...a,debit:t.debit,credit:t.credit,closing_balance:money((a.opening_side==='Dr'?Number(a.opening_balance||0):-Number(a.opening_balance||0))+t.debit-t.credit)}});
 data.serials=state.serials.slice().reverse().map(s=>({...s,product:productNames.get(Number(s.product_id))||''}));
 data.payments=state.payments.slice().reverse();
 data.users=state.users.map(({password_hash,salt,...x})=>x);
 data.journal_entries=state.journal_entries.slice().reverse();
 data.loan_payments=state.loan_payments.slice(-300).reverse();
 data.investment_flows=state.investment_flows.slice().reverse();
 return data;
}
async function createLoan(d){const principal=money(d.principal),rate=Number(d.annual_rate||0),months=Number(d.tenure_months||0),start=d.start_date||isoToday();if(principal<=0||months<=0)throw new Error('Enter principal and tenure.');const r=rate/1200,emi=money(d.emi_amount||(r?principal*r*Math.pow(1+r,months)/(Math.pow(1+r,months)-1):principal/months));if(r&&emi<=money(principal*r))throw new Error('EMI must exceed first month interest.');const id=push('loans',{loan_name:d.loan_name||'Loan',lender:d.lender||'',principal,annual_rate:rate,tenure_months:months,start_date:start,emi_amount:emi,outstanding:principal,next_due_date:start,status:'Active',created_at:now()});let bal=principal;for(let i=1;i<=months;i++){const due=new Date(start+'T12:00:00');due.setMonth(due.getMonth()+i-1);const interest=money(bal*r),princ=money(i===months?bal:Math.min(bal,Math.max(0,emi-interest)));push('loan_schedule',{loan_id:id,installment_no:i,due_date:due.toISOString().slice(0,10),emi_amount:money(princ+interest),principal_due:princ,interest_due:interest,principal_paid:0,interest_paid:0,status:'Pending'});bal=money(Math.max(0,bal-princ))}journal(start,`LOAN-${id}`,`Loan funds received: ${d.loan_name||'Loan'}`,[[d.receiving_account||'Bank - Main','Bank',principal,0],['Loan Payable','Liability',0,principal]]);return {id,emi_amount:emi,next_due_date:start,outstanding:principal}}
function createSimple(table,d){const dt=d.date||isoToday();if(table==='quotations'){if(!d.items?.length)throw new Error('Add at least one quotation item.');let sub=0,tax=0;d.items.forEach(x=>{const b=money(Number(x.qty)*Number(x.rate)),t=money(b*Number(x.gst_percent||0)/100);sub+=b;tax+=t});const id=push('quotations',{quote_no:d.quote_no||`QT-${String(nextId('quotations')).padStart(5,'0')}`,quote_date:dt,valid_until:d.valid_until||'',customer_id:d.customer_id||null,customer_name:d.customer_name||'',subtotal:money(sub),tax:money(tax),total:money(sub+tax),status:d.status||'Draft',notes:d.notes||'',created_at:now()});return {id,quote_no:row('quotations',id).quote_no,total:money(sub+tax)}}
if(table==='expenses'){const amount=money(d.amount),paid=money(d.paid??d.amount);if(amount<=0||paid>amount)throw new Error('Check expense amount and paid amount.');const id=push('expenses',{expense_date:dt,category:d.category||'General',description:d.description||'',vendor_name:d.vendor_name||'',amount,paid,payment_method:d.method||'Bank Transfer',account_name:d.account||'Bank - Main',reference:d.reference||'',created_at:now()});if(paid)journal(dt,`EXP-${id}`,d.description||d.category,[[d.category||'General','Expense',paid,0],[d.account||'Bank - Main','Bank',0,paid]]);if(amount>paid)journal(dt,`EXP-${id}`,'Unpaid expense',[ [d.category||'General','Expense',amount-paid,0],['Accounts Payable','Current Liability',0,amount-paid] ]);return {id}}
if(table==='investments'){
 const amount=money(d.amount);if(amount<=0)throw new Error('Enter an amount greater than zero.');
 const dir=d.direction||'Outgoing',type=d.investment_type||'Other',isLending=type==='Money Lent at Interest';
 if(isLending&&dir==='Capital Received')throw new Error('Money lent at interest must be recorded as an outgoing investment.');
 if(isLending&&!String(d.counterparty||'').trim())throw new Error('Enter the borrower name.');
 if(isLending&&Number(d.annual_interest_rate||0)<0)throw new Error('Interest rate cannot be negative.');
 const id=push('investments',{investment_name:d.investment_name||'Investment',investment_type:type,direction:dir,project_name:d.project_name||'',counterparty:d.counterparty||'',counterparty_phone:d.counterparty_phone||'',asset_reference:d.asset_reference||'',quantity:money(d.quantity||0),unit:d.unit||'',purchase_price:money(d.purchase_price||0),amount,date_made:d.date_made||dt,maturity_date:d.maturity_date||'',next_due_date:d.next_due_date||'',annual_interest_rate:money(d.annual_interest_rate||0),interest_method:d.interest_method||'Simple daily',principal_outstanding:isLending?amount:0,current_value:money(d.current_value||amount),remaining_cost_basis:amount,realised_gain_loss:0,expected_return:money(d.expected_return),actual_return:0,status:'Active',notes:d.notes||'',created_at:now()});
 const acc=d.account||'Bank - Main';
 if(dir==='Capital Received')journal(dt,`INV-${id}`,'Capital received',[[acc,'Bank',amount,0],['Investor Capital','Capital',0,amount]]);
 else if(isLending)journal(dt,`LEND-${id}`,'Money lent to '+d.counterparty,[['Loans & Advances (Asset)','Current Asset',amount,0],[acc,'Bank',0,amount]]);
 else journal(dt,`INV-${id}`,'Investment made',[['Investments','Asset',amount,0],[acc,'Bank',0,amount]]);
 push('investment_flows',{investment_id:id,flow_date:d.date_made||dt,flow_type:dir==='Capital Received'?'Capital Received':isLending?'Amount Lent':'Invested',amount,account_name:acc,reference:d.asset_reference||''});return {id};
}
if(table==='employees')return {id:push('employees',{name:d.name,phone:d.phone||'',role:d.role||'',salary:money(d.salary),joining_date:d.joining_date||dt,active:1})};
if(table==='attendance'){const eid=Number(d.employee_id);let old=state.attendance.find(x=>x.employee_id===eid&&x.attendance_date===dt);if(old){old.status=d.status||'Present';/* The monthly grid sends only a status: keep times and notes it does not send. */for(const k of ['check_in','check_out','notes'])if(d[k]!==undefined)old[k]=d[k]||'';return {ok:true}}push('attendance',{employee_id:eid,attendance_date:dt,status:d.status||'Present',check_in:d.check_in||'',check_out:d.check_out||'',notes:d.notes||''});return {ok:true}}
if(table==='tasks'){const employee=row('employees',Number(d.employee_id||0));return {id:push('tasks',{title:d.title,assigned_to:employee?.name||d.assigned_to||'',employee_id:employee?.id||null,due_date:d.due_date||'',priority:d.priority||'Normal',status:d.status||'Open',notes:d.notes||'',created_at:now()})};}
if(table==='policies')return {id:push('policies',{policy_type:d.policy_type||'Insurance',policy_name:d.policy_name,insurer:d.insurer||'',policy_no:d.policy_no||'',covered_person:d.covered_person||'',sum_insured:money(d.sum_insured),premium:money(d.premium),start_date:d.start_date||'',renewal_date:d.renewal_date||'',status:d.status||'Active',notes:d.notes||''})};
if(table==='service_jobs'){
 const jno=d.job_no||`JOB-${String(nextId('service_jobs')).padStart(5,'0')}`;
 const customerName=String(d.customer_name||'').trim(),customerPhone=String(d.customer_phone||'').trim();
 const phoneDigits=customerPhone.replace(/\D/g,'');
 const normalizedPhone=phoneDigits.length===12&&phoneDigits.startsWith('91')?phoneDigits.slice(2):phoneDigits;
 if(!customerName)throw new Error('Enter the customer name for this job card.');
 if(normalizedPhone.length<10||normalizedPhone.length>15)throw new Error('Enter a valid customer number / mobile (10–15 digits).');
 let customer=null,customerWasCreated=false;const selectedCustomerId=Number(d.customer_id||0);
 if(selectedCustomerId){customer=row('customers',selectedCustomerId);if(!customer)throw new Error('The selected customer no longer exists. Refresh the page and select the customer again.');}
 else {
  const matches=state.customers.filter(c=>{const digits=String(c.phone||'').replace(/\D/g,'');const normalized=digits.length===12&&digits.startsWith('91')?digits.slice(2):digits;return normalized&&normalized===normalizedPhone;});
  if(matches.length>1)throw new Error('More than one customer has this number. Select the correct existing customer from the customer list before saving the job.');
  if(matches.length===1){
   customer=matches[0];
   if(normalName(customer.name)!==normalName(customerName))throw new Error(`This number is already saved for “${customer.name}”. Select that customer from the existing-customer list, or verify the number.`);
  }else{
   const customerId=push('customers',{name:customerName,phone:customerPhone,email:String(d.customer_email||'').trim(),gstin:String(d.customer_gstin||'').trim().toUpperCase(),state:String(d.customer_state||'').trim(),address:String(d.customer_address||'').trim(),opening_balance:0,opening_side:'Dr',contact_person:'',pan:'',created_at:now(),source:'Service Centre Job Card'});
   customer=row('customers',customerId);customerWasCreated=true;
  }
 }
 // A selected customer is an explicit operator choice. Refresh supplied contact details on that master.
 if(customer){
  customer.name=customerName;
  customer.phone=customerPhone;
  if(d.customer_email!==undefined)customer.email=String(d.customer_email||'').trim();
  if(d.customer_gstin!==undefined)customer.gstin=String(d.customer_gstin||'').trim().toUpperCase();
  if(d.customer_state!==undefined)customer.state=String(d.customer_state||'').trim();
  if(d.customer_address!==undefined)customer.address=String(d.customer_address||'').trim();
 }
 const jobId=push('service_jobs',{job_no:jno,job_date:dt,customer_id:customer.id,customer_name:customer.name,customer_phone:customer.phone||customerPhone,customer_email:customer.email||'',customer_gstin:customer.gstin||'',customer_state:customer.state||'',customer_address:customer.address||'',device:d.device||'Device',brand_model:d.brand_model||'',processor:d.processor||'',ram:d.ram||'',storage:d.storage||'',graphics:d.graphics||'',operating_system:d.operating_system||'',serial_no:d.serial_no||'',device_condition:d.device_condition||'',accessories_received:d.accessories_received||'',complaint:d.complaint||'',diagnosis:d.diagnosis||'',work_performed:d.work_performed||'',parts_used:d.parts_used||'',estimate:money(d.estimate),final_amount:money(d.final_amount),received:money(d.received),status:d.status||'Received',approval_status:d.approval_status||'Pending',priority:d.priority||'Normal',job_type:d.job_type||'Repair',technician:d.technician||'',expected_delivery:d.expected_delivery||'',expected_delivery_time:d.expected_delivery_time||'',notes:d.notes||'',created_at:now(),updated_at:now()});
 push('service_job_events',{job_id:jobId,event_type:'Job Created',status:d.status||'Received',details:`Job card ${jno} created for ${customer.name}.`,created_by:sessionUser?.display_name||sessionUser?.username||'User',event_at:now()});
 return {id:jobId,job_no:jno,customer_id:customer.id,customer_created:customerWasCreated};
}
throw new Error('Unsupported module.')}


function billAudit(action,kind,id,before,after,reason=''){
 push('audit_logs',{entity_type:kind,entity_id:Number(id),action,reason:String(reason||''),before:structuredClone(before||{}),after:structuredClone(after||{}),changed_by:sessionUser?.display_name||sessionUser?.username||'User',changed_at:now()});
}
function billItems(isSale,id){return (state[isSale?'sale_items':'purchase_items']||[]).filter(x=>Number(x[isSale?'sale_id':'purchase_id'])===Number(id));}
function assertBillStockEditable(items,billDate,reference){
 const ids=new Set(items.filter(x=>x.kind!=='service').map(x=>Number(x.product_id)));
 const later=(state.stock_movements||[]).filter(m=>ids.has(Number(m.product_id))&&String(m.movement_date||'')>String(billDate||'')&&String(m.reference||'')!==String(reference||''));
 if(later.length)throw new Error('This bill affects stock that has later movements. To protect inventory valuation and serial history, correct it using a credit/debit note or stock adjustment after review.');
}
function reversePurchaseAverage(items){
 const groups=new Map();for(const x of items.filter(x=>x.kind!=='service')){const id=Number(x.product_id),g=groups.get(id)||{qty:0,value:0};g.qty+=Number(x.qty||0);g.value+=Number(x.taxable??(Number(x.qty||0)*Number(x.rate||0)-Number(x.discount||0)));groups.set(id,g)}
 for(const [id,g] of groups){const p=row('products',id);if(!p)continue;const postQty=Number(p.stock||0),preQty=money(postQty-g.qty),postAvg=Number(p.purchase_rate||0);if(preQty<-.009)throw new Error('Current stock is lower than this purchase bill quantity. Reconcile stock before editing/cancelling this purchase.');const preValue=money(postAvg*postQty-g.value);p.stock=Math.max(0,preQty);p.purchase_rate=preQty>0?money(preValue/preQty):0;}
}
function reverseBillStock(isSale,id,items,billDate,reference){
 assertBillStockEditable(items,billDate,reference);
 if(isSale){
  const grouped=new Map();for(const x of items.filter(x=>x.kind!=='service'))grouped.set(Number(x.product_id),money((grouped.get(Number(x.product_id))||0)+Number(x.qty||0)));
  for(const [pid,qty] of grouped){const p=row('products',pid);if(!p)continue;p.stock=money(Number(p.stock||0)+qty);push('stock_movements',{product_id:pid,movement_date:isoToday(),movement_type:'Sale Reversal',reference,note:`Reversal for edited/cancelled sales bill ${reference}`,qty_in:qty,qty_out:0,balance_after:p.stock});}
  for(const x of items){for(const sn of (x.serials||[])){const sr=state.serials.find(z=>String(z.serial_no)===String(sn)&&Number(z.sale_id)===Number(id));if(sr){sr.status='In Stock';sr.sale_id=null}}}
 }else{
  reversePurchaseAverage(items);
  const grouped=new Map();for(const x of items.filter(x=>x.kind!=='service'))grouped.set(Number(x.product_id),money((grouped.get(Number(x.product_id))||0)+Number(x.qty||0)));
  for(const [pid,qty] of grouped){const p=row('products',pid);if(!p)continue;push('stock_movements',{product_id:pid,movement_date:isoToday(),movement_type:'Purchase Reversal',reference,note:`Reversal for edited/cancelled purchase bill ${reference}`,qty_in:0,qty_out:qty,balance_after:p.stock});}
  for(const x of items){for(const sn of (x.serials||[])){const sr=state.serials.find(z=>String(z.serial_no)===String(sn)&&Number(z.purchase_id)===Number(id));if(sr){sr.status='Purchase Reversed';sr.purchase_id=null}}}
 }
}
function removeBaseBillJournals(isSale,reference){
 const prefix=isSale?`Sales invoice ${reference}`:`Purchase bill ${reference}`;
 const cogs=`Cost of goods sold ${reference}`;
 const ids=new Set((state.journal_entries||[]).filter(j=>String(j.reference||'')===String(reference)&&[prefix,cogs].includes(String(j.narration||''))).map(j=>Number(j.id)));
 state.journal_lines=(state.journal_lines||[]).filter(l=>!ids.has(Number(l.entry_id)));
 state.journal_entries=(state.journal_entries||[]).filter(j=>!ids.has(Number(j.id)));
}
function postBillBase(isSale,record,items){
 const goods=items.filter(x=>x.kind!=='service').reduce((a,x)=>a+Number(x.taxable||0),0),services=items.filter(x=>x.kind==='service').reduce((a,x)=>a+Number(x.taxable||0),0);
 if(isSale){const lines=[['Accounts Receivable','Current Asset',record.total,0],['Sales','Income',0,record.subtotal]];if(record.cgst)lines.push(['Output CGST','Current Liability',0,record.cgst]);if(record.sgst)lines.push(['Output SGST','Current Liability',0,record.sgst]);if(record.igst)lines.push(['Output IGST','Current Liability',0,record.igst]);journal(record.bill_date,record.invoice_no,`Sales invoice ${record.invoice_no}`,lines);const cost=items.filter(x=>x.kind!=='service').reduce((a,x)=>a+Number(x.qty||0)*Number(row('products',x.product_id)?.purchase_rate||0),0);if(cost)journal(record.bill_date,record.invoice_no,`Cost of goods sold ${record.invoice_no}`,[['Cost of Goods Sold','Expense',cost,0],['Inventory','Current Asset',0,cost]]);
 }else{const lines=[['Inventory','Current Asset',goods,0],['Purchase / Service Expense','Expense',services,0],['Accounts Payable','Current Liability',0,record.total]];if(record.cgst)lines.push(['Input CGST','Current Asset',record.cgst,0]);if(record.sgst)lines.push(['Input SGST','Current Asset',record.sgst,0]);if(record.igst)lines.push(['Input IGST','Current Asset',record.igst,0]);journal(record.bill_date,record.bill_no,`Purchase bill ${record.bill_no}`,lines)}
}
function updateTxn(isSale,id,d){
 if(!sessionUser||!isAdminRole(sessionUser.role))throw new Error('Only the Owner or Admin can edit posted bills. Ask an administrator to make this correction.');
 const beforeState=captureRollback();try{
  const table=isSale?'sales':'purchases',itemTable=isSale?'sale_items':'purchase_items',record=row(table,id);if(!record)throw new Error('Bill not found.');if(record.status==='Cancelled')throw new Error('A cancelled bill cannot be edited. Create a new bill instead.');
  const oldItems=billItems(isSale,id),reference=isSale?record.invoice_no:record.bill_no;
  const linkedChallanId=Number(isSale?record.outward_challan_id:record.inward_challan_id)||0,linkedChallan=linkedChallanId?row('challans',linkedChallanId):null;
  if(linkedChallanId&&!linkedChallan)throw new Error('The linked challan record is missing. Restore a backup or contact support before editing this bill.');
  const partyId=Number(isSale?d.customer_id:d.vendor_id),party=row(isSale?'customers':'vendors',partyId);if(!party)throw new Error(`Select a valid ${isSale?'customer':'vendor'}.`);
  if(linkedChallan&&Number(linkedChallan.party_id)!==partyId)throw new Error('The party on a challan-linked invoice must remain the same as the challan party.');
  const billType=d.bill_type==='GST'?'GST':'Non-GST',companyState=stateCode(state.company?.state,state.company?.gstin),placeState=stateCode(d.place_of_supply_state||party.state||record.place_of_supply_state,party.gstin||record.customer_gstin||record.vendor_gstin),taxMode=companyState&&placeState?(companyState===placeState?'INTRA':'INTER'):(record.tax_mode||'UNKNOWN');
  if(billType==='GST'&&taxMode==='UNKNOWN')throw new Error('GST state details are incomplete. Set the company and party states in Settings before correcting this bill.');
  const calc=calcItems(d.items,billType,taxMode),newNo=String((isSale?d.invoice_no:d.bill_no)||reference).trim();if(!newNo)throw new Error('Bill number is required.');if(newNo!==reference)throw new Error('A posted bill number cannot be changed. Create a new bill and cancel the old one if the number is incorrect.');
  if(state[table].some(x=>Number(x.id)!==Number(id)&&String(isSale?x.invoice_no:x.bill_no).toLowerCase()===newNo.toLowerCase()))throw new Error('This bill number already exists.');
  if(!isSale&&d.vendor_invoice_no&&state.purchases.some(x=>Number(x.id)!==Number(id)&&Number(x.vendor_id)===partyId&&String(x.vendor_invoice_no||'').trim().toLowerCase()===String(d.vendor_invoice_no).trim().toLowerCase()))throw new Error('This supplier invoice number is already recorded for this vendor.');
  const paid=Number(isSale?record.received:record.paid)||0;if(calc.total+0.009<paid)throw new Error(`Revised bill total (${calc.total.toFixed(2)}) cannot be lower than payments already recorded (${paid.toFixed(2)}). Record a refund or adjust the payment first.`);
  // A challan has already moved the goods. For a linked invoice, permit financial/document corrections but keep the challan goods and serial quantities unchanged.
  if(linkedChallan){
   const oldGoods=oldItems.filter(x=>x.kind!=='service').map(x=>`${Number(x.product_id)}|${Number(x.qty)}|${(x.serials||[]).slice().sort().join(',')}`).sort();
   const newGoods=calc.items.filter(x=>x.p.kind!=='service').map(x=>`${Number(x.p.id)}|${Number(x.qty)}|${(x.serials||[]).slice().sort().join(',')}`).sort();
   if(oldGoods.length!==newGoods.length||oldGoods.some((x,i)=>x!==newGoods[i]))throw new Error('This invoice is linked to an inward/outward challan. You can correct rates, discounts, GST, notes and due date, but product, quantity and serial numbers must remain exactly as recorded on the challan.');
  }
  const snapshot={...record,items:structuredClone(oldItems),payments:structuredClone(state.payments.filter(x=>x.context_type===(isSale?'sale':'purchase')&&Number(x.context_id)===Number(id)))};
  // Remove original serial assignments before re-applying the corrected bill, unless stock was already moved by a challan.
  if(!linkedChallan){
   const newSerialSet=new Set(calc.items.flatMap(x=>x.p.kind==='product'?(x.serials||[]).map(sn=>String(sn).toLowerCase()):[]));
   if(!isSale){for(const x of oldItems.filter(x=>x.kind!=='service'))for(const sn of (x.serials||[])){const sr=state.serials.find(z=>String(z.serial_no).toLowerCase()===String(sn).toLowerCase()&&Number(z.purchase_id)===Number(id));if(sr&&sr.status!=='In Stock'&&!newSerialSet.has(String(sn).toLowerCase()))throw new Error(`Serial ${sn} has already been sold or allocated. Keep it on the corrected purchase bill and correct the linked sale/stock history separately.`)}}
   for(const x of oldItems.filter(x=>x.kind!=='service'))for(const sn of (x.serials||[])){const sr=state.serials.find(z=>String(z.serial_no).toLowerCase()===String(sn).toLowerCase()&&Number(isSale?z.sale_id:z.purchase_id)===Number(id));if(sr){if(isSale){sr.status='In Stock';sr.sale_id=null}else if(sr.status==='In Stock'){sr.status='Purchase Reversed';sr.purchase_id=null}}}
   const oldQty=new Map(),newQty=new Map(),oldValue=new Map(),newValue=new Map();
   for(const x of oldItems.filter(x=>x.kind!=='service')){const pid=Number(x.product_id);oldQty.set(pid,(oldQty.get(pid)||0)+Number(x.qty||0));oldValue.set(pid,(oldValue.get(pid)||0)+Number(x.taxable??(Number(x.qty||0)*Number(x.rate||0)-Number(x.discount||0))))}
   for(const x of calc.items.filter(x=>x.p.kind!=='service')){const pid=Number(x.p.id);newQty.set(pid,(newQty.get(pid)||0)+Number(x.qty||0));newValue.set(pid,(newValue.get(pid)||0)+Number(x.taxable||0))}
   for(const pid of new Set([...oldQty.keys(),...newQty.keys()])){const p=row('products',pid);if(!p)throw new Error('A product in this bill no longer exists.');const before=Number(p.stock||0),oq=oldQty.get(pid)||0,nq=newQty.get(pid)||0,delta=isSale?oq-nq:nq-oq;p.stock=money(before+delta);if(Math.abs(delta)>.0001)push('stock_movements',{product_id:pid,movement_date:isoToday(),movement_type:isSale?'Sale Edit':'Purchase Edit',reference,note:`Stock quantity adjustment after editing ${isSale?'sales invoice':'purchase bill'} ${reference}`,qty_in:delta>0?delta:0,qty_out:delta<0?-delta:0,balance_after:p.stock});
    if(!isSale&&nq>0){const currentAvg=Number(p.purchase_rate||0),oldBillValue=oldValue.get(pid)||0,newBillValue=newValue.get(pid)||0,preQty=before-oq;if(preQty>=0){const preValue=Math.max(0,before*currentAvg-oldBillValue);p.purchase_rate=money((preValue+newBillValue)/(preQty+nq||1))}else if(Math.abs(delta)>.0001){p.purchase_rate=money((currentAvg*Math.max(0,before)+newBillValue)/(Math.max(0,before)+nq||1))}}
   }
   for(const x of calc.items.filter(x=>x.p.kind==='product')){for(const sn of x.serials){let sr=state.serials.find(z=>String(z.serial_no).toLowerCase()===String(sn).toLowerCase()&&Number(z.product_id)===Number(x.p.id));if(isSale){if(sr&&sr.status!=='In Stock')throw new Error(`Serial ${sn} is not available for this edited sales bill.`);if(sr){sr.status='Sold';sr.sale_id=id}else push('serials',{product_id:x.p.id,serial_no:sn,status:'Sold',purchase_id:null,sale_id:id,note:'Recorded on edited sale'})}else{if(sr&&sr.status==='Purchase Reversed'){sr.status='In Stock';sr.purchase_id=id;sr.sale_id=null}else if(sr&&Number(sr.purchase_id)===Number(id)){/* Existing serial is retained on this bill; preserve its current sold/allocated status. */}else if(sr)throw new Error(`Serial number already exists or is not available: ${sn}`);else push('serials',{product_id:x.p.id,serial_no:sn,status:'In Stock',purchase_id:id,sale_id:null,note:'Recorded on edited purchase'})}}}
  }
  removeBaseBillJournals(isSale,reference);state[itemTable]=state[itemTable].filter(x=>Number(x[isSale?'sale_id':'purchase_id'])!==Number(id));
  record.bill_date=d.date||record.bill_date;record.due_date=d.due_date||'';record.bill_type=billType;record.place_of_supply_state=d.place_of_supply_state||party.state||record.place_of_supply_state||state.company.state||'';record.tax_mode=calc.tax_mode;record.customer_id=isSale?partyId:record.customer_id;record.vendor_id=isSale?record.vendor_id:partyId;record.customer_gstin=isSale?(party.gstin||''):record.customer_gstin;record.vendor_gstin=isSale?record.vendor_gstin:(party.gstin||'');record.customer_state=isSale?(party.state||''):record.customer_state;record.vendor_state=isSale?record.vendor_state:(party.state||'');record.subtotal=calc.sub;record.tax=calc.tax;record.cgst=calc.cgst;record.sgst=calc.sgst;record.igst=calc.igst;record.total=calc.total;record.notes=d.notes||'';if(!isSale)record.vendor_invoice_no=String(d.vendor_invoice_no||'');record.updated_at=now();
  for(const x of calc.items){const line={};line[isSale?'sale_id':'purchase_id']=Number(id);Object.assign(line,{product_id:x.p.id,description:x.p.name,kind:x.p.kind,hsn:x.hsn,unit:x.unit,qty:x.qty,rate:x.rate,discount:x.discount,gst_percent:x.gst,taxable:x.taxable,tax:x.tax,cgst:x.cgst,sgst:x.sgst,igst:x.igst,amount:x.amount,serials:x.serials});push(itemTable,line)}
  if(isSale){record.received=paid;record.balance=money(calc.total-paid)}else{record.paid=paid;record.balance=money(calc.total-paid)}record.status=record.balance<=.009?'Paid':paid>0?'Part-paid':'Unpaid';postBillBase(isSale,record,calc.items);
  billAudit('EDIT',isSale?'sales':'purchases',id,snapshot,{...record,items:billItems(isSale,id)},String(d.edit_reason||'Bill correction'));
  return {id,number:newNo,total:record.total,balance:record.balance,status:record.status,previous_number:reference,linked_challan:!!linkedChallan};
 }catch(e){restoreRollback(beforeState);throw e}
}
function cancelTxn(isSale,id,reason=''){
 if(!sessionUser||!isAdminRole(sessionUser.role))throw new Error('Administrator permission is required to cancel posted bills.');
 const beforeState=captureRollback();try{const table=isSale?'sales':'purchases',record=row(table,id);if(!record)throw new Error('Bill not found.');if(record.status==='Cancelled')throw new Error('This bill is already cancelled.');if(record.outward_challan_id||record.inward_challan_id)throw new Error('This bill is linked to a challan. Resolve the challan workflow before cancellation.');const pays=state.payments.filter(x=>x.context_type===(isSale?'sale':'purchase')&&Number(x.context_id)===Number(id));if(pays.length||Number(isSale?record.received:record.paid)>0)throw new Error('This bill has payments recorded. Use a credit/debit note and reconcile/refund the payment before cancellation.');const items=billItems(isSale,id),reference=isSale?record.invoice_no:record.bill_no;assertBillStockEditable(items,record.bill_date,reference);const snapshot={...record,items:structuredClone(items)};reverseBillStock(isSale,id,items,record.bill_date,reference);
  const basePrefix=isSale?`Sales invoice ${reference}`:`Purchase bill ${reference}`,cogs=`Cost of goods sold ${reference}`;const entries=state.journal_entries.filter(j=>String(j.reference||'')===String(reference)&&([basePrefix,cogs].includes(String(j.narration||''))));for(const j of entries){const lines=state.journal_lines.filter(l=>Number(l.entry_id)===Number(j.id)).map(l=>{const a=row('accounts',l.account_id);return [a?.name||'Suspense A/c',a?.type||'Other',Number(l.credit||0),Number(l.debit||0)]});if(lines.length)journal(isoToday(),`CANCEL-${reference}-${j.id}`,`Reversal of ${j.narration}`,lines)}
  record.status='Cancelled';record.cancelled_at=now();record.cancel_reason=String(reason||'');record.balance=0;record.updated_at=now();billAudit('CANCEL',isSale?'sales':'purchases',id,snapshot,record,reason);return {id,status:'Cancelled'};
 }catch(e){restoreRollback(beforeState);throw e}
}

function adminDeleteEntry(table,id,reason=''){
 if(!sessionUser||!isAdminRole(sessionUser.role))throw new Error('Only the Owner or Admin can delete entries.');
 const why=String(reason||'').trim();if(why.length<5)throw new Error('Enter a deletion reason of at least 5 characters.');
 const beforeState=captureRollback(),n=Number(id);if(!Number.isInteger(n)||n<=0)throw new Error('Select a valid record.');
 try{
  if(table==='sales'||table==='purchases'){
   const record=row(table,n);if(!record)throw new Error('Bill not found.');
   const result=cancelTxn(table==='sales',n,why);
   return {...result,deleted:false,retained_for_audit:true,message:'Posted bill cancelled and reversed. It remains in the register for audit history.'};
  }
  const rec=row(table,n);if(!rec)throw new Error('Selected entry was not found. Refresh the list and try again.');
  const name=rec.name||rec.title||rec.loan_name||rec.investment_name||rec.job_no||rec.quote_no||rec.expense_no||rec.adjustment_no||rec.challan_no||rec.reference||`${table} #${n}`;
  const deleteJournalRefs=refs=>{
   const refSet=new Set(refs.map(String));const entries=(state.journal_entries||[]).filter(j=>refSet.has(String(j.reference||'')));
   for(const j of entries){const lines=(state.journal_lines||[]).filter(l=>Number(l.entry_id)===Number(j.id)).map(l=>{const a=row('accounts',l.account_id);return [a?.name||'Suspense A/c',a?.type||'Other',Number(l.credit||0),Number(l.debit||0)]});if(lines.length)journal(isoToday(),`ADMIN-REV-${j.id}-${Date.now()}`,`Admin deletion reversal: ${j.narration||j.reference} · ${why}`,lines)}
  };
  if(table==='quotations'){
   state.quotation_items=(state.quotation_items||[]).filter(x=>Number(x.quotation_id||x.quote_id)!==n);
  }else if(table==='expenses'){
   deleteJournalRefs([`EXP-${n}`]);
  }else if(table==='loans'){
   if((state.loan_payments||[]).some(x=>Number(x.loan_id)===n))throw new Error('This loan has repayments. Do not delete it directly; reconcile or close the loan with an audited adjustment.');
   deleteJournalRefs([`LOAN-${n}`]);state.loan_schedule=(state.loan_schedule||[]).filter(x=>Number(x.loan_id)!==n);
  }else if(table==='investments'){
   const flows=(state.investment_flows||[]).filter(x=>Number(x.investment_id)===n);
   if(flows.length>1)throw new Error('This investment has later receipts, repayments or valuation flows. Direct deletion is blocked to protect the investment balance.');
   const refPrefix=rec.investment_type==='Money Lent at Interest'?`LEND-${n}`:`INV-${n}`;deleteJournalRefs([refPrefix]);state.investment_flows=(state.investment_flows||[]).filter(x=>Number(x.investment_id)!==n);
  }else if(table==='journal_entries'){
   if(!rec.voucher_type)throw new Error('System-generated ledger postings cannot be deleted directly. Delete or reverse the source transaction instead.');
   const journalBefore=structuredClone(rec),lines=(state.journal_lines||[]).filter(l=>Number(l.entry_id)===n).map(l=>{const a=row('accounts',l.account_id);return [a?.name||'Suspense A/c',a?.type||'Other',Number(l.credit||0),Number(l.debit||0)]});
   if(lines.length)journal(isoToday(),`ADMIN-REV-${rec.reference}-${Date.now()}`,`Admin deletion reversal: ${rec.narration||rec.reference} · ${why}`,lines);
   rec.status='Voided';rec.voided_at=now();rec.void_reason=why;
   billAudit('VOID','journal_entries',n,journalBefore,{...rec},why);
   return {ok:true,deleted:false,retained_for_audit:true,record_name:name,message:'Manual journal voucher reversed and marked Voided. Original entry is retained for audit.'};
  }else if(table==='service_jobs'){
   if((state.service_job_parts||[]).some(x=>Number(x.job_id)===n))throw new Error('This job has parts consumed and stock/accounting entries. Reverse the part consumption first, then delete the job.');
   state.service_job_events=(state.service_job_events||[]).filter(x=>Number(x.job_id)!==n);
  }else if(table==='customers'){
   if(Number(rec.opening_balance||0)>.009||(state.sales||[]).some(x=>Number(x.customer_id)===n)||(state.quotations||[]).some(x=>Number(x.customer_id)===n)||(state.service_jobs||[]).some(x=>Number(x.customer_id)===n)||(state.challans||[]).some(x=>Number(x.party_id)===n&&x.direction==='Outward'))throw new Error('This customer has an opening balance or linked invoices, quotations, service jobs or challans. Keep the party master for historical records.');
  }else if(table==='vendors'){
   if(Number(rec.opening_balance||0)>.009||(state.purchases||[]).some(x=>Number(x.vendor_id)===n)||(state.challans||[]).some(x=>Number(x.party_id)===n&&x.direction==='Inward'))throw new Error('This vendor has an opening balance or linked purchase bills/challans. Keep the party master for historical records.');
  }else if(table==='products'){
   if(Math.abs(Number(rec.stock||0))>.009||(state.sale_items||[]).some(x=>Number(x.product_id)===n)||(state.purchase_items||[]).some(x=>Number(x.product_id)===n)||(state.stock_movements||[]).some(x=>Number(x.product_id)===n)||(state.serials||[]).some(x=>Number(x.product_id)===n)||(state.service_job_parts||[]).some(x=>Number(x.product_id)===n))throw new Error('This product has stock, serial or transaction history. Mark it inactive in the catalogue instead of deleting it.');
  }else if(table==='employees'){
   if((state.attendance||[]).some(x=>Number(x.employee_id)===n)||(state.tasks||[]).some(x=>Number(x.employee_id)===n))throw new Error('This employee has attendance or task history. Keep the employee record and mark it inactive.');
  }else if(table==='challans'){
   if(rec.linked_transaction_id||rec.status==='Invoiced')throw new Error('This challan is linked to a posted bill. Resolve the linked bill first.');
   const ids=new Set((rec.items||[]).map(x=>Number(x.product_id)));
   for(const pid of ids){const later=(state.stock_movements||[]).some(m=>Number(m.product_id)===pid&&String(m.movement_date||'')>=String(rec.challan_date||'')&&String(m.reference||'')!==String(rec.challan_no||''));if(later)throw new Error('Later stock movements exist for this challan. Use a stock adjustment rather than deleting it.');}
   for(const item of rec.items||[]){const product=row('products',item.product_id);if(!product)continue;product.stock=money(Number(product.stock||0)+(rec.direction==='Inward'?-1:1)*Number(item.qty||0));push('stock_movements',{product_id:product.id,movement_date:isoToday(),movement_type:'Challan Deletion Reversal',reference:rec.challan_no,note:`Admin deletion reversal: ${why}`,qty_in:rec.direction==='Outward'?Number(item.qty||0):0,qty_out:rec.direction==='Inward'?Number(item.qty||0):0,balance_after:product.stock});for(const sn of item.serials||[]){const sr=(state.serials||[]).find(x=>String(x.serial_no)===String(sn));if(sr){if(rec.direction==='Outward'&&sr.status==='On Challan'){sr.status='In Stock';sr.outward_challan_id=null}else if(rec.direction==='Inward'&&sr.status==='In Stock'&&!sr.purchase_id){sr.status='Inward Challan Reversed';sr.inward_challan_id=null}}}}
  }else if(!['tasks','policies','attendance'].includes(table)){
   throw new Error('Direct deletion is not enabled for this record type. Use the module-specific reversal or adjustment workflow to preserve accounting and stock history.');
  }
  const snapshot=structuredClone(rec);state[table]=state[table].filter(x=>Number(x.id)!==n);
  if(table==='quotations')state.quotation_items=(state.quotation_items||[]).filter(x=>Number(x.quotation_id||x.quote_id)!==n);
  billAudit('DELETE',table,n,snapshot,{deleted:true,record_name:name},why);
  return {ok:true,deleted:true,record_name:name,table};
 }catch(e){restoreRollback(beforeState);throw e}
}

function applyBillPayments(isSale,recordId,date,rows){
 const before=captureTxnRollback([isSale?'sales':'purchases','payments','journal_entries','journal_lines','accounts']);
 try{
  const table=isSale?'sales':'purchases',r=row(table,recordId);
  if(!r)throw new Error('Transaction not found.');
  before.saveObject(r);
  const pending=(rows||[]).map(p=>({...p,amount:money(p.amount)})).filter(p=>p.amount>0);
  if(!pending.length)throw new Error('Enter at least one payment amount greater than zero.');
  const total=money(pending.reduce((a,p)=>a+p.amount,0));
  if(total>Number(r.balance||0)+.009)throw new Error('Payment splits cannot exceed the outstanding balance.');
  const dt=date||isoToday();
  for(const p of pending){
   const accountName=String(p.account||'Bank - Main').trim()||'Bank - Main';
   const method=String(p.method||'Bank Transfer');
   push('payments',{context_type:isSale?'sale':'purchase',context_id:r.id,pay_date:p.date||dt,method,account_name:accountName,amount:p.amount,reference:p.reference||''});
   const accType=accountName.toLowerCase()==='cash'?'Cash':'Bank';
   account(accountName,accType);
   journal(p.date||dt,isSale?r.invoice_no:r.bill_no,'Payment against '+(isSale?'sales invoice ':'purchase bill ')+(isSale?r.invoice_no:r.bill_no),isSale?[[accountName,accType,p.amount,0],['Accounts Receivable','Current Asset',0,p.amount]]:[['Accounts Payable','Current Liability',p.amount,0],[accountName,accType,0,p.amount]]);
  }
  if(isSale)r.received=money(Number(r.received||0)+total);else r.paid=money(Number(r.paid||0)+total);
  r.balance=money(Math.max(0,r.total-(isSale?r.received:r.paid)));
  r.status=r.balance<=.009?'Paid':(isSale?r.received:r.paid)>0?'Part-paid':'Unpaid';
  return {id:r.id,balance:r.balance,status:r.status,amount_applied:total};
 }catch(e){restoreTxnRollback(before);throw e}
}

function createInventoryAdjustment(d){
 const before=captureRollback();
 try{
  const product=row('products',Number(d.product_id||0));if(!product||product.kind!=='product')throw new Error('Select a valid stock product.');
  const qty=money(d.qty),direction=String(d.direction||'').toLowerCase();if(qty<=0)throw new Error('Enter a quantity greater than zero.');
  if(!['increase','decrease'].includes(direction))throw new Error('Select stock increase or decrease.');
  const reason=String(d.reason||'').trim();if(reason.length<5)throw new Error('Enter a clear reason for this stock adjustment (at least 5 characters).');
  const serials=Array.isArray(d.serials)?d.serials:String(d.serials||'').split(/[\n,]/).map(x=>x.trim()).filter(Boolean);
  if(product.serial_tracked){if(Math.abs(qty-Math.round(qty))>.0001||serials.length!==Math.round(qty))throw new Error(`${product.name}: enter exactly ${Math.round(qty)} serial number(s).`);if(new Set(serials.map(x=>String(x).toLowerCase())).size!==serials.length)throw new Error('Duplicate serial numbers in the same adjustment.');}
  else if(serials.length)throw new Error('Serial numbers can only be entered for products with serial tracking enabled.');
  const oldStock=Number(product.stock||0),isIn=direction==='increase',newStock=money(oldStock+(isIn?qty:-qty));if(newStock<-.0001)throw new Error(`Cannot reduce ${product.name} below zero. Available stock is ${money(oldStock)} ${product.unit||'units'}.`);
  if(isIn){for(const sn of serials){if(state.serials.some(x=>String(x.serial_no).toLowerCase()===String(sn).toLowerCase()))throw new Error(`Serial ${sn} already exists in the serial register.`);push('serials',{product_id:product.id,serial_no:sn,status:'In Stock',purchase_id:null,sale_id:null,note:'Added through stock adjustment'});}}
  else if(product.serial_tracked){for(const sn of serials){const rec=state.serials.find(x=>Number(x.product_id)===Number(product.id)&&String(x.serial_no).toLowerCase()===String(sn).toLowerCase());if(!rec||rec.status!=='In Stock')throw new Error(`Serial ${sn} is not available in stock for ${product.name}.`);rec.status='Removed by Stock Adjustment';rec.adjustment_reason=reason;}}
  product.stock=newStock;const date=d.date||isoToday(),reference=String(d.reference||`ADJ-${String(nextId('inventory_adjustments')).padStart(5,'0')}`),value=money(qty*Number(product.purchase_rate||0));
  const id=push('inventory_adjustments',{adjustment_no:reference,adjustment_date:date,product_id:product.id,product_name:product.name,direction:isIn?'Increase':'Decrease',qty,stock_before:oldStock,stock_after:newStock,serials,reason,reference:d.reference||'',created_by:sessionUser?.display_name||sessionUser?.username||'User',created_at:now(),value});
  push('stock_movements',{product_id:product.id,movement_date:date,movement_type:isIn?'Stock Adjustment In':'Stock Adjustment Out',reference,note:reason,qty_in:isIn?qty:0,qty_out:isIn?0:qty,balance_after:newStock});
  if(value>0){if(isIn)journal(date,reference,'Inventory adjustment increase: '+reason,[['Inventory','Current Asset',value,0],['Stock Adjustment Gain','Income',0,value]]);else journal(date,reference,'Inventory adjustment decrease: '+reason,[['Stock Adjustment Loss','Expense',value,0],['Inventory','Current Asset',0,value]]);}
  return {id,adjustment_no:reference,stock_before:oldStock,stock_after:newStock,value};
 }catch(e){restoreRollback(before);throw e}
}

function consumeServicePart(jobId,d){
 const before=captureRollback();
 try{
  const job=row('service_jobs',jobId);if(!job)throw new Error('Service job not found.');
  const product=row('products',Number(d.product_id||0));if(!product||product.kind!=='product')throw new Error('Select a valid stock product.');
  const qty=money(d.qty);if(qty<=0)throw new Error('Enter a quantity greater than zero.');
  const allowNegative=d.allow_negative===true||String(d.allow_negative).toLowerCase()==='true';
  if(Number(product.stock||0)+.0001<qty&&!allowNegative)throw new Error(`${product.name}: only ${money(product.stock)} ${product.unit||'units'} available. Enable the negative-stock override only if the part was used but not recorded in stock.`);
  let serials=Array.isArray(d.serials)?d.serials:String(d.serials||'').split(/[\n,]/).map(x=>x.trim()).filter(Boolean);
  if(product.serial_tracked){if(Math.abs(qty-Math.round(qty))>.0001||serials.length!==Math.round(qty))throw new Error(`${product.name}: enter exactly ${Math.round(qty)} serial number(s).`);if(new Set(serials.map(x=>String(x).toLowerCase())).size!==serials.length)throw new Error('Duplicate serials in the same entry.');for(const sn of serials){const rec=state.serials.find(x=>String(x.serial_no).toLowerCase()===String(sn).toLowerCase()&&Number(x.product_id)===Number(product.id));if(!rec||rec.status!=='In Stock')throw new Error(`Serial ${sn} is not available in stock for ${product.name}.`);}}
  const beforeStock=Number(product.stock||0);product.stock=money(beforeStock-qty);
  const ref=`${job.job_no} / SERVICE`;push('stock_movements',{product_id:product.id,movement_date:d.date||isoToday(),movement_type:'Service Consumption',reference:ref,qty_in:0,qty_out:qty,balance_after:product.stock,note:`Parts used on service job ${job.job_no}`});
  for(const sn of serials){const rec=state.serials.find(x=>String(x.serial_no).toLowerCase()===String(sn).toLowerCase()&&Number(x.product_id)===Number(product.id));rec.status='Consumed in Service';rec.service_job_id=job.id;rec.service_job_no=job.job_no;}
  const rate=money(d.rate??product.purchase_rate??0),lineCost=money(rate*qty),partId=push('service_job_parts',{job_id:job.id,product_id:product.id,product_name:product.name,qty,unit:product.unit||'Nos',unit_cost:rate,line_cost:lineCost,serials,used_on:d.date||isoToday(),notes:d.notes||''});
  if(lineCost>0)journal(d.date||isoToday(),`${job.job_no}-PART-${partId}`,`Parts consumed on service job ${job.job_no}`,[['Service Parts Expense','Expense',lineCost,0],['Inventory','Current Asset',0,lineCost]]);
  const existing=String(job.parts_used||'').trim();job.parts_used=[existing,`${product.name} × ${qty}${serials.length?' · SN '+serials.join(', '):''}`].filter(Boolean).join('; ');job.updated_at=now();
  push('service_job_events',{job_id:job.id,event_type:'Part Consumed',status:job.status,details:`${product.name} × ${qty}${serials.length?' · Serial(s): '+serials.join(', '):''}`,created_by:sessionUser?.display_name||sessionUser?.username||'User',event_at:now()});
  return {id:partId,job_id:job.id,product_id:product.id,qty,stock_after:product.stock,line_cost:lineCost};
 }catch(e){restoreRollback(before);throw e}
}

async function dispatchApi(path,method='GET',body=null){
 if(cloudRequested()){
  const cloud=await cloudDispatch(path,method,body);
  if(cloud.handled)return cloud.result;
  if(!cloudModeActive||!cloudSession)throw new Error('Please sign in to your AARTHA Cloud workspace.');
  if((cloudSession.licenseState||'active')!=='active'&&method!=='GET')throw new Error('The Business Suite license is '+cloudSession.licenseState+'. Cloud data is read-only until the license is active again.');
  if(method!=='GET'&&cloudStaff()){const result=await cloudStaffAction(path,method,body||{});if(result!==NO_STAFF_ACTIONS)return result}
 }
 if(path==='/api/cloud/move-plan'&&method==='GET')return await cloudMovePlan();
 if(path==='/api/cloud/move'&&method==='POST')return await cloudMove(body);
 const licenseStatus=await getLicenseStatus();
if((licenseStatus.locked||LOCKED_LICENSE_STATES.includes(licenseStatus.state))&&method!=='GET'&&!['/api/setup','/api/license/activate','/api/license/request','/api/license/central/enroll','/api/license/central/sync','/api/login','/api/logout','/api/backup-now','/api/factory-reset/backup','/api/factory-reset','/api/change-data-folder','/api/restore','/api/complete-reset','/api/companies/switch'].includes(path))throw new Error('AARTHA license is '+String(licenseStatus.label||licenseStatus.state).toLowerCase()+'. The workspace is read-only. '+(licenseStatus.reason?licenseStatus.reason+' ':'Import a renewed valid license to resume changes. ')+'Your data is still available for viewing, backup and export.');
if(method==='GET'&&path==='/api/license/status')return licenseStatus;
if(method==='POST'&&path==='/api/license/central/enroll')return await enrollCentralLicense(body?.code);
if(method==='POST'&&path==='/api/license/central/sync')return await syncCentralLicense(body?.event||'manual');
if(method==='POST'&&path==='/api/license/request')return await createLicenseRequest();
if(method==='POST'&&path==='/api/license/activate')return await activateLicense(body?.license);
if(method==='GET'&&path==='/api/status')return {setup_required:!state.users.length,data_folder:folderLabel(),database_file:activeDataFileName,license_file:'AARTHA_LICENSE.json',license:await getLicenseStatus(),storage_mode:dirHandle&&await permission(dirHandle,false)?'computer-file-primary':'computer-folder-required'};if(method==='GET'&&path==='/api/bootstrap'){if(!sessionUser)throw new Error('Please sign in.');return {company:state.company||{name:'Your Business'},companies:companyRegistry.map(x=>({...x,active:x.id===activeCompanyId})),active_company_id:activeCompanyId,metrics:userMetrics(),data:userBootData(),data_folder:folderLabel(),license:await getLicenseStatus(),user:{id:sessionUser.id,username:sessionUser.username,display_name:sessionUser.display_name,role:sessionUser.role,permissions:{modules:Object.fromEntries(ACCESS_MODULES.map(m=>[m,userCanAccess(sessionUser,m,'view')])),actions:Object.fromEntries(ACCESS_MODULES.map(m=>[m,Object.fromEntries(ACCESS_ACTIONS.map(a=>[a,userCanAccess(sessionUser,m,a)]))]))}}}}
if(method==='POST'&&path==='/api/setup'){if(!dirHandle||!(await permission(dirHandle,false)))throw new Error('First choose an AARTHA data folder on this computer. The company database must be saved there before setup.');if(state.users.length)throw new Error('Setup has already been completed.');const username=String(body.username||'admin').trim().toLowerCase(),password=String(body.password||'');if(username.length<3||password.length<10||!body.company_name)throw new Error('Enter company name, username (3+ characters) and password (10+ characters).');const hp=await hashPassword(password);const id=push('users',{username,password_hash:hp.digest,salt:hp.salt,role:'Owner',display_name:body.display_name||'Owner',active:1,created_at:now()});state.company={id:1,name:body.company_name,gstin:body.gstin||'',phone:body.phone||'',email:body.email||'',address:body.address||'',state:body.state||'',currency:'INR'};sessionUser=row('users',id);sessionStorage.setItem('aartha-session',String(id));await persist();return {ok:true}}
if(method==='POST'&&path==='/api/login'){if(!dirHandle||!(await permission(dirHandle,false)))throw new Error('Reconnect your AARTHA computer data folder before signing in. Your data remains in that folder; select it again to continue.');const u=state.users.find(x=>x.username===String(body.username||'').trim().toLowerCase()&&x.active!==0);if(!u||!(await checkPassword(String(body.password||''),u)))throw new Error('Username or password is incorrect.');sessionUser=u;sessionStorage.setItem('aartha-session',String(u.id));return {ok:true}}
if(method==='POST'&&path==='/api/logout'){sessionUser=null;sessionStorage.removeItem('aartha-session');return {ok:true}}

if(method==='GET'&&path==='/api/access-control'){
 requireAdminAccess();const cfg=ensureAccessControl();return {config:structuredClone(cfg),users:(state.users||[]).map(({password_hash,salt,...u})=>u),audit:(state.audit_logs||[]).slice().reverse()};
}
if(method==='POST'&&path==='/api/access-control'){
 requireAdminAccess();const old=structuredClone(ensureAccessControl()),incoming=body?.config||body||{},next=defaultAccessControl();
 for(const mod of ACCESS_MODULES)next.modules[mod]=typeof incoming.modules?.[mod]==='boolean'?incoming.modules[mod]:old.modules[mod]!==false;
 for(const role of ACCESS_ROLES){const key=accessRoleKey(role);if(key==='owner'||key==='admin'){next.roles[key]=old.roles[key]||next.roles[key];continue}for(const mod of ACCESS_MODULES)for(const action of ACCESS_ACTIONS){const v=incoming.roles?.[key]?.[mod]?.[action];next.roles[key][mod][action]=typeof v==='boolean'?v:(old.roles[key]?.[mod]?.[action]===true)}}
 state.access_control=next;auditAccessChange('MODULES_AND_ROLE_PERMISSIONS_UPDATED',old,next,String(body?.reason||''));await persist();return {ok:true,config:structuredClone(next)};
}
const userAccessMatch=path.match(/^\/api\/users\/(\d+)$/);
if(method==='PATCH'&&userAccessMatch){
 requireAdminAccess();const target=row('users',Number(userAccessMatch[1]));if(!target)throw new Error('User not found.');
 if(isOwnerRole(target.role))throw new Error('The Owner account is protected and cannot be disabled or reassigned.');
 if(!isOwnerRole(sessionUser.role)&&accessRoleKey(target.role)==='admin')throw new Error('Only the Owner can manage an Admin account.');
 const before={display_name:target.display_name,username:target.username,role:target.role,active:target.active,permission_overrides:structuredClone(target.permission_overrides||{})};
 if(body.display_name!==undefined)target.display_name=String(body.display_name||'').trim()||target.display_name;
 if(body.username!==undefined){const u=String(body.username||'').trim().toLowerCase();if(u.length<3)throw new Error('Username must contain at least 3 characters.');if(state.users.some(x=>x.id!==target.id&&x.username===u))throw new Error('That username is already in use.');target.username=u}
 if(body.role!==undefined){const role=String(body.role||'Staff').trim();if(!ACCESS_ROLES.includes(role)||role==='Owner')throw new Error('Choose a supported non-owner role.');if(role==='Admin'&&!isOwnerRole(sessionUser.role))throw new Error('Only the Owner can assign Admin access.');target.role=role}
 if(body.active!==undefined)target.active=body.active?1:0;
 if(body.permission_overrides!==undefined){const clean={};for(const mod of ACCESS_MODULES){const src=body.permission_overrides?.[mod];if(!src)continue;clean[mod]={};for(const action of ACCESS_ACTIONS){const v=src[action];if(['allow','deny'].includes(v))clean[mod][action]=v}}target.permission_overrides=clean}
 if(body.password){const pw=String(body.password);if(pw.length<10)throw new Error('Password must contain at least 10 characters.');const hp=await hashPassword(pw);target.password_hash=hp.digest;target.salt=hp.salt}
 const after={display_name:target.display_name,username:target.username,role:target.role,active:target.active,permission_overrides:structuredClone(target.permission_overrides||{})};
 auditAccessChange('USER_UPDATED',before,after,String(body.reason||''));await persist();return {ok:true,user:after};
}
enforceModuleApiAccess(path,method,body);
if(method==='POST'&&path==='/api/reminders/action'){if(!sessionUser)throw new Error('Please sign in.');const action=String(body.action||''),key=String(body.key||'');if(!key)throw new Error('Reminder reference is missing.');if(action==='done'){const id=Number(body.record_id||0),task=row('tasks',id);if(!task)throw new Error('Task not found.');task.status='Done';task.completed_at=now();await persist();return {ok:true}}if(!['handled','snooze'].includes(action))throw new Error('Unsupported reminder action.');let rec=state.reminder_actions.find(x=>x.reminder_key===key);if(!rec){rec={id:nextId('reminder_actions'),reminder_key:key};state.reminder_actions.push(rec)}rec.action=action;rec.updated_at=now();if(action==='handled'){rec.handled_at=now();rec.snooze_until=''}else{const until=new Date();until.setDate(until.getDate()+7);rec.snooze_until=new Date(until.getTime()-until.getTimezoneOffset()*60000).toISOString().slice(0,10);rec.handled_at=''}await persist();return {ok:true,snooze_until:rec.snooze_until||null}}
if(method==='POST'&&path==='/api/admin/delete-entry'){await saveRecoverySnapshot('before-admin-delete',true);const r=adminDeleteEntry(String(body.table||''),Number(body.id),String(body.reason||''));await persist();return r}
if(method==='POST'&&path==='/api/factory-reset/backup'){if(!sessionUser||!isAdminRole(sessionUser.role))throw new Error('Administrator login required to prepare a factory reset.');const file=await createBackupFile();lastSafetyBackupAt=Date.now();return {ok:true,file}}
if(method==='POST'&&path==='/api/factory-reset'){if(!sessionUser||!isAdminRole(sessionUser.role))throw new Error('Administrator login required to clear business data.');if(body.confirmation!=='RESET')throw new Error('Type RESET exactly to confirm.');if(!body.backup_confirmed||!lastSafetyBackupAt||Date.now()-lastSafetyBackupAt>15*60*1000)throw new Error('Create a fresh backup immediately before resetting.');if(!(await checkPassword(String(body.password||''),sessionUser)))throw new Error('Administrator password is incorrect.');const oldState=state,oldCompany=structuredClone(state.company||{}),oldUsers=structuredClone(state.users||[]),keepKeys=['license','licence','app_settings','settings','preferences','theme','subscription','access_control'];let deleted=0;for(const t of tables){if(t==='users')continue;deleted+=(state[t]||[]).length}setState(fresh());state.company=oldCompany;state.users=oldUsers;for(const k of keepKeys)if(Object.prototype.hasOwnProperty.call(oldState,k))state[k]=structuredClone(oldState[k]);migrateState();if(cloudRequested()){cloudSanitizeState();sessionUser=cloudAccountUser()}else{sessionUser=state.users.find(u=>Number(u.id)===Number(sessionUser.id))||state.users.find(u=>u.role==='Owner')||null}await persist();lastSafetyBackupAt=0;return {ok:true,deleted_records:deleted,company:state.company?.name||''}}
if(method==='POST'&&path==='/api/complete-reset'){if(!sessionUser||!isAdminRole(sessionUser.role))throw new Error('Administrator login required for complete reset.');if(body.confirmation!=='RESET')throw new Error('Type RESET exactly to confirm.');if(!body.backup_confirmed||!lastSafetyBackupAt||Date.now()-lastSafetyBackupAt>15*60*1000)throw new Error('Create a fresh backup immediately before resetting.');if(!(await checkPassword(String(body.password||''),sessionUser)))throw new Error('Administrator password is incorrect.');const oldUsers=structuredClone(state.users||[]),oldUserName=sessionUser.username,oldState=state;let deleted=0;for(const t of tables){if(t!=='users')deleted+=(state[t]||[]).length}setState(fresh());state.users=oldUsers;state.company={id:1,name:'',gstin:'',phone:'',email:'',address:'',state:'',currency:'INR'};for(const k of ['app_settings','settings','preferences','theme'])if(Object.prototype.hasOwnProperty.call(oldState,k))state[k]=structuredClone(oldState[k]);if(licenseRecord){licenseRecord.activation=null;licenseRecord.legacy_record=null;licenseRecord.central=null;await mirrorLicenseFile();await put('licenseRecord',licenseRecord)}sessionUser=state.users.find(u=>u.username===oldUserName)||state.users.find(u=>isAdminRole(u.role))||null;await persist();lastSafetyBackupAt=0;return {ok:true,deleted_records:deleted,company:'',license_reset:true,other_companies_preserved:companyRegistry.length-1}}
if(method==='POST'&&path==='/api/change-data-folder')return await chooseFolder();
if(method==='POST'&&path==='/api/backup-now'){await persist();return {ok:true,file:folderLabel()}}
if(method==='POST'&&path==='/api/restore'){const parsed=await parseBackupBase64(body.file_base64||'');setState(parsed);if(cloudRequested()){migrateState();cloudSanitizeState();sessionUser=cloudAccountUser()}else{sessionUser=null;sessionStorage.removeItem('aartha-session')}await persist();return {ok:true}}
if(method==='GET'&&path==='/api/companies'){if(!sessionUser)throw new Error('Please sign in.');return {companies:companyRegistry.map(x=>({...x,active:x.id===activeCompanyId})),active_company_id:activeCompanyId}}
if(method==='DELETE'&&path==='/api/companies')return deleteInactiveCompany(body);
if(method==='POST'&&path==='/api/companies/switch'){if(!sessionUser)throw new Error('Please sign in.');const result=await switchCompanyRecord(body.company_id);return result}
if(method==='POST'&&path==='/api/companies'){if(!sessionUser||!isAdminRole(sessionUser.role))throw new Error('Administrator login required to create a company.');const name=String(body.name||'').trim();if(!name)throw new Error('Enter the new company name.');if(companyRegistry.some(x=>String(x.name||'').trim().toLowerCase()===name.toLowerCase()))throw new Error('A company with this name already exists.');await persist();const id='company-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,6),file='AARTHA_COMPANY_'+id.replace(/[^a-z0-9_-]/gi,'_')+'.json',users=structuredClone(state.users||[]),loginName=sessionUser.username;setState(fresh());state.users=users;state.company={id:1,name,gstin:String(body.gstin||''),phone:String(body.phone||''),email:String(body.email||''),address:String(body.address||''),state:String(body.state||''),currency:'INR'};companyRegistry.push({id,name,data_file:file,created_at:now()});activeCompanyId=id;activeDataFileName=file;sessionUser=state.users.find(x=>x.username===loginName)||state.users.find(x=>isAdminRole(x.role))||null;if(!sessionUser)throw new Error('Administrator login could not be copied to the new company.');sessionStorage.setItem('aartha-session',String(sessionUser.id));await put('activeCompanyId',activeCompanyId);await persist();return {ok:true,company:state.company,active_company_id:activeCompanyId}}
if(method==='POST'&&path==='/api/company'){requireAdminAccess();state.company={...(state.company||{}),...body,id:1};await persist();return {ok:true}}
if(method==='POST'&&path==='/api/accounts'){const id=addAccount(body);await persist();return {id}}
if(method==='POST'&&path==='/api/vouchers/manual'){const r=manualVoucher(body);await persist();return r}
if(method==='GET'&&path==='/api/reports/trial-balance')return ledgerTrialBalance();
if(method==='GET'&&path==='/api/reports/gst-summary')return gstSummary();
 if(method==='PATCH'&&/^\/api\/(customers|vendors)\/\d+$/.test(path)){
  requireAdminAccess();
  const m=path.match(/^\/api\/(customers|vendors)\/(\d+)$/),kind=m[1],id=Number(m[2]),record=row(kind,id);
 if(!record)throw new Error((kind==='customers'?'Customer':'Vendor')+' not found.');
 const name=String(body.name??record.name??'').trim();if(!name)throw new Error('Name is required.');
 const phone=String(body.phone??record.phone??'').trim(),email=String(body.email??record.email??'').trim(),gstin=String(body.gstin??record.gstin??'').trim().toUpperCase();
  // Only details being changed are checked, so parties that already share a number can still be corrected.
  const gst=v=>String(v||'').trim().toUpperCase(),digits=v=>String(v||'').replace(/\D/g,''),newName=normalName(name)!==normalName(record.name),newGstin=gstin&&gstin!==gst(record.gstin),newPhone=digits(phone)&&digits(phone)!==digits(record.phone);
  const duplicate=state[kind].find(x=>Number(x.id)!==id&&((newName&&normalName(x.name)===normalName(name))||(newGstin&&gst(x.gstin)===gstin)||(newPhone&&digits(x.phone)===digits(phone))));
 if(duplicate)throw new Error('Another '+(kind==='customers'?'customer':'vendor')+' already has the same name, GSTIN or mobile number.');
 const before=structuredClone(record);
 Object.assign(record,{name,phone,email,gstin,state:String(body.state??record.state??'').trim(),address:String(body.address??record.address??'').trim(),contact_person:String(body.contact_person??record.contact_person??'').trim(),pan:String(body.pan??record.pan??'').trim().toUpperCase(),opening_balance:money(body.opening_balance??record.opening_balance??0),opening_side:body.opening_side==='Cr'?'Cr':body.opening_side==='Dr'?'Dr':record.opening_side||'Dr',updated_at:now()});
 push('audit_logs',{entity_type:kind,entity_id:id,action:'PARTY_DETAILS_UPDATED',reason:'Customer/vendor master details edited.',before,after:structuredClone(record),changed_by:sessionUser?.display_name||sessionUser?.username||'User',changed_at:now()});
 await persist();return {ok:true,id};
}
if(method==='POST'&&path==='/api/customers'||method==='POST'&&path==='/api/vendors'||method==='POST'&&path==='/api/products'){const t=path.split('/').pop(),id=addMaster(t,body);await persist();return {id}}
if(method==='POST'&&path==='/api/inventory/adjustments'){const r=createInventoryAdjustment(body||{});await persist();return r}
if(method==='POST'&&path==='/api/challans/inward'){const r=createChallan('Inward',body);await persist();return r}
if(method==='POST'&&path==='/api/challans/outward'){const r=createChallan('Outward',body);await persist();return r}
if(method==='POST'&&(path==='/api/sales'||path==='/api/purchases')){const r=createTxn(path==='/api/sales',body);await persist();return r}
if(method==='PUT'&&/^\/api\/(sales|purchases)\/\d+$/.test(path)){const m=path.match(/^\/api\/(sales|purchases)\/(\d+)$/),r=updateTxn(m[1]==='sales',Number(m[2]),body);await persist();return r}
if(method==='POST'&&/^\/api\/(sales|purchases)\/\d+\/cancel$/.test(path)){const m=path.match(/^\/api\/(sales|purchases)\/(\d+)\/cancel$/),r=cancelTxn(m[1]==='sales',Number(m[2]),body.reason||'');await persist();return r}
if(method==='POST'&&path==='/api/transactions/payment-batch'){const r=applyBillPayments(body.context_type==='sale',body.record_id,body.date,body.payments||[]);await persist();return r}
if(method==='POST'&&(path==='/api/sales/receipt'||path==='/api/purchases/payment')){const isSale=path==='/api/sales/receipt';const r=applyBillPayments(isSale,body.record_id,body.date,[{amount:body.amount,method:body.method,account:body.account,reference:body.reference}]);await persist();return r}
if(method==='POST'&&path==='/api/loans'){const r=await createLoan(body);await persist();return r}
if(method==='POST'&&path==='/api/loans/pay'){const l=row('loans',body.loan_id);if(!l)throw new Error('Loan not found.');const amount=money(body.amount);if(amount<=0||amount>l.outstanding+l.emi_amount*1.5)throw new Error('Check the repayment amount.');const sched=state.loan_schedule.find(x=>x.loan_id===l.id&&x.status!=='Paid');let rem=amount,ip=0,pp=0;if(sched){ip=Math.min(rem,money(sched.interest_due-sched.interest_paid));rem=money(rem-ip);pp=Math.min(rem,money(sched.principal_due-sched.principal_paid));rem=money(rem-pp);sched.interest_paid=money(sched.interest_paid+ip);sched.principal_paid=money(sched.principal_paid+pp);sched.status=sched.interest_paid>=sched.interest_due-.009&&sched.principal_paid>=sched.principal_due-.009?'Paid':'Part-paid'}pp=money(pp+Math.min(rem,l.outstanding-pp));l.outstanding=money(Math.max(0,l.outstanding-pp));l.status=l.outstanding<.01?'Closed':'Active';const dt=body.date||isoToday(),acc=body.account||'Bank - Main';push('loan_payments',{loan_id:l.id,payment_date:dt,amount,principal_component:pp,interest_component:ip,account_name:acc,reference:body.reference||''});journal(dt,`LOAN-${l.id}`,'Loan repayment', [['Loan Payable','Liability',pp,0],['Interest Expense','Expense',ip,0],[acc,'Bank',0,amount]]);l.next_due_date=state.loan_schedule.find(x=>x.loan_id===l.id&&x.status!=='Paid')?.due_date||'';await persist();return {outstanding:l.outstanding,principal_paid:pp,interest_paid:ip,status:l.status}}
if(method==='POST'&&path==='/api/investments/flow'){
 const inv=row('investments',body.investment_id);if(!inv)throw new Error('Investment not found.');const amount=money(body.amount),dt=body.date||isoToday(),acc=body.account||'Bank - Main',kind=body.flow_type||'Interest Received';if(amount<=0)throw new Error('Enter an amount greater than zero.');
 if(kind==='Principal Repaid'){
  if(inv.investment_type!=='Money Lent at Interest')throw new Error('Principal repayment is available for money lent at interest.');
  if(amount>Number(inv.principal_outstanding||0)+.009)throw new Error('Principal repayment cannot exceed the outstanding principal.');
  inv.principal_outstanding=money(Number(inv.principal_outstanding||0)-amount);if(inv.principal_outstanding<=.009){inv.principal_outstanding=0;inv.status='Closed'}
  journal(dt,`LEND-PR-${inv.id}`,'Principal repayment from '+(inv.counterparty||'borrower'),[[acc,'Bank',amount,0],['Loans & Advances (Asset)','Current Asset',0,amount]]);
 }else if(kind==='Valuation Update'){
  inv.current_value=amount;inv.valuation_date=dt;
 }else if(['Interest Received','Dividend Received','Rental Income'].includes(kind)){
  inv.actual_return=money(Number(inv.actual_return||0)+amount);
  journal(dt,`INV-INC-${inv.id}`,'Investment '+kind.toLowerCase(),[[acc,'Bank',amount,0],['Investment Income','Income',0,amount]]);
 }else if(kind==='Sale Proceeds'){
  const heldQty=Number(inv.quantity||0),soldQty=Number(body.sold_quantity||0);
  if(heldQty>0&&(!soldQty||soldQty<=0||soldQty>heldQty+.0001))throw new Error(`Enter a valid quantity to sell (maximum ${heldQty}).`);
  const fraction=heldQty>0?soldQty/heldQty:1;
  const remainingBasis=Number(inv.remaining_cost_basis??inv.amount??0),costPortion=money(remainingBasis*fraction);
  const currentValue=Number(inv.current_value||inv.amount||0),bookValue=money(currentValue*fraction),difference=money(amount-costPortion);
  const lines=[[acc,'Bank',amount,0],['Investments','Asset',0,costPortion]];
  if(difference>0)lines.push(['Investment Gain','Income',0,difference]);else if(difference<0)lines.push(['Investment Loss','Expense',Math.abs(difference),0]);
  journal(dt,`INV-SALE-${inv.id}`,'Investment asset sale',lines);
  inv.actual_return=money(Number(inv.actual_return||0)+difference);
  inv.realised_gain_loss=money(Number(inv.realised_gain_loss||0)+difference);
  inv.remaining_cost_basis=money(Math.max(0,remainingBasis-costPortion));
  inv.current_value=money(Math.max(0,currentValue-bookValue));
  if(heldQty>0)inv.quantity=money(Math.max(0,heldQty-soldQty));
  inv.status=(heldQty>0?inv.quantity<=.0001:inv.current_value<=.009)?'Closed':'Active';
  body._recorded_sold_quantity=soldQty||null;body._recorded_cost_basis=costPortion;
 }else throw new Error('Select a supported investment transaction.');
 push('investment_flows',{investment_id:inv.id,flow_date:dt,flow_type:kind,amount,quantity:body._recorded_sold_quantity||null,cost_basis:body._recorded_cost_basis||null,account_name:acc,reference:body.reference||'',notes:body.notes||''});await persist();return {ok:true,principal_outstanding:inv.principal_outstanding||0,actual_return:inv.actual_return||0,current_value:inv.current_value||0,remaining_quantity:inv.quantity||0,status:inv.status};
}
if(method==='POST'&&path==='/api/users'){requireAdminAccess();const username=String(body.username||'').trim().toLowerCase(),pw=String(body.password||''),role=String(body.role||'Staff').trim();if(username.length<3||pw.length<10)throw new Error('Username 3+ characters and password 10+ characters.');if(state.users.some(x=>x.username===username))throw new Error('That username is already in use.');if(!ACCESS_ROLES.includes(role)||role==='Owner')throw new Error('Choose a supported non-owner role.');if(role==='Admin'&&!isOwnerRole(sessionUser.role))throw new Error('Only the Owner can create an Admin account.');const hp=await hashPassword(pw);const id=push('users',{username,password_hash:hp.digest,salt:hp.salt,role,display_name:String(body.display_name||username).trim(),active:1,permission_overrides:{},created_at:now()});auditAccessChange('USER_CREATED',{}, {id,username,display_name:body.display_name||username,role,active:1},String(body.reason||''));await persist();return {id}}
if(method==='POST'&&path==='/api/tally/commit'){const r=commitTallyImport(body||{});await persist();return r}
if(method==='GET'&&path==='/api/tally/export/masters')return exportTallyMasters();
if(method==='GET'&&path==='/api/tally/export/vouchers')return exportTallyVouchers();
const partRoute=path.match(/^\/api\/service-jobs\/(\d+)\/parts$/);if(method==='POST'&&partRoute){const r=consumeServicePart(Number(partRoute[1]),body||{});await persist();return r}
const map={'/api/quotations':'quotations','/api/expenses':'expenses','/api/investments':'investments','/api/employees':'employees','/api/attendance':'attendance','/api/tasks':'tasks','/api/policies':'policies','/api/service-jobs':'service_jobs'};if(method==='POST'&&map[path]){const r=createSimple(map[path],body);await persist();return r}
if(method==='POST'&&path==='/api/import-csv'){const decoded=decodeURIComponent(escape(atob(body.file_base64||''))),lines=decoded.replace(/^\uFEFF/,'').split(/\r?\n/).filter(Boolean),head=parseCSVLine(lines.shift()||''),errors=[];let imported=0;lines.forEach((l,i)=>{try{const vals=parseCSVLine(l),d={};head.forEach((h,j)=>d[h]=vals[j]||'');addMaster(body.kind,d);imported++}catch(e){errors.push(`Row ${i+2}: ${e.message}`)}});await persist();return {ok:true,imported,errors}}
if(method==='PATCH'&&/^\/api\/attendance\/\d+$/.test(path)){
 const m=path.match(/^\/api\/attendance\/(\d+)$/),id=Number(m[1]);
 const originalEmp=Number(body.original_employee_id||0),originalDate=String(body.original_date||'');
 let r=id>0?row('attendance',id):null;
 if(!r&&originalEmp&&originalDate)r=state.attendance.find(x=>Number(x.employee_id)===originalEmp&&String(x.attendance_date||'')===originalDate)||null;
 if(!r)throw new Error('Attendance entry not found. Refresh the page and try again.');
 const eid=Number(body.employee_id||r.employee_id||0);const employee=row('employees',eid);
 if(!eid||!employee)throw new Error('Select a valid employee.');
 const date=String(body.date||r.attendance_date||'').trim();
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date))throw new Error('Select a valid attendance date.');
 const duplicate=state.attendance.find(x=>x!==r&&Number(x.employee_id)===eid&&String(x.attendance_date||'')===date);
 if(duplicate)throw new Error('Attendance for this employee and date already exists. Edit that existing entry instead.');
 r.employee_id=eid;r.attendance_date=date;r.status=body.status||r.status||'Present';r.check_in=body.check_in||'';r.check_out=body.check_out||'';r.notes=body.notes||'';r.updated_at=now();
 await persist();return {ok:true};
}
if(method==='PATCH'){const m=path.match(/^\/api\/(tasks|service-jobs|policies)\/(\d+)$/);if(m){const t={tasks:'tasks','service-jobs':'service_jobs',policies:'policies'}[m[1]],r=row(t,Number(m[2]));if(!r)throw new Error('Record not found.');if(m[1]==='service-jobs'){
 const beforeStatus=r.status||'Received';
 if(body.expected_status!==undefined&&beforeStatus!==body.expected_status)throw Error('Job status changed. Refresh and try again.');
 let customer=null,customerWasCreated=false,customerName='',customerPhone='';
 const hasCustomer=body.customer_name!==undefined||body.customer_phone!==undefined;
 if(hasCustomer){
  customerName=String(body.customer_name??r.customer_name??'').trim();customerPhone=String(body.customer_phone??r.customer_phone??'').trim();
  const phoneDigits=customerPhone.replace(/\D/g,''),normalizedPhone=phoneDigits.length===12&&phoneDigits.startsWith('91')?phoneDigits.slice(2):phoneDigits;
  if(!customerName)throw new Error('Enter the customer name for this job card.');
  if(normalizedPhone.length<10||normalizedPhone.length>15)throw new Error('Enter a valid customer number / mobile (10–15 digits).');
  customer=row('customers',Number(r.customer_id||0))||null;
  if(!customer){
   const matches=state.customers.filter(c=>{const digits=String(c.phone||'').replace(/\D/g,'');const normalized=digits.length===12&&digits.startsWith('91')?digits.slice(2):digits;return normalized&&normalized===normalizedPhone;});
   if(matches.length>1)throw new Error('More than one customer has this number. Select the correct existing customer before saving the job.');
   if(matches.length===1)customer=matches[0];
   else customerWasCreated=true;
  }
  const other=state.customers.find(c=>c!==customer&&String(c.phone||'').replace(/\D/g,'')===phoneDigits&&phoneDigits);
  if(other&&String(other.name||'').trim().toLowerCase()!==customerName.toLowerCase())throw new Error(`This number is already saved for “${other.name}”. Use a different number or update that customer record.`);
 }
 const nextDate=body.job_date!==undefined?String(body.job_date||'').trim():r.job_date||today();
 if(!/^\d{4}-\d{2}-\d{2}$/.test(nextDate))throw new Error('Select a valid job date.');
 const nextDevice=body.device!==undefined?String(body.device||'').trim():r.device||'';
 if(body.device!==undefined&&!nextDevice)throw new Error('Enter the device for this job card.');
 const nextComplaint=body.complaint!==undefined?String(body.complaint||'').trim():r.complaint||'';
 if(body.complaint!==undefined&&!nextComplaint)throw new Error('Enter the customer complaint / fault description.');
 if(hasCustomer){
  if(customerWasCreated){
   const customerId=push('customers',{name:customerName,phone:customerPhone,email:String(body.customer_email||r.customer_email||'').trim(),gstin:String(body.customer_gstin||r.customer_gstin||'').trim().toUpperCase(),state:String(body.customer_state||r.customer_state||'').trim(),address:String(body.customer_address||r.customer_address||'').trim(),opening_balance:0,opening_side:'Dr',contact_person:'',pan:'',created_at:now(),source:'Service Centre Job Card'});
   customer=row('customers',customerId);
  }else{
   customer.name=customerName;customer.phone=customerPhone;
   if(body.customer_email!==undefined)customer.email=String(body.customer_email||'').trim();
   if(body.customer_gstin!==undefined)customer.gstin=String(body.customer_gstin||'').trim().toUpperCase();
   if(body.customer_state!==undefined)customer.state=String(body.customer_state||'').trim();
   if(body.customer_address!==undefined)customer.address=String(body.customer_address||'').trim();
  }
  r.customer_id=customer.id;r.customer_name=customer.name;r.customer_phone=customer.phone||customerPhone;r.customer_email=customer.email||'';r.customer_gstin=customer.gstin||'';r.customer_state=customer.state||'';r.customer_address=customer.address||'';
 }
 Object.assign(r,{status:body.status||r.status||'In Progress',approval_status:body.approval_status??r.approval_status??'Pending',priority:body.priority??r.priority??'Normal',diagnosis:body.diagnosis??r.diagnosis??'',work_performed:body.work_performed??r.work_performed??'',parts_used:body.parts_used??r.parts_used??'',final_amount:money(body.final_amount??r.final_amount),technician:body.technician??r.technician??'',expected_delivery:body.expected_delivery??r.expected_delivery??'',expected_delivery_time:body.expected_delivery_time??r.expected_delivery_time??'',processor:body.processor??r.processor??'',ram:body.ram??r.ram??'',storage:body.storage??r.storage??'',graphics:body.graphics??r.graphics??'',operating_system:body.operating_system??r.operating_system??'',notes:body.notes??r.notes??'',updated_at:now()});
 if(body.job_date!==undefined)r.job_date=nextDate;
 if(body.job_type!==undefined)r.job_type=String(body.job_type||r.job_type||'Repair');
 if(body.device!==undefined)r.device=nextDevice;
 if(body.brand_model!==undefined)r.brand_model=String(body.brand_model||'');
 if(body.serial_no!==undefined)r.serial_no=String(body.serial_no||'');
 if(body.device_condition!==undefined)r.device_condition=String(body.device_condition||'');
 if(body.accessories_received!==undefined)r.accessories_received=String(body.accessories_received||'');
 if(body.complaint!==undefined)r.complaint=nextComplaint;
 if(body.estimate!==undefined)r.estimate=money(body.estimate);
 if(body.received!==undefined)r.received=money(body.received);
 const changes=[];if(beforeStatus!==r.status)changes.push(`Status changed from ${beforeStatus} to ${r.status}.`);if(body.approval_status&&body.approval_status!==r._last_approval_status)changes.push(`Customer approval: ${body.approval_status}.`);if(body.diagnosis!==undefined)changes.push('Diagnosis / assessment updated.');if(body.work_performed!==undefined)changes.push('Work performed updated.');if(body.parts_used!==undefined)changes.push('Parts / materials notes updated.');if(body.technician!==undefined)changes.push(`Technician assigned: ${body.technician||'Unassigned'}.`);if(body.final_amount!==undefined)changes.push(`Final estimate / charge updated to ${money(body.final_amount)}.`);if(hasCustomer)changes.push('Customer details updated.');if(body.job_date!==undefined||body.job_type!==undefined||body.device!==undefined||body.brand_model!==undefined||body.serial_no!==undefined||body.device_condition!==undefined||body.accessories_received!==undefined||body.complaint!==undefined)changes.push('Job card / device details updated.');if(body.estimate!==undefined||body.received!==undefined)changes.push('Estimate / advance updated.');
 r._last_approval_status=r.approval_status;
 if(changes.length)push('service_job_events',{job_id:r.id,event_type:beforeStatus!==r.status?'Status Update':'Job Update',status:r.status,details:changes.join(' '),created_by:sessionUser?.display_name||sessionUser?.username||'User',event_at:now()});
 }else Object.assign(r,m[1]==='tasks'?{status:body.status||'Open'}:{status:body.status||'Active'});await persist();return {ok:true}}}
if(method==='GET'&&path==='/api/open-data-folder')return {ok:!!dirHandle};throw new Error('Unsupported browser operation: '+method+' '+path)}
let localMutationQueue=Promise.resolve();
async function api(path,method='GET',body=null){
 await ready;
 const verb=String(method||'GET').toUpperCase();
 const run=async()=>{
  // A second tab must not recreate a removed company or overwrite a newer registry.
  if(verb!=='GET'&&!cloudRequested()&&dirHandle&&companyRegistry.length&&sessionUser&&path!=='/api/logout'){
   const disk=await readCompanyRegistry(dirHandle);
   if(!disk||disk.length!==companyRegistry.length||disk.some((c,i)=>c.id!==companyRegistry[i].id||c.data_file!==companyRegistry[i].data_file))
    throw Error('Company list changed. Reopen the workspace before saving.');
  }
  await refreshFromStorage();
  return dispatchApi(path,verb,body);
 };
 if(['POST','PATCH','PUT','DELETE'].includes(verb)&&!['/api/login','/api/logout'].includes(path)){
  if(navigator.locks?.request)return navigator.locks.request('aartha-workspace-write-lock',run);
  const next=localMutationQueue.then(run,run);localMutationQueue=next.catch(()=>{});return next;
 }
 return run();
}
function parseCSVLine(line){const out=[];let cur='',q=false;for(let i=0;i<line.length;i++){const c=line[i];if(c==='"'&&q&&line[i+1]==='"'){cur+='"';i++}else if(c==='"')q=!q;else if(c===','&&!q){out.push(cur);cur=''}else cur+=c}out.push(cur);return out}
function download(name,blob){const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),2000)}
async function verifyBackupBlob(blob,json,compressed){
 const source=compressed?blob.stream().pipeThrough(new DecompressionStream('gzip')):blob.stream();
 const reader=source.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
 let offset=0;
 try{
  while(true){
   const {done,value}=await reader.read();if(done)break;
   const text=decoder.decode(value,{stream:true});
   if(json.slice(offset,offset+text.length)!==text)return false;
   offset+=text.length;
  }
  const tail=decoder.decode();
  if(tail){if(json.slice(offset,offset+tail.length)!==tail)return false;offset+=tail.length}
  return offset===json.length;
 }catch(e){return false}
}
async function backupBlob(doPersist=true,jsonOverride=null){
 let json=typeof jsonOverride==='string'?jsonOverride:null;
 if(doPersist&&!cloudRequested())json=await persist();
 if(!state||state.schema!=='aartha-browser-db'||!Array.isArray(state.users)||(state.company!==undefined&&(!state.company||typeof state.company!=='object'||Array.isArray(state.company))))throw new Error('This file is not a valid AARTHA browser backup.');
 if(state.users.length===0&&!cloudRequested())throw new Error('Backup contains no user accounts and cannot be restored.');
 if(json===null)json=currentStateJson();
 let blob,name,compressed=false;
 if(typeof CompressionStream==='function'){
  const stream=new Blob([json]).stream().pipeThrough(new CompressionStream('gzip'));
  blob=await new Response(stream).blob();name=`AARTHA_Backup_${isoToday()}.aartha.gz`;compressed=true;
 }else{blob=new Blob([json],{type:'application/json'});name=`AARTHA_Backup_${isoToday()}.aartha`}
 // Verify the compressed bytes round-trip to exactly the saved JSON without reparsing a second full copy.
 if(!(await verifyBackupBlob(blob,json,compressed)))throw new Error('Backup verification failed.');
 return {blob,name,compressed,bytes:blob.size};
}
async function backupDownload(){const b=await backupBlob();download(b.name,b.blob);return {file:b.name,bytes:b.bytes,compressed:b.compressed}}
function base64ToBytes(b64){const raw=atob(String(b64||'')),out=new Uint8Array(raw.length);for(let i=0;i<raw.length;i++)out[i]=raw.charCodeAt(i);return out}
async function parseBackupBytes(bytes){
 let data=bytes instanceof Uint8Array?bytes:new Uint8Array(bytes);
 if(data.length>=2&&data[0]===0x1f&&data[1]===0x8b){
  if(typeof DecompressionStream!=='function')throw new Error('This AARTHA version cannot decompress this backup. Update AARTHA and try again.');
  const stream=new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'));
  data=new Uint8Array(await new Response(stream).arrayBuffer());
 }
 let parsed;try{parsed=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data))}catch(e){throw new Error('Backup file is damaged or is not a supported AARTHA backup. '+(e.message||''))}
 if(parsed.schema!=='aartha-browser-db'||!Array.isArray(parsed.users)||(parsed.company!==undefined&&(!parsed.company||typeof parsed.company!=='object'||Array.isArray(parsed.company))))throw new Error('This file is not a valid AARTHA browser backup.');
 if(parsed.users.length===0&&!cloudRequested())throw new Error('Backup contains no user accounts and cannot be restored.');
 return parsed;
}
async function parseBackupBase64(b64){return parseBackupBytes(base64ToBytes(b64))}
function csvExport(table){const rows=table==='sales'?state.sales.map(x=>({...x,customer:row('customers',x.customer_id)?.name||''})):table==='purchases'?state.purchases.map(x=>({...x,vendor:row('vendors',x.vendor_id)?.name||''})):state[table]||[];const cols=rows.length?Object.keys(rows[0]):[];const q=v=>'"'+String(v??'').replace(/"/g,'""')+'"';const content=[cols.map(q).join(','),...rows.map(r=>cols.map(k=>q(r[k])).join(','))].join('\r\n');download(`AARTHA_${table}.csv`,new Blob(['\uFEFF'+content],{type:'text/csv;charset=utf-8'}))}
async function createBackupFile(){const b=await backupBlob();if(dirHandle&&!cloudRequested()){const ok=await permission(dirHandle,true);if(ok){const stamp=new Date().toISOString().replace(/[:.]/g,'-'),name=b.compressed?`AARTHA_Backup_${stamp}.aartha.gz`:`AARTHA_Backup_${stamp}.aartha`;const fh=await dirHandle.getFileHandle(name,{create:true}),w=await fh.createWritable();await w.write(b.blob);await w.close();return `${name} (${b.bytes.toLocaleString()} bytes, verified)`}}download(b.name,b.blob);return `${b.name} (${b.bytes.toLocaleString()} bytes, verified)`}
async function writeAutomaticBackupToFolder(){if(cloudRequested())return {saved:false,reason:'cloud-workspace'};if(!dirHandle)return {saved:false,reason:'no-folder-selected'};try{const access=await dirHandle.queryPermission({mode:'readwrite'});if(access!=='granted')return {saved:false,reason:'folder-permission-not-granted'};const b=await backupBlob(),stamp=new Date().toISOString().replace(/[:.]/g,'-'),name=b.compressed?`AARTHA_Auto_${stamp}.aartha.gz`:`AARTHA_Auto_${stamp}.aartha`,fh=await dirHandle.getFileHandle(name,{create:true}),w=await fh.createWritable();await w.write(b.blob);await w.close();return {saved:true,name,bytes:b.bytes}}catch(e){console.warn('Automatic folder backup skipped:',e);return {saved:false,reason:e.message||'folder-write-failed'}}}
async function restoreFromBase64(b64){const parsed=await parseBackupBase64(b64);setState(parsed);migrateState();await persist();return {ok:true}}
let recoveryDbPromise=null,lastRecoverySnapshotAt=0;
function openRecoveryVault(){if(recoveryDbPromise)return recoveryDbPromise;recoveryDbPromise=new Promise((resolve,reject)=>{if(!('indexedDB'in window))return reject(new Error('IndexedDB is unavailable; automatic recovery points cannot be stored.'));const req=indexedDB.open('AARTHA_RECOVERY_VAULT',1);req.onupgradeneeded=()=>{const db=req.result;if(!db.objectStoreNames.contains('snapshots'))db.createObjectStore('snapshots',{keyPath:'id'})};req.onsuccess=()=>resolve(req.result);req.onerror=()=>{recoveryDbPromise=null;reject(req.error||new Error('Could not open AARTHA recovery storage.'))}});return recoveryDbPromise}
async function getRecoverySnapshots(){const db=await openRecoveryVault();return new Promise((resolve,reject)=>{const tx=db.transaction('snapshots','readonly'),rq=tx.objectStore('snapshots').getAll();rq.onsuccess=()=>resolve((rq.result||[]).sort((a,b)=>b.id-a.id).map(x=>({id:x.id,created_at:x.created_at,reason:x.reason,name:x.name,bytes:x.bytes})));rq.onerror=()=>reject(rq.error)})}
async function saveRecoverySnapshot(reason='automatic',force=false){if(cloudRequested())return {skipped:true,reason:'cloud-workspace'};if(!state||!Array.isArray(state.users)||!state.users.length)return {skipped:true,reason:'workspace-not-set-up'};if(!force&&Date.now()-lastRecoverySnapshotAt<10*60*1000)return {skipped:true,reason:'recent-snapshot'};const json=await persist();const b=await backupBlob(false,json);const db=await openRecoveryVault();const rec={id:Date.now(),created_at:now(),reason:String(reason||'automatic'),name:b.name,bytes:b.bytes,data:b.blob};await new Promise((resolve,reject)=>{const tx=db.transaction('snapshots','readwrite');tx.objectStore('snapshots').put(rec);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||new Error('Recovery snapshot could not be saved.'))});await trimRecoverySnapshots(db,5);lastRecoverySnapshotAt=Date.now();return {id:rec.id,created_at:rec.created_at,name:rec.name,bytes:rec.bytes,reason:rec.reason}}
async function trimRecoverySnapshots(db,keep){
 const store=db.transaction('snapshots','readonly').objectStore('snapshots');
 let ids=null;
 if(typeof store.getAllKeys==='function'){
  ids=await new Promise((resolve,reject)=>{const rq=store.getAllKeys();rq.onsuccess=()=>resolve(rq.result||[]);rq.onerror=()=>reject(rq.error)}).catch(()=>null);
 }
 if(ids===null){const all=await getRecoverySnapshotRecords();ids=all.map(x=>x.id)}
 for(const id of ids.slice().sort((a,b)=>Number(b)-Number(a)).slice(keep)){
  await new Promise((resolve,reject)=>{const tx=db.transaction('snapshots','readwrite');tx.objectStore('snapshots').delete(id);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error)})
 }
}
async function getRecoverySnapshotRecords(){const db=await openRecoveryVault();return new Promise((resolve,reject)=>{const tx=db.transaction('snapshots','readonly'),rq=tx.objectStore('snapshots').getAll();rq.onsuccess=()=>resolve((rq.result||[]).sort((a,b)=>b.id-a.id));rq.onerror=()=>reject(rq.error)})}
async function restoreRecoverySnapshot(id){if(cloudRequested())throw new Error('Local recovery points are not used for AARTHA Cloud workspaces. Create a manual backup instead.');const all=await getRecoverySnapshotRecords(),rec=all.find(x=>Number(x.id)===Number(id));if(!rec)throw new Error('Recovery point not found.');await saveRecoverySnapshot('before-restore',true);const parsed=await parseBackupBytes(new Uint8Array(await rec.data.arrayBuffer()));const previousUser=Number(sessionUser?.id||sessionStorage.getItem('aartha-session')||0);setState(parsed);migrateState();await persist();sessionUser=state.users.find(x=>Number(x.id)===previousUser&&x.active!==0)||null;return {ok:true,created_at:rec.created_at,company:state.company?.name||''}}
let ready=SERVER?Promise.resolve():load().catch(e=>{console.error(e);throw e});
async function installDesktopUpdate(version){
 if(!sessionUser||!isAdminRole(sessionUser.role)||!dirHandle)throw Error('An administrator and a connected data folder are required.');
 return navigator.locks.request('aartha-workspace-write-lock',async()=>{
 const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(state)));
 return window.desktop.updates.install(version,{name:activeDataFileName,hash:Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('')})
 })
}
if(SERVER)window.AARTHA_DB={serverView,serverAction};
else window.AARTHA_DB={api,installDesktopUpdate,effectiveAccess,accessRoles:Object.freeze([...ACCESS_ROLES]),accessActions:Object.freeze([...ACCESS_ACTIONS]),backupDownload,backupBlob,parseBackupBytes,csvExport,createBackupFile,restoreFromBase64,chooseFolder,previewTallyFile,commitTallyImport,exportTallyMasters,exportTallyVouchers,ledgerTrialBalance,gstSummary,getState:()=>state,folderLabel,refresh:refreshFromStorage,clientId,investmentAccruedInterest,saveRecoverySnapshot,getRecoverySnapshots,restoreRecoverySnapshot,writeAutomaticBackupToFolder,createLicenseRequest,isCloudMode:cloudRequested,movedToCloud,enterMovedCloud,isCloudActive:()=>cloudModeActive,cloudStatus:cloudPublicState,cloudLogin,cloudSetup,cloudLogout,cloudRefresh,useCloudMode,useLocalMode,cloudOrigin:cloudOriginLabel,cloudCompanies:cloudCompanyMeta};
})();
