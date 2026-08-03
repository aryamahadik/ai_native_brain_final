import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../lib/api.js'
import { Icon } from '../lib/icons.jsx'
import { fmtInt, fmtDate, initials } from '../lib/format.js'
import { Select } from '../ui/Select.jsx'
import { Modal } from '../ui/Modal.jsx'
import { ConfirmModal } from '../ui/Confirm.jsx'
import { StatusBadge, PlanBadge, Badge, Checkbox, Spinner, Loading, Empty, Pager, LastActive } from '../ui/bits.jsx'
import UserDrawer from './UserDrawer.jsx'

// How often the visible page re-reads itself so "Last active" stays true while you watch it. The
// backend answer is already live (a heartbeat lands every 35s); without this the table would just be
// a snapshot from whenever it was opened.
const LIVE_REFRESH_MS = 30000

const STATUS_OPTS = [
  { value: 'all', label: 'All statuses' },
  { value: 'active', label: 'Active', dot: 'var(--ok)' },
  { value: 'suspended', label: 'Suspended', dot: 'var(--warn)' },
  { value: 'banned', label: 'Banned', dot: 'var(--bad)' },
]
const SORT_OPTS = [
  { value: 'created_desc', label: 'Newest' },
  { value: 'created_asc', label: 'Oldest' },
  { value: 'last_active_desc', label: 'Last active' },
  { value: 'name_asc', label: 'Name A–Z' },
  { value: 'email_asc', label: 'Email A–Z' },
]
// How an account reaches the product. Most people arrive through a SEAT on someone else's paid
// workspace — they own nothing and hold no subscription of their own, which is exactly why the
// table used to render them as "No plan / 0".
const REL_OPTS = [
  { value: 'all', label: 'Everyone' },
  { value: 'owner', label: 'Workspace owners' },
  { value: 'seat', label: 'Seats' },
  { value: 'company_member', label: 'Company members' },
  { value: 'registered', label: 'No workspace yet' },
]

// The Access cell: says how this person gets in, and whose workspace they sit in.
function AccessCell({ u }) {
  const seat = u.seat
  if (u.relationship === 'owner' || u.relationship === 'company_owner') {
    return (
      <span className="stackcell">
        <Badge tone="accent" icon={u.relationship === 'company_owner' ? 'building' : 'users'}>
          {u.relationship === 'company_owner' ? 'Company owner' : 'Owner'}
        </Badge>
        <span>{fmtInt(u.workspaces_owned)} workspace{u.workspaces_owned === 1 ? '' : 's'}</span>
      </span>
    )
  }
  if (u.relationship === 'seat') {
    return (
      <span className="stackcell">
        <Badge tone="ok" icon="seat">Seat</Badge>
        <span>
          {seat?.workspace || 'a workspace'}
          {seat?.seat_type ? ` · ${seat.seat_type}` : ''}
          {seat?.count > 1 ? ` +${seat.count - 1} more` : ''}
        </span>
      </span>
    )
  }
  if (u.relationship === 'company_member') {
    return (
      <span className="stackcell">
        <Badge icon="building">Company</Badge>
        <span>{u.sponsor?.pending ? 'awaiting email verification' : (u.sponsor?.label || 'same domain')}</span>
      </span>
    )
  }
  return <span className="muted">No workspace</span>
}

// Plan cell: the plan that actually GOVERNS the account, plus who pays for it when it isn't them.
function PlanCell({ u }) {
  const sponsored = u.plan_source && u.plan_source !== 'own'
  return (
    <span className="stackcell">
      <span className="row gap6">
        <PlanBadge plan={u.effective_plan} />
        {u.has_discount && <Icon name="gift" size={13} title="Has discount" />}
        {u.has_overrides && <Icon name="gauge" size={13} title="Limit/feature overrides" />}
      </span>
      {sponsored && (
        <span title={`This account holds no subscription of its own — it is covered by ${u.sponsor?.email || u.sponsor?.label}`}>
          via {u.plan_source === 'company' ? 'company' : 'workspace owner'} · {u.sponsor?.label}
        </span>
      )}
    </span>
  )
}

export default function Users({ can, toast }) {
  const [q, setQ] = useState('')
  const [status, setStatus] = useState('all')
  const [plan, setPlan] = useState('all')
  const [rel, setRel] = useState('all')
  const [sort, setSort] = useState('created_desc')
  const [adminsOnly, setAdminsOnly] = useState(false)
  const [page, setPage] = useState(1)
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [openId, setOpenId] = useState(null)
  const debounce = useRef(null)

  // ── bulk select ──
  const [selected, setSelected] = useState(() => new Set())
  const [bulkBusy, setBulkBusy] = useState('')
  const [tagModal, setTagModal] = useState(null)     // { mode: 'add' | 'remove' }
  const [confirmBan, setConfirmBan] = useState(false)

  const planOpts = useMemo(() => ([
    { value: 'all', label: 'All plans' },
    { value: 'none', label: 'No plan' },
    { value: 'starter', label: 'Starter' }, { value: 'growth', label: 'Growth' },
    { value: 'build', label: 'Build' }, { value: 'enterprise', label: 'Enterprise' },
    { value: 'internal', label: 'Internal' },
  ]), [])

  // `quiet` = the background liveness poll: no spinner (the table must not flicker every 30s) and no
  // toast on failure (a transient blip during a poll is not something to interrupt an operator with —
  // the visible rows simply stay as they were until the next tick succeeds).
  const fetchUsers = useCallback(({ quiet = false } = {}) => {
    if (!quiet) setLoading(true)
    return api.users({ q, status, plan, relationship: rel, sort, admins_only: adminsOnly ? 1 : '', page, page_size: 25 })
      .then(setData)
      .catch((e) => { if (!quiet) toast.error(e) })
      .finally(() => { if (!quiet) setLoading(false) })
  }, [q, status, plan, rel, sort, adminsOnly, page])

  useEffect(() => {
    clearTimeout(debounce.current)
    debounce.current = setTimeout(() => fetchUsers(), q ? 260 : 0)
    return () => clearTimeout(debounce.current)
  }, [fetchUsers])

  // Keep "Last active" true while the page is open. Held in a ref so changing a filter re-points the
  // poll at the current query without tearing down and restarting the interval.
  const refreshRef = useRef(fetchUsers)
  useEffect(() => { refreshRef.current = fetchUsers }, [fetchUsers])
  useEffect(() => {
    if (bulkBusy) return undefined   // never re-read the list out from under a running bulk action
    const tick = () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return
      refreshRef.current({ quiet: true })
    }
    const id = setInterval(tick, LIVE_REFRESH_MS)
    // Coming back to the tab should show the truth immediately, not up to 30s of stale rows.
    const onVisible = () => { if (document.visibilityState === 'visible') tick() }
    document.addEventListener('visibilitychange', onVisible)
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', onVisible) }
  }, [bulkBusy])

  useEffect(() => { setPage(1) }, [q, status, plan, rel, sort, adminsOnly])
  // the visible row set just changed — a stale selection would silently act on the wrong accounts
  useEffect(() => { setSelected(new Set()) }, [q, status, plan, rel, sort, adminsOnly, page])

  const counts = data?.status_counts || {}
  const rows = data?.rows || []
  const allSelected = rows.length > 0 && rows.every((r) => selected.has(r.id))
  const someSelected = !allSelected && rows.some((r) => selected.has(r.id))

  const toggleAll = (checked) => setSelected(checked ? new Set(rows.map((r) => r.id)) : new Set())
  const toggleOne = (id, checked) => setSelected((prev) => {
    const next = new Set(prev)
    if (checked) next.add(id); else next.delete(id)
    return next
  })
  const clearSelection = () => setSelected(new Set())

  // shared by every bulk action — throws on failure so a modal-driven action (ban / tag) can stay
  // open and show the error, while a direct-click action (activate / suspend / verify) catches it.
  const runBulk = async (action, extra = {}) => {
    const r = await api.bulkUsers({ user_ids: Array.from(selected), action, ...extra })
    const skipped = r.skipped?.length || 0
    toast.ok(`${fmtInt(r.updated)} account${r.updated === 1 ? '' : 's'} updated${skipped ? `, ${fmtInt(skipped)} skipped` : ''}`)
    clearSelection()
    fetchUsers()
    return r
  }
  const clickBulk = async (action) => {
    setBulkBusy(action)
    try { await runBulk(action) } catch (e) { toast.error(e) } finally { setBulkBusy('') }
  }

  const doExport = async () => {
    try { await api.exportUsers({ q, status, plan, relationship: rel, sort, admins_only: adminsOnly ? 1 : '' }) }
    catch (e) { toast.error(e) }
  }

  return (
    <>
      <div className="page-head">
        <span className="eyebrow">Accounts</span>
        <div className="page-head-row">
          <div className="grow"><h1>Users</h1><p>Every account on the platform. Search, filter, and open any user to manage their plan, limits, status, and more.</p></div>
          {can('export_data') && (
            <button className="btn btn--sm" onClick={doExport}><Icon name="download" size={14} /> Export CSV</button>
          )}
        </div>
      </div>

      {/* status filter chips */}
      <div className="row gap8 wrap">
        {STATUS_OPTS.map((s) => (
          <button key={s.value} className={`chip ${status === s.value ? 'on' : ''}`} onClick={() => setStatus(s.value)}>
            {s.dot && <span aria-hidden style={{ width: 7, height: 7, borderRadius: '50%', background: s.dot, display: 'inline-block' }} />}
            {s.label}
            <b>{fmtInt(s.value === 'all' ? (counts.all || 0) : (counts[s.value] || 0))}</b>
          </button>
        ))}
        <button className={`chip ${adminsOnly ? 'on' : ''}`} onClick={() => setAdminsOnly((v) => !v)}>
          <Icon name="shield" size={12} /> Admins <b>{fmtInt(counts.admins || 0)}</b>
        </button>
        {/* Live, and read-only on purpose — "online" is a fact about right now, not a filter you
            can hold: the set would change under you between the click and the next poll. */}
        {data?.online_now > 0 && (
          <span className="chip chip--live" title="Accounts with a heartbeat in the last 90 seconds">
            <span className="lastact__dot" aria-hidden="true" />
            Online now <b>{fmtInt(data.online_now)}</b>
          </span>
        )}
      </div>

      <div className="tablewrap">
        <div className="tbar">
          <div className="searchbox grow">
            <Icon name="search" size={15} />
            <input className="input" placeholder="Search by name, email, or user ID…" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <Select value={plan} onChange={setPlan} options={planOpts} size="sm" />
          <Select value={rel} onChange={setRel} options={REL_OPTS} size="sm" />
          <Select value={sort} onChange={setSort} options={SORT_OPTS} size="sm" />
        </div>

        {selected.size > 0 && (
          <div className="bulkbar">
            <span className="bb-count">{fmtInt(selected.size)} selected</span>
            <button className="btn btn--sm btn--ghost" onClick={clearSelection}>Clear</button>
            <span className="grow" />
            {can('suspend_users') && (
              <button className="btn btn--sm" disabled={!!bulkBusy} onClick={() => clickBulk('activate')}>
                {bulkBusy === 'activate' ? <Spinner size={14} /> : <Icon name="play" size={14} />} Activate
              </button>
            )}
            {can('suspend_users') && (
              <button className="btn btn--sm" disabled={!!bulkBusy} onClick={() => clickBulk('suspend')}>
                {bulkBusy === 'suspend' ? <Spinner size={14} /> : <Icon name="pause" size={14} />} Suspend
              </button>
            )}
            {can('suspend_users') && (
              <button className="btn btn--sm btn--danger" disabled={!!bulkBusy} onClick={() => setConfirmBan(true)}>
                <Icon name="ban" size={14} /> Ban
              </button>
            )}
            {can('edit_users') && (
              <button className="btn btn--sm" disabled={!!bulkBusy} onClick={() => clickBulk('verify_email')}>
                {bulkBusy === 'verify_email' ? <Spinner size={14} /> : <Icon name="check" size={14} />} Verify email
              </button>
            )}
            {can('edit_users') && (
              <button className="btn btn--sm" disabled={!!bulkBusy} onClick={() => setTagModal({ mode: 'add' })}>
                <Icon name="tag" size={14} /> Add tag
              </button>
            )}
            {can('edit_users') && (
              <button className="btn btn--sm" disabled={!!bulkBusy} onClick={() => setTagModal({ mode: 'remove' })}>
                <Icon name="tag" size={14} /> Remove tag
              </button>
            )}
            {can('export_data') && (
              <button className="btn btn--sm" disabled={!!bulkBusy} onClick={doExport}>
                <Icon name="download" size={14} /> Export
              </button>
            )}
          </div>
        )}

        {loading && !data ? <Loading /> : !rows.length ? (
          <Empty title="No users match" icon="users">Try clearing filters or a different search.</Empty>
        ) : (
          <div className="tablescroll">
            <table className="tbl">
              <thead>
                <tr>
                  <th className="tcheck">
                    <Checkbox checked={allSelected} indeterminate={someSelected} onChange={toggleAll} aria-label="Select all on this page" />
                  </th>
                  <th>User</th><th>Status</th><th>Plan</th><th>Access</th>
                  <th>Joined</th><th>Last active</th><th></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((u) => (
                  <tr key={u.id} className={`clickable ${selected.has(u.id) ? 'sel' : ''}`} onClick={() => setOpenId(u.id)}>
                    <td className="tcheck">
                      <Checkbox checked={selected.has(u.id)} onChange={(v) => toggleOne(u.id, v)} aria-label={`Select ${u.name || u.email}`} />
                    </td>
                    <td>
                      <div className="cell-id">
                        <div className="av">{initials(u.name, u.email)}</div>
                        <div className="who">
                          <b className="row gap6">{u.name}
                            {u.is_admin && <Icon name="shield" size={12} title="Admin" />}
                          </b>
                          <span>{u.email}{!u.email_verified && ' · unverified'}</span>
                        </div>
                      </div>
                    </td>
                    <td><StatusBadge status={u.status} /></td>
                    <td><PlanCell u={u} /></td>
                    <td><AccessCell u={u} /></td>
                    <td className="muted">{fmtDate(u.created_at)}</td>
                    <td><LastActive at={u.last_active_at} source={u.last_active_source} online={u.online} /></td>
                    <td className="right"><Icon name="chevRight" size={15} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {data && (
          <div className="tfoot">
            <span className="grow muted">
              {fmtInt(data.total)} user{data.total === 1 ? '' : 's'}{loading && ' · loading…'}
            </span>
            <Pager page={data.page} totalPages={data.total_pages} onPage={setPage} />
          </div>
        )}
      </div>

      {tagModal && (
        <BulkTagModal mode={tagModal.mode} count={selected.size} toast={toast}
          onClose={() => setTagModal(null)}
          onSubmit={(value) => runBulk(tagModal.mode === 'add' ? 'add_tag' : 'remove_tag', { value })} />
      )}

      {confirmBan && (
        <ConfirmModal danger title="Ban accounts" confirmLabel={`Ban ${selected.size} account${selected.size === 1 ? '' : 's'}`}
          requireReason="required" onClose={() => setConfirmBan(false)}
          message={`This immediately blocks sign-in and revokes every active session for ${selected.size} account${selected.size === 1 ? '' : 's'}. It can be reversed later by reactivating.`}
          onConfirm={async (reason) => {
            try { await runBulk('ban', { reason }); setConfirmBan(false) }
            catch (e) { toast.error(e); throw e }
          }} />
      )}

      {openId && (
        <UserDrawer id={openId} can={can} toast={toast}
          onClose={() => setOpenId(null)} onChanged={fetchUsers} />
      )}
    </>
  )
}

function BulkTagModal({ mode, count, toast, onClose, onSubmit }) {
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const go = async () => {
    const v = value.trim()
    if (!v || busy) return
    setBusy(true)
    try { await onSubmit(v); onClose() }
    catch (e) { toast.error(e) }
    finally { setBusy(false) }
  }
  return (
    <Modal title={mode === 'add' ? 'Add tag' : 'Remove tag'}
      sub={`Applies to ${count} selected account${count === 1 ? '' : 's'}.`}
      onClose={onClose}
      footer={<>
        <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="btn btn--accent" onClick={go} disabled={busy || !value.trim()}>
          {busy ? <Spinner /> : null}{mode === 'add' ? 'Add tag' : 'Remove tag'}
        </button>
      </>}>
      <div className="field">
        <label>Tag</label>
        <input className="input" autoFocus value={value} onChange={(e) => setValue(e.target.value)}
          placeholder="e.g. vip, fraud-hold" onKeyDown={(e) => { if (e.key === 'Enter') go() }} />
      </div>
    </Modal>
  )
}
