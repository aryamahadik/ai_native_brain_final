// Small shared UI atoms: badges, status, spinner, empty/loading, KPI, bar-chart, pager, copyable.
import React, { useState } from 'react'
import { Icon } from '../lib/icons.jsx'
import { fmtInt, fmtDate, initials, timeAgo } from '../lib/format.js'

export const Badge = ({ tone = '', children, icon }) => (
  <span className={`badge ${tone ? 'badge--' + tone : ''}`}>
    {icon && <Icon name={icon} size={11} />}{children}
  </span>
)

export function StatusBadge({ status }) {
  const map = {
    active: ['ok', 'Active'], suspended: ['warn', 'Suspended'], banned: ['bad', 'Banned'],
  }
  const [tone, label] = map[status] || ['', status || 'Unknown']
  return <span className={`sdot is-${status}`}>{label}</span>
}

export const PlanBadge = ({ plan }) => {
  if (!plan) return <span className="badge">No plan</span>
  const tone = { starter: '', growth: 'accent', build: 'violet', enterprise: 'teal', internal: 'warn' }[plan] || ''
  return <Badge tone={tone}>{plan}</Badge>
}

// Themed checkbox (used for bulk-select). Pass indeterminate for a header "some selected" state.
export function Checkbox({ checked, indeterminate, onChange, disabled, 'aria-label': ariaLabel }) {
  const ref = React.useRef(null)
  React.useEffect(() => { if (ref.current) ref.current.indeterminate = !!indeterminate }, [indeterminate])
  return (
    <label className="chk" onClick={(e) => e.stopPropagation()}>
      <input ref={ref} type="checkbox" checked={!!checked} disabled={disabled} aria-label={ariaLabel}
        onChange={(e) => onChange?.(e.target.checked)} />
      <span className="bx"><Icon name="check" size={12} /></span>
    </label>
  )
}

// Compact stat card with an accent icon (overview / companies / detail summaries).
export function StatCard({ icon, label, value }) {
  return (
    <div className="statcard">
      <div className="l">{icon && <Icon name={icon} size={13} />}{label}</div>
      <div className="v">{value}</div>
    </div>
  )
}

export const Spinner = ({ size = 16 }) => (
  <span className="spinner" style={{ width: size, height: size }} aria-label="Loading" role="status" />
)

// Where a "last active" timestamp came from. Shown in the tooltip so an operator can judge the
// number instead of being asked to trust it — "login" in particular means we have no evidence of use
// SINCE that sign-in, which reads very differently from a heartbeat 20 seconds ago.
export const ACTIVITY_SOURCE = {
  presence: 'live heartbeat from the app',
  request: 'a signed-in request to the platform',
  login: 'their sign-in — nothing recorded since',
}

// THE "Last active" CELL — one renderer for every surface that shows it, so People, Admins & roles
// and the user drawer can never drift apart again. `at` is the MERGED timestamp the backend resolves
// (presence heartbeat ∪ authenticated request ∪ sign-in), never the raw login date.
export function LastActive({ at, source, online, withDate = false }) {
  if (online) {
    return (
      <span className="lastact is-online" title={`Active right now · ${ACTIVITY_SOURCE.presence}`}>
        <span className="lastact__dot" aria-hidden="true" />Online now
      </span>
    )
  }
  if (!at) {
    return <span className="lastact is-never" title="No sign-in and no recorded activity">Never</span>
  }
  const why = ACTIVITY_SOURCE[source] || 'recorded activity'
  return (
    <span className="lastact" title={`${fmtDate(at, true)} · from ${why}`}>
      {timeAgo(at)}{withDate && <span className="lastact__sub">{fmtDate(at, true)}</span>}
    </span>
  )
}

export const Avatar = ({ name, email, size = 30 }) => (
  <div className="cell-id" >
    <div className="av" >{initials(name, email)}</div>
  </div>
)

export function Empty({ icon = 'search', title, children }) {
  return (
    <div className="empty">
      <Icon name={icon} size={34} />
      <h4>{title}</h4>
      {children && <p className="muted" >{children}</p>}
    </div>
  )
}

export function Loading({ rows = 6 }) {
  return (
    <div >
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="skel"  />
      ))}
    </div>
  )
}

export function Kpi({ label, value, suffix, delta, sub, accent, icon }) {
  return (
    <div className={`kpi ${accent ? 'kpi--accent' : ''}`}>
      <div className="k-label">{icon && <Icon name={icon} size={14} />}{label}</div>
      <div className="k-val" >
        {value}{suffix && <small> {suffix}</small>}
      </div>
      {delta != null && (
        <span className={`k-delta ${delta >= 0 ? 'up' : 'down'}`}>
          <Icon name={delta >= 0 ? 'arrowUp' : 'arrowDown'} size={12} />{Math.abs(delta)}
        </span>
      )}
      {sub && <span className="k-sub">{sub}</span>}
    </div>
  )
}

// hand-rolled bar chart from a [{date,count}] series
export function BarChart({ series, height = 130 }) {
  const clean = Array.isArray(series) ? series : []
  const max = Math.max(1, ...clean.map((s) => Number(s.count) || 0))
  return (
    <div className="chart" style={{ '--chart-h': `${height}px` }}>
      <div className="bars">
        {clean.map((s, i) => {
          const value = Number(s.count) || 0
          return <div key={i} className={`bar ${value === 0 ? 'muted' : ''}`}
             style={{ height: `${Math.max(value ? 7 : 2, (value / max) * 100)}%` }} title={`${s.date}: ${value}`} />
        })}
      </div>
      <div className="chart-axis"><span>{clean[0]?.date || '—'}</span><span>{clean.at(-1)?.date || 'Today'}</span></div>
    </div>
  )
}

// horizontal distribution bar from {key:count}
export function DistBar({ data, colors }) {
  const total = Object.values(data).reduce((a, b) => a + b, 0) || 1
  const entries = Object.entries(data).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1])
  return (
    <div className="distbar">
      <div className="distbar__track" aria-label="Plan distribution">
        {entries.map(([k, v]) => (
          <span key={k} title={`${k}: ${v}`} style={{ flexGrow: Number(v), background: colors?.[k] || 'var(--ink-4)' }} />
        ))}
      </div>
      <div className="legend" >
        {entries.map(([k, v]) => (
          <span className="lg" key={k}>
            <span className="sw" style={{ background: colors?.[k] || 'var(--ink-4)' }} />
            {k} <b >{fmtInt(v)}</b>
          </span>
        ))}
      </div>
    </div>
  )
}

export function Pager({ page, totalPages, onPage }) {
  if (totalPages <= 1) return null
  const nums = []
  const add = (n) => nums.push(n)
  const win = 2
  for (let i = 1; i <= totalPages; i++) {
    if (i === 1 || i === totalPages || (i >= page - win && i <= page + win)) add(i)
    else if (nums[nums.length - 1] !== '…') add('…')
  }
  return (
    <div className="pager">
      <button disabled={page <= 1} onClick={() => onPage(page - 1)}>Prev</button>
      {nums.map((n, i) => n === '…'
        ? <span key={'e' + i} className="muted" >…</span>
        : <button key={n} className={n === page ? 'on' : ''} onClick={() => onPage(n)}>{n}</button>)}
      <button disabled={page >= totalPages} onClick={() => onPage(page + 1)}>Next</button>
    </div>
  )
}

export function SectionLabel({ children, right }) {
  return (
    <div className="sectionlabel">
      <span className="eyebrow">{children}</span>
      <span className="rule" />
      {right}
    </div>
  )
}

export function Copyable({ value, mono = true, children }) {
  const [done, setDone] = useState(false)
  const copy = () => {
    navigator.clipboard?.writeText(value).then(() => { setDone(true); setTimeout(() => setDone(false), 1100) })
  }
  return (
    <button className="row gap6" onClick={copy}  title="Copy">
      <span className={mono ? 'mono truncate' : 'truncate'} >{children || value}</span>
      <Icon name={done ? 'check' : 'copy'} size={13}  />
    </button>
  )
}
