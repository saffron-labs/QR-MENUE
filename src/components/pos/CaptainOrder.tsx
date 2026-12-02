"use client";

import { useEffect, useState } from "react";
import { fetchChecks, fetchPosMenu, type CheckSummary, type NewCheck, type PosAuth, type PosMenu } from "@/lib/pos";
import { errText } from "./kit";
import { OrderPad } from "./OrderPad";
import { NewCheckSheet } from "./Panels";

/** Waiters/captains take an order at the table from the attendant screen (personal captain PIN or the shared attendant PIN). */
export const CaptainOrder = ({ slug, pin, onClose, onSent }: { slug: string; pin: string; onClose: () => void; onSent: (msg: string) => void }) => {
  const auth: PosAuth = { slug, pin, role: "attendant" };
  const [menu, setMenu] = useState<PosMenu | null>(null);
  const [checks, setChecks] = useState<CheckSummary[]>([]);
  const [target, setTarget] = useState<{ t: NewCheck | { sessionId: string }; label: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    Promise.all([fetchPosMenu({ slug, pin, role: "attendant" }), fetchChecks({ slug, pin, role: "attendant" })])
      .then(([m, c]) => { if (live) { setMenu(m); setChecks(c.checks); } })
      .catch((e) => live && setErr(errText(e)));
    return () => { live = false; };
  }, [slug, pin]);

  if (err) return <div role="alert" className="fixed inset-x-4 top-20 z-50 rounded-2xl bg-ember p-4 font-bold text-white">{err} <button type="button" className="underline" onClick={onClose}>Close</button></div>;
  if (!menu) return null;
  if (!target) {
    return <NewCheckSheet menu={menu} checks={checks} onClose={onClose}
      onOpenExisting={(id) => setTarget({ t: { sessionId: id }, label: checks.find((c) => c.id === id)?.label ?? "Table" })}
      onStart={(t, label) => setTarget({ t, label })} />;
  }
  return (
    <div className="fixed inset-0 z-50 bg-[#fafaf7] p-4">
      <OrderPad auth={auth} menu={menu} target={target.t} label={target.label} onCancel={onClose}
        onDone={(r) => { onSent("queued" in r ? "No connection: order saved on this phone and will send automatically." : `Order #${r.orderNumber} sent to the kitchen.`); onClose(); }} />
    </div>
  );
};
