import React, { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../lib/api.js'
import { Icon } from '../lib/icons.jsx'
import { fmtInt, fmtDate, initials } from '../lib/format.js'
import { Loading, Empty, Pager } from '../ui/bits.jsx'
import { Drawer } from '../ui/Modal.jsx'
import { Badge } from '../ui/bits.jsx'

export default function Workspaces({ toast }) {
  const [q, setQ] = useState('')
  const [page, setPage] = useState(1)
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [openId, setOpenId] = useState(null)
  const deb = useRef(null)

  const fetchWs = () => {
    setLoading(true)
    api.workspaces({ q, page, page_size: 25 }).then(setData).catch((e) => toast.error(e)).finally(() => setLoading(false))
  }
  useEffect(() => { clearTimeout(deb.current); deb.current = setTimeout(fetchWs, q ? 260 : 0); return () => clearTimeout(deb.current) }, [q, page])
  useEffect(() => { setPage(1) }, [q])

  return (
    <>
      <div className="page-head">
        <span className="eyebrow">Organizations</span>
        <div className="page-head-row"><div className="grow"><h1>Workspaces</h1>
          <p>Every workspace (org) on the platform, its owner, members, integrations, and aggregate graph health.</p></div><button className="btn btn--sm" onClick={fetchWs} disabled={loading}><Icon name="refresh" size={14} /> Refresh</button></div>
      </div>

      <div className="tablewrap">
        <div className="tbar">
          <div className="searchbox grow">
            <Icon name="search" size={15} />
            <input className="input" placeholder="Search workspaces by name, slug, or owner…" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
        </div>
        {loading && !data ? <Loading /> : !data?.rows?.length ? (
          <Empty title="No workspaces" icon="building">Nothing matches that search.</Empty>
        ) : (
          <table className="tbl">
            <thead><tr><th>Workspace</th><th>Company</th><th>Owner</th><th>Members</th><th>Created</th></tr></thead>
            <tbody>
              {data.rows.map((w) => (
                <tr key={w.id} onClick={() => setOpenId(w.id)}>
                  <td>
                    <div className="cell-id">
                      <div className="av" >{initials(w.name)}</div>
                      <div className="who"><b>{w.name}</b><span className="mono">/{w.slug}</span></div>
                    </div>
                  </td>
                  <td>{w.company_domain ? <div className="who"><b>{w.company_name || w.company_domain}</b><span className="mono">@{w.company_domain}</span></div> : <span className="muted">Individual</span>}</td>
                  <td><div >{w.owner_name || '—'}</div><div className="muted" >{w.owner_email}</div></td>
                  <td className="num">{fmtInt(w.members)}</td>
                  <td className="muted" >{fmtDate(w.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {data && <div className="tfoot"><span className="grow muted" >{fmtInt(data.total)} workspace{data.total === 1 ? '' : 's'}</span>
          <Pager page={data.page} totalPages={data.total_pages} onPage={setPage} /></div>}
      </div>
      {openId && <WorkspaceDrawer id={openId} toast={toast} onClose={() => setOpenId(null)} />}
    </>
  )
}

function WorkspaceDrawer({ id, toast, onClose }) {
  const [data, setData] = useState(null)
  useEffect(() => { api.workspace(id).then(setData).catch((e) => { toast.error(e); onClose() }) }, [id])
  const w = data?.workspace
  const tone = (value) => {
    const v = String(value || '').toLowerCase()
    return v === 'connected' || v === 'healthy' || v === 'enabled' ? 'ok' : v === 'error' || v === 'failed' ? 'bad' : 'warn'
  }
  return (
    <Drawer onClose={onClose} sub="Workspace · support-safe view" title={w?.name || 'Loading…'}
      badge={w && <Badge tone="accent">/{w.slug}</Badge>}>
      {!data ? <Loading rows={5} /> : <div className="stack">
        <div className="alert alert--accent"><Icon name="shield" className="a-ico" /><div>Support-safe workspace view. It shows membership and integration health only—never source records, credentials, or graph contents.</div></div>
        <div>
          <div className="lbl">Billing account</div>
          <div className="card card-pad">{data.company ? <div className="row gap8"><Icon name="building" size={16} /><div><b>{data.company.display_name || data.company.domain}</b><div className="muted mono">Company domain · @{data.company.domain}</div></div></div> : <div className="muted">Individual account · billed to the workspace owner</div>}</div>
        </div>
        <div>
          <div className="lbl">Workspace telemetry</div>
          <div className="workspace-telemetry">
            <Telemetry label="Signals" value={data.telemetry?.signals} />
            <Telemetry label="KG nodes" value={data.telemetry?.nodes} />
            <Telemetry label="KG edges" value={data.telemetry?.edges} />
            <Telemetry label="Topics" value={data.telemetry?.topics} />
          </div>
          <div className="workspace-brain"><span className={`health-dot ${data.telemetry?.status === 'healthy' ? '' : 'unavailable'}`} /><span>AI Brain</span><b>{data.telemetry?.brain?.status || 'unavailable'}</b>{data.telemetry?.brain?.stage && <span className="muted">· {data.telemetry.brain.stage}</span>}{data.telemetry?.brain?.updated_at && <span className="muted">· updated {fmtDate(data.telemetry.brain.updated_at, true)}</span>}</div>
        </div>
        <div>
          <div className="lbl">Owner</div>
          <div className="card card-pad"><div className="cell-id"><div className="av">{initials(data.owner.name, data.owner.email)}</div><div className="who"><b>{data.owner.name || 'Unknown owner'}</b><span>{data.owner.email || 'No email available'}</span></div>{data.owner.email_verified && <Badge tone="ok">Verified</Badge>}</div></div>
        </div>
        <div>
          <div className="lbl">Members · {fmtInt(data.members.length)}</div>
          <div className="card asset-list">{data.members.length ? data.members.map((m) => <div className="row between" key={m.id}><div className="cell-id"><div className="av">{initials(m.name, m.email)}</div><div className="who"><b>{m.name}</b><span>{m.email}</span></div></div><span className="row gap6"><Badge>{m.role}</Badge><Badge tone={m.email_verified ? 'ok' : 'warn'}>{m.email_verified ? 'Verified' : 'Unverified'}</Badge></span></div>) : <div className="muted">No members found.</div>}</div>
        </div>
        <div>
          <div className="lbl">Connected assets · {fmtInt(data.assets.integration_count)}</div>
          <div className="card asset-list">{data.assets.integrations.length ? data.assets.integrations.map((asset) => <div className="row between" key={asset.id}><div className="row gap8"><Icon name="plug" size={15} /><div><b>{asset.provider}</b><div className="muted">{asset.last_sync_at ? `Last sync ${fmtDate(asset.last_sync_at, true)}` : 'No sync timestamp'}</div></div></div><Badge tone={tone(asset.status)}>{asset.status}</Badge></div>) : <div className="muted">No connected integrations.</div>}</div>
        </div>
      </div>}
    </Drawer>
  )
}

function Telemetry({ label, value }) {
  return <div><span>{label}</span><b>{value == null ? '—' : fmtInt(value)}</b></div>
}
