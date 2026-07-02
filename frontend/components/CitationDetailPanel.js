'use client';

import { useEffect, useState } from 'react';
import { fetchNode } from '@/lib/investigateStream';

function Icon({ name, w = 16 }) {
  return (
    <></>
  );
}

function MetaRow({ icon, label, value }) {
  if (value == null || value === '') return null;
  return (
    <div >
      <dt >
        <Icon name={icon} w={13} />
        {label}
      </dt>
      <dd >{value}</dd>
    </div>
  );
}

function Facts({ facts }) {
  if (!facts?.length) return null;
  return (
    <section >
      <div >Facts</div>
      <dl >
        {facts.slice(0, 8).map((f, i) => (
          <div key={i} >
            <dt >{(f.predicate || '').replace(/_/g, ' ')}</dt>
            <dd >{String(f.value ?? '')}</dd>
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
      {isOpen && <div  onClick={onClose} aria-hidden="true" />}
      <aside  role="dialog" aria-label="Citation source detail">
        {c && (
          <>
            <header >
              <div >
                <span >{c.id || '?'}</span>
                <span >Citation source</span>
              </div>
              <button  onClick={onClose} aria-label="Close">
                <Icon name="x" w={16} />
              </button>
            </header>

            <div >
              {c.claim && (
                <section >
                  <div >Claim</div>
                  <p >{c.claim}</p>
                </section>
              )}

              {hasMeta && (
                <section >
                  <div >Details</div>
                  <dl >
                    <MetaRow icon="clock" label="When" value={c.timestamp} />
                    <MetaRow icon="db" label="Integration" value={n?.integration} />
                    <MetaRow icon="layers" label="Stream" value={n?.stream} />
                    <MetaRow icon="info" label="Type" value={kind} />
                  </dl>
                </section>
              )}

              <section >
                <div >Source record</div>
                {loading && (
                  <div >
                    <span  aria-hidden="true" />
                    Loading record…
                  </div>
                )}
                {!loading && !c.node_id && (
                  <div >No linked record for this citation.</div>
                )}
                {!loading && c.node_id && !n && (
                  <div >Record not found.</div>
                )}
                {n && (
                  <div >
                    {n.label && <div >{n.label}</div>}
                    {snippet && <p >{snippet.slice(0, 400)}</p>}
                    {n.node_id && (
                      <div  title={n.node_id}>
                        <Icon name="link" w={12} />
                        <span >{n.node_id}</span>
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
