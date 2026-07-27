import React, { useCallback, useEffect, useState } from 'react'
import { api } from '../lib/api.js'
import { Icon } from '../lib/icons.jsx'
import { fmtInt, fmtDollars, timeAgo, PLAN_COLORS, titleCase } from '../lib/format.js'
import { Kpi, BarChart, DistBar, StatCard, Loading, Empty, SectionLabel } from '../ui/bits.jsx'

// key must match the onNavigate section id the shell understands; perm gates visibility.
const JUMP_CARDS = [
  { key: 'users', perm: 'view_users', icon: 'users', title: 'People', sub: 'Search, edit, and manage every account' },
  { key: 'companies', perm: 'view_users', icon: 'building', title: 'Companies', sub: 'Organizations grouped by domain' },
  { key: 'workspaces', perm: 'view_users', icon: 'layers', title: 'Workspaces', sub: 'Every workspace on the platform' },
  { key: 'usage', perm: 'view_analytics', icon: 'gauge', title: 'Usage & quotas', sub: 'Seats, limits, and capacity pressure' },
  { key: 'plans', perm: 'view_billing', icon: 'creditcard', title: 'Plans', sub: 'Tiers, pricing, and overrides' },
  { key: 'audit', perm: 'view_audit', icon: 'history', title: 'Audit log', sub: 'Every privileged action, timestamped' },
]

const PROVIDER_ICON = { google: 'globe', password: 'key' }

export default function Overview({ can, toast, onNavigate }) {
  const [data, setData] = useState(null)
  const [operations, setOperations] = useState(null)
  const [err, setErr] = useState(null)
  const [refreshing, setRefreshing] = useState(false)

  const load = useCallback((silent) => {
    if (!silent) setRefreshing(true)
    setErr(null)
    api.overview()
      .then(setData)
      .catch((e) => { setErr(e.message); toast.error(e) })
      .finally(() => setRefreshing(false))
    api.operations().then(setOperations).catch(() => setOperations(null))
  }, [toast])

  useEffect(() => { load(false) }, [load])

  if (err && !data) return <Empty icon="alert" title="Couldn't load metrics">{err}</Empty>
  if (!data) return <Loading rows={4} />

  const t = data.totals || {}
  const status = data.status_counts || {}
  const providers = data.by_provider || {}
  const jumpCards = JUMP_CARDS.filter((c) => can(c.perm))
  const needsAttention = (t.suspended || 0) + (t.banned || 0)

  return (
    <>
      <div className="page-head">
        <span className="eyebrow">Platform</span>
        <div className="page-head-row">
          <div className="grow">
            <h1>Overview</h1>
            <p>A live read of every account, plan, and dollar across the platform.</p>
          </div>
          <div className="row gap8">
            {data.generated_at && <span className="muted mono" style={{ fontSize: 11.5 }}>Updated {timeAgo(data.generated_at)}</span>}
            <button className="btn btn--sm" disabled={refreshing} onClick={() => load(false)}>
              <Icon name="refresh" size={14} /> Refresh
            </button>
          </div>
        </div>
      </div>

      {operations && operations.status && (
        <div className={`ops-strip ${operations.status === 'healthy' ? 'is-healthy' : 'is-degraded'}`}>
          <div className="ops-state">
            <span className="ops-dot" />
            <div>
              <b>{operations.status === 'healthy' ? 'All control-plane systems operational' : 'A control-plane dependency needs attention'}</b>
              <small>Last checked just now · no tenant data or credentials are exposed here</small>
            </div>
          </div>
          {(operations.brain || operations.runtime) && (
            <div className="ops-summary">
              {operations.brain?.status && <span>AI Brain <b>{operations.brain.status}</b></span>}
              {operations.runtime?.disk_used_percent != null && <span>Disk <b>{operations.runtime.disk_used_percent}%</b></span>}
              {operations.runtime?.load_1m != null && <span>Load <b>{operations.runtime.load_1m}</b></span>}
            </div>
          )}
        </div>
      )}

      <div className="kpis">
        <Kpi label="Total users" value={fmtInt(t.users)} sub={`${fmtInt(t.verified)} verified`} />
        <Kpi label="Active · 30d" value={fmtInt(t.active_30d)} sub={`${fmtInt(t.new_7d)} new this week`} />
        <Kpi label="New · 7d" value={fmtInt(t.new_7d)} sub={`${fmtInt(t.new_30d)} in the last 30d`} />
        <Kpi label="Paying accounts" value={fmtInt(t.paying_accounts)} accent sub={`of ${fmtInt(t.users)} total`} />
        <Kpi label="Est. MRR" value={fmtDollars(data.mrr)} suffix="/mo" accent sub={`${fmtDollars(data.arr)} ARR`} />
        <Kpi label="ARR" value={fmtDollars(data.arr)} sub="annualized run-rate" />
        <Kpi label="Workspaces" value={fmtInt(t.workspaces)} sub="across all accounts" />
        <Kpi label="Needs attention" value={fmtInt(needsAttention)} sub={`${fmtInt(t.suspended)} suspended · ${fmtInt(t.banned)} banned`} />
      </div>

      <div className="grid-2">
        <div className="card">
          <div className="card-head">
            <div className="grow"><h3>Revenue &amp; plans</h3><div className="sub">Plan mix and recurring revenue</div></div>
          </div>
          <div className="card-pad">
            <DistBar data={data.by_plan || {}} colors={PLAN_COLORS} />
            <div className="divider" />
            <div className="statrow">
              <div className="st"><div className="l">MRR</div><div className="v">{fmtDollars(data.mrr)}</div></div>
              <div className="st"><div className="l">ARR</div><div className="v">{fmtDollars(data.arr)}</div></div>
              <div className="st"><div className="l">Paying</div><div className="v">{fmtInt(t.paying_accounts)}</div></div>
            </div>
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <div className="grow"><h3>Signups</h3><div className="sub">New accounts · last 30 days</div></div>
            <span className="badge">{fmtInt(t.new_30d)} total</span>
          </div>
          <div className="card-pad"><BarChart series={data.signup_series} /></div>
        </div>
      </div>

      <div className="grid-2">
        <div className="card">
          <div className="card-head"><div className="grow"><h3>Account status</h3><div className="sub">Where every account stands</div></div></div>
          <div className="card-pad">
            <div className="statcards">
              <StatCard icon="userCheck" label="Active" value={fmtInt(status.active)} />
              <StatCard icon="pause" label="Suspended" value={fmtInt(status.suspended)} />
              <StatCard icon="ban" label="Banned" value={fmtInt(status.banned)} />
            </div>
          </div>
        </div>

        <div className="card">
          <div className="card-head"><div className="grow"><h3>Sign-in method</h3><div className="sub">How accounts authenticate</div></div></div>
          <div className="card-pad">
            {Object.keys(providers).length === 0 ? (
              <span className="muted">No sign-in data yet.</span>
            ) : (
              <div className="statcards">
                {Object.entries(providers).map(([k, v]) => (
                  <StatCard key={k} icon={PROVIDER_ICON[k] || 'key'} label={titleCase(k)} value={fmtInt(v)} />
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {jumpCards.length > 0 && (
        <>
          <SectionLabel>Jump to</SectionLabel>
          <div className="control-grid">
            {jumpCards.map((c) => (
              <button key={c.key} className="control-card" onClick={() => onNavigate?.(c.key)}>
                <span className="control-icon"><Icon name={c.icon} size={17} /></span>
                <span className="grow"><b>{c.title}</b><small>{c.sub}</small></span>
                <Icon name="chevRight" size={16} />
              </button>
            ))}
          </div>
        </>
      )}
    </>
  )
}
