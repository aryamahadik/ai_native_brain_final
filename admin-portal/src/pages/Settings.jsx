import React, { useCallback, useEffect, useState } from 'react'
import { api } from '../lib/api.js'
import { Icon } from '../lib/icons.jsx'
import { Badge, Spinner } from '../ui/bits.jsx'

// Curated frontend catalog of platform-wide boolean flags. Missing settings[key] reads as false.
const FEATURE_FLAGS = [
  { key: 'signups_open', label: 'Open sign-ups', desc: 'Allow new accounts to be created' },
  { key: 'google_signin', label: 'Google sign-in', desc: 'Allow Google OAuth login' },
  { key: 'web_scraping', label: 'Web scraping', desc: 'Enable the web-scrape tools platform-wide' },
  { key: 'ai_investigations', label: 'Deep investigations', desc: 'Enable root-cause investigations' },
  { key: 'live_chat', label: 'Live chat', desc: 'Enable the workspace live-chat product' },
  { key: 'maintenance_mode', label: 'Maintenance banner', desc: 'Show a maintenance notice to all users', danger: true },
]

export default function Settings({ admin, meta, can, toast }) {
  const [settings, setSettings] = useState(null)
  const [busyKey, setBusyKey] = useState(null)
  const canManage = can('manage_settings')

  const load = useCallback(() => {
    api.settings().then((r) => setSettings(r.settings || {})).catch(() => setSettings({}))
  }, [])
  useEffect(() => { load() }, [load])

  const toggleFlag = async (flag) => {
    if (!canManage || busyKey) return
    const next = !(settings?.[flag.key] ?? false)
    setBusyKey(flag.key)
    setSettings((s) => ({ ...(s || {}), [flag.key]: next })) // optimistic
    try {
      const r = await api.setSetting(flag.key, next)
      setSettings(r.settings || {})
      toast.ok(`${flag.label} ${next ? 'enabled' : 'disabled'}`)
    } catch (e) {
      setSettings((s) => ({ ...(s || {}), [flag.key]: !next })) // revert
      toast.error(e)
    } finally {
      setBusyKey(null)
      load() // refetch canonical state
    }
  }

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
              <dt>Permissions</dt><dd><span className="mono">{admin.permissions.length} of {meta.permission_catalog.length}</span></dd>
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

      <div className="card">
        <div className="card-head">
          <div className="grow"><h3>Feature flags</h3><div className="sub">{canManage ? 'Toggle capability across the whole platform.' : 'Read-only — needs the “Platform settings” permission.'}</div></div>
        </div>
        {settings === null ? <div className="card-pad"><Spinner /></div> : (
          <div>
            {FEATURE_FLAGS.map((f, i) => {
              const val = !!settings[f.key]
              return (
                <div key={f.key} className="row between" style={{ padding: '14px 20px', borderTop: i === 0 ? 'none' : '1px solid var(--line)', background: f.danger && val ? 'var(--bad-weak)' : 'transparent' }}>
                  <div className="row gap8">
                    {f.danger && <Icon name="alert" size={15} style={{ color: 'var(--bad)', flex: 'none' }} />}
                    <div>
                      <b style={{ fontSize: 13 }}>{f.label}</b>
                      <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>{f.desc}</div>
                    </div>
                  </div>
                  <span className="row gap8">
                    {busyKey === f.key && <Spinner size={14} />}
                    <label className="toggle">
                      <input type="checkbox" checked={val} disabled={!canManage || !!busyKey} onChange={() => toggleFlag(f)} />
                      <span className="tk" />
                    </label>
                  </span>
                </div>
              )
            })}
          </div>
        )}
        <div className="card-pad" style={{ paddingTop: 12, borderTop: '1px solid var(--line)' }}>
          <span className="muted" style={{ fontSize: 11.5 }}>Flags are stored platform-wide and apply to every workspace immediately. Every change is written to the audit log.</span>
        </div>
      </div>

      <div className="alert alert--accent">
        <Icon name="info" className="a-ico" />
        <div><b>Audited by design.</b> Every change you make in this console — status changes, plan and discount edits, limit overrides, deletions, feature-flag toggles — is written to the immutable audit log with your name, the target, a before/after diff, and your reason.</div>
      </div>
    </>
  )
}

function ThemePicker() {
  const [theme, setTheme] = useState(() => document.documentElement.getAttribute('data-theme') || 'light')
  const set = (t) => { setTheme(t); document.documentElement.setAttribute('data-theme', t); localStorage.setItem('admin_theme', t) }
  const btnStyle = { display: 'inline-flex', alignItems: 'center', gap: 6 }
  return (
    <div className="seg">
      <button style={btnStyle} className={theme === 'light' ? 'on' : ''} onClick={() => set('light')}><Icon name="sun" size={14} /> Light</button>
      <button style={btnStyle} className={theme === 'dark' ? 'on' : ''} onClick={() => set('dark')}><Icon name="moon" size={14} /> Dark</button>
    </div>
  )
}
