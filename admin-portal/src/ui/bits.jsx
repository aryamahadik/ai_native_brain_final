// Small shared UI atoms: badges, status, spinner, empty/loading, KPI, bar-chart, pager, copyable.
import React, { useState } from 'react'
import { Icon } from '../lib/icons.jsx'
import { fmtInt, initials } from '../lib/format.js'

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
  const tone = { growth: 'accent', build: 'violet', enterprise: 'teal', internal: 'warn' }[plan] || ''
  return <Badge tone={tone}>{plan}</Badge>
}

export const Spinner = ({ size = 16 }) => (
  <svg className="spin" width={size} height={size} viewBox="0 0 24 24" fill="none" aria-label="Loading">
    <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity=".2" strokeWidth="3" />
    <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
  </svg>
)

export const Avatar = ({ name, email, size = 30 }) => (
  <div className="cell-id" style={{ display: 'inline-flex' }}>
    <div className="av" style={{ width: size, height: size, fontSize: size * 0.4 }}>{initials(name, email)}</div>
  </div>
)

export function Empty({ icon = 'search', title, children }) {
  return (
    <div className="empty">
      <Icon name={icon} size={34} />
      <h4>{title}</h4>
      {children && <p className="muted" style={{ maxWidth: 360, margin: '0 auto' }}>{children}</p>}
    </div>
  )
}

export function Loading({ rows = 6 }) {
  return (
    <div style={{ padding: 16 }}>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="skel" style={{ height: 44, marginBottom: 8 }} />
      ))}
    </div>
  )
}

export function Kpi({ label, value, suffix, delta, sub, accent }) {
  return (
    <div className="kpi">
      <div className="k-label">{label}</div>
      <div className="k-val" style={accent ? { color: 'var(--accent)' } : undefined}>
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
  const max = Math.max(1, ...series.map((s) => s.count))
  return (
    <div>
      <div className="bars" style={{ height }}>
        {series.map((s, i) => (
          <div key={i} className={`bar ${s.count === 0 ? 'muted' : ''}`}
            style={{ height: `${(s.count / max) * 100}%` }} title={`${s.date}: ${s.count}`} />
        ))}
      </div>
    </div>
  )
}

// horizontal distribution bar from {key:count}
export function DistBar({ data, colors }) {
  const total = Object.values(data).reduce((a, b) => a + b, 0) || 1
  const entries = Object.entries(data).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1])
  return (
    <div>
      <div style={{ display: 'flex', height: 14, border: '1px solid var(--line)', overflow: 'hidden' }}>
        {entries.map(([k, v]) => (
          <div key={k} title={`${k}: ${v}`} style={{ width: `${(v / total) * 100}%`, background: (colors && colors[k]) || 'var(--accent)' }} />
        ))}
      </div>
      <div className="legend" style={{ marginTop: 12 }}>
        {entries.map(([k, v]) => (
          <span className="lg" key={k}>
            <span className="sw" style={{ background: (colors && colors[k]) || 'var(--accent)' }} />
            {k} <b style={{ color: 'var(--ink)' }}>{fmtInt(v)}</b>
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
        ? <span key={'e' + i} className="muted" style={{ padding: '0 4px' }}>…</span>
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
    <button className="row gap6" onClick={copy} style={{ background: 'none', border: 0, color: 'inherit', cursor: 'pointer', maxWidth: '100%' }} title="Copy">
      <span className={mono ? 'mono truncate' : 'truncate'} style={{ fontSize: 12 }}>{children || value}</span>
      <Icon name={done ? 'check' : 'copy'} size={13} style={{ color: done ? 'var(--ok)' : 'var(--ink-4)', flex: 'none' }} />
    </button>
  )
}
