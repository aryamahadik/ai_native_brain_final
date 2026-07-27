import React, { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../lib/api.js'
import { Icon } from '../lib/icons.jsx'
import { fmtInt, fmtDate, initials } from '../lib/format.js'
import { Loading, Empty, Pager, Badge } from '../ui/bits.jsx'
import { Drawer } from '../ui/Modal.jsx'

// Workspaces = every org on the platform. The drawer is a support-safe lens: membership +
// integration health only, never source records. Every owner/member row is a front door to
// that person's full account record — support jumps straight from "which workspace" to "which seat".
export default function Workspaces({ toast, onNavigate }) {
  const [q, setQ] = useState('')
  const [page, setPage] = useState(1)
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [openId, setOpenId] = useState(null)
  const deb = useRef(null)

  const fetchWs = useCallback(() => {
    setLoading(true)
    api.workspaces({ q, page, page_size: 25 }).then(setData).catch((e) => toast.error(e)).finally(() => setLoading(false))
  }, [q, page])

  useEffect(() => { clearTimeout(deb.current); deb.current = setTimeout(fetchWs, q ? 260 : 0); return () => clearTimeout(deb.current) }, [fetchWs])
  useEffect(() => { setPage(1) }, [q])

  return (
    <>
      <div className="page-head">
        <span className="eyebrow">Organizations</span>
        <div className="page-head-row">
          <div className="grow">
            <h1>Workspaces</h1>
            <p>Every workspace (org) on the platform, its owner, members, integrations, and aggregate graph health.</p>
          </div>
          <button className="btn btn--sm" onClick={fetchWs} disabled={loading}><Icon name="refresh" size={14} /> Refresh</button>
        </div>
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
          <div className="tablescroll">
            <table className="tbl">
              <thead>
                <tr><th>Workspace</th><th>Company</th><th>Owner</th><th>Members</th><th>Created</th><th></th></tr>
              </thead>
              <tbody>
                {data.rows.map((w) => (
                  <tr key={w.id} className="clickable" onClick={() => setOpenId(w.id)}>
                    <td>
                      <div className="cell-id">
                        <div className="av">{initials(w.name)}</div>
                        <div className="who"><b>{w.name}</b><span className="mono">/{w.slug}</span></div>
                      </div>
                    </td>
                    <td>{w.company_domain ? <div className="who"><b>{w.company_name || w.company_domain}</b><span className="mono">@{w.company_domain}</span></div> : <span className="muted">Individual</span>}</td>
                    <td><div>{w.owner_name || '—'}</div><div className="muted">{w.owner_email}</div></td>
                    <td className="num">{fmtInt(w.members)}</td>
                    <td className="muted">{fmtDate(w.created_at)}</td>
                    <td className="right"><Icon name="chevRight" size={15} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data && (
          <div className="tfoot">
            <span className="grow muted">{fmtInt(data.total)} workspace{data.total === 1 ? '' : 's'}</span>
            <Pager page={data.page} totalPages={data.total_pages} onPage={setPage} />
          </div>
        )}
      </div>

      {openId && (
        <WorkspaceDrawer id={openId} toast={toast} onClose={() => setOpenId(null)}
          onOpenUser={(uid) => { setOpenId(null); onNavigate?.('user-detail', { id: uid }) }} />
      )}
    </>
  )
}

function WorkspaceDrawer({ id, toast, onClose, onOpenUser }) {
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
        <div className="alert alert--accent">
          <Icon name="shield" className="a-ico" />
          <div>Support-safe workspace view. It shows membership and integration health only — never source records, credentials, or graph contents.</div>
        </div>

        <div>
          <div className="lbl" style={{ marginBottom: 8 }}>Billing account</div>
          <div className="card card-pad">
            {data.company ? (
              <div className="row gap8">
                <Icon name="building" size={16} />
                <div><b>{data.company.display_name || data.company.domain}</b><div className="muted mono">Company domain · @{data.company.domain}</div></div>
              </div>
            ) : <div className="muted">Individual account · billed to the workspace owner</div>}
          </div>
        </div>

        <div>
          <div className="lbl" style={{ marginBottom: 8 }}>Workspace telemetry</div>
          <div className="workspace-telemetry">
            <Telemetry label="Signals" value={data.telemetry?.signals} />
            <Telemetry label="KG nodes" value={data.telemetry?.nodes} />
            <Telemetry label="KG edges" value={data.telemetry?.edges} />
            <Telemetry label="Topics" value={data.telemetry?.topics} />
          </div>
          <div className="workspace-brain">
            <span className={`health-dot ${data.telemetry?.status === 'healthy' ? '' : 'unavailable'}`} />
            <span>AI Brain</span><b>{data.telemetry?.brain?.status || 'unavailable'}</b>
            {data.telemetry?.brain?.stage && <span className="muted">· {data.telemetry.brain.stage}</span>}
            {data.telemetry?.brain?.updated_at && <span className="muted">· updated {fmtDate(data.telemetry.brain.updated_at, true)}</span>}
          </div>
        </div>

        <div>
          <div className="lbl" style={{ marginBottom: 8 }}>Owner</div>
          {data.owner?.id ? (
            <button type="button" className="card company-member-row" style={{ borderRadius: 'var(--r-lg)' }} onClick={() => onOpenUser?.(data.owner.id)}>
              <span className="cell-id">
                <span className="av">{initials(data.owner.name, data.owner.email)}</span>
                <span className="who"><b>{data.owner.name || 'Unknown owner'}</b><span>{data.owner.email || 'No email available'}</span></span>
              </span>
              <span className="row gap6 wrap">
                {data.owner.email_verified && <Badge tone="ok">Verified</Badge>}
                <Icon name="chevRight" size={15} />
              </span>
            </button>
          ) : <div className="card card-pad muted">Owner record unavailable.</div>}
        </div>

        <div>
          <div className="lbl" style={{ marginBottom: 8 }}>Members · {fmtInt(data.members.length)}</div>
          <div className="card asset-list">
            {data.members.length ? data.members.map((m) => (
              <button type="button" className="company-member-row" key={m.id} onClick={() => onOpenUser?.(m.id)}>
                <span className="cell-id">
                  <span className="av">{initials(m.name, m.email)}</span>
                  <span className="who"><b>{m.name}</b><span>{m.email}</span></span>
                </span>
                <span className="row gap6 wrap">
                  <Badge tone="accent">{m.role}</Badge>
                  {m.seat_type && <Badge>{m.seat_type}</Badge>}
                  <Badge tone={m.email_verified ? 'ok' : 'warn'}>{m.email_verified ? 'Verified' : 'Unverified'}</Badge>
                  <Icon name="chevRight" size={15} />
                </span>
              </button>
            )) : <div className="company-members__empty">No members found.</div>}
          </div>
          <div className="muted" style={{ fontSize: 11.5, marginTop: 8 }}>Open any member to manage their account.</div>
        </div>

        <div>
          <div className="lbl" style={{ marginBottom: 8 }}>Connected assets · {fmtInt(data.assets.integration_count)}</div>
          <div className="card asset-list">
            {data.assets.integrations.length ? data.assets.integrations.map((asset) => (
              <div className="row between" key={asset.id}>
                <div className="row gap8">
                  <Icon name="plug" size={15} />
                  <div><b>{asset.provider}</b><div className="muted">{asset.last_sync_at ? `Last sync ${fmtDate(asset.last_sync_at, true)}` : 'No sync timestamp'}</div></div>
                </div>
                <Badge tone={tone(asset.status)}>{asset.status}</Badge>
              </div>
            )) : <div className="muted">No connected integrations.</div>}
          </div>
        </div>
      </div>}
    </Drawer>
  )
}

function Telemetry({ label, value }) {
  return <div><span>{label}</span><b>{value == null ? '—' : fmtInt(value)}</b></div>
}
