'use client';

/* TocBlock — an auto-generated Table of Contents from the page's headings. Click an entry → scroll to it.
   `headings` = [{ id, level (1-3), text }]; onJump(id) focuses/scrolls that heading block. */
import { stripMarks } from './inlineText';

export default function TocBlock({ headings, onJump }) {
  const hs = (headings || []).filter((h) => (h.text || '').trim());
  if (!hs.length) return <div className="faint" style={{ fontSize: 'var(--t-sm)', padding: '8px 0' }}>Table of contents — add headings to populate</div>;
  return (
    <nav className="col gap1" aria-label="Table of contents" style={{ margin: '10px 0' }}>
      {hs.map((h) => (
        <button
          type="button"
          key={h.id}
          className="faint"
          style={{
            border: 0, background: 'none', cursor: 'pointer', textAlign: 'left',
            padding: '4px 0', paddingLeft: ((h.level || 1) - 1) * 16,
            fontSize: h.level === 1 ? 'var(--t-sm)' : 'var(--t-xs)',
            fontWeight: h.level === 1 ? 500 : 400,
          }}
          onClick={() => onJump && onJump(h.id)}
        >
          {stripMarks(h.text)}
        </button>
      ))}
    </nav>
  );
}
