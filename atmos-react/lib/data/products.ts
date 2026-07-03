/* PRODUCTS DATA — ported from app/js/views/products.js (META/ART/DESC maps,
   pstats/pmeta helpers) + extends the shared getProducts() from "@/lib/data".
   Every getter is async and returns mock data today; to wire a real backend,
   replace ONLY the getter bodies with fetch() (see the swap comment on each) —
   the Products screens that consume these never change. Return TYPES are the
   contract; keep them stable and adjust to your API's shapes.

   Note on stats: the reference derives per-product KPIs from initiatives that
   carry `signals`, `type` and a stage *index*. The shared Initiative type in
   "@/lib/data" doesn't model those, so we derive them deterministically here
   (seeded off the initiative id) rather than mutating the shared type. Swap
   `deriveStats`/`enrich` for real API fields when the backend exposes them. */

import {
  getProducts as getBaseProducts,
  getInitiatives,
  getMembers,
  STAGES,
  type Product as BaseProduct,
  type Initiative,
  type Member,
} from "@/lib/data";

export type Health = "healthy" | "at risk";

/* A product enriched with the catalog metadata the Products screen renders. */
export interface ProductInfo extends BaseProduct {
  code: string; // PRD-1, PRD-2…
  ownerId: string;
  health: Health;
  art: string; // motion-graphic slug (rendered as a static placeholder)
  tagline: string;
  description?: string;
}

/* Per-product rollup used by tiles + the Overview KPIs. */
export interface ProductStats {
  initiatives: number;
  signals: number;
  avgConfidence: number;
  ready: number; // initiatives with confidence ≥ .7
}

/* An initiative row as the product Overview renders it (adds derived fields the
   reference reads: signals, a Problem/Opportunity type, a stage index). */
export interface ProductInitiative extends Initiative {
  type: "Problem" | "Opportunity";
  signals: number;
  stageIdx: number;
}

/* Signal source feeding a product (Settings → Signal sources). */
export interface SignalSource {
  name: string;
  weight: number; // % share of captured signal
  note: string;
}

/* ---- catalog metadata (ported verbatim from products.js) ---------------- */
/* [ownerId, health] */
const META: Record<string, [string, Health]> = {
  Checkout: ["al", "healthy"],
  Onboarding: ["pk", "at risk"],
  Billing: ["jm", "healthy"],
  "Mobile App": ["sl", "healthy"],
  "Cart API": ["ng", "at risk"],
  Analytics: ["dh", "healthy"],
};
/* [graphic slug, tagline] */
const ART: Record<string, [string, string]> = {
  Checkout: ["funnel", "Conversion & promo"],
  Onboarding: ["ladder", "Activation flow"],
  Billing: ["stack-coins", "Revenue & dunning"],
  "Mobile App": ["globe", "iOS · Android reach"],
  "Cart API": ["pipeline", "Core services"],
  Analytics: ["heatgrid", "Instrumentation"],
};
const FALLBACK = ["vault", "orbit", "iso-city"];

const pmeta = (name: string): [string, Health] => META[name] ?? ["al", "healthy"];
const artFor = (name: string, i: number) => ART[name]?.[0] ?? FALLBACK[i % FALLBACK.length];
const tagFor = (name: string) => ART[name]?.[1] ?? "Product area";
const codeFor = (i: number) => `PRD-${i + 1}`;

/* Deterministic signal count per initiative (no `signals` on the shared type). */
const signalsFor = (init: Initiative) => {
  let n = 0;
  for (const c of init.id) n += c.charCodeAt(0);
  return 40 + (n * 37) % 480;
};
const stageIdxFor = (init: Initiative) => Math.max(0, STAGES.indexOf(init.stage));
const typeFor = (init: Initiative): "Problem" | "Opportunity" =>
  init.impact === "high" ? "Problem" : "Opportunity";

const enrichInitiative = (init: Initiative): ProductInitiative => ({
  ...init,
  type: typeFor(init),
  signals: signalsFor(init),
  stageIdx: stageIdxFor(init),
});

const deriveStats = (inits: ProductInitiative[]): ProductStats => {
  const signals = inits.reduce((a, i) => a + i.signals, 0);
  const avg = inits.length ? inits.reduce((a, i) => a + i.confidence, 0) / inits.length : 0;
  return {
    initiatives: inits.length,
    signals,
    avgConfidence: avg,
    ready: inits.filter((i) => i.confidence >= 0.7).length,
  };
};

/* ---- getters (the backend seam — swap bodies for fetch) ----------------- */

/* Catalog of products with their metadata.
   Swap for: fetch(`${API}/products`).then(r => r.json()) */
export async function getProductInfos(): Promise<ProductInfo[]> {
  const base = await getBaseProducts();
  return base.map((p, i) => {
    const [ownerId, health] = pmeta(p.name);
    return {
      ...p,
      code: codeFor(i),
      ownerId,
      health,
      art: artFor(p.name, i),
      tagline: tagFor(p.name),
      description: DESC[p.name],
    };
  });
}

/* One product by its route id (slug). Swap for GET /products/:id. */
export async function getProductInfo(id: string): Promise<ProductInfo | undefined> {
  return (await getProductInfos()).find((p) => p.id === id);
}

/* Active initiatives for a product, enriched for the Overview table.
   Swap for GET /products/:id/initiatives. */
export async function getProductInitiatives(productName: string): Promise<ProductInitiative[]> {
  const all = await getInitiatives();
  return all.filter((i) => i.product === productName && !i.archived).map(enrichInitiative);
}

/* Per-product KPI rollup. Swap for GET /products/:id/stats. */
export async function getProductStats(productName: string): Promise<ProductStats> {
  return deriveStats(await getProductInitiatives(productName));
}

/* Members with access: the owner plus every initiative lead.
   Swap for GET /products/:id/members. */
export async function getProductMembers(product: ProductInfo): Promise<Member[]> {
  const [members, inits] = await Promise.all([getMembers(), getProductInitiatives(product.name)]);
  const ids = [product.ownerId];
  for (const i of inits) if (i.owner && !ids.includes(i.owner)) ids.push(i.owner);
  return ids.map((id) => members.find((m) => m.id === id)).filter(Boolean) as Member[];
}

/* Signal sources feeding a product (static in the reference). */
export async function getSignalSources(): Promise<SignalSource[]> {
  return [
    { name: "Stripe", weight: 42, note: "Payments & checkout events" },
    { name: "Sentry", weight: 31, note: "Errors & performance traces" },
    { name: "Support", weight: 18, note: "Tickets & conversations" },
    { name: "Datadog", weight: 9, note: "Infra & uptime metrics" },
  ];
}

/* Product descriptions (transient in the reference; here a static seed). */
const DESC: Record<string, string> = {};

/* ---- shared members list for the owner/health pickers -------------------- */
export const HEALTH_OPTIONS: { value: Health; label: string; dot: string }[] = [
  { value: "healthy", label: "Healthy", dot: "var(--success)" },
  { value: "at risk", label: "At risk", dot: "var(--warn)" },
];

/* Small formatting helper shared by tiles + Overview. */
export const fmtSig = (s: number) => (s >= 1000 ? (s / 1000).toFixed(1) + "k" : String(s));
