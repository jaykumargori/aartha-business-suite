/* AARTHA Users & Permissions — company module controls, role templates and audit trail. */
(function(){
"use strict";
const modules=[
 {key:"sales",label:"Sales",desc:"Invoices, receipts and customer sales"},
 {key:"purchases",label:"Purchase",desc:"Vendor bills and supplier payments"},
 {key:"service",label:"Service Center",desc:"Service jobs, repairs and parts"},
 {key:"expenses",label:"Expenses",desc:"Business expenses and payments"},
 {key:"mediclaim",label:"Mediclaim",desc:"Mediclaim policies and renewals"},
 {key:"investments",label:"Investment",desc:"Investments, returns and capital"},
 {key:"inventory",label:"Inventory",desc:"Products, stock, serials and adjustments"},
 {key:"quotations",label:"Quotations",desc:"Estimates and quotations"},
 {key:"loans",label:"EMI / Loans",desc:"Loan schedules and repayments"},
 {key:"attendance",label:"Attendance & Team",desc:"Employees and attendance"},
 {key:"tasks",label:"Tasks",desc:"Assigned work and reminders"},
 {key:"insurance",label:"Insurance",desc:"Insurance policies and renewals"},
 {key:"accounts",label:"Accounts & Cashbook",desc:"Ledgers, journals and cashbook"},
 {key:"crm",label:"Customers & Vendors",desc:"Party masters and contact details"},
 {key:"reports",label:"Reports",desc:"Business and financial reports"},
 {key:"data",label:"Data Exchange",desc:"Tally import/export and CSV exchange"}
];
const actions=["view","create","edit","delete","approve","print","export"];
const actionLabels={view:"View",create:"Create",edit:"Edit",delete:"Delete",approve:"Approve",print:"Print",export:"Export"};
const roles=["Manager","Accountant","Sales Executive","Service Staff","Inventory Staff","Staff","Custom Role"];
const pageModules={sales:"sales",purchases:"purchases",quotations:"quotations",inventory:"inventory",service:"service",crm:"crm",expenses:"expenses",loans:"loans",investments:"investments",accounts:"accounts",attendance:"attendance",tasks:"tasks",insurance:"insurance",mediclaim:"mediclaim",reports:"reports",data:"data"};
const $=s=>document.querySelector(s);
const isAdmin=()=>["owner","admin"].includes(String(S.boot?.user?.role||"").toLowerCase());
function canView(key){return S.boot?.user?.permissions?.modules?.[key]===true}
function canPerform(key,action){return S.boot?.user?.permissions?.actions?.[key]?.[action]===true}
function labelFor(key){return modules.find(x=>x.key===key)?.label||key}
function clone(x){return JSON.parse(JSON.stringify(x||{}))}
function matrix(role,mode,userId){
 const cfg=S.accessControl||{},roleKey=String(role||"manager").toLowerCase();
 const source=mode==="user"?(S.accessUserOverrides||{}):(cfg.roles?.[roleKey]||{});
 return '<div class="access-matrix-wrap"><table class="access-matrix"><thead><tr><th>Module</th>'+actions.map(a=>'<th>'+actionLabels[a]+'</th>').join("")+'</tr></thead><tbody>'+
 modules.map(m=>'<tr><th><strong>'+m.label+'</strong><small>'+m.desc+'</small></th>'+actions.map(a=>{
  if(mode==="user"){
   const v=source[m.key]?.[a]||"inherit";
   return '<td><select aria-label="'+m.label+' '+actionLabels[a]+' override" onchange="setAccessUserOverride(\''+m.key+'\',\''+a+'\',this.value)"><option value="inherit" '+(v==="inherit"?"selected":"")+'>Inherit</option><option value="allow" '+(v==="allow"?"selected":"")+'>Allow</option><option value="deny" '+(v==="deny"?"selected":"")+'>Deny</option></select></td>';
  }
  const checked=source[m.key]?.[a]===true;
  return '<td><input type="checkbox" aria-label="'+role+' '+m.label+' '+actionLabels[a]+'" '+(checked?"checked":"")+' onchange="setAccessRolePermission(\''+roleKey+'\',\''+m.key+'\',\''+a+'\',this.checked)"></td>';
 }).join("")+'</tr>').join("")+'</tbody></table></div>';
}
function accessPage(){
 if(!isAdmin())return '<div class="card settings-card"><h3>Users & Permissions</h3><p>Only the Owner or an Admin can manage company modules, roles and user access.</p></div>';
 if(!S.accessControl)return '<div class="card settings-card"><h3>Users & Permissions</h3><p>Loading access settings…</p><button class="btn" onclick="loadAarthaAccessControl()">Refresh</button></div>';
 const cfg=S.accessControl,users=S.accessUsers||[],selected=users.find(u=>Number(u.id)===Number(S.accessSelectedUser)),selectedRole=S.accessRole||"manager";
 const moduleCards=modules.map(m=>'<label class="access-module-card"><input type="checkbox" '+(cfg.modules?.[m.key]!==false?"checked":"")+' onchange="setAarthaModuleEnabled(\''+m.key+'\',this.checked)"><span><strong>'+m.label+'</strong><small>'+m.desc+'</small></span><em class="'+(cfg.modules?.[m.key]!==false?"enabled":"disabled")+'">'+(cfg.modules?.[m.key]!==false?"Enabled":"Disabled")+'</em></label>').join("");
 const userRows=users.map(u=>'<tr><td><strong>'+esc(u.display_name||u.username)+'</strong><small class="access-subline">'+esc(u.username)+'</small></td><td>'+esc(u.role)+'</td><td><span class="access-status '+(u.active?"on":"off")+'">'+(u.active?"Active":"Disabled")+'</span></td><td>'+(String(u.role).toLowerCase()==="owner"?'<span class="access-protected">Protected owner</span>':'<button class="btn sm" onclick="selectAarthaAccessUser('+Number(u.id)+')">Configure</button>')+'</td></tr>').join("");
 const roleOpts=roles.map(r=>'<option value="'+r.toLowerCase()+'" '+(selectedRole===r.toLowerCase()?"selected":"")+'>'+r+'</option>').join("");
 const userRoleOpts=roles.map(r=>'<option value="'+r+'">'+r+'</option>').join("")+(String(S.boot.user.role).toLowerCase()==="owner"?'<option value="Admin">Admin</option>':"");
 const userOpts=users.filter(u=>String(u.role).toLowerCase()!=="owner").map(u=>'<option value="'+u.id+'" '+(selected&&Number(selected.id)===Number(u.id)?"selected":"")+'>'+esc(u.display_name||u.username)+' · '+esc(u.role)+'</option>').join("");
 const selectedEditor=selected?'<div class="access-user-editor"><div class="access-user-heading"><div><strong>'+esc(selected.display_name||selected.username)+'</strong><small>'+esc(selected.username)+' · '+esc(selected.role)+'</small></div><span class="access-status '+(selected.active?"on":"off")+'">'+(selected.active?"Active":"Disabled")+'</span></div><form id="accessUserForm" onsubmit="saveAarthaAccessUser(event)"><input type="hidden" name="id" value="'+selected.id+'"><div class="form-grid"><div class="field"><label>Display name</label><input name="display_name" value="'+esc(selected.display_name||"")+'" required></div><div class="field"><label>Username</label><input name="username" value="'+esc(selected.username||"")+'" minlength="3" required></div><div class="field"><label>Role</label><select name="role" id="accessUserRole">'+roles.map(r=>'<option value="'+r+'" '+(selected.role===r?"selected":"")+'>'+r+'</option>').join("")+(String(S.boot.user.role).toLowerCase()==="owner"?'<option value="Admin" '+(selected.role==="Admin"?"selected":"")+'>Admin</option>':"")+'</select></div><div class="field"><label>New password (optional)</label><input name="password" type="password" minlength="10" placeholder="Leave blank to keep current password"></div><div class="field"><label>Change reason (audit log)</label><input name="reason" placeholder="Why are these access changes needed?"></div><label class="access-active-toggle"><input type="checkbox" name="active" '+(selected.active?"checked":"")+'> Account active</label></div><h4>Individual permission overrides</h4><p class="module-note">Inherit uses the selected role settings. Allow or Deny changes access for this employee only.</p>'+matrix(selected.role,"user",selected.id)+'<div class="actions"><button class="btn primary" type="submit">Save user changes</button><button class="btn" type="button" onclick="clearAarthaAccessUser()">Close editor</button></div></form></div>':'<p class="module-note">Choose a team member to configure individual access. Individual overrides take priority over the role template.</p>';
 const auditRows=(S.accessAudit||[]).slice(0,60).map(a=>'<tr><td>'+esc(a.action||"Change")+'</td><td>'+esc(a.changed_by||a.created_by||a.actor||"Unknown")+'</td><td>'+esc((a.changed_at||a.event_at||a.created_at)?new Date(a.changed_at||a.event_at||a.created_at).toLocaleString("en-IN"):"—")+'</td><td>'+esc(a.reason||a.details||"—")+'</td></tr>').join("");
 return '<div class="access-page">'+
 '<div class="access-summary"><div><span class="eyebrow">COMPANY CONFIGURATION</span><h2>Users & Permissions</h2><p>Choose the modules this business uses, then control what each role and employee can do.</p></div><div class="access-summary-count"><strong>'+modules.filter(m=>cfg.modules?.[m.key]!==false).length+'</strong><small>of '+modules.length+' modules enabled</small></div></div>'+
 '<section class="card access-panel"><div class="access-panel-head"><div><h3>1 · Company module settings</h3><p>Disabled modules disappear from the navigation for every user. Their existing records remain safely stored.</p></div><div class="access-inline-actions"><button class="btn sm" onclick="setAllAarthaModules(true)">Enable all</button><button class="btn sm" onclick="setAllAarthaModules(false)">Disable all</button></div></div><div class="access-module-grid">'+moduleCards+'</div></section>'+
 '<section class="card access-panel"><div class="access-panel-head"><div><h3>2 · Team members</h3><p>Create individual logins and assign each person a role. The Owner account is protected.</p></div></div><div class="access-user-create"><form id="accessCreateUserForm" onsubmit="createAarthaAccessUser(event)"><div class="form-grid"><div class="field"><label>Employee display name</label><input name="display_name" placeholder="Full name" required></div><div class="field"><label>Username</label><input name="username" minlength="3" placeholder="Login username" required></div><div class="field"><label>Temporary password (10+ characters)</label><input name="password" type="password" minlength="10" required></div><div class="field"><label>Role</label><select name="role">'+userRoleOpts+'</select></div></div><button class="btn primary" type="submit">＋ Create user</button></form></div>'+ 
 '<div class="table-wrap"><table class="data-table"><thead><tr><th>Employee</th><th>Role</th><th>Status</th><th>Permissions</th></tr></thead><tbody>'+ (userRows||'<tr><td colspan="4">No users created yet.</td></tr>')+'</tbody></table></div>'+selectedEditor+'</section>'+
 '<section class="card access-panel"><div class="access-panel-head"><div><h3>3 · Role permission templates</h3><p>Configure View, Create, Edit, Delete, Approve, Print and Export rights for each role.</p></div><div class="field access-role-select"><label>Role template</label><select onchange="selectAarthaAccessRole(this.value)">'+roleOpts+'</select></div></div><div class="module-note">Owner and Admin accounts have administrator control and cannot be restricted by a role template. Module activation still applies to them.</div>'+matrix(selectedRole,"role")+'<div class="actions"><button class="btn primary" onclick="saveAarthaAccessControl()">Save module & role settings</button></div></section>'+
 '<section class="card access-panel"><div class="access-panel-head"><div><h3>4 · Permission audit log</h3><p>Tracks who created users, changed roles, enabled modules or changed permission settings.</p></div><button class="btn sm" onclick="loadAarthaAccessControl()">Refresh log</button></div>'+ (auditRows?'<div class="table-wrap"><table class="data-table"><thead><tr><th>Change</th><th>Changed by</th><th>Date & time</th><th>Reason</th></tr></thead><tbody>'+auditRows+'</tbody></table></div>':'<p class="module-note">No permission changes recorded yet.</p>')+'</section>'+
 '<div class="access-footer-note">Security note: permissions are checked in AARTHA’s local data API as well as the interface. Disabling a module hides it; it does not erase its data.</div></div>';
}
async function loadAarthaAccessControl(){
 try{const r=await api("/api/access-control");S.accessControl=r.config;S.accessUsers=r.users||[];S.accessAudit=r.audit||[];if(!S.accessRole)S.accessRole="manager";if(S.accessSelectedUser&&!S.accessUsers.some(u=>Number(u.id)===Number(S.accessSelectedUser)))S.accessSelectedUser=null;renderPage()}catch(e){toast(e.message,true)}
}
function setAarthaModuleEnabled(key,value){if(!S.accessControl)return;S.accessControl.modules[key]=!!value;renderPage()}
function setAllAarthaModules(value){if(!S.accessControl)return;modules.forEach(m=>S.accessControl.modules[m.key]=!!value);renderPage()}
function setAccessRolePermission(role,module,action,value){if(!S.accessControl)return;if(!S.accessControl.roles[role])S.accessControl.roles[role]={};if(!S.accessControl.roles[role][module])S.accessControl.roles[role][module]={};S.accessControl.roles[role][module][action]=!!value}
function selectAarthaAccessRole(role){S.accessRole=role;renderPage()}
async function saveAarthaAccessControl(){
 try{await api("/api/access-control","POST",{config:S.accessControl,reason:"Administrator saved company modules and role permission templates"});const r=await api("/api/access-control");S.accessControl=r.config;S.accessAudit=r.audit||[];await loadApp();if(S.page!=="settings"){S.page="settings";S.settingsSection="access"}renderPage();toast("Module and role permissions saved.")}catch(e){toast(e.message,true)}
}
async function createAarthaAccessUser(event){
 event.preventDefault();const form=event.target;if(!form.reportValidity())return;const d=Object.fromEntries(new FormData(form));try{await api("/api/users","POST",d);form.reset();await loadAarthaAccessControl();toast("User account created.")}catch(e){toast(e.message,true)}
}
function selectAarthaAccessUser(id){
 const u=(S.accessUsers||[]).find(x=>Number(x.id)===Number(id));if(!u)return;S.accessSelectedUser=Number(id);S.accessUserOverrides=clone(u.permission_overrides||{});renderPage()
}
function clearAarthaAccessUser(){S.accessSelectedUser=null;S.accessUserOverrides={};renderPage()}
function setAccessUserOverride(module,action,value){
 if(!S.accessUserOverrides)S.accessUserOverrides={};if(!S.accessUserOverrides[module])S.accessUserOverrides[module]={};
 if(value==="inherit")delete S.accessUserOverrides[module][action];else S.accessUserOverrides[module][action]=value;
 if(!Object.keys(S.accessUserOverrides[module]).length)delete S.accessUserOverrides[module];
}
async function saveAarthaAccessUser(event){
 event.preventDefault();const form=event.target;if(!form.reportValidity())return;const f=new FormData(form),id=Number(f.get("id"));
 const payload={display_name:f.get("display_name"),username:f.get("username"),role:f.get("role"),active:form.elements.active.checked,permission_overrides:S.accessUserOverrides||{},reason:f.get("reason")||""};
 if(f.get("password"))payload.password=f.get("password");
 try{await api("/api/users/"+id,"PATCH",payload);S.accessSelectedUser=null;S.accessUserOverrides={};await loadAarthaAccessControl();toast("User permissions updated.")}catch(e){toast(e.message,true)}
}
function applyNavigationAccess(){
 const nav=$("#nav");if(!nav||!S.boot)return;
 nav.querySelectorAll(".nav-item").forEach(b=>{const mod=pageModules[b.dataset.page];b.hidden=!!mod&&!canView(mod)});
 nav.querySelectorAll(".nav-label").forEach(label=>{let next=label.nextElementSibling,visible=false;while(next&&!next.classList.contains("nav-label")){if(next.classList.contains("nav-item")&&!next.hidden)visible=true;next=next.nextElementSibling}label.hidden=!visible});
}
const originalSettingsPage=window.settingsPage;
window.settingsPage=function(){
 if(S.settingsSection==="access")return accessPage();
 let html=originalSettingsPage?originalSettingsPage():"";
 if(isAdmin()&&html.includes('<div id="prefIndex">')){
  html=html.replace('<div id="prefIndex">','<div id="prefIndex"><section><h2 class="eyebrow">ACCESS CONTROL</h2><div class="pref-grid"><button class="card pref-card" data-pref="access"><span class="pref-symbol">♙</span><span class="pref-arrow">›</span><strong>Users & Permissions</strong><span>Enable company modules, manage team accounts, roles and detailed access rights.</span></button></div></section>');
 }
 return html;
};
const originalRenderPage=window.renderPage;
if(originalRenderPage)window.renderPage=function(){
 const mod=pageModules[S.page];
 if(mod&&!canView(mod)){S.page="dashboard";if(typeof toast==="function")toast("This module is disabled or not assigned to your account.",true)}
 const result=originalRenderPage.apply(this,arguments);applyNavigationAccess();return result;
};
const originalLoadApp=window.loadApp;
if(originalLoadApp)window.loadApp=async function(){const result=await originalLoadApp.apply(this,arguments);applyNavigationAccess();return result};
document.addEventListener("click",function(e){
 const el=e.target.closest("button,[role=button],a");
 if(el){const mod=pageModules[S.page],signal=((el.textContent||"")+" "+(el.getAttribute("aria-label")||"")+" "+(el.getAttribute("title")||"")+" "+(el.getAttribute("onclick")||"")).toLowerCase();let action="";if(/\bapprove\b|approval_status/.test(signal))action="approve";else if(/\bexport\b|\bcsv\b|tally.*export/.test(signal))action="export";else if(/\bprint\b|\bpdf\b/.test(signal))action="print";if(mod&&action&&!canPerform(mod,action)){e.preventDefault();e.stopImmediatePropagation();if(typeof toast==="function")toast("Your "+action+" permission is not enabled for "+labelFor(mod)+".",true);return}}
 if(S.page==="settings"&&e.target.closest('[data-pref="access"]'))setTimeout(loadAarthaAccessControl,0);
},true);
window.loadAarthaAccessControl=loadAarthaAccessControl;
window.setAarthaModuleEnabled=setAarthaModuleEnabled;
window.setAllAarthaModules=setAllAarthaModules;
window.setAccessRolePermission=setAccessRolePermission;
window.selectAarthaAccessRole=selectAarthaAccessRole;
window.saveAarthaAccessControl=saveAarthaAccessControl;
window.createAarthaAccessUser=createAarthaAccessUser;
window.selectAarthaAccessUser=selectAarthaAccessUser;
window.clearAarthaAccessUser=clearAarthaAccessUser;
window.setAccessUserOverride=setAccessUserOverride;
window.saveAarthaAccessUser=saveAarthaAccessUser;
window.AARTHA_ACCESS={canView,canPerform,applyNavigationAccess};
})();
