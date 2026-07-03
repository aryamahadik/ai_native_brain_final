/* ============================================================================
   REPORTS DATA — the backend seam for the Reports screen.
   Right now getReports() returns mock data ported from app/js/data.js's REPORTS
   list (originally defined inline in app/js/views/reports.js). To wire the real
   backend, replace ONLY the body of the async getter with a fetch() call — the
   Reports page that consumes it never changes.
   ============================================================================ */

/** Topic categories a report can be filed under. */
export type ReportCat = "reliability" | "growth" | "compliance";

/** Topic options for the New-report picker (label + value). */
export const REPORT_CATS: { value: ReportCat; label: string }[] = [
  { value: "reliability", label: "Reliability" },
  { value: "growth", label: "Growth" },
  { value: "compliance", label: "Compliance" },
];

/** File type of the generated artifact (drives the FileBadge colour). */
export type ReportKind = "pdf";

export interface Report {
  id: string;
  title: string;
  /** Synthesis confidence, 0–10 (rendered as R/10). */
  conf: number;
  /** Author member id (resolve via lib/data.ts memberName / getMember). */
  by: string;
  /** Human-readable "generated at" label. */
  when: string;
  /** Human-readable file size. */
  size: string;
  kind: ReportKind;
  cat: ReportCat;
}

/* ---- mock data (ported from app/js/views/reports.js — replace with API) ---- */
const REPORTS: Report[] = [
  { id: "r1", title: "Q3 checkout reliability review", conf: 7.4, by: "al", when: "Today · 14:20", size: "1.2 MB", kind: "pdf", cat: "reliability" },
  { id: "r2", title: "Involuntary churn root-cause", conf: 6.2, by: "jm", when: "Yesterday", size: "880 KB", kind: "pdf", cat: "growth" },
  { id: "r3", title: "SOC-2 control-gap assessment", conf: 8.1, by: "sl", when: "3d ago", size: "2.0 MB", kind: "pdf", cat: "compliance" },
  { id: "r4", title: "Mobile activation funnel teardown", conf: 5.6, by: "pk", when: "5d ago", size: "1.5 MB", kind: "pdf", cat: "growth" },
  { id: "r5", title: "Stripe dunning experiment readout", conf: 7.0, by: "jm", when: "1w ago", size: "640 KB", kind: "pdf", cat: "growth" },
  { id: "r6", title: "Cart API latency post-mortem", conf: 6.8, by: "ng", when: "2w ago", size: "910 KB", kind: "pdf", cat: "reliability" },
];

/** All synthesis reports. Swap for: fetch(`${API}/reports`).then(r => r.json()) */
export async function getReports(): Promise<Report[]> {
  return REPORTS;
}
