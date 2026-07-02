'use client';

/* EquationBlock — a Notion-style LaTeX math block (KaTeX, display mode). Click to edit, blur/Esc to render. */
import { useState, useRef, useEffect } from 'react';
import katex from 'katex';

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
      <div >
        <textarea ref={taRef}  value={val} placeholder="E = mc^2  ·  \frac{a}{b}  ·  \sum_{i=1}^n i"
          onChange={(e) => setVal(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); commit(); } if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); commit(); } }}
          onBlur={commit} rows={2} />
        {val ? <div  dangerouslySetInnerHTML={{ __html: html }} /> : null}
        <div >LaTeX · Esc or ⌘↵ to render</div>
      </div>
    );
  }
  return (
    <div  role="button" tabIndex={0}
      onClick={() => setEditing(true)} onKeyDown={(e) => { if (e.key === 'Enter') setEditing(true); }}>
      {block.latex ? <div dangerouslySetInnerHTML={{ __html: html }} /> : <span >Empty equation — click to edit</span>}
    </div>
  );
}
