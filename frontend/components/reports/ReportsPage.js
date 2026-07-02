'use client';
import { useCallback, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { toast } from '@/lib/notify';
import { REPORTS, REPORT_AUTHORS } from '@/lib/reportsData';
import ReportsSubnav from './ReportsSubnav';
import reportFixture from '../../.report-fixture.json';
import { Button, IconButton, FileBadge, Avatar, Chip, Spinner, EmptyState } from '@/components/atmos-ui';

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
    <div >
      <div >
        <ReportsSubnav filter={filter} onFilter={setFilter} onNew={onNew} />

        <div >
          <div >
            <div >
              <div >
                <div >SYNTHESIS</div>
                <h1>Reports</h1>
                <div >
                  <span >{rows.length}</span><span>reports</span><span>·</span><span>cited &amp; downloadable</span>
                </div>
              </div>
              <Button variant="accent" pill icon="spark" onClick={onNew}>New report</Button>
            </div>

            <div >
              <div >
                <table >
                  <thead>
                    <tr>
                      <th>Report</th><th>Confidence</th><th>Author</th><th>Generated</th>
                      <th >Size</th><th />
                    </tr>
                  </thead>
                  <tbody>
                    {list.map((r) => {
                      const author = REPORT_AUTHORS[r.by] || { name: r.by };
                      const busy = regenId === r.id;
                      return (
                        <tr
                          key={r.id}
                          
                          onClick={() => setSelectedId(r.id)}
                        >
                          <td>
                            <div >
                              <FileBadge ext={r.kind} size={30} />
                              <div >
                                <span  >{r.title}</span>
                                <span  >{r.cat.toUpperCase()} · {r.kind.toUpperCase()}</span>
                              </div>
                            </div>
                          </td>
                          <td>
                            <span >
                              <span >{r.conf.toFixed(1)}</span>
                              <span  >R/10</span>
                            </span>
                          </td>
                          <td>
                            <span >
                              <Avatar name={author.name} size="sm" />
                              <span >{author.name.split(' ')[0]}</span>
                            </span>
                          </td>
                          <td  >
                            {r.when}
                            {r.fresh && <Chip mono accent >UPDATED</Chip>}
                          </td>
                          <td >{r.size}</td>
                          <td >
                            <div  >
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

              <div >
                {selected ? (
                  <>
                    <div >
                      <Button variant="ghost" size="sm" icon="chevLeft" onClick={() => setSelectedId(null)}>All reports</Button>
                      <div >
                        <h2 >{selected.title}</h2>
                        <div  >
                          <Chip mono>{selected.cat}</Chip>
                          <span >
                            <span >{selected.conf.toFixed(1)}</span>
                            <span  >confidence</span>
                          </span>
                        </div>
                      </div>
                      <div >
                        <IconButton variant="ghost" size="sm" icon="refresh" title="Regenerate" onClick={() => regenerate(selected.id)} />
                        <Button size="sm" icon="upload" onClick={() => onDownload(selected)}>Download PDF</Button>
                      </div>
                    </div>
                    <div >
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
