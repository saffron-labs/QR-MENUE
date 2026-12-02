"use client";

import { useCallback, useEffect, useState } from "react";
import { formatINR } from "@/lib/money";
import { getSupabase } from "@/lib/supabase";

type R = { id: string; slug: string; name: string; plan: string; status: "active" | "suspended"; trialEndsAt: string | null; orgId: string | null; createdAt: string;
  phone: string | null; tables: number; staff: number; orders30d: number; billed30dPaise: number; lastOrderAt: string | null };

const rpc = async <T,>(fn: string, args: Record<string, unknown>) => {
  const { data, error } = await getSupabase().rpc(fn, args);
  if (error) throw new Error(error.message);
  if (data && typeof data === "object" && "error" in data) throw new Error(String((data as { error: string }).error));
  return data as T;
};

/** Saffron Labs' view of every restaurant on the product: plans, trials, pausing, and grouping outlets into chains. */
export const PlatformConsole = () => {
  const [pin, setPin] = useState<string | null>(null);
  const [entry, setEntry] = useState("");
  const [list, setList] = useState<R[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async (p: string) => {
    try { setList((await rpc<{ restaurants: R[] }>("platform_restaurants", { p_pin: p })).restaurants); setPin(p); setErr(null); }
    catch (e) { setErr(e instanceof Error ? e.message : "Failed"); setPin(null); }
  }, []);
  useEffect(() => { if (!pin) return; const t = setInterval(() => load(pin), 60000); return () => clearInterval(t); }, [pin, load]);
  const update = async (r: Partial<R> & { id: string }) => {
    if (!pin) return;
    try { await rpc("platform_update_restaurant", { p_pin: pin, p_r: r }); await load(pin); } catch (e) { setErr(e instanceof Error ? e.message : "Failed"); }
  };

  if (!pin) {
    return (
      <form className="mx-auto flex max-w-sm flex-col gap-3 pt-24" onSubmit={(e) => { e.preventDefault(); load(entry); }}>
        <h1 className="font-display text-3xl font-extrabold">Saffron Labs platform</h1>
        <input type="password" aria-label="Platform PIN" className="h-12 rounded-xl border-[1.5px] border-[#e2e2dc] px-3" value={entry} onChange={(e) => setEntry(e.target.value)} autoComplete="off" />
        {err && <p role="alert" className="text-sm font-semibold text-ember">{err}</p>}
        <button type="submit" className="press h-12 rounded-full bg-ink font-bold text-white">Open</button>
      </form>
    );
  }
  const total = (list ?? []).reduce((s, r) => s + r.billed30dPaise, 0);
  return (
    <div className="mx-auto max-w-[1400px] px-4 py-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="font-display text-3xl font-extrabold">Restaurants ({list?.length ?? 0})</h1>
        <p className="text-sm text-muted">Billed by all restaurants, last 30 days: <b>{formatINR(total)}</b></p>
      </div>
      {err && <p role="alert" className="mt-2 text-sm font-semibold text-ember">{err}</p>}
      <div className="mt-4 overflow-x-auto rounded-3xl bg-white">
        <table className="w-full min-w-[1000px] text-sm">
          <thead><tr className="text-left text-xs uppercase tracking-wide text-muted">{["Restaurant", "Plan", "Status", "Trial ends", "Tables / staff", "Orders 30d", "Billed 30d", "Last order", "Chain group"].map((h) => <th key={h} className="px-3 py-2">{h}</th>)}</tr></thead>
          <tbody>
            {(list ?? []).map((r) => (
              <tr key={r.id} className={`border-t border-ink/5 ${r.status === "suspended" ? "opacity-50" : ""}`}>
                <td className="px-3 py-2"><a className="font-bold hover:underline" href={`/r/${r.slug}/admin`}>{r.name}</a><span className="block text-xs text-muted">/{r.slug}{r.phone ? ` · ${r.phone}` : ""}</span></td>
                <td className="px-3 py-2"><select aria-label={`Plan for ${r.name}`} value={r.plan} onChange={(e) => update({ id: r.id, plan: e.target.value })} className="rounded-lg border px-2 py-1">{["trial", "starter", "pro", "chain"].map((p) => <option key={p}>{p}</option>)}</select></td>
                <td className="px-3 py-2"><button type="button" onClick={() => update({ id: r.id, status: r.status === "active" ? "suspended" : "active" })} className={`press rounded-full px-3 py-1 text-xs font-bold ${r.status === "active" ? "bg-emerald-100 text-emerald-800" : "bg-ember/15 text-ember"}`}>{r.status === "active" ? "Active · pause" : "Paused · resume"}</button></td>
                <td className="px-3 py-2"><input type="date" aria-label={`Trial end for ${r.name}`} className="rounded-lg border px-2 py-1" value={r.trialEndsAt?.slice(0, 10) ?? ""} onChange={(e) => update({ id: r.id, trialEndsAt: e.target.value ? `${e.target.value}T23:59:59+05:30` : "" })} /></td>
                <td className="px-3 py-2 tabular-nums">{r.tables} / {r.staff}</td>
                <td className="px-3 py-2 tabular-nums">{r.orders30d}</td>
                <td className="px-3 py-2 tabular-nums">{formatINR(r.billed30dPaise)}</td>
                <td className="px-3 py-2">{r.lastOrderAt ? new Date(r.lastOrderAt).toLocaleDateString("en-IN") : "never"}</td>
                <td className="px-3 py-2"><ChainCell r={r} all={list ?? []} onSet={(orgId) => update({ id: r.id, orgId: orgId ?? "" })} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-xs text-muted">Restaurants in the same chain group: their owners see every outlet in Admin → Reports. Paused restaurants cannot sign in or take orders.</p>
    </div>
  );
};

const ChainCell = ({ r, all, onSet }: { r: R; all: R[]; onSet: (orgId: string | null) => void }) => {
  const groups = [...new Set(all.map((x) => x.orgId).filter(Boolean))] as string[];
  const name = (g: string) => all.filter((x) => x.orgId === g).map((x) => x.name).join(" + ");
  return (
    <select aria-label={`Chain group for ${r.name}`} className="max-w-[220px] rounded-lg border px-2 py-1" value={r.orgId ?? ""}
      onChange={(e) => onSet(e.target.value === "new" ? crypto.randomUUID() : e.target.value || null)}>
      <option value="">Single outlet</option>
      {groups.map((g) => <option key={g} value={g}>{name(g)}</option>)}
      <option value="new">New group…</option>
    </select>
  );
};
