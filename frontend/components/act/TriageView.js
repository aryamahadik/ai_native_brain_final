// Act → Triage: a BUGS-ONLY holding queue (loose, unrouted sub-bugs). Not a catch-all intake. Picking a
// target task routes the bug into that subtree (kept minimal here — the auto-bug loop routes most bugs
// directly, so this is the rare orphan / human-filed loose bug).
import React, { useEffect, useState } from 'react';
import { Ic } from './icons';
import api from '@/lib/actApi';
import { fmtDate } from './util';

export default function TriageView() {
  const [bugs, setBugs] = useState(null);
  useEffect(() => { api.getTriage().then((r) => setBugs(r.bugs || [])).catch(() => setBugs([])); }, []);
  if (!bugs) return <div className="act-empty">Loading triage…</div>;
  if (!bugs.length) return (
    <div className="act-empty"><div className="act-empty-ic"><Ic k="bug" size={20} /></div>
      <div className="act-empty-title">No loose bugs</div>
      <p>Every regression is routed to its task automatically. Orphaned or human-filed loose bugs would land here.</p></div>
  );
  return (
    <div className="act-triage">
      {bugs.map((b) => (
        <div key={b.id} className="act-triage-row">
          <Ic k="bug" size={14} style={{ color: '#c0492b' }} />
          <span className="act-triage-ref">{b.task_ref}</span>
          <span className="act-triage-title">{b.title}</span>
          <span className="act-triage-age">{fmtDate(b.created_at)}</span>
        </div>
      ))}
    </div>
  );
}
