'use client';

import { useEffect, useState } from 'react';
import './CitationDetailPanel.css';

function NodeBlock({ title, node }) {
  if (!node) {
    return (
      <div className="cdp-node-block cdp-node-block--empty">
        <div className="cdp-node-title">{title}</div>
        <div className="cdp-node-empty">No data</div>
      </div>
    );
  }
  return (
    <div className="cdp-node-block">
      <div className="cdp-node-title">{title}</div>
      {node.label && <div className="cdp-node-label">{node.label}</div>}
      <div className="cdp-node-meta">
        {node.integration && <span className="cdp-integ-chip">{node.integration}</span>}
        {node.node_type && <span className="cdp-node-type">{node.node_type}</span>}
        {node.tail && node.tail !== node.label && <span className="cdp-node-tail">{node.tail}</span>}
      </div>
      {node.node_id && <div className="cdp-node-id" title={node.node_id}>{node.node_id}</div>}
    </div>
  );
}

export default function CitationDetailPanel({ citation, onClose }) {
  const [shown, setShown] = useState(null);
  useEffect(() => { if (citation) setShown(citation); }, [citation]);

  const isOpen = !!citation;
  useEffect(() => {
    if (!isOpen) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  const c = shown;
  const badge = c?.id ? c.id.replace(/^e/, '') : '?';
  const predicate = c?.predicate ? c.predicate.replace(/_/g, ' ') : 'edge';

  return (
    <>
      {isOpen && <div className="cdp-backdrop" onClick={onClose} aria-hidden="true" />}
      <aside className={`cdp ${isOpen ? 'cdp--open' : 'cdp--closed'}`} role="dialog" aria-label="Citation source detail">
        {c && (
          <>
            <header className="cdp-header">
              <div className="cdp-header-left">
                <span className="cdp-header-badge">{badge}</span>
                <span className="cdp-header-title">Citation source</span>
              </div>
              <button className="cdp-close" onClick={onClose} aria-label="Close">×</button>
            </header>

            {c.claim && (
              <section className="cdp-section">
                <div className="cdp-section-title">Claim</div>
                <div className="cdp-claim">{c.claim}</div>
              </section>
            )}

            <section className="cdp-section">
              <div className="cdp-section-title">Source</div>
              <NodeBlock title="From" node={c.from_node} />
              <div className="cdp-arrow"><span className="cdp-arrow-pred">{predicate}</span></div>
              <NodeBlock title="To" node={c.to_node} />
            </section>

            {c.integrations?.length > 0 && (
              <section className="cdp-section">
                <div className="cdp-section-title">Integrations</div>
                <div className="cdp-integ-row">
                  {c.integrations.map((i) => <span key={i} className="cdp-integ-chip">{i}</span>)}
                </div>
              </section>
            )}

            {c.edge_id && (
              <section className="cdp-section cdp-section--meta">
                <div className="cdp-section-title">Edge ID</div>
                <code className="cdp-edge-id">{c.edge_id}</code>
              </section>
            )}
          </>
        )}
      </aside>
    </>
  );
}
