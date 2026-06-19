import React, { useEffect, useState } from 'react'
import { api } from '../lib/api.js'
import { Icon } from '../lib/icons.jsx'
import { fmtInt, fmtDollars, timeAgo, PLAN_COLORS, titleCase } from '../lib/format.js'
import { Kpi, BarChart, DistBar, Loading, Empty } from '../ui/bits.jsx'

export default function Overview({ toast, can }) {
  const [data, setData] = useState(null)
  const [audit, setAudit] = useState(null)
  const [err, setErr] = useState(null)

  useEffect(() => {
    api.overview().then(setData).catch((e) => { setErr(e.message); toast.error(e) })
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
          <button className="btn btn--sm" onClick={() => { setData(null); setErr(null); api.overview().then(setData).catch((e) => { setErr(e.message); toast.error(e) }) }}>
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

      <div className="grid-2" style={{ marginTop: 18 }}>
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
              <span className="muted" style={{ fontSize: 12.5 }}>Sign-in method</span>
              <span className="row gap20" style={{ fontSize: 12.5 }}>
                {Object.entries(data.by_provider).map(([k, v]) => (
                  <span key={k}><b>{fmtInt(v)}</b> <span className="muted">{titleCase(k)}</span></span>
                ))}
              </span>
            </div>
          </div>
        </div>
      </div>

      {can('view_audit') && (
        <div className="card" style={{ marginTop: 18 }}>
          <div className="card-head"><div className="grow"><h3>Recent admin activity</h3><div className="sub">Last privileged actions across the back-office</div></div></div>
          {!audit ? <Loading rows={4} /> : audit.length === 0 ? (
            <div className="card-pad"><span className="muted">No admin actions recorded yet.</span></div>
          ) : (
            <div>
              {audit.map((e) => (
                <div key={e.id} className="row" style={{ gap: 12, padding: '12px 20px', borderTop: '1px solid var(--line)' }}>
                  <div className="av" style={{ width: 28, height: 28, fontSize: 11 }}>{(e.actor.name || '?').slice(0, 2).toUpperCase()}</div>
                  <div className="grow" style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 13 }}><b>{e.actor.name}</b> <span className="muted">{e.title.toLowerCase()}</span>
                      {e.target.label && <> · <span className="mono" style={{ fontSize: 12 }}>{e.target.label}</span></>}</div>
                  </div>
                  <span className="muted mono" style={{ fontSize: 11 }}>{timeAgo(e.ts)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </>
  )
}
