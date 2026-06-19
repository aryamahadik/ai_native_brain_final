import React, { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../lib/api.js'
import { Icon } from '../lib/icons.jsx'
import { fmtInt, fmtDate, initials } from '../lib/format.js'
import { Loading, Empty, Pager } from '../ui/bits.jsx'

export default function Workspaces({ toast }) {
  const [q, setQ] = useState('')
  const [page, setPage] = useState(1)
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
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
          <p>Every workspace (org) on the platform, its owner, and its members.</p></div></div>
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
            <thead><tr><th>Workspace</th><th>Owner</th><th>Members</th><th>Created</th></tr></thead>
            <tbody>
              {data.rows.map((w) => (
                <tr key={w.id} style={{ cursor: 'default' }}>
                  <td>
                    <div className="cell-id">
                      <div className="av" style={{ background: 'var(--surface-2)', color: 'var(--ink-2)', borderColor: 'var(--line-2)' }}>{initials(w.name)}</div>
                      <div className="who"><b>{w.name}</b><span className="mono">/{w.slug}</span></div>
                    </div>
                  </td>
                  <td><div style={{ fontSize: 13 }}>{w.owner_name || '—'}</div><div className="muted" style={{ fontSize: 11.5 }}>{w.owner_email}</div></td>
                  <td className="num">{fmtInt(w.members)}</td>
                  <td className="muted" style={{ fontSize: 12.5 }}>{fmtDate(w.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {data && <div className="tfoot"><span className="grow muted" style={{ fontSize: 12.5 }}>{fmtInt(data.total)} workspace{data.total === 1 ? '' : 's'}</span>
          <Pager page={data.page} totalPages={data.total_pages} onPage={setPage} /></div>}
      </div>
    </>
  )
}
