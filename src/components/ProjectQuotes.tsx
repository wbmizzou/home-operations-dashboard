"use client";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Check, FileText, Paperclip, Pencil, Trash2, X } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { money } from "@/lib/constants";
import { toast } from "@/lib/toast";
import { friendlyError } from "@/lib/errors";

export type Quote = {
  id: string; contractor: string; amount: number | null; quoted_on: string | null; notes: string | null; accepted: boolean;
  file_path: string | null; file_name: string | null; file_url: string | null;
};

/** Private storage bucket for quote documents (one folder per household). */
export const QUOTE_BUCKET = "quote-files";
const MAX_FILE = 10 * 1024 * 1024;
const FILE_TYPES: Record<string, string> = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png" };

const fmt = (d: string) => new Date(d + "T00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

/** Keep the project form's "Quoted $" in step, so a later "Save changes" doesn't undo an accepted quote. */
function syncQuotedField(amount: number | null) {
  const field = (document.getElementById("project-form") as HTMLFormElement | null)?.elements.namedItem("quoted_cost") as HTMLInputElement | null;
  if (field) field.value = amount == null ? "" : String(amount);
}

/** Bids from several contractors on one project: compare them, then accept the one you hire. */
export default function ProjectQuotes({ projectId, householdId, quotes }: { projectId: string; householdId: string; quotes: Quote[] }) {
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
    const supabase = createClient();
    const { error } = await supabase.from("project_quotes").delete().eq("id", q.id);
    if (error) return setError(friendlyError(error));
    if (q.file_path) await supabase.storage.from(QUOTE_BUCKET).remove([q.file_path]);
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

      {editing === "new" && <QuoteForm projectId={projectId} householdId={householdId} onDone={() => setEditing(null)} />}
      {error && <p className="mt-2 text-sm text-berry">{error}</p>}

      {sorted.length > 0 && (
        <ul className="mt-3 divide-y divide-line rounded-xl border border-line">
          {sorted.map((q) => editing === q.id ? (
            <li key={q.id} className="px-3 pb-3"><QuoteForm projectId={projectId} householdId={householdId} quote={q} onDone={() => setEditing(null)} /></li>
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
                  {q.file_path && (q.file_url
                    ? <a href={q.file_url} target="_blank" rel="noopener noreferrer" className="mt-1.5 inline-flex max-w-full items-center gap-1.5 rounded-lg border border-line bg-raised px-2.5 py-1.5 text-xs font-medium text-ink">
                        <FileText size={14} aria-hidden className="shrink-0 text-moss" /><span className="truncate">{q.file_name ?? "Quote document"}</span></a>
                    : <div className="mt-1.5 text-xs text-muted">Document attached (reload to open)</div>)}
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

function QuoteForm({ projectId, householdId, quote, onDone }: { projectId: string; householdId: string; quote?: Quote; onDone: () => void }) {
  const router = useRouter();
  const [contractor, setContractor] = useState(quote?.contractor ?? "");
  const [amount, setAmount] = useState(quote?.amount != null ? String(quote.amount) : "");
  const [date, setDate] = useState(quote?.quoted_on ?? "");
  const [notes, setNotes] = useState(quote?.notes ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [dropFile, setDropFile] = useState(false); // remove the attached document on save
  const fileInput = useRef<HTMLInputElement>(null);
  const keptName = !dropFile && quote?.file_path ? quote.file_name ?? "Quote document" : null;

  function pick(f: File | undefined) {
    if (!f) return;
    if (!FILE_TYPES[f.type]) return setError("Attach a PDF, JPEG or PNG.");
    if (f.size > MAX_FILE) return setError("That file is over 10 MB.");
    setError(null); setFile(f); setDropFile(false);
  }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!contractor.trim()) return;
    setBusy(true); setError(null);
    const row = { contractor: contractor.trim(), amount: amount === "" ? null : Number(amount), quoted_on: date || null, notes: notes.trim() || null };
    const supabase = createClient();
    let id = quote?.id;
    if (quote) {
      const { error } = await supabase.from("project_quotes").update(row).eq("id", quote.id);
      if (error) { setError(friendlyError(error)); setBusy(false); return; }
    } else {
      const { data, error } = await supabase.from("project_quotes").insert({ ...row, project_id: projectId }).select("id").single();
      if (error || !data) { setError(friendlyError(error)); setBusy(false); return; }
      id = data.id;
    }
    const oldPath = quote?.file_path ?? null;
    if (file && id) {
      // Stored under the household's folder; a fresh name each time, so nothing is overwritten.
      const path = `${householdId}/${projectId}/${id}/${crypto.randomUUID()}.${FILE_TYPES[file.type]}`;
      const { error: upError } = await supabase.storage.from(QUOTE_BUCKET).upload(path, file, { contentType: file.type, upsert: false });
      if (upError) { setError(`Quote saved, but the file didn't upload: ${friendlyError(upError)}`); setBusy(false); router.refresh(); return; }
      const { error: linkError } = await supabase.from("project_quotes").update({ file_path: path, file_name: file.name.slice(0, 200) }).eq("id", id);
      if (linkError) {
        await supabase.storage.from(QUOTE_BUCKET).remove([path]);
        setError(`Quote saved, but the file couldn't be attached: ${friendlyError(linkError)}`); setBusy(false); router.refresh(); return;
      }
      if (oldPath) await supabase.storage.from(QUOTE_BUCKET).remove([oldPath]);
    } else if (dropFile && oldPath && id) {
      const { error: dropError } = await supabase.from("project_quotes").update({ file_path: null, file_name: null }).eq("id", id);
      if (!dropError) await supabase.storage.from(QUOTE_BUCKET).remove([oldPath]);
    }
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
      <div className="sm:col-span-3">
        <input ref={fileInput} type="file" accept="application/pdf,image/jpeg,image/png" hidden onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ""; }} />
        {file || keptName ? (
          <div className="flex items-center gap-2 rounded-xl border border-line bg-raised px-3 py-2 text-sm">
            <FileText size={16} aria-hidden className="shrink-0 text-moss" />
            <span className="min-w-0 flex-1 truncate">{file ? file.name : keptName}</span>
            <button type="button" onClick={() => fileInput.current?.click()} className="shrink-0 text-xs text-muted underline">Replace</button>
            <button type="button" onClick={() => { if (file) setFile(null); else setDropFile(true); }} aria-label="Remove document"
              className="shrink-0 text-muted"><X size={16} aria-hidden /></button>
          </div>
        ) : (
          <button type="button" onClick={() => fileInput.current?.click()} className="btn-quiet w-full">
            <Paperclip size={16} aria-hidden />Attach quote PDF or photo</button>
        )}
      </div>
      {error && <p className="text-sm text-berry sm:col-span-3">{error}</p>}
      <div className="flex gap-2 sm:col-span-3">
        <button className="btn inline-flex disabled:opacity-50" disabled={busy || !contractor.trim()}>{busy ? "Saving…" : quote ? "Save quote" : "Add quote"}</button>
        <button type="button" onClick={onDone} className="btn-quiet">Cancel</button>
      </div>
    </form>
  );
}
