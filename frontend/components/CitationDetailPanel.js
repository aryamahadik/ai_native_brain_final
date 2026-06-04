'use client';

import { useEffect, useState } from 'react';
import { fetchNode } from '@/lib/investigateStream';
import './CitationDetailPanel.css';

function Facts({ facts }) {
  if (!facts?.length) return null;
  return (
    <section className="cdp-section">
      <div className="cdp-section-title">Facts</div>
      {facts.slice(0, 8).map((f, i) => (
        <div key={i} className="cdp-claim">
          <strong>{(f.predicate || '').replace(/_/g, ' ')}</strong> {String(f.value ?? '')}
        </div>
      ))}
    </section>
  );
}

export default function CitationDetailPanel({ citation, onClose }) {
  const [shown, setShown] = useState(null);
  const [node, setNode] = useState(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => { if (citation) setShown(citation); }, [citation]);

  const isOpen = !!citation;
  useEffect(() => {
    if (!isOpen) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  // The citation carries { id, claim, node_id, timestamp } (from buildEvidenceCitations).
  // Lazy-fetch the actual cited record so the panel shows a real source, not "No data".
  useEffect(() => {
    let cancelled = false;
    const nid = citation?.node_id;
    setNode(null);
    if (!nid) return undefined;
    setLoading(true);
    fetchNode(nid)
      .then((data) => { if (!cancelled) { setNode(data); setLoading(false); } })
      .catch(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [citation]);

  const c = shown;
  const n = node?.node || null;
  const src = node?.source || null;
  const snippet = (src && (src.normalized_text || src.text)) || '';

  return (
    <>
      {isOpen && <div className="cdp-backdrop" onClick={onClose} aria-hidden="true" />}
      <aside className={`cdp ${isOpen ? 'cdp--open' : 'cdp--closed'}`} role="dialog" aria-label="Citation source detail">
        {c && (
          <>
            <header className="cdp-header">
              <div className="cdp-header-left">
                <span className="cdp-header-badge">{c.id || '?'}</span>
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

            {c.timestamp && (
              <section className="cdp-section cdp-section--meta">
                <div className="cdp-section-title">When</div>
                <div className="cdp-claim">{c.timestamp}</div>
              </section>
            )}

            <section className="cdp-section">
              <div className="cdp-section-title">Source record</div>
              {loading && <div className="cdp-node-empty">Loading…</div>}
              {!loading && !c.node_id && (
                <div className="cdp-node-empty">No linked record for this citation.</div>
              )}
              {!loading && c.node_id && !n && (
                <div className="cdp-node-empty">Record not found.</div>
              )}
              {n && (
                <div className="cdp-node-block">
                  {n.label && <div className="cdp-node-label">{n.label}</div>}
                  <div className="cdp-node-meta">
                    {n.integration && <span className="cdp-integ-chip">{n.integration}</span>}
                    {n.stream && <span className="cdp-node-type">{n.stream}</span>}
                    {(n.entity_type || n.node_type) && (
                      <span className="cdp-node-type">{n.entity_type || n.node_type}</span>
                    )}
                  </div>
                  {snippet && <div className="cdp-claim">{snippet.slice(0, 400)}</div>}
                  {n.node_id && <div className="cdp-node-id" title={n.node_id}>{n.node_id}</div>}
                </div>
              )}
            </section>

            <Facts facts={node?.facts} />
          </>
        )}
      </aside>
    </>
  );
}
