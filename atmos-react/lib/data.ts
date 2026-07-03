/* ============================================================================
   DATA LAYER — the ONE place the backend maps in.
   ----------------------------------------------------------------------------
   Right now every getter returns mock data (ported from app/js/data.js). To wire
   your real backend, replace ONLY the bodies of the async getters below with
   fetch() calls — the component code that consumes them never changes. Keep the
   return TYPES identical to your API's shapes (adjust the interfaces here to match
   your backend, then fix type errors screen by screen). This isolation is the
   whole point of Path B: UI and data evolve independently.

   Example wiring:
     const API = process.env.NEXT_PUBLIC_API_URL!;
     export async function getInitiatives(): Promise<Initiative[]> {
       const r = await fetch(`${API}/initiatives`, { cache: "no-store" });
       if (!r.ok) throw new Error("failed to load initiatives");
       return r.json();
     }
   ============================================================================ */

export type Stage = "Identify" | "Validate" | "Decide" | "Act" | "Measure";
export const STAGES: Stage[] = ["Identify", "Validate", "Decide", "Act", "Measure"];
export const STAGE_DOT: Record<Stage, string> = {
  Identify: "var(--text-3)", Validate: "var(--info)", Decide: "var(--warn)",
  Act: "var(--accent)", Measure: "var(--success)",
};

export type Presence = "online" | "away" | "dnd" | "offline";
export interface Member {
  id: string; name: string; role: string; title: string; email: string;
  perm: "Owner" | "Admin" | "Member"; pres: Presence; last: string; tz: string;
}
export interface Initiative {
  id: string; name: string; product: string; stage: Stage;
  confidence: number; owner: string; impact: "high" | "med" | "low"; archived?: boolean;
}
export interface Product { id: string; name: string }

/* ---- mock data (ported from app/js/data.js — replace with API) ---- */
const MEMBERS: Member[] = [
  { id: "al", name: "Alberto Ruiz", role: "PM", title: "Head of Product", email: "alberto@acme.co", perm: "Owner", pres: "online", last: "now", tz: "CET · Madrid" },
  { id: "ng", name: "Nadia Gomez", role: "Eng", title: "Staff Engineer", email: "nadia@acme.co", perm: "Admin", pres: "online", last: "4m", tz: "PT · San Francisco" },
  { id: "pk", name: "Priya Kapoor", role: "Design", title: "Product Designer", email: "priya@acme.co", perm: "Member", pres: "away", last: "1h", tz: "IST · Bangalore" },
  { id: "jm", name: "James Mori", role: "Data", title: "Data Scientist", email: "james@acme.co", perm: "Member", pres: "dnd", last: "3h", tz: "JST · Tokyo" },
  { id: "sl", name: "Sofia Lindqvist", role: "Eng", title: "Engineering Lead", email: "sofia@acme.co", perm: "Admin", pres: "online", last: "20m", tz: "CET · Stockholm" },
  { id: "dh", name: "Derek Hayes", role: "PM", title: "Group PM", email: "derek@acme.co", perm: "Member", pres: "offline", last: "2d", tz: "ET · New York" },
];
const PRODUCTS: Product[] = ["Checkout", "Onboarding", "Billing", "Mobile App", "Cart API", "Analytics"]
  .map((n) => ({ id: n.toLowerCase().replace(/\s+/g, "-"), name: n }));
const INITIATIVES: Initiative[] = [
  { id: "i1", name: "Promo-code checkout failures", product: "Checkout", stage: "Validate", confidence: 0.74, owner: "al", impact: "high" },
  { id: "i2", name: "Onboarding drop-off after step 2", product: "Onboarding", stage: "Decide", confidence: 0.61, owner: "dh", impact: "high" },
  { id: "i3", name: "Mobile cart sync latency", product: "Cart API", stage: "Act", confidence: 0.82, owner: "sl", impact: "med" },
  { id: "i4", name: "Billing dunning email bounce", product: "Billing", stage: "Identify", confidence: 0.33, owner: "ng", impact: "low" },
];

/* ---- getters (the backend seam — swap bodies for fetch) ---- */
export async function getMembers(): Promise<Member[]> { return MEMBERS; }
export async function getMember(id: string): Promise<Member | undefined> { return MEMBERS.find((m) => m.id === id); }
export async function getMemberByName(name: string): Promise<Member | undefined> { return MEMBERS.find((m) => m.name === name); }
export async function getProducts(): Promise<Product[]> { return PRODUCTS; }
export async function getInitiatives(): Promise<Initiative[]> { return INITIATIVES.filter((i) => !i.archived); }
export async function getInitiative(id: string): Promise<Initiative | undefined> { return INITIATIVES.find((i) => i.id === id); }

/* synchronous helpers for name/label lookups in render (safe: static maps) */
export const memberName = (id: string) => MEMBERS.find((m) => m.id === id)?.name ?? id;

/* the signed-in user (mirrors the reference's implicit "me" = first member). */
export const ME: Member = MEMBERS[0];

/* sync resolver for the global PersonCard — accepts a member id OR full name. */
export function resolvePerson(key: string): Member | undefined {
  return MEMBERS.find((m) => m.id === key || m.name === key);
}
