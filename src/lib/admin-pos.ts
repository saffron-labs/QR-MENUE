import { getSupabase } from "./supabase";

const call = async <T>(fn: string, args: Record<string, unknown>): Promise<T> => {
  const { data, error } = await getSupabase().rpc(fn, args);
  if (error) throw new Error(error.message);
  if (data && typeof data === "object" && "error" in data) throw new Error(String((data as { error: unknown }).error));
  return data as T;
};
const base = (slug: string, pin: string) => ({ p_slug: slug, p_pin: pin });

// ---------- billing settings ----------
export type Billing = {
  name: string; legalName: string | null; address: string | null; phone: string | null; gstin: string | null; fssai: string | null;
  gstRateBp: number; serviceChargeBp: number; roundOff: boolean; invoicePrefix: string; billFooter: string | null; printWidth: "58" | "80";
  upiVpa: string | null; upiPayee: string | null; loyaltyEarnBp: number; loyaltyPointPaise: number; plan: string; trialEndsAt: string | null; canEdit: boolean;
};
export const fetchBilling = (s: string, p: string) => call<Billing>("admin_billing", base(s, p));
export const saveBilling = (s: string, p: string, b: Partial<Billing>) => call<{ ok: true }>("admin_save_billing", { ...base(s, p), p_s: b });
export const setItemGst = (s: string, p: string, itemId: string, rateBp: number | null) =>
  call<{ ok: true }>("admin_set_item_gst", { ...base(s, p), p_item_id: itemId, p_rate: rateBp });

// ---------- staff ----------
export type StaffRole = "owner" | "manager" | "cashier" | "captain" | "kitchen";
export type StaffMember = { id: string; name: string; role: StaffRole; active: boolean; createdAt: string };
export const fetchStaff = (s: string, p: string) => call<{ members: StaffMember[]; sharedPins: string[] }>("admin_staff", base(s, p));
export const saveStaff = (s: string, p: string, m: { id?: string; name: string; role: StaffRole; pin?: string; active?: boolean }) =>
  call<{ ok: true; id: string }>("admin_save_staff", { ...base(s, p), p_member: m });
export type AuditEntry = { at: string; staff: string | null; action: string; target: string | null; detail: Record<string, unknown> | null };
export const fetchAudit = (s: string, p: string, limit = 200) => call<{ entries: AuditEntry[] }>("admin_audit", { ...base(s, p), p_limit: limit });

// ---------- customers ----------
export type Customer = { id: string; name: string | null; phone: string; points: number; visits: number; spentPaise: number; lastVisitAt: string | null; createdAt: string };
export const fetchCustomers = (s: string, p: string, q: string) =>
  call<{ totals: { customers: number; repeat: number; points: number }; customers: Customer[] }>("admin_customers", { ...base(s, p), p_q: q || null });

// ---------- suppliers ----------
export type Supplier = { id: string; name: string; phone: string | null; gstin: string | null; notes: string | null; unpaidPaise: number; monthPaise: number };
export type Purchase = {
  id: string; billNo: string | null; billDate: string; totalPaise: number; paid: boolean; notes: string | null; supplier: string | null; createdAt: string; createdBy: string | null;
  lines: { item: string; unit: string; qty: number; amountPaise: number }[];
};
export type Suppliers = { suppliers: Supplier[]; purchases: Purchase[]; items: { id: string; name: string; unit: string; costPaise: number }[] };
export const fetchSuppliers = (s: string, p: string) => call<Suppliers>("admin_suppliers", base(s, p));
export const saveSupplier = (s: string, p: string, x: { id?: string; name: string; phone?: string; gstin?: string; notes?: string; active?: boolean }) =>
  call<{ ok: true; id: string }>("admin_save_supplier", { ...base(s, p), p_s: x });
export const savePurchase = (s: string, p: string, x: { supplierId?: string; billNo?: string; billDate: string; paid: boolean; notes?: string; lines: { itemId: string; qty: number; amountPaise: number }[] }) =>
  call<{ ok: true; id: string }>("admin_save_purchase", { ...base(s, p), p_p: x });
export const markPurchasePaid = (s: string, p: string, id: string, paid: boolean) => call<{ ok: true }>("admin_mark_purchase_paid", { ...base(s, p), p_id: id, p_paid: paid });

// ---------- reports ----------
export type Report = {
  from: string; to: string;
  days: { day: string; bills: number; itemsPaise: number; discountPaise: number; serviceChargePaise: number; taxablePaise: number; cgstPaise: number; sgstPaise: number; roundOffPaise: number; totalPaise: number }[];
  gst: { rateBp: number; taxablePaise: number; cgstPaise: number; sgstPaise: number }[];
  invoices: { invoiceNo: string; settledAt: string; label: string; kind: string; channel: string; customer: string | null; phone: string | null; taxablePaise: number; cgstPaise: number; sgstPaise: number; discountPaise: number; totalPaise: number; settledBy: string | null }[];
  channels: { channel: string; bills: number; totalPaise: number }[];
  payments: { method: string; count: number; amountPaise: number }[];
  items: { name: string; qty: number | null; amountPaise: number | null; voided: number | null; comped: number | null }[];
  exceptions: AuditEntry[];
  purchases: { count: number; totalPaise: number; unpaidPaise: number };
  dayCloses: { date: string; expectedPaise: number; countedPaise: number; by: string | null }[];
};
export const fetchReport = (s: string, p: string, from: string, to: string) => call<Report>("admin_report", { ...base(s, p), p_from: from, p_to: to });
export const fetchOutlets = (s: string, p: string, days: number) =>
  call<{ outlets: { slug: string; name: string; current: boolean; bills: number; billedPaise: number; openChecks: number }[] }>("admin_outlets", { ...base(s, p), p_days: days });

// ---------- integrations ----------
export type Integration = { provider: "zomato" | "swiggy" | "other"; enabled: boolean; createdAt: string; lastEventAt: string | null; events: number };
export const fetchIntegrations = (s: string, p: string) => call<{ integrations: Integration[] }>("admin_integrations", base(s, p));
export const newIntegration = (s: string, p: string, provider: string) => call<{ ok: true; secret: string }>("admin_new_integration", { ...base(s, p), p_provider: provider });
export const toggleIntegration = (s: string, p: string, provider: string, enabled: boolean) =>
  call<{ ok: true }>("admin_toggle_integration", { ...base(s, p), p_provider: provider, p_enabled: enabled });

// ---------- CSV ----------
export const downloadCsv = (name: string, rows: Record<string, unknown>[]) => {
  if (!rows.length) return;
  const cols = Object.keys(rows[0]);
  const esc = (v: unknown) => {
    const s = v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [cols.join(","), ...rows.map((r) => cols.map((c) => esc(r[c])).join(","))].join("\n");
  const url = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `${name}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
/** Paise columns become rupees with 2 decimals, for spreadsheets. */
export const rupeeRows = <T extends Record<string, unknown>>(rows: T[]) =>
  rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => (k.endsWith("Paise") && typeof v === "number" ? [k.replace(/Paise$/, " (Rs)"), (v / 100).toFixed(2)] : [k, v]))));
