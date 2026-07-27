import React, { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../lib/api.js'
import { Icon } from '../lib/icons.jsx'
import { fmtInt, fmtLimit, initials } from '../lib/format.js'
import { Badge, BarChart, Empty, Kpi, Loading, Pager, PlanBadge, StatusBadge } from '../ui/bits.jsx'

const toneFor = (value) => value === 'blocked' ? 'bad' : value === 'near_limit' ? 'warn' : 'ok'
const labelFor = (value) => value === 'blocked' ? 'At limit' : value === 'near_limit' ? 'Near limit' : 'Healthy'

export default function Usage({ can, toast, onNavigate }) {
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const debounce = useRef(null)

  const load = useCallback(() => {
    setLoading(true)
    api.usage({ q: query, page, page_size: 50 }).then(setData).catch((error) => toast.error(error)).finally(() => setLoading(false))
  }, [query, page, toast])

  useEffect(() => {
    clearTimeout(debounce.current)
    debounce.current = setTimeout(load, query ? 240 : 0)
    return () => clearTimeout(debounce.current)
  }, [load, query])
  useEffect(() => setPage(1), [query])

  const summary = data?.summary || {}
  const analytics = data?.user_analytics || {}
  const statuses = analytics.status_counts || {}
  const canOpenUser = can('view_users')
  return <>
    <div className="page-head">
      <span className="eyebrow">Account & capacity management</span>
      <div className="page-head-row"><div className="grow"><h1>Usage & quotas</h1>
        <p>Person-level platform analytics and live entitlement consumption in one place. Company seats count as users; capacity remains owned by the company account.</p></div>
        <button className="btn btn--sm" onClick={load} disabled={loading}><Icon name="refresh" size={14} /> Refresh</button>
      </div>
    </div>

    <section className="usage-analytics" aria-label="Account analytics">
      <div className="usage-analytics__head"><span className="eyebrow">Account analytics</span><span className="muted">Every registered person · company members included</span></div>
      <div className="kpis">
        <Kpi label="Total users" value={fmtInt(analytics.users || 0)} sub="All registered people" />
        <Kpi label="Active · 30d" value={fmtInt(analytics.active_30d || 0)} sub="Signed in during the last 30 days" />
        <Kpi label="New this week" value={fmtInt(analytics.new_7d || 0)} sub={`${fmtInt(analytics.new_30d || 0)} signups in 30 days`} accent />
        <Kpi label="Verified users" value={fmtInt(analytics.verified || 0)} sub={`${fmtInt(statuses.suspended || 0)} suspended · ${fmtInt(statuses.banned || 0)} banned`} />
      </div>
      <div className="usage-analytics__detail">
        <div className="usage-signups"><div className="row between"><span className="lbl">Signups · last 30 days</span><span className="muted mono">{fmtInt(analytics.new_30d || 0)} total</span></div><BarChart series={analytics.signup_series || []} height={62} /></div>
        <div className="usage-account-health"><span className="lbl">Account health</span><div className="row gap8 wrap"><Badge tone="ok">{fmtInt(statuses.active || 0)} active</Badge>{Number(statuses.suspended || 0) > 0 && <Badge tone="warn">{fmtInt(statuses.suspended)} suspended</Badge>}{Number(statuses.banned || 0) > 0 && <Badge tone="bad">{fmtInt(statuses.banned)} banned</Badge>}<Badge tone="accent">{fmtInt(analytics.paying_accounts || 0)} paying accounts</Badge></div><span className="muted">Quota rows below represent billable company or individual accounts.</span></div>
      </div>
    </section>

    <div className="usage-section-head"><span className="eyebrow">Capacity analytics</span><span className="muted">Shared company quotas and individual quotas</span></div>
    <div className="kpis">
      <Kpi label="Signals today" value={fmtInt(summary.signals_today || 0)} sub="Across company and individual accounts" />
      <Kpi label="Scrapes today" value={fmtInt(summary.scrapes_today || 0)} sub="Usage-metered scrape events" />
      <Kpi label="Near quota" value={fmtInt(summary.near_limit || 0)} accent sub="At or above 80% of a defined limit" />
      <Kpi label="At a hard limit" value={fmtInt(summary.blocked || 0)} sub="Needs an entitlement decision" />
    </div>

    <div className="usage-guide">
      <Icon name="gauge" size={18} /><div><b>Company-first billing.</b><span>A company appears by its domain name. Its owner administers the account, while all joined seats consume the shared plan and limits.</span></div>
    </div>

    <div className="tablewrap">
      <div className="tbar"><div className="searchbox grow"><Icon name="search" size={15} />
        <input className="input" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search company, domain, owner, or email…" />
      </div><span className="muted mono">{data ? `${fmtInt(data.total)} accounts` : 'Loading…'}</span></div>

      {loading && !data ? <Loading rows={8} /> : !data?.rows?.length ? <Empty title="No account usage found" icon="gauge">Try a different name or email.</Empty> : <div className="tablescroll"><table className="tbl usage-table">
        <thead><tr><th>Domain / account</th><th>Account type</th><th>Owner</th><th>Plan</th><th>Signals today</th><th>Workspaces</th><th>Seats</th><th>Scrapes</th><th>Capacity</th><th></th></tr></thead>
        <tbody>{data.rows.map((row) => <tr key={row.id} className={canOpenUser ? 'clickable' : 'is-disabled'} onClick={canOpenUser ? () => onNavigate?.('user-detail', { id: row.owner_id }) : undefined}>
          <td><div className="cell-id"><div className="av">{initials(row.company_name || row.owner_name, row.domain || row.owner_email)}</div><div className="who"><b>{row.company_name || row.owner_name}</b><span>{row.account_type === 'company' ? `Company domain · @${row.domain}` : row.account_type === 'unverified_work_email' ? 'Work email awaiting verification' : row.account_type === 'company_setup_pending' ? 'Work email verified · company starts with first plan' : 'Individual account'}</span></div></div></td>
          <td><AccountType type={row.account_type} /></td>
          <td><div className="who"><b>{row.owner_name}</b><span>{row.owner_email}</span></div></td>
          <td><PlanBadge plan={row.plan} /></td>
          <td><QuotaCell used={row.signals_today} limit={row.signals_limit} /></td>
          <td><QuotaCell used={row.workspaces_used} limit={row.workspaces_limit} compact /></td>
          <td><QuotaCell used={row.seats_used} limit={row.seats_limit} compact /><span className="usage-members">{fmtInt(row.member_count || 0)} joined</span></td>
          <td className="num">{fmtInt(row.scrapes_today)}</td>
          <td><span className="row gap6"><Badge tone={toneFor(row.attention)}>{labelFor(row.attention)}</Badge>{row.overridden && <Badge tone="accent" icon="bolt">Override</Badge>}</span></td>
          <td className="right">{canOpenUser && <Icon name="chevRight" size={15} />}</td>
        </tr>)}</tbody>
      </table></div>}
      {data && <div className="tfoot"><span className="grow muted">Companies and individual accounts are ordered by the highest active quota pressure.</span><Pager page={data.page} totalPages={data.total_pages} onPage={setPage} /></div>}
    </div>
  </>
}

function QuotaCell({ used, limit, compact = false }) {
  const finite = limit !== null && limit !== undefined && Number(limit) > 0
  const ratio = finite ? Math.min(1, Number(used || 0) / Number(limit)) : 0
  return <div className={`quota-cell ${compact ? 'quota-cell--compact' : ''}`}>
    <span className="num"><b>{fmtInt(used || 0)}</b><span className="muted"> / {fmtLimit(limit)}</span></span>
    {finite && <span className={`quota-track ${ratio >= 1 ? 'is-full' : ratio >= .8 ? 'is-warn' : ''}`}><i style={{ width: `${Math.max(3, ratio * 100)}%` }} /></span>}
  </div>
}

function AccountType({ type }) {
  if (type === 'company') return <Badge tone="accent" icon="building">Company</Badge>
  if (type === 'individual') return <Badge>Individual</Badge>
  if (type === 'unverified_work_email') return <Badge tone="warn">Work email</Badge>
  return <Badge tone="warn">Company pending</Badge>
}
