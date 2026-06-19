import React, { useEffect, useState } from 'react'
import { api } from '../lib/api.js'
import { Icon } from '../lib/icons.jsx'
import { fmtInt, fmtDate, fmtLimit, fmtMoney, timeAgo, initials, titleCase } from '../lib/format.js'
import { Drawer, Modal } from '../ui/Modal.jsx'
import { Select } from '../ui/Select.jsx'
import { ConfirmModal } from '../ui/Confirm.jsx'
import { StatusBadge, PlanBadge, Badge, Spinner, Copyable, Loading, Empty } from '../ui/bits.jsx'

const TABS = [
  { key: 'profile', label: 'Profile' },
  { key: 'money', label: 'Plan & money' },
  { key: 'limits', label: 'Limits & features' },
  { key: 'security', label: 'Security' },
  { key: 'notes', label: 'Notes' },
]

export default function UserDrawer({ id, can, toast, onClose, onChanged }) {
  const [d, setD] = useState(null)
  const [tab, setTab] = useState('profile')
  const [modal, setModal] = useState(null) // {type, ...}

  const load = () => api.user(id).then(setD).catch((e) => { toast.error(e); onClose() })
  useEffect(() => { load() }, [id])

  const apply = (fresh) => { setD(fresh); onChanged?.() }
  const u = d?.user

  return (
    <Drawer onClose={onClose}
      sub={d ? `User · ${d.user.id.slice(0, 10)}` : 'User'}
      title={d ? (u.name || u.email) : 'Loading…'}
      badge={d && <StatusBadge status={u.status} />}>
      {!d ? <Loading rows={6} /> : (
        <>
          {/* identity strip */}
          <div className="row gap20 wrap" style={{ marginBottom: 18 }}>
            <div className="av" style={{ width: 52, height: 52, fontSize: 19 }}>{initials(u.name, u.email)}</div>
            <div className="grow" style={{ minWidth: 0 }}>
              <div className="row gap8 wrap" style={{ marginBottom: 4 }}>
                <PlanBadge plan={d.subscription.plan} />
                {u.is_admin && <Badge tone="accent" icon="shield">{u.admin_role || 'admin'}</Badge>}
                {u.email_verified ? <Badge tone="ok" icon="check">Verified</Badge> : <Badge tone="warn">Unverified</Badge>}
                <Badge icon="key">{titleCase(u.auth_provider)}</Badge>
              </div>
              <Copyable value={u.email}>{u.email}</Copyable>
            </div>
          </div>

          {/* tabs */}
          <div className="tabs" style={{ marginBottom: 18 }}>
            {TABS.map((t) => (
              <button key={t.key} className={`tab ${tab === t.key ? 'on' : ''}`} onClick={() => setTab(t.key)}>{t.label}</button>
            ))}
          </div>

          {tab === 'profile' && <ProfileTab d={d} can={can} setModal={setModal} />}
          {tab === 'money' && <MoneyTab d={d} can={can} setModal={setModal} />}
          {tab === 'limits' && <LimitsTab d={d} can={can} setModal={setModal} />}
          {tab === 'security' && <SecurityTab d={d} can={can} setModal={setModal} toast={toast} reload={load} />}
          {tab === 'notes' && <NotesTab d={d} can={can} apply={apply} toast={toast} id={id} />}

          {modal && (
            <ActionModal m={modal} d={d} id={id} toast={toast} apply={apply}
              onChanged={onChanged} closeDrawer={onClose}
              onClose={() => setModal(null)} />
          )}
        </>
      )}
    </Drawer>
  )
}

/* ───────────────────────── tabs ───────────────────────── */
function KV({ rows }) {
  return (
    <dl className="kv">
      {rows.map(([k, v]) => (<React.Fragment key={k}><dt>{k}</dt><dd>{v}</dd></React.Fragment>))}
    </dl>
  )
}

function ProfileTab({ d, can, setModal }) {
  const u = d.user
  return (
    <div className="stack">
      <KV rows={[
        ['User ID', <Copyable value={u.id} />],
        ['Email', <span className="row between"><span>{u.email}</span>{u.email_verified ? <Badge tone="ok">Verified</Badge> : <Badge tone="warn">Unverified</Badge>}</span>],
        ['Name', u.name || '—'],
        ['Sign-in', titleCase(u.auth_provider) + (u.has_password ? '' : ' (no password)')],
        ['Status', <StatusBadge status={u.status} />],
        ...(u.status_reason ? [['Status reason', u.status_reason]] : []),
        ['Joined', fmtDate(u.created_at, true)],
        ['Last active', u.last_login_at ? `${fmtDate(u.last_login_at, true)} · ${timeAgo(u.last_login_at)}` : 'Never'],
        ['Tags', u.tags?.length ? <span className="chiprow">{u.tags.map((t) => <span key={t} className="chip">{t}</span>)}</span> : '—'],
      ]} />

      <div className="actiongrid">
        {can('edit_users') && <ActionTile icon="edit" title="Edit profile" sub="Name, email, verification" onClick={() => setModal({ type: 'profile' })} />}
        {can('manage_admins') && <ActionTile icon="shield" title={u.is_admin ? 'Manage admin access' : 'Grant admin access'} sub="Platform back-office role" onClick={() => setModal({ type: 'admin' })} />}
      </div>

      {(d.workspaces_owned.length > 0 || d.workspaces_joined.length > 0) && (
        <div>
          <div className="lbl" style={{ marginBottom: 8 }}>Workspaces</div>
          <div className="card">
            {[...d.workspaces_owned, ...d.workspaces_joined].map((w) => (
              <div key={w.id} className="row between" style={{ padding: '11px 16px', borderBottom: '1px solid var(--line)' }}>
                <div><b style={{ fontSize: 13 }}>{w.name}</b> <span className="muted mono" style={{ fontSize: 11 }}>/{w.slug}</span></div>
                <span className="row gap8">
                  <Badge tone={w.is_owner ? 'accent' : ''}>{w.role}</Badge>
                  {w.seat_type === 'power' && <Badge>power seat</Badge>}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* danger zone */}
      {(can('suspend_users') || can('delete_users')) && (
        <div className="dangerzone">
          <div className="dz-head"><Icon name="alert" size={13} /> Danger zone</div>
          <div className="actiongrid" style={{ padding: 12, gap: 8 }}>
            {can('suspend_users') && u.status !== 'active' && (
              <ActionTile icon="play" title="Reactivate account" sub="Restore access" onClick={() => setModal({ type: 'status', status: 'active' })} />
            )}
            {can('suspend_users') && u.status === 'active' && (
              <ActionTile icon="pause" title="Suspend account" sub="Temporary login block" onClick={() => setModal({ type: 'status', status: 'suspended' })} />
            )}
            {can('suspend_users') && u.status !== 'banned' && (
              <ActionTile danger icon="ban" title="Ban account" sub="Permanent · revokes sessions" onClick={() => setModal({ type: 'status', status: 'banned' })} />
            )}
            {can('delete_users') && (
              <ActionTile danger icon="trash" title="Delete account" sub="Irreversible · drops all data" onClick={() => setModal({ type: 'delete' })} />
            )}
          </div>
        </div>
      )}
    </div>
  )
}

function MoneyTab({ d, can, setModal }) {
  const s = d.subscription
  const disc = d.overrides?.discount
  return (
    <div className="stack">
      <KV rows={[
        ['Plan', <span className="row between"><PlanBadge plan={s.plan} />{s.plan_name && <span className="muted">{s.plan_name}</span>}</span>],
        ['Subscription', s.status ? <Badge tone={s.status === 'active' ? 'ok' : 'warn'}>{s.status}</Badge> : '—'],
        ['Plan fee', d.plan ? `$${fmtInt(d.plan.platform_fee)}/mo` : '—'],
        ['Trial ends', s.trial_ends_at ? fmtDate(s.trial_ends_at) : '—'],
        ['Credit balance', <b style={{ color: d.credits_cents ? 'var(--ok)' : 'inherit' }}>{fmtMoney(d.credits_cents)}</b>],
      ]} />

      {disc && (
        <div className="alert alert--accent">
          <Icon name="gift" className="a-ico" />
          <div className="grow">
            <b>{disc.label || `${disc.value}${disc.type === 'percent' ? '%' : '$'} off`}</b>
            <div className="muted" style={{ fontSize: 12 }}>{disc.duration === 'months' ? `${disc.months} months` : titleCase(disc.duration)}{disc.reason ? ` · ${disc.reason}` : ''}</div>
          </div>
          {can('manage_discounts') && <button className="btn btn--sm" onClick={() => setModal({ type: 'clear_discount' })}>Remove</button>}
        </div>
      )}

      <div className="actiongrid">
        {can('manage_plans') && <ActionTile icon="layers" title="Change plan" sub="Assign or switch tier" onClick={() => setModal({ type: 'plan' })} />}
        {can('manage_discounts') && <ActionTile icon="gift" title={disc ? 'Update discount' : 'Grant discount'} sub="% or fixed amount off" onClick={() => setModal({ type: 'discount' })} />}
        {can('manage_discounts') && <ActionTile icon="dollar" title="Grant credit" sub="Add account credit" onClick={() => setModal({ type: 'credit' })} />}
      </div>

      {d.credit_history?.length > 0 && (
        <div>
          <div className="lbl" style={{ marginBottom: 8 }}>Credit ledger</div>
          <div className="card">
            {d.credit_history.map((c) => (
              <div key={c.id} className="row between" style={{ padding: '10px 16px', borderBottom: '1px solid var(--line)' }}>
                <div><b style={{ color: c.amount_cents >= 0 ? 'var(--ok)' : 'var(--bad)' }}>{c.amount_cents >= 0 ? '+' : ''}{fmtMoney(c.amount_cents)}</b>
                  {c.reason && <span className="muted" style={{ fontSize: 12, marginLeft: 8 }}>{c.reason}</span>}</div>
                <span className="muted mono" style={{ fontSize: 11 }}>{timeAgo(c.ts)}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

function LimitsTab({ d, can, setModal }) {
  const el = d.effective_limits
  const usage = d.usage
  const rows = [
    { key: 'max_workspaces', label: 'Workspaces', usage: usage.workspaces },
    { key: 'max_seats', label: 'Seats', usage: usage.seats },
    { key: 'signals_per_day', label: 'Signals / day', usage: usage.signals_today },
  ]
  const feats = d.plan ? { scraping: d.plan.scraping, custom_integrations: d.plan.custom_integrations, sso: d.plan.sso } : null
  return (
    <div className="stack">
      {!d.plan ? (
        <div className="alert alert--warn"><Icon name="info" className="a-ico" /><div>This account has no plan yet — assign a plan before overriding limits.</div></div>
      ) : (
        <table className="limtable">
          <thead><tr><th>Limit</th><th>Plan default</th><th>Effective</th><th>Current use</th></tr></thead>
          <tbody>
            {rows.map((r) => {
              const overridden = el.overridden.includes(r.key)
              return (
                <tr key={r.key}>
                  <td>{r.label}</td>
                  <td className="muted">{fmtLimit(el.base[r.key])}</td>
                  <td className={overridden ? 'ov' : ''}>{fmtLimit(el.effective[r.key])}{overridden && <Icon name="bolt" size={12} style={{ marginLeft: 6 }} title="Overridden" />}</td>
                  <td className="num">{fmtInt(r.usage)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}

      <div className="actiongrid">
        {can('manage_limits') && d.plan && <ActionTile icon="gauge" title="Override limits" sub="Raise or lower this account's caps" onClick={() => setModal({ type: 'limits' })} />}
        {can('manage_limits') && <ActionTile icon="bolt" title="Override features" sub="Scraping · integrations · SSO" onClick={() => setModal({ type: 'features' })} />}
      </div>

      {feats && (
        <div>
          <div className="lbl" style={{ marginBottom: 8 }}>Effective features</div>
          <div className="statrow">
            <div className="st"><div className="l">Scraping</div><div className="v" style={{ fontSize: 14 }}>{titleCase(feats.scraping)}</div></div>
            <div className="st"><div className="l">Custom integrations</div><div className="v" style={{ fontSize: 14, color: feats.custom_integrations ? 'var(--ok)' : 'var(--ink-4)' }}>{feats.custom_integrations ? 'On' : 'Off'}</div></div>
            <div className="st"><div className="l">SSO</div><div className="v" style={{ fontSize: 14, color: feats.sso ? 'var(--ok)' : 'var(--ink-4)' }}>{feats.sso ? 'On' : 'Off'}</div></div>
          </div>
          {d.overrides?.features && <div className="muted" style={{ fontSize: 11.5, marginTop: 8 }}><Icon name="bolt" size={11} /> Some features are overridden for this account.</div>}
        </div>
      )}
    </div>
  )
}

function SecurityTab({ d, can, setModal, toast, reload }) {
  const [resetLink, setResetLink] = useState(null)
  const [busy, setBusy] = useState('')

  const doReset = async () => {
    setBusy('reset')
    try { const r = await api.resetLink(d.user.id); setResetLink(r.reset_link); toast.ok('Reset link generated') }
    catch (e) { toast.error(e) } finally { setBusy('') }
  }
  const doRevoke = async () => {
    setBusy('revoke')
    try { await api.revokeSessions(d.user.id); toast.ok('All sessions revoked'); reload() }
    catch (e) { toast.error(e) } finally { setBusy('') }
  }
  const doImpersonate = async () => {
    setBusy('imp')
    try {
      const r = await api.impersonate(d.user.id)
      window.open(r.begin_url, '_blank', 'noopener')
      toast.info('Impersonation link opened', 'Use a separate browser profile — it swaps the shared session cookie.')
    } catch (e) { toast.error(e) } finally { setBusy('') }
  }

  return (
    <div className="stack">
      <div className="lbl">Active sessions ({d.sessions.length})</div>
      <div className="card">
        {d.sessions.length === 0 ? <div className="card-pad muted">No active sessions.</div> :
          d.sessions.map((s) => (
            <div key={s.id} className="row between" style={{ padding: '11px 16px', borderBottom: '1px solid var(--line)' }}>
              <div className="row gap8"><Icon name="key" size={15} style={{ color: 'var(--ink-4)' }} />
                <div><div style={{ fontSize: 12.5 }} className="truncate">{(s.ua || 'Unknown device').slice(0, 54)}</div>
                  <div className="muted mono" style={{ fontSize: 11 }}>{s.ip || 'no ip'} · {timeAgo(s.created_at)}</div></div></div>
            </div>
          ))}
      </div>

      <div className="actiongrid">
        {can('manage_sessions') && <ActionTile icon="logout" title="Revoke all sessions" sub="Sign out everywhere" onClick={doRevoke} busy={busy === 'revoke'} />}
        {can('manage_sessions') && <ActionTile icon="mail" title="Send reset link" sub="Generate a password-reset link" onClick={doReset} busy={busy === 'reset'} />}
        {can('impersonate_users') && <ActionTile icon="userCheck" title="Impersonate" sub="Open the app as this user" onClick={doImpersonate} busy={busy === 'imp'} />}
      </div>

      {resetLink && (
        <div className="alert alert--accent">
          <Icon name="key" className="a-ico" />
          <div className="grow" style={{ minWidth: 0 }}>
            <b>Password reset link</b>
            <div style={{ marginTop: 4 }}><Copyable value={resetLink}>{resetLink}</Copyable></div>
          </div>
        </div>
      )}
    </div>
  )
}

function NotesTab({ d, can, apply, toast, id }) {
  const [body, setBody] = useState('')
  const [tags, setTags] = useState(d.user.tags || [])
  const [tagInput, setTagInput] = useState('')
  const [busy, setBusy] = useState(false)

  const add = async () => {
    if (!body.trim()) return
    setBusy(true)
    try { const r = await api.addNote(id, { body: body.trim() }); setD2({ notes: r.notes }); setBody(''); toast.ok('Note added') }
    catch (e) { toast.error(e) } finally { setBusy(false) }
  }
  const setD2 = (patch) => apply({ ...d, ...patch })
  const del = async (nid) => {
    try { const r = await api.deleteNote(id, nid); setD2({ notes: r.notes }) } catch (e) { toast.error(e) }
  }
  const saveTags = async (next) => {
    setTags(next)
    try { await api.setTags(id, next); apply({ ...d, user: { ...d.user, tags: next } }) } catch (e) { toast.error(e) }
  }
  const addTag = (e) => {
    e.preventDefault()
    const t = tagInput.trim()
    if (t && !tags.includes(t)) saveTags([...tags, t])
    setTagInput('')
  }

  return (
    <div className="stack">
      {can('edit_users') && (
        <div>
          <div className="lbl" style={{ marginBottom: 8 }}>Tags</div>
          <div className="chiprow" style={{ marginBottom: 8 }}>
            {tags.map((t) => (
              <span key={t} className="chip">{t}<button className="x" onClick={() => saveTags(tags.filter((x) => x !== t))}><Icon name="x" size={11} /></button></span>
            ))}
          </div>
          <form onSubmit={addTag}><input className="input" placeholder="Add a tag + Enter (e.g. vip, fraud-hold)" value={tagInput} onChange={(e) => setTagInput(e.target.value)} /></form>
        </div>
      )}

      <div>
        <div className="lbl" style={{ marginBottom: 8 }}>Internal notes</div>
        <div className="row gap8" style={{ alignItems: 'flex-end' }}>
          <textarea className="textarea" rows={2} placeholder="Add an internal note (admins only)…" value={body} onChange={(e) => setBody(e.target.value)} />
          <button className="btn btn--accent" onClick={add} disabled={busy || !body.trim()}>{busy ? <Spinner /> : <Icon name="plus" size={15} />} Add</button>
        </div>
      </div>

      {d.notes?.length ? (
        <div className="card">
          {d.notes.map((n) => (
            <div key={n.id} style={{ padding: '12px 16px', borderBottom: '1px solid var(--line)' }}>
              <div className="row between"><b style={{ fontSize: 12.5 }}>{n.actor}</b>
                <span className="row gap8"><span className="muted mono" style={{ fontSize: 11 }}>{timeAgo(n.ts)}</span>
                  <button className="iconbtn" onClick={() => del(n.id)}><Icon name="trash" size={13} /></button></span></div>
              <div style={{ fontSize: 13, marginTop: 4, whiteSpace: 'pre-wrap' }}>{n.body}</div>
            </div>
          ))}
        </div>
      ) : <Empty icon="note" title="No notes yet">Add an internal note to track context on this account.</Empty>}
    </div>
  )
}

function ActionTile({ icon, title, sub, onClick, danger, busy }) {
  return (
    <button className={`action-tile ${danger ? 'danger' : ''}`} onClick={onClick} disabled={busy}>
      {busy ? <Spinner /> : <Icon name={icon} size={18} />}
      <div className="at-body"><b>{title}</b><span>{sub}</span></div>
    </button>
  )
}

/* ───────────────────── action modals ───────────────────── */
function ActionModal({ m, d, id, toast, apply, onClose, onChanged, closeDrawer }) {
  const u = d.user
  if (m.type === 'status') return <StatusModal d={d} id={id} status={m.status} toast={toast} apply={apply} onClose={onClose} />
  if (m.type === 'delete') return (
    <ConfirmModal danger title="Delete account" confirmLabel="Delete permanently" requireReason="required"
      confirmMatch={u.email} onClose={onClose}
      message={`This permanently deletes ${u.email}, drops every workspace they own (and all of its data), and removes their billing — this can't be undone.`}
      onConfirm={async (reason) => {
        try {
          const r = await api.deleteUser(id, { confirm: u.email, reason })
          toast.ok('Account deleted', r.workspaces_dropped?.length ? `Dropped ${r.workspaces_dropped.length} workspace(s)` : '')
          onChanged?.()        // refresh the users list
          closeDrawer?.()      // close the whole drawer (the user no longer exists — never re-fetch it)
        } catch (e) { toast.error(e); throw e }
      }} />
  )
  if (m.type === 'clear_discount') return (
    <ConfirmModal title="Remove discount" confirmLabel="Remove" onClose={onClose}
      message="Remove the discount from this account?"
      onConfirm={async () => { try { apply(await api.clearDiscount(id)); toast.ok('Discount removed'); onClose() } catch (e) { toast.error(e); throw e } }} />
  )
  if (m.type === 'profile') return <ProfileModal d={d} id={id} toast={toast} apply={apply} onClose={onClose} />
  if (m.type === 'admin') return <AdminModal d={d} id={id} toast={toast} apply={apply} onClose={onClose} />
  if (m.type === 'plan') return <PlanModal d={d} id={id} toast={toast} apply={apply} onClose={onClose} />
  if (m.type === 'discount') return <DiscountModal d={d} id={id} toast={toast} apply={apply} onClose={onClose} />
  if (m.type === 'credit') return <CreditModal d={d} id={id} toast={toast} apply={apply} onClose={onClose} />
  if (m.type === 'limits') return <LimitsModal d={d} id={id} toast={toast} apply={apply} onClose={onClose} />
  if (m.type === 'features') return <FeaturesModal d={d} id={id} toast={toast} apply={apply} onClose={onClose} />
  return null
}

function FormFooter({ onClose, onSave, busy, label = 'Save', danger }) {
  return (
    <>
      <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
      <button className={`btn ${danger ? 'btn--danger' : 'btn--accent'}`} onClick={onSave} disabled={busy}>{busy ? <Spinner /> : null}{label}</button>
    </>
  )
}

function useSave(fn, toast, onClose) {
  const [busy, setBusy] = useState(false)
  const save = async () => {
    setBusy(true)
    try { await fn(); onClose() } catch (e) { toast.error(e) } finally { setBusy(false) }
  }
  return [busy, save]
}

function StatusModal({ d, id, status, toast, apply, onClose }) {
  const [reason, setReason] = useState('')
  const [days, setDays] = useState(7)
  const labels = { active: 'Reactivate', suspended: 'Suspend', banned: 'Ban' }
  const [busy, save] = useSave(async () => {
    apply(await api.setStatus(id, { status, reason, days: status === 'suspended' ? Number(days) : null }))
    toast.ok(`${labels[status]}d ${d.user.email}`)
  }, toast, onClose)
  return (
    <Modal title={`${labels[status]} account`} onClose={onClose}
      footer={<FormFooter onClose={onClose} onSave={save} busy={busy} label={labels[status]} danger={status !== 'active'} />}>
      {status === 'banned' && <div className="alert alert--bad"><Icon name="ban" className="a-ico" /><div>A ban is permanent and immediately revokes all of this user's sessions.</div></div>}
      {status === 'suspended' && (
        <div className="field"><label>Suspend for (days)</label>
          <input className="input" type="number" min={1} value={days} onChange={(e) => setDays(e.target.value)} /></div>
      )}
      <div className="field"><label>Reason {status !== 'active' && <span style={{ color: 'var(--bad)' }}>(recorded in audit)</span>}</label>
        <textarea className="textarea" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why?" /></div>
    </Modal>
  )
}

function ProfileModal({ d, id, toast, apply, onClose }) {
  const u = d.user
  const [name, setName] = useState(u.name || '')
  const [email, setEmail] = useState(u.email || '')
  const [verified, setVerified] = useState(u.email_verified)
  const [busy, save] = useSave(async () => {
    const body = {}
    if (name !== u.name) body.name = name
    if (email !== u.email) body.email = email.trim().toLowerCase()
    if (verified !== u.email_verified) body.email_verified = verified
    apply(await api.updateProfile(id, body)); toast.ok('Profile updated')
  }, toast, onClose)
  return (
    <Modal title="Edit profile" onClose={onClose} footer={<FormFooter onClose={onClose} onSave={save} busy={busy} />}>
      <div className="field"><label>Name</label><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></div>
      <div className="field"><label>Email</label><input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></div>
      <label className="toggle"><input type="checkbox" checked={verified} onChange={(e) => setVerified(e.target.checked)} /><span className="tk" /> Email verified</label>
    </Modal>
  )
}

function AdminModal({ d, id, toast, apply, onClose }) {
  const u = d.user
  const [isAdmin, setIsAdmin] = useState(u.is_admin)
  const [role, setRole] = useState(u.admin_role || 'support')
  const roleOpts = [
    { value: 'super_admin', label: 'Super Admin' }, { value: 'admin', label: 'Admin' },
    { value: 'billing', label: 'Billing' }, { value: 'support', label: 'Support' },
    { value: 'analyst', label: 'Analyst' }, { value: 'read_only', label: 'Read Only' },
  ]
  const [busy, save] = useSave(async () => {
    apply(await api.setAdmin(id, { is_admin: isAdmin, admin_role: role })); toast.ok(isAdmin ? 'Admin access granted' : 'Admin access revoked')
  }, toast, onClose)
  return (
    <Modal title="Admin access" sub="Platform back-office access for this account." onClose={onClose}
      footer={<FormFooter onClose={onClose} onSave={save} busy={busy} />}>
      <label className="toggle"><input type="checkbox" checked={isAdmin} onChange={(e) => setIsAdmin(e.target.checked)} /><span className="tk" /> This user is a platform admin</label>
      {isAdmin && <div className="field"><label>Admin role</label><Select value={role} onChange={setRole} options={roleOpts} /></div>}
      {isAdmin && <div className="alert alert--warn"><Icon name="alert" className="a-ico" /><div>Admins can manage accounts platform-wide. Grant the least-privileged role that fits.</div></div>}
    </Modal>
  )
}

function PlanModal({ d, id, toast, apply, onClose }) {
  const [plan, setPlan] = useState(d.subscription.plan || 'starter')
  const [status, setStatus] = useState(d.subscription.status || 'active')
  const [trial, setTrial] = useState(0)
  const [reason, setReason] = useState('')
  const planOpts = [
    { value: 'starter', label: 'Starter' }, { value: 'growth', label: 'Growth' },
    { value: 'build', label: 'Build' }, { value: 'enterprise', label: 'Enterprise' },
    { value: 'internal', label: 'Internal · unlimited (test)' },
  ]
  const statusOpts = [{ value: 'active', label: 'Active' }, { value: 'trialing', label: 'Trialing' }, { value: 'past_due', label: 'Past due' }, { value: 'canceled', label: 'Canceled' }]
  const [busy, save] = useSave(async () => {
    apply(await api.setPlan(id, { plan, status, trial_days: Number(trial) || null, reason })); toast.ok(`Plan set to ${plan}`)
  }, toast, onClose)
  return (
    <Modal title="Change plan" sub="Assigns the plan directly (mock checkout — no charge)." onClose={onClose}
      footer={<FormFooter onClose={onClose} onSave={save} busy={busy} label="Apply plan" />}>
      <div className="field"><label>Plan</label><Select value={plan} onChange={setPlan} options={planOpts} /></div>
      <div className="grid-2" style={{ gap: 12 }}>
        <div className="field"><label>Subscription status</label><Select value={status} onChange={setStatus} options={statusOpts} /></div>
        <div className="field"><label>Trial days (optional)</label><input className="input" type="number" min={0} value={trial} onChange={(e) => setTrial(e.target.value)} /></div>
      </div>
      <div className="field"><label>Reason</label><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. enterprise negotiation" /></div>
    </Modal>
  )
}

function DiscountModal({ d, id, toast, apply, onClose }) {
  const disc = d.overrides?.discount || {}
  const [type, setType] = useState(disc.type || 'percent')
  const [value, setValue] = useState(disc.value || 20)
  const [duration, setDuration] = useState(disc.duration || 'forever')
  const [months, setMonths] = useState(disc.months || 3)
  const [reason, setReason] = useState(disc.reason || '')
  const typeOpts = [{ value: 'percent', label: 'Percentage off' }, { value: 'fixed', label: 'Fixed amount off ($)' }]
  const durOpts = [{ value: 'forever', label: 'Forever' }, { value: 'once', label: 'Once' }, { value: 'months', label: 'For N months' }]
  const [busy, save] = useSave(async () => {
    apply(await api.setDiscount(id, { type, value: Number(value), duration, months: duration === 'months' ? Number(months) : null, reason }))
    toast.ok('Discount granted')
  }, toast, onClose)
  return (
    <Modal title="Grant discount" onClose={onClose} footer={<FormFooter onClose={onClose} onSave={save} busy={busy} label="Grant discount" />}>
      <div className="grid-2" style={{ gap: 12 }}>
        <div className="field"><label>Type</label><Select value={type} onChange={setType} options={typeOpts} /></div>
        <div className="field"><label>{type === 'percent' ? 'Percent off' : 'Amount off ($)'}</label>
          <input className="input" type="number" min={1} max={type === 'percent' ? 100 : undefined} value={value} onChange={(e) => setValue(e.target.value)} /></div>
      </div>
      <div className="grid-2" style={{ gap: 12 }}>
        <div className="field"><label>Duration</label><Select value={duration} onChange={setDuration} options={durOpts} /></div>
        {duration === 'months' && <div className="field"><label>Months</label><input className="input" type="number" min={1} value={months} onChange={(e) => setMonths(e.target.value)} /></div>}
      </div>
      <div className="field"><label>Reason</label><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. loyalty, win-back, partner" /></div>
      <div className="alert alert--accent"><Icon name="gift" className="a-ico" /><div>The user will see <b>{type === 'percent' ? `${value || 0}% off` : `$${value || 0} off`}</b> {duration === 'months' ? `for ${months} months` : duration} on their billing.</div></div>
    </Modal>
  )
}

function CreditModal({ d, id, toast, apply, onClose }) {
  const [dollars, setDollars] = useState(25)
  const [reason, setReason] = useState('')
  const [busy, save] = useSave(async () => {
    apply(await api.grantCredits(id, { amount_cents: Math.round(Number(dollars) * 100), reason })); toast.ok(`$${dollars} credit granted`)
  }, toast, onClose)
  return (
    <Modal title="Grant account credit" sub="Adds to the account's credit balance (append-only ledger)." onClose={onClose}
      footer={<FormFooter onClose={onClose} onSave={save} busy={busy} label="Grant credit" />}>
      <div className="field"><label>Amount ($)</label><input className="input" type="number" value={dollars} onChange={(e) => setDollars(e.target.value)} /></div>
      <div className="field"><label>Reason</label><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. goodwill, outage credit" /></div>
      <div className="muted" style={{ fontSize: 12 }}>Current balance: <b>{fmtMoney(d.credits_cents)}</b> → new balance <b>{fmtMoney(d.credits_cents + Math.round(Number(dollars || 0) * 100))}</b></div>
    </Modal>
  )
}

function LimitsModal({ d, id, toast, apply, onClose }) {
  const el = d.effective_limits
  const init = (k) => (el.effective[k] === null || el.effective[k] === undefined ? '' : el.effective[k])
  const [ws, setWs] = useState(init('max_workspaces'))
  const [seats, setSeats] = useState(init('max_seats'))
  const [signals, setSignals] = useState(init('signals_per_day'))
  const [reason, setReason] = useState('')
  const field = (v) => (v === '' || v === 'unlimited' ? null : Number(v))
  const [busy, save] = useSave(async () => {
    apply(await api.setLimits(id, { max_workspaces: field(ws), max_seats: field(seats), signals_per_day: field(signals), reason })); toast.ok('Limits overridden')
  }, toast, onClose)
  const Row = ({ label, base, value, set }) => (
    <div className="field"><label>{label} <span className="muted">· plan default {fmtLimit(base)}</span></label>
      <div className="row gap8"><input className="input" type="number" min={0} placeholder="blank = unlimited" value={value} onChange={(e) => set(e.target.value)} />
        <button className="btn btn--sm" onClick={() => set('')}>∞</button></div></div>
  )
  return (
    <Modal title="Override limits" sub="Raise or lower this account's caps. Leave a field blank for unlimited." onClose={onClose}
      footer={<FormFooter onClose={onClose} onSave={save} busy={busy} label="Apply overrides" />}>
      <Row label="Workspaces" base={el.base.max_workspaces} value={ws} set={setWs} />
      <Row label="Seats" base={el.base.max_seats} value={seats} set={setSeats} />
      <Row label="Signals / day" base={el.base.signals_per_day} value={signals} set={setSignals} />
      <div className="field"><label>Reason</label><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. temporary boost, enterprise terms" /></div>
    </Modal>
  )
}

function FeaturesModal({ d, id, toast, apply, onClose }) {
  const cur = d.plan || {}
  const ovf = d.overrides?.features || {}   // show the account's OWN overrides first, then plan defaults
  const [scraping, setScraping] = useState(ovf.scraping ?? cur.scraping ?? 'payg')
  const [ci, setCi] = useState('custom_integrations' in ovf ? !!ovf.custom_integrations : !!cur.custom_integrations)
  const [sso, setSso] = useState('sso' in ovf ? !!ovf.sso : !!cur.sso)
  const scOpts = [{ value: 'payg', label: 'Pay as you go' }, { value: 'unlimited', label: 'Unlimited' }]
  const [reason, setReason] = useState('')
  const [busy, save] = useSave(async () => {
    apply(await api.setFeatures(id, { scraping, custom_integrations: ci, sso, reason })); toast.ok('Features overridden')
  }, toast, onClose)
  return (
    <Modal title="Override features" onClose={onClose} footer={<FormFooter onClose={onClose} onSave={save} busy={busy} label="Apply" />}>
      <div className="field"><label>Web scraping</label><Select value={scraping} onChange={setScraping} options={scOpts} /></div>
      <label className="toggle"><input type="checkbox" checked={ci} onChange={(e) => setCi(e.target.checked)} /><span className="tk" /> Custom integrations</label>
      <label className="toggle"><input type="checkbox" checked={sso} onChange={(e) => setSso(e.target.checked)} /><span className="tk" /> SSO</label>
      <div className="field"><label>Reason</label><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="optional" /></div>
    </Modal>
  )
}
