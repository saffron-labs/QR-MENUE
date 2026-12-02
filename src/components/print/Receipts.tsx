"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { formatINR } from "@/lib/money";
import { methodName, type Bill, type PosSettings } from "@/lib/pos";

/**
 * Prints with the browser's print dialog onto any printer the device knows, including USB/Bluetooth thermal
 * printers. For no dialog at all, run Chrome with --kiosk-printing on the counter PC (see README).
 */
export const usePrinter = () => {
  const [job, setJob] = useState<{ node: ReactNode; width: "58" | "80"; id: number } | null>(null);
  useEffect(() => {
    if (!job) return;
    const t = setTimeout(() => {
      window.print();
      setJob(null);
    }, 60);
    return () => clearTimeout(t);
  }, [job]);
  const print = useCallback((node: ReactNode, width: "58" | "80" = "80") => setJob({ node, width, id: Date.now() }), []);
  const portal = job && typeof document !== "undefined"
    ? createPortal(
        <div id="print-root" style={{ width: job.width === "58" ? "48mm" : "72mm" }}>
          <style>{`@page { size: ${job.width}mm auto; margin: 2mm 0; }`}</style>
          {job.node}
        </div>,
        document.body,
      )
    : null;
  return { print, portal };
};

const Row = ({ l, r, b = false }: { l: ReactNode; r: ReactNode; b?: boolean }) => (
  <div style={{ display: "flex", justifyContent: "space-between", gap: 8, fontWeight: b ? 800 : 400 }}>
    <span>{l}</span><span style={{ whiteSpace: "nowrap" }}>{r}</span>
  </div>
);
const Rule = () => <div style={{ borderTop: "1px dashed #000", margin: "4px 0" }} />;
const rs = (p: number) => formatINR(p).replace("₹", "");
const dt = (iso: string | null | undefined) =>
  new Date(iso ?? Date.now()).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

export const BillReceipt = ({ bill, s, copy }: { bill: Bill; s: PosSettings; copy?: string }) => {
  const lines = bill.lines.filter((l) => !l.voided);
  const merged = Object.values(
    lines.reduce<Record<string, { name: string; qty: number; unit: number; amount: number; comp: boolean }>>((acc, l) => {
      const mods = l.modifiers?.length ? ` (${l.modifiers.map((m) => m.option).join(", ")})` : "";
      const k = `${l.name}${mods}|${l.unitPaise}|${l.comp}`;
      acc[k] ??= { name: `${l.name}${mods}`, qty: 0, unit: l.unitPaise, amount: 0, comp: l.comp };
      acc[k].qty += l.qty;
      acc[k].amount += l.comp ? 0 : l.amountPaise;
      return acc;
    }, {}),
  );
  const isInvoice = !!bill.invoiceNo;
  return (
    <div style={{ fontFamily: "ui-monospace, Menlo, Consolas, monospace", fontSize: 11, lineHeight: 1.35, color: "#000" }}>
      <div style={{ textAlign: "center" }}>
        <div style={{ fontSize: 15, fontWeight: 800 }}>{s.name}</div>
        {s.legalName && s.legalName !== s.name && <div>{s.legalName}</div>}
        {s.address && <div>{s.address}</div>}
        {s.phone && <div>Ph: {s.phone}</div>}
        {s.gstin && <div>GSTIN: {s.gstin}</div>}
        {s.fssai && <div>FSSAI: {s.fssai}</div>}
        <div style={{ fontWeight: 800, marginTop: 4 }}>{isInvoice ? (s.gstin ? "TAX INVOICE" : "INVOICE") : "BILL (NOT PAID)"}{copy ? ` · ${copy}` : ""}</div>
      </div>
      <Rule />
      {isInvoice && <Row l="Invoice" r={bill.invoiceNo} />}
      <Row l="Date" r={dt(bill.settledAt ?? undefined)} />
      <Row l={bill.kind === "table" ? "Table" : "Order"} r={bill.label} />
      {bill.customer?.name && <Row l="Customer" r={bill.customer.name} />}
      {bill.customer?.phone && <Row l="Phone" r={bill.customer.phone} />}
      {bill.deliveryAddress && <div>Deliver to: {bill.deliveryAddress}</div>}
      <Rule />
      <Row l={<b>Item</b>} r={<b>Amount</b>} />
      {merged.map((m, i) => (
        <div key={i}>
          <div>{m.name}</div>
          <Row l={`  ${m.qty} x ${rs(m.unit)}`} r={m.comp ? "FREE" : rs(m.amount)} />
        </div>
      ))}
      <Rule />
      <Row l="Item total" r={rs(bill.itemsPaise)} />
      {bill.discountPaise > 0 && <Row l={`Discount${bill.discount?.kind === "points" ? " (points)" : bill.discount?.reason ? ` (${bill.discount.reason})` : ""}`} r={`-${rs(bill.discountPaise)}`} />}
      {bill.serviceChargePaise > 0 && <Row l={`Service charge ${bill.serviceChargeBp / 100}%`} r={rs(bill.serviceChargePaise)} />}
      {bill.taxGroups.map((g) => (
        <div key={g.rateBp}>
          <Row l={`CGST ${g.rateBp / 200}% on ${rs(g.taxablePaise)}`} r={rs(g.cgstPaise)} />
          <Row l={`SGST ${g.rateBp / 200}%`} r={rs(g.sgstPaise)} />
        </div>
      ))}
      {bill.roundOffPaise !== 0 && <Row l="Round off" r={rs(bill.roundOffPaise)} />}
      <Rule />
      <div style={{ fontSize: 14 }}><Row b l="TOTAL" r={`Rs ${rs(bill.totalPaise)}`} /></div>
      {bill.payments.length > 0 && (
        <>
          <Rule />
          {bill.payments.map((p) => <Row key={p.id} l={`Paid ${methodName[p.method]}${p.reference ? ` ${p.reference}` : ""}`} r={rs(p.amountPaise)} />)}
          {bill.duePaise > 0 && <Row b l="Balance due" r={rs(bill.duePaise)} />}
        </>
      )}
      {(bill.pointsEarned ?? 0) > 0 && <div>Points earned: {bill.pointsEarned}{bill.customer?.points != null ? ` · balance ${bill.customer.points + (bill.pointsEarned ?? 0) - (bill.pointsRedeemed ?? 0)}` : ""}</div>}
      <Rule />
      <div style={{ textAlign: "center" }}>
        {s.gstin && <div>SAC 996331 · Restaurant service</div>}
        <div>{s.billFooter ?? "Thank you! Visit again."}</div>
      </div>
    </div>
  );
};

export type KotOrder = {
  number: number; table: string; createdAt: string; placedBy?: string | null; notes: string | null; customer?: string | null; channel?: string;
  items: { name: string; qty: number; notes: string | null; modifiers: { group: string; option: string }[] | null; voided?: boolean }[];
};

export const KotTicket = ({ o, restaurant }: { o: KotOrder; restaurant: string }) => (
  <div style={{ fontFamily: "ui-monospace, Menlo, Consolas, monospace", fontSize: 12, lineHeight: 1.3, color: "#000", pageBreakAfter: "always" }}>
    <div style={{ textAlign: "center", fontWeight: 800 }}>KOT · {restaurant}</div>
    <Rule />
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
      <span style={{ fontSize: 22, fontWeight: 800 }}>#{o.number}</span>
      <span style={{ fontSize: 14, fontWeight: 800 }}>{o.table}</span>
    </div>
    <div>{dt(o.createdAt)}{o.placedBy ? ` · ${o.placedBy}` : ""}</div>
    {o.customer && <div>{o.customer}</div>}
    <Rule />
    {o.items.filter((i) => !i.voided).map((it, i) => (
      <div key={i} style={{ marginBottom: 3 }}>
        <div style={{ fontSize: 14, fontWeight: 800 }}>{it.qty} x {it.name}</div>
        {it.modifiers?.length ? <div>  {it.modifiers.map((m) => m.option).join(", ")}</div> : null}
        {it.notes && <div>  NOTE: {it.notes}</div>}
      </div>
    ))}
    {o.notes && (<><Rule /><div style={{ fontWeight: 800 }}>ORDER NOTE: {o.notes}</div></>)}
    <Rule />
  </div>
);
