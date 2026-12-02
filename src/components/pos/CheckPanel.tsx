"use client";

import QRCode from "qrcode";
import { useCallback, useEffect, useState } from "react";
import { formatINR } from "@/lib/money";
import {
  addPayment, closeCheck, fetchBill, findCustomer, kindName, mergeChecks, methodName, pct, removePayment, rupeesToPaise, setCustomer, setDiscount,
  setService, settle, transferCheck, upiLink, voidItem, type Bill, type BillLine, type CheckSummary, type PayMethod, type PosAuth, type PosMenu,
} from "@/lib/pos";
import { BillReceipt, KotTicket } from "@/components/print/Receipts";
import { Btn, Chip, ErrorLine, Field, Sheet, errText } from "./kit";

const VOID_REASONS = ["Wrong item", "Customer changed mind", "Kitchen ran out", "Quality issue", "Duplicate"];
const DISCOUNT_REASONS = ["Regular customer", "Staff meal", "Complaint", "Promotion", "Manager's guest"];
const statusStyle: Record<string, string> = {
  placed: "bg-ember/15 text-ember", preparing: "bg-amber-100 text-amber-800", ready: "bg-emerald-100 text-emerald-800", served: "bg-[#efefe9] text-[#55554f]",
};

type Props = {
  auth: PosAuth; menu: PosMenu; sessionId: string; checks: CheckSummary[];
  print: (node: React.ReactNode) => void; autoPrintInvoice: boolean;
  onAddItems: (label: string) => void; onClosed: () => void; onChanged: () => void;
};

export const CheckPanel = ({ auth, menu, sessionId, checks, print, autoPrintInvoice, onAddItems, onClosed, onChanged }: Props) => {
  const [bill, setBill] = useState<Bill | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sheet, setSheet] = useState<null | { kind: "void"; line: BillLine } | { kind: "discount" } | { kind: "move" } | { kind: "merge" } | { kind: "close" }>(null);
  const me = menu.me;
  const s = menu.settings;

  const load = useCallback(async () => {
    try { setBill(await fetchBill(auth, sessionId)); setErr(null); } catch (e) { setErr(errText(e)); }
  }, [auth, sessionId]);
  const summary = checks.find((c) => c.id === sessionId);
  const sig = summary ? `${summary.totalPaise}|${summary.paidPaise}|${summary.activeOrders}|${summary.readyOrders}|${summary.guestPaidClaim}` : "";
  useEffect(() => {
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
  }, [load, sig]);

  const run = async (fn: () => Promise<Bill | { ok: true }>, after?: (b: Bill | { ok: true }) => void) => {
    setBusy(true);
    setErr(null);
    try {
      const r = await fn();
      if ("lines" in r) setBill(r);
      after?.(r);
      onChanged();
      setSheet(null);
    } catch (e) { setErr(errText(e)); }
    setBusy(false);
  };

  if (!bill) return <div className="p-6 text-sm text-[#8a8a83]">{err ?? "Loading bill…"}</div>;

  const settled = !!bill.invoiceNo;
  const byOrder = Object.values(bill.lines.reduce<Record<string, { n: number; status: string; lines: BillLine[] }>>((acc, l) => {
    (acc[l.orderId] ??= { n: l.orderNumber, status: l.orderStatus, lines: [] }).lines.push(l);
    return acc;
  }, {}));
  const printBill = (b: Bill = bill, copy?: string) => print(<BillReceipt bill={b} s={s} copy={copy} />);
  const printKots = () => print(<>{byOrder.map((o) => (
    <KotTicket key={o.n} restaurant={s.name} o={{ number: o.n, table: bill.label, createdAt: new Date().toISOString(), notes: null,
      items: o.lines.map((l) => ({ name: l.name, qty: l.qty, notes: l.notes, modifiers: l.modifiers, voided: l.voided })) }} />
  ))}</>);

  return (
    <div className="flex flex-col gap-4 pb-10">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-wide text-[#8a8a83]">{kindName[bill.kind]}{bill.channel !== "pos" && bill.channel !== "qr" ? ` · ${bill.channel}` : ""}{bill.externalRef ? ` · ${bill.externalRef}` : ""}</p>
          <h2 className="font-display text-3xl font-extrabold leading-tight tracking-tight">{bill.label}</h2>
          <p className="text-sm text-[#6d6d66]">
            Opened {new Date(bill.openedAt).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" })}
            {bill.invoiceNo ? ` · ${bill.invoiceNo}` : ""}{bill.status === "closed" ? " · closed" : ""}
          </p>
          {bill.deliveryAddress && <p className="mt-1 text-sm font-semibold">Deliver to: {bill.deliveryAddress}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          {!settled && <Btn tone="dark" onClick={() => onAddItems(bill.label)}>+ Add items</Btn>}
          <Btn onClick={() => printBill()}>{settled ? "Reprint invoice" : "Print bill"}</Btn>
          <Btn onClick={printKots}>Reprint KOT</Btn>
          {!settled && bill.kind === "table" && <Btn onClick={() => setSheet({ kind: "move" })}>Move table</Btn>}
          {!settled && checks.filter((c) => c.id !== sessionId && !c.settled).length > 0 && <Btn onClick={() => setSheet({ kind: "merge" })}>Merge</Btn>}
          {!settled && me.canMoney && <Btn tone="ghost" onClick={() => setSheet({ kind: "close" })}>Close…</Btn>}
        </div>
      </header>

      {summary?.guestPaidClaim && !settled && (
        <p className="rounded-2xl bg-lime px-4 py-3 text-sm font-bold">{summary.guestPaidClaim}. Check your UPI app, then record it below.</p>
      )}
      <ErrorLine msg={err} />

      <section aria-label="Items" className="rounded-3xl border border-[#ececE6] bg-white p-4">
        {byOrder.length === 0 && <p className="py-6 text-center text-sm text-[#8a8a83]">Nothing ordered yet.</p>}
        {byOrder.map((o) => (
          <div key={o.n} className="border-b border-[#f0f0ea] py-2 last:border-0">
            <p className="mb-1 flex items-center gap-2 text-xs font-bold text-[#8a8a83]">Order #{o.n}<span className={`rounded-full px-2 py-0.5 ${statusStyle[o.status] ?? ""}`}>{o.status}</span></p>
            <ul className="space-y-1">
              {o.lines.map((l) => (
                <li key={l.id} className={`flex items-start gap-2 ${l.voided ? "text-[#a3a39c] line-through" : ""}`}>
                  <span className="w-7 shrink-0 font-bold tabular-nums">{l.qty}×</span>
                  <span className="min-w-0 flex-1">
                    <span className="font-semibold">{l.name}</span>
                    {l.modifiers?.length ? <span className="block text-xs text-[#6d6d66] no-underline">{l.modifiers.map((m) => m.option).join(", ")}</span> : null}
                    {l.guest && <span className="block text-xs text-[#8a8a83]">{l.guest}</span>}
                    {(l.voided || l.comp) && <span className="block text-xs font-bold text-ember no-underline">{l.comp ? "Free" : "Removed"}: {l.voidReason}</span>}
                  </span>
                  <span className="shrink-0 tabular-nums">{l.comp ? "Free" : formatINR(l.amountPaise)}</span>
                  {!settled && me.canMoney && !l.voided && !l.comp && (
                    <button type="button" onClick={() => setSheet({ kind: "void", line: l })} className="press shrink-0 rounded-full px-2 text-xs font-bold text-ember" aria-label={`Remove ${l.name}`}>Remove</button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </section>

      <CustomerRow auth={auth} bill={bill} disabled={settled} onBill={(b) => { setBill(b); onChanged(); }} loyalty={s.loyaltyEarnBp > 0} />

      <section aria-label="Totals" className="rounded-3xl border border-[#ececE6] bg-white p-4 text-[15px]">
        <Line l="Items" r={formatINR(bill.itemsPaise)} />
        {bill.discountPaise > 0 && <Line l={`Discount${bill.discount?.kind === "percent" ? ` ${pct(bill.discount.value)}` : bill.discount?.kind === "points" ? ` (${bill.discount.value} points)` : ""}${bill.discount?.reason ? ` · ${bill.discount.reason}` : ""}`} r={`−${formatINR(bill.discountPaise)}`} />}
        {bill.serviceChargePaise > 0 && <Line l={`Service charge ${pct(bill.serviceChargeBp)}`} r={formatINR(bill.serviceChargePaise)} />}
        {bill.taxGroups.map((g) => <Line key={g.rateBp} l={`GST ${pct(g.rateBp)} (CGST + SGST)`} r={formatINR(g.cgstPaise + g.sgstPaise)} />)}
        {bill.roundOffPaise !== 0 && <Line l="Round off" r={formatINR(bill.roundOffPaise)} />}
        <div className="mt-2 flex items-baseline justify-between border-t border-[#ececE6] pt-2">
          <span className="font-display text-xl font-extrabold">Total</span>
          <span className="font-display text-3xl font-extrabold tabular-nums">{formatINR(bill.totalPaise)}</span>
        </div>
        {!settled && me.canMoney && (
          <div className="mt-3 flex flex-wrap gap-2">
            <Btn size="sm" onClick={() => setSheet({ kind: "discount" })}>{bill.discount ? "Change discount" : "Discount"}</Btn>
            {bill.discount && <Btn size="sm" tone="ghost" disabled={busy} onClick={() => run(() => setDiscount(auth, sessionId, null, null, ""))}>Remove discount</Btn>}
            {bill.kind === "table" && s.serviceChargeBp > 0 && (
              <Btn size="sm" tone="ghost" disabled={busy} onClick={() => run(() => setService(auth, sessionId, !bill.serviceWaived))}>{bill.serviceWaived ? "Add service charge" : "Remove service charge"}</Btn>
            )}
          </div>
        )}
        {bill.guests.length > 1 && (
          <div className="mt-3 rounded-2xl bg-[#f6f6f3] p-3 text-sm">
            <p className="mb-1 font-bold">Each person&apos;s share</p>
            {bill.guests.map((g) => <Line key={g.id} l={g.name} r={formatINR(g.sharePaise)} />)}
          </div>
        )}
        <EqualSplit total={bill.totalPaise} />
      </section>

      <PaySection auth={auth} bill={bill} menu={menu} disabled={busy} onBill={(b) => { setBill(b); onChanged(); }}
        onSettle={() => run(() => settle(auth, sessionId), (b) => {
          if ("lines" in b && autoPrintInvoice) printBill(b);
          if ("lines" in b && b.status === "closed") onClosed();
        })} />

      {sheet?.kind === "void" && (
        <ReasonSheet title={`Remove ${sheet.line.qty}× ${sheet.line.name}`} reasons={VOID_REASONS} busy={busy} err={err}
          actions={[
            { label: "Remove (stock back)", tone: "ember", go: (r) => run(() => voidItem(auth, sheet.line.id, r, false)) },
            { label: "Give free", tone: "light", go: (r) => run(() => voidItem(auth, sheet.line.id, r, true)) },
          ]} onClose={() => setSheet(null)} />
      )}
      {sheet?.kind === "discount" && <DiscountSheet bill={bill} canManage={me.canManage} busy={busy} err={err} onClose={() => setSheet(null)}
        onApply={(k, v, r) => run(() => setDiscount(auth, sessionId, k, v, r))} />}
      {sheet?.kind === "move" && (
        <Sheet title={`Move ${bill.label} to`} onClose={() => setSheet(null)}>
          <div className="grid grid-cols-4 gap-2">
            {menu.tables.map((t) => {
              const used = checks.some((c) => c.tableId === t.id);
              return <Btn key={t.id} disabled={used || busy} onClick={() => run(() => transferCheck(auth, sessionId, t.id))}>{t.label}</Btn>;
            })}
          </div>
          <p className="mt-3 text-xs text-[#8a8a83]">Tables in use are greyed out. To join two tables, use Merge.</p>
          <ErrorLine msg={err} />
        </Sheet>
      )}
      {sheet?.kind === "merge" && (
        <Sheet title={`Merge ${bill.label} into`} onClose={() => setSheet(null)}>
          <div className="flex flex-col gap-2">
            {checks.filter((c) => c.id !== sessionId && !c.settled).map((c) => (
              <Btn key={c.id} disabled={busy} className="justify-between" onClick={() => run(() => mergeChecks(auth, sessionId, c.id), () => onClosed())}>
                <span>{c.label}</span><span className="tabular-nums">{formatINR(c.totalPaise)}</span>
              </Btn>
            ))}
          </div>
          <p className="mt-3 text-xs text-[#8a8a83]">Everything on {bill.label} (orders, guests, payments) moves to the bill you pick.</p>
          <ErrorLine msg={err} />
        </Sheet>
      )}
      {sheet?.kind === "close" && (
        <ReasonSheet title={bill.totalPaise > 0 ? `Close ${bill.label} without full payment` : `Close empty ${bill.label}`}
          reasons={bill.totalPaise > 0 ? ["Walked out", "Wrote off"] : ["Opened by mistake", "Customer left before ordering"]} busy={busy} err={err}
          note={bill.totalPaise > 0 ? `${formatINR(bill.duePaise)} will be recorded as unpaid. Needs a manager.` : undefined}
          actions={[{ label: "Close bill", tone: "ember", go: (r) => run(() => closeCheck(auth, sessionId, r), () => onClosed()) }]} onClose={() => setSheet(null)} />
      )}
    </div>
  );
};

const Line = ({ l, r }: { l: string; r: string }) => (
  <div className="flex justify-between gap-3 py-0.5"><span className="text-[#55554f]">{l}</span><span className="tabular-nums">{r}</span></div>
);

const EqualSplit = ({ total }: { total: number }) => {
  const [n, setN] = useState(1);
  if (total <= 0) return null;
  const each = Math.ceil(total / n / 100) * 100;
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
      <span className="font-semibold text-[#55554f]">Split equally</span>
      <div className="flex items-center rounded-full bg-[#f3f3ef]">
        <button type="button" aria-label="Fewer people" onClick={() => setN(Math.max(1, n - 1))} className="press h-8 w-8 rounded-full font-bold">−</button>
        <span className="w-6 text-center font-bold tabular-nums">{n}</span>
        <button type="button" aria-label="More people" onClick={() => setN(Math.min(30, n + 1))} className="press h-8 w-8 rounded-full font-bold">+</button>
      </div>
      {n > 1 && <span className="font-bold">{formatINR(each)} each{each * n !== total ? ` (last pays ${formatINR(total - each * (n - 1))})` : ""}</span>}
    </div>
  );
};

const ReasonSheet = ({ title, reasons, actions, busy, err, note, onClose }: {
  title: string; reasons: string[]; busy: boolean; err: string | null; note?: string; onClose: () => void;
  actions: { label: string; tone: "ember" | "light"; go: (reason: string) => void }[];
}) => {
  const [reason, setReason] = useState("");
  return (
    <Sheet title={title} onClose={onClose}>
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap gap-2">{reasons.map((r) => <Chip key={r} on={reason === r} onClick={() => setReason(r)}>{r}</Chip>)}</div>
        <Field label="Reason" value={reason} maxLength={120} onChange={(e) => setReason(e.target.value)} placeholder="Why?" />
        {note && <p className="text-sm text-[#6d6d66]">{note}</p>}
        <ErrorLine msg={err} />
        <div className="flex gap-2">
          {actions.map((a) => <Btn key={a.label} tone={a.tone} className="flex-1" disabled={!reason.trim() || busy} onClick={() => a.go(reason.trim())}>{a.label}</Btn>)}
        </div>
        <p className="text-xs text-[#8a8a83]">Saved with your name in the owner&apos;s log.</p>
      </div>
    </Sheet>
  );
};

const DiscountSheet = ({ bill, canManage, busy, err, onApply, onClose }: {
  bill: Bill; canManage: boolean; busy: boolean; err: string | null; onClose: () => void;
  onApply: (kind: "percent" | "flat" | "points", value: number, reason: string) => void;
}) => {
  const [kind, setKind] = useState<"percent" | "flat" | "points">(bill.discount?.kind ?? "percent");
  const [val, setVal] = useState(bill.discount ? String(bill.discount.kind === "percent" ? bill.discount.value / 100 : bill.discount.kind === "flat" ? bill.discount.value / 100 : bill.discount.value) : "");
  const [reason, setReason] = useState(bill.discount?.reason ?? "");
  const points = bill.customer?.points ?? 0;
  const value = kind === "percent" ? Math.round(Number(val) * 100) : kind === "flat" ? rupeesToPaise(val) : Math.floor(Number(val));
  const ok = Number.isFinite(value) && value > 0 && (kind === "points" || reason.trim().length > 0);
  return (
    <Sheet title="Discount" onClose={onClose}>
      <div className="flex flex-col gap-3">
        <div className="flex gap-2">
          <Chip on={kind === "percent"} onClick={() => setKind("percent")}>Percent</Chip>
          <Chip on={kind === "flat"} onClick={() => setKind("flat")}>Amount ₹</Chip>
          <Chip on={kind === "points"} onClick={() => setKind("points")}>Points{bill.customer ? ` (${points})` : ""}</Chip>
        </div>
        {kind === "percent" && <div className="flex flex-wrap gap-2">{[5, 10, 15, 20].map((p) => <Chip key={p} on={val === String(p)} onClick={() => setVal(String(p))}>{p}%</Chip>)}</div>}
        {kind === "points" && !bill.customer && <p className="text-sm text-ember">Add the customer&apos;s phone number on the bill first.</p>}
        <Field label={kind === "percent" ? "Percent" : kind === "flat" ? "Rupees off" : "Points to use"} inputMode="decimal" value={val} onChange={(e) => setVal(e.target.value)}
          hint={kind === "percent" && !canManage ? "Up to 20% without a manager." : undefined} />
        {kind !== "points" && (
          <>
            <div className="flex flex-wrap gap-2">{DISCOUNT_REASONS.map((r) => <Chip key={r} on={reason === r} onClick={() => setReason(r)}>{r}</Chip>)}</div>
            <Field label="Reason" value={reason} maxLength={120} onChange={(e) => setReason(e.target.value)} />
          </>
        )}
        <ErrorLine msg={err} />
        <Btn tone="dark" size="lg" disabled={!ok || busy} onClick={() => onApply(kind, value, reason.trim())}>Apply discount</Btn>
      </div>
    </Sheet>
  );
};

const CustomerRow = ({ auth, bill, disabled, loyalty, onBill }: { auth: PosAuth; bill: Bill; disabled: boolean; loyalty: boolean; onBill: (b: Bill) => void }) => {
  const [phone, setPhone] = useState(bill.customer?.phone ?? "");
  const [name, setName] = useState(bill.customer?.name ?? "");
  const [info, setInfo] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const lookup = async (p: string) => {
    if (p.replace(/\D/g, "").length !== 10) return;
    try {
      const r = await findCustomer(auth, p);
      if (r.customer) {
        setName((n) => n || r.customer!.name || "");
        setInfo(`${r.customer.visits} visit${r.customer.visits === 1 ? "" : "s"} · ${formatINR(r.customer.spentPaise)} spent${loyalty ? ` · ${r.customer.points} points` : ""}`);
      } else setInfo("New customer");
    } catch {}
  };
  if (!open && !bill.customer) {
    return disabled ? null : <Btn className="self-start" onClick={() => setOpen(true)}>Add customer phone{loyalty ? " (points)" : ""}</Btn>;
  }
  return (
    <section aria-label="Customer" className="rounded-3xl border border-[#ececE6] bg-white p-4">
      {bill.customer && !open ? (
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="font-bold">{bill.customer.name ?? "Customer"} · {bill.customer.phone}</p>
            {loyalty && bill.customer.points != null && <p className="text-sm text-[#6d6d66]">{bill.customer.points} points</p>}
          </div>
          {!disabled && <Btn size="sm" tone="ghost" onClick={() => setOpen(true)}>Change</Btn>}
        </div>
      ) : (
        <div className="flex flex-wrap items-end gap-2">
          <Field className="w-40" label="Phone" inputMode="numeric" value={phone} maxLength={14} onChange={(e) => { setPhone(e.target.value); setInfo(null); lookup(e.target.value); }} />
          <Field className="min-w-0 flex-1" label="Name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
          <Btn tone="dark" onClick={async () => {
            setErr(null);
            try { onBill(await setCustomer(auth, bill.sessionId, phone, name)); setOpen(false); } catch (e) { setErr(errText(e)); }
          }}>Save</Btn>
          {info && <p className="w-full text-sm text-[#6d6d66]">{info}</p>}
          <div className="w-full"><ErrorLine msg={err} /></div>
        </div>
      )}
    </section>
  );
};

const PaySection = ({ auth, bill, menu, disabled, onBill, onSettle }: {
  auth: PosAuth; bill: Bill; menu: PosMenu; disabled: boolean; onBill: (b: Bill) => void; onSettle: () => void;
}) => {
  const [method, setMethod] = useState<PayMethod>("upi");
  const [amount, setAmount] = useState("");
  const [tendered, setTendered] = useState("");
  const [ref, setRef] = useState("");
  const [qr, setQr] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const s = menu.settings;
  const settled = !!bill.invoiceNo;
  const amt = amount ? rupeesToPaise(amount) : bill.duePaise;
  const change = method === "cash" && tendered ? rupeesToPaise(tendered) - amt : null;

  useEffect(() => {
    if (method !== "upi" || !s.upiVpa || amt <= 0) { const t = setTimeout(() => setQr(null), 0); return () => clearTimeout(t); }
    let live = true;
    QRCode.toDataURL(upiLink(s.upiVpa, s.upiPayee, amt, `${s.name} ${bill.label}`), { margin: 1, width: 220 }).then((d) => live && setQr(d)).catch(() => {});
    return () => { live = false; };
  }, [method, amt, s.upiVpa, s.upiPayee, s.name, bill.label]);

  if (!menu.me.canMoney) {
    return <p className="rounded-2xl bg-[#f6f6f3] p-4 text-sm text-[#6d6d66]">Due {formatINR(bill.duePaise)}. A cashier takes payment.</p>;
  }

  const record = async () => {
    setBusy(true);
    setErr(null);
    try {
      onBill(await addPayment(auth, bill.sessionId, method, amt, ref));
      setAmount(""); setTendered(""); setRef("");
    } catch (e) { setErr(errText(e)); }
    setBusy(false);
  };

  return (
    <section aria-label="Payment" className="rounded-3xl border-2 border-ink bg-white p-4">
      <div className="flex items-baseline justify-between">
        <h3 className="font-display text-xl font-extrabold">{settled ? "Paid" : "Take payment"}</h3>
        <span className="text-sm font-bold">Paid {formatINR(bill.paidPaise)} · <span className={bill.duePaise > 0 ? "text-ember" : "text-emerald-700"}>Due {formatINR(Math.max(0, bill.duePaise))}</span></span>
      </div>
      {bill.payments.length > 0 && (
        <ul className="mt-2 space-y-1 text-sm">
          {bill.payments.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-2 rounded-xl bg-[#f6f6f3] px-3 py-2">
              <span><b>{methodName[p.method]}</b>{p.reference ? ` · ${p.reference}` : ""}<span className="text-[#8a8a83]"> · {p.staff}</span></span>
              <span className="flex items-center gap-2 tabular-nums">{formatINR(p.amountPaise)}
                {!settled && <button type="button" className="press text-xs font-bold text-ember" onClick={async () => {
                  setErr(null);
                  try { onBill(await removePayment(auth, p.id, "Entered by mistake")); } catch (e) { setErr(errText(e)); }
                }}>Undo</button>}
              </span>
            </li>
          ))}
        </ul>
      )}
      {!settled && bill.duePaise > 0 && (
        <div className="mt-3 flex flex-col gap-3">
          <div className="flex flex-wrap gap-2">{(["upi", "cash", "card", "other"] as PayMethod[]).map((m) => <Chip key={m} on={method === m} onClick={() => setMethod(m)}>{methodName[m]}</Chip>)}</div>
          <div className="flex flex-wrap gap-2">
            <Field className="w-36" label="Amount ₹" inputMode="decimal" placeholder={(bill.duePaise / 100).toFixed(2)} value={amount} onChange={(e) => setAmount(e.target.value)} />
            {method === "cash" && <Field className="w-36" label="Cash given ₹" inputMode="decimal" value={tendered} onChange={(e) => setTendered(e.target.value)} />}
            {(method === "upi" || method === "card") && <Field className="min-w-0 flex-1" label={method === "upi" ? "UTR / last 4 (optional)" : "Card last 4 (optional)"} value={ref} maxLength={40} onChange={(e) => setRef(e.target.value)} />}
          </div>
          {change !== null && change >= 0 && <p className="rounded-xl bg-lime px-3 py-2 font-bold">Give back {formatINR(change)}</p>}
          {change !== null && change < 0 && <p className="text-sm font-semibold text-ember">Cash given is less than the amount.</p>}
          {method === "upi" && (s.upiVpa
            ? qr && <div className="flex items-center gap-4 rounded-2xl bg-[#f6f6f3] p-3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={qr} alt={`UPI QR for ${formatINR(amt)} to ${s.upiVpa}`} width={160} height={160} className="rounded-lg" />
                <p className="text-sm text-[#55554f]">Customer scans to pay <b>{formatINR(amt)}</b> to <b>{s.upiVpa}</b>. Check the money arrived, then record it.</p>
              </div>
            : <p className="text-sm text-[#6d6d66]">Add your UPI ID in Admin → Billing to show a payment QR here.</p>)}
          <ErrorLine msg={err} />
          <Btn tone="dark" size="lg" disabled={busy || disabled || !(amt > 0)} onClick={record}>Record {methodName[method]} {Number.isFinite(amt) && amt > 0 ? formatINR(amt) : ""}</Btn>
        </div>
      )}
      {!settled && bill.duePaise <= 0 && bill.totalPaise > 0 && (
        <div className="mt-3 flex flex-col gap-2">
          {bill.duePaise < 0 && <p className="text-sm font-semibold text-ember">{formatINR(-bill.duePaise)} more than the bill was recorded. Undo a payment first.</p>}
          <Btn tone="lime" size="lg" disabled={disabled || bill.duePaise < 0} onClick={onSettle}>Settle &amp; get invoice</Btn>
          {bill.activeOrders > 0 && <p className="text-xs text-[#8a8a83]">The bill stays on the list until the kitchen finishes its {bill.activeOrders} order{bill.activeOrders === 1 ? "" : "s"}.</p>}
        </div>
      )}
      {settled && <p className="mt-2 text-sm font-semibold text-emerald-700">Settled · {bill.invoiceNo}{bill.pointsEarned ? ` · ${bill.pointsEarned} points earned` : ""}</p>}
    </section>
  );
};
