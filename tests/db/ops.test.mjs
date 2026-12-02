// SQL tests for day close, reservations, purchases, reports, delivery-app intake and signup. Run: npm run test:db
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { freshDb, rpc } from "./harness.mjs";

let db;
const S = "chackos";
const one = async (sql, args = []) => (await db.query(sql, args)).rows[0];
const pos = (fn, args, pin = "1111", role = "cashier") => rpc(db, fn, { p_slug: S, p_pin: pin, p_role: role, ...args });
const adm = (fn, args = {}) => rpc(db, fn, { p_slug: S, p_pin: "9999", ...args });
let dish;

before(async () => {
  db = await freshDb();
  await db.query("select staff_set_pin('chackos', 'admin', '9999')");
  await db.query("insert into staff_pins (restaurant_id, role, pin_hash) select id, 'cashier', crypt('1111', gen_salt('bf')) from restaurants");
  dish = await one(`select m.id, m.name, m.price_paise from menu_items m
    where not exists (select 1 from modifier_groups g where g.menu_item_id = m.id and g.min_select > 0) order by m.price_paise limit 1`);
});

test("day close: open bills block it, cash expected matches", async () => {
  await pos("pos_cash_move", { p_kind: "float", p_amount: 200000, p_note: "opening" });
  const p = await pos("pos_place_order", { p_check: { kind: "takeaway" }, p_lines: [{ itemId: dish.id, qty: 1 }], p_notes: null });
  const blocked = await pos("pos_close_day", { p_counted: 0, p_note: null });
  assert.match(blocked.error, /still open/);
  const bill = await pos("pos_check", { p_session: p.sessionId });
  await pos("pos_add_payment", { p_session: p.sessionId, p_method: "cash", p_amount: bill.totalPaise, p_reference: null });
  await pos("pos_settle", { p_session: p.sessionId });
  const out = await pos("pos_cash_move", { p_kind: "out", p_amount: 5000, p_note: "milk" });
  assert.equal(out.cash.expectedPaise, 200000 + bill.totalPaise - 5000);
  const closed = await pos("pos_close_day", { p_counted: 200000 + bill.totalPaise - 5000, p_note: "ok" });
  assert.equal(closed.closed.countedPaise, closed.cash.expectedPaise);
  assert.equal(closed.bills.count, 1);
});

test("reservations and waitlist; seating opens the table", async () => {
  const at = new Date(Date.now() + 3600_000).toISOString();
  const b = await pos("pos_save_reservation", { p_r: { name: "Joseph", phone: "9000000001", partySize: 4, at } });
  const w = await pos("pos_save_reservation", { p_r: { name: "Walk-in", partySize: 2 } });
  const list = await pos("pos_reservations", { p_day: null });
  assert.equal(list.items[0].id, w.id, "waitlist first");
  const t = await one("select id from dining_tables where label = 'T-05'");
  const seated = await pos("pos_reservation_status", { p_id: b.id, p_status: "seated", p_table_id: t.id });
  assert.ok(seated.sessionId);
  const s = await one("select party_size, customer_name from table_sessions where id = $1", [seated.sessionId]);
  assert.equal(s.party_size, 4);
});

test("purchase bill raises stock and updates cost; supplier unpaid totals", async () => {
  await adm("admin_inv_quickstart");
  const inv = await one("select id, qty_on_hand from inventory_items limit 1");
  const sup = await adm("admin_save_supplier", { p_s: { name: "Kerala Meats", phone: "9000000002" } });
  const r = await adm("admin_save_purchase", { p_p: { supplierId: sup.id, billNo: "KM-1", billDate: "2026-12-01", lines: [{ itemId: inv.id, qty: 10, amountPaise: 250000 }] } });
  assert.equal(r.ok, true);
  const after = await one("select qty_on_hand, cost_paise from inventory_items where id = $1", [inv.id]);
  assert.equal(Number(after.qty_on_hand), Number(inv.qty_on_hand) + 10);
  assert.equal(after.cost_paise, 25000);
  const list = await adm("admin_suppliers");
  assert.equal(list.suppliers[0].unpaidPaise, 250000);
});

test("report matches settled bills", async () => {
  const today = (await one("select ist_day(now())::text d")).d;
  const rep = await adm("admin_report", { p_from: today, p_to: today });
  assert.equal(rep.invoices.length, 1);
  assert.equal(rep.days[0].totalPaise, rep.invoices[0].totalPaise);
  assert.ok(rep.gst.length >= 1);
  assert.equal(rep.payments[0].method, "cash");
});

test("billing settings validate GSTIN and UPI", async () => {
  const bad = await adm("admin_save_billing", { p_s: { gstRateBp: 500, serviceChargeBp: 0, gstin: "123" } });
  assert.match(bad.error, /GSTIN/);
  const ok = await adm("admin_save_billing", { p_s: { gstRateBp: 500, serviceChargeBp: 500, gstin: "32ABCDE1234F1Z5", upiVpa: "chackos@okaxis", invoicePrefix: "ck" } });
  assert.equal(ok.ok, true);
  const b = await adm("admin_billing");
  assert.equal(b.invoicePrefix, "CK");
  assert.equal(b.serviceChargeBp, 500);
});

test("delivery app order arrives once, prepaid, with the app's label", async () => {
  const key = await adm("admin_new_integration", { p_provider: "zomato" });
  const order = { externalId: "Z-123", customerName: "Fathima", customerPhone: "9000000003", items: [{ name: dish.name, qty: 2 }], prepaid: { amountPaise: 100, reference: "ZPAY" } };
  const bad = await rpc(db, "ingest_external_order", { p_slug: S, p_provider: "zomato", p_secret: "nope", p_order: order });
  assert.equal(bad.error, "unauthorized");
  const r = await rpc(db, "ingest_external_order", { p_slug: S, p_provider: "zomato", p_secret: key.secret, p_order: order });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.match(r.bill.label, /^Zomato #Z-123/);
  assert.equal(r.bill.paidPaise, 100);
  const dup = await rpc(db, "ingest_external_order", { p_slug: S, p_provider: "zomato", p_secret: key.secret, p_order: order });
  assert.equal(dup.duplicate, true);
  const unknown = await rpc(db, "ingest_external_order", { p_slug: S, p_provider: "zomato", p_secret: key.secret, p_order: { ...order, externalId: "Z-2", items: [{ name: "Pizza", qty: 1 }] } });
  assert.equal(unknown.error, "unknown_item");
});

test("signup creates a working restaurant; platform console lists and pauses it", async () => {
  await db.query("select platform_set_secrets('letmein1', 'platform99')");
  const bad = await rpc(db, "create_restaurant", { p_r: { code: "wrong", name: "X", slug: "xx-cafe", ownerName: "A", ownerPin: "1234" } });
  assert.match(bad.error, /signup code/);
  const r = await rpc(db, "create_restaurant", { p_r: { code: "letmein1", name: "Spice Route", slug: "spice-route", ownerName: "Nisha", ownerPin: "4455", tables: 6 } });
  assert.equal(r.ok, true, JSON.stringify(r));
  const chk = await one("select staff_check('spice-route', '4455', 'admin') r");
  assert.equal(chk.r.staffRole, "owner");
  const taken = await rpc(db, "create_restaurant", { p_r: { code: "letmein1", name: "Dup", slug: "spice-route", ownerName: "A", ownerPin: "1234" } });
  assert.match(taken.error, /taken/);

  const list = await rpc(db, "platform_restaurants", { p_pin: "platform99" });
  const sr = list.restaurants.find((x) => x.slug === "spice-route");
  assert.equal(sr.tables, 6);
  await rpc(db, "platform_update_restaurant", { p_pin: "platform99", p_r: { id: sr.id, status: "suspended" } });
  const paused = await one("select staff_check('spice-route', '4455', 'admin') r");
  assert.match(paused.r.error, /paused/);

  const org = (await one("select gen_random_uuid()::text g")).g;
  const ck = list.restaurants.find((x) => x.slug === "chackos");
  await rpc(db, "platform_update_restaurant", { p_pin: "platform99", p_r: { id: sr.id, orgId: org, status: "active" } });
  await rpc(db, "platform_update_restaurant", { p_pin: "platform99", p_r: { id: ck.id, orgId: org } });
  const outlets = await adm("admin_outlets", { p_days: 1 });
  assert.equal(outlets.outlets.length, 2);
});
