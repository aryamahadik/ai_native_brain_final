'use client';

/*
  Initiative → Files. Attach a file regarding the investigation that created this initiative. The whole
  file is read (PP-OCRv5 / Kreuzberg) on the server, stored as a NOTION-LIKE PAGE (blocks, no raw bytes),
  and an LLM judges whether it brings FRESH evidence — if so it UPDATES this initiative (confidence,
  problem statement, a recorded insight). This view: the file list as cards + a Notion-style page reader
  per file. Upload = the header button; dropping a file anywhere over the section also uploads (the
  standalone dashed dropzone and the Storage/Evidence-status rail were removed on request).
*/

import { useState, useEffect, useCallback, useRef } from 'react';
import {
  getInitiativeFiles, getInitiativeFile, uploadInitiativeFile, deleteInitiativeFile,
} from '@/lib/initiativesApi';
import { fileKind, shortFileName } from '@/lib/chatFiles';
import { confirmDialog, toast } from '@/lib/notify';
import {
  Button, IconButton, Chip, Icon, Spinner, EmptyState,
} from '@/components/atmos-ui';
import FileThumb from '@/components/common/FileThumb';
import { toFileItem } from '@/components/common/fileRecord';

const xs = { fontSize: 'var(--t-xs)' };
// Keys must match what chat_files.py actually emits, or the raw engine string renders instead of
// the label. The complete set it can assign is ppocr / pypdf / markitdown / kreuzberg / text
// (grep `engine, mime =` there). Kept identical to components/assistant-ui/side-panel.tsx —
// these two have already drifted twice ('ppocrv5' here never matched anything).
const ENGINE_LABEL = {
  ppocr: 'PP-OCRv6 medium (OCR)',
  pypdf: 'pypdf (PDF text layer)',
  markitdown: 'MarkItDown',
  kreuzberg: 'Kreuzberg',
  text: 'read as text',
};

/* An initiative file is stored as a Notion-like PAGE — the raw bytes are never written
   (initiatives/files.py), so there is nothing to rasterize and /thumbnail can only 404.
   Its REAL content is the extracted text: the `excerpt` on the list shape, the full
   `blocks[]` once the page is loaded. That text IS the thumbnail (FileThumb's paper sheet). */
function fileThumbItem(f) {
  const text = f.excerpt || (f.blocks || []).map((b) => b.text || '').filter(Boolean).join('\n');
  return toFileItem(f, { has_content: false, preview: text });
}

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
    else if (m[3] != null) parts.push(<code key={i++} className="mono">{m[3]}</code>);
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
      out.push(<Tag key={`l${i}`} style={{ paddingLeft: 20, fontSize: 'var(--t-sm)' }}>{items.map((x, j) => <li key={j}>{inline(x)}</li>)}</Tag>);
      continue;
    }
    if (t === 'heading_1') out.push(<h2 key={i} style={{ marginTop: 18 }}>{inline(b.text)}</h2>);
    else if (t === 'heading_2') out.push(<h3 key={i} style={{ marginTop: 16 }}>{inline(b.text)}</h3>);
    else if (t === 'heading_3') out.push(<h4 key={i} style={{ marginTop: 14 }}>{inline(b.text)}</h4>);
    else if (t === 'quote') out.push(<blockquote key={i} style={{ borderLeft: '2px solid var(--hairline)', paddingLeft: 12, color: 'var(--text-2)' }}>{inline(b.text)}</blockquote>);
    else if (t === 'code') out.push(<pre key={i} className="mono" style={{ background: 'var(--bg-elev)', padding: 10, borderRadius: 6, overflowX: 'auto' }}><code>{b.text}</code></pre>);
    else if (t === 'divider') out.push(<hr key={i} style={{ border: 0, borderTop: '1px solid var(--hairline)', margin: '14px 0' }} />);
    else if (t === 'table') {
      out.push(
        <div key={i} style={{ overflowX: 'auto', margin: '10px 0' }}>
          <table className="tbl">
            {b.header?.length > 0 && <thead><tr>{b.header.map((h, j) => <th key={j}>{inline(h)}</th>)}</tr></thead>}
            <tbody>{(b.rows || []).map((r, ri) => <tr key={ri}>{r.map((c, ci) => <td key={ci}>{inline(c)}</td>)}</tr>)}</tbody>
          </table>
        </div>);
    } else out.push(<p key={i} style={{ fontSize: 'var(--t-sm)' }}>{inline(b.text)}</p>);
    i++;
  }
  return <div className="col gap1">{out}</div>;
}

function FreshBadge({ freshness, applied, compact }) {
  if (applied?.updated) {
    return <Chip mono accent><Icon name="arrowUp" size={11} /> Updated initiative</Chip>;
  }
  if (freshness?.relevant === false) return <Chip mono>Not relevant</Chip>;
  if (freshness?.fresh) return <Chip mono accent><Icon name="ai" size={11} /> Fresh evidence</Chip>;
  if (freshness?.relevant) return <Chip mono>Relevant</Chip>;
  return compact ? null : <Chip mono>Filed</Chip>;
}

function NotionPage({ iid, file, onDelete }) {
  const [full, setFull] = useState(file.blocks ? file : null);
  useEffect(() => {
    let live = true;
    if (!file.blocks) getInitiativeFile(iid, file.id).then((f) => { if (live) setFull(f); }).catch(() => { if (live) setFull({ ...file, blocks: [] }); });
    return () => { live = false; };
  }, [iid, file]);
  const eng = ENGINE_LABEL[(full || file).engine] || (full || file).engine;
  const ap = (full || file).applied || {};
  const fr = (full || file).freshness || {};
  return (
    <div className="fade-in" style={{ width: '100%', maxWidth: 'none' }}>
      <div className="row" style={{ justifyContent: 'flex-end', marginBottom: 14 }}>
        <Button variant="danger" size="sm" icon="trash" onClick={() => onDelete(file)}>
          Delete
        </Button>
      </div>
      <header className="detail-hero">
        <div className="row gap2" style={{ marginBottom: 8 }}>
          <FileThumb it={fileThumbItem(full || file)} size={34} />
          <Chip mono>{fileKind(full?.name || file.name).label}</Chip>
        </div>
        <h1 style={{ fontSize: 22 }}>{full?.name || file.name}</h1>
        <div className="faint" style={xs}>
          {fmtDate((full || file).created_at)} · {fmtBytes((full || file).size_bytes)} · {(full || file).chars?.toLocaleString()} chars · read by {eng}
        </div>
      </header>
      {(ap.updated || fr.summary) && (
        <div className="ai-statement row gap2" style={{ marginBottom: 16, alignItems: 'flex-start' }}>
          <Icon name={ap.updated ? 'arrowUp' : 'ai'} size={14} />
          <div>
            <b>{ap.updated ? 'This file updated the initiative' : (fr.relevant ? 'Relevant to this initiative' : 'Filed for reference')}</b>
            {(ap.summary || fr.summary) && <p style={{ fontSize: 'var(--t-sm)' }}>{ap.summary || fr.summary}</p>}
            {ap.updated && <ChangeList changes={ap.changes} reason={ap.confidence_reason} />}
          </div>
        </div>
      )}
      {full ? <Blocks blocks={full.blocks} /> : <div className="col gap2">{[...Array(5)].map((_, i) => <div key={i} className="skeleton" style={{ height: 16 }} />)}</div>}
    </div>
  );
}

function ChangeList({ changes, reason }) {
  if (!changes?.length) return null;
  return (
    <ul style={{ paddingLeft: 18, fontSize: 'var(--t-xs)', marginTop: 6 }}>
      {changes.map((c, i) => {
        if (c.field === 'confidence') return <li key={i}>Confidence {c.from}% → <b>{c.to}%</b>{reason ? ` — ${reason}` : ''}</li>;
        if (c.field === 'problem_statement') return <li key={i}>Problem statement refined</li>;
        if (c.field === 'insight') return <li key={i}>Insight recorded: "{c.to}"</li>;
        return <li key={i}>{c.field} updated</li>;
      })}
    </ul>
  );
}

function FileCard({ f, onOpen, onDelete }) {
  const k = fileKind(f.name);
  return (
    // a div (not <button>) so the nested delete control is valid interactive content
    <div className="att-row" role="button" tabIndex={0} onClick={() => onOpen(f)}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(f); } }}>
      <span className="att-row__lead"><FileThumb it={fileThumbItem(f)} size={30} /></span>
      <div className="att-row__main">
        <div className="att-row__t">{shortFileName(f.name, 46)}</div>
        <div className="att-row__by">{k.label} · {fmtBytes(f.size_bytes)} · {ENGINE_LABEL[f.engine] || f.engine}</div>
      </div>
      {/* No open-arrow: the whole bar is the click target (role=button on the row). */}
      <span className="row gap2" style={{ alignItems: 'center' }}>
        <FreshBadge freshness={f.freshness} applied={f.applied} compact />
        <IconButton variant="ghost" size="sm"
          icon={<Icon name="trash" size={14} />}
          onClick={(e) => { e.stopPropagation(); onDelete(f); }} title="Delete" aria-label="Delete file" />
      </span>
    </div>
  );
}

function UpdateNotice({ applied, fileName, onDismiss }) {
  if (!applied) return null;
  return (
    <div className="ai-statement row gap2" role="status" style={{ marginBottom: 16, alignItems: 'flex-start' }}>
      <Icon name={applied.updated ? 'arrowUp' : 'ai'} size={16} />
      <div style={{ flex: 1 }}>
        <b>{applied.updated ? `"${fileName}" updated this initiative` : `"${fileName}" added — no change needed`}</b>
        {applied.summary && <p style={{ fontSize: 'var(--t-sm)' }}>{applied.summary}</p>}
        {applied.updated && <ChangeList changes={applied.changes} reason={applied.confidence_reason} />}
      </div>
      <IconButton variant="ghost" size="sm" icon={<Icon name="x" size={14} />} onClick={onDismiss} aria-label="Dismiss" />
    </div>
  );
}

export default function FilesView({ iid, onInitiativeUpdated, onReload, onNavigateDetail, search = '' }) {
  const [files, setFiles] = useState(null);   // null = loading
  const [err, setErr] = useState(null);
  const [open, setOpen] = useState(null);     // a file → its Notion page
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [drag, setDrag] = useState(false);
  const [notice, setNotice] = useState(null); // { applied, fileName }
  const inputRef = useRef(null);
  const dragDepth = useRef(0);   // enter/leave counter — see the drop handlers below

  useEffect(() => {
    if (!open) {
      onNavigateDetail?.(null);
      return undefined;
    }
    onNavigateDetail?.({
      trail: [{ label: open.name || 'File' }],
      back: { label: 'All files', onClick: () => setOpen(null) },
    });
    return () => onNavigateDetail?.(null);
  }, [open?.id, open?.name, onNavigateDetail]);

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
      setProgress(`Reading "${file.name}" & checking it against the investigation…`);
      try {
        const r = await uploadInitiativeFile(iid, file);
        setFiles((prev) => [r.file, ...(prev || [])]);
        setNotice({ applied: r.applied, fileName: r.file?.name || file.name });
        if (r.applied?.updated && r.initiative) onInitiativeUpdated?.(r.initiative);
        // An uploaded file is ALSO a captured signal (correlated + classified + mapped to a hypothesis/solution
        // at ingest). Re-fetch the initiative so it shows in Identify's captured signals immediately — the old
        // code only refreshed when a confidence auto-update happened (off by default), so the signal appeared to
        // "not land" until the next background poll.
        onReload?.();
      } catch (e) {
        setErr(e.message || `Could not attach "${file.name}"`);
      } finally {
        setBusy(false);
        setProgress('');
      }
    }
    if (inputRef.current) inputRef.current.value = '';
  };

  const onDelete = async (f) => {
    const ok = await confirmDialog(`Delete "${f.name}"? This removes the file from this initiative.`,
      { title: 'Delete file', confirmLabel: 'Delete' });
    if (!ok) return;
    setFiles((prev) => (prev || []).filter((x) => x.id !== f.id));
    if (open?.id === f.id) setOpen(null);
    try { await deleteInitiativeFile(iid, f.id); toast('File deleted'); }
    catch (e) { toast(e?.message || 'Could not delete the file', { type: 'error' }); load(); }
  };

  if (open) return <div className="fade-in" style={{ width: '100%', maxWidth: 'none' }}><NotionPage iid={iid} file={open} onDelete={onDelete} /></div>;

  // the universal initiative search narrows the file list by name
  const nq = search.trim().toLowerCase();
  const shownFiles = files && nq ? files.filter((f) => (f.name || '').toLowerCase().includes(nq)) : files;
  const fileCount = files?.length || 0;

  // WHOLE-SECTION drop target (the standalone dashed dropzone is gone; upload is the header
  // button). `dragDepth` counts enter/leave across DESCENDANTS: dragleave fires every time the
  // pointer crosses a child boundary, so a naive setDrag(false) flickers the overlay off while
  // the pointer is still inside the section. Only a drag carrying FILES arms it, so dragging
  // text/a selection over the list never shows the overlay.
  const hasFiles = (e) => Array.from(e.dataTransfer?.types || []).includes('Files');
  const onDragEnter = (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth.current += 1;
    setDrag(true);
  };
  const onDragOver = (e) => { if (hasFiles(e)) e.preventDefault(); };
  const onDragLeave = (e) => {
    if (!hasFiles(e)) return;
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDrag(false);
  };
  const onDrop = (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth.current = 0;
    setDrag(false);
    handleFiles(e.dataTransfer.files);
  };

  return (
    <div className="fade-in iv-hyppanel" style={{ position: 'relative' }}
      onDragEnter={onDragEnter} onDragOver={onDragOver} onDragLeave={onDragLeave} onDrop={onDrop}>
      <div className="iv-hyppanel-head">
        <div className="iv-idblock-head-l">
          <h3 className="iv-idblock-title">Files</h3>
          <span className="iv-idblock-n">{fileCount}</span>
        </div>
        <Button size="sm" icon="upload" onClick={() => inputRef.current?.click()} disabled={busy}>
          Upload
        </Button>
      </div>
      <input ref={inputRef} type="file" multiple hidden onChange={(e) => handleFiles(e.target.files)} />

      <div className="col" style={{ gap: 0 }}>
        <UpdateNotice applied={notice?.applied} fileName={notice?.fileName} onDismiss={() => setNotice(null)} />

        {busy && (
          <div className="row gap2 faint" style={{ ...xs, marginBottom: 12 }}><Spinner size={14} /> {progress || 'Processing…'}</div>
        )}
        {err && <div className="faint" style={{ ...xs, color: 'var(--danger)', marginBottom: 12 }} role="alert">{err} <button type="button" style={{ background: 'none', border: 0, textDecoration: 'underline', cursor: 'pointer' }} onClick={() => setErr(null)}>dismiss</button></div>}

        {files === null ? (
          <div className="col gap2">{[...Array(2)].map((_, i) => <div key={i} className="skeleton" style={{ height: 52 }} />)}</div>
        ) : files.length === 0 ? (
          !busy && (
            <EmptyState icon="file" title="No files yet">
              Attach a report, screenshot, spreadsheet or doc related to this investigation. Each becomes a readable page, and fresh findings update the initiative automatically.
            </EmptyState>
          )
        ) : shownFiles.length === 0 ? (
          <p className="iv-idbox-empty">No files match &ldquo;{search.trim()}&rdquo;.</p>
        ) : (
          <div className="col gap1">
            {shownFiles.map((f) => <FileCard key={f.id} f={f} onOpen={setOpen} onDelete={onDelete} />)}
          </div>
        )}
      </div>

      {drag && (
        <div className="iv-filedrop" aria-hidden="true">
          <div className="iv-filedrop__in">
            <Icon name="upload" size={20} />
            <span>Drop to attach</span>
          </div>
        </div>
      )}
    </div>
  );
}
