"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { money } from "@/lib/constants";
import { prettyDate, type DueState } from "@/lib/recurrence";
import { toast } from "@/lib/toast";
import { useLocalStorage } from "@/lib/useBrowserValue";
import QuickLogSheet, { type LogTarget } from "@/components/QuickLogSheet";
import RecurrenceEditor, { defaultRule } from "@/components/RecurrenceEditor";
import { approxMonths, parseYmd, ruleFromMonths, type Recurrence } from "@/lib/rrule";
import { friendlyError } from "@/lib/errors";
import { Check, Plus, X } from "lucide-react";

export type UpkeepTask = { id: string; title: string; months: number | null; rule: Recurrence | null; schedule: string; category: string | null; last: string | null; due: string | null; state: DueState };
/** Upkeep that happens once: a repair or a one-off maintenance job. */
export type OneTimeTask = { id: string; title: string; status: string; category: string | null; target: string | null; note: string | null; overdue: boolean; priority: number };
export type HistoryEntry = { id: string; projectId: string; title: string; date: string; cost: number | null; notes: string | null };

const every = (m: number | null) => (!m ? "No schedule set" : m === 12 ? "Every year" : m === 24 ? "Every 2 years" : m === 1 ? "Every month" : `Every ${m} months`);

// Common home upkeep. `match` hides a suggestion when a recurring task with that word already exists.
const STARTER = [
  { title: "Replace HVAC filter", months: 3, match: "filter" },
  { title: "HVAC tune-up", months: 12, match: "hvac" },
  { title: "Clean gutters", months: 6, match: "gutter" },
  { title: "Test smoke & CO detectors", months: 6, match: "detector" },
  { title: "Flush water heater", months: 12, match: "water heater" },
  { title: "Clean dryer vent", months: 12, match: "dryer" },
  { title: "Termite inspection", months: 12, match: "termite" },
  { title: "Clean refrigerator coils", months: 12, match: "coil" },
  { title: "Service garage door", months: 12, match: "garage door" },
];

const STATE_STYLE: Record<DueState, { label: (t: UpkeepTask) => string; style: React.CSSProperties }> = {
  overdue: { label: (t) => (t.last ? `Overdue since ${prettyDate(t.due!)}` : "Due now"), style: { background: "color-mix(in srgb, var(--berry) 18%, transparent)", color: "var(--berry)" } },
  soon: { label: (t) => (t.due === new Date().toISOString().slice(0, 10) ? "Due today" : `Due ${prettyDate(t.due!)}`), style: { background: "color-mix(in srgb, var(--gold) 22%, transparent)", color: "var(--bark)" } },
  never: { label: () => "Not logged yet", style: { background: "var(--line)", color: "var(--muted)" } },
  later: { label: (t) => `Next ${prettyDate(t.due!)}`, style: { background: "color-mix(in srgb, var(--moss) 14%, transparent)", color: "var(--moss)" } },
};

export default function UpkeepBoard({ tasks, oneTime, history, categories, existingTitles, defaultOwner }: {
  tasks: UpkeepTask[]; oneTime: OneTimeTask[]; history: HistoryEntry[]; categories: { id: string; name: string }[]; existingTitles: string[]; defaultOwner: string | null;
}) {
  const router = useRouter();
  const [logging, setLogging] = useState<LogTarget | null>(null);
  const [adding, setAdding] = useState(false);
  const [starterOpen, setStarterOpen] = useState(tasks.length < 3);
  // "Don't show this" hides the starter checklist on this device; a link at the bottom brings it back.
  const STARTER_KEY = "hh-starter-dismissed";
  // Hidden on the server and until hydration, so it never flashes.
  const [dismissed, storeDismissed] = useLocalStorage(STARTER_KEY, "1");
  const starterDismissed = dismissed === "1";
  function dismissStarter(hide: boolean) {
    storeDismissed(hide ? "1" : null);
    if (hide) toast("Starter checklist hidden", { label: "Undo", run: () => dismissStarter(false) });
    else setStarterOpen(true);
  }
  const lower = existingTitles.map((t) => t.toLowerCase());
  const suggestions = STARTER.filter((s) => !lower.some((t) => t.includes(s.match)));
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  async function addStarter() {
    setBusy(true);
    const today = new Date().toISOString().slice(0, 10);
    const rows = STARTER.filter((s) => picked.includes(s.title)).map((s) => ({
      title: s.title, kind: "upkeep", status: "Recurring", recurrence: ruleFromMonths(s.months, today), recurrence_months: s.months, priority: 2, owner: defaultOwner, seasons: [] as string[],
    }));
    const { error } = await createClient().from("projects").insert(rows);
    setBusy(false);
    if (error) return toast(`Couldn't add: ${friendlyError(error)}`);
    toast(`Added ${rows.length} upkeep task${rows.length === 1 ? "" : "s"} — log when each was last done`);
    setPicked([]); router.refresh();
  }

  const years = [...new Set(history.map((h) => h.date.slice(0, 4)))];
  const overdue = tasks.filter((t) => t.state === "overdue").length + oneTime.filter((t) => t.overdue).length;

  return (
    <>
      <header className="flex items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl">Upkeep</h1>
          <p className="text-sm text-muted">
            {tasks.length} recurring · {oneTime.length} one-time
            {overdue > 0 && <> · <b className="font-medium text-berry">{overdue} overdue</b></>}
          </p>
        </div>
        <button type="button" onClick={() => setAdding(true)} className="btn inline-flex shrink-0"><Plus size={18} strokeWidth={1.75} aria-hidden />Recurring task</button>
      </header>

      {/* Recurring task cards */}
      <h2 className="mb-3 mt-8 text-base">Recurring</h2>
      <ul className="grid gap-3 md:grid-cols-2">
        {tasks.map((t) => (
          <li key={t.id} className="card flex items-center gap-3 p-4">
            <Link href={`/projects/${t.id}`} className="min-w-0 flex-1">
              <div className="truncate font-medium">{t.title}</div>
              <div className="mt-0.5 truncate text-xs text-muted">{t.schedule} · {t.last ? `last ${prettyDate(t.last)}` : "not logged yet"}</div>
              <span className="mt-2 inline-block rounded-md px-1.5 py-0.5 text-xs font-medium tabular-nums" style={STATE_STYLE[t.state].style}>{STATE_STYLE[t.state].label(t)}</span>
            </Link>
            <button type="button" onClick={() => setLogging({ id: t.id, title: t.title, months: t.months, rule: t.rule })}
              className="btn-quiet shrink-0"><Check size={16} strokeWidth={1.75} aria-hidden className="text-moss" />Log it</button>
          </li>
        ))}
        {tasks.length === 0 && <li className="card p-6 text-center text-sm text-muted md:col-span-2">No recurring upkeep yet. Add a task, or start from the checklist below.</li>}
      </ul>

      {/* Starter checklist */}
      {suggestions.length > 0 && !starterDismissed && (
        <section className="card mt-5 p-4">
          <div className="flex items-center gap-3">
            <button type="button" onClick={() => setStarterOpen(!starterOpen)} aria-expanded={starterOpen} className="flex min-w-0 flex-1 items-center justify-between text-left">
              <span className="text-base font-medium">Starter checklist</span>
              <span className="text-sm text-muted">{starterOpen ? "Collapse" : `${suggestions.length} ideas`}</span>
            </button>
            <button type="button" onClick={() => dismissStarter(true)} aria-label="Don't show the starter checklist"
              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md border border-line px-2.5 text-xs text-muted transition-colors duration-150 hover:bg-raised hover:text-ink"><X size={14} strokeWidth={1.5} aria-hidden />Don&apos;t show</button>
          </div>
          {starterOpen && (
            <>
              <p className="mt-1 text-sm text-muted">Common chores most homes need. Tick the ones that apply.</p>
              <ul className="mt-3 space-y-1">
                {suggestions.map((s) => (
                  <li key={s.title}>
                    <label className="flex items-center gap-3 rounded-xl px-2 py-2 hover:bg-moss/5">
                      <input type="checkbox" className="h-5 w-5 accent-[var(--moss)]" checked={picked.includes(s.title)}
                        onChange={(e) => setPicked(e.target.checked ? [...picked, s.title] : picked.filter((x) => x !== s.title))} />
                      <span className="flex-1">{s.title}</span>
                      <span className="text-xs text-muted">{every(s.months)}</span>
                    </label>
                  </li>
                ))}
              </ul>
              <button type="button" onClick={addStarter} disabled={!picked.length || busy} className="btn mt-3 inline-flex disabled:opacity-40">
                {busy ? "Adding…" : `Add ${picked.length || ""} task${picked.length === 1 ? "" : "s"}`}
              </button>
            </>
          )}
        </section>
      )}

      {/* One-time upkeep: repairs and one-off maintenance */}
      <section className="mt-8">
        <div className="mb-3 flex items-baseline justify-between">
          <h2 className="text-base">One-time</h2>
          <Link href="/projects/new?kind=upkeep" className="inline-flex items-center gap-1 text-sm text-moss underline-offset-4 hover:underline"><Plus size={14} strokeWidth={1.75} aria-hidden />Add</Link>
        </div>
        {oneTime.length === 0 ? (
          <p className="card p-5 text-sm text-muted">No open repairs. Add one here, or tag an existing project as Upkeep from its page or with Select on Projects.</p>
        ) : (
          <ul className="card divide-y divide-line overflow-hidden">
            {oneTime.map((t) => (
              <li key={t.id}>
                <Link href={`/projects/${t.id}`} className="flex items-center justify-between gap-3 px-4 py-3 transition-colors duration-150 hover:bg-raised/60">
                  <div className="min-w-0">
                    <div className="truncate font-medium">{t.title}</div>
                    <div className="mt-0.5 truncate text-xs text-muted">{t.category ?? "Uncategorized"} · {t.status}{!t.target && t.note ? ` · ${t.note}` : ""}</div>
                  </div>
                  {t.target && <span className={`shrink-0 text-xs tabular-nums ${t.overdue ? "font-medium text-berry" : "text-muted"}`}>{t.overdue ? "Overdue · " : ""}{prettyDate(t.target)}</span>}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* History */}
      <section className="mt-8">
        <h2 className="mb-3 text-base">History</h2>
        {history.length === 0 ? <p className="card p-5 text-sm text-muted">Nothing logged yet. Each “Log it” and every finished one-time job lands here — handy records for when you sell.</p> : years.map((y) => {
          const entries = history.filter((h) => h.date.startsWith(y));
          const total = entries.reduce((s, h) => s + (h.cost ?? 0), 0);
          return (
            <div key={y} className="mb-4">
              <div className="mb-1.5 flex items-baseline justify-between px-1 text-sm font-semibold text-muted">
                <span>{y}</span><span className="tabular-nums">{entries.length} logged{total ? ` · ${money(total)}` : ""}</span>
              </div>
              <ul className="card divide-y divide-line overflow-hidden">
                {entries.map((h) => (
                  <li key={h.id}>
                    <Link href={`/projects/${h.projectId}`} className="flex items-start justify-between gap-3 px-4 py-3">
                      <div className="min-w-0">
                        <div className="truncate font-medium">{h.title}</div>
                        <div className="truncate text-xs text-muted">{prettyDate(h.date)}{h.notes ? ` · ${h.notes}` : ""}</div>
                      </div>
                      {h.cost != null && <span className="shrink-0 text-sm tabular-nums text-muted">{money(h.cost)}</span>}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </section>

      {suggestions.length > 0 && starterDismissed && (
        <p className="mt-6 text-center text-sm">
          <button type="button" onClick={() => dismissStarter(false)} className="text-muted underline-offset-4 hover:text-ink hover:underline">Show the starter checklist</button>
        </p>
      )}

      <QuickLogSheet task={logging} onClose={() => setLogging(null)} />
      {adding && <NewTaskSheet categories={categories} defaultOwner={defaultOwner} onClose={() => setAdding(false)} />}
    </>
  );
}

/** Quick form for a recurring chore: name, how often, and (optionally) when it was last done. */
function NewTaskSheet({ categories, defaultOwner, onClose }: { categories: { id: string; name: string }[]; defaultOwner: string | null; onClose: () => void }) {
  const router = useRouter();
  const today = new Date().toISOString().slice(0, 10);
  const [title, setTitle] = useState("");
  const [rule, setRule] = useState<Recurrence>(() => defaultRule(today));
  const [category, setCategory] = useState("");
  const [last, setLast] = useState("");

  // Entering "Last done" re-anchors the pattern on that date, so the next one lands one
  // interval later (e.g. every 2 years, last done Jun 1 2025 -> next Jun 1 2027).
  function setLastDone(d: string) {
    setLast(d);
    if (!d) return;
    const when = parseYmd(d);
    setRule((r) => ({
      ...r,
      start: d,
      ...(r.mode !== "nth" && (r.freq === "monthly" || r.freq === "yearly") ? { day: when.getDate() } : {}),
      ...(r.freq === "yearly" && r.mode !== "nth" ? { month: when.getMonth() } : {}),
    }));
  }
  const [cost, setCost] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    const supabase = createClient();
    const { data, error } = await supabase.from("projects").insert({
      title: title.trim(), kind: "upkeep", status: "Recurring", recurrence: rule, recurrence_months: approxMonths(rule), priority: 2, owner: defaultOwner, seasons: [], category_id: category || null,
    }).select("id").single();
    if (error) { setError(friendlyError(error)); setBusy(false); return; }
    if (last) {
      const { error: logError } = await supabase.from("service_logs").insert({ project_id: data.id, performed_on: last, cost: cost === "" ? null : Number(cost) });
      if (logError) { setError(logError.message); setBusy(false); return; }
    }
    toast(`Added “${title.trim()}”`);
    onClose(); router.refresh();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 sm:items-center" onClick={() => !busy && onClose()}>
      <form role="dialog" aria-modal="true" aria-labelledby="newtask-title" onSubmit={save} className="card max-h-[85dvh] w-full max-w-md space-y-3 overflow-y-auto p-5" onClick={(e) => e.stopPropagation()}>
        <h2 id="newtask-title" className="text-lg">New upkeep task</h2>
        <label className="block"><span className="mb-1 block text-sm font-medium text-muted">What needs doing?</span>
          <input className="input" required maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Replace HVAC filter" autoFocus /></label>
        <label className="block"><span className="mb-1 block text-sm font-medium text-muted">Category</span>
          <select className="input" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">None</option>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select></label>
        <div><span className="mb-1 block text-sm font-medium text-muted">Repeats</span><RecurrenceEditor value={rule} onChange={setRule} /></div>
        <div className="grid grid-cols-2 gap-3">
          <label className="block"><span className="mb-1 block text-sm font-medium text-muted">Last done (optional)</span>
            <input className="input" type="date" max={today} value={last} onChange={(e) => setLastDone(e.target.value)} /></label>
          <label className="block"><span className="mb-1 block text-sm font-medium text-muted">Cost then $</span>
            <input className="input" type="number" min="0" step="0.01" inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} disabled={!last} placeholder="0" /></label>
        </div>
        {error && <p className="text-sm text-berry">{error}</p>}
        <div className="flex gap-3">
          <button type="button" onClick={onClose} disabled={busy} className="btn-quiet min-h-11 flex-1">Cancel</button>
          <button className="btn inline-flex flex-1" disabled={busy}>{busy ? "Saving…" : "Add task"}</button>
        </div>
      </form>
    </div>
  );
}
