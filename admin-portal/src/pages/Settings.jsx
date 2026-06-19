import React, { useEffect, useState } from 'react'
import { api } from '../lib/api.js'
import { Icon } from '../lib/icons.jsx'
import { titleCase } from '../lib/format.js'
import { Badge, Spinner } from '../ui/bits.jsx'

export default function Settings({ admin, meta, can, toast }) {
  const [settings, setSettings] = useState(null)
  const canManage = can('manage_settings')

  useEffect(() => { api.settings().then((r) => setSettings(r.settings || {})).catch(() => setSettings({})) }, [])

  const toggleSetting = async (key, value) => {
    setSettings((s) => ({ ...s, [key]: value }))
    try { const r = await api.setSetting(key, value); setSettings(r.settings); toast.ok('Setting saved') }
    catch (e) { toast.error(e) }
  }

  const FLAGS = [
    { key: 'signups_enabled', label: 'New signups enabled', desc: 'Allow new accounts to register.', def: true },
    { key: 'maintenance_mode', label: 'Maintenance mode', desc: 'Show a maintenance banner across the app.', def: false },
    { key: 'web_scraping_enabled', label: 'Web scraping enabled', desc: 'Platform-wide kill switch for the scraper.', def: true },
  ]

  return (
    <>
      <div className="page-head">
        <span className="eyebrow">Configuration</span>
        <div className="page-head-row"><div className="grow"><h1>Settings</h1>
          <p>Your admin identity, appearance, and platform-wide flags.</p></div></div>
      </div>

      <div className="grid-2">
        <div className="card">
          <div className="card-head"><div className="grow"><h3>Your admin identity</h3><div className="sub">From your signed-in account</div></div></div>
          <div className="card-pad">
            <dl className="kv">
              <dt>Name</dt><dd>{admin.name}</dd>
              <dt>Email</dt><dd>{admin.email}</dd>
              <dt>Role</dt><dd><span className="row gap8"><Badge tone="accent" icon="shield">{(meta.roles.find((r) => r.key === admin.admin_role) || {}).label || admin.admin_role}</Badge>{admin.is_bootstrap && <Badge tone="warn">Bootstrap</Badge>}</span></dd>
              <dt>Permissions</dt><dd><span className="mono" style={{ fontSize: 12 }}>{admin.permissions.length} of {meta.permission_catalog.length}</span></dd>
            </dl>
          </div>
        </div>

        <div className="card">
          <div className="card-head"><div className="grow"><h3>Appearance</h3><div className="sub">Light or dark — saved on this device</div></div></div>
          <div className="card-pad">
            <ThemePicker />
          </div>
        </div>
      </div>

      <div className="card" style={{ marginTop: 18 }}>
        <div className="card-head"><div className="grow"><h3>Platform flags</h3><div className="sub">{canManage ? 'Toggle platform-wide behavior.' : 'Read-only — needs the “Platform settings” permission.'}</div></div></div>
        {settings === null ? <div className="card-pad"><Spinner /></div> : (
          <div>
            {FLAGS.map((f) => {
              const val = f.key in settings ? !!settings[f.key] : f.def
              return (
                <div key={f.key} className="row between" style={{ padding: '14px 20px', borderTop: '1px solid var(--line)' }}>
                  <div><b style={{ fontSize: 13.5 }}>{f.label}</b><div className="muted" style={{ fontSize: 12 }}>{f.desc}</div></div>
                  <label className="toggle"><input type="checkbox" checked={val} disabled={!canManage} onChange={(e) => toggleSetting(f.key, e.target.checked)} /><span className="tk" /></label>
                </div>
              )
            })}
          </div>
        )}
      </div>

      <div className="alert alert--accent" style={{ marginTop: 18 }}>
        <Icon name="info" className="a-ico" />
        <div><b>Audited by design.</b> Every change you make in this console — status changes, plan and discount edits, limit overrides, deletions — is written to the immutable audit log with your name, the target, a before/after diff, and your reason.</div>
      </div>
    </>
  )
}

function ThemePicker() {
  const [theme, setTheme] = useState(() => document.documentElement.getAttribute('data-theme') || 'light')
  const set = (t) => { setTheme(t); document.documentElement.setAttribute('data-theme', t); localStorage.setItem('admin_theme', t) }
  return (
    <div className="row gap8">
      {[['light', 'sun', 'Light'], ['dark', 'moon', 'Dark']].map(([t, ic, label]) => (
        <button key={t} className="action-tile" style={{ flex: 1, borderColor: theme === t ? 'var(--accent)' : undefined, background: theme === t ? 'var(--accent-weak)' : undefined }} onClick={() => set(t)}>
          <Icon name={ic} size={18} /><div className="at-body"><b>{label}</b><span>{theme === t ? 'Active' : 'Switch'}</span></div>
        </button>
      ))}
    </div>
  )
}
