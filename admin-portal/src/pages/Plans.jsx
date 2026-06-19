import React, { useEffect, useState } from 'react'
import { api } from '../lib/api.js'
import { Icon } from '../lib/icons.jsx'
import { fmtLimit, fmtInt, titleCase, PLAN_COLORS } from '../lib/format.js'
import { Modal } from '../ui/Modal.jsx'
import { Select } from '../ui/Select.jsx'
import { Badge, Spinner, Loading, Empty } from '../ui/bits.jsx'

const NUM_FIELDS = [
  ['max_workspaces', 'Workspaces', true],
  ['max_seats', 'Seats', true],
  ['signals_per_day', 'Signals / day', true],
  ['platform_fee', 'Platform fee ($/mo)', false],
  ['signal_overage_per_m', 'Overage ($/M)', false],
  ['chat_seat_mo', 'Chat seat ($/mo)', false],
  ['power_seat_mo', 'Power seat ($/mo)', false],
]

export default function Plans({ can, toast }) {
  const [plans, setPlans] = useState(null)
  const [edit, setEdit] = useState(null)
  const editable = can('edit_catalog')

  const load = () => api.plans().then((r) => setPlans(r.plans)).catch((e) => toast.error(e))
  useEffect(() => { load() }, [])

  if (!plans) return <Loading rows={3} />

  return (
    <>
      <div className="page-head">
        <span className="eyebrow">Packaging</span>
        <div className="page-head-row"><div className="grow"><h1>Plans & catalog</h1>
          <p>What every tier offers. {editable ? 'Edit a plan to change limits, pricing, and features platform-wide.' : 'Read-only — you need the “Edit the plan catalog” permission to change packaging.'}</p></div></div>
      </div>

      <div className="grid-3">
        {plans.map((p) => (
          <div className="card" key={p.key} style={{ display: 'flex', flexDirection: 'column' }}>
            <div className="card-pad" style={{ flex: 1 }}>
              <div className="row between" style={{ marginBottom: 4 }}>
                <span className="eyebrow" style={{ color: PLAN_COLORS[p.key] || 'var(--ink-4)' }}>{p.key}</span>
                <span className="row gap6">
                  {p.highlight && <Badge tone="accent">Popular</Badge>}
                  {p._overridden?.length > 0 && <Badge tone="warn" icon="bolt">Edited</Badge>}
                  {!p.billable && <Badge>Internal</Badge>}
                </span>
              </div>
              <h3 className="serif" style={{ fontSize: 22, fontWeight: 500, margin: '0 0 2px' }}>{p.name}</h3>
              <div style={{ fontSize: 13, color: 'var(--ink-3)', minHeight: 36 }}>{p.blurb}</div>
              <div className="serif" style={{ fontSize: 30, fontWeight: 500, margin: '12px 0 14px', letterSpacing: '-.02em' }}>
                ${fmtInt(p.platform_fee)}<span style={{ fontSize: 14, color: 'var(--ink-3)' }} className="serif"> /mo</span>
              </div>
              <div className="statrow" style={{ gridTemplateColumns: '1fr 1fr 1fr' }}>
                <div className="st"><div className="l">Workspaces</div><div className="v" style={{ fontSize: 15 }}>{fmtLimit(p.max_workspaces)}</div></div>
                <div className="st"><div className="l">Seats</div><div className="v" style={{ fontSize: 15 }}>{fmtLimit(p.max_seats)}</div></div>
                <div className="st"><div className="l">Signals/day</div><div className="v" style={{ fontSize: 15 }}>{fmtLimit(p.signals_per_day)}</div></div>
              </div>
              <div className="chiprow" style={{ marginTop: 12 }}>
                <span className="chip"><Icon name="bolt" size={12} /> {titleCase(p.scraping)} scraping</span>
                {p.custom_integrations && <span className="chip"><Icon name="check" size={12} /> Custom integrations</span>}
                {p.sso && <span className="chip"><Icon name="check" size={12} /> SSO</span>}
              </div>
            </div>
            {editable && (
              <div className="card-foot" style={{ padding: 14, borderTop: '1px solid var(--line)', display: 'flex', gap: 8 }}>
                <button className="btn btn--sm btn--block" onClick={() => setEdit(p)}><Icon name="edit" size={14} /> Edit plan</button>
                {p._overridden?.length > 0 && <button className="btn btn--sm" onClick={async () => {
                  try { await api.resetPlanOverride(p.key); toast.ok('Reset to defaults'); load() } catch (e) { toast.error(e) }
                }}>Reset</button>}
              </div>
            )}
          </div>
        ))}
      </div>

      {edit && <PlanEditModal plan={edit} onClose={() => setEdit(null)} toast={toast} onSaved={() => { setEdit(null); load() }} />}
    </>
  )
}

function PlanEditModal({ plan, onClose, toast, onSaved }) {
  const [form, setForm] = useState(() => {
    const f = {}
    NUM_FIELDS.forEach(([k]) => { f[k] = plan[k] === null ? '' : plan[k] })
    f.name = plan.name; f.blurb = plan.blurb
    f.scraping = plan.scraping; f.custom_integrations = !!plan.custom_integrations; f.sso = !!plan.sso; f.highlight = !!plan.highlight
    return f
  })
  const [busy, setBusy] = useState(false)
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }))

  const save = async () => {
    setBusy(true)
    const patch = { name: form.name, blurb: form.blurb, scraping: form.scraping,
      custom_integrations: form.custom_integrations, sso: form.sso, highlight: form.highlight }
    NUM_FIELDS.forEach(([k, , limit]) => {
      const v = form[k]
      if (limit) patch[k] = (v === '' || v === null) ? null : Number(v)
      else patch[k] = v === '' ? 0 : Number(v)
    })
    try { await api.setPlanOverride(plan.key, patch); toast.ok(`${form.name} updated`); onSaved() }
    catch (e) { toast.error(e) } finally { setBusy(false) }
  }

  return (
    <Modal title={`Edit ${plan.name}`} sub="Changes apply platform-wide to every account on this plan." width={560} onClose={onClose}
      footer={<><button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="btn btn--accent" onClick={save} disabled={busy}>{busy ? <Spinner /> : null}Save plan</button></>}>
      <div className="grid-2" style={{ gap: 12 }}>
        <div className="field"><label>Name</label><input className="input" value={form.name} onChange={(e) => set('name', e.target.value)} /></div>
        <div className="field"><label>Scraping</label><Select value={form.scraping} onChange={(v) => set('scraping', v)} options={[{ value: 'payg', label: 'Pay as you go' }, { value: 'unlimited', label: 'Unlimited' }]} /></div>
      </div>
      <div className="field"><label>Blurb</label><input className="input" value={form.blurb} onChange={(e) => set('blurb', e.target.value)} /></div>
      <div className="grid-2" style={{ gap: 12 }}>
        {NUM_FIELDS.map(([k, label, limit]) => (
          <div className="field" key={k}><label>{label}{limit && <span className="muted"> · blank = ∞</span>}</label>
            <input className="input" type="number" value={form[k]} onChange={(e) => set(k, e.target.value)} placeholder={limit ? 'unlimited' : '0'} /></div>
        ))}
      </div>
      <div className="row gap20 wrap">
        <label className="toggle"><input type="checkbox" checked={form.custom_integrations} onChange={(e) => set('custom_integrations', e.target.checked)} /><span className="tk" /> Custom integrations</label>
        <label className="toggle"><input type="checkbox" checked={form.sso} onChange={(e) => set('sso', e.target.checked)} /><span className="tk" /> SSO</label>
        <label className="toggle"><input type="checkbox" checked={form.highlight} onChange={(e) => set('highlight', e.target.checked)} /><span className="tk" /> Mark “popular”</label>
      </div>
    </Modal>
  )
}
