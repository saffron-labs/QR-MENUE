// SQL tests for the POS layer on an in-memory Postgres. Run: npm run test:db
import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { freshDb, rpc } from "./harness.mjs";

let db;
const S = "chackos";
const one = async (sql, args = []) => (await db.query(sql, args)).rows[0];
const item = async (name) => (await one("select id, price_paise from menu_items where name = $1", [name]));
const simpleItem = async () => one(`select m.id, m.name, m.price_paise from menu_items m
  where not exists (select 1 from modifier_groups g where g.menu_item_id = m.id and g.min_select > 0) order by m.price_paise desc limit 1`);
const pos = (fn, args, pin = "1111", role = "cashier") => rpc(db, fn, { p_slug: S, p_pin: pin, p_role: role, ...args });

before(async () => {
  db = await freshDb();
  await db.query("select staff_set_pin('chackos', 'admin', '9999')");
  await db.query("select staff_set_pin('chackos', 'kitchen', '2222')");
  await db.query("select staff_set_pin('chackos', 'attendant', '3333')");
  await db.query("insert into staff_pins (restaurant_id, role, pin_hash) select id, 'cashier', crypt('1111', gen_salt('bf')) from restaurants");
  await db.query("update restaurants set service_charge_bp = 0, round_off = true, loyalty_earn_bp = 500, upi_vpa = 'chackos@upi'");
});

describe("staff accounts", () => {
  test("owner adds people with personal PINs and roles gate screens", async () => {
    const r = await rpc(db, "admin_save_staff", { p_slug: S, p_pin: "9999", p_member: { name: "Anu", role: "cashier", pin: "4321" } });
    assert.equal(r.ok, true);
    const cap = await rpc(db, "admin_save_staff", { p_slug: S, p_pin: "9999", p_member: { name: "Raju", role: "captain", pin: "5555" } });
    assert.equal(cap.ok, true);
    const dup = await rpc(db, "admin_save_staff", { p_slug: S, p_pin: "9999", p_member: { name: "X", role: "kitchen", pin: "4321" } });
    assert.match(dup.error, /already uses/);
    const shared = await rpc(db, "admin_save_staff", { p_slug: S, p_pin: "9999", p_member: { name: "Y", role: "kitchen", pin: "2222" } });
    assert.match(shared.error, /shared screen PIN/);

    const ok = await one("select staff_check('chackos', '4321', 'cashier') r");
    assert.equal(ok.r.staffName, "Anu");
    const wrongScreen = await one("select staff_check('chackos', '4321', 'admin') r");
    assert.match(wrongScreen.r.error, /cannot open/);
    const captainMoney = await pos("pos_checks", {}, "5555", "attendant");
    assert.ok(Array.isArray(captainMoney.checks));
  });
});

describe("takeaway with discount, UPI and invoice", () => {
  test("full flow", async () => {
    const it = await simpleItem();
    const placed = await pos("pos_place_order", {
      p_check: { kind: "takeaway", customerName: "Meera", customerPhone: "98765 43210" },
      p_lines: [{ itemId: it.id, qty: 2 }], p_notes: "less spicy", p_client_id: "dev1-001",
    }, "4321");
    assert.ok(placed.sessionId, JSON.stringify(placed));
    const again = await pos("pos_place_order", { p_check: { kind: "takeaway" }, p_lines: [{ itemId: it.id, qty: 2 }], p_notes: null, p_client_id: "dev1-001" }, "4321");
    assert.equal(again.duplicate, true);
    assert.equal(again.orderId, placed.orderId);

    let bill = await pos("pos_check", { p_session: placed.sessionId });
    assert.equal(bill.itemsPaise, it.price_paise * 2);
    assert.equal(bill.label.startsWith("Takeaway"), true);

    const noReason = await pos("pos_set_discount", { p_session: placed.sessionId, p_kind: "percent", p_value: 1000, p_reason: "" });
    assert.match(noReason.error, /reason/);
    const big = await pos("pos_set_discount", { p_session: placed.sessionId, p_kind: "percent", p_value: 5000, p_reason: "friend" }, "4321");
    assert.match(big.error, /manager/);
    bill = await pos("pos_set_discount", { p_session: placed.sessionId, p_kind: "percent", p_value: 1000, p_reason: "regular" });
    const items = it.price_paise * 2, disc = Math.round(items * 0.1), taxable = items - disc, tax = Math.round(taxable * 0.05);
    assert.equal(bill.discountPaise, disc);
    assert.equal(bill.taxPaise, tax);
    assert.equal(bill.cgstPaise + bill.sgstPaise, tax);
    assert.equal(bill.totalPaise, Math.round((taxable + tax) / 100) * 100);

    const tooMuch = await pos("pos_add_payment", { p_session: placed.sessionId, p_method: "cash", p_amount: bill.totalPaise + 100, p_reference: null });
    assert.match(tooMuch.error, /more than/);
    const early = await pos("pos_settle", { p_session: placed.sessionId });
    assert.match(early.error, /to collect/);
    bill = await pos("pos_add_payment", { p_session: placed.sessionId, p_method: "upi", p_amount: 5000, p_reference: "UTR1" });
    bill = await pos("pos_add_payment", { p_session: placed.sessionId, p_method: "cash", p_amount: bill.duePaise, p_reference: null });
    assert.equal(bill.duePaise, 0);
    const settled = await pos("pos_settle", { p_session: placed.sessionId });
    assert.match(settled.invoiceNo, /^INV\/\d\d-\d\d\/00001$/);
    assert.equal(settled.status, "open", "stays open while the kitchen cooks");
    assert.ok(settled.pointsEarned > 0);

    // kitchen finishes -> check closes itself
    await rpc(db, "staff_set_status", { p_slug: S, p_pin: "2222", p_role: "kitchen", p_order_id: placed.orderId, p_status: "preparing" });
    await rpc(db, "staff_set_status", { p_slug: S, p_pin: "2222", p_role: "kitchen", p_order_id: placed.orderId, p_status: "ready" });
    await rpc(db, "staff_set_status", { p_slug: S, p_pin: "1111", p_role: "cashier", p_order_id: placed.orderId, p_status: "served" });
    const s = await one("select status, invoice_no from table_sessions where id = $1", [placed.sessionId]);
    assert.equal(s.status, "closed");
    const c = await one("select points, visits from customers where phone = '9876543210'");
    assert.equal(c.visits, 1);
    assert.equal(c.points, settled.pointsEarned);
    const log = await one("select count(*)::int n from audit_log where action in ('discount', 'settle')");
    assert.equal(log.n, 2);
  });
});

describe("dine-in: QR guests plus staff orders, void, per-item GST, transfer and merge", () => {
  test("flow", async () => {
    const it = await simpleItem();
    await db.query("update menu_items set gst_rate_bp = 1800 where id = $1", [it.id]);
    const t = await one("select token, id from dining_tables where label = 'T-01'");
    const start = await one("select start_session('chackos', $1, 2, 'Ann') r", [t.token]);
    const { sessionId, guestId, secret } = start.r;
    await one("select place_order_session('chackos', $1, $2, $3, $4, null, $5::jsonb) r",
      [t.token, sessionId, guestId, secret, JSON.stringify([{ itemId: it.id, qty: 1 }])]);
    const drink = await one(`select m.id, m.price_paise from menu_items m join categories c on c.id = m.category_id
      where c.slug = 'drinks' and not exists (select 1 from modifier_groups g where g.menu_item_id = m.id and g.min_select > 0) limit 1`);
    const p2 = await pos("pos_place_order", { p_check: { kind: "table", tableId: t.id }, p_lines: [{ itemId: drink.id, qty: 3 }], p_notes: null }, "5555", "attendant");
    assert.equal(p2.sessionId, sessionId, "staff order joins the open table");

    let bill = await pos("pos_check", { p_session: sessionId });
    assert.equal(bill.taxGroups.length, 2);
    const line = bill.lines.find((l) => l.amountPaise === drink.price_paise * 3);
    const capVoid = await pos("pos_void_item", { p_item_id: line.id, p_reason: "wrong", p_comp: false }, "5555", "attendant");
    assert.match(capVoid.error, /cashier or manager/);
    bill = await pos("pos_void_item", { p_item_id: line.id, p_reason: "wrong item", p_comp: false });
    assert.equal(bill.itemsPaise, it.price_paise);
    const cancelled = await one("select status from orders where id = $1", [p2.orderId]);
    assert.equal(cancelled.status, "cancelled");

    const g = await one("select get_session('chackos', $1, $2, $3, $4) r", [t.token, sessionId, guestId, secret]);
    assert.equal(g.r.bill.totalPaise, bill.totalPaise);
    assert.equal(g.r.restaurant.upiVpa, "chackos@upi");
    await one("select guest_paid_claim($1, $2, $3, 'gpay') r", [sessionId, guestId, secret]);

    const t2 = await one("select id from dining_tables where label = 'T-02'");
    assert.equal((await pos("pos_transfer", { p_session: sessionId, p_table_id: t2.id })).ok, true);
    const moved = await one("select table_id from table_sessions where id = $1", [sessionId]);
    assert.equal(moved.table_id, t2.id);

    const other = await pos("pos_place_order", { p_check: { kind: "table", tableId: t.id }, p_lines: [{ itemId: it.id, qty: 1 }], p_notes: null });
    assert.notEqual(other.sessionId, sessionId);
    assert.equal((await pos("pos_merge", { p_from: other.sessionId, p_into: sessionId })).ok, true);
    bill = await pos("pos_check", { p_session: sessionId });
    assert.equal(bill.itemsPaise, it.price_paise * 2);
    const checks = await pos("pos_checks", {});
    const row = checks.checks.find((c) => c.id === sessionId);
    assert.match(row.guestPaidClaim, /UPI/);
  });

  test("kitchen board shows counter orders with a label", async () => {
    const board = await rpc(db, "staff_board", { p_slug: S, p_pin: "2222", p_role: "kitchen" });
    assert.ok(board.orders.every((o) => typeof o.table === "string"));
    const ins = await rpc(db, "admin_insights", { p_slug: S, p_pin: "9999", p_days: 1 });
    assert.ok(ins.recent.length > 0);
  });

  test("empty check can be closed; unpaid one needs a manager", async () => {
    const it = await simpleItem();
    const p = await pos("pos_place_order", { p_check: { kind: "delivery", channel: "phone", customerName: "Ravi" }, p_lines: [{ itemId: it.id, qty: 1 }], p_notes: null });
    await rpc(db, "staff_set_status", { p_slug: S, p_pin: "1111", p_role: "cashier", p_order_id: p.orderId, p_status: "served" });
    const r = await pos("pos_close_check", { p_session: p.sessionId, p_reason: "ran" }, "4321");
    assert.match(r.error, /manager/);
  });
});
