// Only used by the demo generator and smoke tests, never shipped in a production build.
module.exports = async function seed(db) {
  const add = (kind, data) => db.api("/api/" + kind, "POST", data);
  const customer = await add("customers", { name: "Demo Customer A" });
  const vendor = await add("vendors", { name: "Demo Supplier" });
  const laptop = await add("products", {
    name: "Laptop 14 inch",
    kind: "product",
    rate: 45000,
    purchase_rate: 35000,
    stock: 6,
    reorder_level: 2,
  });
  await add("products", {
    name: "Wireless Mouse",
    kind: "product",
    rate: 800,
    purchase_rate: 500,
    stock: 25,
    reorder_level: 5,
  });
  await add("products", {
    name: "Computer Repair Service",
    kind: "service",
    rate: 1500,
  });
  const date = new Date().toISOString().slice(0, 10);
  await add("purchases", {
    vendor_id: vendor.id,
    date,
    bill_type: "Non-GST",
    items: [{ product_id: laptop.id, qty: 3, rate: 35000 }],
    payments: [],
  });
  await add("sales", {
    customer_id: customer.id,
    date,
    bill_type: "Non-GST",
    items: [{ product_id: laptop.id, qty: 1, rate: 45000 }],
    payments: [],
  });
};
