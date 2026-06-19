import React, { useState } from 'react'
import { api, ApiError } from '../lib/api.js'
import { Icon } from '../lib/icons.jsx'
import { Spinner } from '../ui/bits.jsx'

export default function Login({ onSignedIn, forbidden, note }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(forbidden ? 'This account is not a platform admin.' : note || '')

  const submit = async (e) => {
    e.preventDefault()
    setErr(''); setBusy(true)
    try {
      await api.login(email.trim().toLowerCase(), password)
      // confirm admin before entering
      await api.me()
      onSignedIn()
    } catch (e2) {
      if (e2 instanceof ApiError && e2.status === 403) setErr('This account is not a platform admin.')
      else setErr(e2.message || 'Sign in failed.')
      setBusy(false)
    }
  }

  return (
    <div className="login-wrap">
      <div className="login-art" aria-hidden="true">
        <div className="login-art-inner">
          <div className="eyebrow" style={{ color: 'rgba(255,255,255,.6)' }}>Atmos · internal</div>
          <h1 className="display" style={{ fontSize: 46, lineHeight: 1.02, margin: '18px 0 0', color: '#fff' }}>
            The control center<br />for the whole platform.
          </h1>
          <p style={{ color: 'rgba(255,255,255,.66)', maxWidth: 380, marginTop: 18, fontSize: 14.5, lineHeight: 1.6 }}>
            Users, plans, discounts, rate limits, billing, and the audit trail — every account, in one place.
          </p>
          <div className="login-art-grid">
            {['Users', 'Plans', 'Discounts', 'Rate limits', 'Workspaces', 'Audit'].map((x) => (
              <span key={x} className="mono">{x}</span>
            ))}
          </div>
        </div>
      </div>

      <div className="login-form-side">
        <form className="login-card" onSubmit={submit}>
          <div className="side-brand" style={{ border: 0, padding: 0, marginBottom: 28 }}>
            <div className="mark" />
            <div className="wm">Atmos<small>Control center</small></div>
          </div>
          <h2 className="serif" style={{ fontSize: 24, fontWeight: 500, margin: '0 0 4px' }}>Admin sign in</h2>
          <p className="muted" style={{ margin: '0 0 22px', fontSize: 13 }}>Sign in with your platform-admin account.</p>

          {err && (
            <div className="alert alert--bad" style={{ marginBottom: 16 }}>
              <Icon name="alert" className="a-ico" /><div>{err}</div>
            </div>
          )}

          <div className="field" style={{ marginBottom: 14 }}>
            <label>Email</label>
            <input className="input" type="email" value={email} autoFocus required autoComplete="username"
              onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" />
          </div>
          <div className="field" style={{ marginBottom: 22 }}>
            <label>Password</label>
            <input className="input" type="password" value={password} required autoComplete="current-password"
              onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" />
          </div>

          <button className="btn btn--accent btn--block btn--lg" type="submit" disabled={busy || !email || !password}>
            {busy ? <Spinner /> : <Icon name="shield" size={16} />} Enter the control center
          </button>
          <p className="muted" style={{ fontSize: 11.5, marginTop: 18, lineHeight: 1.5 }}>
            Restricted to platform administrators. All actions in here are recorded in the immutable audit log.
          </p>
        </form>
      </div>
    </div>
  )
}
