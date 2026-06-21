'use client';

/* EquationBlock — a Notion-style LaTeX math block (KaTeX, display mode). Click to edit, blur/Esc to render. */
import { useState, useRef, useEffect } from 'react';
import katex from 'katex';
import 'katex/dist/katex.min.css';

export default function EquationBlock({ block, onChange, inline }) {
  const [editing, setEditing] = useState(!block.latex);
  const [val, setVal] = useState(block.latex || '');
  const taRef = useRef(null);
  useEffect(() => { if (editing && taRef.current) { taRef.current.focus(); taRef.current.select(); } }, [editing]);

  let html = '';
  let error = '';
  try { html = katex.renderToString(block.latex || '', { displayMode: !inline, throwOnError: false, errorColor: '#c0492b' }); }
  catch (e) { error = e.message; }

  if (editing) {
    const commit = () => { onChange(block.id, { latex: val }); setEditing(false); };
    return (
      <div className="pg-eq pg-eq--edit">
        <textarea ref={taRef} className="pg-eq-input" value={val} placeholder="E = mc^2  ·  \frac{a}{b}  ·  \sum_{i=1}^n i"
          onChange={(e) => setVal(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); commit(); } if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); commit(); } }}
          onBlur={commit} rows={2} />
        {val ? <div className="pg-eq-preview" dangerouslySetInnerHTML={{ __html: html }} /> : null}
        <div className="pg-eq-hint">LaTeX · Esc or ⌘↵ to render</div>
      </div>
    );
  }
  return (
    <div className={`pg-eq${error ? ' pg-eq--err' : ''}`} role="button" tabIndex={0}
      onClick={() => setEditing(true)} onKeyDown={(e) => { if (e.key === 'Enter') setEditing(true); }}>
      {block.latex ? <div dangerouslySetInnerHTML={{ __html: html }} /> : <span className="pg-eq-empty">Empty equation — click to edit</span>}
    </div>
  );
}
