import Link from "next/link";
import HomeSwitcher from "@/components/HomeSwitcher";
import { Plus } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { isRecurring, isUpkeep, monthlyCost, nextDueDate } from "@/lib/recurrence";
import ThemeToggle from "@/components/ThemeToggle";
import RecurringStrip from "@/components/RecurringStrip";
import { requireHousehold } from "@/lib/household";
import { pipelineStages } from "@/lib/statuses";
import { currentSeason, type Project } from "@/lib/constants";
import { Footer, HeroScene } from "@/components/Whimsy";
import { isoDate, nowMs } from "@/lib/dates";
import { PipelineBar, ProgressRing, RankedBars, SeasonHeatmap, SpendChart, priorityRows, type SpendEvent } from "@/components/charts";

export const dynamic = "force-dynamic";

const GREETING: Record<string, string> = {
  Spring: "Buds are up in the hollow",
  Summer: "Long, golden days at the cottage",
  Fall: "Acorn season in the hollow",
  Winter: "Cozy by the chimney",
  Anytime: "Welcome home",
};

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="mt-8">
      <div className="mb-3 flex items-baseline justify-between">
        <h2 className="text-base">{title}</h2>
        {hint && <span className="text-sm tabular-nums text-muted">{hint}</span>}
      </div>
      {children}
    </section>
  );
}

function ProjectRow({ p }: { p: Project }) {
  const overdue = !!p.target_date && p.target_date < new Date().toISOString().slice(0, 10);
  return (
    <li>
      <Link href={`/projects/${p.id}`} className="flex items-center justify-between gap-3 px-4 py-3 transition-colors duration-150 hover:bg-raised/60">
        <div className="min-w-0">
          <div className="truncate font-medium">{p.title}</div>
          <div className="mt-0.5 truncate text-xs text-muted">{p.categories?.name ?? "Uncategorized"} · {p.status}</div>
        </div>
        <span className={`shrink-0 text-xs tabular-nums ${overdue ? "font-medium text-berry" : "text-muted"}`}>{overdue ? "Overdue · " : ""}{p.target_date ? new Date(p.target_date + "T00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" }) : ""}</span>
      </Link>
    </li>
  );
}

export default async function Dashboard() {
  const supabase = await createClient();
  const hh = await requireHousehold();
  const [{ data: rows }, { data: logs }] = await Promise.all([
    supabase.from("projects").select("*, categories(name)").is("deleted_at", null),
    supabase.from("service_logs").select("cost, performed_on, project_id, projects!inner(title, deleted_at)").is("projects.deleted_at", null),
  ]);
  const projects = (rows ?? []) as Project[];
  const open = projects.filter((p) => p.status !== "Complete");
  const completed = projects.filter((p) => p.status === "Complete");

  const serviceLogs = (logs ?? []) as unknown as { cost: number | null; performed_on: string; project_id: string; projects: { title: string } | null }[];
  // "Invested" is capital improvements only: final costs of completed improvements.
  // Upkeep (recurring service and one-time repairs) is maintenance, tracked on the Upkeep tab instead.
  const improvementsDone = completed.filter((p) => !isUpkeep(p));
  const spent = improvementsDone.reduce((s, p) => s + Number(p.actual_cost ?? 0), 0);
  const events: SpendEvent[] = [
    ...improvementsDone
      .filter((p) => p.completed_on && Number(p.actual_cost) > 0)
      .map((p) => ({ date: p.completed_on!, amount: Number(p.actual_cost), label: p.title })),
  ];

  const catMap = new Map<string, { key: string; label: string; n: number; href: string; muted?: boolean }>();
  for (const p of open) {
    const key = p.category_id ?? "none";
    const e = catMap.get(key) ?? { key, label: p.categories?.name ?? "Uncategorized", n: 0, href: `/projects?open=1&category=${key}`, muted: key === "none" };
    e.n++; catMap.set(key, e);
  }
  const byCategory = [...catMap.values()].sort((a, b) => b.n - a.n);

  const season = currentSeason();
  const thisSeason = open.filter((p) => p.seasons.includes(season)).sort((a, b) => a.priority - b.priority).slice(0, 6);
  const p1 = open.filter((p) => p.priority === (hh.priorities[0]?.value ?? 1));
  const today = isoDate();
  const lastService = new Map<string, string>();
  for (const l of serviceLogs) if (!lastService.get(l.project_id) || l.performed_on > lastService.get(l.project_id)!) lastService.set(l.project_id, l.performed_on);
  const soon = isoDate(60);
  const dated: Project[] = open.map((p) => {
    if ((p.recurrence_months || p.recurrence) && lastService.has(p.id)) return { ...p, target_date: nextDueDate(lastService.get(p.id)!, p.recurrence_months, p.target_date, null, p.recurrence) };
    return p;
  });
  const upcoming = dated
    .filter((p) => p.target_date && (p.recurrence_months || p.recurrence ? p.target_date <= soon : p.target_date >= today && ["Scheduled", "Planned", "In Progress"].includes(p.status)))
    .sort((a, b) => a.target_date!.localeCompare(b.target_date!)).slice(0, 5);
  // Recurring upkeep: next due = last service + interval (before the first service: the target
  // date, or the day it was added). The strip shows everything due within 30 days, soonest first;
  // if nothing is that close, just the next one up.
  const in30 = isoDate(30);
  const recurringAll = open.filter(isRecurring).map((p) => {
    const last = lastService.get(p.id) ?? null;
    return { p, logged: !!last, due: nextDueDate(last, p.recurrence_months, p.target_date, (p as Project & { created_at: string }).created_at, p.recurrence) };
  }).filter((r) => r.due).sort((a, b) => a.due!.localeCompare(b.due!));
  const dueSoon = recurringAll.filter((r) => r.due! <= in30);
  const recurring = dueSoon.length ? dueSoon : recurringAll.slice(0, 1);

  // Recurring upkeep as a monthly figure, task by task (biggest first) for the little bar.
  const upkeepItems = open.filter(isRecurring).map((p) => {
    const costs = serviceLogs.filter((l) => l.project_id === p.id && l.cost != null).map((l) => Number(l.cost));
    return { id: p.id, label: p.title, ...monthlyCost(p, costs) };
  });
  const priced = upkeepItems.filter((i) => i.monthly > 0).sort((a, b) => b.monthly - a.monthly);
  const upkeep = { tasks: upkeepItems.length, monthly: priced.reduce((s, i) => s + i.monthly, 0), items: priced.map(({ id, label, monthly }) => ({ id, label, monthly })) };

  const inMotion = open.filter((p) => ["Scheduled", "In Progress"].includes(p.status)).length;

  return (
    <>
      {/* On phones the scene is a band under the title on plain sky; from md up it fills the header */}
      <header className="card relative overflow-hidden !border-0 p-0" style={{ background: "var(--sky1)" }}>
        <HeroScene className="absolute inset-x-0 bottom-0 h-28 w-full md:inset-0 md:h-full" variant={hh.household.hero} />
        <div className="relative flex items-start justify-between gap-4 p-5 pb-32 md:p-6 md:pb-28 lg:pb-40 xl:pb-56">
          <div>
            <p className="text-sm" style={{ color: "var(--bark)" }}>{GREETING[season]}</p>
            <HomeSwitcher homes={hh.homes} className="mt-1"><h1 className="font-display text-3xl leading-tight md:text-4xl" style={{ color: "var(--ink)" }}>{hh.household.name}</h1></HomeSwitcher>
          </div>
          <Link href="/projects/new" className="btn hidden md:inline-flex"><Plus size={18} strokeWidth={1.75} aria-hidden />Add project</Link>
          <ThemeToggle className="md:hidden" />
        </div>
      </header>

      {recurring.length > 0 && (
        <RecurringStrip soon={dueSoon.length > 0} items={recurring.map(({ p, due, logged }) => ({ id: p.id, title: p.title, months: p.recurrence_months, rule: p.recurrence, due, logged }))} />
      )}

      <div className="mt-8 space-y-4">
        <SpendChart now={nowMs()} events={events} total={spent} completed={improvementsDone.length} upkeep={upkeep} />
        <div className="grid gap-4 lg:grid-cols-[2fr_3fr]">
          <ProgressRing done={completed.length} open={open.length} inMotion={inMotion} />
          <PipelineBar projects={projects} stages={pipelineStages(hh.statuses)} />
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          <RankedBars title="Open by priority" hint="Tap a bar to see the projects" rows={priorityRows(open, hh.priorities)} />
          <RankedBars title="Open by category" hint="Longest bar = most open projects" rows={byCategory} />
        </div>
        <SeasonHeatmap open={open} levels={hh.priorities} />
      </div>

      <div className="grid gap-0 lg:grid-cols-2 lg:gap-6">
        <Section title={`Chores for the ${season.toLowerCase()}`}>
          <ul className="card divide-y divide-line overflow-hidden">
            {thisSeason.length ? thisSeason.map((p) => <ProjectRow key={p.id} p={p} />) : <li className="p-4 text-sm text-muted">Nothing tagged for {season}</li>}
          </ul>
        </Section>
        <Section title={`${hh.priorities[0]?.focus ?? hh.priorities[0]?.label ?? "Top priority"}`} hint={`${p1.length} open`}>
          <ul className="card divide-y divide-line overflow-hidden">
            {p1.length ? p1.map((p) => <ProjectRow key={p.id} p={p} />) : <li className="p-4 text-sm text-muted">All snug, nothing urgent in the burrow</li>}
          </ul>
        </Section>
      </div>

      <Section title="Coming up next">
        <ul className="card divide-y divide-line overflow-hidden">
          {upcoming.length ? upcoming.map((p) => <ProjectRow key={p.id} p={p} />) : <li className="p-4 text-sm text-muted">Nothing on the calendar. Time for tea?</li>}
        </ul>
      </Section>

      <Footer />

    </>
  );
}
