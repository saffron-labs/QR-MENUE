import { getSupabase } from "./supabase";
import type { OrderStatus } from "./types";

// ---------- types (mirror the SQL in 0008/0009) ----------
export type CheckKind = "table" | "takeaway" | "delivery" | "online";
export type Channel = "qr" | "pos" | "phone" | "zomato" | "swiggy" | "other";
export type PayMethod = "upi" | "cash" | "card" | "online" | "other";
export type StaffRoleName = "owner" | "manager" | "cashier" | "captain" | "kitchen" | "attendant" | "admin";

export type PosOption = { id: string; name: string; priceDeltaPaise: number; isDefault: boolean };
export type PosGroup = { id: string; name: string; min: number; max: number; options: PosOption[] };
export type PosItem = { id: string; categoryId: string; name: string; pricePaise: number; available: boolean; imageUrl: string | null; groups: PosGroup[] };
export type PosSettings = {
  name: string; legalName: string | null; address: string | null; phone: string | null; gstin: string | null; fssai: string | null;
  upiVpa: string | null; upiPayee: string; printWidth: "58" | "80"; billFooter: string | null;
  serviceChargeBp: number; loyaltyEarnBp: number; loyaltyPointPaise: number;
};
export type PosMe = { name: string; role: StaffRoleName; canMoney: boolean; canManage: boolean };
export type PosMenu = {
  categories: { id: string; name: string }[];
  items: PosItem[];
  tables: { id: string; label: string; sessionId: string | null }[];
  settings: PosSettings;
  me: PosMe;
};

export type CheckSummary = {
  id: string; kind: CheckKind; channel: Channel; label: string; tableId: string | null; code: string; partySize: number; openedAt: string;
  customerName: string | null; customerPhone: string | null; billRequested: boolean; guestPaidClaim: string | null; settled: boolean;
  invoiceNo: string | null; totalPaise: number; paidPaise: number; duePaise: number; activeOrders: number; readyOrders: number;
};

export type BillLine = {
  id: string; orderId: string; orderNumber: number; orderStatus: OrderStatus; name: string; qty: number; unitPaise: number; amountPaise: number;
  gstRateBp: number; modifiers: { group: string; option: string }[] | null; notes: string | null; guest: string | null;
  voided: boolean; voidReason: string | null; comp: boolean;
};
export type TaxGroup = { rateBp: number; taxablePaise: number; cgstPaise: number; sgstPaise: number };
export type Payment = { id: string; method: PayMethod; amountPaise: number; reference: string | null; staff: string | null; at: string };
export type Bill = {
  sessionId: string; kind: CheckKind; channel: Channel; label: string; invoiceNo: string | null; settledAt: string | null; openedAt: string;
  status?: "open" | "closed"; deliveryAddress?: string | null; externalRef?: string | null;
  customer: { name: string | null; phone: string | null; id: string | null; points: number | null } | null;
  lines: BillLine[]; itemsPaise: number;
  discount: { kind: "percent" | "flat" | "points"; value: number; reason: string | null } | null; discountPaise: number;
  serviceChargeBp: number; serviceChargePaise: number; serviceWaived: boolean;
  taxGroups: TaxGroup[]; taxablePaise: number; taxPaise: number; cgstPaise: number; sgstPaise: number;
  roundOffPaise: number; totalPaise: number; paidPaise: number; duePaise: number; activeOrders: number;
  payments: Payment[]; guests: { id: string; name: string; itemsPaise: number; sharePaise: number }[];
  pointsEarned?: number; pointsRedeemed?: number; settledBy?: string;
};

export type DaySummary = {
  date: string;
  bills: { count: number; itemsPaise: number; discountPaise: number; serviceChargePaise: number; taxablePaise: number; cgstPaise: number; sgstPaise: number;
    roundOffPaise: number; totalPaise: number; firstInvoice: string | null; lastInvoice: string | null };
  byChannel: { channel: string; bills: number; totalPaise: number }[];
  payments: { method: PayMethod; count: number; amountPaise: number }[];
  voids: { count: number; amountPaise: number }; comps: { count: number; amountPaise: number };
  cancelledOrders: number; unpaidWalkouts: number; openChecks: number; unsettledWithItems: number;
  cash: { floatPaise: number; cashSalesPaise: number; payInPaise: number; payOutPaise: number; expectedPaise: number };
  cashMoves: { kind: "float" | "in" | "out"; amountPaise: number; note: string | null; staff: string | null; at: string }[];
  closed: { countedPaise: number; expectedPaise: number; by: string | null; at: string; note: string | null } | null;
};

export type Reservation = {
  id: string; name: string; phone: string | null; partySize: number; at: string; status: "booked" | "waiting" | "seated" | "cancelled" | "no_show";
  tableId: string | null; table: string | null; notes: string | null; createdAt: string; waitMin: number | null;
};

export type CartLine = { key: string; itemId: string; name: string; qty: number; optionIds: string[]; optionNames: string[]; unitPaise: number; notes: string };
export type NewCheck = { kind: CheckKind; tableId?: string; partySize?: number; customerName?: string; customerPhone?: string; channel?: Channel; externalRef?: string; address?: string };

// ---------- calls ----------
const call = async <T>(fn: string, args: Record<string, unknown>): Promise<T> => {
  const { data, error } = await getSupabase().rpc(fn, args);
  if (error) throw new Error(error.message);
  if (data && typeof data === "object" && "error" in data) throw new Error(String((data as { error: unknown }).error));
  return data as T;
};

export type PosAuth = { slug: string; pin: string; role: "cashier" | "attendant" };
const a = ({ slug, pin, role }: PosAuth) => ({ p_slug: slug, p_pin: pin, p_role: role });

export const fetchPosMenu = (x: PosAuth) => call<PosMenu>("pos_menu", a(x));
export const fetchChecks = (x: PosAuth) => call<{ now: string; checks: CheckSummary[] }>("pos_checks", a(x));
export const fetchBill = (x: PosAuth, sessionId: string) => call<Bill>("pos_check", { ...a(x), p_session: sessionId });
export const voidItem = (x: PosAuth, itemId: string, reason: string, comp: boolean) =>
  call<Bill>("pos_void_item", { ...a(x), p_item_id: itemId, p_reason: reason, p_comp: comp });
export const setDiscount = (x: PosAuth, sessionId: string, kind: "percent" | "flat" | "points" | null, value: number | null, reason: string) =>
  call<Bill>("pos_set_discount", { ...a(x), p_session: sessionId, p_kind: kind, p_value: value, p_reason: reason });
export const setService = (x: PosAuth, sessionId: string, waived: boolean) => call<Bill>("pos_set_service", { ...a(x), p_session: sessionId, p_waived: waived });
export const setCustomer = (x: PosAuth, sessionId: string, phone: string, name: string) =>
  call<Bill>("pos_set_customer", { ...a(x), p_session: sessionId, p_phone: phone, p_name: name });
export const addPayment = (x: PosAuth, sessionId: string, method: PayMethod, amountPaise: number, reference: string) =>
  call<Bill>("pos_add_payment", { ...a(x), p_session: sessionId, p_method: method, p_amount: amountPaise, p_reference: reference });
export const removePayment = (x: PosAuth, paymentId: string, reason: string) => call<Bill>("pos_remove_payment", { ...a(x), p_payment_id: paymentId, p_reason: reason });
export const settle = (x: PosAuth, sessionId: string) => call<Bill>("pos_settle", { ...a(x), p_session: sessionId });
export const closeCheck = (x: PosAuth, sessionId: string, reason: string) => call<{ ok: true }>("pos_close_check", { ...a(x), p_session: sessionId, p_reason: reason });
export const transferCheck = (x: PosAuth, sessionId: string, tableId: string) => call<{ ok: true }>("pos_transfer", { ...a(x), p_session: sessionId, p_table_id: tableId });
export const mergeChecks = (x: PosAuth, from: string, into: string) => call<{ ok: true }>("pos_merge", { ...a(x), p_from: from, p_into: into });
export const findCustomer = (x: PosAuth, phone: string) =>
  call<{ customer: { id: string; name: string | null; phone: string; points: number; visits: number; spentPaise: number; lastVisitAt: string | null } | null }>("pos_find_customer", { ...a(x), p_phone: phone });
export const fetchDay = (x: PosAuth) => call<DaySummary>("pos_day", { ...a(x), p_day: null });
export const cashMove = (x: PosAuth, kind: "float" | "in" | "out", amountPaise: number, note: string) =>
  call<DaySummary>("pos_cash_move", { ...a(x), p_kind: kind, p_amount: amountPaise, p_note: note });
export const closeDay = (x: PosAuth, countedPaise: number, note: string) => call<DaySummary>("pos_close_day", { ...a(x), p_counted: countedPaise, p_note: note });
export const fetchReservations = (x: PosAuth, day: string | null) => call<{ day: string; items: Reservation[] }>("pos_reservations", { ...a(x), p_day: day });
export const saveReservation = (x: PosAuth, r: { id?: string; name: string; phone?: string; partySize: number; at?: string | null; tableId?: string | null; notes?: string }) =>
  call<{ ok: true; id: string }>("pos_save_reservation", { ...a(x), p_r: r });
export const setReservationStatus = (x: PosAuth, id: string, status: Reservation["status"], tableId?: string | null) =>
  call<{ ok: true; sessionId?: string }>("pos_reservation_status", { ...a(x), p_id: id, p_status: status, p_table_id: tableId ?? null });
export const markPrinted = (x: { slug: string; pin: string; role: string }, orderIds: string[]) =>
  call<{ ok: true }>("staff_mark_printed", { p_slug: x.slug, p_pin: x.pin, p_role: x.role, p_order_ids: orderIds });

// ---------- ordering, with an offline queue ----------
export type PlaceResult = { orderId: string; orderNumber: number; sessionId: string; duplicate?: boolean };
type Queued = { clientId: string; check: NewCheck | { sessionId: string }; lines: { itemId: string; qty: number; optionIds: string[]; notes?: string }[]; notes: string; at: number; label: string };

const qKey = (slug: string) => `chackos:${slug}:pos-queue`;
export const readQueue = (slug: string): Queued[] => {
  try { return JSON.parse(localStorage.getItem(qKey(slug)) ?? "[]") as Queued[]; } catch { return []; }
};
const writeQueue = (slug: string, q: Queued[]) => {
  try { localStorage.setItem(qKey(slug), JSON.stringify(q)); } catch {}
  window.dispatchEvent(new Event("chackos-pos-queue"));
};
const isNetworkError = (e: unknown) => e instanceof TypeError || (e instanceof Error && /fetch|network|Load failed/i.test(e.message));

const sendOrder = (x: PosAuth, q: Queued) =>
  call<PlaceResult>("pos_place_order", { ...a(x), p_check: q.check, p_lines: q.lines, p_notes: q.notes || null, p_client_id: q.clientId });

/** Sends the order now; if the network is down it is kept on this device and retried with the same id (never sent twice). */
export const placeOrder = async (x: PosAuth, check: NewCheck | { sessionId: string }, cart: CartLine[], notes: string, label: string): Promise<PlaceResult | { queued: true }> => {
  const q: Queued = {
    clientId: `${x.slug}-${crypto.randomUUID()}`, check, notes, at: Date.now(), label,
    lines: cart.map((l) => ({ itemId: l.itemId, qty: l.qty, optionIds: l.optionIds, notes: l.notes || undefined })),
  };
  try {
    return await sendOrder(x, q);
  } catch (e) {
    if (!isNetworkError(e)) throw e;
    writeQueue(x.slug, [...readQueue(x.slug), q]);
    return { queued: true };
  }
};

/** Retries queued orders in order; stops at the first network failure. Returns messages for orders the server refused. */
export const flushQueue = async (x: PosAuth): Promise<string[]> => {
  const problems: string[] = [];
  for (const q of readQueue(x.slug)) {
    try {
      await sendOrder(x, q);
    } catch (e) {
      if (isNetworkError(e)) break;
      problems.push(`${q.label}: ${e instanceof Error ? e.message : "refused"}`);
    }
    writeQueue(x.slug, readQueue(x.slug).filter((r) => r.clientId !== q.clientId));
  }
  return problems;
};

// ---------- helpers ----------
export const rupeesToPaise = (v: string) => {
  const n = Number(v.replace(/[,₹\s]/g, ""));
  return Number.isFinite(n) ? Math.round(n * 100) : NaN;
};
export const pct = (bp: number) => `${bp / 100}%`;
export const upiLink = (vpa: string, payee: string, amountPaise: number, note: string) =>
  `upi://pay?${new URLSearchParams({ pa: vpa, pn: payee, am: (amountPaise / 100).toFixed(2), cu: "INR", tn: note.slice(0, 40) }).toString()}`;
export const channelName: Record<string, string> = {
  qr: "QR", pos: "Counter", phone: "Phone", zomato: "Zomato", swiggy: "Swiggy", other: "Other", dine_in: "Dine-in",
};
export const methodName: Record<PayMethod, string> = { upi: "UPI", cash: "Cash", card: "Card", online: "Online / app", other: "Other" };
export const kindName: Record<CheckKind, string> = { table: "Dine-in", takeaway: "Takeaway", delivery: "Delivery", online: "Delivery app" };
