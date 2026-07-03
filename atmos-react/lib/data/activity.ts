/* ============================================================================
   ACTIVITY LOG DATA — immutable, timestamped audit trail.
   Ported from app/js/views/activity.js (the inline LOG mock) + app/js/data.js.
   Every getter returns mock data today. To wire the real backend, replace ONLY
   the async getter bodies below with fetch() calls — the page never changes.

   Example wiring:
     const API = process.env.NEXT_PUBLIC_API_URL!;
     export async function getActivityLog(): Promise<ActivityGroup[]> {
       const r = await fetch(`${API}/activity`, { cache: "no-store" });
       if (!r.ok) throw new Error("failed to load activity log");
       return r.json();
     }
   ============================================================================ */

/** The audit "kind" drives its medallion tone + glyph (see KIND). */
export type ActivityKind = "create" | "update" | "ship" | "delete";

/** `who` is a member id (see lib/data.ts) OR the literal "system" (Atmos). */
export interface ActivityItem {
  who: string;
  verb: string;
  what: string;
  kind: ActivityKind;
  when: string; // HH:MM, immutable
}

/** Events are grouped by human day label ("Today", "Yesterday", "Mon 22 Jun"). */
export interface ActivityGroup {
  day: string;
  items: ActivityItem[];
}

/** A row flattened out of its group, carrying its day label — what the table renders. */
export interface ActivityRow extends ActivityItem {
  day: string;
}

/** kind → [tone token suffix, icon name]. Tone resolves to var(--<tone>). */
export const ACTIVITY_KIND: Record<ActivityKind, { tone: string; icon: string }> = {
  create: { tone: "success", icon: "plus" },
  update: { tone: "accent", icon: "edit" },
  ship: { tone: "accent", icon: "rocket" },
  delete: { tone: "danger", icon: "archive" },
};

/** Subnav filter values — "all" + each kind + "system" (who === "system"). */
export type ActivityFilter = "all" | ActivityKind | "system";
export const ACTIVITY_FILTERS: { value: ActivityFilter; icon: string; label: string }[] = [
  { value: "all", icon: "activity", label: "All activity" },
  { value: "create", icon: "plus", label: "Created" },
  { value: "update", icon: "edit", label: "Updated" },
  { value: "ship", icon: "rocket", label: "Shipped" },
  { value: "delete", icon: "archive", label: "Archived" },
  { value: "system", icon: "spark", label: "System" },
];

/* ---- mock data (ported from app/js/views/activity.js — replace with API) ---- */
const LOG: ActivityGroup[] = [
  {
    day: "Today",
    items: [
      { who: "ng", verb: "shipped", what: "Edge cache for coupon rules", kind: "ship", when: "09:42" },
      { who: "al", verb: "advanced", what: "“Promo-code failures” to Act", kind: "update", when: "09:21" },
      { who: "sl", verb: "anchored", what: "a hypothesis on “SOC-2 audit log gaps”", kind: "update", when: "08:58" },
      { who: "system", verb: "connected", what: "Amberline source", kind: "create", when: "08:30" },
    ],
  },
  {
    day: "Yesterday",
    items: [
      { who: "jm", verb: "created", what: "“Reduce Stripe involuntary churn”", kind: "create", when: "16:10" },
      { who: "pk", verb: "commented", what: "on “Mobile sign-up drop”", kind: "update", when: "14:22" },
      { who: "al", verb: "archived", what: "“Legacy coupon engine deprecation”", kind: "delete", when: "11:05" },
    ],
  },
  {
    day: "Mon 22 Jun",
    items: [
      { who: "sl", verb: "verified", what: "task gate on “Async tax recompute”", kind: "ship", when: "15:40" },
      { who: "system", verb: "flagged", what: "3 covenants for review", kind: "update", when: "10:12" },
    ],
  },
];

/* ---- getters (the backend seam — swap bodies for fetch) ---- */
export async function getActivityLog(): Promise<ActivityGroup[]> {
  return LOG;
}
