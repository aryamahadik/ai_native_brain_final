import React, { useEffect, useMemo, useState } from 'react'
import { api } from '../lib/api.js'
import { Icon } from '../lib/icons.jsx'
import { timeAgo, fmtDate, fmtInt, parseTs } from '../lib/format.js'
import { Modal } from '../ui/Modal.jsx'
import { Select } from '../ui/Select.jsx'
import ConfirmModal from '../ui/Confirm.jsx'
import { Badge, Spinner, Loading, Empty, Copyable, StatCard } from '../ui/bits.jsx'

// One admin-generated code = "reach the Vernais sign-in page ONCE". Status: active → redeemed (used) →
// or revoked. The raw code is shown ONLY at generation time (stored hash-only), so the modal surfaces it
// prominently for the admin to copy and send.
const STATUS = {
  active: { tone: 'ok', label: 'Active' },
  used: { tone: 'accent', label: 'Redeemed' },
  revoked: { tone: 'bad', label: 'Revoked' },
}

const isExpired = (c) => {
  const d = parseTs(c.expires_at)
  return c.status === 'active' && d && d.getTime() < Date.now()
}

const FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'active', label: 'Active' },
  { value: 'used', label: 'Redeemed' },
  { value: 'revoked', label: 'Revoked' },
  { value: 'expired', label: 'Expired' },
  { value: 'trial', label: 'Trial codes' },
  { value: 'official', label: 'Official codes' },
]

export default function Codes({ can, toast }) {
  const [list, setList] = useState(null)
  const [open, setOpen] = useState(false)
  const [revoking, setRevoking] = useState(null) // the code row pending revoke
  const [filter, setFilter] = useState('all')
  const editable = can('manage_access_codes')

  const load = () => api.accessCodes().then((r) => setList(r.codes)).catch((e) => toast.error(e))
  useEffect(() => { load() }, [])

  const doRevoke = async (reason) => {
    const c = revoking
    if (!c) return
    try { const r = await api.revokeAccessCode(c.id, reason); setList(r.codes); toast.ok('Code revoked') }
    catch (e) { toast.error(e) }
    finally { setRevoking(null) }
  }

  const counts = useMemo(() => {
    const c = { all: 0, active: 0, used: 0, revoked: 0, expired: 0, trial: 0, official: 0 }
    ;(list || []).forEach((row) => {
      c.all++
      if (row.grant_plan) c.trial++
      else c.official++
      if (isExpired(row)) c.expired++
      else c[row.status] = (c[row.status] || 0) + 1
    })
    return c
  }, [list])

  const rows = (list || []).filter((c) => {
    if (filter === 'all') return true
    if (filter === 'expired') return isExpired(c)
    // The two KIND filters cut across status on purpose: "show me every trial code" is the question
    // you ask when you want to know what free plans are outstanding, redeemed or not.
    if (filter === 'trial') return !!c.grant_plan
    if (filter === 'official') return !c.grant_plan
    return c.status === filter && !isExpired(c)
  })

  return (
    <>
      <div className="page-head">
        <span className="eyebrow">Access</span>
        <div className="page-head-row"><div className="grow"><h1>Access codes</h1>
          <p>Single-use invite codes. Send one to an invited person; after they create an account and enter it once, their email is authorized and they never need a code again.</p></div>
          {editable && <button className="btn btn--accent" onClick={() => setOpen(true)}><Icon name="plus" size={15} /> New code</button>}</div>
      </div>

      {!list ? <Loading rows={3} /> : (
        <>
          <div className="statcards" style={{ marginBottom: 20 }}>
            <StatCard icon="key" label="Total" value={fmtInt(counts.all)} />
            <StatCard icon="check" label="Active" value={fmtInt(counts.active)} />
            <StatCard icon="userCheck" label="Redeemed" value={fmtInt(counts.used)} />
            <StatCard icon="ban" label="Revoked" value={fmtInt(counts.revoked)} />
          </div>

          <div className="row gap8 wrap" style={{ marginBottom: 16 }}>
            {FILTERS.map((f) => (
              <button key={f.value} className={`chip ${filter === f.value ? 'on' : ''}`} onClick={() => setFilter(f.value)}>
                {f.label} <b>{fmtInt(counts[f.value] || 0)}</b>
              </button>
            ))}
          </div>

          {rows.length === 0 ? (
            <Empty title={list.length === 0 ? 'No access codes yet' : 'No codes match'} icon="key">
              {list.length === 0 ? (editable ? 'Generate one to invite a user to sign in.' : 'Nothing generated yet.') : 'Try a different filter.'}
            </Empty>
          ) : (
            <div className="stack">
              {rows.map((c) => {
                const st = STATUS[c.status] || { tone: '', label: c.status }
                const expired = isExpired(c)
                return (
                  <div key={c.id} className="card card-pad">
                    <div className="row between wrap gap8">
                      <div className="row gap8">
                        <Badge tone={expired ? 'warn' : st.tone} icon="key">{expired ? 'Expired' : st.label}</Badge>
                        {/* Once minted the two kinds are indistinguishable, and sending the wrong
                            one hands out a free plan (or asks a trial user to pay). Say which it is. */}
                        {c.grant_plan
                          ? <Badge tone="accent" icon="gift">Trial · {c.grant_plan}</Badge>
                          : <Badge icon="creditcard">Official</Badge>}
                        {c.email ? <Badge icon="mail">{c.email}</Badge> : <Badge>Anyone</Badge>}
                      </div>
                      <div className="row gap8">
                        <span className="muted mono" style={{ fontSize: 11 }}>{c.created_by} · {timeAgo(c.created_at)}</span>
                        {editable && c.status === 'active' && (
                          <button className="iconbtn" title="Revoke" onClick={() => setRevoking(c)}><Icon name="ban" size={14} /></button>
                        )}
                      </div>
                    </div>
                    {c.label && <h3 className="display" style={{ fontSize: 15, margin: '10px 0 2px' }}>{c.label}</h3>}
                    <p className="muted" style={{ margin: c.label ? 0 : '10px 0 0', fontSize: 12.5 }}>
                      {c.status === 'used'
                        ? `Activated by ${c.used_by_email || 'a user'} · ${timeAgo(c.redeemed_at)}`
                        : c.status === 'revoked'
                          ? 'Revoked — no longer valid'
                          : expired
                            ? `Expired ${fmtDate(c.expires_at, true)}`
                            : `Valid until ${fmtDate(c.expires_at, true)}`}
                    </p>
                  </div>
                )
              })}
            </div>
          )}
        </>
      )}

      {open && <GenerateModal onClose={() => setOpen(false)} toast={toast} onSaved={(r) => setList(r.codes)} />}
      {revoking && (
        <ConfirmModal title="Revoke this access code?" confirmLabel="Revoke" danger
          message="The code stops working immediately, and any active grant it minted is killed. This cannot be undone."
          onClose={() => setRevoking(null)} onConfirm={doRevoke} />
      )}
    </>
  )
}

function GenerateModal({ onClose, toast, onSaved }) {
  const [label, setLabel] = useState('')
  const [email, setEmail] = useState('')
  const [days, setDays] = useState('7')
  const [busy, setBusy] = useState(false)
  const [code, setCode] = useState('') // the raw code, once generated
  /* '' = an OFFICIAL code: the recipient chooses and pays for a plan.
     A plan key = a TRIAL code: redeeming it assigns that plan, so the picker never appears. */
  const [grant, setGrant] = useState('')
  const [plans, setPlans] = useState([])

  /* Read the REAL catalog rather than hardcoding a list — the plans are admin-editable on the Plans
     page, so a hardcoded option would keep offering a plan that had been renamed or retired. Only
     `selectable` plans are offered: `internal` is unlimited and exists for testing, and handing it
     to a trial user would give them more than a paying customer. */
  useEffect(() => {
    let live = true
    api.plans()
      .then((r) => { if (live) setPlans((r.plans || []).filter((p) => p.selectable)) })
      .catch(() => { /* the official-code path does not need the catalog */ })
    return () => { live = false }
  }, [])

  const generate = async () => {
    setBusy(true)
    try {
      const r = await api.createAccessCode({
        label: label.trim() || undefined,
        email: email.trim() || undefined,
        ttl_days: Number(days) || 7,
        grant_plan: grant || undefined,
      })
      setCode(r.code)
      onSaved(r)
      toast.ok('Access code generated')
    } catch (e) { toast.error(e) } finally { setBusy(false) }
  }

  if (code) {
    return (
      <Modal title="Access code generated" sub="This is the only time the code is shown. Copy it and send it to the user." onClose={onClose}
        footer={<button className="btn btn--accent" onClick={onClose}>Done</button>}>
        <div className="field">
          <label>Share this code</label>
          <div className="row between" style={{ alignItems: 'center', padding: '14px 16px', borderRadius: 'var(--r-lg)', background: 'var(--accent-weak)', border: '1px solid var(--accent-line)' }}>
            <span className="mono" style={{ fontSize: 20, fontWeight: 700, letterSpacing: '.14em', color: 'var(--accent)' }}>{code}</span>
            <Copyable value={code}>Copy code</Copyable>
          </div>
        </div>
        <p className="muted">Send it to the invited person. They create an account on Vernais and enter it once to activate — after that they sign in freely, no code needed.</p>
      </Modal>
    )
  }

  return (
    <Modal title="Generate access code" sub="A single-use code that authorizes one person's account." onClose={onClose}
      footer={<><button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="btn btn--accent" onClick={generate} disabled={busy}>{busy ? <Spinner /> : null}Generate</button></>}>
      <div className="field"><label>Label <span className="muted">(optional)</span></label>
        <input className="input" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Acme pilot — Jane" autoFocus /></div>
      <div className="grid-2">
        <div className="field"><label>Bind to email <span className="muted">(optional)</span></label>
          <input className="input" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="jane@acme.com" /></div>
        <div className="field"><label>Expires in</label>
          <Select value={days} onChange={setDays} options={[
            { value: '1', label: '1 day' }, { value: '3', label: '3 days' },
            { value: '7', label: '7 days' }, { value: '14', label: '14 days' }, { value: '30', label: '30 days' }]} /></div>
      </div>
      <div className="field">
        <label>Code type</label>
        <Select value={grant} onChange={setGrant} options={[
          { value: '', label: 'Official — they choose and pay for a plan' },
          ...plans.map((p) => ({ value: p.key, label: `Trial — starts on ${p.name}, no plan screen` })),
        ]} />
      </div>
      <p className="muted">
        {grant
          ? `Redeeming this puts the account straight onto ${(plans.find((p) => p.key === grant) || {}).name || grant} — they never see the plan picker. On a work-email domain, the first person to redeem one establishes that company and owns it; colleagues afterwards join as members on that plan.`
          : 'Bind to an email to require that exact address at verification. Leave blank to let anyone with the code through.'}
      </p>
    </Modal>
  )
}
