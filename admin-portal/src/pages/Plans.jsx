import React, { useEffect, useState } from 'react'
import { api } from '../lib/api.js'
import { Icon } from '../lib/icons.jsx'
import { fmtLimit, fmtDollars, titleCase } from '../lib/format.js'
import { Modal } from '../ui/Modal.jsx'
import { Select } from '../ui/Select.jsx'
import { Badge, Spinner, Loading, Empty, SectionLabel } from '../ui/bits.jsx'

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
        <div className="page-head-row">
          <div className="grow">
            <h1>Plans &amp; catalog</h1>
            <p>What every tier offers. {editable
              ? 'Edit a plan to change limits, pricing, and features platform-wide.'
              : 'Read-only — you need the “Edit the plan catalog” permission to change packaging.'}</p>
          </div>
        </div>
      </div>

      {plans.length === 0 ? (
        <Empty icon="creditcard" title="No plans configured" />
      ) : (
        <div className="grid-3">
          {plans.map((p) => {
            const overridden = p._overridden?.length > 0
            return (
              <div className="card" key={p.key}>
                <div className="card-pad">
                  <div className="row between wrap gap8">
                    <span className="eyebrow">{p.key}</span>
                    <span className="row gap6">
                      {p.highlight && <Badge tone="accent">Popular</Badge>}
                      {overridden && (
                        <span title={`Overridden: ${p._overridden.join(', ')}`}>
                          <Badge tone="warn" icon="bolt">Edited</Badge>
                        </span>
                      )}
                      {!p.billable && <Badge>Internal</Badge>}
                    </span>
                  </div>

                  <h3 className="display" style={{ fontSize: 20, margin: '12px 0 4px' }}>{p.name}</h3>
                  {p.blurb && <p className="muted" style={{ margin: 0, fontSize: 12.5, lineHeight: 1.5 }}>{p.blurb}</p>}

                  <div className="display" style={{ fontSize: 30, margin: '16px 0 14px' }}>
                    {fmtDollars(p.platform_fee)}
                    <span className="muted" style={{ fontSize: 14, fontWeight: 600, marginLeft: 4 }}>/mo</span>
                  </div>

                  <div className="statrow">
                    <div className="st"><div className="l">Workspaces</div><div className="v">{fmtLimit(p.max_workspaces)}</div></div>
                    <div className="st"><div className="l">Seats</div><div className="v">{fmtLimit(p.max_seats)}</div></div>
                    <div className="st"><div className="l">Signals/day</div><div className="v">{fmtLimit(p.signals_per_day)}</div></div>
                  </div>

                  <div className="chiprow" style={{ marginTop: 14 }}>
                    <span className="chip"><Icon name="bolt" size={12} /> {titleCase(p.scraping)} scraping</span>
                    {p.custom_integrations && <span className="chip"><Icon name="check" size={12} /> Custom integrations</span>}
                    {p.sso && <span className="chip"><Icon name="check" size={12} /> SSO</span>}
                  </div>

                  {editable && (
                    <>
                      <div className="divider" />
                      <div className="row gap8">
                        <button className="btn btn--sm" style={{ flex: 1 }} onClick={() => setEdit(p)}>
                          <Icon name="edit" size={14} /> Edit plan
                        </button>
                        {overridden && (
                          <button className="btn btn--sm btn--ghost" onClick={async () => {
                            try { await api.resetPlanOverride(p.key); toast.ok('Reset to defaults'); load() }
                            catch (e) { toast.error(e) }
                          }}>
                            <Icon name="refresh" size={13} /> Reset
                          </button>
                        )}
                      </div>
                    </>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}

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
    <Modal title={`Edit ${plan.name}`} sub="Changes apply platform-wide to every account on this plan." onClose={onClose}
      footer={<>
        <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="btn btn--accent" onClick={save} disabled={busy}>{busy ? <Spinner /> : null}Save plan</button>
      </>}>
      <SectionLabel>Basics</SectionLabel>
      <div className="grid-2">
        <div className="field"><label>Name</label>
          <input className="input" value={form.name} onChange={(e) => set('name', e.target.value)} /></div>
        <div className="field"><label>Scraping</label>
          <Select value={form.scraping} onChange={(v) => set('scraping', v)}
            options={[{ value: 'payg', label: 'Pay as you go' }, { value: 'unlimited', label: 'Unlimited' }]} /></div>
      </div>
      <div className="field"><label>Blurb</label>
        <input className="input" value={form.blurb} onChange={(e) => set('blurb', e.target.value)} /></div>

      <SectionLabel>Limits &amp; pricing</SectionLabel>
      <div className="grid-2">
        {NUM_FIELDS.map(([k, label, limit]) => (
          <div className="field" key={k}>
            <label>{label}{limit && <span className="muted"> · blank = unlimited</span>}</label>
            <input className="input" type="number" value={form[k]} onChange={(e) => set(k, e.target.value)}
              placeholder={limit ? 'unlimited' : '0'} />
          </div>
        ))}
      </div>

      <SectionLabel>Features</SectionLabel>
      <div className="row gap20 wrap">
        <label className="toggle"><input type="checkbox" checked={form.custom_integrations} onChange={(e) => set('custom_integrations', e.target.checked)} /><span className="tk" /> Custom integrations</label>
        <label className="toggle"><input type="checkbox" checked={form.sso} onChange={(e) => set('sso', e.target.checked)} /><span className="tk" /> SSO</label>
        <label className="toggle"><input type="checkbox" checked={form.highlight} onChange={(e) => set('highlight', e.target.checked)} /><span className="tk" /> Mark “popular”</label>
      </div>
    </Modal>
  )
}
