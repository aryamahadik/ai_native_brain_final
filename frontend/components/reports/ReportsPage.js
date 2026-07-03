'use client';
import { useCallback, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { toast } from '@/lib/notify';
import { REPORTS, REPORT_AUTHORS, REPORT_TOPICS } from '@/lib/reportsData';
import ReportsSubnav from './ReportsSubnav';
import reportFixture from '../../.report-fixture.json';
import {
  Icon, Button, IconButton, FileBadge, Avatar, Chip, Spinner, EmptyState,
  Menu, Modal, Field, Label, Input, Select, useFileViewer,
} from '@/components/atmos-ui';

const ReportView = dynamic(() => import('@/components/report/ReportView'), { ssr: false });

// app3 confidence bands — ready ≥7, low <5
function confCls(c) { return c >= 7 ? 'ini-conf__n--ready' : c < 5 ? 'ini-conf__n--low' : ''; }

const REPORT_CATS = REPORT_TOPICS.filter((t) => t.id !== 'all').map((t) => ({ value: t.id, label: t.label }));
const AUTHOR_OPTIONS = Object.entries(REPORT_AUTHORS).map(([id, a]) => ({ value: id, label: a.name, avatar: a.name }));

export default function ReportsPage() {
  const openFile = useFileViewer();
  const [filter, setFilter] = useState('all');
  const [selectedId, setSelectedId] = useState(null);
  const [rows, setRows] = useState(REPORTS);
  const [regenId, setRegenId] = useState(null);
  const [q, setQ] = useState('');
  const [newOpen, setNewOpen] = useState(false);

  const [menuFor, setMenuFor] = useState(null);
  const menuAnchor = useRef(null);

  const list = useMemo(() => {
    const cat = filter === 'all' ? rows : rows.filter((r) => r.cat === filter);
    const needle = q.trim().toLowerCase();
    if (!needle) return cat;
    return cat.filter((r) => {
      const author = REPORT_AUTHORS[r.by]?.name || r.by;
      return `${r.title} ${r.cat} ${author}`.toLowerCase().indexOf(needle) > -1;
    });
  }, [filter, rows, q]);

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

  const openReport = (r) => {
    const author = REPORT_AUTHORS[r.by]?.name || r.by;
    openFile({ name: `${r.title}.pdf`, ext: r.kind, size: r.size, by: author });
  };

  const deleteReport = (id) => {
    const r = rows.find((x) => x.id === id);
    setRows((rs) => rs.filter((x) => x.id !== id));
    if (selectedId === id) setSelectedId(null);
    if (r) toast(`Deleted “${r.title}”`, { type: 'error' });
  };

  /* Synthesise a brand-new report from the modal and prepend it to the list. */
  const addReport = (title, cat, by) => {
    const id = 'r' + (Date.now() % 100000);
    const rec = { id, title, conf: 6.5, by, when: 'Just now', size: '—', kind: 'pdf', cat, fresh: true };
    setRows((rs) => [rec, ...rs]);
    setNewOpen(false);
    toast(`Synthesising “${title}”…`, { type: 'success' });
  };

  const onNew = () => setNewOpen(true);

  const rowMenu = (id) => {
    const r = rows.find((x) => x.id === id);
    if (!r) return [];
    return [
      { label: 'Open', icon: 'eye', onClick: () => openReport(r) },
      { label: 'Download PDF', icon: 'upload', onClick: () => onDownload(r) },
      { label: 'Regenerate from latest', icon: 'refresh', onClick: () => regenerate(r.id) },
      { sep: true, label: '' },
      { label: 'Delete', icon: 'trash', danger: true, onClick: () => deleteReport(r.id) },
    ];
  };

  return (
    <div className="view">
      <div className="row" style={{ alignItems: 'stretch', minHeight: '100%' }}>
        <ReportsSubnav filter={filter} onFilter={setFilter} onNew={onNew} />

        <div className="view__pad view__pad--wide grow">
          <div className="phead">
            <div className="phead__title">
              <div className="eyebrow">SYNTHESIS</div>
              <h1>Reports</h1>
              <div className="phead__sub">
                <span className="num">{rows.length}</span>
                <span>reports</span>
                <span>·</span>
                <span>cited &amp; downloadable</span>
              </div>
            </div>
            <Button variant="accent" pill icon="spark" onClick={onNew}>New report</Button>
          </div>

          <div className="search" style={{ width: 300, marginBottom: 12 }}>
            <Icon name="search" size={14} />
            <input
              className="input"
              placeholder="Search reports…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>

          <div className="row gap4" style={{ alignItems: 'flex-start' }}>
            <div className="grow" style={{ minWidth: 0 }}>
              {list.length === 0 ? (
                <EmptyState icon="chart" title="No reports found">
                  {q ? <>No reports match “{q}”.</> : 'Nothing in this topic yet — generate a new one from an investigation.'}
                </EmptyState>
              ) : (
                <table className="tbl tbl--card">
                  <thead>
                    <tr>
                      <th>Report</th>
                      <th>Confidence</th>
                      <th>Author</th>
                      <th>Generated</th>
                      <th className="td-right">Size</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.map((r) => {
                      const author = REPORT_AUTHORS[r.by] || { name: r.by };
                      const busy = regenId === r.id;
                      return (
                        <tr
                          key={r.id}
                          className={selectedId === r.id ? 'tbl__row--active' : ''}
                          style={{ cursor: 'pointer' }}
                          onClick={() => setSelectedId(r.id)}
                        >
                          <td>
                            <div className="row gap3">
                              <FileBadge ext={r.kind} size={30} />
                              <div className="col">
                                <span className="strong" style={{ fontSize: 'var(--t-sm)' }}>{r.title}</span>
                                <span className="mono faint" style={{ fontSize: 'var(--t-micro)' }}>
                                  {r.cat.toUpperCase()} · {r.kind.toUpperCase()}
                                </span>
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
                            {r.fresh && (
                              <> <Chip mono accent style={{ fontSize: 9, padding: '1px 5px' }}>UPDATED</Chip></>
                            )}
                          </td>
                          <td className="td-right td-num muted">{r.size}</td>
                          <td className="td-right">
                            <div className="row gap1" style={{ justifyContent: 'flex-end' }}>
                              <IconButton
                                variant="ghost" size="sm"
                                icon={busy ? <Spinner size={13} /> : 'refresh'}
                                title={busy ? 'Regenerating…' : 'Regenerate from latest data'}
                                disabled={busy}
                                onClick={(e) => { e.stopPropagation(); regenerate(r.id); }}
                              />
                              <Button size="sm" icon="upload" onClick={(e) => { e.stopPropagation(); onDownload(r); }}>Download</Button>
                              <IconButton
                                variant="ghost" size="sm"
                                icon="dots"
                                ref={menuFor === r.id ? menuAnchor : undefined}
                                onClick={(e) => { e.stopPropagation(); menuAnchor.current = e.currentTarget; setMenuFor(r.id); }}
                              />
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>

            {selected && (
              <div className="drail" style={{ width: 420, flex: '0 0 420px' }}>
                <div className="drail__card">
                  <div className="row between gap2" style={{ marginBottom: 12 }}>
                    <Button variant="ghost" size="sm" icon="chevLeft" onClick={() => setSelectedId(null)}>All reports</Button>
                    <div className="row gap1">
                      <IconButton variant="ghost" size="sm" icon="refresh" title="Regenerate" onClick={() => regenerate(selected.id)} />
                      <Button size="sm" icon="upload" onClick={() => onDownload(selected)}>Download PDF</Button>
                    </div>
                  </div>
                  <h2 className="h3" style={{ marginBottom: 6 }}>{selected.title}</h2>
                  <div className="row gap2" style={{ marginBottom: 16 }}>
                    <Chip mono>{selected.cat}</Chip>
                    <span className="ini-conf">
                      <span className={`ini-conf__n ${confCls(selected.conf)}`}>{selected.conf.toFixed(1)}</span>
                      <span className="faint mono" style={{ fontSize: 9 }}>confidence</span>
                    </span>
                  </div>
                  <div className="hairline" style={{ margin: '0 0 16px' }} />
                  <ReportView report={reportFixture} leadWithProse={false} />
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {menuFor && (
        <Menu
          anchorRect={menuAnchor.current ? menuAnchor.current.getBoundingClientRect() : null}
          items={rowMenu(menuFor)}
          close={() => setMenuFor(null)}
        />
      )}

      <NewReportModal
        open={newOpen}
        onClose={() => setNewOpen(false)}
        onCreate={addReport}
      />
    </div>
  );
}

/* NEW REPORT — a real create modal (name, topic, author) that synthesises a fresh
   cited report and prepends it into the list, wired to ReportsPage's addReport(). */
function NewReportModal({ open, onClose, onCreate }) {
  const [title, setTitle] = useState('');
  const [cat, setCat] = useState('reliability');
  const [by, setBy] = useState(Object.keys(REPORT_AUTHORS)[0] || 'al');

  if (!open) return null;

  const submit = () => {
    onCreate(title.trim() || 'Untitled report', cat, by);
    setTitle('');
    setCat('reliability');
    setBy(Object.keys(REPORT_AUTHORS)[0] || 'al');
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      eyebrow="SYNTHESIS"
      title="New report"
      footer={
        <>
          <Button pill onClick={onClose}>Cancel</Button>
          <Button variant="accent" pill onClick={submit}>
            <Icon name="spark" size={14} />Synthesise report
          </Button>
        </>
      }
    >
      <div className="col gap4">
        <Field>
          <Label>Report title</Label>
          <Input placeholder="e.g. Q4 checkout reliability review" value={title} onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <div className="row gap3">
          <Field className="grow">
            <Label>Topic</Label>
            <Select value={cat} onChange={setCat} options={REPORT_CATS} />
          </Field>
          <Field className="grow">
            <Label>Author</Label>
            <Select value={by} onChange={setBy} placeholder="Author" options={AUTHOR_OPTIONS} />
          </Field>
        </div>
      </div>
    </Modal>
  );
}
