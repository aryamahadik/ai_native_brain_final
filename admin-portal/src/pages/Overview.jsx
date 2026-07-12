import React, { useEffect, useState } from 'react'
import { api } from '../lib/api.js'
import { Icon } from '../lib/icons.jsx'
import { fmtInt, fmtDollars, timeAgo, PLAN_COLORS, titleCase } from '../lib/format.js'
import { Kpi, BarChart, DistBar, Loading, Empty } from '../ui/bits.jsx'

export default function Overview({ toast, can, onNavigate }) {
  const [data, setData] = useState(null)
  const [audit, setAudit] = useState(null)
  const [operations, setOperations] = useState(null)
  const [usage, setUsage] = useState(null)
  const [err, setErr] = useState(null)

  useEffect(() => {
    api.overview().then(setData).catch((e) => { setErr(e.message); toast.error(e) })
    api.operations().then(setOperations).catch(() => {})
    api.usage({ page: 1, page_size: 1 }).then(setUsage).catch(() => {})
    if (can('view_audit')) api.audit({ limit: 8 }).then((r) => setAudit(r.events)).catch(() => {})
  }, [])

  if (err) return <Empty icon="alert" title="Couldn't load metrics">{err}</Empty>
  if (!data) return <Loading rows={3} />

  const t = data.totals
  return (
    <>
      <div className="page-head">
        <span className="eyebrow">Platform health</span>
        <div className="page-head-row">
          <div className="grow">
            <h1>Control center</h1>
            <p>A live read of every account, plan, and dollar across the platform.</p>
          </div>
          <button className="btn btn--sm" onClick={() => { setData(null); setErr(null); api.overview().then(setData).catch((e) => { setErr(e.message); toast.error(e) }); api.operations().then(setOperations).catch(() => {}); api.usage({ page: 1, page_size: 1 }).then(setUsage).catch(() => {}) }}>
            <Icon name="refresh" size={14} /> Refresh
          </button>
        </div>
      </div>

      <div className="kpis">
        <Kpi label="Total users" value={fmtInt(t.users)} sub={`${fmtInt(t.verified)} verified`} />
        <Kpi label="Active · 30d" value={fmtInt(t.active_30d)} sub={`${fmtInt(t.new_7d)} new this week`} />
        <Kpi label="Est. MRR" value={fmtDollars(data.mrr)} accent sub={`${fmtDollars(data.arr)} ARR`} />
        <Kpi label="Paying accounts" value={fmtInt(t.paying_accounts)} sub={`${fmtInt(t.workspaces)} workspaces`} />
        <Kpi label="Needs attention" value={fmtInt(t.suspended + t.banned)} sub={`${fmtInt(t.suspended)} suspended · ${fmtInt(t.banned)} banned`} />
      </div>

      {operations && (
        <div className={`ops-strip ${operations.status === 'healthy' ? 'is-healthy' : 'is-degraded'}`}>
          <div className="ops-state"><span className="ops-dot" /><div><b>{operations.status === 'healthy' ? 'All control-plane systems operational' : 'A control-plane dependency needs attention'}</b><small>Last checked just now · no tenant data or credentials are exposed here</small></div></div>
          <div className="ops-summary"><span>AI Brain <b>{operations.brain?.status || '—'}</b></span><span>Disk <b>{operations.runtime?.disk_used_percent ?? '—'}{operations.runtime?.disk_used_percent != null ? '%' : ''}</b></span><span>Load <b>{operations.runtime?.load_1m ?? '—'}</b></span></div>
        </div>
      )}

      <div className="control-grid">
        <button className="control-card" onClick={() => onNavigate?.('usage')}>
          <span className="control-icon"><Icon name="gauge" size={17} /></span><span className="grow"><b>Capacity watch</b><small>{usage ? `${fmtInt(usage.summary?.near_limit || 0)} near limit · ${fmtInt(usage.summary?.blocked || 0)} at limit` : 'Loading account quota pressure…'}</small></span><Icon name="chevRight" size={16} />
        </button>
        <button className="control-card" onClick={() => onNavigate?.('usage')}>
          <span className="control-icon"><Icon name="users" size={17} /></span><span className="grow"><b>Account operations</b><small>{fmtInt(t.suspended + t.banned)} accounts need a status review</small></span><Icon name="chevRight" size={16} />
        </button>
        <button className="control-card" onClick={() => onNavigate?.('system')}>
          <span className="control-icon"><Icon name="gauge" size={17} /></span><span className="grow"><b>System operations</b><small>{operations?.brain?.status === 'running' ? `AI Brain is running ${operations.brain.stage ? `· ${operations.brain.stage}` : ''}` : 'Review dependencies and maintenance controls'}</small></span><Icon name="chevRight" size={16} />
        </button>
      </div>

      <div className="grid-2" >
        <div className="card">
          <div className="card-head"><div className="grow"><h3>Signups</h3><div className="sub">New accounts · last 30 days</div></div>
            <span className="badge">{fmtInt(t.new_30d)} total</span></div>
          <div className="card-pad"><BarChart series={data.signup_series} /></div>
        </div>
        <div className="card">
          <div className="card-head"><div className="grow"><h3>Plan distribution</h3><div className="sub">Accounts by tier</div></div></div>
          <div className="card-pad">
            <DistBar data={data.by_plan} colors={PLAN_COLORS} />
            <div className="divider" />
            <div className="row between">
              <span className="muted" >Sign-in method</span>
              <span className="row gap20" >
                {Object.entries(data.by_provider).map(([k, v]) => (
                  <span key={k}><b>{fmtInt(v)}</b> <span className="muted">{titleCase(k)}</span></span>
                ))}
              </span>
            </div>
          </div>
        </div>
      </div>

      {can('view_audit') && (
        <div className="card" >
          <div className="card-head"><div className="grow"><h3>Recent admin activity</h3><div className="sub">Last privileged actions across the back-office</div></div></div>
          {!audit ? <Loading rows={4} /> : audit.length === 0 ? (
            <div className="card-pad"><span className="muted">No admin actions recorded yet.</span></div>
          ) : (
            <div>
              {audit.map((e) => (
                <div key={e.id} className="row" >
                  <div className="av" >{(e.actor.name || '?').slice(0, 2).toUpperCase()}</div>
                  <div className="grow" >
                    <div ><b>{e.actor.name}</b> <span className="muted">{e.title.toLowerCase()}</span>
                      {e.target.label && <> · <span className="mono" >{e.target.label}</span></>}</div>
                  </div>
                  <span className="muted mono" >{timeAgo(e.ts)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </>
  )
}
