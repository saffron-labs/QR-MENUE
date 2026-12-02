"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { fetchChecks, fetchPosMenu, flushQueue, readQueue, type CheckSummary, type PosAuth, type PosMenu } from "@/lib/pos";

const EVT = "chackos-pos-pin";
const subscribe = (cb: () => void) => {
  window.addEventListener(EVT, cb);
  window.addEventListener("chackos-pos-queue", cb);
  return () => {
    window.removeEventListener(EVT, cb);
    window.removeEventListener("chackos-pos-queue", cb);
  };
};

const isAuthError = (msg: string) => /PIN|Too many|paused|cannot open/i.test(msg);

/** PIN for this browser tab, the menu/settings, a polled list of open checks, and the offline order queue. */
export const usePos = (slug: string, role: PosAuth["role"]) => {
  const key = `chackos:${slug}:${role}:pin`;
  const stored = useSyncExternalStore(subscribe, () => { try { return sessionStorage.getItem(key); } catch { return null; } }, () => undefined);
  const queued = useSyncExternalStore(subscribe, () => readQueue(slug).length, () => 0);
  const pin = stored ?? null;
  const [menu, setMenu] = useState<PosMenu | null>(null);
  const [checks, setChecks] = useState<CheckSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const [queueProblems, setQueueProblems] = useState<string[]>([]);

  const store = useCallback((v: string | null) => {
    try { if (v) sessionStorage.setItem(key, v); else sessionStorage.removeItem(key); } catch {}
    window.dispatchEvent(new Event(EVT));
  }, [key]);

  const auth: PosAuth | null = pin ? { slug, pin, role } : null;

  const handle = useCallback((e: unknown) => {
    const msg = e instanceof Error ? e.message : "Something went wrong";
    if (isAuthError(msg)) { setError(msg); store(null); setMenu(null); }
    else setOffline(true);
  }, [store]);

  const refresh = useCallback(async () => {
    if (!pin) return;
    const x = { slug, pin, role };
    try {
      if (readQueue(slug).length) {
        const problems = await flushQueue(x);
        if (problems.length) setQueueProblems((p) => [...p, ...problems]);
      }
      const r = await fetchChecks(x);
      setChecks(r.checks);
      setOffline(false);
    } catch (e) { handle(e); }
  }, [slug, pin, role, handle]);

  const reloadMenu = useCallback(async () => {
    if (!pin) return;
    try { setMenu(await fetchPosMenu({ slug, pin, role })); } catch (e) { handle(e); }
  }, [slug, pin, role, handle]);

  const login = async (value: string) => {
    setError(null);
    try {
      const m = await fetchPosMenu({ slug, pin: value, role });
      setMenu(m);
      store(value);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
      return false;
    }
  };
  const logout = () => { store(null); setMenu(null); setChecks(null); };

  useEffect(() => {
    if (!pin) return;
    const first = setTimeout(() => { refresh(); if (!menu) reloadMenu(); }, 0);
    const t = setInterval(refresh, 4000);
    const m = setInterval(reloadMenu, 60000);
    const online = () => refresh();
    window.addEventListener("online", online);
    return () => { clearTimeout(first); clearInterval(t); clearInterval(m); window.removeEventListener("online", online); };
    // menu intentionally not a dependency: it is loaded once here and then on its own timer
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pin, refresh, reloadMenu]);

  return {
    checked: stored !== undefined, pin, auth, menu, checks, error, offline, queued, queueProblems,
    clearQueueProblems: () => setQueueProblems([]), login, logout, refresh, reloadMenu,
  };
};

/** Small persisted toggle (per device), e.g. auto-print. */
export const useDeviceFlag = (name: string, initial: boolean) => {
  const key = `chackos:flag:${name}`;
  const [v, setV] = useState(initial);
  useEffect(() => {
    const t = setTimeout(() => { try { const s = localStorage.getItem(key); if (s !== null) setV(s === "1"); } catch {} }, 0);
    return () => clearTimeout(t);
  }, [key]);
  const set = (n: boolean) => { setV(n); try { localStorage.setItem(key, n ? "1" : "0"); } catch {} };
  return [v, set] as const;
};
