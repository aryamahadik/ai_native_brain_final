'use client';
// REPORTS — the premium, downloadable Initiative Report browser. One canonical report per
// initiative (auto-generated when the initiative is created from an investigation). This is a
// FULL-WIDTH list of every initiative's report; a row opens the premium document reader, with
// "Update report" (fold in the latest initiative data) and "Download PDF" (rendered fresh).

import { useCallback, useEffect, useMemo, useState } from 'react';

import { toast } from '@/lib/notify';
import { listInitiatives } from '@/lib/initiativesApi';
import { getReport, regenerateReport, downloadReportPdf } from '@/lib/reportsApi';
import ReportDocument from '@/components/reports/ReportDocument';
import {
  Icon, Button, IconButton, FileBadge, Chip, Spinner, Skeleton, EmptyState, useMenu,
} from '@/components/atmos-ui';
import { Avatar as RealAvatar } from '@/lib/avatars';
import { clearShellNav, setShellNav } from '@/lib/shellNav';

// real confidence bands (0–100). ready ≥70, low <50.
function confCls(pct) { return pct >= 70 ? 'ini-conf__n--ready' : pct < 50 ? 'ini-conf__n--low' : ''; }

const CAT_LABEL = {
  quality: 'Quality', reliability: 'Reliability', growth: 'Growth', performance: 'Performance',
  security: 'Security', compliance: 'Compliance', cost: 'Cost', ux: 'Experience',
};
const catLabel = (c) => CAT_LABEL[c] || (c ? c.charAt(0).toUpperCase() + c.slice(1) : 'General');

function whenLabel(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 10);
  const diff = (Date.now() - d.getTime()) / 86400000;
  if (diff < 1) return 'Today';
  if (diff < 2) return 'Yesterday';
  if (diff < 7) return `${Math.floor(diff)}d ago`;
  return d.toISOString().slice(0, 10);
}

export default function ReportsPage({ openId = null, onConsumeOpen, onOpenChange, can = () => true }) {
  const canUpdate = can('reports.update');   // regenerate/update a report = ELEVATED; everyone can view + download
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('all');

  const [selectedId, setSelectedId] = useState(null);
  const [report, setReport] = useState(null);
  const [reportLoading, setReportLoading] = useState(false);
  const [regenBusy, setRegenBusy] = useState(false);
  const [dlBusy, setDlBusy] = useState(false);
  const [rowRegen, setRowRegen] = useState(null);

  const openMenu = useMenu();                      // row ⋯ menu (portaled, zoom-correct)

  const load = useCallback(async () => {
    setLoading(true); setErr('');
    try {
      const { items: list } = await listInitiatives();
      setItems((list || []).filter((it) => !it.archived));
    } catch (e) {
      setErr(e.message || 'Could not load reports');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const cats = useMemo(() => {
    const seen = new Map();
    items.forEach((it) => { const c = it.category || 'general'; seen.set(c, (seen.get(c) || 0) + 1); });
    return [{ id: 'all', label: 'All reports', count: items.length },
      ...Array.from(seen.entries()).map(([c, n]) => ({ id: c, label: catLabel(c), count: n }))];
  }, [items]);

  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return items.filter((it) => {
      if (cat !== 'all' && (it.category || 'general') !== cat) return false;
      if (!needle) return true;
      const owner = (it.owner && it.owner.name) || '';
      return `${it.name} ${it.human_id} ${it.category} ${owner}`.toLowerCase().indexOf(needle) > -1;
    });
  }, [items, q, cat]);

  const openReport = useCallback(async (it) => {
    setSelectedId(it.id); setReport(null); setReportLoading(true);
    try {
      const rep = await getReport(it.id);
      setReport(rep);
    } catch (e) {
      toast(e.message || 'Could not open the report', { type: 'error' });
      setSelectedId(null);
    } finally {
      setReportLoading(false);
    }
  }, []);

  const regenerate = useCallback(async (iid, fromDetail) => {
    if (fromDetail) setRegenBusy(true); else setRowRegen(iid);
    try {
      const rep = await regenerateReport(iid);
      toast('Report updated with the latest data', { type: 'success' });
      if (selectedId === iid) setReport(rep);
      // reflect the fresh meta + confidence in the row (confidence can shift on regenerate)
      const m = rep.meta || {};
      setItems((prev) => prev.map((it) => (it.id === iid
        ? {
            ...it, has_report: true, report_meta: m, _fresh: true,
            confidence: m.confidence ?? it.confidence,
            confidence_pct: typeof m.confidence_pct === 'number' ? m.confidence_pct : it.confidence_pct,
          }
        : it)));
      // the "UPDATED" badge is a transient "just changed" cue — clear it after a few seconds
      setTimeout(() => setItems((prev) => prev.map((it) => (it.id === iid ? { ...it, _fresh: false } : it))), 6000);
    } catch (e) {
      toast(e.message || 'Could not update the report', { type: 'error' });
    } finally {
      if (fromDetail) setRegenBusy(false); else setRowRegen(null);
    }
  }, [selectedId]);

  const download = useCallback(async (it) => {
    setDlBusy(true);
    toast('Rendering the PDF…');
    try {
      const meta = (it.report_meta) || {};
      const fname = `${meta.human_id || it.human_id || 'report'}-report.pdf`;
      await downloadReportPdf(it.id, fname);
      toast('PDF downloaded', { type: 'success' });
    } catch (e) {
      toast(e.message || 'Could not download the PDF', { type: 'error' });
    } finally {
      setDlBusy(false);
    }
  }, []);

  const selected = selectedId ? items.find((r) => r.id === selectedId) : null;

  // URL deep-link: open a report from /reports/:id (:id = the initiative id). Wait until the list has
  // loaded, then resolve id→item and open it; consume the one-shot either way (found or not).
  useEffect(() => {
    if (!openId || loading) return;
    const it = items.find((r) => r.id === openId);
    if (it) openReport(it);
    onConsumeOpen?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openId, loading, items]);
  // Report the open report UP so the shell keeps /reports/:id in the URL (both directions).
  useEffect(() => { onOpenChange?.(selectedId || null); }, [selectedId, onOpenChange]);

  useEffect(() => {
    if (!selected) {
      clearShellNav('reports');
      return undefined;
    }
    setShellNav({
      section: 'reports',
      trail: [{ label: selected.name || 'Report' }],
      onRoot: () => { setSelectedId(null); setReport(null); },
      back: { label: 'All reports', onClick: () => { setSelectedId(null); setReport(null); } },
    });
    return () => clearShellNav('reports');
  }, [selected]);

  const rowMenu = (it) => [
    { label: 'Open', icon: 'eye', onClick: () => openReport(it) },
    { label: 'Download PDF', icon: 'upload', onClick: () => download(it) },
    ...(canUpdate ? [{ label: 'Update from latest', icon: 'refresh', onClick: () => regenerate(it.id, false) }] : []),
  ];

  return (
    <div className="view__pad view__pad--wide">
      <div className="phead">
        <div className="phead__title">
          <div className="eyebrow">SYNTHESIS</div>
          <h1>Reports</h1>
          <div className="phead__sub">
            <span className="num">{items.length}</span>
            <span>report{items.length === 1 ? '' : 's'}</span>
            <span>·</span>
            <span>auto-generated from investigations · downloadable</span>
          </div>
        </div>
      </div>

      {!selected && (
        <>
          <div className="row gap3" style={{ alignItems: 'center', marginBottom: 12, flexWrap: 'wrap' }}>
            <div className="search" style={{ width: 300 }}>
              <Icon name="search" size={14} />
              <input className="input" placeholder="Search reports…" value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
            <div className="row gap1" style={{ flexWrap: 'wrap' }}>
              {cats.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className={`chip ${cat === c.id ? 'chip--active' : ''}`}
                  onClick={() => setCat(c.id)}
                  style={cat === c.id ? { background: 'var(--accent)', color: '#fff', borderColor: 'var(--accent)' } : undefined}
                >
                  {c.label} <span className="mono faint" style={{ fontSize: 9, lineHeight: 1 }}>{c.count}</span>
                </button>
              ))}
            </div>
          </div>

          {loading ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {[...Array(8)].map((_, i) => (
                <div key={i} className="row gap3" style={{ alignItems: 'center', padding: '11px 12px', border: '1px solid var(--hairline)', borderRadius: 'var(--r-sm)' }}>
                  <Skeleton width={30} height={30} style={{ flex: 'none', borderRadius: 4 }} />
                  <div className="col gap1" style={{ flex: 1, minWidth: 0 }}>
                    <Skeleton width="45%" height={13} />
                    <Skeleton width="28%" height={9} />
                  </div>
                  <Skeleton width={44} height={14} style={{ flex: 'none' }} />
                  <Skeleton width={92} height={20} style={{ flex: 'none' }} />
                  <Skeleton width={70} height={12} style={{ flex: 'none' }} />
                </div>
              ))}
            </div>
          ) : err ? (
            <EmptyState icon="alert" title="Could not load reports">{err}</EmptyState>
          ) : list.length === 0 ? (
            <EmptyState icon="chart" title="No reports yet">
              {q || cat !== 'all'
                ? 'No reports match your filters.'
                : 'Run an investigation in chat and generate an initiative — its report is created automatically.'}
            </EmptyState>
          ) : (
            <table className="tbl tbl--card">
              <thead>
                <tr>
                  <th>Report</th>
                  <th>Confidence</th>
                  <th>Owner</th>
                  <th>Generated</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {list.map((it) => {
                  const pct = it.confidence_pct || 0;
                  const owner = (it.owner && it.owner.name) || 'Unassigned';
                  const meta = it.report_meta || {};
                  const busy = rowRegen === it.id;
                  return (
                    <tr key={it.id} style={{ cursor: 'pointer' }} onClick={() => openReport(it)}>
                      <td>
                        <div className="row gap3">
                          <FileBadge ext="pdf" size={30} />
                          <div className="col">
                            <span className="strong" style={{ fontSize: 'var(--t-sm)' }}>{it.name}</span>
                            <span className="mono faint" style={{ fontSize: 'var(--t-micro)' }}>
                              {it.human_id} · {catLabel(it.category).toUpperCase()}
                              {meta.version ? ` · v${meta.version}` : ''}
                            </span>
                          </div>
                        </div>
                      </td>
                      <td>
                        <span className="ini-conf">
                          <span className={`ini-conf__n ${confCls(pct)}`}>{pct}</span>
                          <span className="faint mono" style={{ fontSize: 9 }}>%</span>
                        </span>
                      </td>
                      <td>
                        <span className="row gap2">
                          <RealAvatar id={it.owner?.avatar} seed={it.owner?.email || owner} size={22} rounded style={{ borderRadius: '50%' }} title={owner} />
                          <span style={{ fontSize: 'var(--t-xs)', color: 'var(--text-2, var(--ink-2))' }}>{owner.split(' ')[0]}</span>
                        </span>
                      </td>
                      <td className="mono faint" style={{ fontSize: 'var(--t-xs)' }}>
                        {it.has_report ? whenLabel(meta.regenerated_at || meta.generated_at) : 'On open'}
                        {it._fresh && <> <Chip mono accent style={{ fontSize: 9, padding: '1px 5px' }}>UPDATED</Chip></>}
                      </td>
                      <td className="td-right">
                        <div className="row gap1" style={{ justifyContent: 'flex-end' }}>
                          {canUpdate && (
                            <IconButton
                              variant="ghost" size="sm"
                              icon={busy ? <Spinner size={13} /> : 'refresh'}
                              title={busy ? 'Updating…' : 'Update from the latest data'}
                              disabled={busy}
                              onClick={(e) => { e.stopPropagation(); regenerate(it.id, false); }}
                            />
                          )}
                          <Button size="sm" icon="upload" onClick={(e) => { e.stopPropagation(); download(it); }}>Download</Button>
                          <IconButton
                            variant="ghost" size="sm" icon="dots"
                            onClick={(e) => { e.stopPropagation(); openMenu(e.currentTarget, rowMenu(it)); }}
                          />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </>
      )}

      {selected && (
        <div className="rpt-detail">
          <div className="row between gap2" style={{ marginBottom: 16, alignItems: 'center' }}>
            <div className="col" style={{ minWidth: 0 }}>
              <span className="mono faint" style={{ fontSize: 'var(--t-micro)' }}>{selected.human_id} · REPORT</span>
            </div>
            <div className="row gap1">
              {canUpdate && (
                <Button
                  variant="ghost" size="sm"
                  icon={regenBusy ? <Spinner size={13} /> : 'refresh'}
                  disabled={regenBusy}
                  onClick={() => regenerate(selected.id, true)}
                >
                  {regenBusy ? 'Updating…' : 'Update report'}
                </Button>
              )}
              <Button
                variant="accent" size="sm" icon="upload"
                disabled={dlBusy}
                onClick={() => download(selected)}
              >
                {dlBusy ? 'Rendering…' : 'Download PDF'}
              </Button>
            </div>
          </div>
          {reportLoading ? (
            <div className="row gap2" style={{ padding: 'var(--s-7) 0', justifyContent: 'center' }}>
              <Spinner size={18} /> <span className="muted">Assembling the report…</span>
            </div>
          ) : report ? (
            <ReportDocument report={report} />
          ) : (
            <EmptyState icon="chart" title="Report unavailable">Could not assemble this report.</EmptyState>
          )}
        </div>
      )}

    </div>
  );
}
