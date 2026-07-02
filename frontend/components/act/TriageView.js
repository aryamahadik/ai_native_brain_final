// Act → Triage: a BUGS-ONLY holding queue (loose, unrouted sub-bugs). Not a catch-all intake. Picking a
// target task routes the bug into that subtree (kept minimal here — the auto-bug loop routes most bugs
// directly, so this is the rare orphan / human-filed loose bug).
// Re-skinned onto atmos-ui (Path A: data/state/effects UNCHANGED, only presentation swapped) — the
// homogeneous loose-bug list is a MergedList (ONE hairline-divided box, not floating rows); ids are mono;
// the empty state is the shared EmptyState. Scoped under `.atmos-ui`.
import React, { useEffect, useState } from 'react';
import { MergedList, EmptyState, Icon, Spinner } from '@/components/atmos-ui';
import api from '@/lib/actApi';
import { fmtDate } from './util';

export default function TriageView() {
  const [bugs, setBugs] = useState(null);
  useEffect(() => { api.getTriage().then((r) => setBugs(r.bugs || [])).catch(() => setBugs([])); }, []);
  if (!bugs) return (
    <div className="atmos-ui act-triage">
      <div className="row gap2" style={{ padding: '18px 4px', color: 'var(--text-3)', fontSize: 'var(--t-sm)' }}>
        <Spinner size={14} /> Loading triage…
      </div>
    </div>
  );
  if (!bugs.length) return (
    <div className="atmos-ui act-triage">
      <EmptyState icon="flag" title="No loose bugs">
        Every regression is routed to its task automatically. Orphaned or human-filed loose bugs would land here.
      </EmptyState>
    </div>
  );
  return (
    <div className="atmos-ui act-triage">
      <MergedList>
        {bugs.map((b) => (
          <div key={b.id} className="row gap3" style={{ padding: '10px 13px', alignItems: 'center' }}>
            <Icon name="flag" size={14} style={{ color: 'var(--danger)', flex: 'none' }} />
            <span className="mono" style={{ fontSize: 'var(--t-2xs)', color: 'var(--text-3)', flex: 'none' }}>{b.task_ref}</span>
            <span className="strong" style={{ fontSize: 'var(--t-sm)', flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{b.title}</span>
            <span className="mono faint" style={{ fontSize: 'var(--t-2xs)', flex: 'none' }}>{fmtDate(b.created_at)}</span>
          </div>
        ))}
      </MergedList>
    </div>
  );
}
