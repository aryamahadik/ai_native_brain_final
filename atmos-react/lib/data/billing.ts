/* ============================================================================
   lib/data/billing.ts — Billing mock, ported from app/js/views/billing.js.

   The reference screen keeps its whole data model inline; here it is lifted into
   typed interfaces + async getters so the page reads it the same way it would
   read a real API. Swap the `return Promise.resolve(...)` bodies for `fetch()`
   calls when a backend exists — the shapes are the contract.
   ============================================================================ */

/* ---- pricing model (from the tier sheet) ---- */
export interface Tier {
  key: string;
  name: string;
  price: number;
  seats: number | null; /* null = unlimited */
  signals: number; /* millions / month */
  storage: number; /* GB */
  sigOver: number; /* $ per M over */
  stoOver: number | null; /* $ per GB over — null = hard cap */
  sso: boolean;
  sla: string;
  support: string;
  csm: string | null;
  multiYr: boolean;
  popular?: boolean;
  addon?: boolean;
  blurb: string;
}

/* ---- per-user seat types, billed monthly ---- */
export interface SeatType {
  key: SeatKind;
  name: string;
  rate: number;
  desc: string;
}
export type SeatKind = "member" | "max";

/* ---- one paid seat, held by a person ---- */
export interface Seat {
  name: string;
  email: string;
  type: SeatKind;
  you?: boolean;
}

/* ---- current-cycle usage (signals = M, storage = GB) ---- */
export interface Usage {
  seats: number;
  signals: number;
  storage: number;
}

/* signals: pay-as-you-go past the monthly allowance (optional cap), resets on the 1st.
   storage : cumulative; 'limit' caps it, 'payg' keeps growing (optional alert). */
export interface SignalLimit {
  payg: boolean;
  cap: number | null;
}
export interface StorageLimit {
  mode: "payg" | "limit";
  cap?: number;
  alert: number | null;
}

/* ---- past invoices ---- */
export interface Invoice {
  date: string;
  desc: string;
  amount: string;
  status: string;
  id: string;
}

/* ---- payment method + billing details ---- */
export interface PaymentMethod {
  brand: string; /* card mark, e.g. "VISA" */
  last4: string;
  expiry: string;
}
export interface BillingDetail {
  label: string;
  value: string;
}

/* ---- the whole billing account snapshot the page renders from ---- */
export interface BillingAccount {
  current: string; /* current tier key */
  scheduled: { key: string; date: string } | null; /* pending downgrade */
  usage: Usage;
  limits: { signals: SignalLimit; storage: StorageLimit };
  seats: Seat[];
  invoices: Invoice[];
  payment: PaymentMethod;
  details: BillingDetail[];
  renew: string; /* "Jul 1, 2026" */
  renewShort: string; /* "Jul 1" */
  today: { day: number; label: string }; /* prototype "today" for proration */
}

/* ------------------------------------------------------------------ mock ---- */
const TIERS: Tier[] = [
  { key: "starter", name: "Starter", price: 299, seats: 1, signals: 10, storage: 250, sigOver: 50, stoOver: 0.25, sso: false, sla: "Best effort", support: "In-app · 24h", csm: null, multiYr: false, blurb: "For individuals getting started" },
  { key: "growth", name: "Growth", price: 999, seats: 50, signals: 100, storage: 500, sigOver: 40, stoOver: 0.25, sso: false, sla: "99%", support: "Priority · 6h", csm: null, multiYr: false, popular: true, blurb: "For scaling diligence teams" },
  { key: "build", name: "Build", price: 3999, seats: 100, signals: 500, storage: 1500, sigOver: 30, stoOver: null, sso: false, sla: "99.5%", support: "Priority + CSM", csm: "Dedicated", multiYr: true, blurb: "For large, multi-team operations" },
  { key: "enterprise", name: "Enterprise", price: 14999, seats: null, signals: 2000, storage: 4000, sigOver: 20, stoOver: null, sso: true, sla: "99.9% + credits", support: "24/7 custom", csm: "TAM", multiYr: true, addon: true, blurb: "For regulated enterprises at scale" },
];

const SEAT_TYPES: SeatType[] = [
  { key: "member", name: "Member", rate: 50, desc: "Collaborate on initiatives, chat, data and reports" },
  { key: "max", name: "Max user", rate: 200, desc: "Full admin — workflows, API, SSO, unlimited exports" },
];

const SEATS: Seat[] = [
  { name: "Alberto Ruiz", email: "alberto@acme.co", type: "max", you: true },
  { name: "María López", email: "maria@acme.co", type: "max" },
  { name: "Tom Becker", email: "tom@acme.co", type: "member" },
  { name: "Priya Nair", email: "priya@acme.co", type: "member" },
  { name: "Sofia Rossi", email: "sofia@acme.co", type: "member" },
  { name: "James Park", email: "james@acme.co", type: "member" },
];

const INVOICES: Invoice[] = [
  { date: "Jun 1, 2026", desc: "Growth · monthly + signal overage", amount: "$1,479", status: "paid", id: "INV-2026-006" },
  { date: "May 1, 2026", desc: "Growth · monthly", amount: "$999", status: "paid", id: "INV-2026-005" },
  { date: "Apr 1, 2026", desc: "Growth · monthly", amount: "$999", status: "paid", id: "INV-2026-004" },
  { date: "Mar 1, 2026", desc: "Growth · monthly + storage overage", amount: "$1,061", status: "paid", id: "INV-2026-003" },
  { date: "Feb 1, 2026", desc: "Growth · monthly", amount: "$999", status: "paid", id: "INV-2026-002" },
];

const ACCOUNT: BillingAccount = {
  current: "growth",
  scheduled: null,
  usage: { seats: 6, signals: 108, storage: 462 },
  limits: { signals: { payg: true, cap: null }, storage: { mode: "payg", alert: null } },
  seats: SEATS,
  invoices: INVOICES,
  payment: { brand: "VISA", last4: "4242", expiry: "08 / 27" },
  details: [
    { label: "Billed to", value: "Acme Capital" },
    { label: "Email", value: "billing@acme.co" },
    { label: "Tax ID", value: "EU372 9981 22" },
    { label: "Address", value: "Gran Vía 28, Madrid, ES" },
  ],
  renew: "Jul 1, 2026",
  renewShort: "Jul 1",
  today: { day: 30, label: "Jun 30" },
};

/* -------------------------------------------------------------- getters ----- */
/* Replace each body with `return fetch("/api/billing/…").then(r => r.json())`. */

export async function getTiers(): Promise<Tier[]> {
  // return fetch("/api/billing/tiers").then((r) => r.json());
  return Promise.resolve(TIERS);
}

export async function getSeatTypes(): Promise<SeatType[]> {
  // return fetch("/api/billing/seat-types").then((r) => r.json());
  return Promise.resolve(SEAT_TYPES);
}

export async function getBillingAccount(): Promise<BillingAccount> {
  // return fetch("/api/billing/account").then((r) => r.json());
  return Promise.resolve(ACCOUNT);
}

export async function getInvoices(): Promise<Invoice[]> {
  // return fetch("/api/billing/invoices").then((r) => r.json());
  return Promise.resolve(INVOICES);
}
