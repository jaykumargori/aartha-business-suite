/* AARTHA v1.0.4 accounting, GST and TallyPrime UI extension. */
(function(){
'use strict';
const STATES=[
['Andaman and Nicobar Islands','Andaman and Nicobar Islands'],['Andhra Pradesh','Andhra Pradesh'],['Arunachal Pradesh','Arunachal Pradesh'],['Assam','Assam'],['Bihar','Bihar'],['Chandigarh','Chandigarh'],['Chhattisgarh','Chhattisgarh'],['Dadra and Nagar Haveli and Daman and Diu','Dadra and Nagar Haveli and Daman and Diu'],['Delhi','Delhi'],['Goa','Goa'],['Gujarat','Gujarat'],['Haryana','Haryana'],['Himachal Pradesh','Himachal Pradesh'],['Jammu and Kashmir','Jammu and Kashmir'],['Jharkhand','Jharkhand'],['Karnataka','Karnataka'],['Kerala','Kerala'],['Ladakh','Ladakh'],['Lakshadweep','Lakshadweep'],['Madhya Pradesh','Madhya Pradesh'],['Maharashtra','Maharashtra'],['Manipur','Manipur'],['Meghalaya','Meghalaya'],['Mizoram','Mizoram'],['Nagaland','Nagaland'],['Odisha','Odisha'],['Puducherry','Puducherry'],['Punjab','Punjab'],['Rajasthan','Rajasthan'],['Sikkim','Sikkim'],['Tamil Nadu','Tamil Nadu'],['Telangana','Telangana'],['Tripura','Tripura'],['Uttar Pradesh','Uttar Pradesh'],['Uttarakhand','Uttarakhand'],['West Bengal','West Bengal']
];
const STATE_CODE={ 'Jammu and Kashmir':'01','Himachal Pradesh':'02','Punjab':'03','Chandigarh':'04','Uttarakhand':'05','Haryana':'06','Delhi':'07','Rajasthan':'08','Uttar Pradesh':'09','Bihar':'10','Sikkim':'11','Arunachal Pradesh':'12','Nagaland':'13','Manipur':'14','Mizoram':'15','Tripura':'16','Meghalaya':'17','Assam':'18','West Bengal':'19','Jharkhand':'20','Odisha':'21','Chhattisgarh':'22','Madhya Pradesh':'23','Gujarat':'24','Dadra and Nagar Haveli and Daman and Diu':'26','Maharashtra':'27','Karnataka':'29','Goa':'30','Lakshadweep':'31','Kerala':'32','Tamil Nadu':'33','Puducherry':'34','Andaman and Nicobar Islands':'35','Telangana':'36','Andhra Pradesh':'37','Ladakh':'38'};
const CODE_STATE=Object.fromEntries(Object.entries(STATE_CODE).map(([k,v])=>[v,k]));
const stateOptions=(includeBlank=true)=>[...(includeBlank?[['','Select state']]:[]),...STATES];
const stateCode=(s)=>STATE_CODE[String(s||'').trim()]||(/^\d{2}$/.test(String(s||''))?String(s):'');
const stateNameFromGSTIN=(gstin)=>CODE_STATE[String(gstin||'').trim().slice(0,2)]||'';
const sum=(arr,fn)=>arr.reduce((a,x)=>a+Number(fn(x)||0),0);
const getAccountName=(id)=>D().accounts.find(a=>a.id===Number(id))?.name||'—';

// First-time setup captures the registered business state for intra/inter-state GST.
window.showSetup=function(s){
 $('#authCard').innerHTML=`<h1>Set up your AARTHA workspace</h1><p>Create your Owner login and enter your business GST details. Your business state is used to calculate CGST/SGST or IGST on GST invoices.</p><div class="auth-data-path"><b>Database folder</b><br>${esc(s.data_folder)}<br><br><button class="btn sm" type="button" onclick="changeFolderFromAuth()">Choose another folder</button></div><form id="setupForm"><div class="form-grid">${field('Business / Company Name','company_name','text','NEXT IT | THE TECH STORE','required')}${field('GSTIN (optional)','gstin','text','')}${selectField('Registered business state','state',stateOptions(), '')}${field('Owner display name','display_name','text','Owner','required')}${field('Username','username','text','admin','required minlength="3"')}${passwordField('password','Password (minimum 10 characters)','new-password')}${passwordField('confirm','Confirm password','new-password')}</div><p class="module-note">Your password is stored as a salted PBKDF2 hash. The business state is required before a GST invoice can be saved.</p><button class="btn primary" style="width:100%;margin-top:12px" type="submit">Create owner account & open AARTHA</button></form><div id="authLicense"></div>`;renderAuthLicense(s.license);
 $('#setupForm').onsubmit=async e=>{e.preventDefault();const f=new FormData(e.target);if(f.get('password')!==f.get('confirm'))return toast('Passwords do not match.',true);if(!f.get('state'))return toast('Select your registered business state.',true);try{await api('/api/setup','POST',Object.fromEntries(f));await loadApp()}catch(err){toast(err.message,true)}};
};

// Shared sales and purchase drawer, including place of supply for GST.
window.openTransaction=async function(kind,challanId=null,selectedPartyId=null,editId=null){
 // Re-read saved customers, vendors and items first; if that fails, bill with the ones already loaded.
 try{S.boot=await api('/api/bootstrap')}catch(e){if(!S.boot)return}
 S.modalKind=kind;const sale=kind==='sale',raw=S.boot?.data||D(),existing=editId!==null&&editId!==undefined&&String(editId)!==''?(sale?raw.sales:raw.purchases).find(x=>String(x.id)===String(editId)):null;if(editId&&!existing)return toast('Bill not found in this company database. Refresh AARTHA and try again.',true);const existingItems=existing?(sale?raw.sale_items:raw.purchase_items).filter(x=>String(x[sale?'sale_id':'purchase_id'])===String(editId)):[];const linkedChallan=challanId?(D().challans||[]).find(x=>Number(x.id)===Number(challanId)):(existing&&(existing.outward_challan_id||existing.inward_challan_id)?(raw.challans||[]).find(x=>Number(x.id)===Number(existing.outward_challan_id||existing.inward_challan_id)):null);if(challanId&&!linkedChallan)return toast('Linked challan not found.',true);if(linkedChallan&&linkedChallan.status==='Invoiced'&&!existing)return toast('This challan has already been invoiced.',true);const parties=sale?raw.customers:raw.vendors,partyName=sale?'Customer':'Vendor';
 const defaultNum=existing?(sale?existing.invoice_no:existing.bill_no):(sale?'SI-':'PI-')+String((sale?D().sales.length:D().purchases.length)+1).padStart(5,'0');
 const partyOptions=parties.map(p=>`<option value="${p.id}" ${(linkedChallan&&Number(linkedChallan.party_id)===Number(p.id))||(!linkedChallan&&selectedPartyId&&Number(selectedPartyId)===Number(p.id))||(existing&&Number(existing[sale?'customer_id':'vendor_id'])===Number(p.id))?'selected':''} data-search="${esc([p.name,p.gstin,p.phone,p.email].filter(Boolean).join(' ').toLowerCase())}">${esc(p.name)}${p.gstin?' · '+esc(p.gstin):''}${p.phone?' · '+esc(p.phone):''}</option>`).join('');
 const companyState=S.boot.company.state||'';
 const body=`<form id="txForm"><input type="hidden" name="challan_id" value="${linkedChallan?linkedChallan.id:''}"><input type="hidden" name="edit_id" value="${existing?existing.id:''}">${linkedChallan?`<div class="info-strip">${existing?'Editing invoice linked to':'Creating invoice against'} ${esc(linkedChallan.challan_no)}. Goods, quantities and serials are locked to the challan so stock is not updated twice.</div>`:''}<div class="form-section bill-heading">${sale?'Invoice':'Purchase'} details</div><div class="form-grid"><div class="field"><label>${sale?'Invoice number':'AARTHA bill number'}</label><input name="docno" value="${esc(defaultNum)}" required ${existing?'readonly title="Posted bill number cannot be changed"':''}></div><div class="field"><label>${sale?'Invoice date':'Purchase date'}</label><input type="date" name="date" value="${esc(existing?.bill_date||today())}" required></div><div class="field"><label>Payment due date (optional)</label><input type="date" name="due_date" value="${esc(existing?.due_date||'')}"></div><div class="field"><label>Bill type</label><select name="bill_type" id="billType"><option value="GST" ${existing?.bill_type==='GST'?'selected':''}>GST bill</option><option value="Non-GST" ${(existing?existing.bill_type!=='GST':newBillIsNonGST(kind))?'selected':''}>Non-GST bill</option></select></div></div>
 <div class="form-section">${partyName} details</div><div class="form-grid"><div class="field"><label>Find ${partyName.toLowerCase()}</label><input id="partySearch" type="search" placeholder="Name, mobile or GSTIN" autocomplete="off"><small id="partySearchStatus" role="status">${parties.length} ${sale?'Sundry Debtors / Sales customers':'Sundry Creditors / Purchase vendors'} available.</small></div><div class="field"><label>Select existing ${partyName.toLowerCase()}</label><select name="party_id" id="partySelect"><option value="">Choose ${partyName.toLowerCase()}…</option>${partyOptions}</select></div><div class="field"><label>${sale?'Customer':'Vendor'} invoice reference</label><input name="party_invoice" value="${esc(existing?.vendor_invoice_no||'')}" placeholder="${sale?'Optional reference':'Supplier invoice / bill number'}"></div><div class="field"><label>Place of supply state</label><select name="place_of_supply_state" id="placeOfSupplyState">${stateOptions().map(o=>`<option value="${esc(o[0])}" ${String(o[0])===String(companyState)?'selected':''}>${esc(o[1])}</option>`).join('')}</select></div></div>
 <details id="partyDetails"><summary id="partyHeading">＋ New ${partyName.toLowerCase()}</summary><div class="form-grid" style="margin-top:9px"><div class="field"><label>${partyName} name</label><input name="new_party_name" id="newPartyName" placeholder="Enter ${partyName.toLowerCase()} name"></div><div class="field"><label>GSTIN</label><input name="new_party_gstin" id="newPartyGstin" placeholder="GSTIN"></div><div class="field"><label>Mobile</label><input name="new_party_phone" id="newPartyPhone" placeholder="Mobile number"></div><div class="field"><label>Email</label><input name="new_party_email" id="newPartyEmail" type="email" placeholder="Email address"></div><div class="field"><label>Party state</label><select name="new_party_state" id="newPartyState">${stateOptions().map(o=>`<option value="${esc(o[0])}">${esc(o[1])}</option>`).join('')}</select></div><div class="field full"><label>Billing address</label><textarea name="new_party_address" id="newPartyAddress" rows="2" placeholder="Billing address"></textarea></div></div></details>
 <div class="form-section">Products & services</div><div class="toolbar"><span class="module-note">Select a saved item or add a new product/service from this screen.</span><button type="button" class="btn sm" onclick="toggleQuickProduct()">＋ Quick create item</button></div>
 <div class="info-strip ${sale?'':'hidden'}" id="negativeInfo">Sales are allowed when available stock is zero or negative. Stock will show the resulting negative quantity.</div>
 <div id="quickProductBox" class="card panel hidden" style="margin-bottom:12px;padding:13px;background:#f9fbfd"><div class="form-grid three">${field('New item name','qp_name')}${selectField('Item type','qp_kind',[['product','Product'],['service','Service']])}${field('HSN / SAC','qp_hsn')}${field('Barcode / SKU','qp_barcode','text','','autocomplete="off"')}${field('Unit of measure','qp_unit','text','Nos')}${field('Selling rate (₹)','qp_rate','number','0','step="0.01"')}${field('Purchase cost (₹)','qp_cost','number','0','step="0.01"')}${field('GST %','qp_gst','number','18','step="0.01"')}</div><label class="switch-row" style="margin-top:8px"><input type="checkbox" name="qp_serial"> Track serial number</label><button type="button" class="btn sm primary" style="margin-top:9px" onclick="quickCreateProduct()">Save item to catalogue</button></div>
 <div class="table-wrap"><table class="line-table"><thead><tr><th>Product / Service</th><th>HSN / SAC</th><th>Qty</th><th>Unit</th><th>Rate</th><th>Discount</th><th>GST %</th><th>Serial numbers</th><th>Amount</th><th></th></tr></thead><tbody id="lineRows"></tbody></table></div><button type="button" class="btn sm" style="margin-top:8px" onclick="addLine()">＋ Add another line</button>
 <div class="card panel" style="margin-top:14px"><div class="form-section">Bill summary</div><div class="totals-box"><div class="total-row"><span>Taxable subtotal</span><b id="sumSubtotal">₹0.00</b></div><div class="total-row"><span id="sumTaxLabel">GST</span><b id="sumTax">₹0.00</b></div><div class="total-row" id="sumTaxSplitRow"><span id="sumTaxSplitLabel">CGST + SGST</span><b id="sumTaxSplit">₹0.00</b></div><div class="total-row grand"><span>Grand total</span><b id="sumTotal">₹0.00</b></div></div><p class="module-note" style="margin:8px 0 0">${existing?'Existing payment entries are retained. The revised total must cover payments already recorded.':'After saving, record payment now or leave the balance outstanding.'}</p><p class="module-note">${sale?'Sales update inventory, receivables and sales ledgers.':'Purchases update inventory, payables and purchase ledgers.'}</p></div><div class="field" style="margin-top:12px"><label>Notes (optional)</label><textarea name="notes" placeholder="Reference, delivery instructions or remarks">${esc(existing?.notes||'')}</textarea>${existing?'<div class="field" style="margin-top:10px"><label>Reason for correction (required for audit history)</label><input name="edit_reason" required placeholder="e.g. Corrected quantity / GST / rate"></div>':''}</div></form>`;
 const foot=`<div class="drawer-total">Bill total<b id="drawerTotal" aria-live="polite"></b></div><div class="actions"><button class="btn" onclick="closeModal()">Cancel</button><button class="btn primary" onclick="submitTransaction()">${existing?'Save corrections':'Save '+(sale?'Sales':'Purchase')+' Bill'}</button></div>`;
 modal(existing?(sale?'Edit Sales Bill':'Edit Purchase Bill'):(sale?'New Sales Bill':'New Purchase Bill'),body,foot);addLine();$('#billType').addEventListener('change',changeBillType);
 $('#partySearch').addEventListener('input',()=>{const input=$('#partySearch'),select=$('#partySelect');filterPartySelect(input,select,$('#partySearchStatus'));if(input.value.trim()&&select.selectedOptions[0]?.hidden){select.value='';select.dispatchEvent(new Event('change',{bubbles:true}))}});
 $('#partySearch').addEventListener('keydown',e=>{const input=$('#partySearch'),select=$('#partySelect');if(e.key==='Escape'){e.preventDefault();input.value='';filterPartySelect(input,select,$('#partySearchStatus'));return}if(e.key!=='Enter')return;e.preventDefault();const first=[...select.options].slice(1).find(o=>!o.hidden);if(!first){toast('No matching '+partyName.toLowerCase()+' found.',true);return}select.value=first.value;select.dispatchEvent(new Event('change',{bubbles:true}));$('#lineRows .line-item-search')?.focus();});
 const syncPartyDetails=()=>{
 const p=parties.find(x=>Number(x.id)===Number($('#partySelect').value));
 $('#partyHeading').textContent=p?'View '+partyName.toLowerCase()+' details':'＋ New '+partyName.toLowerCase();
 $('#newPartyName').closest('.field').hidden=!!p;
 if(p)$('#newPartyName').value='';
 const fields=[['#newPartyGstin',p?.gstin||''],['#newPartyPhone',p?.phone||''],['#newPartyEmail',p?.email||''],['#newPartyAddress',p?.address||'']];for(const [sel,val] of fields){$(sel).value=val;$(sel).readOnly=!!p;$(sel).title=p?'Loaded from the selected TallyPrime party ledger':'Enter details for the new party';}$('#newPartyName').readOnly=!!p;$('#newPartyState').disabled=!!p;const st=p?(p.state||stateNameFromGSTIN(p.gstin)||''):'';$('#newPartyState').value=st;$('#newPartyState').title=p?'Loaded from the selected TallyPrime party ledger':'Select the new party state';if(p&&st)$('#placeOfSupplyState').value=st;updateTotals()};
 $('#partySelect').addEventListener('change',syncPartyDetails);if($('#partySelect').value)syncPartyDetails();
 $('#newPartyState').addEventListener('change',()=>{if($('#newPartyState').value)$('#placeOfSupplyState').value=$('#newPartyState').value;updateTotals()});
 $('#placeOfSupplyState').addEventListener('change',updateTotals);if(existing){const party=parties.find(x=>Number(x.id)===Number(existing[sale?'customer_id':'vendor_id']));const st=existing.place_of_supply_state||party?.state||stateNameFromGSTIN(party?.gstin)||companyState;$('#placeOfSupplyState').value=st;if(party)$('#newPartyState').value=party.state||stateNameFromGSTIN(party.gstin)||'';}updateTotals();if(existing){for(let i=0;i<existingItems.length;i++){if(i>0)addLine();const line=$$('#lineRows tr')[i],item=existingItems[i],sel=line.querySelector('.line-product');sel.value=String(item.product_id);lineSelected(sel);line.querySelector('.line-qty').value=Number(item.qty);line.querySelector('.line-rate').value=Number(item.rate);line.querySelector('.line-discount').value=Number(item.discount||0);line.querySelector('.line-gst').value=Number(item.gst_percent||0);line.querySelector('.line-hsn').value=item.hsn||'';line.querySelector('.line-serial').value=(item.serials||[]).join(', ');}updateTotals();}if(linkedChallan){for(let i=0;i<(linkedChallan.items||[]).length;i++){const item=linkedChallan.items[i];if(i>0)addLine();const line=$$('#lineRows tr')[i],sel=line.querySelector('.line-product');sel.value=String(item.product_id);lineSelected(sel);line.querySelector('.line-qty').value=Number(item.qty);line.querySelector('.line-serial').value=(item.serials||[]).join(', ');sel.disabled=true;line.querySelector('.line-qty').readOnly=true;line.querySelector('.line-serial').readOnly=true;}updateTotals()}
};
window.updateTotals=function(){const type=$('#billType')?.value||'GST';let sub=0,tax=0;$$('#lineRows tr').forEach(tr=>{const q=Number(tr.querySelector('.line-qty').value||0),r=Number(tr.querySelector('.line-rate').value||0),d=Number(tr.querySelector('.line-discount').value||0),g=type==='GST'?Number(tr.querySelector('.line-gst').value||0):0;const base=Math.max(0,q*r-d);const lineTax=base*g/100;tr.querySelector('.line-amount').textContent=currency(base+lineTax);sub+=base;tax+=lineTax});const company=S.boot?.company?.state||'',place=$('#placeOfSupplyState')?.value||company;const intra=stateCode(company)&&stateCode(place)&&stateCode(company)===stateCode(place);$('#sumSubtotal').textContent=currency(sub);$('#sumTax').textContent=currency(tax);$('#sumTaxLabel').textContent=type==='GST'?(intra?'GST (CGST + SGST)':'GST (IGST)'):'GST';$('#sumTaxSplitLabel').textContent=type==='GST'?(intra?'CGST + SGST':'IGST'):'GST not applicable';$('#sumTaxSplit').textContent=type==='GST'?(intra?`${currency(tax/2)} + ${currency(tax-tax/2)}`:currency(tax)):currency(0);$('#sumTaxSplitRow').style.display=type==='GST'?'flex':'none';$('#sumTotal').textContent=currency(sub+tax);$('#drawerTotal').textContent=$('#sumTotal').textContent};
window.submitTransaction=async function(){const form=$('#txForm');if(!form.reportValidity())return;const sale=S.modalKind==='sale',f=new FormData(form),lines=[];let invalid=false;$$('#lineRows tr').forEach(tr=>{const sel=tr.querySelector('.line-product');if(!sel.value){invalid=true;return}const serials=tr.querySelector('.line-serial').value.split(/[\n,]/).map(x=>x.trim()).filter(Boolean);lines.push({product_id:Number(sel.value),hsn:tr.querySelector('.line-hsn').value,unit:tr.querySelector('.line-unit').textContent||'Nos',qty:Number(tr.querySelector('.line-qty').value),rate:Number(tr.querySelector('.line-rate').value),discount:Number(tr.querySelector('.line-discount').value),gst_percent:Number(tr.querySelector('.line-gst').value),serials})});if(invalid||!lines.length)return toast('Select a product or service on every bill line.',true);const partyId=f.get('party_id'),newName=String(f.get('new_party_name')||'').trim();if(!partyId&&!newName){$('#partyDetails').open=true;$('#newPartyName').focus();return toast(`Select or enter a new ${sale?'customer':'vendor'}.`,true)}if(partyId&&newName)return toast('Choose either an existing party or enter a new party, not both.',true);const pos=f.get('place_of_supply_state')||f.get('new_party_state')||'';const editId=Number(f.get('edit_id')||0),editReason=String(f.get('edit_reason')||'').trim();if(editId&&!editReason)return toast('Enter a reason for this correction.',true);const data={date:f.get('date'),due_date:f.get('due_date')||'',challan_id:f.get('challan_id')?Number(f.get('challan_id')):null,bill_type:f.get('bill_type'),place_of_supply_state:pos,items:lines,payments:[],notes:f.get('notes'),edit_reason:editReason};if(sale){data.invoice_no=f.get('docno');if(partyId)data.customer_id=Number(partyId);else data.new_customer={name:newName,gstin:f.get('new_party_gstin'),phone:f.get('new_party_phone'),email:f.get('new_party_email'),state:f.get('new_party_state')||pos,address:f.get('new_party_address')}}else{data.bill_no=f.get('docno');data.vendor_invoice_no=f.get('party_invoice');if(partyId)data.vendor_id=Number(partyId);else data.new_vendor={name:newName,gstin:f.get('new_party_gstin'),phone:f.get('new_party_phone'),email:f.get('new_party_email'),state:f.get('new_party_state')||pos,address:f.get('new_party_address')}}try{const base=sale?'/api/sales':'/api/purchases',r=await api(editId?`${base}/${editId}`:base,editId?'PUT':'POST',data);closeModal();await loadApp();toast(editId?`${sale?'Sales invoice':'Purchase bill'} corrected. Existing payments retained; remaining balance ${currency(r.balance)}.`:`${sale?'Sales invoice':'Purchase bill'} ${sale?r.invoice_no:r.bill_no} saved.`);if(!editId)openBillPaymentModal(sale?'sale':'purchase',r.id)}catch(e){toast(e.message,true)}};

// Ledger master and manual journal entry controls.
window.accountsPage=function(){const ac=D().accounts||[],entries=D().journal_entries||[];const tb=ac.map(a=>{const net=Number(a.closing_balance||0),dr=Math.max(0,net),cr=Math.max(0,-net);return `<tr><td><strong>${esc(a.name)}</strong></td><td>${esc(a.group_name||a.type||'—')}</td><td>${a.opening_balance?currency(a.opening_balance)+' '+esc(a.opening_side||'Dr'):'—'}</td><td>${currency(a.debit||0)}</td><td>${currency(a.credit||0)}</td><td>${dr?currency(dr):'—'}</td><td>${cr?currency(cr):'—'}</td></tr>`});const totalDr=sum(ac,a=>Math.max(0,Number(a.closing_balance||0))),totalCr=sum(ac,a=>Math.max(0,-Number(a.closing_balance||0)));const unbalanced=Math.abs(totalDr-totalCr)>.02;return Registers.page(`${pageHead('FINANCIAL CONTROL','Accounts & Cashbook','Chart of accounts, double-entry journals and trial balance.',`<button class="btn" onclick="exportTrialBalance()">↓ Trial balance CSV</button><button class="btn" onclick="openManualJournal()">＋ Journal voucher</button><button class="btn primary" onclick="openLedgerModal()">＋ Add ledger</button>`)}<div class="stat-grid">${stat('Total ledgers',ac.length,'Chart of accounts','▤')}${stat('Trial balance · Debit',currency(totalDr),'Net debit balances','Dr')}${stat('Trial balance · Credit',currency(totalCr),'Net credit balances','Cr')}${stat('Journal vouchers',entries.length,'Posted entries','JV')}</div>${unbalanced?`<div class="info-strip" style="margin-bottom:13px">Trial balance has an opening or posting difference of <b>${currency(Math.abs(totalDr-totalCr))}</b>. Review imported opening balances before relying on this report.</div>`:`<div class="info-strip" style="margin-bottom:13px">Trial balance is currently balanced. AARTHA records a double-entry journal for supported transactions.</div>`}`, [
  Registers.list('Chart of accounts', 'Group', ['Ledger','Group','Opening balance','Debits','Credits','Closing Dr','Closing Cr'],tb,'Add your first ledger.'),
  Registers.list('Journal', 'Type', ['Date','Voucher No.','Type','Narration'],entries.slice().reverse().map(x=>`<tr><td>${esc(x.entry_date)}</td><td><strong>${esc(x.reference||'—')}</strong></td><td>${esc(x.voucher_type||'System')}</td><td>${esc(x.narration||'')}</td></tr>`),'No journal entries yet.')
])};
window.openLedgerModal=function(){const groups=D().account_groups||[];const body=`<form id="ledgerForm"><div class="form-grid">${field('Ledger name','name','text','','required')}${selectField('Under group','group_name',groups.map(x=>[x.name,x.name]),'Sundry Debtors')}${field('Opening balance (₹)','opening_balance','number','0','min="0" step="0.01"')}${selectField('Opening balance side','opening_side',[['Dr','Debit (Dr)'],['Cr','Credit (Cr)']],'Dr')}</div><p class="module-note">Create the ledger here; it becomes available in accounts and accounting reports. Use opening balances only for migration or opening-of-books setup.</p></form>`;modal('Create ledger',body,`<div class="actions"><button class="btn" onclick="closeModal()">Cancel</button><button class="btn primary" onclick="submitLedger()">Save ledger</button></div>`,true)};
window.submitLedger=async function(){const f=$('#ledgerForm');if(!f.reportValidity())return;const data=Object.fromEntries(new FormData(f));try{await api('/api/accounts','POST',data);closeModal();await loadApp();toast('Ledger created.')}catch(e){toast(e.message,true)}};
window.openManualJournal=function(){const body=`<form id="manualJournalForm"><div class="form-grid">${field('Date','date','date',today(),'required')}${selectField('Voucher type','voucher_type',[['Journal','Journal'],['Contra','Contra'],['Payment','Payment'],['Receipt','Receipt'],['Opening Balance','Opening Balance']],'Journal')}${field('Reference / voucher no.','reference')}${field('Narration','narration')}</div><div class="form-section" style="margin-top:12px">Voucher entries</div><div class="table-wrap"><table class="line-table"><thead><tr><th>Ledger</th><th>Debit (₹)</th><th>Credit (₹)</th><th></th></tr></thead><tbody id="manualJournalRows"></tbody></table></div><button type="button" class="btn sm" style="margin-top:8px" onclick="addJournalLine()">＋ Add line</button><div class="info-strip" style="margin-top:10px">Total debit and credit must match exactly before posting.</div></form>`;modal('New accounting voucher',body,`<div class="actions"><button class="btn" onclick="closeModal()">Cancel</button><button class="btn primary" onclick="submitManualJournal()">Validate & post voucher</button></div>`);addJournalLine();addJournalLine()};
window.addJournalLine=function(){const tb=$('#manualJournalRows');if(!tb)return;const opts=(D().accounts||[]).map(a=>`<option value="${a.id}">${esc(a.name)}</option>`).join('');const tr=document.createElement('tr');tr.innerHTML=`<td><select class="j-account"><option value="">Select ledger…</option>${opts}</select></td><td><input class="j-debit" type="number" min="0" step="0.01" value="0"></td><td><input class="j-credit" type="number" min="0" step="0.01" value="0"></td><td><button type="button" class="line-remove" onclick="this.closest('tr').remove()">×</button></td>`;appendDrawerLine(tb,tr)};
window.submitManualJournal=async function(){const form=$('#manualJournalForm');if(!form.reportValidity())return;const f=new FormData(form),lines=$$('#manualJournalRows tr').map(tr=>({account_id:Number(tr.querySelector('.j-account').value),debit:Number(tr.querySelector('.j-debit').value||0),credit:Number(tr.querySelector('.j-credit').value||0)})).filter(x=>x.account_id&&(x.debit||x.credit));try{const r=await api('/api/vouchers/manual','POST',{date:f.get('date'),voucher_type:f.get('voucher_type'),reference:f.get('reference'),narration:f.get('narration'),lines});closeModal();await loadApp();toast(`Voucher ${r.reference} posted. Debit and credit ${currency(r.debit)}.`)}catch(e){toast(e.message,true)}};
window.exportTrialBalance=function(){const ac=D().accounts||[],rows=ac.map(a=>{const n=Number(a.closing_balance||0);return {ledger:a.name,group:a.group_name,opening_balance:a.opening_balance||0,opening_side:a.opening_side||'',debit:Math.max(0,n),credit:Math.max(0,-n)}});const headers=['ledger','group','opening_balance','opening_side','debit','credit'];const csv=[headers.join(','),...rows.map(r=>headers.map(k=>'"'+String(r[k]??'').replace(/"/g,'""')+'"').join(','))].join('\r\n');const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['\uFEFF'+csv],{type:'text/csv;charset=utf-8'}));a.download='AARTHA_Trial_Balance.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1500)};

// GST register and HSN/rate summary, based on saved GST invoices.
window.reportsPage=function(){const d=D(),sales=d.sales||[],purchases=d.purchases||[],out=sales.filter(x=>x.bill_type==='GST'),inn=purchases.filter(x=>x.bill_type==='GST');const outwardTax=sum(out,x=>x.tax),inwardTax=sum(inn,x=>x.tax),outwardTaxable=sum(out,x=>x.subtotal),inwardTaxable=sum(inn,x=>x.subtotal);const hsnMap=new Map();for(const [kind,docs,lines,key] of [['Outward',out,d.sale_items||[],'sale_id'],['Inward',inn,d.purchase_items||[],'purchase_id']]){const docIds=new Set(docs.map(doc=>doc.id)),lineMap=new Map();for(const l of lines){const id=l[key];if(!docIds.has(id))continue;const list=lineMap.get(id);if(list)list.push(l);else lineMap.set(id,[l])}for(const doc of docs)for(const l of lineMap.get(doc.id)||[]){const k=`${kind}|${l.hsn||'Not entered'}|${Number(l.gst_percent||0)}`;const x=hsnMap.get(k)||{kind,hsn:l.hsn||'Not entered',rate:Number(l.gst_percent||0),taxable:0,cgst:0,sgst:0,igst:0};x.taxable+=Number(l.taxable||0);x.cgst+=Number(l.cgst||0);x.sgst+=Number(l.sgst||0);x.igst+=Number(l.igst||0);hsnMap.set(k,x)}}const hsnRows=[...hsnMap.values()].map(x=>`<tr><td>${x.kind}</td><td>${esc(x.hsn)}</td><td>${num(x.rate)}%</td><td>${currency(x.taxable)}</td><td>${currency(x.cgst)}</td><td>${currency(x.sgst)}</td><td>${currency(x.igst)}</td></tr>`);const customerNames=new Map((d.customers||[]).map(p=>[p.id,p.name||''])),vendorNames=new Map((d.vendors||[]).map(p=>[p.id,p.name||'']));const docs=[...out.map(x=>({kind:'Outward',bill_date:x.bill_date,ref:x.invoice_no,party:customerNames.get(x.customer_id)||'',subtotal:x.subtotal,cgst:x.cgst,sgst:x.sgst,igst:x.igst,tax:x.tax})),...inn.map(x=>({kind:'Inward',bill_date:x.bill_date,ref:x.bill_no,party:vendorNames.get(x.vendor_id)||'',subtotal:x.subtotal,cgst:x.cgst,sgst:x.sgst,igst:x.igst,tax:x.tax}))].sort((a,b)=>String(b.bill_date).localeCompare(String(a.bill_date)));const gstHeaders=['Direction','Date','Invoice / Bill','Party','Taxable','CGST','SGST','IGST','Total GST'];const gstRows=[];const gstRecords=[];for(const x of docs){const html=`<tr><td>${x.kind}</td><td>${esc(x.bill_date)}</td><td><strong>${esc(x.ref)}</strong></td><td>${esc(x.party)}</td><td>${currency(x.subtotal)}</td><td>${currency(x.cgst)}</td><td>${currency(x.sgst)}</td><td>${currency(x.igst)}</td><td>${currency(x.tax)}</td></tr>`;gstRows.push(html);const values=[x.kind,String(x.bill_date??''),String(x.ref??''),String(x.party??''),currency(x.subtotal),currency(x.cgst),currency(x.sgst),currency(x.igst),currency(x.tax)];gstRecords.push({html,values,sortValues:values,facet:values[0],search:values.join(' ').toLowerCase()})}const gstList=Registers.list('GST invoices','Direction',gstHeaders,gstRows,'No GST invoices yet.');gstList.records=gstRecords;return Registers.page(`${pageHead('INSIGHTS','Reports','Business performance, trial balance and a GST transaction summary.',`<button class="btn" onclick="exportCsv('sales')">↓ Sales CSV</button><button class="btn" onclick="exportCsv('purchases')">↓ Purchase CSV</button><button class="btn primary" onclick="exportGstSummary()">↓ GST Summary CSV</button>`)}<div class="stat-grid">${stat('Sales this month',currency(sum(sales,x=>x.total)),`${sales.length} invoices`,'↗')}${stat('Purchases this month',currency(sum(purchases,x=>x.total)),`${purchases.length} bills`,'↙')}${stat('Output GST',currency(outwardTax),`${currency(outwardTaxable)} taxable outward`,'↑')}${stat('Input GST',currency(inwardTax),`${currency(inwardTaxable)} taxable inward`,'↓')}</div><div class="section-grid register-summary"><div class="card panel"><h3>GST position (summary)</h3><div class="breakdown-list"><div class="breakdown-item"><span>Output GST</span><b>${currency(outwardTax)}</b></div><div class="breakdown-item"><span>Input GST</span><b>${currency(inwardTax)}</b></div><div class="breakdown-item"><span>Net difference (output less input)</span><b>${currency(outwardTax-inwardTax)}</b></div><div class="breakdown-item"><span>CGST / SGST / IGST totals</span><b>${currency(sum(out,x=>x.cgst)+sum(inn,x=>x.cgst))} / ${currency(sum(out,x=>x.sgst)+sum(inn,x=>x.sgst))} / ${currency(sum(out,x=>x.igst)+sum(inn,x=>x.igst))}</b></div></div></div><div class="card panel"><h3>Accounting snapshot</h3><div class="breakdown-list"><div class="breakdown-item"><span>Cash & bank</span><b>${currency(S.boot.metrics.cash_bank)}</b></div><div class="breakdown-item"><span>Customer receivables</span><b>${currency(S.boot.metrics.receivables)}</b></div><div class="breakdown-item"><span>Vendor payables</span><b>${currency(S.boot.metrics.payables)}</b></div><div class="breakdown-item"><span>Low stock alerts</span><b>${num(S.boot.metrics.low_stock)}</b></div></div></div></div>`, [
  Registers.list('HSN / SAC summary', 'Supply', ['Supply','HSN / SAC','GST rate','Taxable value','CGST','SGST','IGST'],hsnRows,'No GST invoice lines recorded yet.'),
  gstList
], `<div class="info-strip" style="margin-top:14px">This is a management GST register and tax calculation summary, not a GST portal return, e-invoice, e-way bill or statutory compliance filing. Have your tax professional validate configuration and reporting before use.</div>`)};
window.exportGstSummary=function(){const d=D(),rows=[];for(const x of d.sales.filter(x=>x.bill_type==='GST'))rows.push({direction:'Outward',date:x.bill_date,reference:x.invoice_no,party:d.customers.find(p=>p.id===x.customer_id)?.name||'',taxable:x.subtotal,cgst:x.cgst,sgst:x.sgst,igst:x.igst,gst:x.tax,total:x.total});for(const x of d.purchases.filter(x=>x.bill_type==='GST'))rows.push({direction:'Inward',date:x.bill_date,reference:x.bill_no,party:d.vendors.find(p=>p.id===x.vendor_id)?.name||'',taxable:x.subtotal,cgst:x.cgst,sgst:x.sgst,igst:x.igst,gst:x.tax,total:x.total});const headers=['direction','date','reference','party','taxable','cgst','sgst','igst','gst','total'];const csv=[headers.join(','),...rows.map(r=>headers.map(k=>'"'+String(r[k]??'').replace(/"/g,'""')+'"').join(','))].join('\r\n');const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['\uFEFF'+csv],{type:'text/csv;charset=utf-8'}));a.download='AARTHA_GST_Register.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1500)};

// TallyPrime XML round-trip centre. XML masters and voucher import/export; two-step preview before commit.
window.dataPage=function(){const imported=D().tally_imported_vouchers||[],logs=D().tally_import_log||[],journals=D().journal_entries||[],jlines=D().journal_lines||[];const rows=imported.slice().reverse().map(x=>{const j=journals.find(z=>z.id===x.journal_entry_id),amt=sum(jlines.filter(z=>z.entry_id===x.journal_entry_id),z=>z.debit);return `<tr><td>${esc(x.voucher_date)}</td><td><strong>${esc(x.voucher_type)} ${esc(x.voucher_number)}</strong></td><td>${esc(x.party||'—')}</td><td>${num((x.inventory_lines||[]).length)}</td><td>${currency(amt)}</td><td><span class="pill">Imported</span></td></tr>`});return Registers.page(`${pageHead('PORTABILITY','Data Exchange','Back up AARTHA and move accounting masters / voucher data between systems.',`<button class="btn" onclick="exportCsv('customers')">Customers CSV</button><button class="btn" onclick="exportCsv('products')">Products CSV</button>`)}<div class="section-grid"><div class="card panel"><div class="section-icon">⤓</div><h3>Complete AARTHA backup</h3><p class="module-note">Download a compact, integrity-checked backup of the entire workspace, including company, users, masters, transactions, schedules and accounting journals.</p><button class="btn primary" onclick="downloadBackup()">Download compact backup (.aartha.gz)</button></div><div class="card panel"><div class="section-icon">⇧</div><h3>Restore AARTHA backup</h3><p class="module-note">Restore a compact .aartha.gz backup or an older .aartha backup. AARTHA validates the file before replacing records; create a safety backup first.</p><input type="file" id="restoreFile" accept=".aartha,.gz,application/gzip,application/json" style="font-size:10px;margin:8px 0"><button class="btn" onclick="restoreBackup()">Validate & restore</button></div><div class="card panel"><div class="section-icon">⇄</div><h3>CSV master import</h3><p class="module-note">Import customer, vendor or product masters from a CSV spreadsheet. Duplicate or invalid rows are reported.</p><select id="csvKind" class="search-input" style="width:100%;margin:7px 0"><option value="customers">Customers</option><option value="vendors">Vendors</option><option value="products">Products</option></select><input type="file" id="csvFile" accept=".csv,text/csv" style="font-size:10px;margin:7px 0"><button class="btn" onclick="importCsv()">Import CSV</button></div></div>
 <div class="card panel" style="margin-top:14px"><div class="panel-head"><h3>TallyPrime XML Data Exchange</h3><span class="pill">Preview before import</span></div><p class="module-note">Import TallyPrime All Masters XML or voucher XML. Sundry Debtors are imported as Customers for Sales; Sundry Creditors are imported as Vendors for Purchase. Masters include groups, ledgers, party details, units and stock items. Balanced voucher ledger entries are posted to the AARTHA Journal; recognised sales/purchase/stock note vouchers also update historical stock quantities.</p><div class="form-grid"><div class="field full"><label>Select TallyPrime XML file</label><input type="file" id="tallyXmlFile" accept=".xml,text/xml,application/xml"></div></div><div class="actions" style="margin-top:8px"><button class="btn primary" onclick="previewTallyImport()">Preview Tally XML</button><button class="btn" onclick="exportTallyMastersNow()">Export AARTHA Masters XML</button><button class="btn" onclick="exportTallyVouchersNow()">Export AARTHA Vouchers XML</button></div><p class="module-note" style="margin-top:10px">This is XML file exchange, not live synchronisation. Always import into a backup/test TallyPrime company and review its import exceptions. AARTHA does not reconstruct Tally bill-wise allocations, serial/batch history or statutory GST return records from historical vouchers. If importing opening balances as well as vouchers, filter the voucher date range to start after the opening balance date.</p></div>
 <div class="card panel" style="margin-top:14px"><h3>Register exports</h3><div class="actions"><button class="btn sm" onclick="exportCsv('sales')">Sales CSV</button><button class="btn sm" onclick="exportCsv('purchases')">Purchase CSV</button><button class="btn sm" onclick="exportCsv('vendors')">Vendors CSV</button><button class="btn sm" onclick="exportCsv('products')">Products CSV</button><button class="btn sm" onclick="exportTrialBalance()">Trial Balance CSV</button><button class="btn sm" onclick="exportGstSummary()">GST Register CSV</button></div></div>
 `, [
  Registers.list('Imported vouchers', 'Status', ['Date','Voucher','Party','Stock lines','Debit total','Status'],rows,'No TallyPrime voucher transactions have been imported yet.'),
  Registers.list('Import history', 'Company', ['Imported at','Source file','Company','Ledgers','Parties','Stock','Vouchers','Duplicates'],logs.slice().reverse().map(x=>`<tr><td>${esc(x.imported_at||'')}</td><td>${esc(x.file_name||'')}</td><td>${esc(x.source_company||'')}</td><td>${num(x.ledgers_added)}</td><td>${num((x.customers_added||0)+(x.vendors_added||0))}</td><td>${num(x.stock_items_added)}</td><td>${num(x.vouchers_added)}</td><td>${num(x.duplicates)}</td></tr>`),'No imports recorded yet.')
])};
window.previewTallyImport=async function(){const f=$('#tallyXmlFile')?.files?.[0];if(!f)return toast('Select a TallyPrime XML file first.',true);try{toast('Reading Tally XML… large files may take a moment.');const p=await window.AARTHA_DB.previewTallyFile(f);const previewRows=(p.partyPreview||[]).map(x=>`<tr><td><strong>${esc(x.name)}</strong></td><td>${esc(x.mailingName||'')}</td><td>${esc(x.parent)}</td><td>${esc(x.phone||'—')}</td><td>${esc(x.gstin||'—')}</td><td>${esc(x.state||'—')}</td><td>${esc(x.address||'—')}</td></tr>`);const vc=p.voucherCategories||{};const categories=[['sales','Sales'],['purchase','Purchase'],['expenses','Expenses'],['receipts','Receipts'],['payments','Payments'],['bank','Bank / Contra'],['other','Other vouchers']];const body=`<div class="info-strip">Source company: <b>${esc(p.company||'Not specified')}</b><br>File: ${esc(p.fileName)} · ${(p.bytes/1024/1024).toFixed(1)} MB</div><div class="stat-grid">${stat('Groups',p.groups,'Accounting groups','▤')}${stat('Ledgers',p.ledgers,'Accounting masters','₹')}${stat('Customers',p.customers||0,'Sundry Debtors','♙')}${stat('Vendors',p.vendors||0,'Sundry Creditors','▣')}${stat('Stock items',p.stocks,'Inventory masters','▦')}${stat('Vouchers',p.vouchers,'Historical transactions','↔')}</div><div class="info-strip">Contact details detected: <b>${num(p.withMobile||0)}</b> mobile numbers · <b>${num(p.withGSTIN||0)}</b> GSTINs · <b>${num(p.withAddress||0)}</b> addresses. Bank/cash ledgers detected: <b>${num(p.bankLedgers||0)}</b> · Expense/cost ledgers: <b>${num(p.expenseLedgers||0)}</b>.</div><div class="form-section">1. Select master data</div><label class="switch-row"><input type="checkbox" id="tallyImpAccounts" ${p.ledgers?'checked':''}> Accounting groups and ledgers (${num(p.ledgers)} ledgers / ${num(p.groups)} groups)</label><label class="switch-row"><input type="checkbox" id="tallyImpParties" ${p.customers||p.vendors?'checked':''}> Customers and vendors (${num(p.customers)} customers / ${num(p.vendors)} vendors)</label><label class="switch-row"><input type="checkbox" id="tallyImpStock" ${p.stocks?'checked':''}> Product and stock-item masters (${num(p.stocks)} items)</label><div class="form-section">2. Select opening balances</div><label class="switch-row"><input type="checkbox" id="tallyImpOpeningLedgers" checked> Opening ledger balances (not individual bill-wise allocations)</label><label class="switch-row"><input type="checkbox" id="tallyImpOpeningStock" checked> Opening stock quantities and values</label><div class="form-section">3. Select voucher categories</div><p class="module-note">Choose only the transaction categories in this XML file. Sales and Purchase vouchers update their respective registers; receipts and payments are matched to party balances where supported; bank/contra vouchers update accounting movements.</p>${categories.map(([key,label])=>`<label class="switch-row"><input type="checkbox" class="tally-voucher-category" value="${key}" ${Number(vc[key]||0)>0?'checked':''}> ${label} (${num(vc[key]||0)})</label>`).join('')}<div class="form-grid two" style="margin-top:8px"><div class="field"><label>Voucher from date (optional)</label><input type="date" id="tallyVoucherFrom"></div><div class="field"><label>Voucher to date (optional)</label><input type="date" id="tallyVoucherTo"></div></div><div class="info-strip">Mapping: Sundry Debtors → Customers / Sales; Sundry Creditors → Vendors / Purchase. Opening balances are imported separately from dated vouchers. Always check opening date and voucher date range to avoid double-counting.</div><div class="form-section">Party detail preview</div>${table(['Tally ledger','Mailing name','Under','Mobile','GSTIN','State','Address'],previewRows,'No customer/vendor ledgers were found in this XML.')}${p.vouchers===0?'<div class="info-strip" style="margin-top:10px"><b>This file has no voucher transactions.</b><br>Export Sales, Purchase, Expense, Receipt and Payment vouchers separately from TallyPrime. A Masters XML does not contain historical bills.</div>':''}${p.stocks===0?'<div class="info-strip" style="margin-top:10px">No Stock Items were detected. Export Stock Items and opening stock separately if required.</div>':''}`;modal('TallyPrime XML · Segmented Import Preview',body,`<div class="actions"><button class="btn" onclick="closeModal()">Cancel</button><button class="btn primary" onclick="commitTallyImportNow()">Import selected data</button></div>`)}catch(e){toast(e.message,true)}};
window.commitTallyImportNow=async function(){const cats=$$('.tally-voucher-category:checked').map(x=>x.value);const options={accounts:$('#tallyImpAccounts')?.checked||false,parties:$('#tallyImpParties')?.checked||false,stock_items:$('#tallyImpStock')?.checked||false,opening_ledgers:$('#tallyImpOpeningLedgers')?.checked||false,opening_stock:$('#tallyImpOpeningStock')?.checked||false,vouchers:cats.length>0,voucher_categories:cats,voucher_from_date:$('#tallyVoucherFrom')?.value||'',voucher_to_date:$('#tallyVoucherTo')?.value||''};if(!options.accounts&&!options.parties&&!options.stock_items&&!options.vouchers)return toast('Select at least one import category.',true);if(!confirm('Import only the selected Tally categories? Create a backup first. Existing AARTHA records will be matched or skipped where possible.'))return;try{const r=await api('/api/tally/commit','POST',options);closeModal();await loadApp();toast(`Tally import: ${r.customersAdded||0} customers, ${r.vendorsAdded||0} vendors, ${r.salesAdded||0} sales, ${r.purchasesAdded||0} purchases, ${r.ledgerAdded||0} ledgers, ${r.stockAdded||0} stock items, ${r.vouchersAdded||0} vouchers. ${r.duplicates||0} duplicates skipped.`);if(r.errors?.length){console.warn('Tally import exceptions:',r.errors);modal('Tally import · Review exceptions',`<div class="info-strip">Some records need review. Successful records have been saved.</div>${table(['Import exception'],r.errors.map(x=>`<tr><td>${esc(x)}</td></tr>`))}`,`<div class="actions"><button class="btn primary" onclick="closeModal()">Close</button></div>`)}}catch(e){toast(e.message,true)}};
window.exportTallyMastersNow=function(){try{const r=window.AARTHA_DB.exportTallyMasters();toast(`TallyPrime Masters XML exported: ${r.groups} groups, ${r.ledgers} ledgers, ${r.units} custom units and ${r.stockItems} stock items.`)}catch(e){toast(e.message,true)}};
window.exportTallyVouchersNow=function(){try{const r=window.AARTHA_DB.exportTallyVouchers();toast(`TallyPrime Vouchers XML exported: ${r.vouchers} vouchers.`)}catch(e){toast(e.message,true)}};

// Settings uses the same forms and storage API on desktop and Chrome.
const paths = [
  "M3 21h18M5 21V4h10v17M15 9h5v12M9 8h2M9 12h2M9 16h2",
  "M5 3h14v18l-3-2-4 2-4-2-3 2ZM9 8h6M9 12h6",
  "M3 9h18M4 9v11h16V9M2 9l10-6 10 6M8 12v5M12 12v5M16 12v5",
  "M2 6h8l2 3h10v11H2Z",
  "M3 11a9 9 0 1 1 2 7M3 5v6h6M12 7v6l4 2",
  "M3 20v-2a5 5 0 0 1 5-5h3a5 5 0 0 1 5 5v2M13 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0M17 4q6 3 0 6M18 14q4 1 4 6",
  "M12 2l8 3v6q0 7-8 11-8-4-8-11V5ZM8 11l3 3 5-6",
  "M12 3 2 21h20ZM12 10v4m0 3v.5",
  "M9 5l7 7-7 7",
  "M5 9l7 7 7-7",
  "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6",
  "M3 3h7v7H3ZM14 3h7v7h-7ZM3 14h7v7H3ZM14 14h7v7h-7Z",
  "M3 6h18M3 12h18M3 18h18M8 4v4M16 10v4M9 16v4",
  "M5 18 18 5M6 5h12v12",
  "M19 6 6 19M18 19H6V7",
  "M3 6l9-4 9 4v12l-9 4-9-4ZM3 6l9 5 9-5M12 11v11",
];
const icon = (i) =>
  '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="' +
  paths[i] +
  '"/></svg>';

const settingsGroups = [
  [
    "Business",
    [
      [
        "profile",
        "Company profile",
        "Business details, GSTIN and registered state",
        0,
        "address phone email tax",
      ],
      [
        "invoices",
        "Invoices",
        "Logo, paper size and invoice footer",
        1,
        "branding A4 A5",
      ],
      [
        "payments",
        "Payment details",
        "Bank account, UPI ID and QR code",
        2,
        "IFSC branch",
      ],
    ],
  ],
  [
    "Workspace",
    [
      [
        "folder",
        "Data & cloud storage",
        "Local data folder and AARTHA Cloud workspace",
        3,
        "location access help cloud",
      ],
      [
        "backup",
        "Backup & recovery",
        "Local backups, downloads and recovery points",
        4,
        "restore",
      ],
      [
        "updates",
        "Software updates",
        "Check versions, changelog and installation history",
        4,
        "release upgrade",
      ],
      [
        "modules",
        "Company modules",
        "Turn modules on or off for everyone in this company",
        4,
        "features visibility enable disable",
      ],
      [
        "access",
        "Users & Permissions",
        "Manage team members, modules, roles and activity",
        5,
        "staff owner accountant manager",
      ],
    ],
  ],
  [
    "Administration",
    [
      [
        "companies",
        "Company manager",
        "Create, switch or delete companies",
        0,
        "",
      ],
      [
        "license",
        "License & activation",
        "Installation ID, license key and offline activation",
        6,
        "trial",
      ],
      [
        "corrections",
        "Record corrections",
        "Delete or reverse individual entries",
        4,
        "audit cancel",
      ],
      [
        "reset",
        "Workspace reset",
        "Clear business data or reset the installation",
        7,
        "fresh start reactivate",
      ],
    ],
  ],
];
function settingsIndex(query = "") {
  return (
    settingsGroups
      .map(([group, items]) => {
        const cards = items
          .filter(
            ([key, ...terms]) =>
              ((key !== "reset" && key !== "corrections" && key !== "access" && key !== "modules") ||
                isSettingsAdmin()) &&
              [group, key, ...terms]
                .join(" ")
                .toLowerCase()
                .includes(query.trim().toLowerCase()),
          )
          .map(
            ([key, title, desc, id]) =>
              `<button class="card pref-card" data-pref="${key}"><span class="pref-symbol">${icon(id)}</span><span class="pref-arrow">${icon(8)}</span><strong>${title}</strong><span>${desc}</span></button>`,
          )
          .join("");
        return cards
          ? `<section><h2 class="eyebrow">${group}</h2><div class="pref-grid">${cards}</div></section>`
          : "";
      })
      .join("") ||
    '<p role="status">No settings found. Try GST, UPI or backup.</p>'
  );
}
function isSettingsAdmin() {
  return ["owner", "admin"].includes(
    String(S.boot.user?.role || "")
      .trim()
      .toLowerCase(),
  );
}
window.settingsPage = function () {
  const key = S.settingsSection;
  if (key === "updates") return window.AARTHA_UPDATES.page();
  if (key === "access" || key === "users" || key === "modules") return window.AARTHA_ACCESS.page();
  if (key) {
    const panel = settingsDetail(key);
    if (panel)
      return `<div class="pref-detail"><button class="btn" data-pref="">← All settings</button>${panel}</div>`;
  }
  return (
    pageHead(
      "",
      "Settings",
      "Choose a category to open its settings.",
      `<label class="pref-search">${icon(10)}<input type="search" id="prefSearch" placeholder="Search settings" aria-label="Search settings"></label>`,
    ) + `<div id="prefIndex">${settingsIndex()}</div>`
  );
};
document.addEventListener("input", (e) => {
  if (e.target.id === "prefSearch")
    $("#prefIndex").innerHTML = settingsIndex(e.target.value);
});
document.addEventListener("keydown", (e) => {
  if (e.target.id !== "prefSearch") return;
  if (e.key === "Escape") {
    e.preventDefault();
    e.target.value = "";
    $("#prefIndex").innerHTML = settingsIndex("");
    return;
  }
  if (e.key !== "Enter") return;
  e.preventDefault();
  const first = $("#prefIndex .pref-card");
  if (first) first.click();
  else toast("No matching settings found.", true);
});
document.addEventListener("click", (e) => {
  const button = e.target.closest("#content [data-pref]");
  if (!button || S.page !== "settings") return;
  const previous = S.settingsSection;
  S.settingsSection = button.dataset.pref;
  renderPage();
  const target = S.settingsSection
    ? $(".pref-detail button")
    : $('[data-pref="' + previous + '"]');
  target?.focus({ preventScroll: true });
  target?.scrollIntoView({ block: S.settingsSection ? "center" : "nearest" });
});
function settingsDetail(key) {
  if ((key === "corrections" || key === "reset") && !isSettingsAdmin())
    return "";
  if (key === "corrections") return window.adminCorrectionPanel();

  const c = S.boot.company;
  const admin = isSettingsAdmin();
  const lic = S.boot.license || { state: "unlicensed", label: "Not activated" };
  const licPayload = lic.payload || {};
  const licActive = lic.state === "active";
  const companyList = S.boot.companies || [];
  if (key === "companies" && window.AARTHA_DB?.isCloudMode?.()) {
    const cloudAdmin = isSettingsAdmin(), cloudList = S.boot.companies || [];
    return `<section class="card settings-company-panel"><div class="settings-license-copy"><div class="eyebrow">CLOUD COMPANY WORKSPACES</div><h2>Company Manager</h2><p>Each company is stored as a separate snapshot in AARTHA Cloud. Switching opens its workspace. Cloud writes require an active Business Suite license.</p><div class="form-grid"><div class="field"><label>Active company</label><select id="aarthaCompanySelect" onchange="switchCompanyFromSettings(this.value)">${cloudList.map((x) => `<option value="${esc(x.id)}" ${x.active ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select></div><div class="field"><label>New company name</label><input id="newCompanyName" placeholder="Business name"></div><div class="field"><label>GSTIN (optional)</label><input id="newCompanyGstin" placeholder="GST registration number"></div></div></div><div class="settings-license-actions">${cloudAdmin ? '<button class="btn primary" onclick="createCompanyFromSettings()">＋ Create new company</button>' + (cloudList.length>1?'<button class="btn danger" onclick="openCompanyDeletion()">Delete company</button>':'<p class="module-note">At least one cloud company is required before another can be deleted.</p>') : '<span class="module-note">Administrator login required to create companies.</span>'}</div><div class="module-note">Cloud companies are available on every device where you sign in to this AARTHA Cloud workspace. Only inactive companies can be deleted.</div></section>`;
  }
  if (key === "companies")
    return `<section class="card settings-company-panel"><div class="settings-license-copy"><div class="eyebrow">COMPANY WORKSPACES</div><h2>Company Manager</h2><p>Each company uses a separate database. Switching opens its workspace.</p><div class="form-grid"><div class="field"><label>Active company</label><select id="aarthaCompanySelect" onchange="switchCompanyFromSettings(this.value)">${companyList.map((x) => `<option value="${esc(x.id)}" ${x.active ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select></div><div class="field"><label>New company name</label><input id="newCompanyName" placeholder="Business name"></div><div class="field"><label>GSTIN (optional)</label><input id="newCompanyGstin" placeholder="GST registration number"></div></div></div><div class="settings-license-actions">${admin ? '<button class="btn primary" onclick="createCompanyFromSettings()">＋ Create new company</button>' + (companyList.length>1?'<button class="btn danger" onclick="openCompanyDeletion()">Delete company</button>':'<p class="module-note">Switch to another company before deleting this one.</p>') : '<span class="module-note">Administrator login required to create companies.</span>'}</div><div class="module-note">Each company gets its own AARTHA_COMPANY_*.json file in your selected data folder. Only inactive companies can be deleted. A recovery backup is saved first.</div></section>`;
  if (key === "license") {
    if (window.AARTHA_DB?.isCloudMode?.()) {
      const cloudLic = S.boot.license || {}, cw = S.boot.cloud || {};
      return `<section class="card settings-license-panel"><div class="settings-license-copy"><div class="eyebrow">AARTHA CLOUD LICENSE</div><h2>Cloud workspace license</h2><p>Your Business Suite license is issued and managed centrally by AARTHA for this cloud workspace and syncs from AARTHA Cloud. When the license expires, is suspended or is revoked, cloud data remains readable and exportable but changes are locked until it is active again.</p><div class="settings-license-status"><span class="pill ${cloudLic.state === "active" ? "paid" : "unpaid"}">${esc(cloudLic.label || cloudLic.state || "Unknown")}</span>${cloudLic.reason ? `<span class="module-note">${esc(cloudLic.reason)}</span>` : ""}</div><div class="license-facts"><span><b>Cloud account</b>${esc(cw.account?.email || "—")}</span><span><b>Workspace</b>${esc(cw.workspace?.name || "—")}</span><span><b>Storage</b>AARTHA Cloud</span></div><div class="settings-license-actions"><button class="btn" onclick="syncCloudWorkspace()">Refresh license &amp; workspace</button></div></div></section>`;
    }
    const centralEnrolled = lic.source === "central" || lic.enrolled === true;
    const planLabel = lic.plan_type === "internal_testing" ? "Internal testing" : lic.plan_type === "demo" ? `Demo · ${lic.demo_days || "—"} days` : lic.plan_type === "enterprise" ? "Enterprise" : "—";
    const centralSection = typeof window !== "undefined" && window.desktop?.license
      ? `<section class="card settings-license-panel"><div class="settings-license-copy"><div class="eyebrow">AARTHA CLOUD LICENSE</div><h2>Central license</h2><p>This installation can be controlled by a signed AARTHA Cloud license issued by your administrator. Demo licenses expire automatically and lock changes while viewing, backup and export remain available. Only app version, platform and license metadata are synced; company data is never uploaded.</p>${centralEnrolled ? `<div class="license-facts"><span><b>Plan</b>${esc(planLabel)}</span><span><b>Expires</b>${lic.expires_at ? esc(new Date(lic.expires_at).toLocaleDateString("en-IN")) : "No fixed expiry"}</span><span><b>Days remaining</b>${esc(lic.days_remaining ?? "—")}</span><span><b>Last sync</b>${lic.last_sync_at ? esc(new Date(lic.last_sync_at).toLocaleString("en-IN")) : "Never"}</span><span><b>Client</b>${esc(lic.client_name || "—")}</span><span><b>Installation ID</b>${esc(lic.installation_id || "—")}</span></div>` : ""}<div class="settings-license-actions">${admin ? `<div class="field full"><label>Activation code</label><input id="aarthaCentralLicenseCode" type="text" autocomplete="off" placeholder="AAR-XXXX-XXXX-XXXX"></div><button class="btn primary" onclick="activateCentralLicense()">${centralEnrolled ? "Replace activation" : "Activate Cloud license"}</button><button class="btn" onclick="syncCentralLicenseNow()">Sync now</button>` : `<span class="module-note">Administrator login required to manage activation.</span>`}</div></div></section>`
      : `<section class="card settings-license-panel"><div class="settings-license-copy"><div class="eyebrow">AARTHA CLOUD LICENSE</div><h2>Central license</h2><p>Central license activation is available in the packaged desktop application. This browser or extension workspace stays on your local offline license.</p></div></section>`;
    return `${centralSection}<section class="card settings-license-panel"><div class="settings-license-copy"><div class="eyebrow">PRODUCT ACTIVATION · ADMINISTRATOR CONTROL</div><h2>License & Activation</h2><p>New installations include a 7-day offline trial. Share your Installation ID with AARTHA, then paste the one-time license key you receive. Each key can be activated only once on this installation. License details are stored separately in AARTHA_LICENSE.json.</p><div class="settings-license-status"><span class="pill ${licActive ? "paid" : lic.state === "unlicensed" ? "pending" : "unpaid"}">${esc(lic.label || "Not activated")}</span>${lic.reason ? `<span class="module-note">${esc(lic.reason)}</span>` : ""}</div>${licActive ? `<div class="license-facts"><span><b>Edition</b>${esc(licPayload.edition_name || licPayload.edition_code || "—")}</span><span><b>License ID</b>${esc(licPayload.license_id || "—")}</span><span><b>Registered to</b>${esc(licPayload.company_name || "—")}</span><span><b>Validity</b>${licPayload.expires_at ? esc(new Date(licPayload.expires_at).toLocaleDateString("en-IN")) : "Perpetual"}</span></div><div class="module-note">Installation ID: <b>${esc(lic.installation_id || "—")}</b> <button class="btn sm" onclick="copyAarthaInstallationId('${esc(lic.installation_id || "")}')">Copy ID</button></div>` : `<div class="module-note">Installation ID: <b>${esc(lic.installation_id || "Created when the computer data folder is selected")}</b> <button class="btn sm" onclick="copyAarthaInstallationId('${esc(lic.installation_id || "")}')">Copy ID</button></div>`}</div><div class="settings-license-actions">${admin ? `<div class="field full"><label>License key</label><textarea id="aarthaLicenseKey" rows="3" placeholder="Paste the AARTHA license key provided by your AARTHA administrator"></textarea></div><button class="btn primary" onclick="activateAarthaLicenseKey()">Activate license key</button><button class="btn" onclick="downloadLicenseRequest()">Download activation request (optional)</button><button class="btn" onclick="chooseLicenseFile()">Import signed license file (alternative)</button><input id="aarthaLicenseFile" type="file" accept=".json,application/json" hidden onchange="importAarthaLicense(this)">` : `<span class="module-note">Administrator login required to manage activation.</span>`}</div></section>`;}
  if (key === "reset" && window.AARTHA_DB?.isCloudMode?.())
    return `<section class="card settings-reset-panel"><div class="settings-reset-copy"><div class="eyebrow">CLOUD DATA MANAGEMENT · ADMINISTRATOR ONLY</div><h2>Clear Cloud Data</h2><p>Clear operational business records and imported/custom masters in this cloud company to start a fresh workspace. Company identity, cloud account access and the centrally managed license are retained.</p><span class="settings-reset-hint">${admin ? "Administrator access enabled · Full backup and cloud password confirmation required" : "Administrator login required · This control is unavailable to staff and manager accounts"}</span></div><div class="settings-reset-action">${admin ? '<button class="btn danger" onclick="openFactoryReset()">Clear Data / Fresh Start</button>' : '<button class="btn" disabled title="Administrator login required">Admin login required</button>'}</div><p class="module-note">Cloud data is read-only when the license is inactive. Your AARTHA Cloud account password is verified before clearing data.</p></section>`;
  if (key === "reset")
    return `<section class="card settings-reset-panel"><div class="settings-reset-copy"><div class="eyebrow">DATA MANAGEMENT · ADMINISTRATOR ONLY</div><h2>Clear Data / Fresh Start</h2><p>Clear operational business records and imported/custom masters to start a fresh workspace. Company identity, administrator and staff login accounts, selected data folder and license information are retained.</p><span class="settings-reset-hint">${admin ? "Administrator access enabled · Full backup and password confirmation required" : "Administrator login required · This control is unavailable to staff and manager accounts"}</span></div><div class="settings-reset-action">${admin ? '<button class="btn danger" onclick="openFactoryReset()">Clear Data / Fresh Start</button><button class="btn danger" style="margin-top:8px" onclick="openCompleteReset()">Complete Reset & Re-activate</button>' : '<button class="btn" disabled title="Administrator login required">Admin login required</button>'}</div><p class="module-note">Complete Reset clears the active company profile and its records, removes the current activation, and lets you enter a new company identity and activate a new license. Other company files remain untouched.</p></section>`;
  if (key === "folder" && window.AARTHA_DB?.isCloudMode?.()) {
    const cw = S.boot.cloud || {}, acct = cw.account || {}, ws = cw.workspace || {}, cloudLic = S.boot.license || {}, cloudEmpty = !!cw.empty_workspace;
    return `<div class="card settings-card"><h3>AARTHA Cloud workspace</h3><p>This workspace is stored in AARTHA Cloud and can be opened from the browser, desktop app and Chrome extension with your cloud account. Your local computer workspace is kept separately.</p><div class="path-box">${esc(S.boot.data_folder || "AARTHA Cloud")}</div><div class="license-facts" style="margin:12px 0"><span><b>Cloud account</b>${esc(acct.email || "—")}</span><span><b>Workspace</b>${esc(ws.name || acct.client_name || "—")}</span><span><b>Cloud role</b>${esc(acct.role || "—")}</span><span><b>License</b>${esc(cloudLic.label || cloudLic.state || "—")}</span></div>${cloudLic.locked ? `<p class="module-note">${esc(cloudLic.reason || "Cloud data is read-only until the license is active again.")}</p>` : ""}<div class="actions"><button class="btn" onclick="syncCloudWorkspace()">Refresh from Cloud</button><button class="btn" onclick="createBackup()">Create backup</button><button class="btn" onclick="signOutCloud()">Sign out of Cloud</button></div><p class="module-note" style="margin-top:10px">Changes save directly to AARTHA Cloud. If the same company is edited on another device, AARTHA refreshes the latest saved version instead of overwriting it.${cloudEmpty ? " No company has been saved to this cloud workspace yet. To bring everything from a computer, choose “Use local workspace instead”, sign in as the Owner and open this page again." : ""}</p><div class="actions" style="margin-top:10px"><button class="btn sm" onclick="switchToLocalWorkspace()">Use local workspace instead</button></div></div>`;
  }
  if (key === "folder")
    return `<div class="card settings-card"><h3>Computer data folder</h3><p>Each company has its own AARTHA company database file in this selected folder. Successful saves are written to the active company's computer file before the Chrome recovery cache is updated.</p><div class="path-box">${esc(S.boot.data_folder)}</div><div class="actions"><button class="btn primary" onclick="changeDataFolder()">Change database folder</button><button class="btn" onclick="openDataFolder()">Open folder</button></div><p class="module-note" style="margin-top:10px">If Chrome permission is cleared, select this same folder again at sign-in. The database remains on the computer. Do not open the same live file concurrently from multiple computers.</p></div><div class="card settings-card" style="margin-top:14px"><h3>AARTHA Cloud</h3><p>Move all companies, team accounts and permissions to AARTHA Cloud with the access code issued by AARTHA, or sign in to an existing Cloud account.</p><div class="actions">${String(S.boot.user?.role || "").toLowerCase() === "owner" ? '<button class="btn primary" onclick="openCloudMove()">Move everything to Cloud</button>' : ""}<button class="btn" onclick="switchToCloudWorkspace()">Sign in with AARTHA Cloud</button></div></div>`;
  if (key === "backup" && window.AARTHA_DB?.isCloudMode?.())
    return `<div class="card settings-card"><h3>Backup &amp; recovery</h3><p>Create a portable AARTHA backup of the active cloud company. Keep an additional copy on a separate drive or cloud drive you control.</p><div class="actions"><button class="btn primary" onclick="createBackup()">Create cloud backup</button><button class="btn" onclick="downloadBackup()">Download backup</button></div><p class="module-note" style="margin-top:10px">AARTHA Cloud keeps your live workspace online. Automatic recovery points in the local IndexedDB vault are used only by local workspaces; download a backup for independent safekeeping.</p></div>`;
  if (key === "backup")
    return `<div class="card settings-card"><h3>Backup & recovery</h3><p>Create a portable AARTHA backup. Keep an additional copy on a separate drive.</p><div class="actions"><button class="btn primary" onclick="createBackup()">Create local backup</button><button class="btn" onclick="downloadBackup()">Download backup</button><button class="btn" onclick="openRecoveryPoints()">View recovery points</button></div><p class="module-note" style="margin-top:10px">Automatic recovery points are also retained in the local recovery vault. They are not a substitute for a separate backup.</p></div>`;
  function form(title, help, fields) {
    return `<section class="card settings-card"><h3>${title}</h3><p>${help}</p><form id="companyForm" class="form-grid">${fields}<div class="field full"><button class="btn primary" type="submit">Save changes</button></div></form></section>`;
  }
  if (key === "profile")
    return form(
      "Company profile",
      "Your registered state determines the GST split on invoices.",
      `${field("Business name", "name", "text", c.name)}${field("GSTIN", "gstin", "text", c.gstin)}${field("Phone", "phone", "text", c.phone)}${field("Email", "email", "email", c.email)}<div class="field full"><label>Address</label><textarea name="address">${esc(c.address)}</textarea></div>${selectField("Registered business state", "state", stateOptions(), c.state || "")}`,
    );
  if (key === "invoices")
    return form(
      "Invoices",
      "Customize the appearance of printed sales invoices.",
      `<div class="field full"><label>Company logo for bills</label><input type="file" name="company_logo_file" accept="image/png,image/jpeg,image/webp"><small>PNG, JPG or WebP · up to 1 MB. Used on printed sales invoices.</small>${c.company_logo_data ? `<div class="brand-preview"><img src="${c.company_logo_data}" alt="Current company logo"><label><input type="checkbox" name="remove_company_logo" value="1"> Remove current logo</label></div>` : ""}</div><div class="field"><label>Invoice paper size</label><select name="invoice_paper_size"><option value="A4" ${!c.invoice_paper_size || c.invoice_paper_size === "A4" ? "selected" : ""}>A4</option><option value="A5" ${c.invoice_paper_size === "A5" ? "selected" : ""}>A5</option></select></div>${field("Invoice footer message", "invoice_footer", "text", c.invoice_footer || "Thank you for your business.")}`,
    );
  if (key === "payments")
    return form(
      "Payment details",
      "These details appear on sales invoices.",
      `<div class="field full"><label>Payment QR code</label><input type="file" name="payment_qr_file" accept="image/png,image/jpeg,image/webp"><small>Upload your bank / UPI QR image · up to 1 MB. It will appear on the customer's sales invoice.</small>${c.payment_qr_data ? `<div class="brand-preview"><img src="${c.payment_qr_data}" alt="Current payment QR"><label><input type="checkbox" name="remove_payment_qr" value="1"> Remove current QR code</label></div>` : ""}</div><div class="form-section full">Bank & UPI details shown on sales invoices</div>${field("Account holder name", "bank_account_name", "text", c.bank_account_name || "")}${field("Bank name", "bank_name", "text", c.bank_name || "")}${field("Account number", "bank_account_number", "text", c.bank_account_number || "")}${field("IFSC code", "bank_ifsc", "text", c.bank_ifsc || "")}${field("Branch", "bank_branch", "text", c.bank_branch || "")}${field("UPI ID", "upi_id", "text", c.upi_id || "")}`,
    );
}

// Enrich account groups and state options in inline party dialogs where the standalone master is created.
const originalOpenSimple=window.openSimple;
window.openSimple=function(kind,extra=''){return originalOpenSimple(kind,extra)};
})();
