'use client';

import { useState, useEffect } from 'react';
import './InvestigationViz.css';
import { fetchNode } from '@/lib/investigateStream';
import InvSpinner from './InvSpinner';
import BlockFlowDiagram from './viz/BlockFlowDiagram';
import TimelineDiagram from './viz/TimelineDiagram';
import ImpactCharts from './viz/ImpactCharts';
import EvidenceGraph from './viz/EvidenceGraph';
import HypothesisBoard from './viz/HypothesisBoard';

const TAB_SHORT = {
  timeline: 'Timeline',
  flow: 'Flow',
  impact: 'Metrics',
  graph: 'Graph',
  hypotheses: 'Theories',
};

function tabLabel(v) {
  return TAB_SHORT[v.type] || (v.title || '').split('—')[0].trim() || v.id;
}

function NodeDetail({ nodeId }) {
  const [data, setData] = useState(undefined);
  useEffect(() => {
    let alive = true;
    setData(undefined);
    if (!nodeId) return;
    fetchNode(nodeId).then((d) => { if (alive) setData(d || null); });
    return () => { alive = false; };
  }, [nodeId]);
  if (!nodeId) return null;
  if (data === undefined) {
    return <div className="iviz-detail iviz-detail--load"><InvSpinner size={12} /> Loading…</div>;
  }
  const node = data?.node || {};
  const src = data?.source || {};
  const text = (src.normalized_text || '').trim();
  const meta = [node.integration, node.stream].filter(Boolean).join(' · ');
  return (
    <div className="iviz-detail">
      <div className="iviz-detail-head">
        <svg className="ic iviz-detail-ico" aria-hidden="true"><use href="#i-target" /></svg>
        <div className="iviz-detail-headtext">
          <div className="iviz-detail-title">{String(node.label || '').replace(/\*\*/g, '')}</div>
          {meta && <div className="iviz-detail-meta">{meta}</div>}
        </div>
      </div>
      {text && <div className="iviz-detail-text">{text.slice(0, 360)}{text.length > 360 ? '…' : ''}</div>}
    </div>
  );
}

export function VizPanel({ viz, selectedId, onSelect }) {
  switch (viz.type) {
    case 'timeline':
      return (
        <>
          <TimelineDiagram events={viz.data?.events} selectedId={selectedId} onSelect={onSelect} />
          {selectedId && <NodeDetail nodeId={selectedId} />}
        </>
      );
    case 'flow':
      return (
        <>
          <BlockFlowDiagram
            blocks={viz.data?.blocks?.length ? viz.data.blocks : viz.data?.nodes}
            edges={(viz.data?.edges || viz.data?.links || []).map((e) => ({
              from: e.from || e.source,
              to: e.to || e.target,
              type: e.type,
              label: e.label,
            }))}
            selectedId={selectedId}
            onSelect={onSelect}
          />
          {selectedId && <NodeDetail nodeId={selectedId} />}
        </>
      );
    case 'graph':
      return <EvidenceGraph data={viz.data} height={420} dag={false} />;
    case 'impact':
      return <ImpactCharts data={viz.data} />;
    case 'hypotheses':
      return <HypothesisBoard data={viz.data} />;
    default:
      return null;
  }
}

/** Investigation diagrams — plain label + tabs, sits below the text answer. */
export function InvestigationViz({ visualizations }) {
  const panels = visualizations || [];
  const [active, setActive] = useState(0);
  const [selectedId, setSelectedId] = useState(null);
  const [rendering, setRendering] = useState(true);

  useEffect(() => {
    setRendering(true);
    const id = requestAnimationFrame(() => setRendering(false));
    return () => cancelAnimationFrame(id);
  }, [panels]);

  if (!panels.length) return null;
  const cur = panels[Math.min(active, panels.length - 1)];
  const interactive = cur && ['timeline', 'flow', 'graph'].includes(cur.type);

  return (
    <div className="iviz">
      <div className="iviz-head">
        <div className="iviz-head-label">
          <svg className="ic iviz-head-ico" aria-hidden="true"><use href="#i-layers" /></svg>
          <span>Evidence</span>
        </div>
        {rendering ? (
          <span className="iviz-gen" role="status">
            <InvSpinner size={12} />
            <span>Rendering…</span>
          </span>
        ) : interactive ? (
          <span className="iviz-head-hint">Click a node to inspect</span>
        ) : null}
      </div>
      <div className="iviz-tabs" role="tablist">
        {panels.map((v, i) => (
          <button
            key={v.id || i}
            type="button"
            role="tab"
            aria-selected={i === active}
            className={`iviz-tab${i === active ? ' iviz-tab--on' : ''}`}
            onClick={() => { setActive(i); setSelectedId(null); }}
            title={v.reason || v.title}
          >
            {tabLabel(v)}
          </button>
        ))}
      </div>
      <div className="iviz-body" role="tabpanel">
        <VizPanel viz={cur} selectedId={selectedId} onSelect={setSelectedId} />
      </div>
    </div>
  );
}

export default InvestigationViz;
