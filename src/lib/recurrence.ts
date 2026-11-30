import { nextOccurrence, type Recurrence } from "@/lib/rrule";

export function addMonths(date: string, months: number): string {
  const d = new Date(date + "T00:00:00");
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + months);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(day, last));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
export const isRecurring = (p: { status: string; recurrence_months: number | null; recurrence?: unknown }) =>
  p.status === "Recurring" || !!p.recurrence_months || !!p.recurrence;

/** Upkeep work, recurring or one-time. Repeating work always counts, even before it's tagged. */
export const isUpkeep = (p: { kind?: string | null; status: string; recurrence_months: number | null; recurrence?: unknown }) =>
  p.kind === "upkeep" || isRecurring(p);

/** How many times a year a task repeats, from its pattern (or the older "every N months"). */
export function timesPerYear(rule: Recurrence | null, months: number | null): number {
  if (rule) {
    const n = Math.max(1, rule.interval || 1);
    if (rule.freq === "daily") return (rule.weekdaysOnly ? 260 : 365) / n;
    if (rule.freq === "weekly") return (52 * Math.max(1, rule.weekdays?.length ?? 1)) / n;
    if (rule.freq === "monthly") return 12 / n;
    return 1 / n;
  }
  return months ? 12 / months : 0;
}

/**
 * Typical monthly cost of a recurring task: the average logged cost per service, or, before
 * anything is logged with a cost, the quote or estimate, spread over how often it repeats.
 */
export function monthlyCost(task: { recurrence: Recurrence | null; recurrence_months: number | null; quoted_cost: number | null; estimated_cost: number | null }, loggedCosts: number[]) {
  const per = loggedCosts.length ? loggedCosts.reduce((a, b) => a + b, 0) / loggedCosts.length : Number(task.quoted_cost ?? task.estimated_cost ?? 0);
  return { monthly: (per * timesPerYear(task.recurrence, task.recurrence_months)) / 12, fromLogs: loggedCosts.length > 0 };
}

export type DueState = "overdue" | "soon" | "never" | "later";

/**
 * When a recurring task is next due:
 *  - a target date that's later than the last service wins (it's a manual reschedule);
 *  - with a repeat pattern: the next date in the pattern after the last service (or its first date);
 *  - older "every N months" tasks: the last service + the interval, or the day they were added.
 * Logging a service clears the target, so the normal schedule resumes.
 */
export function nextDueDate(last: string | null, months: number | null, target: string | null, created?: string | null, rule?: Recurrence | null): string | null {
  if (target && (!last || target > last)) return target;
  if (rule) return nextOccurrence(rule, last);
  if (last && months) return addMonths(last, months);
  if (!last && created) return created.slice(0, 10);
  return null;
}

/** Next due date and how urgent it is ("soon" = within 30 days). */
export function dueInfo(last: string | null, months: number | null, target: string | null, created: string | null, rule: Recurrence | null = null, today = new Date().toISOString().slice(0, 10)) {
  const due = nextDueDate(last, months, target, created, rule);
  const soon = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);
  const state: DueState = !due ? "never" : due < today ? "overdue" : due <= soon ? "soon" : "later";
  return { due, state };
}
export const prettyDate = (d: string, today = new Date().toISOString().slice(0, 10)) =>
  new Date(d + "T00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: d.slice(0, 4) === today.slice(0, 4) ? undefined : "numeric" });
