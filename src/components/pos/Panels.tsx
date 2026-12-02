"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { formatINR } from "@/lib/money";
import {
  cashMove, channelName, closeDay, fetchDay, fetchReservations, methodName, rupeesToPaise, saveReservation, setReservationStatus,
  type Channel, type CheckKind, type CheckSummary, type DaySummary, type NewCheck, type PosAuth, type PosMenu, type Reservation,
} from "@/lib/pos";
import { Btn, Chip, ErrorLine, Field, Sheet, errText } from "./kit";

// ---------- new check ----------
const STARTS: { key: string; label: string; kind: CheckKind; channel?: Channel }[] = [
  { key: "table", label: "Dine-in", kind: "table" },
  { key: "takeaway", label: "Takeaway", kind: "takeaway" },
  { key: "phone", label: "Phone order", kind: "delivery", channel: "phone" },
  { key: "delivery", label: "Own delivery", kind: "delivery", channel: "pos" },
  { key: "zomato", label: "Zomato", kind: "online", channel: "zomato" },
  { key: "swiggy", label: "Swiggy", kind: "online", channel: "swiggy" },
];

export const NewCheckSheet = ({ menu, checks, initial, onStart, onOpenExisting, onClose }: {
  menu: PosMenu; checks: CheckSummary[]; initial?: string; onClose: () => void;
  onStart: (c: NewCheck, label: string) => void; onOpenExisting: (sessionId: string) => void;
}) => {
  const [type, setType] = useState(initial ?? "table");
  const [party, setParty] = useState(2);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState("");
  const [ref, setRef] = useState("");
  const st = STARTS.find((x) => x.key === type)!;
  const go = () => {
    const label = st.kind === "online" ? `${st.label} #${ref.trim()}` : `${st.label}${name.trim() ? ` · ${name.trim()}` : ""}`;
    onStart({ kind: st.kind, channel: st.channel, customerName: name.trim() || undefined, customerPhone: phone.trim() || undefined,
      address: address.trim() || undefined, externalRef: ref.trim() || undefined }, label);
  };
  const needRef = st.kind === "online" && !ref.trim();
  return (
    <Sheet title="New order" onClose={onClose} wide={type === "table"}>
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap gap-2">{STARTS.map((x) => <Chip key={x.key} on={type === x.key} onClick={() => setType(x.key)}>{x.label}</Chip>)}</div>
        {type === "table" ? (
          <>
            <div className="flex items-center gap-3">
              <span className="text-sm font-bold">Guests</span>
              <div className="flex items-center rounded-full bg-[#f3f3ef]">
                <button type="button" aria-label="Fewer guests" onClick={() => setParty(Math.max(1, party - 1))} className="press h-10 w-10 rounded-full text-lg font-bold">−</button>
                <span className="w-8 text-center font-bold tabular-nums">{party}</span>
                <button type="button" aria-label="More guests" onClick={() => setParty(Math.min(50, party + 1))} className="press h-10 w-10 rounded-full text-lg font-bold">+</button>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
              {menu.tables.map((t) => {
                const open = checks.find((c) => c.tableId === t.id);
                return (
                  <button key={t.id} type="button" onClick={() => (open ? onOpenExisting(open.id) : onStart({ kind: "table", tableId: t.id, partySize: party }, t.label))}
                    className={`press flex h-20 flex-col items-center justify-center rounded-2xl border-[1.5px] font-bold ${open ? "border-ember bg-ember/10" : "border-[#e2e2dc] bg-white"}`}>
                    <span className="font-display text-xl font-extrabold">{t.label}</span>
                    <span className="text-xs font-semibold text-[#6d6d66]">{open ? `${formatINR(open.totalPaise)} · open` : "free"}</span>
                  </button>
                );
              })}
            </div>
            <p className="text-xs text-[#8a8a83]">A table already in use opens its bill so you can add to it.</p>
          </>
        ) : (
          <div className="flex flex-col gap-3">
            {st.kind === "online" && <Field label={`${st.label} order ID`} value={ref} maxLength={40} onChange={(e) => setRef(e.target.value)} placeholder="From the partner app" />}
            <div className="flex gap-2">
              <Field className="min-w-0 flex-1" label="Customer name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
              <Field className="w-40" label="Phone" inputMode="numeric" value={phone} maxLength={14} onChange={(e) => setPhone(e.target.value)} />
            </div>
            {st.kind === "delivery" && <Field label="Delivery address" value={address} maxLength={300} onChange={(e) => setAddress(e.target.value)} />}
            <Btn tone="dark" size="lg" disabled={needRef} onClick={go}>Choose dishes</Btn>
            {st.kind === "online" && <p className="text-xs text-[#8a8a83]">Record the partner&apos;s payout later as an &quot;Online / app&quot; payment so the bill can be settled.</p>}
          </div>
        )}
      </div>
    </Sheet>
  );
};

// ---------- day close ----------
const Stat = ({ l, v, sub }: { l: string; v: string; sub?: string }) => (
  <div className="rounded-2xl bg-[#f6f6f3] p-3"><p className="text-xs font-bold uppercase tracking-wide text-[#8a8a83]">{l}</p><p className="font-display text-2xl font-extrabold tabular-nums">{v}</p>{sub && <p className="text-xs text-[#6d6d66]">{sub}</p>}</div>
);

export const DayPanel = ({ auth, restaurant, print }: { auth: PosAuth; restaurant: string; print: (n: ReactNode) => void }) => {
  const [d, setD] = useState<DaySummary | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [kind, setKind] = useState<"float" | "in" | "out">("float");
  const [amt, setAmt] = useState("");
  const [note, setNote] = useState("");
  const [counted, setCounted] = useState("");
  const [closeNote, setCloseNote] = useState("");
  const load = useCallback(async () => { try { setD(await fetchDay(auth)); } catch (e) { setErr(errText(e)); } }, [auth]);
  useEffect(() => { const t = setTimeout(load, 0); return () => clearTimeout(t); }, [load]);
  if (!d) return <p className="p-6 text-sm text-[#8a8a83]">{err ?? "Loading…"}</p>;
  const countedP = counted ? rupeesToPaise(counted) : NaN;
  const diff = Number.isFinite(countedP) ? countedP - d.cash.expectedPaise : null;
  const act = async (fn: () => Promise<DaySummary>) => { setErr(null); try { setD(await fn()); return true; } catch (e) { setErr(errText(e)); return false; } };

  return (
    <div className="flex flex-col gap-4 pb-10">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-wide text-[#8a8a83]">Today · {new Date(d.date).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "short" })}</p>
          <h2 className="font-display text-3xl font-extrabold tracking-tight">Day close</h2>
        </div>
        <Btn onClick={() => print(<ZReport d={d} restaurant={restaurant} />)}>Print day report</Btn>
      </div>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <Stat l="Billed" v={formatINR(d.bills.totalPaise)} sub={`${d.bills.count} bills`} />
        <Stat l="GST" v={formatINR(d.bills.cgstPaise + d.bills.sgstPaise)} sub={`on ${formatINR(d.bills.taxablePaise)}`} />
        <Stat l="Discounts" v={formatINR(d.bills.discountPaise)} sub={`voids ${d.voids.count} · free ${d.comps.count}`} />
        <Stat l="Open bills" v={String(d.unsettledWithItems)} sub={d.unpaidWalkouts ? `${d.unpaidWalkouts} walked out` : "none walked out"} />
      </div>
      <section className="rounded-3xl border border-[#ececE6] bg-white p-4">
        <h3 className="mb-2 font-bold">Money in</h3>
        <div className="grid gap-1 text-sm sm:grid-cols-2">
          {d.payments.map((p) => <div key={p.method} className="flex justify-between rounded-xl bg-[#f6f6f3] px-3 py-2"><span>{methodName[p.method]} · {p.count}</span><b className="tabular-nums">{formatINR(p.amountPaise)}</b></div>)}
          {d.byChannel.map((c) => <div key={c.channel} className="flex justify-between px-3 py-1 text-[#6d6d66]"><span>{channelName[c.channel] ?? c.channel} · {c.bills} bills</span><span className="tabular-nums">{formatINR(c.totalPaise)}</span></div>)}
          {d.payments.length === 0 && <p className="text-[#8a8a83]">No payments yet today.</p>}
        </div>
      </section>
      <section className="rounded-3xl border border-[#ececE6] bg-white p-4">
        <h3 className="mb-2 font-bold">Cash drawer</h3>
        <div className="grid grid-cols-2 gap-2 text-sm md:grid-cols-5">
          <Stat l="Opening" v={formatINR(d.cash.floatPaise)} /><Stat l="Cash sales" v={formatINR(d.cash.cashSalesPaise)} />
          <Stat l="Cash in" v={formatINR(d.cash.payInPaise)} /><Stat l="Cash out" v={formatINR(d.cash.payOutPaise)} />
          <Stat l="Should be" v={formatINR(d.cash.expectedPaise)} />
        </div>
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <div className="flex gap-1.5"><Chip on={kind === "float"} onClick={() => setKind("float")}>Opening cash</Chip><Chip on={kind === "in"} onClick={() => setKind("in")}>Cash in</Chip><Chip on={kind === "out"} onClick={() => setKind("out")}>Cash out</Chip></div>
          <Field className="w-32" label="₹" inputMode="decimal" value={amt} onChange={(e) => setAmt(e.target.value)} />
          <Field className="min-w-0 flex-1" label="For" value={note} maxLength={120} onChange={(e) => setNote(e.target.value)} placeholder={kind === "out" ? "Milk, gas, advance…" : "Optional"} />
          <Btn tone="dark" disabled={!(rupeesToPaise(amt) > 0)} onClick={async () => { if (await act(() => cashMove(auth, kind, rupeesToPaise(amt), note))) { setAmt(""); setNote(""); } }}>Save</Btn>
        </div>
        {d.cashMoves.length > 0 && (
          <ul className="mt-3 space-y-1 text-sm text-[#55554f]">
            {d.cashMoves.map((m, i) => <li key={i}>{new Date(m.at).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" })} · {m.kind === "float" ? "Opening" : m.kind === "in" ? "In" : "Out"} {formatINR(m.amountPaise)}{m.note ? ` · ${m.note}` : ""} · {m.staff}</li>)}
          </ul>
        )}
      </section>
      <section className="rounded-3xl border-2 border-ink bg-white p-4">
        <h3 className="mb-2 font-bold">Count the drawer and close the day</h3>
        {d.closed && <p className="mb-2 rounded-xl bg-lime px-3 py-2 text-sm font-bold">Closed by {d.closed.by}: counted {formatINR(d.closed.countedPaise)}, expected {formatINR(d.closed.expectedPaise)}. You can close again to update it.</p>}
        <div className="flex flex-wrap items-end gap-2">
          <Field className="w-40" label="Cash counted ₹" inputMode="decimal" value={counted} onChange={(e) => setCounted(e.target.value)} />
          <Field className="min-w-0 flex-1" label="Note" value={closeNote} maxLength={200} onChange={(e) => setCloseNote(e.target.value)} />
          <Btn tone="lime" size="lg" disabled={!Number.isFinite(countedP)} onClick={() => act(() => closeDay(auth, countedP, closeNote))}>Close day</Btn>
        </div>
        {diff !== null && <p className={`mt-2 text-sm font-bold ${diff === 0 ? "text-emerald-700" : "text-ember"}`}>{diff === 0 ? "Matches." : diff > 0 ? `${formatINR(diff)} extra in the drawer.` : `${formatINR(-diff)} short.`}</p>}
        <div className="mt-2"><ErrorLine msg={err} /></div>
      </section>
    </div>
  );
};

const R = ({ l, r }: { l: string; r: string }) => <div style={{ display: "flex", justifyContent: "space-between" }}><span>{l}</span><span>{r}</span></div>;

const ZReport = ({ d, restaurant }: { d: DaySummary; restaurant: string }) => {
  return (
    <div style={{ fontFamily: "ui-monospace, Menlo, monospace", fontSize: 11, color: "#000" }}>
      <div style={{ textAlign: "center", fontWeight: 800 }}>{restaurant}<br />DAY REPORT · {d.date}</div>
      <div style={{ borderTop: "1px dashed #000", margin: "4px 0" }} />
      <R l="Bills" r={String(d.bills.count)} /><R l="Invoices" r={`${d.bills.firstInvoice ?? "-"} to ${d.bills.lastInvoice ?? "-"}`} />
      <R l="Items" r={formatINR(d.bills.itemsPaise)} /><R l="Discounts" r={`-${formatINR(d.bills.discountPaise)}`} />
      <R l="Service charge" r={formatINR(d.bills.serviceChargePaise)} /><R l="Taxable" r={formatINR(d.bills.taxablePaise)} />
      <R l="CGST" r={formatINR(d.bills.cgstPaise)} /><R l="SGST" r={formatINR(d.bills.sgstPaise)} /><R l="Round off" r={formatINR(d.bills.roundOffPaise)} />
      <R l="TOTAL" r={formatINR(d.bills.totalPaise)} />
      <div style={{ borderTop: "1px dashed #000", margin: "4px 0" }} />
      {d.payments.map((p) => <R key={p.method} l={`${methodName[p.method]} (${p.count})`} r={formatINR(p.amountPaise)} />)}
      <div style={{ borderTop: "1px dashed #000", margin: "4px 0" }} />
      <R l="Opening cash" r={formatINR(d.cash.floatPaise)} /><R l="Cash in" r={formatINR(d.cash.payInPaise)} /><R l="Cash out" r={formatINR(d.cash.payOutPaise)} />
      <R l="Expected cash" r={formatINR(d.cash.expectedPaise)} />
      {d.closed && <R l="Counted" r={formatINR(d.closed.countedPaise)} />}
      <R l="Voids" r={`${d.voids.count} · ${formatINR(d.voids.amountPaise)}`} /><R l="Free items" r={`${d.comps.count} · ${formatINR(d.comps.amountPaise)}`} />
      <R l="Cancelled orders" r={String(d.cancelledOrders)} /><R l="Walked out" r={String(d.unpaidWalkouts)} />
      <div style={{ borderTop: "1px dashed #000", margin: "4px 0" }} />
      <div>Printed {new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}</div>
    </div>
  );
};

// ---------- reservations + waitlist ----------
export const ReservationsPanel = ({ auth, menu, checks, onSeated }: { auth: PosAuth; menu: PosMenu; checks: CheckSummary[]; onSeated: (sessionId: string) => void }) => {
  const [items, setItems] = useState<Reservation[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [form, setForm] = useState<null | { walkIn: boolean }>(null);
  const [seat, setSeat] = useState<Reservation | null>(null);
  const load = useCallback(async () => { try { setItems((await fetchReservations(auth, null)).items); } catch (e) { setErr(errText(e)); } }, [auth]);
  useEffect(() => { const t = setTimeout(load, 0); const i = setInterval(load, 20000); return () => { clearTimeout(t); clearInterval(i); }; }, [load]);
  const status = async (r: Reservation, st: Reservation["status"], tableId?: string) => {
    setErr(null);
    try {
      const res = await setReservationStatus(auth, r.id, st, tableId);
      setSeat(null);
      await load();
      if (res.sessionId) onSeated(res.sessionId);
    } catch (e) { setErr(errText(e)); }
  };
  const waiting = items?.filter((r) => r.status === "waiting") ?? [];
  const booked = items?.filter((r) => r.status !== "waiting") ?? [];
  const row = (r: Reservation) => (
    <li key={r.id} className={`flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#ececE6] bg-white p-3 ${["cancelled", "no_show"].includes(r.status) ? "opacity-50" : ""}`}>
      <div>
        <p className="font-bold">{r.name} · {r.partySize} {r.partySize === 1 ? "person" : "people"}{r.table ? ` · ${r.table}` : ""}</p>
        <p className="text-sm text-[#6d6d66]">
          {r.status === "waiting" ? `Waiting ${r.waitMin ?? 0} min` : new Date(r.at).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" })}
          {r.phone ? ` · ${r.phone}` : ""}{r.notes ? ` · ${r.notes}` : ""}{r.status !== "booked" && r.status !== "waiting" ? ` · ${r.status.replace("_", " ")}` : ""}
        </p>
      </div>
      {(r.status === "booked" || r.status === "waiting") && (
        <div className="flex gap-1.5">
          <Btn size="sm" tone="dark" onClick={() => setSeat(r)}>Seat</Btn>
          {r.status === "booked" && <Btn size="sm" onClick={() => status(r, "no_show")}>No-show</Btn>}
          <Btn size="sm" tone="ghost" onClick={() => status(r, "cancelled")}>Cancel</Btn>
        </div>
      )}
    </li>
  );
  return (
    <div className="flex flex-col gap-4 pb-10">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 className="font-display text-3xl font-extrabold tracking-tight">Bookings &amp; waitlist</h2>
        <div className="flex gap-2"><Btn onClick={() => setForm({ walkIn: true })}>+ Waitlist</Btn><Btn tone="dark" onClick={() => setForm({ walkIn: false })}>+ Booking</Btn></div>
      </div>
      <ErrorLine msg={err} />
      <section><h3 className="mb-2 text-sm font-bold uppercase tracking-wide text-[#8a8a83]">Waiting now ({waiting.length})</h3><ul className="space-y-2">{waiting.map(row)}</ul>{waiting.length === 0 && <p className="text-sm text-[#8a8a83]">Nobody waiting.</p>}</section>
      <section><h3 className="mb-2 text-sm font-bold uppercase tracking-wide text-[#8a8a83]">Today&apos;s bookings ({booked.length})</h3><ul className="space-y-2">{booked.map(row)}</ul>{booked.length === 0 && <p className="text-sm text-[#8a8a83]">No bookings today.</p>}</section>
      {form && <ReservationForm auth={auth} menu={menu} walkIn={form.walkIn} onClose={() => setForm(null)} onSaved={() => { setForm(null); load(); }} />}
      {seat && (
        <Sheet title={`Seat ${seat.name}`} onClose={() => setSeat(null)}>
          <div className="grid grid-cols-4 gap-2">
            {menu.tables.map((t) => {
              const used = checks.some((c) => c.tableId === t.id);
              return <Btn key={t.id} disabled={used} tone={seat.tableId === t.id ? "dark" : "light"} onClick={() => status(seat, "seated", t.id)}>{t.label}</Btn>;
            })}
          </div>
          <div className="mt-2"><ErrorLine msg={err} /></div>
        </Sheet>
      )}
    </div>
  );
};

const ReservationForm = ({ auth, menu, walkIn, onClose, onSaved }: { auth: PosAuth; menu: PosMenu; walkIn: boolean; onClose: () => void; onSaved: () => void }) => {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [party, setParty] = useState("2");
  const [at, setAt] = useState(() => {
    const d = new Date(Date.now() + 3600000);
    const ist = new Date(d.getTime() + 5.5 * 3600000);
    return ist.toISOString().slice(0, 16);
  });
  const [table, setTable] = useState("");
  const [notes, setNotes] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const save = async () => {
    setErr(null);
    try {
      await saveReservation(auth, { name, phone, partySize: Number(party), at: walkIn ? null : `${at}:00+05:30`, tableId: table || null, notes });
      onSaved();
    } catch (e) { setErr(errText(e)); }
  };
  return (
    <Sheet title={walkIn ? "Add to waitlist" : "New booking"} onClose={onClose}>
      <div className="flex flex-col gap-3">
        <div className="flex gap-2"><Field className="min-w-0 flex-1" label="Name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} /><Field className="w-24" label="People" inputMode="numeric" value={party} onChange={(e) => setParty(e.target.value)} /></div>
        <Field label="Phone" inputMode="numeric" value={phone} maxLength={14} onChange={(e) => setPhone(e.target.value)} />
        {!walkIn && <Field label="Date & time" type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} />}
        {!walkIn && (
          <label className="flex flex-col gap-1"><span className="text-xs font-bold uppercase tracking-wide text-[#8a8a83]">Table (optional)</span>
            <select value={table} onChange={(e) => setTable(e.target.value)} className="h-11 rounded-xl border-[1.5px] border-[#e2e2dc] bg-white px-3 font-semibold">
              <option value="">Decide later</option>{menu.tables.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
            </select>
          </label>
        )}
        <Field label="Notes" value={notes} maxLength={200} onChange={(e) => setNotes(e.target.value)} placeholder="Birthday, high chair…" />
        <ErrorLine msg={err} />
        <Btn tone="dark" size="lg" disabled={!name.trim()} onClick={save}>Save</Btn>
      </div>
    </Sheet>
  );
};
