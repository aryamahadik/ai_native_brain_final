"use client";
/* Shared URL state for the Data screen. page.tsx and Subnav.tsx both read/write the
   same query string via this hook so the filter rail and the table/graph stay in
   lock-step (the reference did this through the mutable DT object + refreshSub()).

   Query keys:
     tab    = "nodes" | "scrapes"       (Section)
     viz    = "table" | "graph" | "explore"  (Table · Validation graph · KG explorer)
     q      = search text
     sort   = "name" | "conns" | "conf"
     target = scrape target filter (Scrapes tab)
     f_<key> = comma-joined selected values for filter <key> (Nodes tab) */
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useMemo } from "react";
import { emptyFilters, FILTERS, type FilterKey, type FilterState } from "./filters";

export type Tab = "nodes" | "scrapes";
export type Viz = "table" | "graph" | "explore";

export interface DataState {
  tab: Tab;
  viz: Viz;
  q: string;
  sort: string;
  target: string;
  filters: FilterState;
}

function parse(sp: URLSearchParams): DataState {
  const filters = emptyFilters();
  FILTERS.forEach((F) => {
    const raw = sp.get("f_" + F.key);
    filters[F.key] = raw ? raw.split(",").filter(Boolean) : [];
  });
  const tab = (sp.get("tab") as Tab) || "nodes";
  const viz = (sp.get("viz") as Viz) || "table";
  return {
    tab: tab === "scrapes" ? "scrapes" : "nodes",
    viz: viz === "graph" || viz === "explore" ? viz : "table",
    q: sp.get("q") || "",
    sort: sp.get("sort") || "name",
    target: sp.get("target") || "",
    filters,
  };
}

export function useDataState() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const state = useMemo(() => parse(new URLSearchParams(searchParams.toString())), [searchParams]);

  const commit = useCallback(
    (next: URLSearchParams) => {
      const qs = next.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [router, pathname],
  );

  const patch = useCallback(
    (updates: Partial<Pick<DataState, "tab" | "viz" | "q" | "sort" | "target">>) => {
      const sp = new URLSearchParams(searchParams.toString());
      (Object.keys(updates) as (keyof typeof updates)[]).forEach((k) => {
        const v = updates[k];
        if (v == null || v === "" || (k === "viz" && v === "table") || (k === "sort" && v === "name") || (k === "tab" && v === "nodes")) sp.delete(k);
        else sp.set(k, String(v));
      });
      commit(sp);
    },
    [searchParams, commit],
  );

  const toggleFilter = useCallback(
    (key: FilterKey, value: string) => {
      const sp = new URLSearchParams(searchParams.toString());
      const cur = (sp.get("f_" + key) || "").split(",").filter(Boolean);
      const i = cur.indexOf(value);
      if (i < 0) cur.push(value); else cur.splice(i, 1);
      if (cur.length) sp.set("f_" + key, cur.join(",")); else sp.delete("f_" + key);
      commit(sp);
    },
    [searchParams, commit],
  );

  const clearFilters = useCallback(() => {
    const sp = new URLSearchParams(searchParams.toString());
    FILTERS.forEach((F) => sp.delete("f_" + F.key));
    sp.delete("q");
    commit(sp);
  }, [searchParams, commit]);

  return { state, patch, toggleFilter, clearFilters };
}
