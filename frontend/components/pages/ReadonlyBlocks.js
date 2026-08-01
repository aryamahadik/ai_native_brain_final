'use client';

/* ReadonlyBlocks — a compact, read-only renderer for the flat `{id, type, text, …}` block array.
   Extracted from the initiatives FilesView `Blocks` renderer so a version-history preview looks like
   the real page. Optional `diffStatus(block) → 'same'|'added'|'changed'|'removed'` marks each block for
   a Word-like diff with only TWO colors: 'added' AND 'changed' both = light green background (new
   content), 'removed' = light red background + strikethrough, 'same' = normal. The diff CSS lives in pageHistory.css
   (the only caller that passes diffStatus imports it); a caller that omits diffStatus renders plainly. */

import FileThumb from '@/components/common/FileThumb';
import { toFileItem } from '@/components/common/fileRecord';

// inline markdown → react nodes (**bold**, *italic*, `code`)
function inline(text) {
  const t = String(text == null ? '' : text);
  const parts = [];
  const re = /(\*\*([^*]+)\*\*|~~([^~]+)~~|`([^`]+)`|\*([^*]+)\*|\[([^\]]+)\]\(([^)\s]+)\))/g;
  let last = 0, m, i = 0;
  while ((m = re.exec(t))) {
    if (m.index > last) parts.push(t.slice(last, m.index));
    if (m[2] != null) parts.push(<strong key={i++}>{m[2]}</strong>);
    else if (m[3] != null) parts.push(<s key={i++}>{m[3]}</s>);
    else if (m[4] != null) parts.push(<code key={i++} className="mono">{m[4]}</code>);
    else if (m[5] != null) parts.push(<em key={i++}>{m[5]}</em>);
    else if (m[6] != null) parts.push(<a key={i++} href={m[7]} target="_blank" rel="noreferrer">{m[6]}</a>);
    last = m.index + m[0].length;
  }
  if (last < t.length) parts.push(t.slice(last));
  return parts;
}

// fresh diff classes (styled in pageHistory.css). Only TWO highlights ever appear: green (added) and
// red (removed). 'changed' is new content → mapped to the SAME green as 'added' (no third color).
// `same` (and an unknown status) → no class → plain render.
const DIFF_CLASS = {
  added: 'pgh-diff pgh-diff--added',
  changed: 'pgh-diff pgh-diff--added',
  removed: 'pgh-diff pgh-diff--removed',
  same: '',
};

export default function ReadonlyBlocks({ blocks, diffStatus }) {
  const out = [];
  let i = 0;
  const arr = blocks || [];
  // resolve a block's diff class (empty when no diffStatus, or status is 'same'/unknown)
  const diffCls = (block) => ((diffStatus && block) ? (DIFF_CLASS[diffStatus(block)] || '') : '');
  const wrap = (key, node, block) => {
    const cls = diffCls(block);
    return cls ? <div key={key} className={cls}>{node}</div> : node;
  };
  while (i < arr.length) {
    const b = arr[i];
    const t = b?.type;
    if (t === 'bulleted_list_item' || t === 'numbered_list_item') {
      const ordered = t === 'numbered_list_item';
      const items = [];
      const start = i;
      // collect the BLOCKS (not just text) so each <li> can carry its own diff mark
      while (i < arr.length && arr[i].type === t) { items.push(arr[i]); i++; }
      const Tag = ordered ? 'ol' : 'ul';
      out.push(
        <Tag key={`l${start}`} style={{ paddingLeft: 20, fontSize: 'var(--t-sm)' }}>
          {items.map((blk, j) => {
            const cls = diffCls(blk);
            return <li key={j} className={cls || undefined}>{inline(blk.text)}</li>;
          })}
        </Tag>,
      );
      continue;
    }
    let node;
    if (t === 'heading_1') node = <h2 key={i} style={{ marginTop: 18 }}>{inline(b.text)}</h2>;
    else if (t === 'heading_2') node = <h3 key={i} style={{ marginTop: 16 }}>{inline(b.text)}</h3>;
    else if (t === 'heading_3') node = <h4 key={i} style={{ marginTop: 14 }}>{inline(b.text)}</h4>;
    else if (t === 'quote') node = <blockquote key={i} style={{ borderLeft: '2px solid var(--hairline)', paddingLeft: 12, color: 'var(--text-2)' }}>{inline(b.text)}</blockquote>;
    else if (t === 'code') node = <pre key={i} className="mono" style={{ background: 'var(--bg-elev)', padding: 10, borderRadius: 6, overflowX: 'auto' }}><code>{b.text}</code></pre>;
    else if (t === 'divider') node = <hr key={i} style={{ border: 0, borderTop: '1px solid var(--hairline)', margin: '14px 0' }} />;
    else if (t === 'to_do') node = <p key={i} style={{ fontSize: 'var(--t-sm)' }}><span style={{ marginRight: 6 }}>{b.checked ? '☑' : '☐'}</span>{inline(b.text)}</p>;
    else if (t === 'callout') node = <div key={i} className="row gap2" style={{ background: 'var(--bg-elev)', padding: 10, borderRadius: 6, fontSize: 'var(--t-sm)' }}><span>{b.icon || '💡'}</span><span>{inline(b.text)}</span></div>;
    else if (t === 'image') node = b.url ? <figure key={i} style={{ margin: '10px 0' }}><img src={b.url} alt={b.caption || ''} style={{ maxWidth: '100%', borderRadius: 6 }} />{b.caption ? <figcaption className="faint" style={{ fontSize: 'var(--t-xs)' }}>{b.caption}</figcaption> : null}</figure> : null;
    else if (t === 'equation') node = <pre key={i} className="mono" style={{ fontSize: 'var(--t-sm)' }}>{b.latex}</pre>;
    // a bookmark used to fall through to the default <p>{b.text}</p> — and a bookmark has no `text`, so
    // it rendered as an EMPTY paragraph in version history and in the initiatives read-only renderer
    else if (t === 'bookmark') node = b.url ? (
      <a key={i} className="row gap2 between" href={/^https?:\/\//i.test(b.url) ? b.url : undefined} target="_blank" rel="noreferrer"
        style={{ margin: '6px 0', padding: '10px 12px', border: '1px solid var(--hairline)', borderRadius: 6, textDecoration: 'none', color: 'var(--text)' }}>
        <span style={{ fontSize: 'var(--t-sm)', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{b.title || b.url}</span>
        <span className="faint mono" style={{ fontSize: 'var(--t-xs)' }}>{b.site || ''}</span>
      </a>
    ) : null;
    // an attached storage file — read-only, but it still shows the FILE (this block type used
    // to render nothing at all here, so a page with an attachment looked empty in history)
    else if (t === 'storage_file') node = b.file_id ? (
      <div key={i} className="card card--fill row gap2" style={{ margin: '6px 0', padding: 10 }}>
        <FileThumb it={toFileItem(b, { id: b.file_id, name: b.name || 'File' })} size={30} />
        <span style={{ fontSize: 'var(--t-sm)', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {b.name || 'Attached file'}
        </span>
      </div>
    ) : null;
    // a spreadsheet block: the workbook lives in its own row (pages/sheets.py) and this renderer is
    // used for version DIFFS and read-only previews, where booting a full Univer instance per block
    // would be both heavy and wrong. Show the sheet as a labeled card so the page never looks empty.
    else if (t === 'spreadsheet') node = (
      <div key={i} className="card card--fill row gap2" style={{ margin: '6px 0', padding: 10 }}>
        <span aria-hidden="true" style={{ fontSize: 'var(--t-sm)' }}>𝚺</span>
        <span style={{ fontSize: 'var(--t-sm)', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {b.title || 'Spreadsheet'}
        </span>
        <span className="faint" style={{ fontSize: 'var(--t-xs)', marginLeft: 'auto' }}>Open the page to edit</span>
      </div>
    );
    else if (t === 'table') {
      node = (
        <div key={i} style={{ overflowX: 'auto', margin: '10px 0' }}>
          <table className="tbl">
            {b.header?.length > 0 && <thead><tr>{b.header.map((h, j) => <th key={j}>{inline(h)}</th>)}</tr></thead>}
            <tbody>{(b.rows || []).map((r, ri) => <tr key={ri}>{(r || []).map((c, ci) => <td key={ci}>{inline(c)}</td>)}</tr>)}</tbody>
          </table>
        </div>);
    } else if (b.type === 'html_artifact') {
      // A read-only SUMMARY view (version history, initiative previews). It deliberately does NOT
      // render the document — this component is mounted in contexts with no iframe posture, and an
      // artifact only ever runs inside HtmlArtifactFrame.
      node = (
        <div key={i} className="card card--fill" style={{ padding: '10px 12px' }}>
          <div style={{ fontWeight: 600 }}>🌐 {b.title || 'Web page'}</div>
          <div className="faint" style={{ fontSize: 'var(--t-sm)' }}>Interactive page — open it in Pages to run it</div>
        </div>);
    } else node = <p key={i} style={{ fontSize: 'var(--t-sm)' }}>{inline(b.text)}</p>;
    if (node) out.push(wrap(i, node, b));
    i++;
  }
  return <div className="col gap1">{out}</div>;
}
