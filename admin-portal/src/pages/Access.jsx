import React, { useEffect, useState } from 'react'
import { api } from '../lib/api.js'
import { Icon } from '../lib/icons.jsx'
import { initials, fmtInt } from '../lib/format.js'
import { Badge, Loading, Empty, StatCard, LastActive } from '../ui/bits.jsx'

const LIVE_REFRESH_MS = 30000

export default function Access({ toast }) {
  const [data, setData] = useState(null)
  const [tab, setTab] = useState('staff')
  const [q, setQ] = useState('')
  useEffect(() => {
    let alive = true
    // first load reports failures; the background refresh (which keeps "Last active" true) stays
    // silent so a transient blip can't fire a toast at an idle operator.
    const load = (quiet) => api.admins()
      .then((d) => { if (alive) setData(d) })
      .catch((e) => { if (alive && !quiet) toast.error(e) })
    load(false)
    const tick = () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return
      load(true)
    }
    const id = setInterval(tick, LIVE_REFRESH_MS)
    const onVisible = () => { if (document.visibilityState === 'visible') tick() }
    document.addEventListener('visibilitychange', onVisible)
    return () => { alive = false; clearInterval(id); document.removeEventListener('visibilitychange', onVisible) }
  }, [])
  if (!data) return <Loading rows={4} />

  const roleMeta = (k) => data.roles.find((r) => r.key === k) || { label: k, color: 'var(--ink-3)' }
  const groups = [...new Set(data.permission_catalog.map((p) => p.group))]
  const rolePermCount = (r) => r.key === 'super_admin' ? data.permission_catalog.length : (data.role_matrix[r.key] || []).length

  const activeCount = data.admins.filter((a) => a.status === 'active').length
  const term = q.trim().toLowerCase()
  const staff = term
    ? data.admins.filter((a) => (a.name || '').toLowerCase().includes(term) || (a.email || '').toLowerCase().includes(term))
    : data.admins

  return (
    <>
      <div className="page-head">
        <span className="eyebrow">Governance</span>
        <div className="page-head-row"><div className="grow"><h1>Admins &amp; roles</h1>
          <p>Who can access this back-office, and what each role can do. Grant admin access from a user’s profile.</p></div></div>
      </div>

      <div className="statcards" style={{ marginBottom: 20 }}>
        <StatCard icon="shield" label="Staff" value={fmtInt(data.admins.length)} />
        <StatCard icon="userCheck" label="Active" value={fmtInt(activeCount)} />
        <StatCard icon="layers" label="Roles" value={fmtInt(data.roles.length)} />
        <StatCard icon="key" label="Permissions" value={fmtInt(data.permission_catalog.length)} />
      </div>

      <div className="tabs">
        <button className={`tab ${tab === 'staff' ? 'on' : ''}`} onClick={() => setTab('staff')}>Staff ({data.admins.length})</button>
        <button className={`tab ${tab === 'matrix' ? 'on' : ''}`} onClick={() => setTab('matrix')}>Roles &amp; permissions</button>
      </div>

      {tab === 'staff' ? (
        <div className="tablewrap">
          <div className="tbar">
            <div className="searchbox grow">
              <Icon name="search" size={15} />
              <input className="input" placeholder="Search by name or email…" value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
          </div>
          {staff.length === 0 ? (
            <Empty title={term ? 'No admins match' : 'No admins'} icon="shield">
              {term ? 'Try a different search.' : 'Grant admin access from a user’s profile.'}
            </Empty>
          ) : (
            <div className="tablescroll">
              <table className="tbl">
                <thead><tr><th>Admin</th><th>Role</th><th>Last active</th><th>Status</th></tr></thead>
                <tbody>
                  {staff.map((a) => {
                    const rm = roleMeta(a.admin_role)
                    return (
                      <tr key={a.id}>
                        <td><div className="cell-id"><div className="av">{initials(a.name, a.email)}</div>
                          <div className="who"><b>{a.name}</b><span>{a.email}</span></div></div></td>
                        <td>
                          <span className="badge" style={{ color: rm.color, borderColor: rm.color, background: `color-mix(in srgb, ${rm.color} 14%, transparent)` }}>
                            <Icon name="shield" size={11} />{rm.label}
                          </span>
                        </td>
                        <td><LastActive at={a.last_active_at} source={a.last_active_source} online={a.online} /></td>
                        <td><Badge tone={a.status === 'active' ? 'ok' : 'warn'}>{a.status}</Badge></td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        <>
          <div className="alert alert--accent" style={{ marginBottom: 16 }}>
            <Icon name="info" className="a-ico" />
            <div>This is the platform’s built-in reference matrix — role permissions are fixed in code and can’t be overridden here. Change a person’s role from their profile.</div>
          </div>

          <div className="row gap8 wrap" style={{ marginBottom: 16 }}>
            {data.roles.map((r) => (
              <div key={r.key} className="card card-pad" style={{ minWidth: 180, flex: '1 1 180px' }}>
                <span className="badge" style={{ color: r.color, borderColor: r.color, background: `color-mix(in srgb, ${r.color} 14%, transparent)` }}>{r.label}</span>
                <div className="muted" style={{ marginTop: 9, fontSize: 12, lineHeight: 1.5 }}>{r.desc}</div>
                <div className="muted" style={{ marginTop: 8, fontSize: 11 }}>{rolePermCount(r)} of {data.permission_catalog.length} permissions</div>
              </div>
            ))}
          </div>

          <div className="tablescroll">
            <table className="matrix">
              <thead><tr><th>Permission</th>{data.roles.map((r) => <th key={r.key}>{r.label}</th>)}</tr></thead>
              <tbody>
                {groups.map((g) => (
                  <React.Fragment key={g}>
                    <tr className="grouprow"><td colSpan={data.roles.length + 1}>{g}</td></tr>
                    {data.permission_catalog.filter((p) => p.group === g).map((p) => (
                      <tr key={p.key}>
                        <td>{p.label}</td>
                        {data.roles.map((r) => {
                          const has = (data.role_matrix[r.key] || []).includes(p.key) || r.key === 'super_admin'
                          return <td key={r.key} className={has ? 'cellon' : 'celloff'}>
                            <Icon name={has ? 'check' : 'x'} size={14} /></td>
                        })}
                      </tr>
                    ))}
                  </React.Fragment>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  )
}
