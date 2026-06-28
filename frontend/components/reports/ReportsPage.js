'use client';

import { useCallback, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { Avatar as RealAvatar } from '@/lib/avatars';
import { toast } from '@/lib/notify';
import { REPORTS, REPORT_AUTHORS, confClass } from '@/lib/reportsData';
import ReportsSubnav from './ReportsSubnav';
import reportFixture from '../../.report-fixture.json';
import './reports.css';

const ReportView = dynamic(() => import('@/components/report/ReportView'), { ssr: false });

function Icon({ id, size = 14, className = '' }) {
  return <svg className={`rp-ic ${className}`} width={size} height={size} aria-hidden="true"><use href={`#${id}`} /></svg>;
}

function FileBadge({ kind, size = 30 }) {
  return (
    <span className="rp-filebadge" style={{ width: size, height: size }} aria-hidden="true">
      <Icon id="i-file" size={size * 0.45} />
      <span className="rp-filebadge-ext">{kind}</span>
    </span>
  );
}

export default function ReportsPage() {
  const [filter, setFilter] = useState('all');
  const [selectedId, setSelectedId] = useState(null);
  const [rows, setRows] = useState(REPORTS);
  const [regenId, setRegenId] = useState(null);

  const list = useMemo(() => (
    filter === 'all' ? rows : rows.filter((r) => r.cat === filter)
  ), [filter, rows]);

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

  const onDownload = (r) => {
    toast(`Downloading ${r.title}.pdf`, { type: 'success' });
  };

  const onNew = () => toast('Generating a new cited report…', { type: 'success' });

  return (
    <div className="rp-page">
      <div className="rp-shell">
        <ReportsSubnav filter={filter} onFilter={setFilter} onNew={onNew} />

        <div className="rp-main">
          <header className="rp-head">
            <div className="rp-head-titles">
              <div className="rp-eyebrow">Synthesis</div>
              <h1 className="rp-title">Reports</h1>
              <div className="rp-sub">
                <span className="rp-sub-num">{rows.length}</span>
                <span>reports</span>
                <span className="rp-sub-sep">·</span>
                <span>cited &amp; downloadable</span>
              </div>
            </div>
            <button type="button" className="rp-btn rp-btn--accent" onClick={onNew}>
              <Icon id="i-spark" size={14} />
              New report
            </button>
          </header>

          <div className="rp-split">
            <div className="rp-listpane">
              <table className="rp-table">
                <thead>
                  <tr>
                    <th>Report</th>
                    <th>Confidence</th>
                    <th>Author</th>
                    <th>Generated</th>
                    <th className="rp-th-right">Size</th>
                    <th className="rp-th-actions" />
                  </tr>
                </thead>
                <tbody>
                  {list.map((r) => {
                    const author = REPORT_AUTHORS[r.by] || { name: r.by };
                    const busy = regenId === r.id;
                    return (
                      <tr
                        key={r.id}
                        className={`rp-row${selectedId === r.id ? ' rp-row--on' : ''}${busy ? ' rp-row--regen' : ''}`}
                        onClick={() => setSelectedId(r.id)}
                      >
                        <td>
                          <div className="rp-row-report">
                            <FileBadge kind={r.kind} />
                            <div className="rp-row-text">
                              <span className="rp-row-title">{r.title}</span>
                              <span className="rp-row-meta">{r.cat.toUpperCase()} · {r.kind.toUpperCase()}</span>
                            </div>
                          </div>
                        </td>
                        <td>
                          <span className="rp-conf">
                            <span className={`rp-conf-n ${confClass(r.conf)}`}>{r.conf.toFixed(1)}</span>
                            <span className="rp-conf-lbl">R/10</span>
                          </span>
                        </td>
                        <td>
                          <span className="rp-author">
                            <RealAvatar id={author.avatar} seed={author.name} size={22} rounded style={{ borderRadius: '50%' }} />
                            <span>{author.name.split(' ')[0]}</span>
                          </span>
                        </td>
                        <td className="rp-mono rp-muted">
                          {r.when}
                          {r.fresh && <span className="rp-chip">Updated</span>}
                        </td>
                        <td className="rp-th-right rp-mono rp-muted">{r.size}</td>
                        <td className="rp-actions">
                          <button
                            type="button"
                            className="rp-iconbtn"
                            title="Regenerate from latest data"
                            disabled={busy}
                            onClick={(e) => { e.stopPropagation(); regenerate(r.id); }}
                          >
                            <Icon id="i-refresh" size={13} className={busy ? 'rp-spin' : ''} />
                          </button>
                          <button
                            type="button"
                            className="rp-btn rp-btn--sm"
                            onClick={(e) => { e.stopPropagation(); onDownload(r); }}
                          >
                            <Icon id="i-upload" size={13} />
                            Download
                          </button>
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
                    <button type="button" className="rp-back" onClick={() => setSelectedId(null)}>
                      <Icon id="i-chev-left" size={14} />
                      All reports
                    </button>
                    <div className="rp-detail-meta">
                      <h2 className="rp-detail-title">{selected.title}</h2>
                      <div className="rp-detail-chips">
                        <span className="rp-chip rp-chip--mono">{selected.cat}</span>
                        <span className="rp-conf rp-conf--inline">
                          <span className={`rp-conf-n ${confClass(selected.conf)}`}>{selected.conf.toFixed(1)}</span>
                          <span className="rp-conf-lbl">confidence</span>
                        </span>
                      </div>
                    </div>
                    <div className="rp-detail-actions">
                      <button type="button" className="rp-iconbtn" title="Regenerate" onClick={() => regenerate(selected.id)}>
                        <Icon id="i-refresh" size={14} />
                      </button>
                      <button type="button" className="rp-btn rp-btn--sm" onClick={() => onDownload(selected)}>
                        <Icon id="i-upload" size={13} />
                        Download PDF
                      </button>
                    </div>
                  </div>
                  <div className="rp-report-wrap">
                    <ReportView report={reportFixture} leadWithProse={false} />
                  </div>
                </>
              ) : (
                <div className="rp-detail-empty">
                  <Icon id="i-chart" size={28} />
                  <div className="rp-detail-empty-title">Select a report</div>
                  <p>Open a cited synthesis from the list — or generate a new one from an investigation.</p>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
