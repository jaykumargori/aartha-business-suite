/* AARTHA Simple WhatsApp PDF Sharing + Admin Record Control
   WhatsApp uses local print/PDF and the operator's existing WhatsApp account.
   The admin control only deletes records that can be removed safely; posted bills are
   cancelled/reversed and retained for audit. Linked or financially dependent records block. */
(function(){
  'use strict';
  const adminTables=[
    ['sales','Sales bills / invoices'],['purchases','Purchase bills'],['quotations','Quotations'],
    ['expenses','Expenses'],['loans','Loans (only before repayments)'],['investments','Investments (only before later flows)'],
    ['journal_entries','Manual journal vouchers'],['service_jobs','Service jobs (without consumed parts)'],
    ['customers','Customers (only if unlinked)'],['vendors','Vendors (only if unlinked)'],
    ['products','Products (only if unused / zero history)'],['employees','Employees (only if no attendance/tasks)'],
    ['challans','Challans (only if unlinked and reversible)'],['tasks','Tasks'],['policies','Insurance / Mediclaim policies'],['attendance','Attendance entries']
  ];
  const rowsFor=table=>(D()?.[table]||[]).filter(x=>!(['sales','purchases'].includes(table)&&x.status==='Cancelled')&&!(table==='journal_entries'&&x.status==='Voided'));
  const labelFor=(table,x)=>{
    const refs={sales:x.invoice_no,purchases:x.bill_no,quotations:x.quote_no,expenses:x.description||x.category,loans:x.loan_name,investments:x.investment_name,journal_entries:x.reference,service_jobs:x.job_no,customers:x.name,vendors:x.name,products:x.name,employees:x.name,challans:x.challan_no,tasks:x.title,policies:x.policy_name,attendance:`Employee ${x.employee_id} · ${x.attendance_date}`};
    return `${refs[table]||table+' #'+x.id} · #${x.id}`;
  };
  window.refreshAdminDeleteRecords=function(){
    const table=$('#adminDeleteTable')?.value,sel=$('#adminDeleteRecord');if(!sel)return;
    const rows=rowsFor(table);sel.innerHTML='<option value="">Choose a record…</option>'+rows.map(x=>`<option value="${Number(x.id)}">${esc(labelFor(table,x))}</option>`).join('');
    const hint=$('#adminDeleteHint');if(hint)hint.textContent=table==='sales'||table==='purchases'?'Posted bills are cancelled and reversed, then retained in the register for audit.':`Only ${rows.length} record(s) currently available. Linked records may be blocked to protect balances and history.`;
  };
  window.submitAdminDeleteEntry=async function(){
    const table=$('#adminDeleteTable')?.value,id=Number($('#adminDeleteRecord')?.value||0),reason=$('#adminDeleteReason')?.value.trim()||'';
    if(!['owner','admin'].includes(String(S.boot?.user?.role||'').toLowerCase()))return toast('Only the Owner or Admin can delete entries.',true);
    if(!table||!id)return toast('Choose the record type and record.',true);
    if(reason.length<5)return toast('Enter a deletion reason of at least 5 characters.',true);
    if(!confirm('Confirm this administrator action? A posted sales or purchase bill will be cancelled/reversed and retained for audit. Other supported records will be removed only where linked balances and history can be protected.'))return;
    try{
      const result=await api('/api/admin/delete-entry','POST',{table,id,reason});
      await loadApp();setPage('settings');
      if(result.retained_for_audit)toast(result.message||'Bill cancelled and reversed.');
      else toast(`Deleted ${result.record_name||'entry'}. Audit record saved.`);
    }catch(e){toast(e.message||'The record could not be deleted safely.',true)}
  };
  const panel=()=>{
    const admin=['owner','admin'].includes(String(S.boot?.user?.role||'').trim().toLowerCase());
    if(!admin)return '';
    return `<section class="card panel" id="aarthaAdminDeletePanel" style="margin-top:14px"><div class="panel-head"><div><h3>Administrator · Delete / Reverse Entries</h3><p>Admin-only control with reason capture and audit history.</p></div><span class="pill pending">Admin only</span></div><div class="form-grid three"><div class="field"><label>Record type</label><select id="adminDeleteTable" onchange="refreshAdminDeleteRecords()">${adminTables.map(([v,l])=>`<option value="${v}">${l}</option>`).join('')}</select></div><div class="field"><label>Select record</label><select id="adminDeleteRecord"><option value="">Choose a record…</option></select></div><div class="field"><label>Reason (required)</label><input id="adminDeleteReason" placeholder="Explain why this entry is being deleted"></div></div><div id="adminDeleteHint" class="module-note" style="margin-top:8px">Choose a record type. Linked entries may be blocked to protect the books.</div><div class="actions" style="margin-top:10px"><button class="btn danger" type="button" onclick="submitAdminDeleteEntry()">Delete / Reverse Selected Entry</button></div><p class="module-note" style="margin-top:8px">Important: Posted sales/purchase bills are not erased; they are reversed and kept as Cancelled for audit. Payments, linked challans, later stock movements and other dependent entries may prevent deletion until properly reconciled.</p></section>`;
  };
  const priorSettings=window.settingsPage;
  if(typeof priorSettings==='function')window.settingsPage=function(){return priorSettings()+panel();};
  const priorRender=window.renderPage;
  if(typeof priorRender==='function')window.renderPage=function(){priorRender();if(S.page==='settings'&&$('#adminDeleteTable'))refreshAdminDeleteRecords();};
})();
