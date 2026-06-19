import React, { useEffect, useState } from 'react'
import { api } from '../lib/api.js'
import { Icon } from '../lib/icons.jsx'
import { timeAgo, initials } from '../lib/format.js'
import { Badge, Loading, Empty } from '../ui/bits.jsx'

export default function Access({ toast }) {
  const [data, setData] = useState(null)
  const [tab, setTab] = useState('staff')
  useEffect(() => { api.admins().then(setData).catch((e) => toast.error(e)) }, [])
  if (!data) return <Loading rows={4} />

  const roleMeta = (k) => data.roles.find((r) => r.key === k) || { label: k, color: 'var(--ink-3)' }
  const groups = [...new Set(data.permission_catalog.map((p) => p.group))]

  return (
    <>
      <div className="page-head">
        <span className="eyebrow">Governance</span>
        <div className="page-head-row"><div className="grow"><h1>Admins & roles</h1>
          <p>Who can access this back-office, and what each role can do. Grant admin access from a user’s profile.</p></div></div>
      </div>

      <div className="tabs" style={{ marginBottom: 20 }}>
        <button className={`tab ${tab === 'staff' ? 'on' : ''}`} onClick={() => setTab('staff')}>Staff ({data.admins.length})</button>
        <button className={`tab ${tab === 'matrix' ? 'on' : ''}`} onClick={() => setTab('matrix')}>Roles & permissions</button>
      </div>

      {tab === 'staff' ? (
        <div className="tablewrap">
          {data.admins.length === 0 ? <Empty title="No admins" icon="shield" /> : (
            <table className="tbl">
              <thead><tr><th>Admin</th><th>Role</th><th>Last active</th><th>Status</th></tr></thead>
              <tbody>
                {data.admins.map((a) => {
                  const rm = roleMeta(a.admin_role)
                  return (
                    <tr key={a.id} style={{ cursor: 'default' }}>
                      <td><div className="cell-id"><div className="av">{initials(a.name, a.email)}</div>
                        <div className="who"><b>{a.name}</b><span>{a.email}</span></div></div></td>
                      <td><span className="badge" style={{ color: rm.color, borderColor: 'currentColor', background: 'transparent' }}>
                        <Icon name="shield" size={11} />{rm.label}</span></td>
                      <td className="muted" style={{ fontSize: 12.5 }}>{a.last_login_at ? timeAgo(a.last_login_at) : 'Never'}</td>
                      <td><Badge tone={a.status === 'active' ? 'ok' : 'warn'}>{a.status}</Badge></td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
        </div>
      ) : (
        <>
          <div className="row gap8 wrap" style={{ marginBottom: 16 }}>
            {data.roles.map((r) => (
              <div key={r.key} className="card card-pad" style={{ flex: '1 1 220px', padding: 16 }}>
                <span className="badge" style={{ color: r.color, borderColor: 'currentColor', background: 'transparent', marginBottom: 8 }}>{r.label}</span>
                <div className="muted" style={{ fontSize: 12.5, lineHeight: 1.5 }}>{r.desc}</div>
              </div>
            ))}
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table className="matrix">
              <thead><tr><th>Permission</th>{data.roles.map((r) => <th key={r.key} style={{ color: r.color }}>{r.label}</th>)}</tr></thead>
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
