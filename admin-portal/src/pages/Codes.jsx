import React, { useEffect, useState } from 'react'
import { api } from '../lib/api.js'
import { Icon } from '../lib/icons.jsx'
import { timeAgo, fmtDate, parseTs } from '../lib/format.js'
import { Modal } from '../ui/Modal.jsx'
import { Select } from '../ui/Select.jsx'
import ConfirmModal from '../ui/Confirm.jsx'
import { Badge, Spinner, Loading, Empty, Copyable } from '../ui/bits.jsx'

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

export default function Codes({ can, toast }) {
  const [list, setList] = useState(null)
  const [open, setOpen] = useState(false)
  const [revoking, setRevoking] = useState(null) // the code row pending revoke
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

  return (
    <>
      <div className="page-head">
        <span className="eyebrow">Access</span>
        <div className="page-head-row"><div className="grow"><h1>Access codes</h1>
          <p>Single-use invite codes. Send one to an invited person; after they create an account and enter it once, their email is authorized and they never need a code again.</p></div>
          {editable && <button className="btn btn--accent" onClick={() => setOpen(true)}><Icon name="plus" size={15} /> New code</button>}</div>
      </div>

      {!list ? <Loading rows={3} /> : list.length === 0 ? (
        <Empty title="No access codes yet" icon="key">{editable ? 'Generate one to invite a user to sign in.' : 'Nothing generated yet.'}</Empty>
      ) : (
        <div className="stack">
          {list.map((c) => {
            const st = STATUS[c.status] || { tone: '', label: c.status }
            const expired = isExpired(c)
            return (
              <div key={c.id} className="card card-pad">
                <div className="row between">
                  <div className="row gap8">
                    <Badge tone={expired ? '' : st.tone} icon="key">{expired ? 'Expired' : st.label}</Badge>
                    {c.email ? <Badge icon="mail">{c.email}</Badge> : <Badge>Anyone</Badge>}
                  </div>
                  <div className="row gap8">
                    <span className="muted mono">{c.created_by} · {timeAgo(c.created_at)}</span>
                    {editable && c.status === 'active' && (
                      <button className="iconbtn" title="Revoke" onClick={() => setRevoking(c)}><Icon name="ban" size={14} /></button>
                    )}
                  </div>
                </div>
                {c.label && <h3>{c.label}</h3>}
                <p className="muted">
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

  const generate = async () => {
    setBusy(true)
    try {
      const r = await api.createAccessCode({
        label: label.trim() || undefined,
        email: email.trim() || undefined,
        ttl_days: Number(days) || 7,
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
          <div className="card card-pad row between" style={{ alignItems: 'center' }}>
            <span className="mono" style={{ fontSize: 20, letterSpacing: '.14em' }}>{code}</span>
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
      <p className="muted">Bind to an email to require that exact address at verification. Leave blank to let anyone with the code through.</p>
    </Modal>
  )
}
