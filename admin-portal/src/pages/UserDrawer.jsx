import React, { useEffect, useState } from 'react'
import { api } from '../lib/api.js'
import { Icon } from '../lib/icons.jsx'
import { fmtInt, fmtDate, fmtLimit, fmtMoney, timeAgo, initials, titleCase } from '../lib/format.js'
import { Drawer, Modal } from '../ui/Modal.jsx'
import { Select } from '../ui/Select.jsx'
import { ConfirmModal } from '../ui/Confirm.jsx'
import { StatusBadge, PlanBadge, Badge, Spinner, Copyable, Loading, Empty, LastActive, ACTIVITY_SOURCE } from '../ui/bits.jsx'

const TABS = [
  { key: 'profile', label: 'Profile' },
  { key: 'money', label: 'Plan & money' },
  { key: 'limits', label: 'Limits & features' },
  { key: 'security', label: 'Security' },
  { key: 'notes', label: 'Notes' },
]

export default function UserDrawer({ id, can, toast, onClose, onChanged, onOpenUser, fullPage = false, onBack, backLabel = 'Usage & quotas' }) {
  const [d, setD] = useState(null)
  const [tab, setTab] = useState('profile')
  const [modal, setModal] = useState(null) // {type, ...}

  const dismiss = onBack || onClose
  const load = () => api.user(id).then(setD).catch((e) => { toast.error(e); dismiss?.() })
  useEffect(() => { load(); setTab('profile'); setModal(null) }, [id])

  const apply = (fresh) => { setD(fresh); onChanged?.() }
  const u = d?.user
  // Keep the Company tab in the same stable place for every account. An individual account gets
  // an honest empty state instead of a mysteriously missing tab; a real company gets its roster.
  const tabs = [...TABS, { key: 'company', label: 'Company' }]

  const detailContent = !d ? <Loading rows={6} /> : (
    <>
          {/* identity strip */}
          <div className="row gap20 wrap" >
            <div className="cell-id"><div className="av">{initials(u.name, u.email)}</div></div>
            <div className="grow" >
              <div className="row gap8 wrap" >
                <PlanBadge plan={d.subscription.plan} />
                {/* A trial holds a REAL plan, so the plan badge alone cannot tell you who is
                    paying. Without this the two are indistinguishable in the admin. */}
                {d.subscription.status === 'trialing' && <Badge tone="accent" icon="gift">Free trial</Badge>}
                {u.is_admin && <Badge tone="accent" icon="shield">{u.admin_role || 'admin'}</Badge>}
                {u.email_verified ? <Badge tone="ok" icon="check">Verified</Badge> : <Badge tone="warn">Unverified</Badge>}
                <Badge icon="key">{titleCase(u.auth_provider)}</Badge>
              </div>
              <Copyable value={u.email}>{u.email}</Copyable>
            </div>
          </div>

          {/* tabs */}
          <div className="tabs" >
            {tabs.map((t) => (
              <button key={t.key} className={`tab ${tab === t.key ? 'on' : ''}`} onClick={() => setTab(t.key)}>{t.label}</button>
            ))}
          </div>

          {tab === 'profile' && <ProfileTab d={d} can={can} setModal={setModal} />}
          {tab === 'money' && <MoneyTab d={d} can={can} setModal={setModal} />}
          {tab === 'limits' && <LimitsTab d={d} can={can} setModal={setModal} />}
          {tab === 'security' && <SecurityTab d={d} can={can} setModal={setModal} toast={toast} reload={load} />}
          {tab === 'notes' && <NotesTab d={d} can={can} apply={apply} toast={toast} id={id} />}
          {tab === 'company' && <CompanyTab company={d.user.company} user={d.user} onOpenUser={onOpenUser} />}

          {modal && (
            <ActionModal m={modal} d={d} id={id} toast={toast} apply={apply}
              onChanged={onChanged} closeDrawer={dismiss}
              onClose={() => setModal(null)} />
          )}
    </>
  )

  if (fullPage) return (
    <section className="detail-page" aria-label="Account detail">
      <div className="detail-page__head">
        <button type="button" className="detail-back" onClick={dismiss}><Icon name="chevRight" size={15} /><span>Back to {backLabel}</span></button>
        <div className="detail-page__title"><span className="eyebrow">Account record</span><h1>{d ? (u.name || u.email) : 'Loading account…'}</h1>{d && <span className="row gap8"><StatusBadge status={u.status} /><span className="muted mono">{u.id.slice(0, 10)}</span></span>}</div>
      </div>
      <div className="detail-page__body">{detailContent}</div>
    </section>
  )

  return <Drawer onClose={onClose}
    sub={d ? `User · ${d.user.id.slice(0, 10)}` : 'User'}
    title={d ? (u.name || u.email) : 'Loading…'}
    badge={d && <StatusBadge status={u.status} />}>{detailContent}</Drawer>
}

function CompanyTab({ company, user, onOpenUser }) {
  const [memberQuery, setMemberQuery] = useState('')
  if (!company) {
    const pending = user.account_kind === 'company_candidate'
    const verificationNeeded = user.account_kind === 'verification_required'
    const title = verificationNeeded ? 'Work email verification required' : pending ? 'Company plan required' : 'Individual account'
    const detail = verificationNeeded
      ? 'This work mailbox must be verified before its first plan can establish a company account.'
      : pending
        ? 'This verified work email remains individual until it completes the first plan purchase for its domain.'
        : 'This is an individual account. It has no company domain, owner, or domain-member roster.'
    return <div className="stack"><div className="alert alert--accent"><Icon name="building" className="a-ico" /><div><b>{title}</b><div className="muted">{detail}</div></div></div><Empty icon="building" title="No company members to show">A company roster appears here only after a verified non-admin work-domain account completes its first plan purchase.</Empty></div>
  }
  const members = company.members || []
  const query = memberQuery.trim().toLowerCase()
  const visibleMembers = !query ? members : members.filter((member) => [
    member.name, member.email, member.relationship, ...(member.workspace_roles || []),
  ].some((value) => String(value || '').toLowerCase().includes(query)))
  const owner = members.find((member) => member.relationship === 'owner')
  return <div className="stack">
    <div className="alert alert--accent"><Icon name="building" className="a-ico" /><div><b>{company.display_name}</b> is represented by <span className="mono">@{company.domain}</span>. Domain matching never grants product access; only seats shown below have joined a company workspace.</div></div>
    <div className="statrow">
      <div className="st"><div className="l">Domain accounts</div><div className="v">{fmtInt(company.registered_accounts || 0)}</div></div>
      <div className="st"><div className="l">Verified</div><div className="v">{fmtInt(company.verified_accounts || 0)}</div></div>
      <div className="st"><div className="l">Active seats</div><div className="v">{fmtInt(company.active_seats || 0)}</div></div>
    </div>
    <div>
      <div className="lbl">Company owner</div>
      <div className="card card-pad">{owner ? <div className="cell-id"><div className="av">{initials(owner.name, owner.email)}</div><div className="who"><b>{owner.name}</b><span>{owner.email}</span></div><Badge tone="accent" icon="building">Owner</Badge></div> : <div className="muted">Owner record is unavailable.</div>}</div>
    </div>
    <div>
      <div className="company-members__head"><span className="lbl">Same-domain accounts · {fmtInt(members.length)}</span><span className="muted mono">{fmtInt(visibleMembers.length)} shown</span></div>
      <div className="searchbox company-members__search"><Icon name="search" size={15} /><input className="input" value={memberQuery} onChange={(event) => setMemberQuery(event.target.value)} placeholder="Search name, email, seat, or role…" aria-label="Search company members" /></div>
      <div className="card asset-list">{visibleMembers.length ? visibleMembers.map((member) => <button type="button" className="company-member-row" key={member.id} onClick={() => onOpenUser?.(member.id)}><span className="cell-id"><span className="av">{initials(member.name, member.email)}</span><span className="who"><b>{member.name}</b><span>{member.email}</span></span></span><span className="row gap6 wrap"><Badge tone={member.relationship === 'owner' ? 'accent' : member.relationship === 'seat' ? 'ok' : 'warn'}>{member.relationship === 'owner' ? 'Owner' : member.relationship === 'seat' ? 'Seat' : 'Not joined'}</Badge>{member.email_verified ? <Badge tone="ok">Verified</Badge> : <Badge tone="warn">Unverified</Badge>}{member.workspace_roles?.map((role) => <Badge key={role}>{role}</Badge>)}<Icon name="chevRight" size={15} /></span></button>) : <div className="company-members__empty">No same-domain account matches “{memberQuery}”.</div>}</div>
    </div>
  </div>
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
        ['Account', u.account_kind === 'verification_required' ? <span className="row gap8"><Badge tone="warn">Verification required</Badge><span className="mono">@{u.company?.domain || u.email.split('@')[1]}</span></span> : u.company ? <span className="row gap8"><Badge tone="accent" icon="building">{u.account_kind === 'company_owner' ? 'Company owner' : 'Company member'}</Badge><span className="mono">@{u.company.domain}</span></span> : <Badge>Individual</Badge>],
        ...(u.account_kind === 'verification_required' ? [['Billing', 'Blocked until the work mailbox is verified']] : u.company && u.account_kind !== 'company_owner' ? [['Billing', 'Managed by the company owner']] : []),
        ...(u.status_reason ? [['Status reason', u.status_reason]] : []),
        ['Joined', fmtDate(u.created_at, true)],
        // Two DIFFERENT facts that were previously shown as one. "Last active" is the merged answer
        // (heartbeat / signed-in request / sign-in, whichever is latest); "Last sign-in" is the raw
        // login moment, which on a 30-day session can be a month behind real use.
        ['Last active', (
          <span className="row gap8 wrap">
            <LastActive at={u.last_active_at} source={u.last_active_source} online={u.online} />
            {u.last_active_at && !u.online && u.last_active_source && (
              <span className="muted" style={{ fontSize: 11.5 }}>from {ACTIVITY_SOURCE[u.last_active_source] || 'recorded activity'}</span>
            )}
          </span>
        )],
        ['Last sign-in', u.last_login_at ? `${fmtDate(u.last_login_at, true)} · ${timeAgo(u.last_login_at)}` : 'Never'],
        ['Tags', u.tags?.length ? <span className="chiprow">{u.tags.map((t) => <span key={t} className="chip">{t}</span>)}</span> : '—'],
      ]} />

      <div className="actiongrid">
        {can('edit_users') && <ActionTile icon="edit" title="Edit profile" sub="Name, email, verification" onClick={() => setModal({ type: 'profile' })} />}
        {can('manage_admins') && <ActionTile icon="shield" title={u.is_admin ? 'Manage admin access' : 'Grant admin access'} sub="Platform back-office role" onClick={() => setModal({ type: 'admin' })} />}
      </div>

      {(d.workspaces_owned.length > 0 || d.workspaces_joined.length > 0) && (
        <div>
          <div className="lbl" >Workspaces</div>
          <div className="card asset-list">
            {[...d.workspaces_owned, ...d.workspaces_joined].map((w) => (
              <div key={w.id} className="row between" >
                <div><b >{w.name}</b> <span className="muted mono" >/{w.slug}</span></div>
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
          <div className="actiongrid" >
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
  const verificationRequired = d.user.account_kind === 'verification_required'
  const isCompanySeat = !verificationRequired && !!d.user.company && d.user.company.owner_id !== d.user.id
  return (
    <div className="stack">
      {verificationRequired && <div className="alert alert--warn"><Icon name="mail" className="a-ico" /><div>This work mailbox is not verified. It cannot establish, join, or manage the company account until verification completes.</div></div>}
      {isCompanySeat && <div className="alert alert--accent"><Icon name="building" className="a-ico" /><div>This user is a seat in <b>@{d.user.company?.domain}</b>. Billing, credits, discounts, limits, and features are managed on the verified company owner account.</div></div>}
      <KV rows={[
        ['Plan', <span className="row between"><PlanBadge plan={s.plan} />{s.plan_name && <span className="muted">{s.plan_name}</span>}</span>],
        ['Subscription', s.status ? <Badge tone={s.status === 'active' ? 'ok' : 'warn'}>{s.status}</Badge> : '—'],
        ['Plan fee', d.plan ? `$${fmtInt(d.plan.platform_fee)}/mo` : '—'],
        ['Trial ends', s.trial_ends_at ? fmtDate(s.trial_ends_at) : '—'],
        ['Credit balance', <b >{fmtMoney(d.credits_cents)}</b>],
      ]} />

      {disc && (
        <div className="alert alert--accent">
          <Icon name="gift" className="a-ico" />
          <div className="grow">
            <b>{disc.label || `${disc.value}${disc.type === 'percent' ? '%' : '$'} off`}</b>
            <div className="muted" >{disc.duration === 'months' ? `${disc.months} months` : titleCase(disc.duration)}{disc.reason ? ` · ${disc.reason}` : ''}</div>
          </div>
          {!isCompanySeat && !verificationRequired && can('manage_discounts') && <button className="btn btn--sm" onClick={() => setModal({ type: 'clear_discount' })}>Remove</button>}
        </div>
      )}

      {!isCompanySeat && !verificationRequired && <div className="actiongrid">
        {can('manage_plans') && <ActionTile icon="layers" title="Change plan" sub="Assign or switch tier" onClick={() => setModal({ type: 'plan' })} />}
        {can('manage_discounts') && <ActionTile icon="gift" title={disc ? 'Update discount' : 'Grant discount'} sub="% or fixed amount off" onClick={() => setModal({ type: 'discount' })} />}
        {can('manage_discounts') && <ActionTile icon="dollar" title="Grant credit" sub="Add account credit" onClick={() => setModal({ type: 'credit' })} />}
      </div>}

      {d.credit_history?.length > 0 && (
        <div>
          <div className="lbl" >Credit ledger</div>
          <div className="card asset-list">
            {d.credit_history.map((c) => (
              <div key={c.id} className="row between" >
                <div><b >{c.amount_cents >= 0 ? '+' : ''}{fmtMoney(c.amount_cents)}</b>
                  {c.reason && <span className="muted" >{c.reason}</span>}</div>
                <span className="muted mono" >{timeAgo(c.ts)}</span>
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
  const verificationRequired = d.user.account_kind === 'verification_required'
  const isCompanySeat = !verificationRequired && !!d.user.company && d.user.company.owner_id !== d.user.id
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
                  <td className={overridden ? 'ov' : ''}>{fmtLimit(el.effective[r.key])}{overridden && <Icon name="bolt" size={12}  title="Overridden" />}</td>
                  <td className="num">{fmtInt(r.usage)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}

      <div className="actiongrid">
        {!isCompanySeat && !verificationRequired && can('manage_limits') && d.plan && <ActionTile icon="gauge" title="Override limits" sub="Raise or lower this account's caps" onClick={() => setModal({ type: 'limits' })} />}
        {!isCompanySeat && !verificationRequired && can('manage_limits') && <ActionTile icon="bolt" title="Override features" sub="Scraping · integrations · SSO" onClick={() => setModal({ type: 'features' })} />}
      </div>

      {feats && (
        <div>
          <div className="lbl" >Effective features</div>
          <div className="statrow">
            <div className="st"><div className="l">Scraping</div><div className="v" >{titleCase(feats.scraping)}</div></div>
            <div className="st"><div className="l">Custom integrations</div><div className="v" >{feats.custom_integrations ? 'On' : 'Off'}</div></div>
            <div className="st"><div className="l">SSO</div><div className="v" >{feats.sso ? 'On' : 'Off'}</div></div>
          </div>
          {d.overrides?.features && <div className="muted" ><Icon name="bolt" size={11} /> Some features are overridden for this account.</div>}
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
      window.open(r.begin_url, '_blank', 'noopener,noreferrer')
      toast.info('Impersonation link opened', 'Use a separate browser profile — it swaps the shared session cookie.')
    } catch (e) { toast.error(e) } finally { setBusy('') }
  }

  return (
    <div className="stack">
      <div className="lbl">Active sessions ({d.sessions.length})</div>
      <div className="card asset-list">
        {d.sessions.length === 0 ? <div className="card-pad muted">No active sessions.</div> :
          d.sessions.map((s) => (
            <div key={s.id} className="row between" >
              <div className="row gap8"><Icon name="key" size={15}  />
                <div><div  className="truncate">{(s.ua || 'Unknown device').slice(0, 54)}
                  {s.is_impersonation && <Badge tone="warn">impersonation</Badge>}</div>
                  {/* signed in WHEN vs last used WHEN — the second is what says which device they
                      are actually on, and it is the per-device half of the merged "Last active". */}
                  <div className="muted mono" >{s.ip || 'no ip'} · signed in {timeAgo(s.created_at)}
                    {s.last_seen_at ? ` · last used ${timeAgo(s.last_seen_at)}` : ''}</div></div></div>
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
          <div className="grow" >
            <b>Password reset link</b>
            <div ><Copyable value={resetLink}>{resetLink}</Copyable></div>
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
          <div className="lbl" >Tags</div>
          <div className="chiprow" >
            {tags.map((t) => (
              <span key={t} className="chip">{t}<button className="x" onClick={() => saveTags(tags.filter((x) => x !== t))}><Icon name="x" size={11} /></button></span>
            ))}
          </div>
          <form onSubmit={addTag}><input className="input" placeholder="Add a tag + Enter (e.g. vip, fraud-hold)" value={tagInput} onChange={(e) => setTagInput(e.target.value)} /></form>
        </div>
      )}

      <div>
        <div className="lbl" >Internal notes</div>
        <div className="row gap8" >
          <textarea className="textarea" rows={2} placeholder="Add an internal note (admins only)…" value={body} onChange={(e) => setBody(e.target.value)} />
          <button className="btn btn--accent" onClick={add} disabled={busy || !body.trim()}>{busy ? <Spinner /> : <Icon name="plus" size={15} />} Add</button>
        </div>
      </div>

      {d.notes?.length ? (
        <div className="card">
          {d.notes.map((n) => (
            <div key={n.id} >
              <div className="row between"><b >{n.actor}</b>
                <span className="row gap8"><span className="muted mono" >{timeAgo(n.ts)}</span>
                  <button className="iconbtn" onClick={() => del(n.id)}><Icon name="trash" size={13} /></button></span></div>
              <div >{n.body}</div>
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
      <div className="field"><label>Reason {status !== 'active' && <span >(recorded in audit)</span>}</label>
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
  /* "Free trial" is Build + trialing. That is two fields and a piece of folklore, so an admin
     converting someone had to already know the recipe — and setting one without the other gives
     either a paid Build or a trial of whatever plan happened to be selected. One click sets both. */
  const toTrial = () => { setPlan('build'); setStatus('trialing') }
  const isTrial = plan === 'build' && status === 'trialing' 
  const [busy, save] = useSave(async () => {
    apply(await api.setPlan(id, { plan, status, trial_days: Number(trial) || null, reason })); toast.ok(`Plan set to ${plan}`)
  }, toast, onClose)
  return (
    <Modal title="Change plan" sub="Assigns the plan directly (mock checkout — no charge)." onClose={onClose}
      footer={<FormFooter onClose={onClose} onSave={save} busy={busy} label="Apply plan" />}>
      <div className="field">
        <label>Plan</label>
        <Select value={plan} onChange={setPlan} options={planOpts} />
      </div>
      <div className="row gap8 wrap" style={{ marginBottom: 14 }}>
        <button type="button" className={`chip ${isTrial ? 'on' : ''}`} onClick={toTrial}>
          Convert to free trial
        </button>
        <span className="muted" style={{ fontSize: 12 }}>
          {isTrial
            ? 'Build capacity, no price shown, no plan picker — they keep everything they have.'
            : 'Sets Build + trialing in one step.'}
        </span>
      </div>
      <div className="grid-2" >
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
      <div className="grid-2" >
        <div className="field"><label>Type</label><Select value={type} onChange={setType} options={typeOpts} /></div>
        <div className="field"><label>{type === 'percent' ? 'Percent off' : 'Amount off ($)'}</label>
          <input className="input" type="number" min={1} max={type === 'percent' ? 100 : undefined} value={value} onChange={(e) => setValue(e.target.value)} /></div>
      </div>
      <div className="grid-2" >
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
      <div className="muted" >Current balance: <b>{fmtMoney(d.credits_cents)}</b> → new balance <b>{fmtMoney(d.credits_cents + Math.round(Number(dollars || 0) * 100))}</b></div>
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
