/* ============================================================================
   TEAM data — the backend seam for the Team screen.
   ----------------------------------------------------------------------------
   The member LIST reuses getMembers() from "@/lib/data" (shared people data).
   This file only owns TEAM-SPECIFIC mock: pending invites, the plan/seat summary,
   and the role-filter definitions the subnav drives.

   To wire the real backend, replace ONLY the bodies of the async getters below
   with fetch() calls — the component code that consumes them never changes.
   Example:
     const API = process.env.NEXT_PUBLIC_API_URL!;
     export async function getInvites(): Promise<Invite[]> {
       const r = await fetch(`${API}/team/invites`, { cache: "no-store" });
       if (!r.ok) throw new Error("failed to load invites");
       return r.json();
     }
   ============================================================================ */

export type InviteRole = "PM" | "Eng" | "Design" | "Data";
export type Permission = "Owner" | "Admin" | "Member";

export interface Invite {
  email: string;
  role: string;
  /** relative "sent" time, e.g. "2d" (rendered as "2d ago") */
  when: string;
}

export interface PlanSummary {
  name: string;        // e.g. "Growth"
  seats: number;       // total seats on the plan
  seatsUsed: number;   // seats currently occupied
  note: string;        // one-line of included features
}

/** A role filter in the Team subnav. `key` "all"/"admin"/"pending" are special;
    any other key matches a member's role (case-insensitive). */
export interface RoleFilter {
  key: string;
  icon: string;
  label: string;
  /** static badge count; null → resolve at render (e.g. members length) */
  count: number | null;
}

/* ---- mock data (replace bodies with API) ---- */
const INVITES: Invite[] = [
  { email: "lena@acme.co", role: "Design", when: "2d" },
  { email: "omar@acme.co", role: "Eng", when: "5d" },
];

const PLAN: PlanSummary = {
  name: "Growth",
  seats: 8,
  seatsUsed: 6,
  note: "Unlimited initiatives, SSO, and audit log included.",
};

/* ---- getters (the backend seam — swap bodies for fetch) ---- */
export async function getInvites(): Promise<Invite[]> { return INVITES; }
export async function getPlan(): Promise<PlanSummary> { return PLAN; }

/* Options for the invite modal's Role / Permission pickers (Select, never native). */
export const INVITE_ROLES: InviteRole[] = ["PM", "Eng", "Design", "Data"];
export const PERMISSIONS: Permission[] = ["Member", "Admin"];
