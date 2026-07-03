'use client';
// Metastrip — `.metastrip` (app.css). The detail-header spec strip that replaced the
// old chip rows: `.ms__code` (mono accent id with a tick), `.ms__type` (+ colored
// dot), `.ms__bars` (impact), `.ms__owner` (avatar + name → PersonCard). Compose via
// props or children.
import React from 'react';
import Avatar from '../primitives/Avatar';

export default function Metastrip({ code, type, typeDot, impact, owner, className = '', children, ...rest }) {
  const max = impact ? Math.max.apply(null, impact.concat([1])) : 1;
  return (
    <div className={['metastrip', 'row', 'wrap', className].filter(Boolean).join(' ')} {...rest}>
      {code && <span className="ms__code">{code}</span>}
      {type && <span className="ms__type row gap1">{typeDot && <span className="dot" style={{ background: typeDot }} />}{type}</span>}
      {impact && (
        <span className="ms__bars" title="impact">
          {impact.map((v, i) => <i key={i} style={{ width: 4, height: Math.max(2, (v / max) * 12), background: 'var(--accent)', borderRadius: 1 }} />)}
        </span>
      )}
      {owner && (
        <button className="ms__owner" data-pname={owner}>
          <Avatar name={owner} size="sm" /> {owner}
        </button>
      )}
      {children}
    </div>
  );
}
