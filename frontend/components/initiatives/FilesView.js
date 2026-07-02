'use client';

/*
  Initiative → Files. Attach a file regarding the investigation that created this initiative. The whole
  file is read (PP-OCRv5 / Kreuzberg) on the server, stored as a NOTION-LIKE PAGE (blocks, no raw bytes),
  and an LLM judges whether it brings FRESH evidence — if so it UPDATES this initiative (confidence,
  problem statement, a recorded insight). This view: an upload zone, the file list as cards, and a
  Notion-style page reader per file. OUR theme (design-system tokens, iv-fz-* classes).
*/

import { useState, useEffect, useCallback, useRef } from 'react';
import {
  getInitiativeFiles, getInitiativeFile, uploadInitiativeFile, deleteInitiativeFile,
} from '@/lib/initiativesApi';
import { fileKind, shortFileName } from '@/lib/chatFiles';
import { confirmDialog, toast } from '@/lib/notify';
import './files.css';

// ── inline icons (stroke, currentColor) ──
const G = {
  upload: <path d="M12 16V5M7 10l5-5 5 5M5 19h14" strokeLinecap="round" strokeLinejoin="round" />,
  doc: <path d="M7 3h7l5 5v13H7zM14 3v5h5" strokeLinecap="round" strokeLinejoin="round" />,
  spark: <path d="M12 3l1.7 5.3L19 10l-5.3 1.7L12 17l-1.7-5.3L5 10l5.3-1.7z" strokeLinejoin="round" />,
  arrowUp: <path d="M12 19V5M6 11l6-6 6 6" strokeLinecap="round" strokeLinejoin="round" />,
  arrowDn: <path d="M12 5v14M6 13l6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />,
  arrowR: <path d="M5 12h14M13 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />,
  back: <path d="M15 18l-6-6 6-6" strokeLinecap="round" strokeLinejoin="round" />,
  trash: <path d="M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13" strokeLinecap="round" strokeLinejoin="round" />,
  check: <path d="M5 12.5l4.2 4.2L19 6.5" strokeLinecap="round" strokeLinejoin="round" />,
  x: <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />,
  dot: <circle cx="12" cy="12" r="3.2" />,
};
function Ic({ k, size = 16, fill = false }) {
  return (
    <svg className="iv-fz-ic" viewBox="0 0 24 24" width={size} height={size} fill={fill ? 'currentColor' : 'none'}
      stroke={fill ? 'none' : 'currentColor'} strokeWidth="1.7" aria-hidden="true">{G[k] || G.dot}</svg>
  );
}

const KIND_COLOR = { code: '#3b7dd8', doc: '#c0492b', sheet: '#2f9e6b', text: '#7a5bd8', image: '#b8862f', archive: '#8a8478', default: '#5c6b8c' };
const ENGINE_LABEL = { ppocrv5: 'PP-OCRv5', kreuzberg: 'Kreuzberg', text: 'text' };

function fmtBytes(n) {
  n = Number(n) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
function fmtDate(s) {
  if (!s) return '';
  const d = new Date(s.replace(' ', 'T'));
  if (isNaN(d)) return s;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ' · ' +
    d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

// ── inline markdown → react nodes (**bold**, *italic*, `code`) ──
function inline(text) {
  const t = String(text == null ? '' : text);
  const parts = [];
  const re = /(\*\*([^*]+)\*\*|`([^`]+)`|\*([^*]+)\*)/g;
  let last = 0, m, i = 0;
  while ((m = re.exec(t))) {
    if (m.index > last) parts.push(t.slice(last, m.index));
    if (m[2] != null) parts.push(<strong key={i++}>{m[2]}</strong>);
    else if (m[3] != null) parts.push(<code key={i++} className="iv-fz-ic-code">{m[3]}</code>);
    else if (m[4] != null) parts.push(<em key={i++}>{m[4]}</em>);
    last = m.index + m[0].length;
  }
  if (last < t.length) parts.push(t.slice(last));
  return parts;
}

// ── Notion block renderer (groups consecutive list items) ──
function Blocks({ blocks }) {
  const out = [];
  let i = 0;
  const arr = blocks || [];
  while (i < arr.length) {
    const b = arr[i];
    const t = b?.type;
    if (t === 'bulleted_list_item' || t === 'numbered_list_item') {
      const ordered = t === 'numbered_list_item';
      const items = [];
      while (i < arr.length && arr[i].type === t) { items.push(arr[i].text); i++; }
      const Tag = ordered ? 'ol' : 'ul';
      out.push(<Tag key={`l${i}`} className="iv-fz-list">{items.map((x, j) => <li key={j}>{inline(x)}</li>)}</Tag>);
      continue;
    }
    if (t === 'heading_1') out.push(<h2 key={i} className="iv-fz-h1">{inline(b.text)}</h2>);
    else if (t === 'heading_2') out.push(<h3 key={i} className="iv-fz-h2">{inline(b.text)}</h3>);
    else if (t === 'heading_3') out.push(<h4 key={i} className="iv-fz-h3">{inline(b.text)}</h4>);
    else if (t === 'quote') out.push(<blockquote key={i} className="iv-fz-quote">{inline(b.text)}</blockquote>);
    else if (t === 'code') out.push(<pre key={i} className="iv-fz-code"><code>{b.text}</code></pre>);
    else if (t === 'divider') out.push(<hr key={i} className="iv-fz-hr" />);
    else if (t === 'table') {
      out.push(
        <div key={i} className="iv-fz-tablewrap">
          <table className="iv-fz-table">
            {b.header?.length > 0 && <thead><tr>{b.header.map((h, j) => <th key={j}>{inline(h)}</th>)}</tr></thead>}
            <tbody>{(b.rows || []).map((r, ri) => <tr key={ri}>{r.map((c, ci) => <td key={ci}>{inline(c)}</td>)}</tr>)}</tbody>
          </table>
        </div>);
    } else out.push(<p key={i} className="iv-fz-p">{inline(b.text)}</p>);
    i++;
  }
  return <div className="iv-fz-page-body">{out}</div>;
}

function FreshBadge({ freshness, applied, compact }) {
  if (applied?.updated) {
    return <span className="iv-fzr-tag iv-fzr-tag--up"><Ic k="arrowUp" size={11} /> Updated initiative</span>;
  }
  if (freshness?.relevant === false) return <span className="iv-fzr-tag iv-fzr-tag--muted">Not relevant</span>;
  if (freshness?.fresh) return <span className="iv-fzr-tag iv-fzr-tag--fresh"><Ic k="spark" size={11} /> Fresh evidence</span>;
  if (freshness?.relevant) return <span className="iv-fzr-tag iv-fzr-tag--ok">Relevant</span>;
  return compact ? null : <span className="iv-fzr-tag iv-fzr-tag--muted">Filed</span>;
}

function NotionPage({ iid, file, onBack, onDelete }) {
  const [full, setFull] = useState(file.blocks ? file : null);
  useEffect(() => {
    let live = true;
    if (!file.blocks) getInitiativeFile(iid, file.id).then((f) => { if (live) setFull(f); }).catch(() => { if (live) setFull({ ...file, blocks: [] }); });
    return () => { live = false; };
  }, [iid, file]);
  const k = fileKind(full?.name || file.name);
  const eng = ENGINE_LABEL[(full || file).engine] || (full || file).engine;
  const ap = (full || file).applied || {};
  const fr = (full || file).freshness || {};
  return (
    <div className="iv-fz-page">
      <div className="iv-fz-page-top">
        <button className="iv-fz-back" onClick={onBack}><Ic k="back" size={15} /> All files</button>
        <button className="iv-fz-del" onClick={() => onDelete(file)}>
          <Ic k="trash" size={14} /> Delete
        </button>
      </div>
      <header className="iv-fz-page-head">
        <span className="iv-fz-badge" style={{ color: KIND_COLOR[k.category], borderColor: `${KIND_COLOR[k.category]}55`, background: `${KIND_COLOR[k.category]}12` }}>{k.label}</span>
        <h1 className="iv-fz-page-title">{full?.name || file.name}</h1>
        <div className="iv-fz-page-meta">
          {fmtDate((full || file).created_at)} · {fmtBytes((full || file).size_bytes)} · {(full || file).chars?.toLocaleString()} chars · read by {eng}
        </div>
      </header>
      {(ap.updated || fr.summary) && (
        <div className={`iv-fz-verdict${ap.updated ? ' up' : ''}`}>
          <Ic k={ap.updated ? 'arrowUp' : 'spark'} size={14} />
          <div>
            <b>{ap.updated ? 'This file updated the initiative' : (fr.relevant ? 'Relevant to this initiative' : 'Filed for reference')}</b>
            {(ap.summary || fr.summary) && <p>{ap.summary || fr.summary}</p>}
            {ap.updated && <ChangeList changes={ap.changes} reason={ap.confidence_reason} />}
          </div>
        </div>
      )}
      {full ? <Blocks blocks={full.blocks} /> : <div className="iv-fz-page-skel">{[...Array(5)].map((_, i) => <div key={i} />)}</div>}
    </div>
  );
}

function ChangeList({ changes, reason }) {
  if (!changes?.length) return null;
  return (
    <ul className="iv-fzr-changes">
      {changes.map((c, i) => {
        if (c.field === 'confidence') return <li key={i}>Confidence {c.from}% → <b>{c.to}%</b>{reason ? ` — ${reason}` : ''}</li>;
        if (c.field === 'problem_statement') return <li key={i}>Problem statement refined</li>;
        if (c.field === 'insight') return <li key={i}>Insight recorded: “{c.to}”</li>;
        return <li key={i}>{c.field} updated</li>;
      })}
    </ul>
  );
}

function FileCard({ f, onOpen, onDelete }) {
  const k = fileKind(f.name);
  return (
    // a div (not <button>) so the nested delete control is valid interactive content
    <div className="iv-fzr-row" role="button" tabIndex={0} onClick={() => onOpen(f)}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(f); } }}>
      <span className="iv-fzr-row-l">
        <span className="iv-fzr-badge" style={{ color: KIND_COLOR[k.category], borderColor: `${KIND_COLOR[k.category]}55`, background: `${KIND_COLOR[k.category]}12` }}>{k.label}</span>
        <span className="iv-fzr-meta">
          <span className="iv-fzr-name">{shortFileName(f.name, 46)}</span>
          <span className="iv-fzr-sub">{k.label} · {fmtBytes(f.size_bytes)} · {ENGINE_LABEL[f.engine] || f.engine}</span>
        </span>
      </span>
      <span className="iv-fzr-right">
        <FreshBadge freshness={f.freshness} applied={f.applied} compact />
        <button type="button" className="btn btn--icon btn--ghost btn--sm iv-fzr-del"
          onClick={(e) => { e.stopPropagation(); onDelete(f); }} title="Delete" aria-label="Delete file">
          <Ic k="trash" size={14} />
        </button>
        <span className="iv-fzr-arrow"><Ic k="arrowR" size={15} /></span>
      </span>
    </div>
  );
}

function UpdateNotice({ applied, fileName, onDismiss }) {
  if (!applied) return null;
  return (
    <div className={`iv-fzr-notice${applied.updated ? ' up' : ''}`} role="status">
      <Ic k={applied.updated ? 'arrowUp' : 'spark'} size={16} />
      <div className="iv-fzr-notice-body">
        <b>{applied.updated ? `“${fileName}” updated this initiative` : `“${fileName}” added — no change needed`}</b>
        {applied.summary && <p>{applied.summary}</p>}
        {applied.updated && <ChangeList changes={applied.changes} reason={applied.confidence_reason} />}
      </div>
      <button className="iv-fzr-notice-x" onClick={onDismiss} aria-label="Dismiss"><Ic k="x" size={14} /></button>
    </div>
  );
}

export default function FilesView({ iid, onInitiativeUpdated }) {
  const [files, setFiles] = useState(null);   // null = loading
  const [err, setErr] = useState(null);
  const [open, setOpen] = useState(null);     // a file → its Notion page
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [drag, setDrag] = useState(false);
  const [notice, setNotice] = useState(null); // { applied, fileName }
  const inputRef = useRef(null);

  const load = useCallback(() => {
    let live = true;
    setFiles(null); setErr(null);
    getInitiativeFiles(iid).then((f) => { if (live) setFiles(f || []); }).catch((e) => { if (live) setErr(e.message || 'Could not load files'); });
    return () => { live = false; };
  }, [iid]);
  useEffect(() => load(), [load]);

  const handleFiles = async (list) => {
    const picked = Array.from(list || []).slice(0, 5);
    for (const file of picked) {
      setBusy(true);
      setProgress(`Reading “${file.name}” & checking it against the investigation…`);
      try {
        const r = await uploadInitiativeFile(iid, file);
        setFiles((prev) => [r.file, ...(prev || [])]);
        setNotice({ applied: r.applied, fileName: r.file?.name || file.name });
        if (r.applied?.updated && r.initiative) onInitiativeUpdated?.(r.initiative);
      } catch (e) {
        setErr(e.message || `Could not attach “${file.name}”`);
      } finally {
        setBusy(false);
        setProgress('');
      }
    }
    if (inputRef.current) inputRef.current.value = '';
  };

  const onDelete = async (f) => {
    const ok = await confirmDialog(`Delete “${f.name}”? This removes the file from this initiative.`,
      { title: 'Delete file', confirmLabel: 'Delete' });
    if (!ok) return;
    setFiles((prev) => (prev || []).filter((x) => x.id !== f.id));
    if (open?.id === f.id) setOpen(null);
    try { await deleteInitiativeFile(iid, f.id); toast('File deleted'); }
    catch (e) { toast(e?.message || 'Could not delete the file', { type: 'error' }); load(); }
  };

  if (open) return <div className="iv-files"><NotionPage iid={iid} file={open} onBack={() => setOpen(null)} onDelete={onDelete} /></div>;

  const fileCount = files?.length || 0;
  const totalBytes = (files || []).reduce((sum, f) => sum + (Number(f.size_bytes) || 0), 0);

  return (
    <div className="iv-files">
      <div className="iv-block-head iv-fzr-head">
        <h3>Files</h3>
        <span className="iv-tab-count">{fileCount}</span>
      </div>

      <div className="iv-dgrid">
        <div className="col">
          <UpdateNotice applied={notice?.applied} fileName={notice?.fileName} onDismiss={() => setNotice(null)} />

          <div className={`iv-card iv-card--frame iv-fzr-drop${drag ? ' over' : ''}`}
            onClick={() => inputRef.current?.click()}
            onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => { e.preventDefault(); setDrag(false); handleFiles(e.dataTransfer.files); }}>
            <div className="iv-fzr-drop-ic"><Ic k="upload" size={20} /></div>
            <div className="iv-fzr-drop-title">Drop files or click to upload</div>
            <p className="iv-fzr-drop-sub">Read via PP-OCRv5 · judged as fresh evidence against open hypotheses</p>
            <input ref={inputRef} type="file" multiple hidden onChange={(e) => handleFiles(e.target.files)} />
          </div>

          {busy && (
            <div className="iv-fzr-proc"><span className="iv-fzr-spin" /> {progress || 'Processing…'}</div>
          )}
          {err && <div className="iv-fzr-err" role="alert">{err} <button onClick={() => setErr(null)}>dismiss</button></div>}

          {files === null ? (
            <div className="iv-fzr-rows">{[...Array(2)].map((_, i) => <div key={i} className="iv-fzr-skel-row" />)}</div>
          ) : files.length === 0 ? (
            !busy && (
              <div className="iv-fzr-empty">
                <div className="iv-fzr-empty-ic"><Ic k="doc" size={20} /></div>
                <div className="iv-fzr-empty-title">No files yet</div>
                <p>Attach a report, screenshot, spreadsheet or doc related to this investigation. Each becomes a readable page, and fresh findings update the initiative automatically.</p>
              </div>
            )
          ) : (
            <div className="iv-fzr-rows">
              {files.map((f) => <FileCard key={f.id} f={f} onOpen={setOpen} onDelete={onDelete} />)}
            </div>
          )}
        </div>

        <div className="iv-drail">
          <div className="iv-drail-card">
            <div className="iv-drail-sec">
              <span className="iv-eyebrow">Storage</span>
              <div className="iv-statgrid">
                <div>
                  <div className="iv-metric-l">Files</div>
                  <div className="iv-metric-v">{fileCount}</div>
                </div>
                <div>
                  <div className="iv-metric-l">Size</div>
                  <div className="iv-metric-v">{fmtBytes(totalBytes)}</div>
                </div>
              </div>
            </div>
            <div className="iv-drail-sec">
              <span className="iv-eyebrow">Evidence status</span>
              <div className="iv-fzr-evidence">
                <span className="iv-dot iv-dot--success" />
                <span>All files OCR-read &amp; judged against open hypotheses</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
