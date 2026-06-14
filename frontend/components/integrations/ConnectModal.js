'use client';
import { useState, useEffect, useRef } from 'react';

// Credentials form — data-driven from the integration's auth_fields metadata.
export default function ConnectModal({ name, slug, authType, authFields, docsUrl, busy, onSubmit, onClose }) {
  const fields = Array.isArray(authFields) && authFields.length
    ? authFields
    : [{ key: 'access_token', label: 'API token', secret: true }];
  const [vals, setVals] = useState(() => Object.fromEntries(fields.map((f) => [f.key, ''])));
  const firstRef = useRef(null);

  useEffect(() => { firstRef.current?.focus(); }, []);
  useEffect(() => {
    const onEsc = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [onClose]);

  const canSubmit = fields.some((f) => (vals[f.key] || '').trim());
  const submit = (e) => { e.preventDefault(); if (canSubmit && !busy) onSubmit(vals); };

  return (
    <div className="ig-modal-overlay" onClick={onClose} role="presentation">
      <div className="ig-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true"
           aria-label={`Connect ${name}`}>
        <div className="ig-modal-head">
          <div>
            <div className="ig-modal-title">Connect {name}</div>
            <div className="ig-modal-sub">Enter your {authType ? authType.replace(/_/g, ' ') : ''} credentials. They’re stored on the connection and used to sync.</div>
          </div>
          <button className="ig-modal-x" onClick={onClose} aria-label="Close">×</button>
        </div>
        <form className="ig-modal-body" onSubmit={submit}>
          {fields.map((f, i) => (
            <label key={f.key} className="ig-field-lbl">
              <span>{f.label || f.key}{f.secret ? ' 🔒' : ''}</span>
              <input
                ref={i === 0 ? firstRef : null}
                className="ig-input"
                type={f.secret ? 'password' : 'text'}
                placeholder={f.placeholder || ''}
                autoComplete="off"
                value={vals[f.key] || ''}
                onChange={(e) => setVals((v) => ({ ...v, [f.key]: e.target.value }))}
              />
            </label>
          ))}
          <div className="ig-modal-foot">
            {docsUrl && <a href={docsUrl} target="_blank" rel="noreferrer" className="ig-modal-docs">Where do I find these? ↗</a>}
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
