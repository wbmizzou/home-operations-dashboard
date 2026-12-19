"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Plus } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { toast } from "@/lib/toast";
import { friendlyError } from "@/lib/errors";
import type { Home } from "@/lib/household";

/**
 * The property name, as a menu: switch between the homes you belong to, or add another.
 * Switching changes which home every page shows, so it always lands on the dashboard.
 */
export default function HomeSwitcher({ homes, className = "", children }: { homes: Home[]; className?: string; children: React.ReactNode }) {
  const router = useRouter();
  // Where the menu sits on screen. It's drawn above the page (not inside the button's card), so
  // a card that clips its contents, like the dashboard header, can't cut it off.
  const [open, setOpen] = useState<{ top: number; left: number } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  function toggle() {
    if (open) return setOpen(null);
    const r = button.current!.getBoundingClientRect();
    setOpen({ top: r.bottom + 8, left: Math.max(8, Math.min(r.left, window.innerWidth - 296)) });
  }

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!menu.current?.contains(t) && !button.current?.contains(t)) setOpen(null);
    };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(null); };
    const close = () => setOpen(null);
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", key);
    window.addEventListener("scroll", close, { passive: true });
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", key);
      window.removeEventListener("scroll", close); window.removeEventListener("resize", close);
    };
  }, [open]);

  async function pick(h: Home) {
    if (h.active) { setOpen(null); return; }
    setBusy(h.id);
    const { error } = await createClient().rpc("switch_household", { p_household_id: h.id });
    setBusy(null);
    if (error) return toast(`Couldn't switch: ${friendlyError(error)}`);
    setOpen(null);
    toast(`Switched to ${h.name}`);
    router.push("/");
    router.refresh();
  }

  return (
    <div className={className}>
      <button ref={button} type="button" onClick={toggle} aria-haspopup="menu" aria-expanded={!!open}
        className="group inline-flex max-w-full items-center gap-1.5 rounded-lg text-left">
        {children}
        <ChevronDown size={18} strokeWidth={1.75} aria-hidden className={`shrink-0 text-muted transition-transform duration-150 ${open ? "rotate-180" : ""}`} />
      </button>
      {open && createPortal(
        <div ref={menu} role="menu" style={{ top: open.top, left: open.left }} className="card fixed z-50 w-72 max-w-[calc(100vw-2rem)] p-1.5 shadow-[0_12px_32px_rgba(31,27,22,0.18)]">
          <div className="px-2.5 pb-1 pt-1.5 text-xs font-medium text-muted">Your properties</div>
          {homes.map((h) => (
            <button key={h.id} type="button" role="menuitemradio" aria-checked={h.active} onClick={() => pick(h)} disabled={!!busy}
              className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm text-ink transition-colors duration-150 hover:bg-raised ${h.active ? "bg-raised font-medium" : ""}`}>
              <span className="min-w-0 flex-1 truncate">{h.name}</span>
              {h.role === "owner" && <span className="shrink-0 text-xs text-faint">owner</span>}
              <span className="w-4 shrink-0">{busy === h.id ? <span className="text-xs text-muted">…</span> : h.active && <Check size={16} className="text-moss" aria-hidden />}</span>
            </button>
          ))}
          <div className="my-1 border-t border-line" />
          <Link href="/properties/new" role="menuitem" onClick={() => setOpen(null)}
            className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm text-moss transition-colors duration-150 hover:bg-raised">
            <Plus size={16} aria-hidden />Add a property
          </Link>
        </div>,
        document.body,
      )}
    </div>
  );
}
