"use client";

import { useState } from "react";
import { PinGate } from "@/components/staff/PinGate";
import { fetchOverview } from "@/lib/admin";
import { InventoryTab } from "./InventoryTab";
import { MenuTab } from "./MenuTab";
import { OrdersTab } from "./OrdersTab";
import { OverviewTab } from "./OverviewTab";
import { BillingTab, CustomersTab, IntegrationsTab, ReportsTab, StaffTab, SuppliersTab } from "./PosTabs";
import { SettingsTab } from "./SettingsTab";
import { TablesTab } from "./TablesTab";
import { useAdminPin } from "./useAdminPin";

const TABS = ["Overview", "Orders", "Reports", "Menu", "Inventory", "Suppliers", "Customers", "Staff", "Tables & QR", "Billing", "Delivery apps", "Settings"] as const;
const GROUPS: [string, (typeof TABS)[number][]][] = [
  ["Today", ["Overview", "Orders"]],
  ["Business", ["Reports", "Customers"]],
  ["Kitchen & stock", ["Menu", "Inventory", "Suppliers"]],
  ["Setup", ["Staff", "Tables & QR", "Billing", "Delivery apps", "Settings"]],
];
const RANGES = [[1, "Today"], [7, "7 days"], [30, "30 days"]] as const;

export const AdminDashboard = ({ slug, restaurantName }: { slug: string; restaurantName: string }) => {
  const { pin, ready, setPin } = useAdminPin(slug);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<(typeof TABS)[number]>("Overview");
  const [days, setDays] = useState<number>(1);

  if (!ready) return null;
  if (!pin) {
    return (
      <PinGate
        title={`${restaurantName} admin`}
        subtitle="Your owner or manager PIN (or the admin PIN)"
        error={error}
        onSubmit={async (value) => {
          try { await fetchOverview(slug, value, 1); setError(null); setPin(value); return true; }
          catch (e) { setError(e instanceof Error ? e.message : "Something went wrong"); return false; }
        }}
      />
    );
  }
  const lock = () => setPin(null);
  const authError = () => { setError("Please enter the PIN again."); setPin(null); };

  const today = new Date().toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short" });
  const titles: Record<(typeof TABS)[number], string> = {
    Overview: "How we are doing", Orders: "Orders", Reports: "Reports", Menu: "Menu", Inventory: "Inventory", Suppliers: "Suppliers & purchases",
    Customers: "Customers", Staff: "Staff & activity", "Tables & QR": "Tables & QR", Billing: "Billing, GST & UPI", "Delivery apps": "Delivery apps", Settings: "Settings",
  };

  const navBtn = (t: (typeof TABS)[number], vertical: boolean) => (
    <button key={t} type="button" onClick={() => setTab(t)} aria-current={tab === t ? "page" : undefined}
      className={`press shrink-0 rounded-full text-[13px] font-bold ${vertical ? "w-full px-4 py-2.5 text-left" : "px-[18px] py-2.5"} ${tab === t ? "bg-ink text-white" : "text-[#55554f] hover:bg-black/5"}`}>{t}</button>
  );

  return (
    <div className="min-h-dvh bg-white lg:flex">
      {/* Laptop and up: grouped sidebar. Phones: the scrolling strip below. */}
      <aside className="sticky top-0 hidden h-dvh w-[232px] shrink-0 flex-col border-r border-[#ececE6] bg-[#fafaf7] px-3 py-5 lg:flex print:hidden" aria-label="Admin sections">
        <div className="flex items-center gap-2.5 px-2">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[12px] bg-ink font-display text-lg font-extrabold text-lime">{restaurantName.charAt(0)}</span>
          <p className="min-w-0 font-display text-[17px] font-extrabold leading-tight tracking-tight"><span className="block truncate">{restaurantName}</span><span className="text-xs font-semibold text-[#9a9a94]">admin</span></p>
        </div>
        <nav className="mt-6 flex-1 space-y-5 overflow-y-auto">
          {GROUPS.map(([g, tabs]) => (
            <div key={g}>
              <p className="mb-1.5 px-4 text-[11px] font-bold uppercase tracking-[0.12em] text-[#9a9a94]">{g}</p>
              <div className="space-y-0.5">{tabs.map((t) => navBtn(t, true))}</div>
            </div>
          ))}
        </nav>
        <div className="mt-4 space-y-2 px-1">
          <span className="flex items-center gap-2 rounded-full bg-[#f0f0ea] px-4 py-2 text-[12px] font-semibold text-[#55554f]"><span className="h-2 w-2 rounded-full bg-emerald-500" />Open · {today}</span>
          <button type="button" onClick={lock} className="press w-full rounded-full border-[1.5px] border-[#e2e2dc] bg-white px-5 py-2 text-[13px] font-bold">Lock</button>
        </div>
      </aside>

      <main className="mx-auto min-w-0 max-w-[1400px] flex-1 px-4 pb-16 pt-5 md:px-9 lg:pt-7">
        <header className="flex flex-wrap items-center justify-between gap-3.5 lg:hidden print:hidden">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-[14px] bg-ink font-display text-xl font-extrabold text-lime">{restaurantName.charAt(0)}</span>
            <h1 className="font-display text-xl font-extrabold tracking-tight md:text-2xl">{restaurantName} <span className="font-semibold text-[#9a9a94]">· admin</span></h1>
          </div>
          <button type="button" onClick={lock} className="press rounded-full border-[1.5px] border-[#e2e2dc] bg-white px-5 py-2.5 text-[13px] font-bold">Lock</button>
          <nav className="flex w-full gap-1.5 overflow-x-auto rounded-full bg-[#f3f3ef] p-1.5 no-scrollbar" aria-label="Admin sections">
            {TABS.map((t) => navBtn(t, false))}
          </nav>
        </header>

        <div className="mt-6 flex flex-wrap items-end justify-between gap-3.5 lg:mt-0 print:hidden">
          <h2 className="font-display text-3xl font-extrabold leading-tight tracking-tight md:text-[38px]">{titles[tab]}</h2>
          {(tab === "Overview" || tab === "Orders") && (
            <div className="flex gap-1.5">
              {RANGES.map(([d, l]) => (
                <button key={d} type="button" onClick={() => setDays(d)} aria-pressed={days === d} className={`press rounded-full border-[1.5px] px-4 py-2 text-[13px] font-bold ${days === d ? "border-ink bg-ink text-white" : "border-[#e2e2dc] bg-white"}`}>{l}</button>
              ))}
            </div>
          )}
        </div>

        <div className="mt-5">
          {tab === "Overview" && <OverviewTab slug={slug} pin={pin} days={days} onGoOrders={() => setTab("Orders")} onAuthError={authError} />}
          {tab === "Orders" && <OrdersTab slug={slug} pin={pin} days={days} onAuthError={authError} />}
          {tab === "Menu" && <MenuTab slug={slug} pin={pin} onAuthError={authError} />}
          {tab === "Inventory" && <InventoryTab slug={slug} pin={pin} onAuthError={authError} />}
          {tab === "Tables & QR" && <TablesTab slug={slug} pin={pin} onAuthError={authError} />}
          {tab === "Settings" && <SettingsTab slug={slug} pin={pin} onPinChanged={setPin} />}
          {tab === "Reports" && <ReportsTab slug={slug} pin={pin} onAuthError={authError} />}
          {tab === "Suppliers" && <SuppliersTab slug={slug} pin={pin} onAuthError={authError} />}
          {tab === "Customers" && <CustomersTab slug={slug} pin={pin} onAuthError={authError} />}
          {tab === "Staff" && <StaffTab slug={slug} pin={pin} onAuthError={authError} />}
          {tab === "Billing" && <BillingTab slug={slug} pin={pin} onAuthError={authError} />}
          {tab === "Delivery apps" && <IntegrationsTab slug={slug} pin={pin} onAuthError={authError} />}
        </div>
      </main>
    </div>
  );
};
