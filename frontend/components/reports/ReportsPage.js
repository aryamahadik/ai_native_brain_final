'use client';
// Reports — re-skinned onto atmos-ui (Path A: data/state/handlers UNCHANGED, only
// presentation swapped). Adopts app3's Reports design language: `.phead` header,
// `.tbl` table, FileBadge, `.ini-conf` confidence, Avatar, Chip, atmos buttons; the
// product's richer two-pane inline ReportView detail is preserved. Scoped under
// `.atmos-ui` (structural layout containers kept in reports.css).
import { useCallback, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { toast } from '@/lib/notify';
import { REPORTS, REPORT_AUTHORS } from '@/lib/reportsData';
import ReportsSubnav from './ReportsSubnav';
import reportFixture from '../../.report-fixture.json';
import { Button, IconButton, FileBadge, Avatar, Chip, Spinner, EmptyState } from '@/components/atmos-ui';
import './reports.css';

const ReportView = dynamic(() => import('@/components/report/ReportView'), { ssr: false });

// app3 confidence bands — ready ≥7, low <5
function confCls(c) { return c >= 7 ? 'ini-conf__n--ready' : c < 5 ? 'ini-conf__n--low' : ''; }

export default function ReportsPage() {
  const [filter, setFilter] = useState('all');
  const [selectedId, setSelectedId] = useState(null);
  const [rows, setRows] = useState(REPORTS);
  const [regenId, setRegenId] = useState(null);

  const list = useMemo(() => (filter === 'all' ? rows : rows.filter((r) => r.cat === filter)), [filter, rows]);
  const selected = selectedId ? rows.find((r) => r.id === selectedId) : null;

  const regenerate = useCallback((id) => {
    const r = rows.find((x) => x.id === id);
    if (!r || regenId) return;
    setRegenId(id);
    toast(`Regenerating “${r.title}” against latest data…`);
    setTimeout(() => {
      setRows((prev) => prev.map((row) => {
        if (row.id !== id) return row;
        const conf = Math.min(9.8, Math.round((row.conf + (9 - row.conf) * 0.35) * 10) / 10);
        toast(`“${r.title}” regenerated · confidence ${conf.toFixed(1)}/10`, { type: 'success' });
        return { ...row, conf, when: 'Just now', fresh: true };
      }));
      setRegenId(null);
    }, 1300);
  }, [rows, regenId]);

  const onDownload = (r) => toast(`Downloading ${r.title}.pdf`, { type: 'success' });
  const onNew = () => toast('Generating a new cited report…', { type: 'success' });

  return (
    <div className="atmos-ui rp-page">
      <div className="rp-shell">
        <ReportsSubnav filter={filter} onFilter={setFilter} onNew={onNew} />

        <div className="rp-main">
          <div className="view__pad view__pad--wide">
            <div className="phead">
              <div className="phead__title">
                <div className="eyebrow">SYNTHESIS</div>
                <h1>Reports</h1>
                <div className="phead__sub">
                  <span className="num">{rows.length}</span><span>reports</span><span>·</span><span>cited &amp; downloadable</span>
                </div>
              </div>
              <Button variant="accent" pill icon="spark" onClick={onNew}>New report</Button>
            </div>

            <div className="rp-split">
              <div className="rp-listpane">
                <table className="tbl tbl--card">
                  <thead>
                    <tr>
                      <th>Report</th><th>Confidence</th><th>Author</th><th>Generated</th>
                      <th className="td-right">Size</th><th />
                    </tr>
                  </thead>
                  <tbody>
                    {list.map((r) => {
                      const author = REPORT_AUTHORS[r.by] || { name: r.by };
                      const busy = regenId === r.id;
                      return (
                        <tr
                          key={r.id}
                          style={{ cursor: 'pointer', opacity: busy ? 0.55 : 1, background: selectedId === r.id ? 'var(--fill-2)' : undefined }}
                          onClick={() => setSelectedId(r.id)}
                        >
                          <td>
                            <div className="row gap3">
                              <FileBadge ext={r.kind} size={30} />
                              <div className="col">
                                <span className="strong" style={{ fontSize: 'var(--t-sm)' }}>{r.title}</span>
                                <span className="mono faint" style={{ fontSize: 'var(--t-micro)' }}>{r.cat.toUpperCase()} · {r.kind.toUpperCase()}</span>
                              </div>
                            </div>
                          </td>
                          <td>
                            <span className="ini-conf">
                              <span className={`ini-conf__n ${confCls(r.conf)}`}>{r.conf.toFixed(1)}</span>
                              <span className="faint mono" style={{ fontSize: 9 }}>R/10</span>
                            </span>
                          </td>
                          <td>
                            <span className="row gap2">
                              <Avatar name={author.name} size="sm" />
                              <span style={{ fontSize: 'var(--t-xs)', color: 'var(--text-2)' }}>{author.name.split(' ')[0]}</span>
                            </span>
                          </td>
                          <td className="mono faint" style={{ fontSize: 'var(--t-xs)' }}>
                            {r.when}
                            {r.fresh && <Chip mono accent style={{ fontSize: 9, padding: '1px 5px', marginLeft: 6 }}>UPDATED</Chip>}
                          </td>
                          <td className="td-right td-num muted">{r.size}</td>
                          <td className="td-right">
                            <div className="row gap1" style={{ justifyContent: 'flex-end' }}>
                              <IconButton
                                variant="ghost" size="sm"
                                icon={busy ? <Spinner size={13} /> : 'refresh'}
                                title="Regenerate from latest data"
                                disabled={busy}
                                onClick={(e) => { e.stopPropagation(); regenerate(r.id); }}
                              />
                              <Button size="sm" icon="upload" onClick={(e) => { e.stopPropagation(); onDownload(r); }}>Download</Button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="rp-detailpane">
                {selected ? (
                  <>
                    <div className="rp-detail-head">
                      <Button variant="ghost" size="sm" icon="chevLeft" onClick={() => setSelectedId(null)}>All reports</Button>
                      <div className="rp-detail-meta">
                        <h2 style={{ fontSize: 'var(--t-h3)' }}>{selected.title}</h2>
                        <div className="row gap2" style={{ marginTop: 6 }}>
                          <Chip mono>{selected.cat}</Chip>
                          <span className="ini-conf">
                            <span className={`ini-conf__n ${confCls(selected.conf)}`}>{selected.conf.toFixed(1)}</span>
                            <span className="faint mono" style={{ fontSize: 9 }}>confidence</span>
                          </span>
                        </div>
                      </div>
                      <div className="row gap1">
                        <IconButton variant="ghost" size="sm" icon="refresh" title="Regenerate" onClick={() => regenerate(selected.id)} />
                        <Button size="sm" icon="upload" onClick={() => onDownload(selected)}>Download PDF</Button>
                      </div>
                    </div>
                    <div className="rp-report-wrap">
                      <ReportView report={reportFixture} leadWithProse={false} />
                    </div>
                  </>
                ) : (
                  <EmptyState icon="chart" title="Select a report">
                    Open a cited synthesis from the list — or generate a new one from an investigation.
                  </EmptyState>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
