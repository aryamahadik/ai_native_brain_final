'use client';
import { useState, useEffect, useRef } from 'react';
import { docFor } from '@/lib/integrationDocs';

// Credentials form — data-driven from the integration's auth_fields metadata, with our OWN
// per-integration setup guide (steps + per-field "where to find it" hints + a direct setup link).
export default function ConnectModal({ name, slug, authType, authFields, docsUrl, busy, onSubmit, onClose }) {
  const fields = Array.isArray(authFields) && authFields.length
    ? authFields
    : [{ key: 'access_token', label: 'API token', secret: true }];
  const [vals, setVals] = useState(() => Object.fromEntries(fields.map((f) => [f.key, ''])));
  const [showGuide, setShowGuide] = useState(true);
  const firstRef = useRef(null);
  const doc = docFor(slug);

  useEffect(() => { firstRef.current?.focus(); }, []);
  useEffect(() => {
    const onEsc = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [onClose]);

  const canSubmit = fields.some((f) => (vals[f.key] || '').trim());
  const submit = (e) => { e.preventDefault(); if (canSubmit && !busy) onSubmit(vals); };
  const setupUrl = doc?.setupUrl || docsUrl;

  return (
    <div className="ig-modal-overlay" onClick={onClose} role="presentation">
      <div className="ig-modal ig-modal--wide" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true"
           aria-label={`Connect ${name}`}>
        <div className="ig-modal-head">
          <div>
            <div className="ig-modal-title">Connect {name}</div>
            <div className="ig-modal-sub">{doc?.tagline || `Enter your ${authType ? authType.replace(/_/g, ' ') : ''} credentials.`} They’re stored on the connection and used to sync.</div>
          </div>
          <button className="ig-modal-x" onClick={onClose} aria-label="Close">×</button>
        </div>

        {/* Our own setup guide — how to get the credentials, step by step. */}
        {doc && (
          <div className="ig-guide">
            <button type="button" className="ig-guide-head" onClick={() => setShowGuide((v) => !v)}>
              <svg className={`ig-guide-chev${showGuide ? ' ig-guide-chev--open' : ''}`} viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="m6 4 4 4-4 4" /></svg>
              <span>How to get these credentials</span>
              {setupUrl && <a href={setupUrl} target="_blank" rel="noreferrer" className="ig-guide-open" onClick={(e) => e.stopPropagation()}>Open setup page ↗</a>}
            </button>
            {showGuide && (
              <ol className="ig-guide-steps">
                {(doc.steps || []).map((s, i) => <li key={i}>{s}</li>)}
              </ol>
            )}
            {showGuide && doc.note && <div className="ig-guide-note">⚠️ {doc.note}</div>}
          </div>
        )}

        <form className="ig-modal-body" onSubmit={submit}>
          {fields.map((f, i) => (
            <label key={f.key} className="ig-field-lbl">
              <span className="ig-lbl-row">{f.label || f.key}{f.secret && <span className="ig-lock">secret</span>}</span>
              <input
                ref={i === 0 ? firstRef : null}
                className="ig-input"
                type={f.secret ? 'password' : 'text'}
                placeholder={f.placeholder || ''}
                autoComplete="off"
                value={vals[f.key] || ''}
                onChange={(e) => setVals((v) => ({ ...v, [f.key]: e.target.value }))}
              />
              {doc?.fieldHelp?.[f.key] && <span className="ig-field-hint">{doc.fieldHelp[f.key]}</span>}
            </label>
          ))}
          <div className="ig-modal-foot">
            {setupUrl && <a href={setupUrl} target="_blank" rel="noreferrer" className="ig-modal-docs">Open setup page ↗</a>}
            <div style={{ flex: 1 }} />
            <button type="button" className="ig-btn" onClick={onClose} disabled={busy}>Cancel</button>
            <button type="submit" className="ig-btn ig-btn--primary" disabled={!canSubmit || busy}>
              {busy ? 'Connecting…' : 'Connect'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
