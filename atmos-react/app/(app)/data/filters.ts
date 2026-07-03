/* Shared faceted-filter logic for the Data screen (ported from data.js FILTERS +
   passes/facetCount). Kept in the route folder because it's presentation logic —
   the raw data seam stays in lib/data/data.ts. Both page.tsx and Subnav.tsx import
   from here so the filter rail and the table agree by construction. */
import {
  bConf, bConns, bFresh, DOMAINS, LANG, SRC, STATUS, STATUS_MAP, STEWARDS, TAGS,
  TYPE_COL, TYPES, type KnowledgeNode,
} from "@/lib/data/data";

export type FilterKey =
  | "type" | "status" | "source" | "conf" | "conns" | "fresh"
  | "domain" | "steward" | "tags" | "lang" | "flags";

export interface FilterDef {
  key: FilterKey;
  title: string;
  /** [value, label] option pairs. */
  opts: [string, string][];
  pred: (n: KnowledgeNode, v: string) => boolean;
  /** Optional dot colour for the option's identity visual. */
  dot?: (v: string) => string;
  /** Optional fallback icon name for the option's identity visual. */
  icon?: string;
}

export const FILTERS: FilterDef[] = [
  { key: "type", title: "Node type", opts: TYPES.map((t) => [t[0], t[1]]), pred: (n, v) => n.type === v, dot: (v) => TYPE_COL[v as keyof typeof TYPE_COL] },
  { key: "status", title: "Status", opts: STATUS.map((s) => [s[0], s[1]]), pred: (n, v) => n.status === v, dot: (v) => STATUS_MAP[v as keyof typeof STATUS_MAP][2] },
  { key: "source", title: "Source", opts: SRC.map((s) => [s, s]), pred: (n, v) => n.source === v, icon: "layers" },
  { key: "conf", title: "Confidence", opts: [["high", "High · ≥ 0.70"], ["med", "Medium · 0.50–0.69"], ["low", "Low · < 0.50"]], pred: (n, v) => bConf(n) === v },
  { key: "conns", title: "Connectivity", opts: [["hub", "Hub · 15+"], ["conn", "Connected · 5–14"], ["sparse", "Sparse · < 5"]], pred: (n, v) => bConns(n) === v },
  { key: "fresh", title: "Freshness", opts: [["today", "Updated today"], ["week", "This week"], ["old", "Older"]], pred: (n, v) => bFresh(n) === v },
  { key: "domain", title: "Domain", opts: DOMAINS.map((d) => [d, d]), pred: (n, v) => n.domain === v },
  { key: "steward", title: "Steward", opts: STEWARDS.map((s) => [s, s]), pred: (n, v) => n.steward === v, icon: "team" },
  { key: "tags", title: "Tags", opts: TAGS.map((t) => [t, t]), pred: (n, v) => n.tags.indexOf(v) >= 0 },
  { key: "lang", title: "Language", opts: LANG.map((x) => [x, x]), pred: (n, v) => n.lang === v },
  { key: "flags", title: "Flags", opts: [["pii", "Contains PII"], ["docs", "Has source docs"], ["verified", "Verified"]], pred: (n, v) => (v === "pii" ? n.pii : v === "docs" ? n.docs > 0 : n.verified) },
];

const FILTER_BY_KEY = Object.fromEntries(FILTERS.map((f) => [f.key, f])) as Record<FilterKey, FilterDef>;

/** Active-filter state: for each key, the list of selected option values. */
export type FilterState = Record<FilterKey, string[]>;
export const emptyFilters = (): FilterState =>
  Object.fromEntries(FILTERS.map((f) => [f.key, [] as string[]])) as unknown as FilterState;

export const activeFilterCount = (f: FilterState) =>
  FILTERS.reduce((c, F) => c + f[F.key].length, 0);

/** A node passes if it satisfies every active group (OR within a group, AND across
    groups) + the search needle. `exceptKey` skips one group (for live faceting). */
export function passes(n: KnowledgeNode, f: FilterState, q: string, exceptKey?: FilterKey): boolean {
  for (const F of FILTERS) {
    if (F.key === exceptKey) continue;
    const sel = f[F.key];
    if (!sel || !sel.length) continue;
    if (!sel.some((v) => F.pred(n, v))) return false;
  }
  if (q && `${n.label} ${n.id} ${n.tags.join(" ")} ${n.steward}`.toLowerCase().indexOf(q.toLowerCase()) < 0) return false;
  return true;
}

/** Count for a facet option = nodes matching it AND every OTHER active group. */
export function facetCount(all: KnowledgeNode[], f: FilterState, q: string, F: FilterDef, v: string): number {
  let c = 0;
  for (const n of all) if (passes(n, f, q, F.key) && F.pred(n, v)) c++;
  return c;
}

export function labelFor(key: FilterKey, v: string): string {
  const F = FILTER_BY_KEY[key];
  const o = F?.opts.find((x) => x[0] === v);
  return o ? o[1] : v;
}
