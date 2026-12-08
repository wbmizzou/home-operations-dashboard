"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Check, Pencil, Trash2 } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { money } from "@/lib/constants";
import { toast } from "@/lib/toast";
import { friendlyError } from "@/lib/errors";

export type Quote = { id: string; contractor: string; amount: number | null; quoted_on: string | null; notes: string | null; accepted: boolean };

const fmt = (d: string) => new Date(d + "T00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

/** Keep the project form's "Quoted $" in step, so a later "Save changes" doesn't undo an accepted quote. */
function syncQuotedField(amount: number | null) {
  const field = (document.getElementById("project-form") as HTMLFormElement | null)?.elements.namedItem("quoted_cost") as HTMLInputElement | null;
  if (field) field.value = amount == null ? "" : String(amount);
}

/** Bids from several contractors on one project: compare them, then accept the one you hire. */
export default function ProjectQuotes({ projectId, quotes }: { projectId: string; quotes: Quote[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Cheapest first; quotes without a price go last.
  const sorted = [...quotes].sort((a, b) => (a.amount ?? Infinity) - (b.amount ?? Infinity));
  const priced = sorted.filter((q) => q.amount != null).map((q) => Number(q.amount));
  const low = priced.length > 1 ? Math.min(...priced) : null;
  const high = priced.length > 1 ? Math.max(...priced) : null;

  async function accept(q: Quote) {
    setError(null);
    const supabase = createClient();
    // Only one accepted quote per project: clear the old one first.
    const { error: clearError } = await supabase.from("project_quotes").update({ accepted: false }).eq("project_id", projectId).eq("accepted", true);
    if (clearError) return setError(friendlyError(clearError));
    const { error } = await supabase.from("project_quotes").update({ accepted: true }).eq("id", q.id);
    if (error) return setError(friendlyError(error));
    if (q.amount != null) {
      const { error: projectError } = await supabase.from("projects").update({ quoted_cost: q.amount }).eq("id", projectId);
      if (projectError) return setError(friendlyError(projectError));
      syncQuotedField(Number(q.amount));
    }
    toast(q.amount != null ? `Going with ${q.contractor} · Quoted $ set to ${money(Number(q.amount))}` : `Going with ${q.contractor}`);
    router.refresh();
  }

  async function unaccept(q: Quote) {
    setError(null);
    const { error } = await createClient().from("project_quotes").update({ accepted: false }).eq("id", q.id);
    if (error) return setError(friendlyError(error));
    router.refresh();
  }

  async function remove(q: Quote) {
    if (!confirm(`Remove the quote from ${q.contractor}?`)) return;
    const { error } = await createClient().from("project_quotes").delete().eq("id", q.id);
    if (error) return setError(friendlyError(error));
    router.refresh();
  }

  return (
    <section className="card mt-4 p-4" aria-label="Quotes">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg">Quotes {quotes.length > 0 && <span className="text-sm font-semibold text-muted">{quotes.length}</span>}</h2>
        {editing !== "new" && (
          <button type="button" onClick={() => setEditing("new")} className="btn inline-flex !px-4 !py-2 text-sm">Add quote</button>
        )}
      </div>
      {low != null && high != null && low !== high && (
        <p className="mt-1 text-sm text-muted">Range {money(low)} – {money(high)} · a {money(high - low)} spread.</p>
      )}
      {quotes.length === 0 && editing !== "new" && (
        <p className="mt-1 text-sm text-muted">Collect bids from a few contractors here to compare them side by side.</p>
      )}

      {editing === "new" && <QuoteForm projectId={projectId} onDone={() => setEditing(null)} />}
      {error && <p className="mt-2 text-sm text-berry">{error}</p>}

      {sorted.length > 0 && (
        <ul className="mt-3 divide-y divide-line rounded-xl border border-line">
          {sorted.map((q) => editing === q.id ? (
            <li key={q.id} className="px-3 pb-3"><QuoteForm projectId={projectId} quote={q} onDone={() => setEditing(null)} /></li>
          ) : (
            <li key={q.id} className="px-4 py-3 text-sm" style={q.accepted ? { background: "color-mix(in srgb, var(--moss) 10%, transparent)" } : undefined}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="font-medium">{q.contractor}</span>
                    {q.accepted && <span className="inline-flex items-center gap-1 rounded-full bg-moss px-2 py-0.5 text-[11px] font-semibold text-[var(--on-accent)]"><Check size={12} aria-hidden />Accepted</span>}
                    {!q.accepted && low != null && low !== high && Number(q.amount) === low && <span className="rounded-full border border-line px-2 py-0.5 text-[11px] font-semibold text-muted">Lowest</span>}
                  </div>
                  {q.quoted_on && <div className="text-xs text-muted">Quoted {fmt(q.quoted_on)}</div>}
                  {q.notes && <div className="mt-0.5 whitespace-pre-line text-xs text-muted">{q.notes}</div>}
                </div>
                <div className="shrink-0 text-right font-semibold text-moss">{q.amount != null ? money(Number(q.amount)) : <span className="font-normal text-muted">No price</span>}</div>
              </div>
              <div className="mt-2 flex flex-wrap gap-x-4 text-xs">
                {q.accepted
                  ? <button type="button" onClick={() => unaccept(q)} className="text-muted underline">Undo accept</button>
                  : <button type="button" onClick={() => accept(q)} className="font-semibold text-moss underline">Accept this quote</button>}
                <button type="button" onClick={() => setEditing(q.id)} className="inline-flex items-center gap-1 text-muted underline"><Pencil size={12} aria-hidden />Edit</button>
                <button type="button" onClick={() => remove(q)} className="inline-flex items-center gap-1 text-muted underline"><Trash2 size={12} aria-hidden />Remove</button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function QuoteForm({ projectId, quote, onDone }: { projectId: string; quote?: Quote; onDone: () => void }) {
  const router = useRouter();
  const [contractor, setContractor] = useState(quote?.contractor ?? "");
  const [amount, setAmount] = useState(quote?.amount != null ? String(quote.amount) : "");
  const [date, setDate] = useState(quote?.quoted_on ?? "");
  const [notes, setNotes] = useState(quote?.notes ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!contractor.trim()) return;
    setBusy(true); setError(null);
    const row = { contractor: contractor.trim(), amount: amount === "" ? null : Number(amount), quoted_on: date || null, notes: notes.trim() || null };
    const supabase = createClient();
    const { error } = quote
      ? await supabase.from("project_quotes").update(row).eq("id", quote.id)
      : await supabase.from("project_quotes").insert({ ...row, project_id: projectId });
    if (error) { setError(friendlyError(error)); setBusy(false); return; }
    // Re-pricing the accepted quote updates the project's Quoted $ too.
    if (quote?.accepted && row.amount != null && row.amount !== Number(quote.amount)) {
      await supabase.from("projects").update({ quoted_cost: row.amount }).eq("id", projectId);
      syncQuotedField(row.amount);
    }
    setBusy(false);
    toast(quote ? "Quote updated" : "Quote added");
    onDone();
    router.refresh();
  }

  return (
    <form onSubmit={save} className="mt-3 grid gap-3 sm:grid-cols-[1fr_8rem_10rem]">
      <label className="block"><span className="mb-1 block text-sm font-medium text-muted">Contractor</span>
        <input className="input" required maxLength={80} autoFocus value={contractor} onChange={(e) => setContractor(e.target.value)} placeholder="e.g. Southern Gutters" /></label>
      <label className="block"><span className="mb-1 block text-sm font-medium text-muted">Amount $</span>
        <input className="input" type="number" min="0" step="0.01" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0" /></label>
      <label className="block"><span className="mb-1 block text-sm font-medium text-muted">Quoted on</span>
        <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
      <label className="block sm:col-span-3"><span className="mb-1 block text-sm font-medium text-muted">Notes</span>
        <input className="input" maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Scope, warranty, phone, start date…" /></label>
      {error && <p className="text-sm text-berry sm:col-span-3">{error}</p>}
      <div className="flex gap-2 sm:col-span-3">
        <button className="btn inline-flex disabled:opacity-50" disabled={busy || !contractor.trim()}>{busy ? "Saving…" : quote ? "Save quote" : "Add quote"}</button>
        <button type="button" onClick={onDone} className="btn-quiet">Cancel</button>
      </div>
    </form>
  );
}
