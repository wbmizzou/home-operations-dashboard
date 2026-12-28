import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";

const safeEqual = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

const BATCH = 500;
const MAX_BATCHES = 10; // the rest waits for the next run

/** Deletes stored photos and documents that no project points to any more. Returns how many went. */
async function removeOrphanedFiles(admin: SupabaseClient): Promise<number> {
  let removed = 0;
  for (let i = 0; i < MAX_BATCHES; i++) {
    const { data, error } = await admin.rpc("orphaned_files", { p_limit: BATCH });
    if (error) throw error;
    const files = (data ?? []) as { bucket_id: string; name: string }[];
    let gone = 0;
    for (const bucket of new Set(files.map((f) => f.bucket_id))) {
      const { data: deleted, error: removeError } = await admin.storage.from(bucket).remove(files.filter((f) => f.bucket_id === bucket).map((f) => f.name));
      if (removeError) throw removeError;
      gone += deleted?.length ?? 0;
    }
    removed += gone;
    if (files.length && !gone) throw new Error(`Storage removed none of ${files.length} files`);
    if (files.length < BATCH) break;
  }
  return removed;
}

// Runs daily (see vercel.json). Keeps the free-tier Supabase project active so it never gets paused,
// and clears out what has been deleted for good.
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  // Vercel Cron sends `Authorization: Bearer $CRON_SECRET` automatically once the variable is set.
  // Without it, only the harmless keep-alive read runs; the clean-up needs both secrets.
  const secret = process.env.CRON_SECRET;
  if (secret && !safeEqual(request.headers.get("authorization") ?? "", `Bearer ${secret}`)) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const auth = { persistSession: false, autoRefreshToken: false };

  // A trivial read. Row-level security returns nothing for an anonymous caller,
  // but the request still reaches the database, which is what counts as activity.
  const { error } = await createClient(url, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth }).from("categories").select("id").limit(1);
  if (error) console.error("keepalive failed", error);
  let ok = !error;

  // This key bypasses row-level security: use it only here, on the server.
  const adminKey = process.env.SUPABASE_SECRET_KEY;
  let cleanup: "done" | "failed" | "skipped" = "skipped";
  if (secret && adminKey) {
    const admin = createClient(url, adminKey, { auth });
    try {
      // First projects that sat in Recently deleted for more than 30 days, then files left without a project.
      const { error: purgeError } = await admin.rpc("purge_deleted_projects");
      if (purgeError) throw purgeError;
      const removed = await removeOrphanedFiles(admin);
      if (removed) console.log(`clean-up: removed ${removed} files`);
      cleanup = "done";
    } catch (e) {
      console.error("clean-up failed", e);
      cleanup = "failed";
      ok = false;
    }
  } else {
    console.warn("keepalive: set CRON_SECRET and SUPABASE_SECRET_KEY in Vercel to turn on the daily clean-up.");
  }

  return NextResponse.json({ ok, cleanup, at: new Date().toISOString() }, { status: ok ? 200 : 502 });
}
