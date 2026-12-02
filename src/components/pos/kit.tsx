"use client";

import { useEffect, useRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from "react";

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { tone?: "dark" | "light" | "ember" | "lime" | "ghost"; size?: "sm" | "md" | "lg" };
const tones = {
  dark: "bg-ink text-white",
  light: "border-[1.5px] border-[#e2e2dc] bg-white text-ink",
  ember: "bg-ember text-white",
  lime: "bg-lime text-ink",
  ghost: "text-ink/70 hover:bg-black/5",
};
const sizes = { sm: "h-9 px-3.5 text-[13px]", md: "h-11 px-5 text-sm", lg: "h-14 px-6 text-base" };

export const Btn = ({ tone = "light", size = "md", className = "", type = "button", ...p }: BtnProps) => (
  <button type={type} {...p} className={`press inline-flex shrink-0 items-center justify-center gap-2 rounded-full font-bold disabled:pointer-events-none disabled:opacity-40 ${tones[tone]} ${sizes[size]} ${className}`} />
);

export const Chip = ({ on, children, onClick, className = "" }: { on?: boolean; children: ReactNode; onClick?: () => void; className?: string }) => (
  <button type="button" aria-pressed={!!on} onClick={onClick} className={`press h-9 shrink-0 rounded-full border-[1.5px] px-3.5 text-[13px] font-bold ${on ? "border-ink bg-ink text-white" : "border-[#e2e2dc] bg-white text-ink"} ${className}`}>{children}</button>
);

export const Field = ({ label, hint, className = "", ...p }: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string }) => (
  <label className={`flex flex-col gap-1 ${className}`}>
    <span className="text-xs font-bold uppercase tracking-wide text-[#8a8a83]">{label}</span>
    <input {...p} className="h-11 rounded-xl border-[1.5px] border-[#e2e2dc] bg-white px-3 text-[15px] font-semibold outline-none focus:border-ink" />
    {hint && <span className="text-xs text-[#8a8a83]">{hint}</span>}
  </label>
);

/** Centered dialog on desktop, bottom sheet on phones. Escape and the backdrop close it; focus moves in and back out. */
export const Sheet = ({ title, onClose, children, wide = false }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) => {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>("input, button, select, textarea")?.focus();
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", key);
    return () => { window.removeEventListener("keydown", key); prev?.focus?.(); };
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center print:hidden" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={ref} role="dialog" aria-modal="true" aria-label={title} className={`screen max-h-[92dvh] w-full overflow-y-auto rounded-t-3xl bg-white p-5 shadow-2xl sm:rounded-3xl ${wide ? "sm:max-w-3xl" : "sm:max-w-md"}`}>
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="font-display text-xl font-extrabold tracking-tight">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="press flex h-9 w-9 items-center justify-center rounded-full bg-[#f3f3ef] text-lg font-bold">×</button>
        </div>
        {children}
      </div>
    </div>
  );
};

export const ErrorLine = ({ msg }: { msg: string | null }) =>
  msg ? <p role="alert" className="rounded-xl bg-ember/10 px-3 py-2 text-sm font-semibold text-ember">{msg}</p> : null;

export const errText = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong");
