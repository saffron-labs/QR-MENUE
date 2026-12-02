import { getSupabase } from "./supabase";
import type { OrderStatus } from "./types";

export type StaffRole = "kitchen" | "attendant";

/** "T-04" -> "Table 4"; counter orders keep their own label ("Takeaway · Meera", "Zomato #123"). */
export const placeName = (label: string) => (/^T-\d+$/.test(label) ? `Table ${label.replace(/^T-0?/, "")}` : label);
export type StaffOrder = {
  id: string;
  number: number;
  status: OrderStatus;
  table: string;
  customer: string | null;
  guests: number | null;
  notes: string | null;
  totalPaise: number;
  createdAt: string;
  updatedAt: string;
  channel?: string;
  kind?: string | null;
  placedBy?: string | null;
  kotPrintedAt?: string | null;
  items: { id?: string; name: string; qty: number; notes: string | null; modifiers: { group: string; option: string }[]; voided?: boolean }[];
};
export type StaffSession = {
  id: string; table: string; code: string; partySize: number; openedAt: string;
  billRequested: boolean; billReady: boolean; totalPaise: number;
  guests: { name: string; totalPaise: number }[];
};
export type StaffBoard = { now: string; me?: { name: string; role: string }; tables: { id: string; label: string }[]; orders: StaffOrder[]; sessions: StaffSession[] };
export type StaffMenuItem = { id: string; name: string; category: string; available: boolean };

type Rpc<T> = T | { error: string };
const call = async <T>(fn: string, args: Record<string, unknown>): Promise<T> => {
  const { data, error } = await getSupabase().rpc(fn, args);
  if (error) throw new Error(error.message);
  const res = data as Rpc<T>;
  if (res && typeof res === "object" && "error" in res) throw new Error((res as { error: string }).error);
  return res as T;
};

export const fetchBoard = async (slug: string, pin: string, role: StaffRole): Promise<StaffBoard> => {
  const args = { p_slug: slug, p_pin: pin, p_role: role };
  const board = await call<Omit<StaffBoard, "sessions">>("staff_board", args);
  if (role !== "attendant") return { ...board, sessions: [] };
  const { sessions } = await call<{ sessions: StaffSession[] }>("staff_sessions", args);
  return { ...board, sessions };
};
export const closeSession = (slug: string, pin: string, sessionId: string, reason: "paid" | "left_unpaid") =>
  call<{ ok: true }>("staff_close_session", { p_slug: slug, p_pin: pin, p_role: "attendant", p_session: sessionId, p_reason: reason });
export const setOrderStatus = (slug: string, pin: string, role: StaffRole, orderId: string, status: OrderStatus) =>
  call<{ ok: true }>("staff_set_status", { p_slug: slug, p_pin: pin, p_role: role, p_order_id: orderId, p_status: status });
export const fetchStaffMenu = (slug: string, pin: string, role: StaffRole) =>
  call<{ items: StaffMenuItem[] }>("staff_menu", { p_slug: slug, p_pin: pin, p_role: role });
export const setAvailable = (slug: string, pin: string, role: StaffRole, itemId: string, available: boolean) =>
  call<{ ok: true }>("staff_set_available", { p_slug: slug, p_pin: pin, p_role: role, p_item_id: itemId, p_available: available });
