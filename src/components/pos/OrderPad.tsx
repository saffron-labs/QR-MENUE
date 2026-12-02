"use client";

import { useMemo, useState } from "react";
import { formatINR } from "@/lib/money";
import { placeOrder, type CartLine, type NewCheck, type PlaceResult, type PosAuth, type PosItem, type PosMenu } from "@/lib/pos";
import { Btn, Chip, ErrorLine, Sheet, errText } from "./kit";

const lineKey = (itemId: string, optionIds: string[]) => `${itemId}|${[...optionIds].sort().join(",")}`;

const ModifierSheet = ({ item, onAdd, onClose }: { item: PosItem; onAdd: (optionIds: string[], names: string[], unit: number) => void; onClose: () => void }) => {
  const [picked, setPicked] = useState<Record<string, string[]>>(() =>
    Object.fromEntries(item.groups.map((g) => [g.id, g.options.filter((o) => o.isDefault).slice(0, g.max).map((o) => o.id)])),
  );
  const toggle = (gid: string, oid: string, max: number) => setPicked((p) => {
    const cur = p[gid] ?? [];
    if (cur.includes(oid)) return { ...p, [gid]: cur.filter((x) => x !== oid) };
    if (max === 1) return { ...p, [gid]: [oid] };
    return cur.length >= max ? p : { ...p, [gid]: [...cur, oid] };
  });
  const missing = item.groups.find((g) => (picked[g.id]?.length ?? 0) < g.min);
  const options = item.groups.flatMap((g) => g.options.filter((o) => picked[g.id]?.includes(o.id)));
  const unit = item.pricePaise + options.reduce((s, o) => s + o.priceDeltaPaise, 0);
  return (
    <Sheet title={item.name} onClose={onClose}>
      <div className="flex flex-col gap-4">
        {item.groups.map((g) => (
          <fieldset key={g.id}>
            <legend className="mb-2 text-sm font-bold">{g.name} <span className="font-semibold text-[#8a8a83]">{g.min > 0 ? `pick ${g.min === g.max ? g.min : `${g.min}-${g.max}`}` : `optional, up to ${g.max}`}</span></legend>
            <div className="flex flex-wrap gap-2">
              {g.options.map((o) => (
                <Chip key={o.id} on={picked[g.id]?.includes(o.id)} onClick={() => toggle(g.id, o.id, g.max)}>
                  {o.name}{o.priceDeltaPaise ? ` +${formatINR(o.priceDeltaPaise)}` : ""}
                </Chip>
              ))}
            </div>
          </fieldset>
        ))}
        <Btn tone="dark" size="lg" disabled={!!missing} onClick={() => onAdd(options.map((o) => o.id), options.map((o) => o.name), unit)}>
          {missing ? `Choose ${missing.name}` : `Add · ${formatINR(unit)}`}
        </Btn>
      </div>
    </Sheet>
  );
};

type Props = {
  auth: PosAuth; menu: PosMenu; target: NewCheck | { sessionId: string }; label: string;
  onDone: (r: PlaceResult | { queued: true }, cart: CartLine[], notes: string) => void; onCancel: () => void;
};

/** Menu grid + ticket for staff ordering. Works for new checks and for adding to an open one. */
export const OrderPad = ({ auth, menu, target, label, onDone, onCancel }: Props) => {
  const [cat, setCat] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [cart, setCart] = useState<CartLine[]>([]);
  const [notes, setNotes] = useState("");
  const [picking, setPicking] = useState<PosItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [showTicket, setShowTicket] = useState(false);

  const items = useMemo(() => {
    const s = q.trim().toLowerCase();
    return menu.items.filter((i) => (s ? i.name.toLowerCase().includes(s) : !cat || i.categoryId === cat));
  }, [menu.items, cat, q]);

  const add = (item: PosItem, optionIds: string[] = [], optionNames: string[] = [], unit = item.pricePaise) => {
    const key = lineKey(item.id, optionIds);
    setCart((c) => c.some((l) => l.key === key)
      ? c.map((l) => (l.key === key ? { ...l, qty: Math.min(20, l.qty + 1) } : l))
      : [...c, { key, itemId: item.id, name: item.name, qty: 1, optionIds, optionNames, unitPaise: unit, notes: "" }]);
  };
  const tap = (item: PosItem) => {
    if (!item.available) return;
    if (item.groups.length) setPicking(item);
    else add(item);
  };
  const setQty = (key: string, qty: number) => setCart((c) => (qty <= 0 ? c.filter((l) => l.key !== key) : c.map((l) => (l.key === key ? { ...l, qty: Math.min(20, qty) } : l))));
  const total = cart.reduce((s, l) => s + l.unitPaise * l.qty, 0);
  const count = cart.reduce((s, l) => s + l.qty, 0);

  const send = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await placeOrder(auth, target, cart, notes, label);
      onDone(r, cart, notes);
    } catch (e) {
      setErr(errText(e));
      setBusy(false);
    }
  };

  const ticket = (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between gap-2 pb-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-wide text-[#8a8a83]">New order for</p>
          <p className="font-display text-xl font-extrabold leading-tight">{label}</p>
        </div>
        <Btn size="sm" tone="ghost" onClick={onCancel}>Cancel</Btn>
      </div>
      <ul className="-mx-1 flex-1 space-y-2 overflow-y-auto px-1">
        {cart.length === 0 && <li className="rounded-2xl border border-dashed border-[#e2e2dc] py-10 text-center text-sm text-[#8a8a83]">Tap dishes to add them</li>}
        {cart.map((l) => (
          <li key={l.key} className="rounded-2xl bg-[#f6f6f3] p-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="font-bold leading-tight">{l.name}</p>
                {l.optionNames.length > 0 && <p className="text-xs text-[#6d6d66]">{l.optionNames.join(", ")}</p>}
              </div>
              <span className="shrink-0 text-sm font-bold tabular-nums">{formatINR(l.unitPaise * l.qty)}</span>
            </div>
            <div className="mt-2 flex items-center gap-2">
              <div className="flex items-center rounded-full bg-white">
                <button type="button" aria-label={`One less ${l.name}`} onClick={() => setQty(l.key, l.qty - 1)} className="press h-9 w-9 rounded-full text-lg font-bold">−</button>
                <span className="w-6 text-center font-bold tabular-nums">{l.qty}</span>
                <button type="button" aria-label={`One more ${l.name}`} onClick={() => setQty(l.key, l.qty + 1)} className="press h-9 w-9 rounded-full text-lg font-bold">+</button>
              </div>
              <input aria-label={`Note for ${l.name}`} placeholder="Note (less spicy…)" value={l.notes} maxLength={200}
                onChange={(e) => setCart((c) => c.map((x) => (x.key === l.key ? { ...x, notes: e.target.value } : x)))}
                className="h-9 min-w-0 flex-1 rounded-full border border-[#e2e2dc] bg-white px-3 text-sm" />
            </div>
          </li>
        ))}
      </ul>
      <div className="space-y-2 pt-3">
        <input aria-label="Order note" placeholder="Order note for the kitchen" value={notes} maxLength={300} onChange={(e) => setNotes(e.target.value)}
          className="h-11 w-full rounded-xl border-[1.5px] border-[#e2e2dc] bg-white px-3 text-sm" />
        <ErrorLine msg={err} />
        <Btn tone="dark" size="lg" className="w-full" disabled={!cart.length || busy} onClick={send}>
          {busy ? "Sending…" : `Send to kitchen · ${count} item${count === 1 ? "" : "s"} · ${formatINR(total)}`}
        </Btn>
        <p className="text-center text-xs text-[#8a8a83]">Prices before tax. Final bill adds GST.</p>
      </div>
    </div>
  );

  return (
    <div className="flex h-full min-h-0 gap-4">
      <section className="flex min-w-0 flex-1 flex-col" aria-label="Menu">
        <div className="flex flex-col gap-2">
          <input type="search" placeholder="Search dishes" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search dishes"
            className="h-11 rounded-full border-[1.5px] border-[#e2e2dc] bg-white px-4 text-[15px] font-semibold outline-none focus:border-ink" />
          <div className="flex gap-1.5 overflow-x-auto pb-1 no-scrollbar">
            <Chip on={!cat && !q} onClick={() => { setCat(null); setQ(""); }}>All</Chip>
            {menu.categories.map((c) => <Chip key={c.id} on={cat === c.id && !q} onClick={() => { setCat(c.id); setQ(""); }}>{c.name}</Chip>)}
          </div>
        </div>
        <div className="mt-3 grid flex-1 auto-rows-min grid-cols-2 gap-2 overflow-y-auto pb-24 sm:grid-cols-3 xl:grid-cols-4 lg:pb-2">
          {items.map((i) => {
            const inCart = cart.filter((l) => l.itemId === i.id).reduce((s, l) => s + l.qty, 0);
            return (
              <button key={i.id} type="button" onClick={() => tap(i)} disabled={!i.available}
                className={`press relative flex min-h-[86px] flex-col justify-between rounded-2xl border-[1.5px] p-3 text-left ${inCart ? "border-ink bg-lime/30" : "border-[#ececE6] bg-white"} disabled:opacity-40`}>
                <span className="text-[14px] font-bold leading-snug">{i.name}</span>
                <span className="mt-1 flex items-center justify-between text-[13px] font-semibold text-[#6d6d66]">
                  <span>{i.available ? formatINR(i.pricePaise) : "Sold out"}{i.groups.length ? " · options" : ""}</span>
                  {inCart > 0 && <span className="rounded-full bg-ink px-2 py-0.5 text-xs font-bold text-white">{inCart}</span>}
                </span>
              </button>
            );
          })}
          {items.length === 0 && <p className="col-span-full py-10 text-center text-sm text-[#8a8a83]">No dishes match.</p>}
        </div>
      </section>
      <aside className="hidden w-[340px] shrink-0 rounded-3xl border border-[#ececE6] bg-white p-4 lg:block">{ticket}</aside>

      <div className="fixed inset-x-3 bottom-3 z-30 lg:hidden">
        <Btn tone="dark" size="lg" className="w-full shadow-xl" onClick={() => setShowTicket(true)}>
          {count ? `Review ${count} item${count === 1 ? "" : "s"} · ${formatINR(total)}` : "Ticket is empty"}
        </Btn>
      </div>
      {showTicket && (
        <div className="fixed inset-0 z-40 flex flex-col bg-white p-4 lg:hidden">
          <button type="button" onClick={() => setShowTicket(false)} className="press mb-3 self-start rounded-full bg-[#f3f3ef] px-4 py-2 text-sm font-bold">← Back to menu</button>
          <div className="min-h-0 flex-1">{ticket}</div>
        </div>
      )}
      {picking && <ModifierSheet item={picking} onClose={() => setPicking(null)} onAdd={(ids, names, unit) => { add(picking, ids, names, unit); setPicking(null); }} />}
    </div>
  );
};
