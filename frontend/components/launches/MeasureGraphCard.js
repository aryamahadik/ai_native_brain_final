'use client';

import MeasureSpark from './MeasureSpark';

function Ic({ children, size = 14 }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}

export default function MeasureGraphCard({ graph, initiative, showFrom, onClick }) {
  const col = graph.good ? 'var(--success)' : 'var(--danger)';
  const last = graph.series[graph.series.length - 1];
  const m = String(graph.current).match(/^([^0-9-]*)(-?[0-9][0-9.,]*)\s*(.*)$/);
  const pre = m ? m[1] : '';
  const num = m ? parseFloat(m[2].replace(/,/g, '')) : last;
  const suf = m ? m[3] : '';
  const scale = last && num ? num / last : 1;
  const fmt = (v) => {
    const r = Math.round(v * scale * 100) / 100;
    return pre + (Math.abs(r) >= 1000 ? r.toLocaleString('en-US') : r) + suf;
  };
  const labels = graph.series.map((_, i) => (
    i === 0 ? 'baseline' : (i === graph.series.length - 1 ? 'latest' : `reading ${i + 1}`)
  ));

  const clickable = !!onClick && initiative;

  return (
    <article
      className={`lx-graph${clickable ? ' lx-graph--click' : ''}`}
      onClick={clickable ? () => onClick(initiative) : undefined}
      role={clickable ? 'button' : undefined}
      tabIndex={clickable ? 0 : undefined}
      onKeyDown={clickable ? (e) => { if (e.key === 'Enter' || e.key === ' ') onClick(initiative); } : undefined}
    >
      <div className="lx-graph-top">
        <div className="lx-graph-titles">
          <div className="lx-graph-metric">{graph.label}</div>
          {showFrom && initiative
            ? <div className="lx-graph-from">{initiative.name}</div>
            : <div className="lx-graph-from lx-graph-from--mono">shipped {graph.shipped?.slice?.(0, 10) || ''}</div>}
        </div>
        <span className="lx-graph-delta" style={{ color: col }}>{graph.delta}</span>
      </div>
      <div className="lx-graph-chart">
        <MeasureSpark
          values={graph.series}
          color={col}
          width={320}
          height={78}
          format={fmt}
          labels={labels}
        />
      </div>
      <div className="lx-graph-foot">
        <span className="lx-graph-base">
          {graph.baseline}
          <Ic size={11}><path d="M5 12h14M13 6l6 6-6 6" /></Ic>
          <b>{graph.current}</b>
        </span>
        <span className="lx-graph-tag" style={{ color: col }}>
          <span className="lx-graph-dot" style={{ background: col }} />
          {graph.good ? 'improving' : 'regressing'}
        </span>
      </div>
    </article>
  );
}
