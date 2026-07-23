// Reports API client — the premium Initiative Report (per-workspace, one canonical report per
// initiative). A report = { meta:{initiative_id,human_id,name,product_name,generated_at,
//   regenerated_at,version,archetype,confidence,confidence_pct,impact,signals,has_narrative,
//   section_count,status}, investigation:<frozen ReportSpec>, spec:<ReportSpec rendered by ReportView> }.
// Reports are AUTO-generated when an initiative is created from an investigation; the list is built
// from the initiatives list (each carries has_report / report_meta).

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000';

async function call(path, { method = 'GET', body = null } = {}) {
  let res;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method,
      credentials: 'include',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error(`Could not reach the server at ${API_BASE} — is it running?`);
  }
  let data = null;
  try { data = await res.json(); } catch { /* empty */ }
  if (!res.ok) {
    const detail = (data && (data.detail || data.error || data.message)) || `Request failed (${res.status})`;
    const err = new Error(detail);
    err.status = res.status;
    throw err;
  }
  return data;
}

// The report's real first-page raster (server-cached PNG). `stamp` (regenerated_at + version)
// busts the browser cache when the report is updated. 404s until the report exists.
export function reportThumbUrl(iid, stamp = '') {
  const v = stamp ? `?v=${encodeURIComponent(stamp)}` : '';
  return `${API_BASE}/api/initiatives/${encodeURIComponent(iid)}/report/thumb${v}`;
}

// The FULL report for an initiative (builds it lazily server-side if a legacy initiative never had one).
export async function getReport(iid) {
  const d = await call(`/api/initiatives/${encodeURIComponent(iid)}/report`);
  if (!d?.ok || !d.report) throw new Error(d?.error || 'Could not load the report');
  return d.report;
}

// "Update report" — rebuild the LIVE initiative sections from current state (new solution/statement
// clusters, hypotheses, evidence, measure readings) + re-run the AI narrative. Returns the fresh report.
export async function regenerateReport(iid) {
  const d = await call(`/api/initiatives/${encodeURIComponent(iid)}/report/regenerate`, { method: 'POST' });
  if (!d?.ok || !d.report) throw new Error(d?.error || 'Could not update the report');
  return d.report;
}

// Download the premium PDF (rendered fresh server-side). Triggers a browser save. Never throws silently.
export async function downloadReportPdf(iid, filename = 'report.pdf') {
  let res;
  try {
    res = await fetch(`${API_BASE}/api/initiatives/${encodeURIComponent(iid)}/report/pdf`, { credentials: 'include' });
  } catch {
    throw new Error(`Could not reach the server at ${API_BASE} — is it running?`);
  }
  if (!res.ok) {
    let msg = `Could not generate the PDF (${res.status})`;
    try { const j = await res.json(); msg = j.detail || j.error || msg; } catch { /* binary/empty */ }
    throw new Error(msg);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename || 'report.pdf';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
