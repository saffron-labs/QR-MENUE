"use client";

import { useCallback, useState, type ReactNode } from "react";
import {
  downloadCsv, fetchAudit, fetchBilling, fetchCustomers, fetchIntegrations, fetchOutlets, fetchReport, fetchStaff, fetchSuppliers, markPurchasePaid,
  newIntegration, rupeeRows, saveBilling, savePurchase, saveStaff, saveSupplier, toggleIntegration, type Billing, type StaffMember, type StaffRole,
} from "@/lib/admin-pos";
import { formatINR } from "@/lib/money";
import { channelName, methodName, rupeesToPaise, type PayMethod } from "@/lib/pos";
import { useLoad } from "./useLoad";

type Props = { slug: string; pin: string; onAuthError: () => void };
const input = "mt-1 block w-full rounded-xl border border-ink/15 bg-white px-3 py-2 text-sm font-semibold";
const Card = ({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) => (
  <section className="rounded-[24px] bg-surface p-5">
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h2 className="text-base font-bold">{title}</h2>{action}</div>
    {children}
  </section>
);
const L = ({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) => (
  <label className="block text-xs font-semibold">{label}{children}{hint && <span className="mt-1 block font-normal text-muted">{hint}</span>}</label>
);
const Primary = (p: React.ButtonHTMLAttributes<HTMLButtonElement>) => <button type="button" {...p} className={`press rounded-full bg-ink px-5 py-2.5 text-sm font-bold text-cream disabled:opacity-40 ${p.className ?? ""}`} />;
const Ghost = (p: React.ButtonHTMLAttributes<HTMLButtonElement>) => <button type="button" {...p} className={`press rounded-full border-[1.5px] border-[#e2e2dc] bg-white px-4 py-2 text-[13px] font-bold disabled:opacity-40 ${p.className ?? ""}`} />;
const Msg = ({ m }: { m: string | null }) => (m ? <p role="status" className="text-sm font-semibold text-ember">{m}</p> : null);
const err = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong");
const istToday = () => new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
const shiftDay = (d: string, n: number) => new Date(new Date(`${d}T00:00:00Z`).getTime() + n * 86400000).toISOString().slice(0, 10);

// ---------- Billing ----------
const RATES = [[0, "0%"], [500, "5%"], [1200, "12%"], [1800, "18%"], [2800, "28%"]] as const;

export const BillingTab = ({ slug, pin, onAuthError }: Props) => {
  const load = useCallback(() => fetchBilling(slug, pin), [slug, pin]);
  const { data, error, reload } = useLoad(load, onAuthError);
  const [d, setD] = useState<Billing | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  if (error) return <Msg m={error} />;
  if (!data) return <p className="text-sm text-muted">Loading…</p>;
  const b = d ?? data;
  const set = (k: keyof Billing, v: unknown) => setD({ ...b, [k]: v });
  const txt = (k: keyof Billing, label: string, hint?: string, max = 120) => (
    <L label={label} hint={hint}><input className={input} maxLength={max} disabled={!b.canEdit} value={(b[k] as string | null) ?? ""} onChange={(e) => set(k, e.target.value)} /></L>
  );
  const save = async () => {
    setMsg(null);
    try { await saveBilling(slug, pin, b); setD(null); await reload(); setMsg("Saved."); } catch (e) { setMsg(err(e)); }
  };
  return (
    <div className="space-y-4">
      {!b.canEdit && <p className="rounded-2xl bg-lime/40 px-4 py-3 text-sm font-semibold">Only the owner can change these.</p>}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="On the bill">
          <div className="grid gap-3 sm:grid-cols-2">
            {txt("name", "Restaurant name", undefined, 80)}{txt("legalName", "Registered business name", "Shown on invoices if different")}
            <div className="sm:col-span-2">{txt("address", "Address", undefined, 200)}</div>
            {txt("phone", "Phone", undefined, 30)}{txt("gstin", "GSTIN", "15 characters. Leave empty if not registered.", 15)}
            {txt("fssai", "FSSAI licence no.", undefined, 20)}{txt("invoicePrefix", "Invoice prefix", "INV gives INV/26-27/00001", 10)}
            <div className="sm:col-span-2">{txt("billFooter", "Footer line", "e.g. Thank you! Follow us @chackos", 200)}</div>
          </div>
        </Card>
        <Card title="Tax and charges">
          <div className="grid gap-3 sm:grid-cols-2">
            <L label="GST rate for food" hint="Most restaurants: 5% without input tax credit">
              <select className={input} disabled={!b.canEdit} value={b.gstRateBp} onChange={(e) => set("gstRateBp", Number(e.target.value))}>{RATES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
            </L>
            <L label="Service charge %" hint="Dine-in only. Guests can ask to remove it.">
              <input className={input} inputMode="decimal" disabled={!b.canEdit} value={b.serviceChargeBp / 100} onChange={(e) => set("serviceChargeBp", Math.round(Number(e.target.value || 0) * 100))} />
            </L>
            <L label="Round bills to the rupee">
              <select className={input} disabled={!b.canEdit} value={b.roundOff ? "1" : "0"} onChange={(e) => set("roundOff", e.target.value === "1")}><option value="1">Yes</option><option value="0">No</option></select>
            </L>
            <L label="Receipt paper">
              <select className={input} disabled={!b.canEdit} value={b.printWidth} onChange={(e) => set("printWidth", e.target.value)}><option value="80">80 mm</option><option value="58">58 mm</option></select>
            </L>
          </div>
          <p className="mt-3 text-xs text-muted">Dishes can have their own GST rate (Menu → edit dish), for example 18% on packaged drinks.</p>
        </Card>
        <Card title="UPI payments">
          <div className="grid gap-3 sm:grid-cols-2">
            {txt("upiVpa", "UPI ID", "e.g. chackos@okaxis. Guests and the counter get a QR for the exact amount.", 200)}
            {txt("upiPayee", "Name shown in UPI apps", undefined, 60)}
          </div>
        </Card>
        <Card title="Loyalty points">
          <div className="grid gap-3 sm:grid-cols-2">
            <L label="Points back %" hint="0 turns loyalty off. 5% on a ₹1,000 bill earns ₹50 of points.">
              <input className={input} inputMode="decimal" disabled={!b.canEdit} value={b.loyaltyEarnBp / 100} onChange={(e) => set("loyaltyEarnBp", Math.round(Number(e.target.value || 0) * 100))} />
            </L>
            <L label="One point is worth ₹">
              <input className={input} inputMode="decimal" disabled={!b.canEdit} value={b.loyaltyPointPaise / 100} onChange={(e) => set("loyaltyPointPaise", Math.max(1, Math.round(Number(e.target.value || 1) * 100)))} />
            </L>
          </div>
        </Card>
      </div>
      <div className="flex items-center gap-3">
        <Primary disabled={!b.canEdit || !d} onClick={save}>Save billing settings</Primary>
        <Msg m={msg} />
        <span className="text-xs text-muted">Plan: {b.plan}{b.trialEndsAt ? ` · trial until ${new Date(b.trialEndsAt).toLocaleDateString("en-IN")}` : ""}</span>
      </div>
    </div>
  );
};

// ---------- Staff ----------
const ROLE_INFO: Record<StaffRole, string> = {
  owner: "Everything, including staff, PINs and settings",
  manager: "Admin, refunds, big discounts, closing unpaid bills",
  cashier: "Counter: orders, bills, payments, day close",
  captain: "Attendant screen: take orders at tables, serve",
  kitchen: "Kitchen screen only",
};
const ACTION_NAME: Record<string, string> = {
  void_item: "Removed item", comp_item: "Gave free", discount: "Discount", remove_discount: "Removed discount", refund: "Refund", remove_payment: "Undid payment",
  settle: "Settled", left_unpaid: "Walked out unpaid", cancel_order: "Cancelled order", cash_out: "Cash out", cash_in: "Cash in", cash_float: "Opening cash",
  close_day: "Closed day", transfer: "Moved table", merge: "Merged bills", add_staff: "Added staff", edit_staff: "Edited staff", set_shared_pin: "Changed shared PIN",
  billing_settings: "Changed billing", purchase: "Purchase bill", integration_key: "New app key", waive_service: "Removed service charge", add_service: "Added service charge", close_empty: "Closed empty bill",
};
export const describeDetail = (d: Record<string, unknown> | null) => {
  if (!d) return "";
  const parts: string[] = [];
  if (d.item) parts.push(`${d.qty ?? ""}× ${d.item}`);
  if (typeof d.amountPaise === "number") parts.push(formatINR(Math.abs(d.amountPaise)));
  if (typeof d.totalPaise === "number") parts.push(formatINR(d.totalPaise));
  if (d.kind && d.value != null) parts.push(d.kind === "percent" ? `${Number(d.value) / 100}%` : d.kind === "flat" ? formatINR(Number(d.value)) : `${d.value} points`);
  if (d.invoice) parts.push(String(d.invoice));
  if (d.to) parts.push(`to ${d.to}`);
  if (d.into) parts.push(`into ${d.into}`);
  if (d.reason) parts.push(`“${d.reason}”`);
  if (d.note) parts.push(String(d.note));
  return parts.join(" · ");
};

export const StaffTab = ({ slug, pin, onAuthError }: Props) => {
  const load = useCallback(async () => ({ ...(await fetchStaff(slug, pin)), audit: (await fetchAudit(slug, pin, 150)).entries }), [slug, pin]);
  const { data, error, reload } = useLoad(load, onAuthError);
  const [draft, setDraft] = useState<{ id?: string; name: string; role: StaffRole; pin: string; active: boolean } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  if (error) return <Msg m={/owner/i.test(error) ? "Only the owner can manage staff." : error} />;
  if (!data) return <p className="text-sm text-muted">Loading…</p>;
  const save = async () => {
    if (!draft) return;
    setMsg(null);
    try { await saveStaff(slug, pin, { ...draft, pin: draft.pin || undefined }); setDraft(null); await reload(); } catch (e) { setMsg(err(e)); }
  };
  const edit = (m: StaffMember) => setDraft({ id: m.id, name: m.name, role: m.role, pin: "", active: m.active });
  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_1.2fr]">
      <Card title="People" action={<Primary onClick={() => setDraft({ name: "", role: "cashier", pin: "", active: true })}>Add person</Primary>}>
        <p className="mb-3 text-xs text-muted">Everyone gets their own PIN, so bills, discounts and removals show who did them. Shared screen PINs ({data.sharedPins.join(", ") || "none"}) still work.</p>
        <ul className="space-y-2">
          {data.members.map((m) => (
            <li key={m.id}>
              <button type="button" onClick={() => edit(m)} className={`press flex w-full items-center justify-between gap-3 rounded-2xl bg-white px-4 py-3 text-left ${m.active ? "" : "opacity-50"}`}>
                <span><span className="block font-bold">{m.name}</span><span className="text-xs text-muted">{ROLE_INFO[m.role]}</span></span>
                <span className="rounded-full bg-[#f3f3ef] px-3 py-1 text-xs font-bold capitalize">{m.active ? m.role : "inactive"}</span>
              </button>
            </li>
          ))}
          {data.members.length === 0 && <li className="text-sm text-muted">No personal PINs yet. Add the owner first.</li>}
        </ul>
        {draft && (
          <div className="mt-4 space-y-3 rounded-2xl bg-white p-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <L label="Name"><input className={input} maxLength={40} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></L>
              <L label="Role"><select className={input} value={draft.role} onChange={(e) => setDraft({ ...draft, role: e.target.value as StaffRole })}>{(Object.keys(ROLE_INFO) as StaffRole[]).map((r) => <option key={r} value={r}>{r}</option>)}</select></L>
              <L label={draft.id ? "New PIN (leave empty to keep)" : "PIN (4–8 digits)"}><input className={input} inputMode="numeric" autoComplete="off" value={draft.pin} onChange={(e) => setDraft({ ...draft, pin: e.target.value.replace(/\D/g, "").slice(0, 8) })} /></L>
              {draft.id && <L label="Status"><select className={input} value={draft.active ? "1" : "0"} onChange={(e) => setDraft({ ...draft, active: e.target.value === "1" })}><option value="1">Active</option><option value="0">Left / inactive</option></select></L>}
            </div>
            <p className="text-xs text-muted">{ROLE_INFO[draft.role]}</p>
            <Msg m={msg} />
            <div className="flex gap-2"><Primary disabled={!draft.name.trim() || (!draft.id && draft.pin.length < 4)} onClick={save}>Save</Primary><Ghost onClick={() => setDraft(null)}>Cancel</Ghost></div>
          </div>
        )}
      </Card>
      <Card title="Activity log" action={<Ghost onClick={() => downloadCsv("activity-log", data.audit.map((a) => ({ at: a.at, staff: a.staff, action: ACTION_NAME[a.action] ?? a.action, target: a.target, detail: describeDetail(a.detail) })))}>Export CSV</Ghost>}>
        <ul className="max-h-[560px] space-y-1.5 overflow-y-auto text-sm">
          {data.audit.map((a, i) => (
            <li key={i} className="rounded-xl bg-white px-3 py-2">
              <span className="font-bold">{ACTION_NAME[a.action] ?? a.action}</span>{a.target ? ` · ${a.target}` : ""}
              <span className="block text-xs text-muted">{new Date(a.at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })} · {a.staff ?? "?"}{describeDetail(a.detail) ? ` · ${describeDetail(a.detail)}` : ""}</span>
            </li>
          ))}
          {data.audit.length === 0 && <li className="text-muted">Nothing yet.</li>}
        </ul>
      </Card>
    </div>
  );
};

// ---------- Reports ----------
const Table = ({ cols, rows, empty = "No data for these dates." }: { cols: { h: string; r?: boolean }[]; rows: ReactNode[][]; empty?: string }) => (
  <div className="overflow-x-auto">
    <table className="w-full min-w-[480px] text-sm">
      <thead><tr>{cols.map((c) => <th key={c.h} className={`border-b border-ink/10 px-2 py-2 text-xs font-bold uppercase tracking-wide text-muted ${c.r ? "text-right" : "text-left"}`}>{c.h}</th>)}</tr></thead>
      <tbody>
        {rows.map((r, i) => <tr key={i} className="border-b border-ink/5">{r.map((c, j) => <td key={j} className={`px-2 py-1.5 ${cols[j]?.r ? "text-right tabular-nums" : ""}`}>{c}</td>)}</tr>)}
        {rows.length === 0 && <tr><td colSpan={cols.length} className="px-2 py-6 text-center text-muted">{empty}</td></tr>}
      </tbody>
    </table>
  </div>
);

export const ReportsTab = ({ slug, pin, onAuthError }: Props) => {
  const [to, setTo] = useState(istToday());
  const [from, setFrom] = useState(shiftDay(istToday(), -6));
  const load = useCallback(async () => {
    const [r, o] = await Promise.all([fetchReport(slug, pin, from, to), fetchOutlets(slug, pin, 1).catch(() => ({ outlets: [] }))]);
    return { r, outlets: o.outlets };
  }, [slug, pin, from, to]);
  const { data, error } = useLoad(load, onAuthError);
  const preset = (days: number) => { setTo(istToday()); setFrom(shiftDay(istToday(), -(days - 1))); };
  const r = data?.r;
  const sum = (k: "totalPaise" | "taxablePaise" | "cgstPaise" | "sgstPaise" | "discountPaise" | "bills") => r?.days.reduce((s, d) => s + Number(d[k]), 0) ?? 0;
  const tag = `${from}_to_${to}`;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-2">
        <L label="From"><input type="date" className={input} value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></L>
        <L label="To"><input type="date" className={input} value={to} min={from} onChange={(e) => setTo(e.target.value)} /></L>
        <Ghost onClick={() => preset(1)}>Today</Ghost><Ghost onClick={() => preset(7)}>7 days</Ghost><Ghost onClick={() => preset(30)}>30 days</Ghost>
        <Ghost onClick={() => { const d = new Date(Date.now() + 5.5 * 3600000); setFrom(`${d.toISOString().slice(0, 7)}-01`); setTo(istToday()); }}>This month</Ghost>
      </div>
      <Msg m={error} />
      {!r ? <p className="text-sm text-muted">Loading…</p> : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            {[["Net sales", formatINR(sum("totalPaise")), `${sum("bills")} bills`], ["Taxable value", formatINR(sum("taxablePaise")), ""], ["GST collected", formatINR(sum("cgstPaise") + sum("sgstPaise")), `CGST ${formatINR(sum("cgstPaise"))} · SGST ${formatINR(sum("sgstPaise"))}`],
              ["Discounts", formatINR(sum("discountPaise")), ""], ["Purchases", formatINR(r.purchases.totalPaise), r.purchases.unpaidPaise ? `${formatINR(r.purchases.unpaidPaise)} unpaid` : "all paid"]].map(([l, v, s]) => (
              <div key={l} className="rounded-[22px] bg-surface p-4"><p className="text-xs font-bold uppercase tracking-wide text-muted">{l}</p><p className="font-display text-2xl font-extrabold tabular-nums">{v}</p>{s && <p className="text-xs text-muted">{s}</p>}</div>
            ))}
          </div>
          <p className="text-xs text-muted">From settled invoices only (bills still open are not counted). Times are India time.</p>

          {data.outlets.length > 1 && (
            <Card title="Outlets today"><Table cols={[{ h: "Outlet" }, { h: "Bills", r: true }, { h: "Billed", r: true }, { h: "Open now", r: true }]}
              rows={data.outlets.map((o) => [`${o.name}${o.current ? " (this one)" : ""}`, o.bills, formatINR(o.billedPaise), o.openChecks])} /></Card>
          )}

          <div className="grid gap-4 xl:grid-cols-2">
            <Card title="Sales by day" action={<Ghost onClick={() => downloadCsv(`sales-by-day_${tag}`, rupeeRows(r.days))}>CSV</Ghost>}>
              <Table cols={[{ h: "Day" }, { h: "Bills", r: true }, { h: "Discount", r: true }, { h: "Taxable", r: true }, { h: "GST", r: true }, { h: "Total", r: true }]}
                rows={r.days.map((d) => [new Date(d.day).toLocaleDateString("en-IN", { day: "numeric", month: "short" }), d.bills, formatINR(d.discountPaise), formatINR(d.taxablePaise), formatINR(d.cgstPaise + d.sgstPaise), formatINR(d.totalPaise)])} />
            </Card>
            <Card title="GST summary (for your GSTR-1 / 3B)" action={<Ghost onClick={() => downloadCsv(`gst-summary_${tag}`, rupeeRows(r.gst.map((g) => ({ rate: `${g.rateBp / 100}%`, taxablePaise: g.taxablePaise, cgstPaise: g.cgstPaise, sgstPaise: g.sgstPaise }))))}>CSV</Ghost>}>
              <Table cols={[{ h: "Rate" }, { h: "Taxable", r: true }, { h: "CGST", r: true }, { h: "SGST", r: true }]}
                rows={r.gst.map((g) => [`${g.rateBp / 100}%`, formatINR(g.taxablePaise), formatINR(g.cgstPaise), formatINR(g.sgstPaise)])} />
              <p className="mt-2 text-xs text-muted">Restaurant service SAC 996331. Check figures with your accountant before filing.</p>
            </Card>
            <Card title="Payments received" action={<Ghost onClick={() => downloadCsv(`payments_${tag}`, rupeeRows(r.payments))}>CSV</Ghost>}>
              <Table cols={[{ h: "Method" }, { h: "Count", r: true }, { h: "Amount", r: true }]} rows={r.payments.map((p) => [methodName[p.method as PayMethod] ?? p.method, p.count, formatINR(p.amountPaise)])} />
            </Card>
            <Card title="Sales by channel" action={<Ghost onClick={() => downloadCsv(`channels_${tag}`, rupeeRows(r.channels))}>CSV</Ghost>}>
              <Table cols={[{ h: "Channel" }, { h: "Bills", r: true }, { h: "Total", r: true }]} rows={r.channels.map((c) => [channelName[c.channel] ?? c.channel, c.bills, formatINR(c.totalPaise)])} />
            </Card>
          </div>
          <Card title="Items sold" action={<Ghost onClick={() => downloadCsv(`items_${tag}`, rupeeRows(r.items))}>CSV</Ghost>}>
            <Table cols={[{ h: "Dish" }, { h: "Qty", r: true }, { h: "Sales", r: true }, { h: "Removed", r: true }, { h: "Free", r: true }]}
              rows={r.items.map((i) => [i.name, i.qty ?? 0, formatINR(i.amountPaise ?? 0), i.voided ?? "", i.comped ?? ""])} />
          </Card>
          <Card title={`Invoices (${r.invoices.length})`} action={<Ghost onClick={() => downloadCsv(`invoices_${tag}`, rupeeRows(r.invoices))}>CSV</Ghost>}>
            <Table cols={[{ h: "Invoice" }, { h: "When" }, { h: "For" }, { h: "Customer" }, { h: "GST", r: true }, { h: "Total", r: true }]}
              rows={r.invoices.slice(-200).reverse().map((v) => [v.invoiceNo, new Date(v.settledAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }),
                v.label, v.customer ?? v.phone ?? "", formatINR(v.cgstPaise + v.sgstPaise), formatINR(v.totalPaise)])} />
            {r.invoices.length > 200 && <p className="mt-2 text-xs text-muted">Showing the latest 200. The CSV has all {r.invoices.length}.</p>}
          </Card>
          <Card title="Exceptions: removals, discounts, refunds, cash out" action={<Ghost onClick={() => downloadCsv(`exceptions_${tag}`, r.exceptions.map((a) => ({ at: a.at, staff: a.staff, action: ACTION_NAME[a.action] ?? a.action, target: a.target, detail: describeDetail(a.detail) })))}>CSV</Ghost>}>
            <Table cols={[{ h: "When" }, { h: "Who" }, { h: "What" }, { h: "Where" }, { h: "Details" }]} empty="Nothing unusual."
              rows={r.exceptions.map((a) => [new Date(a.at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }), a.staff ?? "", ACTION_NAME[a.action] ?? a.action, a.target ?? "", describeDetail(a.detail)])} />
          </Card>
          {r.dayCloses.length > 0 && (
            <Card title="Day closes"><Table cols={[{ h: "Day" }, { h: "By" }, { h: "Expected cash", r: true }, { h: "Counted", r: true }, { h: "Difference", r: true }]}
              rows={r.dayCloses.map((c) => [c.date, c.by ?? "", formatINR(c.expectedPaise), formatINR(c.countedPaise), formatINR(c.countedPaise - c.expectedPaise)])} /></Card>
          )}
        </>
      )}
    </div>
  );
};

// ---------- Customers ----------
export const CustomersTab = ({ slug, pin, onAuthError }: Props) => {
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const load = useCallback(() => fetchCustomers(slug, pin, query), [slug, pin, query]);
  const { data, error } = useLoad(load, onAuthError);
  return (
    <div className="space-y-4">
      <Msg m={error} />
      {data && (
        <div className="grid grid-cols-3 gap-3">
          {[["Customers", data.totals.customers], ["Came back", data.totals.repeat], ["Points held", data.totals.points]].map(([l, v]) => (
            <div key={l} className="rounded-[22px] bg-surface p-4"><p className="text-xs font-bold uppercase tracking-wide text-muted">{l}</p><p className="font-display text-2xl font-extrabold tabular-nums">{v}</p></div>
          ))}
        </div>
      )}
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); setQuery(q.trim()); }}>
        <input className={`${input} mt-0 max-w-sm`} placeholder="Search name or phone" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search customers" />
        <Primary type="submit">Search</Primary>
        {data && <Ghost onClick={() => downloadCsv("customers", rupeeRows(data.customers))}>Export CSV</Ghost>}
      </form>
      <Card title="Customers">
        <Table cols={[{ h: "Name" }, { h: "Phone" }, { h: "Visits", r: true }, { h: "Spent", r: true }, { h: "Points", r: true }, { h: "Last visit" }]}
          empty="Customers appear when the counter adds a phone number to a bill."
          rows={(data?.customers ?? []).map((c) => [c.name ?? "", c.phone, c.visits, formatINR(c.spentPaise), c.points, c.lastVisitAt ? new Date(c.lastVisitAt).toLocaleDateString("en-IN") : ""])} />
      </Card>
    </div>
  );
};

// ---------- Suppliers & purchases ----------
export const SuppliersTab = ({ slug, pin, onAuthError }: Props) => {
  const load = useCallback(() => fetchSuppliers(slug, pin), [slug, pin]);
  const { data, error, reload } = useLoad(load, onAuthError);
  const [sup, setSup] = useState<{ id?: string; name: string; phone: string; gstin: string; notes: string } | null>(null);
  const [bill, setBill] = useState<{ supplierId: string; billNo: string; billDate: string; paid: boolean; lines: { itemId: string; qty: string; amount: string }[] } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  if (error) return <Msg m={error} />;
  if (!data) return <p className="text-sm text-muted">Loading…</p>;
  const lineOk = (l: { itemId: string; qty: string; amount: string }) => l.itemId && Number(l.qty) > 0 && rupeesToPaise(l.amount) >= 0;
  const billTotal = bill?.lines.reduce((s, l) => s + (rupeesToPaise(l.amount) || 0), 0) ?? 0;
  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_1.4fr]">
      <Card title="Suppliers" action={<Primary onClick={() => setSup({ name: "", phone: "", gstin: "", notes: "" })}>Add supplier</Primary>}>
        <ul className="space-y-2">
          {data.suppliers.map((s) => (
            <li key={s.id}><button type="button" onClick={() => setSup({ id: s.id, name: s.name, phone: s.phone ?? "", gstin: s.gstin ?? "", notes: s.notes ?? "" })} className="press flex w-full justify-between gap-3 rounded-2xl bg-white px-4 py-3 text-left">
              <span><span className="block font-bold">{s.name}</span><span className="text-xs text-muted">{s.phone ?? ""}{s.gstin ? ` · ${s.gstin}` : ""}</span></span>
              <span className="text-right text-xs"><span className="block font-bold">{formatINR(s.monthPaise)} / 30 days</span>{s.unpaidPaise > 0 && <span className="font-bold text-ember">{formatINR(s.unpaidPaise)} unpaid</span>}</span>
            </button></li>
          ))}
          {data.suppliers.length === 0 && <li className="text-sm text-muted">No suppliers yet.</li>}
        </ul>
        {sup && (
          <div className="mt-4 space-y-3 rounded-2xl bg-white p-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <L label="Name"><input className={input} maxLength={80} value={sup.name} onChange={(e) => setSup({ ...sup, name: e.target.value })} /></L>
              <L label="Phone"><input className={input} value={sup.phone} onChange={(e) => setSup({ ...sup, phone: e.target.value })} /></L>
              <L label="GSTIN"><input className={input} maxLength={15} value={sup.gstin} onChange={(e) => setSup({ ...sup, gstin: e.target.value })} /></L>
              <L label="Notes"><input className={input} maxLength={200} value={sup.notes} onChange={(e) => setSup({ ...sup, notes: e.target.value })} /></L>
            </div>
            <Msg m={msg} />
            <div className="flex gap-2">
              <Primary disabled={!sup.name.trim()} onClick={async () => { setMsg(null); try { await saveSupplier(slug, pin, sup); setSup(null); await reload(); } catch (e) { setMsg(err(e)); } }}>Save</Primary>
              {sup.id && <Ghost onClick={async () => { try { await saveSupplier(slug, pin, { ...sup, active: false }); setSup(null); await reload(); } catch (e) { setMsg(err(e)); } }}>Remove</Ghost>}
              <Ghost onClick={() => setSup(null)}>Cancel</Ghost>
            </div>
          </div>
        )}
      </Card>
      <Card title="Purchase bills" action={<Primary disabled={!data.items.length} onClick={() => setBill({ supplierId: data.suppliers[0]?.id ?? "", billNo: "", billDate: istToday(), paid: false, lines: [{ itemId: "", qty: "", amount: "" }] })}>Enter a bill</Primary>}>
        {!data.items.length && <p className="mb-2 text-sm text-muted">Add stock items in Inventory first; purchase bills add to their stock.</p>}
        {bill && (
          <div className="mb-4 space-y-3 rounded-2xl bg-white p-4">
            <div className="grid gap-3 sm:grid-cols-3">
              <L label="Supplier"><select className={input} value={bill.supplierId} onChange={(e) => setBill({ ...bill, supplierId: e.target.value })}><option value="">(none)</option>{data.suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></L>
              <L label="Bill no."><input className={input} maxLength={40} value={bill.billNo} onChange={(e) => setBill({ ...bill, billNo: e.target.value })} /></L>
              <L label="Bill date"><input type="date" className={input} value={bill.billDate} onChange={(e) => setBill({ ...bill, billDate: e.target.value })} /></L>
            </div>
            {bill.lines.map((l, i) => {
              const it = data.items.find((x) => x.id === l.itemId);
              const upd = (p: Partial<typeof l>) => setBill({ ...bill, lines: bill.lines.map((x, j) => (j === i ? { ...x, ...p } : x)) });
              return (
                <div key={i} className="grid grid-cols-[1fr_90px_110px_auto] items-end gap-2">
                  <L label="Item"><select className={input} value={l.itemId} onChange={(e) => upd({ itemId: e.target.value })}><option value="">Pick…</option>{data.items.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></L>
                  <L label={`Qty${it ? ` (${it.unit})` : ""}`}><input className={input} inputMode="decimal" value={l.qty} onChange={(e) => upd({ qty: e.target.value })} /></L>
                  <L label="Amount ₹"><input className={input} inputMode="decimal" value={l.amount} onChange={(e) => upd({ amount: e.target.value })} /></L>
                  <button type="button" aria-label="Remove line" onClick={() => setBill({ ...bill, lines: bill.lines.filter((_, j) => j !== i) })} className="press mb-1 h-9 w-9 rounded-full bg-[#f3f3ef] font-bold">×</button>
                </div>
              );
            })}
            <div className="flex flex-wrap items-center gap-3">
              <Ghost onClick={() => setBill({ ...bill, lines: [...bill.lines, { itemId: "", qty: "", amount: "" }] })}>+ Line</Ghost>
              <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={bill.paid} onChange={(e) => setBill({ ...bill, paid: e.target.checked })} />Already paid</label>
              <span className="ml-auto font-bold">Total {formatINR(billTotal)}</span>
            </div>
            <Msg m={msg} />
            <div className="flex gap-2">
              <Primary disabled={!bill.lines.length || !bill.lines.every(lineOk)} onClick={async () => {
                setMsg(null);
                try {
                  await savePurchase(slug, pin, { supplierId: bill.supplierId || undefined, billNo: bill.billNo, billDate: bill.billDate, paid: bill.paid,
                    lines: bill.lines.map((l) => ({ itemId: l.itemId, qty: Number(l.qty), amountPaise: rupeesToPaise(l.amount) })) });
                  setBill(null); await reload();
                } catch (e) { setMsg(err(e)); }
              }}>Save bill &amp; add stock</Primary>
              <Ghost onClick={() => setBill(null)}>Cancel</Ghost>
            </div>
          </div>
        )}
        <ul className="space-y-2">
          {data.purchases.map((p) => (
            <li key={p.id} className="rounded-2xl bg-white px-4 py-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold">{p.supplier ?? "No supplier"}{p.billNo ? ` · ${p.billNo}` : ""} <span className="font-normal text-muted">· {new Date(p.billDate).toLocaleDateString("en-IN")}</span></span>
                <span className="flex items-center gap-2"><b className="tabular-nums">{formatINR(p.totalPaise)}</b>
                  <button type="button" onClick={async () => { try { await markPurchasePaid(slug, pin, p.id, !p.paid); await reload(); } catch (e) { setMsg(err(e)); } }}
                    className={`press rounded-full px-3 py-1 text-xs font-bold ${p.paid ? "bg-emerald-100 text-emerald-800" : "bg-ember/15 text-ember"}`}>{p.paid ? "Paid" : "Unpaid · mark paid"}</button>
                </span>
              </div>
              <p className="text-xs text-muted">{p.lines.map((l) => `${l.item} ${l.qty} ${l.unit}`).join(", ")}</p>
            </li>
          ))}
          {data.purchases.length === 0 && <li className="text-sm text-muted">No purchase bills yet.</li>}
        </ul>
      </Card>
    </div>
  );
};

// ---------- Delivery apps ----------
export const IntegrationsTab = ({ slug, pin, onAuthError }: Props) => {
  const load = useCallback(() => fetchIntegrations(slug, pin), [slug, pin]);
  const { data, error, reload } = useLoad(load, onAuthError);
  const [secret, setSecret] = useState<{ provider: string; secret: string } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  if (error) return <Msg m={error} />;
  if (!data) return <p className="text-sm text-muted">Loading…</p>;
  return (
    <div className="space-y-4">
      <Card title="How delivery-app orders get in">
        <ol className="list-decimal space-y-1 pl-5 text-sm">
          <li><b>Today, by hand:</b> on the counter screen, New order → Zomato or Swiggy, enter the app&apos;s order ID and the dishes. It prints a KOT and appears on the kitchen screen like any order.</li>
          <li><b>Automatic:</b> Zomato and Swiggy only send orders to approved POS partners or through middleware (e.g. UrbanPiper). Once you have access, point their webhook at the address below with the key, and orders arrive by themselves. The format we accept is in the README; a small adapter maps each provider&apos;s format to it.</li>
        </ol>
      </Card>
      {(["zomato", "swiggy", "other"] as const).map((p) => {
        const it = data.integrations.find((x) => x.provider === p);
        return (
          <Card key={p} title={p === "other" ? "Other / middleware" : p[0].toUpperCase() + p.slice(1)} action={
            <span className="flex gap-2">
              {it && <Ghost onClick={async () => { try { await toggleIntegration(slug, pin, p, !it.enabled); await reload(); } catch (e) { setMsg(err(e)); } }}>{it.enabled ? "Turn off" : "Turn on"}</Ghost>}
              <Primary onClick={async () => { setMsg(null); try { setSecret({ provider: p, secret: (await newIntegration(slug, pin, p)).secret }); await reload(); } catch (e) { setMsg(err(e)); } }}>{it ? "New key" : "Create key"}</Primary>
            </span>}>
            <p className="text-sm">{it ? `${it.enabled ? "On" : "Off"} · ${it.events} orders received${it.lastEventAt ? ` · last ${new Date(it.lastEventAt).toLocaleString("en-IN")}` : ""}` : "Not set up."}</p>
            <p className="mt-1 break-all text-xs text-muted">Webhook: {origin}/api/integrations/{p}/{slug}</p>
            {secret?.provider === p && (
              <p className="mt-2 break-all rounded-xl bg-lime px-3 py-2 text-sm font-bold">Key (shown once, copy it now): {secret.secret}<br /><span className="font-normal">Send it as the header <code>x-integration-key</code>.</span></p>
            )}
          </Card>
        );
      })}
      <Msg m={msg} />
    </div>
  );
};
