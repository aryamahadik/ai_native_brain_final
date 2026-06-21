'use client';

/* TocBlock — an auto-generated Table of Contents from the page's headings. Click an entry → scroll to it.
   `headings` = [{ id, level (1-3), text }]; onJump(id) focuses/scrolls that heading block. */
import { stripMarks } from './inlineText';

export default function TocBlock({ headings, onJump }) {
  const hs = (headings || []).filter((h) => (h.text || '').trim());
  if (!hs.length) return <div className="pg-toc pg-toc--empty">Table of contents — add headings to populate</div>;
  return (
    <nav className="pg-toc" aria-label="Table of contents">
      {hs.map((h) => (
        <button type="button" key={h.id} className={`pg-toc-item pg-toc-item--h${h.level}`} onClick={() => onJump && onJump(h.id)}>
          {stripMarks(h.text)}
        </button>
      ))}
    </nav>
  );
}
