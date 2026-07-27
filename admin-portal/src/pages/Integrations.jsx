import React, { useEffect, useState } from 'react'
import { api } from '../lib/api.js'
import { Icon } from '../lib/icons.jsx'
import { fmtDate, fmtInt } from '../lib/format.js'
import { Badge, Empty, Kpi, Loading } from '../ui/bits.jsx'

const tone = (status) => status === 'healthy' ? 'ok' : status === 'attention' ? 'bad' : 'warn'
const label = (status) => status === 'healthy' ? 'Healthy' : status === 'attention' ? 'Needs attention' : 'Disabled'

export default function Integrations({ toast }) {
  const [data, setData] = useState(null)
  const [filter, setFilter] = useState('all')
  const [loading, setLoading] = useState(true)
  const load = () => { setLoading(true); api.integrations().then(setData).catch((error) => toast.error(error)).finally(() => setLoading(false)) }
  useEffect(() => { load() }, [])
  const rows = (data?.rows || []).filter((row) => filter === 'all' || row.status === filter)
  const summary = data?.summary || {}
  return <>
    <div className="page-head"><span className="eyebrow">Ingestion operations</span>
      <div className="page-head-row"><div className="grow"><h1>Integration health</h1><p>A safe platform-wide view of connection state and sync recency. Credentials, selected fields, source payloads, and re-auth tokens never enter the admin browser.</p></div><button className="btn btn--sm" onClick={load} disabled={loading}><Icon name="refresh" size={14} /> Refresh</button></div>
    </div>
    <div className="kpis">
      <Kpi label="Connections" value={fmtInt(summary.total || 0)} sub="Configured platform connections" />
      <Kpi label="Healthy" value={fmtInt(summary.healthy || 0)} sub="No reported connection fault" />
      <Kpi label="Needs attention" value={fmtInt(summary.attention || 0)} accent sub="Review in the owning workspace" />
      <Kpi label="Disabled" value={fmtInt(summary.disabled || 0)} sub="Intentionally inactive" />
    </div>
    <div className="row gap8 wrap" style={{ margin: '2px 0 18px' }}>
      <button className={`chip ${filter === 'all' ? 'on' : ''}`} onClick={() => setFilter('all')}>All</button>
      <button className={`chip ${filter === 'attention' ? 'on' : ''}`} onClick={() => setFilter('attention')}>Needs attention</button>
      <button className={`chip ${filter === 'healthy' ? 'on' : ''}`} onClick={() => setFilter('healthy')}>Healthy</button>
      <button className={`chip ${filter === 'disabled' ? 'on' : ''}`} onClick={() => setFilter('disabled')}>Disabled</button>
    </div>
    <div className="tablewrap">
      {loading && !data ? <Loading rows={6} /> : !rows.length ? <Empty title="No integrations in this view" icon="plug">No connection metadata matches the selected status.</Empty> : (
        <div className="tablescroll">
          <table className="tbl">
            <thead><tr><th>Provider</th><th>Workspace</th><th>Health</th><th>Connection state</th><th>Last sync</th></tr></thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id || `${row.provider}-${row.workspace?.id || ''}`}>
                  <td><span className="row gap8"><Icon name="plug" size={15} /><b>{row.provider}</b></span></td>
                  <td>{row.workspace?.name ? <span>{row.workspace.name} <span className="muted mono">/{row.workspace.slug}</span></span> : <span className="muted">Shared platform connection</span>}</td>
                  <td><Badge tone={tone(row.status)}>{label(row.status)}</Badge></td>
                  <td className="mono muted">{row.source_status || '—'}</td>
                  <td className="muted">{row.last_sync_at ? fmtDate(row.last_sync_at, true) : 'No recorded sync'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
    <div className="usage-guide"><Icon name="shield" size={18} /><div><b>Safe by default.</b><span>Re-authentication and re-sync are intentionally performed in the original workspace until there is a server-side, audited admin action for them. This console does not receive integration secrets.</span></div></div>
  </>
}
