import { cache } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { PRIORITIES } from "@/lib/constants";
import type { PriorityLevel } from "@/lib/priorities";
import { BUILTIN_STATUSES, type StatusDef } from "@/lib/statuses";
export type { PriorityLevel } from "@/lib/priorities";

export type Household = { id: string; name: string; hero: "cottage" | "hollow"; invite_code: string; invite_expires_at: string };
/** A property you belong to, for the switcher. */
export type Home = { id: string; name: string; hero: Household["hero"]; role: "owner" | "member"; active: boolean };
export type Member = { user_id: string; display_name: string; role: "owner" | "member" };
export type HouseholdContext = { household: Household; homes: Home[]; members: Member[]; me: string | null; myUserId: string | null; isOwner: boolean; owners: string[]; priorities: PriorityLevel[]; statuses: StatusDef[]; statusNames: string[];
  /** An email invite was claimed during this request, so anything queried alongside may have come back empty. */
  justJoined: boolean };

/**
 * The signed-in person's household, members and owner choices (cached per request).
 * Returns null when they don't belong to one yet; a pending email invite is claimed first.
 */
export const getHousehold = cache(async (): Promise<HouseholdContext | null> => {
  const supabase = await createClient();
  // Everything at once: each query stands alone, and they're simply empty without a household.
  const load = () => Promise.all([
    supabase.from("households").select("id, name, hero, invite_code, invite_expires_at").maybeSingle(),
    supabase.from("household_members").select("user_id, display_name, role").order("joined_at"),
    supabase.rpc("current_owner"),
    supabase.from("projects").select("owner").not("owner", "is", null),
    supabase.auth.getClaims(),
    supabase.from("priority_levels").select("level, label, focus").order("level"),
    supabase.from("statuses").select("name, position, builtin").order("position").order("name"),
    supabase.rpc("my_households"),
  ]);
  let loaded = await load();
  let justJoined = false;
  // Couldn't reach the database: that's an error page, not "you have no household yet".
  if (loaded[0].error) throw new Error(`Couldn't load the household: ${loaded[0].error.message}`);
  if (!loaded[0].data) {
    const { data: claimed } = await supabase.rpc("claim_email_invite");
    if (claimed) { loaded = await load(); justJoined = true; }
  }
  const [{ data: household }, { data: members }, { data: me }, { data: used }, { data: auth }, { data: levels }, { data: statusRows }, { data: homeRows }] = loaded;
  if (!household) return null;

  const myUserId = auth?.claims.sub ?? null;
  const isOwner = (members ?? []).some((m) => m.user_id === myUserId && m.role === "owner");
  const names = (members ?? []).map((m) => m.display_name);
  const usedOwners = [...new Set((used ?? []).map((r) => r.owner as string))];
  // Members first, then "Joint" for shared work, then any older owner names still on projects.
  const owners = [...new Set([...names, ...(names.length > 1 || usedOwners.includes("Joint") ? ["Joint"] : []), ...usedOwners])];
  // The household's own priority levels (fall back to the standard P1–P5 if none are set up).
  const priorities: PriorityLevel[] = levels?.length
    ? levels.map((l) => ({ value: l.level as number, label: l.label as string, focus: (l.focus as string | null) ?? null }))
    : PRIORITIES.map((p) => ({ value: p.value, label: p.label, focus: p.focus }));
  // The household's statuses in lifecycle order (the built-ins if none are set up yet).
  const statuses = (statusRows?.length ? statusRows : BUILTIN_STATUSES) as StatusDef[];
  // Every property this person belongs to; at least the active one, even if the list failed to load.
  const homes = ((homeRows as Home[] | null)?.length ? homeRows as Home[]
    : [{ id: household.id, name: household.name, hero: household.hero, role: isOwner ? "owner" : "member", active: true }]) as Home[];
  return { household: household as Household, homes, members: (members ?? []) as Member[], me: (me as string | null) ?? null, myUserId, isOwner, owners, priorities,
    statuses, statusNames: statuses.map((s) => s.name), justJoined };
});

/**
 * For pages inside the app: the household, or a redirect to the welcome step.
 * Pages render alongside the layout, so each page must check for itself rather than
 * rely on the layout's redirect (otherwise a brand-new account crashes on first visit).
 */
export async function requireHousehold(): Promise<HouseholdContext> {
  const hh = await getHousehold();
  if (!hh) redirect("/welcome");
  return hh;
}

/**
 * The household plus a page's own data, fetched side by side instead of one after the other.
 * `load` must not depend on the household; row-level security already limits it to the active one.
 */
export async function loadWithHousehold<T>(load: () => Promise<T>): Promise<[HouseholdContext, T]> {
  const [hh, data] = await Promise.all([requireHousehold(), load()]);
  return [hh, hh.justJoined ? await load() : data];
}
