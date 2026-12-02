"use client";

import { useState } from "react";
import { formatINR } from "@/lib/money";
import { kindName, type CartLine, type CheckSummary, type NewCheck } from "@/lib/pos";
import { KotTicket, usePrinter } from "@/components/print/Receipts";
import { PinGate } from "@/components/staff/PinGate";
import { ageLabel, minutesSince, useNow } from "@/components/staff/common";
import { CheckPanel } from "./CheckPanel";
import { Btn, Chip } from "./kit";
import { OrderPad } from "./OrderPad";
import { DayPanel, NewCheckSheet, ReservationsPanel } from "./Panels";
import { useDeviceFlag, usePos } from "./usePos";

type View =
  | { v: "idle" }
  | { v: "order"; target: NewCheck | { sessionId: string }; label: string; back: string | null }
  | { v: "check"; id: string }
  | { v: "day" }
  | { v: "bookings" };

const FILTERS = [["all", "All"], ["table", "Dine-in"], ["counter", "Takeaway & delivery"], ["due", "Unpaid"], ["ready", "Food ready"]] as const;

export const PosApp = ({ slug, restaurantName }: { slug: string; restaurantName: string }) => {
  const p = usePos(slug, "cashier");
  const now = useNow();
  const { print, portal } = usePrinter();
  const [view, setView] = useState<View>({ v: "idle" });
  const [newSheet, setNewSheet] = useState(false);
  const [filter, setFilter] = useState<(typeof FILTERS)[number][0]>("all");
  const [toast, setToast] = useState<string | null>(null);
  const [kotAuto, setKotAuto] = useDeviceFlag("pos-kot", false);
  const [invAuto, setInvAuto] = useDeviceFlag("pos-invoice", true);
  const [showPrefs, setShowPrefs] = useState(false);

  if (!p.checked) return null;
  if (!p.pin || !p.auth) return <PinGate title="Counter" subtitle={`${restaurantName} · your PIN (cashier or manager)`} error={p.error} onSubmit={p.login} />;
  if (!p.menu) return <p className="p-8 text-center text-sm text-muted">{p.offline ? "No connection. Retrying…" : "Loading…"}</p>;

  const auth = p.auth;
  const menu = p.menu;
  const checks = p.checks ?? [];
  const shown = checks.filter((c) =>
    filter === "all" ? true : filter === "table" ? c.kind === "table" : filter === "counter" ? c.kind !== "table" : filter === "due" ? !c.settled && c.duePaise > 0 : c.readyOrders > 0);
  const flash = (m: string) => { setToast(m); setTimeout(() => setToast(null), 4000); };

  const printKot = (label: string, number: number, cart: CartLine[], notes: string) => print(
    <KotTicket restaurant={menu.settings.name} o={{ number, table: label, createdAt: new Date().toISOString(), placedBy: menu.me.name, notes: notes || null,
      items: cart.map((l) => ({ name: l.name, qty: l.qty, notes: l.notes || null, modifiers: l.optionNames.map((o) => ({ group: "", option: o })) })) }} />,
    menu.settings.printWidth,
  );

  const checkCard = (c: CheckSummary) => {
    const active = view.v === "check" && view.id === c.id;
    return (
      <li key={c.id}>
        <button type="button" onClick={() => setView({ v: "check", id: c.id })} aria-current={active}
          className={`press w-full rounded-2xl border-[1.5px] p-3 text-left ${active ? "border-ink bg-ink text-white" : "border-[#ececE6] bg-white"}`}>
          <div className="flex items-start justify-between gap-2">
            <span className="font-display text-lg font-extrabold leading-tight">{c.label}</span>
            <span className="font-bold tabular-nums">{formatINR(c.totalPaise)}</span>
          </div>
          <div className={`mt-1 flex flex-wrap items-center gap-1.5 text-xs font-semibold ${active ? "text-white/70" : "text-[#6d6d66]"}`}>
            <span>{kindName[c.kind]}</span><span>·</span><span>{ageLabel(minutesSince(c.openedAt, now))}</span>
            {c.readyOrders > 0 && <span className="rounded-full bg-emerald-500 px-2 py-0.5 text-black">{c.readyOrders} ready</span>}
            {c.billRequested && !c.settled && <span className="rounded-full bg-ember px-2 py-0.5 text-white">bill asked</span>}
            {c.guestPaidClaim && !c.settled && <span className="rounded-full bg-lime px-2 py-0.5 text-ink">says paid</span>}
            {c.settled ? <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-emerald-800">paid · waiting on kitchen</span>
              : c.paidPaise > 0 && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-amber-800">due {formatINR(c.duePaise)}</span>}
          </div>
        </button>
      </li>
    );
  };

  return (
    <div className="flex h-dvh flex-col bg-[#fafaf7] text-ink">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-[#ececE6] bg-white px-4 py-2.5">
        <div className="flex items-center gap-3">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-ink font-display text-lg font-extrabold text-lime">{restaurantName.charAt(0)}</span>
          <div className="leading-tight">
            <h1 className="font-display text-lg font-extrabold">{restaurantName} <span className="text-[#9a9a94]">· counter</span></h1>
            <p className="text-xs text-[#6d6d66]">{menu.me.name}{p.offline ? " · offline, retrying" : ""}{p.queued ? ` · ${p.queued} order${p.queued === 1 ? "" : "s"} waiting to send` : ""}</p>
          </div>
        </div>
        <nav className="flex flex-wrap gap-1.5" aria-label="Counter">
          <Btn tone="dark" onClick={() => setNewSheet(true)}>+ New order</Btn>
          <Btn onClick={() => setView({ v: "bookings" })}>Bookings</Btn>
          {menu.me.canMoney && <Btn onClick={() => setView({ v: "day" })}>Day close</Btn>}
          <Btn onClick={() => setShowPrefs(!showPrefs)} aria-expanded={showPrefs}>Printing</Btn>
          <Btn tone="ghost" onClick={p.logout}>Lock</Btn>
        </nav>
        {showPrefs && (
          <div className="flex w-full flex-wrap items-center gap-2 border-t border-[#f0f0ea] pt-2 text-sm">
            <Chip on={kotAuto} onClick={() => setKotAuto(!kotAuto)}>Print KOT when I send an order</Chip>
            <Chip on={invAuto} onClick={() => setInvAuto(!invAuto)}>Print invoice when settled</Chip>
            <span className="text-xs text-[#8a8a83]">Paper {menu.settings.printWidth} mm (change in Admin → Billing). Saved on this device.</span>
          </div>
        )}
      </header>

      {(toast || p.queueProblems.length > 0) && (
        <div role="status" className="mx-4 mt-2 rounded-xl bg-ink px-4 py-2 text-sm font-semibold text-white">
          {toast}
          {p.queueProblems.map((q) => <p key={q}>Not sent: {q}</p>)}
          {p.queueProblems.length > 0 && <button type="button" className="underline" onClick={p.clearQueueProblems}>Dismiss</button>}
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        <aside className={`w-full shrink-0 flex-col border-r border-[#ececE6] bg-white md:flex md:w-[320px] ${view.v === "idle" ? "flex" : "hidden"}`} aria-label="Open bills">
          <div className="flex gap-1.5 overflow-x-auto px-3 pt-3 no-scrollbar">
            {FILTERS.map(([k, l]) => <Chip key={k} on={filter === k} onClick={() => setFilter(k)}>{l}</Chip>)}
          </div>
          <p className="px-3 pt-2 text-xs font-bold uppercase tracking-wide text-[#8a8a83]">{shown.length} open · {formatINR(checks.reduce((s, c) => s + (c.settled ? 0 : c.duePaise), 0))} to collect</p>
          <ul className="flex-1 space-y-2 overflow-y-auto p-3">
            {shown.map(checkCard)}
            {p.checks && shown.length === 0 && <li className="rounded-2xl border border-dashed border-[#e2e2dc] py-10 text-center text-sm text-[#8a8a83]">No open bills</li>}
          </ul>
        </aside>

        <main className={`min-w-0 flex-1 overflow-y-auto p-4 md:block ${view.v === "idle" ? "hidden" : "block"}`}>
          {view.v !== "idle" && <button type="button" onClick={() => setView({ v: "idle" })} className="press mb-3 rounded-full bg-[#f3f3ef] px-4 py-2 text-sm font-bold md:hidden">← Bills</button>}
          {view.v === "idle" && (
            <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
              <p className="font-display text-2xl font-extrabold">Pick a bill, or start a new order</p>
              <div className="flex flex-wrap justify-center gap-2">
                <Btn tone="dark" size="lg" onClick={() => setNewSheet(true)}>+ New order</Btn>
              </div>
            </div>
          )}
          {view.v === "order" && (
            <div className="h-full">
              <OrderPad auth={auth} menu={menu} target={view.target} label={view.label}
                onCancel={() => setView(view.back ? { v: "check", id: view.back } : { v: "idle" })}
                onDone={(r, cart, notes) => {
                  if ("queued" in r) {
                    flash("No connection. The order is saved on this device and will send automatically.");
                    setView({ v: "idle" });
                    return;
                  }
                  if (kotAuto) printKot(view.label, r.orderNumber, cart, notes);
                  flash(`Order #${r.orderNumber} sent to the kitchen.`);
                  p.refresh();
                  setView({ v: "check", id: r.sessionId });
                }} />
            </div>
          )}
          {view.v === "check" && (
            <CheckPanel key={view.id} auth={auth} menu={menu} sessionId={view.id} checks={checks} autoPrintInvoice={invAuto}
              print={(n) => print(n, menu.settings.printWidth)} onChanged={p.refresh}
              onClosed={() => { p.refresh(); setView({ v: "idle" }); }}
              onAddItems={(label) => setView({ v: "order", target: { sessionId: view.id }, label, back: view.id })} />
          )}
          {view.v === "day" && <DayPanel auth={auth} restaurant={menu.settings.name} print={(n) => print(n, menu.settings.printWidth)} />}
          {view.v === "bookings" && <ReservationsPanel auth={auth} menu={menu} checks={checks} onSeated={(id) => { p.refresh(); setView({ v: "check", id }); }} />}
        </main>
      </div>

      {newSheet && (
        <NewCheckSheet menu={menu} checks={checks} onClose={() => setNewSheet(false)}
          onOpenExisting={(id) => { setNewSheet(false); setView({ v: "check", id }); }}
          onStart={(target, label) => { setNewSheet(false); setView({ v: "order", target, label, back: null }); }} />
      )}
      {portal}
    </div>
  );
};
