'use client';

import { useEffect, useState } from 'react';
import { fetchNode } from '@/lib/investigateStream';
import { Drawer, Icon, Card } from '@/components/atmos-ui';

function MetaRow({ icon, label, value }) {
  if (value == null || value === '') return null;
  return (
    <div className="row between" style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '7px 0', borderBottom: '1px solid var(--hairline)' }}>
      <dt className="row gap2" style={{ display: 'flex', alignItems: 'center', gap: 7, color: 'var(--text-3)', fontSize: 'var(--t-xs)' }}>
        <Icon name={icon} size={13} />
        {label}
      </dt>
      <dd className="mono" style={{ fontSize: 'var(--t-xs)', color: 'var(--text)' }}>{value}</dd>
    </div>
  );
}

function Facts({ facts }) {
  if (!facts?.length) return null;
  return (
    <section style={{ marginTop: 16 }}>
      <div className="eyebrow" style={{ marginBottom: 8 }}>Facts</div>
      <dl style={{ margin: 0, display: 'flex', flexDirection: 'column', gap: 0 }}>
        {facts.slice(0, 8).map((f, i) => (
          <div key={i} className="ro-msg" style={{ padding: '6px 0', borderTop: i ? '1px solid var(--hairline)' : 0 }}>
            <dt className="ro-msg__who" style={{ textTransform: 'capitalize' }}>{(f.predicate || '').replace(/_/g, ' ')}</dt>
            <dd className="ro-msg__t" style={{ margin: 0 }}>{String(f.value ?? '')}</dd>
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
    <Drawer
      open={isOpen}
      onClose={onClose}
      eyebrow={c ? `CITATION [${c.id || '?'}]` : ''}
      title={c ? 'Citation source' : ''}
    >
      {c && (
        <div className="col gap4" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {c.claim && (
            <section>
              <div className="eyebrow" style={{ marginBottom: 8 }}>Claim</div>
              <p style={{ fontSize: 'var(--t-sm)', lineHeight: 1.6, color: 'var(--text)' }}>{c.claim}</p>
            </section>
          )}

          {hasMeta && (
            <section>
              <div className="eyebrow" style={{ marginBottom: 4 }}>Details</div>
              <dl style={{ margin: 0 }}>
                <MetaRow icon="clock" label="When" value={c.timestamp} />
                <MetaRow icon="db" label="Integration" value={n?.integration} />
                <MetaRow icon="layers" label="Stream" value={n?.stream} />
                <MetaRow icon="target" label="Type" value={kind} />
              </dl>
            </section>
          )}

          <section>
            <div className="eyebrow" style={{ marginBottom: 8 }}>Source record</div>
            {loading && (
              <div className="row gap2" style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 'var(--t-xs)', color: 'var(--text-3)' }}>
                <span className="tspin" style={{ width: 13, height: 13 }} aria-hidden="true" />
                Loading record…
              </div>
            )}
            {!loading && !c.node_id && (
              <div className="tstep__detail">No linked record for this citation.</div>
            )}
            {!loading && c.node_id && !n && (
              <div className="tstep__detail">Record not found.</div>
            )}
            {n && (
              <Card variant="fill" pad>
                {n.label && <div style={{ fontWeight: 500, color: 'var(--text-strong)', marginBottom: 6 }}>{n.label}</div>}
                {snippet && <p style={{ fontSize: 'var(--t-sm)', lineHeight: 1.6, color: 'var(--text-2)' }}>{snippet.slice(0, 400)}</p>}
                {n.node_id && (
                  <div className="row gap2" title={n.node_id} style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 8 }}>
                    <Icon name="link" size={12} style={{ color: 'var(--text-3)' }} />
                    <span className="mono" style={{ fontSize: 10, color: 'var(--text-3)', overflow: 'hidden', textOverflow: 'ellipsis' }}>{n.node_id}</span>
                  </div>
                )}
              </Card>
            )}
          </section>

          <Facts facts={node?.facts} />
        </div>
      )}
    </Drawer>
  );
}
