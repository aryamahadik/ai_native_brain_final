'use client';

/* EquationBlock — a Notion-style LaTeX math block (KaTeX, display mode). Click to edit, blur/Esc to render. */
import { useState, useRef, useEffect } from 'react';
import katex from 'katex';

export default function EquationBlock({ block, onChange, inline, locked = false }) {
  const [editing, setEditing] = useState(!block.latex && !locked);
  const [val, setVal] = useState(block.latex || '');
  const taRef = useRef(null);
  useEffect(() => { if (editing && taRef.current) { taRef.current.focus(); taRef.current.select(); } }, [editing]);

  let html = '';
  let error = '';
  try { html = katex.renderToString((editing ? val : block.latex) || '', { displayMode: !inline, throwOnError: false, errorColor: '#c0492b' }); }
  catch (e) { error = e.message; }

  if (editing) {
    const commit = () => { if (!locked) onChange(block.id, { latex: val }); setEditing(false); };
    return (
      <div className="card card--fill" style={{ margin: '6px 0', padding: 12 }}>
        <textarea
          ref={taRef}
          className="input mono"
          style={{ width: '100%', border: 0, background: 'none', fontSize: 'var(--t-sm)', resize: 'vertical' }}
          value={val}
          disabled={locked}
          placeholder="E = mc^2  ·  \frac{a}{b}  ·  \sum_{i=1}^n i"
          onChange={(e) => setVal(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); commit(); } if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); commit(); } }}
          onBlur={commit}
          rows={2}
        />
        {val ? <div style={{ marginTop: 8, textAlign: 'center', overflowX: 'auto' }} dangerouslySetInnerHTML={{ __html: html }} /> : null}
        <div className="faint mono" style={{ fontSize: 9, marginTop: 6 }}>LaTeX · Esc or ⌘↵ to render</div>
      </div>
    );
  }
  return (
    <div
      className="card card--fill"
      style={{ margin: '6px 0', padding: 14, textAlign: 'center', cursor: 'pointer', overflowX: 'auto' }}
      role="button"
      tabIndex={0}
      onClick={() => { if (!locked) setEditing(true); }}
      onKeyDown={(e) => { if (!locked && e.key === 'Enter') setEditing(true); }}
    >
      {block.latex ? <div dangerouslySetInnerHTML={{ __html: html }} /> : <span className="faint" style={{ fontSize: 'var(--t-sm)' }}>Empty equation — click to edit</span>}
    </div>
  );
}
