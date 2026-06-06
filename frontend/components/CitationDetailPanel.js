'use client';

import { useEffect, useState } from 'react';
import { fetchNode } from '@/lib/investigateStream';
import './CitationDetailPanel.css';

function Icon({ name, w = 16 }) {
  return (
    <svg className="ic cdp-ic" style={{ width: w, height: w }} aria-hidden="true">
      <use href={`#i-${name}`} />
    </svg>
  );
}

function MetaRow({ icon, label, value }) {
  if (value == null || value === '') return null;
  return (
    <div className="cdp-meta-row">
      <dt className="cdp-meta-key">
        <Icon name={icon} w={13} />
        {label}
      </dt>
      <dd className="cdp-meta-val">{value}</dd>
    </div>
  );
}

function Facts({ facts }) {
  if (!facts?.length) return null;
  return (
    <section className="cdp-section">
      <div className="cdp-section-title">Facts</div>
      <dl className="cdp-facts">
        {facts.slice(0, 8).map((f, i) => (
          <div key={i} className="cdp-fact">
            <dt className="cdp-fact-pred">{(f.predicate || '').replace(/_/g, ' ')}</dt>
            <dd className="cdp-fact-val">{String(f.value ?? '')}</dd>
          </div>
        ))}
      </dl>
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
  const kind = n && (n.entity_type || n.node_type);
  const hasMeta = !!(c?.timestamp || n?.integration || n?.stream || kind);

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
              <button className="cdp-close" onClick={onClose} aria-label="Close">
                <Icon name="x" w={16} />
              </button>
            </header>

            <div className="cdp-body">
              {c.claim && (
                <section className="cdp-section cdp-section--lead">
                  <div className="cdp-section-title">Claim</div>
                  <p className="cdp-quote">{c.claim}</p>
                </section>
              )}

              {hasMeta && (
                <section className="cdp-section">
                  <div className="cdp-section-title">Details</div>
                  <dl className="cdp-meta">
                    <MetaRow icon="clock" label="When" value={c.timestamp} />
                    <MetaRow icon="db" label="Integration" value={n?.integration} />
                    <MetaRow icon="layers" label="Stream" value={n?.stream} />
                    <MetaRow icon="info" label="Type" value={kind} />
                  </dl>
                </section>
              )}

              <section className="cdp-section">
                <div className="cdp-section-title">Source record</div>
                {loading && (
                  <div className="cdp-status">
                    <span className="cdp-spinner" aria-hidden="true" />
                    Loading record…
                  </div>
                )}
                {!loading && !c.node_id && (
                  <div className="cdp-status">No linked record for this citation.</div>
                )}
                {!loading && c.node_id && !n && (
                  <div className="cdp-status">Record not found.</div>
                )}
                {n && (
                  <div className="cdp-record">
                    {n.label && <div className="cdp-record-label">{n.label}</div>}
                    {snippet && <p className="cdp-record-text">{snippet.slice(0, 400)}</p>}
                    {n.node_id && (
                      <div className="cdp-record-id" title={n.node_id}>
                        <Icon name="link" w={12} />
                        <span className="cdp-record-id-val">{n.node_id}</span>
                      </div>
                    )}
                  </div>
                )}
              </section>

              <Facts facts={node?.facts} />
            </div>
          </>
        )}
      </aside>
    </>
  );
}
