'use client';
import { useState, useEffect, useRef } from 'react';
import { docFor } from '@/lib/integrationDocs';
import { Modal, Button, Field, Chip, Icon } from '@/components/atmos-ui';

export default function ConnectModal({ name, slug, authType, authFields, docsUrl, busy, onSubmit, onClose }) {
  const fields = Array.isArray(authFields) && authFields.length
    ? authFields
    : [{ key: 'access_token', label: 'API token', secret: true }];
  const [vals, setVals] = useState(() => Object.fromEntries(fields.map((f) => [f.key, ''])));
  const [showGuide, setShowGuide] = useState(true);
  const firstRef = useRef(null);
  const doc = docFor(slug);

  useEffect(() => { firstRef.current?.focus(); }, []);

  const canSubmit = fields.some((f) => (vals[f.key] || '').trim());
  const submit = (e) => { e.preventDefault(); if (canSubmit && !busy) onSubmit(vals); };
  const setupUrl = doc?.setupUrl || docsUrl;

  return (
    <Modal open onClose={onClose} eyebrow="CONNECT" title={`Connect ${name}`} width={520}
      footer={<>
        {setupUrl && <a href={setupUrl} target="_blank" rel="noreferrer"  >Open setup page ↗</a>}
        <Button variant="ghost" pill onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="accent" pill icon="plug" onClick={submit} disabled={!canSubmit || busy}>{busy ? 'Connecting…' : 'Connect'}</Button>
      </>}
    >
      <p  >
        {doc?.tagline || `Enter your ${authType ? authType.replace(/_/g, ' ') : ''} credentials.`} They’re stored on the connection and used to sync.
      </p>

      {/* Our own setup guide — how to get the credentials, step by step. */}
      {doc && (
        <div >
          <button type="button"  onClick={() => setShowGuide((v) => !v)}>
            <span ><Icon name="chevRight" size={12} /></span>
            <span>How to get these credentials</span>
            {setupUrl && <a href={setupUrl} target="_blank" rel="noreferrer"   onClick={(e) => e.stopPropagation()}>Open setup page ↗</a>}
          </button>
          {showGuide && <ol >{(doc.steps || []).map((s, i) => <li key={i}>{s}</li>)}</ol>}
          {showGuide && doc.note && <div  ><span >⚠️</span>{doc.note}</div>}
        </div>
      )}

      <form onSubmit={submit} >
        {fields.map((f, i) => (
          <Field key={f.key} label={<span >{f.label || f.key}{f.secret && <Chip mono>secret</Chip>}</span>} >
            <input
              ref={i === 0 ? firstRef : null}
              
              type={f.secret ? 'password' : 'text'}
              placeholder={f.placeholder || ''}
              autoComplete="off"
              value={vals[f.key] || ''}
              onChange={(e) => setVals((v) => ({ ...v, [f.key]: e.target.value }))}
            />
            {doc?.fieldHelp?.[f.key] && <span  >{doc.fieldHelp[f.key]}</span>}
          </Field>
        ))}
      </form>
    </Modal>
  );
}
