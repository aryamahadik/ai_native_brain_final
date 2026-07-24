'use client';
// FileViewer — `UI.fileViewer({name,ext,size,by})` + `.fileviewer` (views.css).
// Full-screen viewer routed by type (pdf/doc→pages · csv/xls→table · img→frame ·
// json/md→code). Every file reference anywhere is clickable → opens this. Pass
// `children` to render real content in the stage; otherwise the type-routed preview
// (ported from ui.js) renders. Esc + close button.
//   const openFile = useFileViewer(); openFile({ name, ext, size, by })
import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import Icon from '../Icon';
import Button from '../primitives/Button';
import IconButton from '../primitives/IconButton';
import FileThumb from '../../common/FileThumb';
import { toFileItem } from '../../common/fileRecord';
import { useAtmos } from '../AtmosProvider';

const TABLE = ['csv', 'xls', 'xlsx'], IMG = ['png', 'jpg', 'jpeg', 'fig'], CODE = ['json', 'md', 'txt'];

// type-routed default preview (mock, structurally faithful to ui.js filePreview)
function FilePreview({ name, ext }) {
  if (TABLE.includes(ext)) {
    const cols = ['id', 'source', 'metric', 'value', 'ts'];
    const rows = Array.from({ length: 14 }, (_, r) => ['SIG-' + (4120 + r), ['Stripe', 'Sentry', 'Datadog'][r % 3], ['p99_ms', 'fail_rate', 'retries'][r % 3], 120 + r * 13, '14:0' + (r % 9)]);
    return (
      <div className="fv-page" style={{ width: 'min(880px,100%)', padding: 0 }}>
        <table className="tbl">
          <thead><tr>{cols.map((c) => <th key={c}>{c}</th>)}</tr></thead>
          <tbody>{rows.map((row, i) => <tr key={i}>{row.map((c, j) => <td key={j} className={j ? 'mono' : 'mono faint'} style={{ fontSize: 'var(--t-xs)' }}>{c}</td>)}</tr>)}</tbody>
        </table>
      </div>
    );
  }
  if (IMG.includes(ext)) {
    return <div className="fv-img"><div className="fv-img__inner"><Icon name="eye" size={30} /><div className="mono faint" style={{ marginTop: 8, fontSize: 'var(--t-xs)' }}>{name}</div></div></div>;
  }
  if (CODE.includes(ext)) {
    return (
      <div className="fv-page" style={{ fontFamily: 'var(--mono)', fontSize: 'var(--t-xs)', lineHeight: 1.7, color: 'var(--text-2)', whiteSpace: 'pre-wrap' }}>
{`{
  "initiative": "promo-code-failures",
  "confidence": 0.74,
  "hypotheses": 3,
  "sources": ["stripe", "sentry", "zendesk", "notion"]
}`}
      </div>
    );
  }
  const paras = [
    'This document was read by Vernais (PP-OCRv5) and judged as fresh evidence against the open hypotheses for this initiative.',
    'The extracted passages are linked to the knowledge graph, so every claim in a report can trace back to the exact line here.',
    'Coupon validation p99 reached 812ms during the 14:02 burst; 38% of mobile sessions exceeded the checkout budget. The cold-start penalty disappears once the rule set is edge-cached.',
  ];
  return [0, 1].map((pg) => (
    <div className="fv-page" key={pg}>
      <div className="eyebrow" style={{ marginBottom: 18 }}>{name} · PAGE {pg + 1}</div>
      <h2 style={{ fontSize: 20, marginBottom: 14 }}>{pg === 0 ? name.replace(/\.[a-z]+$/i, '') : 'Detail'}</h2>
      {paras.map((p, i) => <p key={i} style={{ fontSize: 'var(--t-body)', lineHeight: 1.8, color: 'var(--text)', marginBottom: 14 }}>{p}</p>)}
      {pg === 0 && <><div className="hairline" style={{ margin: '20px 0' }} /><div className="mono faint" style={{ fontSize: 'var(--t-xs)' }}>§ continues on page 2</div></>}
    </div>
  ));
}

function FileViewerContent({ file = {}, onClose, children, zoom = 1, toast }) {
  const name = file.name || 'file';
  const ext = (file.ext || file.kind || name.split('.').pop() || 'file').toLowerCase();
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose && onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="fileviewer" style={{ zoom }}>
      <div className="fileviewer__bar">
        {/* the title bar leads with the file itself when the caller has a real record */}
        <FileThumb it={toFileItem(file, { ext, has_content: !!file.id })} size={26} />
        <div className="fileviewer__meta">
          <div className="fileviewer__name">{name}</div>
          <div className="fileviewer__sub">{ext.toUpperCase()}{file.size ? ' · ' + file.size : ''}{file.by ? ' · ' + file.by : ''}</div>
        </div>
        <span className="grow" />
        <Button size="sm" icon="upload" onClick={() => toast && toast('Downloading ' + name)}>Download</Button>
        <Button size="sm" icon="share">Share</Button>
        <IconButton size="sm" variant="ghost" icon="x" onClick={onClose} aria-label="Close" />
      </div>
      <div className="fileviewer__stage">{children || <FilePreview name={name} ext={ext} />}</div>
    </div>
  );
}

export default function FileViewer({ open, file, onClose, children }) {
  const { host, density, toast } = useAtmos();
  if (!open || !host) return null;
  return createPortal(<FileViewerContent file={file} onClose={onClose} zoom={density} toast={toast}>{children}</FileViewerContent>, host);
}

export function useFileViewer() {
  const { pushOverlay, density, toast } = useAtmos();
  return (file, children) => pushOverlay(({ close }) => (
    <FileViewerContent file={file} onClose={close} zoom={density} toast={toast}>{children}</FileViewerContent>
  ));
}

export { FileViewerContent, FilePreview };
