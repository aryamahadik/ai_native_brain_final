import React, { useEffect, useState } from 'react'
import { api } from '../lib/api.js'
import { Icon } from '../lib/icons.jsx'
import { timeAgo } from '../lib/format.js'
import { Modal } from '../ui/Modal.jsx'
import { Select } from '../ui/Select.jsx'
import { Badge, Spinner, Loading, Empty } from '../ui/bits.jsx'

const LEVELS = { info: 'accent', warning: 'warn', critical: 'bad', maintenance: '' }

export default function Announcements({ can, toast }) {
  const [list, setList] = useState(null)
  const [open, setOpen] = useState(false)
  const editable = can('broadcast')

  const load = () => api.announcements().then((r) => setList(r.announcements)).catch((e) => toast.error(e))
  useEffect(() => { load() }, [])

  const toggle = async (id) => { try { const r = await api.toggleAnnouncement(id); setList(r.announcements) } catch (e) { toast.error(e) } }
  const remove = async (id) => { try { const r = await api.deleteAnnouncement(id); setList(r.announcements); toast.ok('Deleted') } catch (e) { toast.error(e) } }

  return (
    <>
      <div className="page-head">
        <span className="eyebrow">Communications</span>
        <div className="page-head-row"><div className="grow"><h1>Announcements</h1>
          <p>Platform-wide banners and maintenance notices.</p></div>
          {editable && <button className="btn btn--accent" onClick={() => setOpen(true)}><Icon name="plus" size={15} /> New announcement</button>}</div>
      </div>

      {!list ? <Loading rows={3} /> : list.length === 0 ? (
        <Empty title="No announcements" icon="megaphone">{editable ? 'Post one to notify everyone on the platform.' : 'Nothing posted yet.'}</Empty>
      ) : (
        <div className="stack">
          {list.map((a) => (
            <div key={a.id} className="card card-pad" style={{ borderLeft: `3px solid var(--${LEVELS[a.level] === 'accent' ? 'accent' : LEVELS[a.level] === 'warn' ? 'warn' : LEVELS[a.level] === 'bad' ? 'bad' : 'ink-3'})` }}>
              <div className="row between" style={{ marginBottom: 6 }}>
                <div className="row gap8">
                  <Badge tone={LEVELS[a.level]}>{a.level}</Badge>
                  {a.active ? <Badge tone="ok">Live</Badge> : <Badge>Off</Badge>}
                </div>
                <div className="row gap8">
                  <span className="muted mono" style={{ fontSize: 11 }}>{a.actor} · {timeAgo(a.ts)}</span>
                  {editable && <><label className="toggle"><input type="checkbox" checked={a.active} onChange={() => toggle(a.id)} /><span className="tk" /></label>
                    <button className="iconbtn" onClick={() => remove(a.id)}><Icon name="trash" size={14} /></button></>}
                </div>
              </div>
              <h3 style={{ margin: 0, fontSize: 15, fontWeight: 650 }}>{a.title}</h3>
              {a.body && <p className="muted" style={{ margin: '4px 0 0', fontSize: 13 }}>{a.body}</p>}
            </div>
          ))}
        </div>
      )}

      {open && <ComposeModal onClose={() => setOpen(false)} toast={toast} onSaved={(r) => { setList(r.announcements); setOpen(false) }} />}
    </>
  )
}

function ComposeModal({ onClose, toast, onSaved }) {
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [level, setLevel] = useState('info')
  const [active, setActive] = useState(true)
  const [busy, setBusy] = useState(false)
  const save = async () => {
    if (!title.trim()) return
    setBusy(true)
    try { const r = await api.createAnnouncement({ title: title.trim(), body: body.trim(), level, active }); toast.ok('Announcement posted'); onSaved(r) }
    catch (e) { toast.error(e) } finally { setBusy(false) }
  }
  return (
    <Modal title="New announcement" onClose={onClose}
      footer={<><button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="btn btn--accent" onClick={save} disabled={busy || !title.trim()}>{busy ? <Spinner /> : null}Post</button></>}>
      <div className="field"><label>Title</label><input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Scheduled maintenance Sunday 2am UTC" autoFocus /></div>
      <div className="field"><label>Message</label><textarea className="textarea" rows={3} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Details…" /></div>
      <div className="grid-2" style={{ gap: 12 }}>
        <div className="field"><label>Severity</label><Select value={level} onChange={setLevel} options={[{ value: 'info', label: 'Info' }, { value: 'warning', label: 'Warning' }, { value: 'critical', label: 'Critical' }, { value: 'maintenance', label: 'Maintenance' }]} /></div>
        <div className="field"><label>State</label><label className="toggle" style={{ height: 38 }}><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /><span className="tk" /> {active ? 'Live now' : 'Draft'}</label></div>
      </div>
    </Modal>
  )
}
