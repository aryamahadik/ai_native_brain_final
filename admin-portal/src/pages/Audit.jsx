import React, { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../lib/api.js'
import { Icon } from '../lib/icons.jsx'
import { fmtDate, timeAgo, dayLabel, initials } from '../lib/format.js'
import { Select } from '../ui/Select.jsx'
import { Drawer } from '../ui/Modal.jsx'
import { Badge, Loading, Empty } from '../ui/bits.jsx'

const CAT_ICON = { billing: 'dollar', user: 'users', platform: 'sliders', admin: 'shield', catalog: 'layers', other: 'history' }

export default function Audit({ toast }) {
  const [q, setQ] = useState('')
  const [cat, setCat] = useState('all')
  const [data, setData] = useState(null)
  const [open, setOpen] = useState(null)
  const [offset, setOffset] = useState(0)
  const [loading, setLoading] = useState(true)
  const deb = useRef(null)

  const load = useCallback((reset) => {
    setLoading(true)
    const off = reset ? 0 : offset
    api.audit({ q, category: cat, limit: 40, offset: off }).then((r) => {
      setData((prev) => (reset || off === 0) ? r : { ...r, events: [...(prev?.events || []), ...r.events] })
      setLoading(false)
    }).catch((e) => { toast.error(e); setLoading(false) })
  }, [q, cat, offset])

  useEffect(() => { setOffset(0); clearTimeout(deb.current); deb.current = setTimeout(() => load(true), q ? 260 : 0); return () => clearTimeout(deb.current) }, [q, cat])
  useEffect(() => { if (offset > 0) load(false) }, [offset])

  const counts = data?.counts || {}
  const catOpts = [{ value: 'all', label: 'All categories' }, ...Object.keys(counts).map((c) => ({ value: c, label: `${c} (${counts[c]})` }))]

  // group by day
  const groups = []
  ;(data?.events || []).forEach((e) => {
    const day = dayLabel(e.ts)
    const last = groups[groups.length - 1]
    if (last && last.day === day) last.items.push(e)
    else groups.push({ day, items: [e] })
  })

  return (
    <>
      <div className="page-head">
        <span className="eyebrow">Accountability</span>
        <div className="page-head-row"><div className="grow"><h1>Audit log</h1>
          <p>An immutable record of every back-office action — who did what, to whom, and why.</p></div></div>
      </div>

      <div className="tablewrap">
        <div className="tbar">
          <div className="searchbox grow"><Icon name="search" size={15} />
            <input className="input" placeholder="Search actions, actors, targets, reasons…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
          <Select value={cat} onChange={setCat} options={catOpts} size="sm" />
        </div>

        {loading && !data ? <Loading /> : !data?.events?.length ? (
          <Empty title="No audit events" icon="history">As admins act, every action shows up here.</Empty>
        ) : (
          <div>
            {groups.map((g, gi) => (
              <div key={g.day}>
                <div style={{ padding: '9px 16px', background: 'var(--surface-2)', borderBottom: '1px solid var(--line)', borderTop: gi === 0 ? 'none' : '1px solid var(--line)' }}>
                  <span className="eyebrow">{g.day}</span>
                </div>
                {g.items.map((e) => (
                  <button key={e.id} onClick={() => setOpen(e)} className="member-row audit-row">
                    <span className="cell-id">
                      <span className="av">{initials(e.actor.name, e.actor.email)}</span>
                      <span className="who">
                        <b>{e.actor.name} <span className="muted" style={{ fontWeight: 500 }}>{e.title.toLowerCase()}</span></b>
                        <span>{e.target.label || e.actor.email}</span>
                      </span>
                    </span>
                    <span className="row gap8 wrap" style={{ justifyContent: 'flex-end' }}>
                      <Badge icon={CAT_ICON[e.category] || 'history'}>{e.category}</Badge>
                      {e.reason && <span className="muted truncate" style={{ maxWidth: 200, fontSize: 12 }}>“{e.reason}”</span>}
                      {!e.ok && <Badge tone="bad">failed</Badge>}
                      <span className="muted mono" title={fmtDate(e.ts, true)} style={{ fontSize: 11 }}>{timeAgo(e.ts)}</span>
                    </span>
                  </button>
                ))}
              </div>
            ))}
            {data.has_more && (
              <div style={{ padding: 14, textAlign: 'center' }}>
                <button className="btn btn--sm" onClick={() => setOffset((o) => o + 40)} disabled={loading}>{loading ? 'Loading…' : 'Load more'}</button>
              </div>
            )}
          </div>
        )}
      </div>

      {open && <AuditDetail e={open} onClose={() => setOpen(null)} />}
    </>
  )
}

function AuditDetail({ e, onClose }) {
  const j = (v) => (v == null ? null : (typeof v === 'string' ? v : JSON.stringify(v, null, 2)))
  const before = j(e.before), after = j(e.after)
  return (
    <Drawer onClose={onClose} sub={`Audit · ${e.category}`} title={e.title}
      badge={<Badge tone={e.ok ? 'ok' : 'bad'}>{e.ok ? 'success' : 'failed'}</Badge>}>
      <dl className="kv">
        <dt>Action</dt><dd className="mono">{e.action}</dd>
        <dt>Actor</dt><dd>{e.actor.name} <span className="muted">· {e.actor.email}</span>{e.actor.role && <Badge tone="accent" icon="shield">{e.actor.role}</Badge>}</dd>
        <dt>Target</dt><dd>{e.target.label || '—'} {e.target.id && <span className="muted mono">· {e.target.id.slice(0, 12)}</span>}</dd>
        {e.reason && <><dt>Reason</dt><dd>{e.reason}</dd></>}
        <dt>When</dt><dd>{fmtDate(e.ts, true)} <span className="muted">· {timeAgo(e.ts)}</span></dd>
        {e.ip && <><dt>IP</dt><dd className="mono">{e.ip}</dd></>}
      </dl>
      {(before || after) && (
        <>
          <div className="lbl" style={{ marginTop: 18, marginBottom: 8 }}>Before → after</div>
          <div className="diff">
            <div><div className="lbl2">Before</div><pre>{before || '—'}</pre></div>
            <div><div className="lbl2">After</div><pre>{after || '—'}</pre></div>
          </div>
        </>
      )}
    </Drawer>
  )
}
