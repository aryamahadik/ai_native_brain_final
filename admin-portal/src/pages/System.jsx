import React, { useEffect, useState } from 'react'
import { api } from '../lib/api.js'
import { Icon } from '../lib/icons.jsx'
import { Badge, Empty, Kpi, Loading } from '../ui/bits.jsx'

const healthTone = (status) => status === 'healthy' ? 'ok' : status === 'degraded' ? 'bad' : 'warn'

export default function System({ can, toast }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [settings, setSettings] = useState(null)
  const canManage = can('manage_settings')
  const load = () => {
    setError(null)
    api.operations().then(setData).catch((e) => { setError(e.message); toast.error(e) })
    if (can('view_users')) api.settings().then((r) => setSettings(r.settings || {})).catch(() => {})
  }
  useEffect(() => { load() }, [])
  const maintenance = !!settings?.maintenance_mode
  const toggleMaintenance = async () => {
    try {
      const next = !maintenance
      const result = await api.setSetting('maintenance_mode', next)
      setSettings(result.settings || {})
      toast.ok(next ? 'Maintenance mode enabled' : 'Maintenance mode disabled')
    } catch (e) { toast.error(e) }
  }
  if (error) return <Empty icon="alert" title="System status unavailable">{error}</Empty>
  if (!data) return <Loading rows={4} />
  const uptime = `${Math.floor((data.uptime_seconds || 0) / 3600)}h ${Math.floor(((data.uptime_seconds || 0) % 3600) / 60)}m`
  return (
    <>
      <div className="page-head">
        <span className="eyebrow">Operate</span>
        <div className="page-head-row"><div className="grow"><h1>System health</h1><p>Private operational checks for the admin control plane — deliberately free of credentials, database handles, and tenant data.</p></div>
          <button className="btn btn--sm" onClick={load}><Icon name="refresh" size={14} /> Refresh</button></div>
      </div>

      {data.status && (
        <div className={`ops-strip ${data.status === 'healthy' ? 'is-healthy' : 'is-degraded'}`}>
          <div className="ops-state">
            <span className="ops-dot" />
            <div>
              <b>{data.status === 'healthy' ? 'All control-plane systems operational' : 'A dependency needs attention'}</b>
              <small>Read-only probes · app uptime {uptime}</small>
            </div>
          </div>
          <div className="ops-summary">
            {data.brain?.status && <span>AI Brain <b>{data.brain.status}</b></span>}
            {data.runtime?.load_1m != null && <span>Load <b>{data.runtime.load_1m}</b></span>}
            {data.runtime?.disk_used_percent != null && <span>Disk <b>{data.runtime.disk_used_percent}%</b></span>}
          </div>
        </div>
      )}

      <div className="kpis">
        <Kpi label="Application uptime" value={uptime} sub="Current application process" />
        <Kpi label="Host load · 1m" value={data.runtime?.load_1m ?? '—'} sub="Coarse runtime pressure" />
        <Kpi label="Disk used" value={data.runtime?.disk_used_percent == null ? '—' : `${data.runtime.disk_used_percent}%`} sub="Capacity signal" />
        <Kpi label="AI Brain" value={data.brain?.status || '—'} sub={data.brain?.stage || 'No active stage'} />
      </div>

      <div className="grid-2">
        <div className="card">
          <div className="card-head"><div className="grow"><h3>Dependencies</h3><div className="sub">Harmless, read-only probes</div></div><Badge tone={healthTone(data.status)}>{data.status}</Badge></div>
          <div className="asset-list">
            {(data.components || []).map((item) => (
              <div className="row between" key={item.name}>
                <div className="row gap8"><span className={`health-dot ${item.status}`} /><b>{item.name}</b></div>
                <Badge tone={healthTone(item.status)}>{item.status}</Badge>
              </div>
            ))}
          </div>
        </div>
        <div className="card">
          <div className="card-head"><div className="grow"><h3>Deployment safeguards</h3><div className="sub">Controls that keep the admin surface defensible</div></div></div>
          <ul className="security-list">
            <li><Icon name="check" size={15} /><span><b>Server-enforced RBAC</b><small>Deny-by-default permissions are checked by every API route.</small></span></li>
            <li><Icon name="check" size={15} /><span><b>Immutable admin audit</b><small>Privileged changes retain actor, target, reason, and outcome.</small></span></li>
            <li><Icon name="check" size={15} /><span><b>Credential-safe views</b><small>Health and workspace views deliberately omit secrets and raw customer data.</small></span></li>
            <li><Icon name="shield" size={15} /><span><b>Public deployment requirement</b><small>Enforce phishing-resistant MFA and protected central audit retention.</small></span></li>
          </ul>
        </div>
      </div>

      {canManage && (
        <div className="card maintenance-card">
          <div className="card-head"><div className="grow"><h3>Maintenance mode</h3><div className="sub">Use an announcement before starting planned work. This change is audited.</div></div><Badge tone={maintenance ? 'warn' : 'ok'}>{maintenance ? 'Enabled' : 'Disabled'}</Badge></div>
          <div className="card-pad row between">
            <span className="muted">This flag is intentionally separate from deployment orchestration.</span>
            <button className={`btn ${maintenance ? 'btn--danger' : 'btn--accent'}`} onClick={toggleMaintenance}>{maintenance ? 'Disable maintenance mode' : 'Enable maintenance mode'}</button>
          </div>
        </div>
      )}
    </>
  )
}
