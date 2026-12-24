require("./browser-ui.cjs")("mobile-layout", async function checkMobileLayout() {
 try {
    function check(ok, message) {
      if (!ok) throw Error(message);
    }
    const party = { id: 1, name: "Sample", state: "Maharashtra" };
    const item = { product_id: 1, qty: 2, rate: 100, gst_percent: 18 };
    const bill = {
      id: 1,
      customer_id: 1,
      vendor_id: 1,
      invoice_no: "S1",
      bill_no: "P1",
      bill_type: "GST",
      total: 236,
      balance: 236,
    };
    S.boot = {
      company: { name: "Temporary", state: "Maharashtra" },
      user: { role: "Owner" },
      data: {
        customers: [party],
        vendors: [party],
        employees: [],
        accounts: [],
        quotations: [],
        products: [
          {
            id: 1,
            kind: "product",
            name: "Widget",
            stock: 10,
            rate: 100,
            purchase_rate: 100,
            gst_percent: 18,
          },
        ],
        sales: [bill],
        purchases: [bill],
        sale_items: [{ ...item, sale_id: 1 }],
        purchase_items: [{ ...item, purchase_id: 1 }],
        challans: [],
      },
    };
    $("#authScreen").classList.add("hidden");
    $("#appShell").classList.remove("hidden");
Object.assign(S.boot.data,{users:[],payments:[],expenses:[],loans:[],accounts:[],policies:[],tasks:[],investments:[],attendance:[],journal_entries:[],journal_lines:[],service_jobs:[],loan_schedule:[],loan_payments:[],stock_movements:[],inventory_adjustments:[],quotation_items:[],metrics:{}})
bill.bill_date=today()
S.boot.user.display_name='Owner'
S.boot.company.name='Sample Company'
$('#sideCompany').textContent='Sample Company'
S.period={type:'all'}
syncFinancialPeriodUI()
setPage('dashboard')
const testKeys='sales purchases service expenses mediclaim investments inventory quotations loans attendance tasks insurance accounts crm reports data'.split(' ')
S.boot.user.permissions={modules:Object.fromEntries(testKeys.map(k=>[k,true])),actions:Object.fromEntries(testKeys.map(k=>[k,Object.fromEntries('view create edit delete approve print export'.split(' ').map(v=>[v,true]))]))}
S.boot.metrics={cash_bank:0,receivables:236,payables:236}

for (const page of ["dashboard","sales","purchases","inventory","attendance","settings"]) { setPage(page); if (document.documentElement.scrollWidth > innerWidth) throw Error(page + " overflows " + document.documentElement.scrollWidth); }
document.body.textContent = "PASS mobile-layout " + innerWidth;
} catch (e) { document.body.textContent = "FAIL " + e.stack; }
});
