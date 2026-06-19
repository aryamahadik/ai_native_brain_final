import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../lib/api.js'
import { Icon } from '../lib/icons.jsx'
import { fmtInt, fmtDate, timeAgo, initials } from '../lib/format.js'
import { Select } from '../ui/Select.jsx'
import { StatusBadge, PlanBadge, Badge, Loading, Empty, Pager } from '../ui/bits.jsx'
import UserDrawer from './UserDrawer.jsx'

const STATUS_OPTS = [
  { value: 'all', label: 'All statuses' },
  { value: 'active', label: 'Active', dot: 'var(--ok)' },
  { value: 'suspended', label: 'Suspended', dot: 'var(--warn)' },
  { value: 'banned', label: 'Banned', dot: 'var(--bad)' },
]
const SORT_OPTS = [
  { value: 'created_desc', label: 'Newest' },
  { value: 'created_asc', label: 'Oldest' },
  { value: 'last_login_desc', label: 'Last active' },
  { value: 'name_asc', label: 'Name A–Z' },
  { value: 'email_asc', label: 'Email A–Z' },
]

export default function Users({ can, toast }) {
  const [q, setQ] = useState('')
  const [status, setStatus] = useState('all')
  const [plan, setPlan] = useState('all')
  const [sort, setSort] = useState('created_desc')
  const [adminsOnly, setAdminsOnly] = useState(false)
  const [page, setPage] = useState(1)
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [openId, setOpenId] = useState(null)
  const debounce = useRef(null)

  const planOpts = useMemo(() => ([
    { value: 'all', label: 'All plans' },
    { value: 'none', label: 'No plan' },
    { value: 'starter', label: 'Starter' }, { value: 'growth', label: 'Growth' },
    { value: 'build', label: 'Build' }, { value: 'enterprise', label: 'Enterprise' },
    { value: 'internal', label: 'Internal' },
  ]), [])

  const fetchUsers = useCallback(() => {
    setLoading(true)
    api.users({ q, status, plan, sort, admins_only: adminsOnly ? 1 : '', page, page_size: 25 })
      .then(setData).catch((e) => toast.error(e)).finally(() => setLoading(false))
  }, [q, status, plan, sort, adminsOnly, page])

  useEffect(() => {
    clearTimeout(debounce.current)
    debounce.current = setTimeout(fetchUsers, q ? 260 : 0)
    return () => clearTimeout(debounce.current)
  }, [fetchUsers])

  useEffect(() => { setPage(1) }, [q, status, plan, sort, adminsOnly])

  const counts = data?.status_counts || {}

  return (
    <>
      <div className="page-head">
        <span className="eyebrow">Accounts</span>
        <div className="page-head-row">
          <div className="grow"><h1>Users</h1><p>Every account on the platform. Search, filter, and open any user to manage their plan, limits, status, and more.</p></div>
        </div>
      </div>

      {/* status filter chips */}
      <div className="row gap8 wrap" style={{ marginBottom: 14 }}>
        {STATUS_OPTS.map((s) => (
          <button key={s.value} className={`chip ${status === s.value ? '' : ''}`}
            onClick={() => setStatus(s.value)}
            style={status === s.value ? { borderColor: 'var(--accent)', color: 'var(--accent)', background: 'var(--accent-weak)' } : undefined}>
            {s.dot && <span style={{ width: 7, height: 7, borderRadius: '50%', background: s.dot }} />}
            {s.label}
            {s.value !== 'all' && <b style={{ color: 'inherit' }}>{fmtInt(counts[s.value] || 0)}</b>}
            {s.value === 'all' && <b>{fmtInt(counts.all || 0)}</b>}
          </button>
        ))}
        <button className="chip" onClick={() => setAdminsOnly((v) => !v)}
          style={adminsOnly ? { borderColor: 'var(--accent)', color: 'var(--accent)', background: 'var(--accent-weak)' } : undefined}>
          <Icon name="shield" size={12} /> Admins {fmtInt(counts.admins || 0)}
        </button>
      </div>

      <div className="tablewrap">
        <div className="tbar">
          <div className="searchbox grow">
            <Icon name="search" size={15} />
            <input className="input" placeholder="Search by name, email, or user ID…" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <div style={{ width: 168 }}><Select value={plan} onChange={setPlan} options={planOpts} size="sm" /></div>
          <div style={{ width: 150 }}><Select value={sort} onChange={setSort} options={SORT_OPTS} size="sm" /></div>
        </div>

        {loading && !data ? <Loading /> : !data?.rows?.length ? (
          <Empty title="No users match" icon="users">Try clearing filters or a different search.</Empty>
        ) : (
          <table className="tbl">
            <thead>
              <tr>
                <th>User</th><th>Status</th><th>Plan</th><th>Workspaces</th>
                <th>Joined</th><th>Last active</th><th></th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((u) => (
                <tr key={u.id} onClick={() => setOpenId(u.id)}>
                  <td>
                    <div className="cell-id">
                      <div className="av">{initials(u.name, u.email)}</div>
                      <div className="who">
                        <b className="row gap6">{u.name}
                          {u.is_admin && <Icon name="shield" size={12} style={{ color: 'var(--accent)' }} title="Admin" />}
                        </b>
                        <span>{u.email}{!u.email_verified && ' · unverified'}</span>
                      </div>
                    </div>
                  </td>
                  <td><StatusBadge status={u.status} /></td>
                  <td>
                    <span className="row gap6"><PlanBadge plan={u.plan} />
                      {u.has_discount && <Icon name="gift" size={13} style={{ color: 'var(--violet)' }} title="Has discount" />}
                      {u.has_overrides && <Icon name="gauge" size={13} style={{ color: 'var(--teal)' }} title="Limit/feature overrides" />}
                    </span>
                  </td>
                  <td className="num">{fmtInt(u.workspaces_owned)}</td>
                  <td className="muted" style={{ fontSize: 12.5 }}>{fmtDate(u.created_at)}</td>
                  <td className="muted" style={{ fontSize: 12.5 }}>{u.last_login_at ? timeAgo(u.last_login_at) : 'Never'}</td>
                  <td className="right"><Icon name="chevRight" size={15} style={{ color: 'var(--ink-4)' }} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {data && (
          <div className="tfoot">
            <span className="grow muted" style={{ fontSize: 12.5 }}>
              {fmtInt(data.total)} user{data.total === 1 ? '' : 's'}{loading && ' · loading…'}
            </span>
            <Pager page={data.page} totalPages={data.total_pages} onPage={setPage} />
          </div>
        )}
      </div>

      {openId && (
        <UserDrawer id={openId} can={can} toast={toast}
          onClose={() => setOpenId(null)} onChanged={fetchUsers} />
      )}
    </>
  )
}
