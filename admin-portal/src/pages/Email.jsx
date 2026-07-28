// Broadcast email — compose a message, choose exactly who receives it, send it.
//
// This is a full-width SECTION, not a modal. The composer needs a message editor, a live preview,
// and a recipient table with per-row checkboxes side by side; the shared Modal is CSS-capped at
// min(520px, 96vw), so putting this in one produced a cramped popup that could not show any of it.
//
// Two things make this page different from every other one in the portal:
//   1. Sending is IRREVERSIBLE. The recipient count is always resolved by the SERVER, re-resolved
//      before sending, and the operator types it to confirm. If it moved in between, the send is
//      refused and they look again.
//   2. The From address is a CLOSED LIST from the backend. There is deliberately no free-text field
//      — a typed address would reach a mail header.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../lib/api.js'
import { Icon } from '../lib/icons.jsx'
import { fmtInt, fmtDate, timeAgo, initials } from '../lib/format.js'
import { Select } from '../ui/Select.jsx'
import { Modal } from '../ui/Modal.jsx'
import { Badge, Checkbox, Spinner, Loading, Empty, StatCard, Pager } from '../ui/bits.jsx'

const REL_LABEL = {
  owner: 'Workspace owner', company_owner: 'Company owner', seat: 'Seat',
  company_member: 'Company member', registered: 'No workspace',
}
const STATE_TONE = { sent: 'ok', sending: 'accent', queued: '', failed: 'bad', stopped: 'warn' }

/* ── shared bits ─────────────────────────────────────────────────────────── */

function FacetList({ label, help, options, value, onChange, labelFor }) {
  const set = new Set(value || [])
  if (!options?.length) return null
  const toggle = (v, on) => {
    const next = new Set(set)
    if (on) next.add(v); else next.delete(v)
    onChange(Array.from(next))
  }
  return (
    <div className="field">
      <label>{label}{set.size > 0 && <span className="muted"> · {set.size} selected</span>}</label>
      {help && <p className="muted bc-help">{help}</p>}
      <div className="facetlist" role="group" aria-label={label}>
        {options.map((o) => {
          const text = labelFor ? labelFor(o.value) : o.value
          // A <div>, not a <label>: the Checkbox atom renders its OWN <label>, and nesting labels is
          // invalid HTML and makes the click target ambiguous.
          return (
            <div key={o.value} className="facetrow" onClick={() => toggle(o.value, !set.has(o.value))}>
              <Checkbox checked={set.has(o.value)} onChange={(on) => toggle(o.value, on)} aria-label={text} />
              <span className="grow">{text}</span>
              <b>{fmtInt(o.count)}</b>
            </div>
          )
        })}
      </div>
    </div>
  )
}

// Renders PASTED HTML. The isolation here is the security boundary, not the server-side scrub:
// this origin holds the admin session and sets no script-src CSP, so an <iframe> with `sandbox`
// and NO allow-scripts is what guarantees the markup cannot run, reach our DOM, or read a cookie.
// `srcDoc` (not src) keeps it a same-document string with an opaque origin, and the injected CSP
// blocks every outbound request so a template cannot phone home from the console either.
const SANDBOX_CSP =
  '<meta http-equiv="Content-Security-Policy" ' +
  `content="default-src 'none'; img-src data: https: http:; style-src 'unsafe-inline' 'self'; font-src data:;">`

function HtmlPreview({ html, height = 460 }) {
  const doc = `<!doctype html><html><head><meta charset="utf-8">${SANDBOX_CSP}` +
    `<base target="_blank"></head><body style="margin:0">${html || ''}</body></html>`
  return (
    <iframe className="tpl-frame" style={{ height }} sandbox="" srcDoc={doc}
      title="Email template preview" />
  )
}

function MailPreview({ heading, subject, body, btnLabel, btnUrl }) {
  const paras = String(body || '').split(/\n{2,}/).filter(Boolean)
  return (
    <div className="mailpreview">
      <div className="mailpreview__brand">vernais</div>
      <div className="mailpreview__card">
        <h3>{heading || subject || 'Your headline'}</h3>
        {paras.length ? paras.map((p, i) => <p key={i}>{p}</p>)
          : <p className="mailpreview__ph">Your message appears here. A blank line starts a new paragraph.</p>}
        {btnLabel && btnUrl && <span className="mailpreview__btn">{btnLabel}</span>}
      </div>
      <div className="mailpreview__foot">Vernais is a product of Atmosphor, Inc. · Privacy · Terms · Unsubscribe</div>
    </div>
  )
}

/* ── the page ────────────────────────────────────────────────────────────── */

export default function Email({ can, toast }) {
  const editable = can('broadcast')
  const [view, setView] = useState('list')          // list | compose | templates
  const [data, setData] = useState(null)
  const [opts, setOpts] = useState(null)
  const [tpl, setTpl] = useState(null)              // { templates, variables, … }
  const [openId, setOpenId] = useState(null)

  const loadTemplates = useCallback(() => {
    api.emailTemplates().then(setTpl).catch(() => setTpl(null))
  }, [])

  const load = useCallback(() => {
    api.emails().then(setData).catch((e) => toast.error(e))
  }, [])
  useEffect(() => {
    load()
    loadTemplates()
    api.emailAudienceOptions().then(setOpts).catch(() => setOpts(null))
  }, [load, loadTemplates])

  // A campaign sends on a background thread, so the counters move after the response returns.
  useEffect(() => {
    if (view !== 'list') return
    if (!data?.rows?.some((r) => r.state === 'sending' || r.state === 'queued')) return
    const t = setInterval(load, 3000)
    return () => clearInterval(t)
  }, [data, load, view])

  const rows = data?.rows || []
  const transport = data?.transport
  const totals = useMemo(() => ({
    campaigns: data?.total || 0,
    delivered: rows.reduce((n, r) => n + (r.sent || 0), 0),
    failed: rows.reduce((n, r) => n + (r.failed || 0), 0),
  }), [data, rows])

  if (view === 'compose') {
    return (
      <Compose senders={data?.senders || []} defaultSender={data?.default_sender} opts={opts}
        templates={tpl?.templates || []} transport={transport} toast={toast}
        onBack={() => { setView('list'); load() }}
        onSent={() => { setView('list'); load() }} />
    )
  }
  if (view === 'templates') {
    return <Templates data={tpl} toast={toast} onBack={() => setView('list')} onChanged={setTpl} />
  }

  return (
    <>
      <div className="page-head">
        <span className="eyebrow">Communications</span>
        <div className="page-head-row">
          <div className="grow">
            <h1>Broadcast email</h1>
            <p>Write a message, choose exactly who receives it, and send it from one of your company mailboxes.</p>
          </div>
          {editable && (
            <div className="row gap8">
              <button className="btn" onClick={() => setView('templates')}>
                <Icon name="layers" size={15} /> Templates
                {tpl?.templates?.length ? <b className="tpl-count">{tpl.templates.length}</b> : null}
              </button>
              <button className="btn btn--accent" onClick={() => setView('compose')}>
                <Icon name="mail" size={15} /> New broadcast
              </button>
            </div>
          )}
        </div>
      </div>

      {data?.deliverability?.checks?.some((c) => c.level !== 'ok') && (
        <div className="card card-pad">
          <div className="card-head bc-aud-head">
            <h3>Deliverability</h3>
            <span className="muted">why mail lands in spam — the parts we control</span>
          </div>
          <div className="deliv">
            {data.deliverability.checks.map((c, i) => (
              <div key={i} className={`deliv-row deliv-row--${c.level}`}>
                <Icon name={c.level === 'ok' ? 'check' : 'alert'} size={14} />
                <div><b>{c.title}</b>{c.detail && <span>{c.detail}</span>}</div>
              </div>
            ))}
            <p className="muted bc-help">
              SPF, DKIM and DMARC are configured at your registrar, not here — audit them with
              <span className="mono"> python3 -m admin.deliverability atmosphor.com</span>.
            </p>
          </div>
        </div>
      )}

      <div className="statcards">
        <StatCard icon="mail" label="Campaigns" value={fmtInt(totals.campaigns)} />
        <StatCard icon="check" label="Delivered" value={fmtInt(totals.delivered)} />
        <StatCard icon="alert" label="Failed" value={fmtInt(totals.failed)} />
        <StatCard icon="plug" label="Transport" value={transport?.mode || '…'} />
      </div>

      {!data ? <Loading rows={3} /> : rows.length === 0 ? (
        <Empty title="No broadcasts yet" icon="mail">
          {editable ? 'Compose one to reach a segment of the platform.' : 'Nothing sent yet.'}
        </Empty>
      ) : (
        <div className="stack">
          {rows.map((c) => (
            <button type="button" key={c.id} className="card card-pad campaign-row" onClick={() => setOpenId(c.id)}>
              <div className="row between">
                <div className="row gap8">
                  <Badge tone={STATE_TONE[c.state] ?? ''}>{c.state}</Badge>
                  <b>{c.subject}</b>
                </div>
                <span className="muted mono">{c.actor} · {timeAgo(c.created_at)}</span>
              </div>
              <div className="row gap8 wrap bc-meta">
                <span className="muted"><Icon name="mail" size={12} /> {c.sender_address}</span>
                <span className="muted"><Icon name="users" size={12} /> {fmtInt(c.recipients_total)} recipients</span>
                <span className="muted"><Icon name="check" size={12} /> {fmtInt(c.sent)} delivered</span>
                {c.failed > 0 && <span className="muted"><Icon name="alert" size={12} /> {fmtInt(c.failed)} failed</span>}
              </div>
            </button>
          ))}
        </div>
      )}

      {openId && <CampaignModal id={openId} toast={toast} onClose={() => setOpenId(null)} onChanged={load} />}
    </>
  )
}

/* ── the composer (full-width section) ───────────────────────────────────── */

function Compose({ senders, defaultSender, opts, templates, transport, toast, onBack, onSent }) {
  const [subject, setSubject] = useState('')
  const [heading, setHeading] = useState('')
  const [body, setBody] = useState('')
  const [sender, setSender] = useState(defaultSender || senders[0]?.key || '')
  const [btnLabel, setBtnLabel] = useState('')
  const [btnUrl, setBtnUrl] = useState('')
  const [testTo, setTestTo] = useState('')
  const [busy, setBusy] = useState('')
  const [templateId, setTemplateId] = useState('')   // '' = the branded layout
  const template = templates?.find((t) => t.id === templateId) || null

  // audience
  const [mode, setMode] = useState('filter')          // filter | pick
  const [aud, setAud] = useState({})
  const [picked, setPicked] = useState(() => new Set())
  const [resolved, setResolved] = useState(null)
  const [resolving, setResolving] = useState(false)
  const [confirm, setConfirm] = useState('')

  const senderOpts = senders.map((s) => ({ value: s.key, label: `${s.name} · ${s.address}` }))
  const chosen = senders.find((s) => s.key === sender)
  const patch = (k, v) => setAud((a) => ({ ...a, [k]: v }))

  // The payload the server resolves. In pick mode the ids are authoritative; in filter mode they
  // are not sent at all, so a stale selection can never leak into a filtered send.
  const payload = useMemo(() => (
    mode === 'pick'
      ? { mode: 'pick', user_ids: Array.from(picked) }
      : { ...aud, mode: 'filter' }
  ), [mode, aud, picked])

  // Debounced: every keystroke and every tick changes the payload identity, and each resolve is a
  // multi-table read behind a 60/min limiter. `confirm` is cleared on each new result so a typed
  // confirmation can never authorise a count that has since changed.
  useEffect(() => {
    if (mode === 'pick' && picked.size === 0) { setResolved({ count: 0, stats: {}, sample: [] }); return }
    let alive = true
    setResolving(true)
    const t = setTimeout(() => {
      api.emailAudience(payload)
        .then((r) => { if (alive) { setResolved(r); setConfirm('') } })
        .catch((e) => { if (alive) toast.error(e) })
        .finally(() => { if (alive) setResolving(false) })
    }, 350)
    return () => { alive = false; clearTimeout(t) }
  }, [payload, mode, picked.size])

  const count = resolved?.count ?? 0
  // A custom template CARRIES the message, so only a subject is required with one.
  const canWrite = Boolean(subject.trim()) && (template ? true : Boolean(body.trim()))
  const excluded = Object.entries(resolved?.stats?.excluded || {})
  const cappedAt = resolved?.stats?.capped_at
  const srcTruncated = resolved?.stats?.source_truncated
  const ready = canWrite && count > 0 && confirm === String(count) && !resolving

  const sendTest = async () => {
    if (!testTo.trim()) return
    setBusy('test')
    try {
      await api.sendEmailCampaign({ subject, heading: heading || subject, body, sender,
        button_label: btnLabel || null, button_url: btnUrl || null, test_to: testTo.trim(),
        template_id: templateId || null })
      toast.ok(`Test sent to ${testTo.trim()}`)
    } catch (e) { toast.error(e) } finally { setBusy('') }
  }

  const send = async () => {
    setBusy('send')
    try {
      const r = await api.sendEmailCampaign({
        subject, heading: heading || subject, body, sender,
        button_label: btnLabel || null, button_url: btnUrl || null,
        audience: payload, confirm, template_id: templateId || null,
      })
      toast.ok(`Sending to ${fmtInt(r.recipients)} recipient${r.recipients === 1 ? '' : 's'}`)
      onSent()
    } catch (e) { toast.error(e) } finally { setBusy('') }
  }

  return (
    <>
      <div className="page-head">
        <button className="btn btn--sm btn--ghost bc-back" onClick={onBack}>
          <Icon name="chevLeft" size={14} /> All broadcasts
        </button>
        <div className="page-head-row">
          <div className="grow"><h1>New broadcast</h1>
            <p>Everything below is what recipients will see. Nothing sends until you confirm the count.</p></div>
        </div>
      </div>

      {transport && !transport.configured && (
        <div className="alert alert--warn">
          <Icon name="alert" className="a-ico" />
          <div><b>No mail transport is configured.</b> You can compose and preview, but nothing can be delivered.</div>
        </div>
      )}

      {/* 1 — message + live preview, side by side */}
      <div className="bc-split">
        <div className="card card-pad">
          <div className="card-head"><h3>Message</h3></div>
          <div className="field">
            <label>Design</label>
            <Select value={templateId} onChange={setTemplateId}
              options={[{ value: '', label: 'Branded Vernais layout' },
                        ...(templates || []).map((t) => ({ value: t.id, label: `${t.name} · custom HTML` }))]} />
            <p className="muted bc-help">
              {template
                ? 'This custom template carries the whole message. Placeholders are filled per recipient.'
                : 'The standard layout — you write plain text and it is wrapped in the Vernais design.'}
            </p>
          </div>
          <div className="field">
            <label>From</label>
            <Select value={sender} onChange={setSender} options={senderOpts} />
            {chosen && <p className="muted bc-help">{chosen.description}</p>}
          </div>
          <div className="field">
            <label>Subject</label>
            <input className="input" value={subject} onChange={(e) => setSubject(e.target.value)}
              placeholder="What's new in Vernais this month" />
          </div>
          {/* These shape the BRANDED layout only. With a custom template the pasted HTML owns the
              whole body, so showing them would imply an effect they do not have. */}
          {!template && (
            <>
              <div className="field">
                <label>Headline <span className="muted">optional — defaults to the subject</span></label>
                <input className="input" value={heading} onChange={(e) => setHeading(e.target.value)}
                  placeholder="Leave blank to reuse the subject" />
              </div>
              <div className="field">
                <label>Message</label>
                <textarea className="textarea bc-body" rows={9} value={body}
                  onChange={(e) => setBody(e.target.value)}
                  placeholder={'Write plainly.\n\nA blank line starts a new paragraph.'} />
                <p className="muted bc-help">Plain text. Each recipient is greeted by first name and gets
                  their own unsubscribe link.</p>
              </div>
              <div className="grid-2">
                <div className="field">
                  <label>Button label <span className="muted">optional</span></label>
                  <input className="input" value={btnLabel} onChange={(e) => setBtnLabel(e.target.value)}
                    placeholder="Read the changelog" />
                </div>
                <div className="field">
                  <label>Button link</label>
                  <input className="input" value={btnUrl} onChange={(e) => setBtnUrl(e.target.value)}
                    placeholder="https://vernais.com/changelog" />
                </div>
              </div>
            </>
          )}
          {template && (
            <div className="alert alert--accent">
              <Icon name="layers" className="a-ico" />
              <div>Using <b>{template.name}</b>. Edit it in Templates — changes apply to sends made
                after saving.</div>
            </div>
          )}
          <div className="field">
            <label>Send yourself a test first</label>
            <div className="row gap8">
              <input className="input grow" value={testTo} onChange={(e) => setTestTo(e.target.value)}
                placeholder="you@atmosphor.com" />
              <button className="btn" disabled={!canWrite || !testTo.trim() || busy === 'test'} onClick={sendTest}>
                {busy === 'test' ? <Spinner /> : <Icon name="mail" size={14} />} Send test
              </button>
            </div>
          </div>
        </div>

        <div className="card card-pad bc-preview">
          <div className="card-head"><h3>Preview</h3><span className="muted">as recipients see it</span></div>
          {template
            ? <HtmlPreview html={template.html} height={520} />
            : <MailPreview heading={heading} subject={subject} body={body} btnLabel={btnLabel} btnUrl={btnUrl} />}
        </div>
      </div>

      {/* 2 — recipients */}
      <div className="card">
        <div className="card-pad bc-aud-head">
          <div className="card-head"><h3>Recipients</h3></div>
          <div className="seg" role="tablist">
            <button role="tab" aria-selected={mode === 'filter'}
              className={mode === 'filter' ? 'on' : ''} onClick={() => setMode('filter')}>
              <Icon name="filter" size={13} /> By filter
            </button>
            <button role="tab" aria-selected={mode === 'pick'}
              className={mode === 'pick' ? 'on' : ''} onClick={() => setMode('pick')}>
              <Icon name="userCheck" size={13} /> Pick people
            </button>
          </div>
        </div>

        {mode === 'filter'
          ? <FilterAudience opts={opts} aud={aud} patch={patch} />
          : <PickAudience aud={aud} picked={picked} setPicked={setPicked} toast={toast} />}
      </div>

      {(cappedAt || srcTruncated) && (
        <div className="alert alert--warn">
          <Icon name="alert" className="a-ico" />
          <div>
            {cappedAt && <><b>{fmtInt(resolved.stats.matched)}</b> match but only the first
              {' '}<b>{fmtInt(cappedAt)}</b> will be mailed (ADMIN_EMAIL_MAX_RECIPIENTS). Narrow the
              audience, or raise the cap, so nobody is silently left out.<br /></>}
            {srcTruncated && <>The account list was read up to <b>{fmtInt(srcTruncated)}</b> rows
              (ADMIN_USER_LIST_CAP), so this audience may be an arbitrary subset of the platform.</>}
          </div>
        </div>
      )}

      {/* 3 — the send bar, pinned so the count and the button are always in view */}
      <div className="bc-send">
        <div className="bc-send__n">
          <b>{resolving ? '…' : fmtInt(count)}</b>
          <span>recipient{count === 1 ? '' : 's'}</span>
        </div>
        <div className="bc-send__meta">
          <span className="muted">from <b>{chosen?.address || '—'}</b></span>
          {excluded.length > 0 && (
            <span className="row gap6 wrap">
              {excluded.map(([k, n]) => <Badge key={k}>{k.replace(/_/g, ' ')} · {fmtInt(n)}</Badge>)}
            </span>
          )}
        </div>
        <span className="grow" />
        <input className="input bc-confirm" value={confirm} onChange={(e) => setConfirm(e.target.value)}
          placeholder={count ? `Type ${count} to confirm` : 'Choose recipients'}
          disabled={!count} aria-label="Type the recipient count to confirm" />
        <button className="btn btn--danger" disabled={!ready || busy === 'send'} onClick={send}>
          {busy === 'send' ? <Spinner /> : <Icon name="mail" size={14} />}
          Send to {fmtInt(count)}
        </button>
      </div>
      {!canWrite && <p className="muted bc-hint">Add a subject and a message to enable sending.</p>}
    </>
  )
}

/* ── audience: by filter ─────────────────────────────────────────────────── */

function FilterAudience({ opts, aud, patch }) {
  return (
    <div className="card-pad bc-facets">
      <FacetList label="Plan" help={opts?.filters?.find((f) => f.key === 'plans')?.help}
        options={opts?.plans} value={aud.plans} onChange={(v) => patch('plans', v)}
        labelFor={(v) => (v === 'none' ? 'No plan' : v)} />
      <FacetList label="How they access" options={opts?.relationships}
        value={aud.relationships} onChange={(v) => patch('relationships', v)}
        labelFor={(v) => REL_LABEL[v] || v} />
      <FacetList label="Company" options={opts?.companies} value={aud.companies}
        onChange={(v) => patch('companies', v)} />
      <FacetList label="Workspace" options={opts?.workspaces} value={aud.workspaces}
        onChange={(v) => patch('workspaces', v)} />
      <FacetList label="Tag" options={opts?.tags} value={aud.tags} onChange={(v) => patch('tags', v)} />

      <div className="field">
        <label>Commercial state</label>
        <Select value={aud.paying || 'any'} onChange={(v) => patch('paying', v === 'any' ? null : v)}
          options={[{ value: 'any', label: 'Any' }, { value: 'paying', label: 'On a paid tier' },
                    { value: 'free', label: 'No paid tier' }]} />
        <p className="muted bc-help">A proxy: the platform records no payments, so “paid tier” means
          assigned to a billable plan — not that money changed hands.</p>
      </div>
      <div className="field">
        <label>Sign-in method</label>
        <Select value={(aud.providers || [])[0] || 'any'}
          onChange={(v) => patch('providers', v === 'any' ? null : [v])}
          options={[{ value: 'any', label: 'Any' }, { value: 'google', label: 'Google' },
                    { value: 'password', label: 'Password' }]} />
      </div>
      <div className="field">
        <label>Signed up within (days)</label>
        <input className="input" type="number" min="1" value={aud.signed_up_within_days || ''}
          onChange={(e) => patch('signed_up_within_days', e.target.value ? Number(e.target.value) : null)}
          placeholder="any time" />
      </div>
      <div className="field">
        <label>Inactive for at least (days)</label>
        <input className="input" type="number" min="1" value={aud.inactive_for_days || ''}
          onChange={(e) => patch('inactive_for_days', e.target.value ? Number(e.target.value) : null)}
          placeholder="any" />
      </div>

      <div className="field bc-includes">
        <label>Include</label>
        <label className="toggle"><input type="checkbox" checked={!!aud.include_unverified}
          onChange={(e) => patch('include_unverified', e.target.checked)} /><span className="tk" />
          Unverified email addresses</label>
        <label className="toggle"><input type="checkbox" checked={!!aud.include_admins}
          onChange={(e) => patch('include_admins', e.target.checked)} /><span className="tk" />
          Platform admins and internal accounts</label>
        <label className="toggle"><input type="checkbox" checked={!!aud.never_logged_in}
          onChange={(e) => patch('never_logged_in', e.target.checked)} /><span className="tk" />
          Only people who have never signed in</label>
      </div>
    </div>
  )
}

/* ── audience: pick people ───────────────────────────────────────────────── */

function PickAudience({ aud, picked, setPicked, toast }) {
  const [q, setQ] = useState('')
  const [page, setPage] = useState(1)
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const debounce = useRef(null)

  const fetchRows = useCallback(() => {
    setLoading(true)
    api.emailRecipients({ audience: aud, q, page, page_size: 25 })
      .then(setData).catch((e) => toast.error(e)).finally(() => setLoading(false))
  }, [aud, q, page])

  useEffect(() => {
    clearTimeout(debounce.current)
    debounce.current = setTimeout(fetchRows, q ? 260 : 0)
    return () => clearTimeout(debounce.current)
  }, [fetchRows])
  useEffect(() => { setPage(1) }, [q])

  const rows = data?.rows || []
  const mailable = rows.filter((r) => r.mailable)
  const pageAll = mailable.length > 0 && mailable.every((r) => picked.has(r.id))
  const pageSome = !pageAll && mailable.some((r) => picked.has(r.id))

  const toggleOne = (id, on) => setPicked((prev) => {
    const next = new Set(prev)
    if (on) next.add(id); else next.delete(id)
    return next
  })
  const togglePage = (on) => setPicked((prev) => {
    const next = new Set(prev)
    mailable.forEach((r) => { if (on) next.add(r.id); else next.delete(r.id) })
    return next
  })
  // Selects every id matching the CURRENT search/filters, not just this page — the server sends the
  // full matching id set for exactly this, so "select all" never means "select all I happened to see".
  const selectAllMatching = () => setPicked(new Set(data?.all_ids || []))

  return (
    <>
      <div className="tbar">
        <div className="searchbox grow">
          <Icon name="search" size={15} />
          <input className="input" placeholder="Search by name, email, or user ID…"
            value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <button className="btn btn--sm" onClick={selectAllMatching} disabled={!data?.all_ids?.length}>
          <Icon name="check" size={13} /> Select all {fmtInt(data?.mailable_total || 0)} matching
        </button>
        <button className="btn btn--sm btn--ghost" onClick={() => setPicked(new Set())} disabled={!picked.size}>
          Clear
        </button>
      </div>

      {picked.size > 0 && (
        <div className="bulkbar">
          <span className="bb-count">{fmtInt(picked.size)} selected</span>
          <span className="muted">Only these people will be emailed.</span>
        </div>
      )}

      {loading && !data ? <Loading rows={4} /> : rows.length === 0 ? (
        <Empty title="Nobody matches" icon="users">Clear the search or widen the filters.</Empty>
      ) : (
        <div className="tablescroll">
          <table className="tbl">
            <thead>
              <tr>
                <th className="tcheck">
                  <Checkbox checked={pageAll} indeterminate={pageSome} onChange={togglePage}
                    aria-label="Select everyone on this page" />
                </th>
                <th>Person</th><th>Access</th><th>Plan</th><th>Joined</th><th>Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className={`${picked.has(r.id) ? 'sel' : ''} ${r.mailable ? 'clickable' : 'bc-blocked'}`}
                  onClick={() => r.mailable && toggleOne(r.id, !picked.has(r.id))}>
                  <td className="tcheck">
                    <Checkbox checked={picked.has(r.id)} disabled={!r.mailable}
                      onChange={(on) => toggleOne(r.id, on)}
                      aria-label={`Select ${r.name || r.email}`} />
                  </td>
                  <td>
                    <div className="cell-id">
                      <div className="av">{initials(r.name, r.email)}</div>
                      <div className="who">
                        <b className="row gap6">{r.name}{r.is_admin && <Icon name="shield" size={12} title="Admin" />}</b>
                        <span>{r.email}</span>
                      </div>
                    </div>
                  </td>
                  <td><span className="muted">{REL_LABEL[r.relationship] || r.relationship}
                    {r.company ? ` · ${r.company}` : ''}</span></td>
                  <td>{r.plan ? <Badge tone={r.plan_source && r.plan_source !== 'own' ? 'ok' : 'accent'}>{r.plan}</Badge>
                    : <span className="muted">No plan</span>}</td>
                  <td className="muted">{fmtDate(r.created_at)}</td>
                  <td>
                    <span className="row gap6 wrap">
                      {!r.mailable && <Badge tone="bad">{r.blocked}</Badge>}
                      {!r.email_verified && <Badge tone="warn">unverified</Badge>}
                      {r.status !== 'active' && <Badge tone="warn">{r.status}</Badge>}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {data && (
        <div className="tfoot">
          <span className="grow muted">
            {fmtInt(data.total)} match{data.total === 1 ? '' : 'es'} · {fmtInt(data.mailable_total)} can be emailed
            {loading && ' · loading…'}
          </span>
          <Pager page={data.page} totalPages={data.total_pages} onPage={setPage} />
        </div>
      )}
    </>
  )
}

/* ── campaign detail ─────────────────────────────────────────────────────── */

function CampaignModal({ id, toast, onClose, onChanged }) {
  const [c, setC] = useState(null)
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => api.emailCampaign(id).then(setC).catch((e) => toast.error(e)), [id])
  useEffect(() => { load() }, [load])
  useEffect(() => {
    if (c?.state !== 'sending' && c?.state !== 'queued') return
    const t = setInterval(load, 2500)
    return () => clearInterval(t)
  }, [c, load])

  const stop = async () => {
    setBusy(true)
    try { await api.stopEmailCampaign(id); toast.ok('Stopping — already-delivered mail cannot be recalled'); load(); onChanged() }
    catch (e) { toast.error(e) } finally { setBusy(false) }
  }
  const resume = async () => {
    setBusy(true)
    try {
      const r = await api.resumeEmailCampaign(id)
      toast.ok(r.remaining ? `Resuming — ${fmtInt(r.remaining)} still to send` : (r.note || 'Nothing left to send'))
      load(); onChanged()
    } catch (e) { toast.error(e) } finally { setBusy(false) }
  }

  const running = c?.state === 'sending' || c?.state === 'queued'
  // 'sending' is exactly the state a campaign is stranded in when the process dies mid-fan-out, so
  // it MUST be resumable — the server refuses only if a fan-out is genuinely alive there.
  const resumable = c && ['sending', 'queued', 'stopped', 'failed'].includes(c.state)

  return (
    <Modal title={c?.subject || 'Campaign'} onClose={onClose}
      footer={<>
        <button className="btn" onClick={onClose}>Close</button>
        {running && <button className="btn btn--danger" onClick={stop} disabled={busy}>
          {busy ? <Spinner /> : null} Stop sending</button>}
        {resumable && <button className="btn btn--accent" onClick={resume} disabled={busy}>
          {busy ? <Spinner /> : <Icon name="refresh" size={14} />} Resume</button>}
      </>}>
      {!c ? <Loading rows={2} /> : (
        <>
          <dl className="kv">
            <dt>Status</dt><dd><Badge tone={STATE_TONE[c.state] ?? ''}>{c.state}</Badge></dd>
            <dt>From</dt><dd>{c.sender_address}</dd>
            <dt>Recipients</dt><dd>{fmtInt(c.recipients_total)}</dd>
            <dt>Delivered</dt><dd>{fmtInt(c.sent)}</dd>
            <dt>Failed</dt><dd>{fmtInt(c.failed)}</dd>
            <dt>Sent by</dt><dd>{c.actor}</dd>
          </dl>
          {c.sends?.length > 0 && (
            <div className="field">
              <label>Delivery receipts <span className="muted">
                {fmtInt(c.receipts?.attempted ?? c.sends.length)} attempted
                {c.receipts?.capped ? ` · showing ${fmtInt(c.receipts.shown)}` : ''}
              </span></label>
              <div className="card asset-list bc-receipts">
                {c.sends.map((s, i) => (
                  <div key={i} className="row between bc-receipt">
                    <span>{s.email}</span>
                    <span className="row gap6">
                      {s.error && <span className="muted mono">{s.error}</span>}
                      <Badge tone={s.state === 'sent' ? 'ok' : 'bad'}>{s.state}</Badge>
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </Modal>
  )
}

/* ── saved custom HTML templates ─────────────────────────────────────────── */

function Templates({ data, toast, onBack, onChanged }) {
  const [editing, setEditing] = useState(null)      // null | {} (new) | template
  const list = data?.templates || []

  const remove = async (t) => {
    try { const r = await api.deleteEmailTemplate(t.id); onChanged({ ...data, templates: r.templates })
      toast.ok('Template deleted') } catch (e) { toast.error(e) }
  }

  if (editing) {
    return <TemplateEditor tpl={editing} variables={data?.variables || []} logos={data?.logos || []} toast={toast}
      onBack={() => setEditing(null)}
      onSaved={(r) => { onChanged({ ...data, templates: r.templates }); setEditing(null) }} />
  }

  return (
    <>
      <div className="page-head">
        <button className="btn btn--sm btn--ghost bc-back" onClick={onBack}>
          <Icon name="chevLeft" size={14} /> All broadcasts
        </button>
        <div className="page-head-row">
          <div className="grow"><h1>Email templates</h1>
            <p>Paste your own HTML, save it, and reuse it for any broadcast.</p></div>
          <button className="btn btn--accent" onClick={() => setEditing({})}>
            <Icon name="plus" size={15} /> New template
          </button>
        </div>
      </div>

      {list.length === 0 ? (
        <Empty title="No templates yet" icon="layers">
          Paste HTML from your designer, an email builder, or anywhere else — save it once and pick it
          when composing.
        </Empty>
      ) : (
        <div className="tpl-grid">
          {list.map((t) => (
            <div key={t.id} className="card tpl-card">
              <div className="tpl-card__thumb"><HtmlPreview html={t.html} height={200} /></div>
              <div className="tpl-card__body">
                <b>{t.name}</b>
                <span className="muted">{t.subject || <em>no default subject</em>}</span>
                <span className="muted">{Math.max(1, Math.round((t.bytes || 0) / 1024))} KB · edited {timeAgo(t.updated_at)}</span>
              </div>
              <div className="tpl-card__foot">
                <button className="btn btn--sm" onClick={() => setEditing(t)}>
                  <Icon name="edit" size={13} /> Edit
                </button>
                <span className="grow" />
                <button className="iconbtn" title="Delete" onClick={() => remove(t)}>
                  <Icon name="trash" size={14} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  )
}

function TemplateEditor({ tpl, variables, logos, toast, onBack, onSaved }) {
  const [name, setName] = useState(tpl.name || '')
  const [subject, setSubject] = useState(tpl.subject || '')
  const [html, setHtml] = useState(tpl.html || '')
  const [report, setReport] = useState(null)
  const [checking, setChecking] = useState(false)
  const [busy, setBusy] = useState(false)
  const areaRef = useRef(null)

  // Preview + validation come from the SERVER, running the same scrub the send path applies — so
  // what is previewed is what will actually go out, rather than a hopeful browser-side guess.
  useEffect(() => {
    if (!html.trim()) { setReport(null); return }
    let alive = true
    setChecking(true)
    const t = setTimeout(() => {
      api.previewEmailTemplate(html)
        .then((r) => { if (alive) setReport(r) })
        .catch((e) => { if (alive) toast.error(e) })
        .finally(() => { if (alive) setChecking(false) })
    }, 450)
    return () => { alive = false; clearTimeout(t) }
  }, [html])

  const insertVar = (key) => insertToken(`{{${key}}}`)
  const insertToken = (token) => {
    const el = areaRef.current
    if (!el) { setHtml((h) => h + token); return }
    const { selectionStart: a, selectionEnd: b } = el
    setHtml((h) => h.slice(0, a) + token + h.slice(b))
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(a + token.length, a + token.length) })
  }

  const save = async () => {
    setBusy(true)
    try {
      const r = await api.saveEmailTemplate({ id: tpl.id || null, name, subject, html })
      toast.ok(tpl.id ? 'Template updated' : 'Template saved')
      onSaved(r)
    } catch (e) { toast.error(e) } finally { setBusy(false) }
  }

  return (
    <>
      <div className="page-head">
        <button className="btn btn--sm btn--ghost bc-back" onClick={onBack}>
          <Icon name="chevLeft" size={14} /> Templates
        </button>
        <div className="page-head-row">
          <div className="grow"><h1>{tpl.id ? 'Edit template' : 'New template'}</h1>
            <p>Paste the full HTML. It is sent as-is, with placeholders filled per recipient.</p></div>
          <button className="btn btn--accent" disabled={busy || !name.trim() || !html.trim()} onClick={save}>
            {busy ? <Spinner /> : <Icon name="check" size={15} />} {tpl.id ? 'Save changes' : 'Save template'}
          </button>
        </div>
      </div>

      <div className="bc-split">
        <div className="card card-pad">
          <div className="card-head"><h3>Template</h3></div>
          <div className="grid-2">
            <div className="field">
              <label>Name</label>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)}
                placeholder="Monthly digest" />
            </div>
            <div className="field">
              <label>Default subject <span className="muted">optional</span></label>
              <input className="input" value={subject} onChange={(e) => setSubject(e.target.value)}
                placeholder="Your monthly Vernais digest" />
            </div>
          </div>

          <div className="field">
            <label>Placeholders <span className="muted">click to insert</span></label>
            <div className="row gap6 wrap">
              {variables.map((v) => (
                <button key={v.key} type="button" className="chip tpl-var" onClick={() => insertVar(v.key)}
                  title={`${v.label} — e.g. ${v.example}`}>{`{{${v.key}}}`}</button>
              ))}
            </div>
            <p className="muted bc-help">Values are escaped when they are filled in, so a recipient’s
              name can never break your markup.</p>
          </div>

          <div className="field">
            <label>Brand images <span className="muted">click to insert an &lt;img&gt;</span></label>
            <div className="row gap6 wrap">
              {logos.map((l) => (
                <button key={l.cid} type="button" className="chip tpl-var" title={l.description}
                  onClick={() => insertToken(`<img src="${l.url}" alt="Vernais" height="30" style="height:30px;width:auto;display:block;border:0;">`)}>
                  {l.cid}
                </button>
              ))}
            </div>
            <p className="muted bc-help">Served from your own domain, so they render the same through
              any mail provider. Pick the ink that suits your background: <b>-dark</b> for a light
              design, plain for a dark one, and <b>-plate</b> to survive a client repainting your
              background. Outlook and Gmail block remote images for unknown senders until the reader
              allows them — always give the &lt;img&gt; a <code>color:</code> so the alt text stays legible.</p>
          </div>

          <div className="field">
            <label>HTML</label>
            <textarea ref={areaRef} className="textarea tpl-code" rows={20} spellCheck={false}
              value={html} onChange={(e) => setHtml(e.target.value)}
              placeholder={'<html>\n  <body style="margin:0;background:#f4f4f5">\n    <h1>Hi {{first_name}}</h1>\n    <a href="{{unsubscribe_url}}">Unsubscribe</a>\n  </body>\n</html>'} />
          </div>

          {report?.warnings?.length > 0 && (
            <div className="alert alert--warn">
              <Icon name="alert" className="a-ico" />
              <div>{report.warnings.map((w, i) => <div key={i}>{w}</div>)}</div>
            </div>
          )}
        </div>

        <div className="card card-pad bc-preview">
          <div className="card-head"><h3>Preview</h3>
            <span className="muted">{checking ? 'checking…' : 'with example values'}</span></div>
          {report
            ? <HtmlPreview html={report.preview_html} height={560} />
            : <div className="tpl-empty">Paste HTML to see it here.</div>}
          {report && (
            <div className="tpl-meta">
              <span className="muted">{Math.max(1, Math.round((report.bytes || 0) / 1024))} KB</span>
              {report.variables?.length > 0 && (
                <span className="row gap6 wrap">
                  {report.variables.map((v) => <Badge key={v} tone="accent">{`{{${v}}}`}</Badge>)}
                </span>
              )}
            </div>
          )}
        </div>
      </div>
    </>
  )
}
