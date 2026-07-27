import React, { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../lib/api.js'
import { Icon } from '../lib/icons.jsx'
import { fmtInt, fmtDate, fmtMoney, timeAgo, initials, titleCase } from '../lib/format.js'
import { Select } from '../ui/Select.jsx'
import { Drawer } from '../ui/Modal.jsx'
import { StatusBadge, PlanBadge, Badge, Loading, Empty, Pager, StatCard } from '../ui/bits.jsx'

const SORT_OPTS = [
  { value: 'created_desc', label: 'Newest' },
  { value: 'created_asc', label: 'Oldest' },
  { value: 'seats_desc', label: 'Most seats' },
  { value: 'name_asc', label: 'Name A–Z' },
]

// Companies = verified business-domain billing entities. Each company groups the same-domain people
// who joined its workspaces ("seats"). This is the front door to managing those seat-holders: every
// person in the roster opens their full account record.
export default function Companies({ toast, onNavigate }) {
  const [q, setQ] = useState('')
  const [sort, setSort] = useState('created_desc')
  const [page, setPage] = useState(1)
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [openId, setOpenId] = useState(null)
  const deb = useRef(null)

  const fetchCompanies = useCallback(() => {
    setLoading(true)
    api.companies({ q, sort, page, page_size: 24 }).then(setData).catch((e) => toast.error(e)).finally(() => setLoading(false))
  }, [q, sort, page])

  useEffect(() => { clearTimeout(deb.current); deb.current = setTimeout(fetchCompanies, q ? 260 : 0); return () => clearTimeout(deb.current) }, [fetchCompanies])
  useEffect(() => { setPage(1) }, [q, sort])

  return (
    <>
      <div className="page-head">
        <span className="eyebrow">Organizations</span>
        <div className="page-head-row">
          <div className="grow">
            <h1>Companies</h1>
            <p>Every verified business account on the platform. Open a company to see its billing owner and the people seated in its workspaces — each opens their full account record.</p>
          </div>
          <button className="btn btn--sm" onClick={fetchCompanies} disabled={loading}><Icon name="refresh" size={14} /> Refresh</button>
        </div>
      </div>

      <div className="tbar" style={{ border: '1px solid var(--line)', borderRadius: 'var(--r-lg)', background: 'var(--surface)', marginBottom: 16 }}>
        <div className="searchbox grow">
          <Icon name="search" size={15} />
          <input className="input" placeholder="Search by company, domain, or owner…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <Select value={sort} onChange={setSort} options={SORT_OPTS} size="sm" />
      </div>

      {loading && !data ? <Loading rows={6} /> : !data?.rows?.length ? (
        <Empty title="No companies yet" icon="briefcase">A company appears here after a verified work-email account completes its first plan purchase for its domain.</Empty>
      ) : (
        <div className="company-grid">
          {data.rows.map((c) => (
            <button key={c.id} className="company-card" onClick={() => setOpenId(c.id)}>
              <div className="cc-head">
                <div className="cc-logo">{initials(c.display_name || c.domain)}</div>
                <div className="cc-name">
                  <b className="truncate">{c.display_name || c.domain}</b>
                  <span className="truncate">@{c.domain}</span>
                </div>
              </div>
              <div className="row gap6 wrap" style={{ marginTop: 12 }}>
                <PlanBadge plan={c.plan} />
                {c.owner_name && <span className="muted" style={{ fontSize: 12 }}>Owner · {c.owner_name}</span>}
              </div>
              <div className="cc-stats">
                <div className="cc-stat"><div className="n">{fmtInt(c.active_seats)}</div><div className="l">Seats</div></div>
                <div className="cc-stat"><div className="n">{fmtInt(c.registered_accounts)}</div><div className="l">Accounts</div></div>
                <div className="cc-stat"><div className="n">{fmtInt(c.workspaces)}</div><div className="l">Spaces</div></div>
              </div>
            </button>
          ))}
        </div>
      )}

      {data && data.total_pages > 1 && (
        <div className="row between wrap" style={{ marginTop: 18 }}>
          <span className="muted" style={{ fontSize: 12 }}>{fmtInt(data.total)} compan{data.total === 1 ? 'y' : 'ies'}</span>
          <Pager page={data.page} totalPages={data.total_pages} onPage={setPage} />
        </div>
      )}

      {openId && <CompanyDrawer id={openId} toast={toast} onClose={() => setOpenId(null)}
        onOpenUser={(uid) => { setOpenId(null); onNavigate?.('user-detail', { id: uid }) }} />}
    </>
  )
}

function CompanyDrawer({ id, toast, onClose, onOpenUser }) {
  const [data, setData] = useState(null)
  const [memberQuery, setMemberQuery] = useState('')
  useEffect(() => { api.company(id).then(setData).catch((e) => { toast.error(e); onClose() }) }, [id])

  const c = data?.company
  const members = data?.members || []
  const query = memberQuery.trim().toLowerCase()
  const visible = !query ? members : members.filter((m) => [m.name, m.email, m.relationship, ...(m.workspace_roles || [])]
    .some((v) => String(v || '').toLowerCase().includes(query)))

  const relTone = (r) => (r === 'owner' ? 'accent' : r === 'seat' ? 'ok' : 'warn')
  const relLabel = (r) => (r === 'owner' ? 'Owner' : r === 'seat' ? 'Seat' : 'Registered')

  return (
    <Drawer onClose={onClose} sub="Company · billing entity" title={c ? (c.display_name || c.domain) : 'Loading…'}
      badge={c && <Badge tone="accent">@{c.domain}</Badge>}>
      {!data ? <Loading rows={5} /> : (
        <div className="stack">
          <div className="alert alert--accent"><Icon name="briefcase" className="a-ico" /><div><b>{c.display_name}</b> is the verified billing account for <span className="mono">@{c.domain}</span>. Only the seats listed below have joined a company workspace — a shared domain alone never grants access.</div></div>

          <div className="statcards">
            <StatCard icon="seat" label="Active seats" value={fmtInt(data.stats?.active_seats)} />
            <StatCard icon="users" label="Domain accounts" value={fmtInt(data.stats?.registered_accounts)} />
            <StatCard icon="check" label="Verified" value={fmtInt(data.stats?.verified_accounts)} />
            <StatCard icon="building" label="Workspaces" value={fmtInt(data.stats?.workspaces_count)} />
          </div>

          <div>
            <div className="lbl" style={{ marginBottom: 8 }}>Billing owner</div>
            {data.owner ? (
              <button type="button" className="card company-member-row" style={{ borderRadius: 'var(--r-lg)' }} onClick={() => onOpenUser?.(data.owner.id)}>
                <span className="cell-id"><span className="av">{initials(data.owner.name, data.owner.email)}</span>
                  <span className="who"><b>{data.owner.name || 'Unknown owner'}</b><span>{data.owner.email}</span></span></span>
                <span className="row gap6 wrap">
                  {data.owner.status && <StatusBadge status={data.owner.status} />}
                  {data.owner.email_verified && <Badge tone="ok">Verified</Badge>}
                  <Icon name="chevRight" size={15} />
                </span>
              </button>
            ) : <div className="card card-pad muted">Owner record unavailable.</div>}
          </div>

          {data.billing && (
            <div>
              <div className="lbl" style={{ marginBottom: 8 }}>Billing</div>
              <div className="statrow">
                <div className="st"><div className="l">Plan</div><div className="v" style={{ fontSize: 15 }}><PlanBadge plan={data.billing.plan} /></div></div>
                <div className="st"><div className="l">MRR</div><div className="v">{data.billing.mrr != null ? fmtMoney(Math.round((data.billing.mrr || 0) * 100)) : '—'}</div></div>
                <div className="st"><div className="l">Credit</div><div className="v">{fmtMoney(data.billing.credits_cents)}</div></div>
                <div className="st"><div className="l">Discount</div><div className="v" style={{ fontSize: 15 }}>{data.billing.discount ? `${data.billing.discount.value}${data.billing.discount.type === 'percent' ? '%' : '$'} off` : '—'}</div></div>
              </div>
            </div>
          )}

          <div>
            <div className="company-members__head"><span className="lbl">Seats & domain accounts · {fmtInt(members.length)}</span><span className="muted mono">{fmtInt(visible.length)} shown</span></div>
            <div className="searchbox company-members__search"><Icon name="search" size={15} /><input className="input" value={memberQuery} onChange={(e) => setMemberQuery(e.target.value)} placeholder="Search name, email, seat, or role…" /></div>
            <div className="card">
              {visible.length ? visible.map((m) => (
                <button type="button" className="company-member-row" key={m.id} onClick={() => onOpenUser?.(m.id)}>
                  <span className="cell-id"><span className="av">{initials(m.name, m.email)}</span>
                    <span className="who"><b>{m.name}</b><span>{m.email}</span></span></span>
                  <span className="row gap6 wrap">
                    <Badge tone={relTone(m.relationship)}>{relLabel(m.relationship)}</Badge>
                    {m.status && m.status !== 'active' && <StatusBadge status={m.status} />}
                    {m.plan && <PlanBadge plan={m.plan} />}
                    {(m.workspace_roles || []).map((r) => <Badge key={r}>{r}</Badge>)}
                    {m.email_verified ? null : <Badge tone="warn">Unverified</Badge>}
                    <Icon name="chevRight" size={15} />
                  </span>
                </button>
              )) : <div className="company-members__empty">No account matches “{memberQuery}”.</div>}
            </div>
            <div className="muted" style={{ fontSize: 11.5, marginTop: 8 }}>Open any person to manage their profile, status, sessions, and access.</div>
          </div>

          {(data.workspaces || []).length > 0 && (
            <div>
              <div className="lbl" style={{ marginBottom: 8 }}>Workspaces · {fmtInt(data.workspaces.length)}</div>
              <div className="asset-list card" style={{ padding: 0 }}>
                {data.workspaces.map((w) => (
                  <div className="row between" key={w.id}>
                    <div className="cell-id"><span className="av"><Icon name="building" size={15} /></span>
                      <div className="who"><b>{w.name}</b><span className="mono">/{w.slug}</span></div></div>
                    <span className="row gap8"><Badge>{fmtInt(w.members)} member{w.members === 1 ? '' : 's'}</Badge><span className="muted" style={{ fontSize: 11 }}>{fmtDate(w.created_at)}</span></span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </Drawer>
  )
}
