"use client";

import { useState } from "react";
import { getSupabase } from "@/lib/supabase";

const input = "mt-1 block h-11 w-full rounded-xl border-[1.5px] border-[#e2e2dc] bg-white px-3 text-[15px] font-semibold outline-none focus:border-ink";
const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);

/** New restaurant onboarding. Needs the signup code Saffron Labs gives each new customer. */
export const SignupForm = () => {
  const [f, setF] = useState({ code: "", name: "", slug: "", ownerName: "", ownerPin: "", tables: "10", gstRateBp: "500", phone: "", address: "", gstin: "" });
  const [slugTouched, setSlugTouched] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v, ...(k === "name" && !slugTouched ? { slug: slugify(v) } : {}) }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    const { data, error } = await getSupabase().rpc("create_restaurant", { p_r: { ...f, tables: Number(f.tables), gstRateBp: Number(f.gstRateBp) } });
    setBusy(false);
    const r = data as { ok?: boolean; slug?: string; error?: string } | null;
    if (error || !r?.ok) setErr(error?.message ?? r?.error ?? "Could not create the restaurant.");
    else setDone(r.slug!);
  };

  if (done) {
    const base = typeof window !== "undefined" ? window.location.origin : "";
    return (
      <div className="space-y-4">
        <h1 className="font-display text-3xl font-extrabold">You&apos;re set up</h1>
        <p>Sign in to each screen with the owner PIN you chose. Start in Admin: add your dishes, tables, staff and billing details.</p>
        <ul className="space-y-2">
          {[["Admin", "admin"], ["Counter (POS)", "pos"], ["Kitchen", "kitchen"], ["Attendant", "staff"]].map(([l, p]) => (
            <li key={p}><a className="block rounded-2xl bg-white px-4 py-3 font-bold underline-offset-2 hover:underline" href={`/r/${done}/${p}`}>{l} · {base}/r/{done}/{p}</a></li>
          ))}
        </ul>
        <p className="text-sm text-muted">Table QR codes are in Admin → Tables &amp; QR.</p>
      </div>
    );
  }
  return (
    <form onSubmit={submit} className="space-y-4">
      <div>
        <h1 className="font-display text-3xl font-extrabold tracking-tight">Start your restaurant</h1>
        <p className="text-sm text-muted">QR ordering, counter billing, kitchen screen and reports. 30-day trial.</p>
      </div>
      <label className="block text-xs font-bold uppercase tracking-wide text-[#8a8a83]">Signup code<input className={input} value={f.code} onChange={(e) => set("code", e.target.value)} required autoComplete="off" /></label>
      <label className="block text-xs font-bold uppercase tracking-wide text-[#8a8a83]">Restaurant name<input className={input} value={f.name} maxLength={80} onChange={(e) => set("name", e.target.value)} required /></label>
      <label className="block text-xs font-bold uppercase tracking-wide text-[#8a8a83]">Web address<input className={input} value={f.slug} maxLength={40} onChange={(e) => { setSlugTouched(true); set("slug", slugify(e.target.value)); }} required />
        <span className="mt-1 block text-xs font-normal normal-case tracking-normal text-muted">Your screens will be at /r/{f.slug || "your-name"}/…</span></label>
      <div className="grid grid-cols-2 gap-3">
        <label className="block text-xs font-bold uppercase tracking-wide text-[#8a8a83]">Owner name<input className={input} value={f.ownerName} maxLength={40} onChange={(e) => set("ownerName", e.target.value)} required /></label>
        <label className="block text-xs font-bold uppercase tracking-wide text-[#8a8a83]">Owner PIN<input className={input} inputMode="numeric" value={f.ownerPin} onChange={(e) => set("ownerPin", e.target.value.replace(/\D/g, "").slice(0, 8))} required minLength={4} autoComplete="off" /></label>
        <label className="block text-xs font-bold uppercase tracking-wide text-[#8a8a83]">Tables<input className={input} inputMode="numeric" value={f.tables} onChange={(e) => set("tables", e.target.value.replace(/\D/g, "").slice(0, 3))} /></label>
        <label className="block text-xs font-bold uppercase tracking-wide text-[#8a8a83]">GST on food
          <select className={input} value={f.gstRateBp} onChange={(e) => set("gstRateBp", e.target.value)}><option value="500">5%</option><option value="1800">18%</option><option value="1200">12%</option><option value="0">Not registered (0%)</option></select></label>
        <label className="block text-xs font-bold uppercase tracking-wide text-[#8a8a83]">Phone<input className={input} value={f.phone} maxLength={30} onChange={(e) => set("phone", e.target.value)} /></label>
        <label className="block text-xs font-bold uppercase tracking-wide text-[#8a8a83]">GSTIN (optional)<input className={input} value={f.gstin} maxLength={15} onChange={(e) => set("gstin", e.target.value.toUpperCase())} /></label>
      </div>
      <label className="block text-xs font-bold uppercase tracking-wide text-[#8a8a83]">Address<input className={input} value={f.address} maxLength={200} onChange={(e) => set("address", e.target.value)} /></label>
      {err && <p role="alert" className="rounded-xl bg-ember/10 px-3 py-2 text-sm font-semibold text-ember">{err}</p>}
      <button type="submit" disabled={busy} className="press h-14 w-full rounded-full bg-ink text-base font-bold text-white disabled:opacity-50">{busy ? "Creating…" : "Create restaurant"}</button>
      <p className="text-center text-xs text-muted">By Saffron Labs. Need a signup code? Contact us.</p>
    </form>
  );
};
