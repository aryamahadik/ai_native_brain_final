'use client';

import { useState, useEffect } from 'react';
import './AuthFlow.css';
import { AtmosphorLogo } from '../AtmosphorLogo';
import authApi from '@/lib/authApi';

// Single-card auth surface: login · signup · forgot · reset. A `?reset_token=…` in the URL opens
// directly in reset mode. On a successful login/signup it calls onAuthed(sessionPayload) so the
// app root can route to onboarding or the shell.
export default function AuthFlow({ onAuthed }) {
  const [mode, setMode] = useState('login');     // login | signup | forgot | reset
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [devLink, setDevLink] = useState('');
  const [googleEnabled, setGoogleEnabled] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);

  // open in reset mode if the URL carries a reset token (from the emailed/dev link); surface any
  // Google sign-in error the callback redirected back with; probe which providers are configured.
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const t = params.get('reset_token');
      if (t) { setResetToken(t); setMode('reset'); }
      const ae = params.get('auth_error');
      if (ae) {
        const MAP = {
          google: 'Google sign-in failed. Please try again.',
          google_denied: 'Google sign-in was cancelled.',
          google_not_configured: 'Google sign-in isn’t configured yet.',
          rate_limited: 'Too many attempts. Please wait a moment and try again.',
        };
        setError(MAP[ae] || 'Sign-in failed. Please try again.');
        try { window.history.replaceState({}, '', window.location.pathname); } catch { /* ignore */ }
      }
    } catch { /* ignore */ }
    authApi.providers().then((p) => setGoogleEnabled(!!(p && p.google))).catch(() => {});
  }, []);

  const startGoogle = () => {
    setGoogleBusy(true);
    window.location.href = authApi.googleLoginUrl();   // full-page redirect into the OAuth flow
  };

  const clearMsgs = () => { setError(''); setInfo(''); setDevLink(''); };
  const go = (m) => { clearMsgs(); setPassword(''); setConfirm(''); setMode(m); };

  const cleanUrl = () => {
    try { window.history.replaceState({}, '', window.location.pathname); } catch { /* ignore */ }
  };

  async function submit(e) {
    e.preventDefault();
    clearMsgs();
    setBusy(true);
    try {
      if (mode === 'login') {
        const payload = await authApi.login(email.trim(), password);
        onAuthed(payload);
      } else if (mode === 'signup') {
        if (password !== confirm) throw new Error('Passwords do not match.');
        const payload = await authApi.signup(email.trim(), password, name.trim() || undefined);
        onAuthed(payload);
      } else if (mode === 'forgot') {
        const r = await authApi.forgot(email.trim());
        setInfo(r.message || 'If that email is registered, a reset link has been sent.');
        if (r.dev_reset_link) setDevLink(r.dev_reset_link);
      } else if (mode === 'reset') {
        if (password !== confirm) throw new Error('Passwords do not match.');
        await authApi.reset(resetToken, password);
        cleanUrl();
        setInfo('Password updated. Please sign in.');
        setMode('login');
        setPassword(''); setConfirm('');
      }
    } catch (err) {
      setError(err.message || 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  }

  const titles = {
    login: 'Welcome back',
    signup: 'Create your account',
    forgot: 'Reset your password',
    reset: 'Choose a new password',
  };
  const eyebrows = {
    login: 'Sign in',
    signup: 'Get started',
    forgot: 'Account recovery',
    reset: 'Account recovery',
  };
  const subtitles = {
    login: 'Sign in to your Atmos workspace.',
    signup: 'Start investigating your product data.',
    forgot: "Enter your email and we'll send a reset link.",
    reset: 'Pick a strong password you don’t use elsewhere.',
  };

  return (
    <div className="auth-shell">

      {/* ── LEFT: full-bleed dark brand panel ─────────────────────────────── */}
      <aside className="auth-brandpanel" aria-hidden="true">
        <div className="auth-bp-grid" />
        <div className="auth-bp-top">
          <span className="auth-bp-wordmark">Atmosphor</span>
          <span className="auth-bp-tag">PM intelligence console</span>
        </div>

        <div className="auth-bp-body">
          <p className="auth-bp-kicker">[ ai investigator ]</p>
          <h2 className="auth-bp-head">
            Ask why,<br />not just what.
          </h2>
          <p className="auth-bp-lede">
            One brain over 18 product tools. It traces a question across your data
            and returns the root cause — cited, never guessed.
          </p>
        </div>

        {/* quiet thin-line console / agent motif */}
        <div className="auth-bp-console">
          <div className="auth-bp-console-bar">
            <span className="auth-bp-console-dot" />
            <span className="auth-bp-console-label">investigation · live</span>
          </div>
          <ul className="auth-bp-trace">
            <li><span className="auth-bp-trace-node" />Scope topics</li>
            <li><span className="auth-bp-trace-node" />Traverse the graph</li>
            <li><span className="auth-bp-trace-node" />Weigh the evidence</li>
            <li className="is-final"><span className="auth-bp-trace-node" />Cite the answer</li>
          </ul>
        </div>

        <div className="auth-bp-foot">
          <span>Grounded</span><span className="auth-bp-foot-sep" />
          <span>Isolated workspaces</span><span className="auth-bp-foot-sep" />
          <span>No hallucination</span>
        </div>
      </aside>

      {/* ── RIGHT: stark white form column ────────────────────────────────── */}
      <main className="auth-formcol">
        <form className="auth-card" onSubmit={submit}>
          <div className="auth-brand"><AtmosphorLogo height={30} /></div>

          <header className="auth-head">
            <span className="auth-eyebrow">{eyebrows[mode]}</span>
            <h1 className="auth-title">{titles[mode]}</h1>
            <p className="auth-sub">{subtitles[mode]}</p>
          </header>

          {googleEnabled && (mode === 'login' || mode === 'signup') && (
            <div className="auth-oauth">
              <button type="button" className="auth-oauth-btn" onClick={startGoogle} disabled={googleBusy || busy}>
                <svg className="auth-oauth-icon" viewBox="0 0 18 18" width="18" height="18" aria-hidden="true">
                  <path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62z" />
                  <path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.81.54-1.84.86-3.04.86-2.34 0-4.32-1.58-5.03-3.7H.96v2.33A9 9 0 0 0 9 18z" />
                  <path fill="#FBBC05" d="M3.97 10.72A5.41 5.41 0 0 1 3.68 9c0-.6.1-1.18.29-1.72V4.95H.96A9 9 0 0 0 0 9c0 1.45.35 2.83.96 4.05l3.01-2.33z" />
                  <path fill="#EA4335" d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.58C13.46.89 11.43 0 9 0A9 9 0 0 0 .96 4.95l3.01 2.33C4.68 5.16 6.66 3.58 9 3.58z" />
                </svg>
                <span>{googleBusy ? 'Redirecting…' : `Continue with Google`}</span>
              </button>
              <div className="auth-divider"><span>or</span></div>
            </div>
          )}

          <div className="auth-fields">
            {(mode === 'login' || mode === 'signup' || mode === 'forgot') && (
              <label className="auth-field">
                <span>Email</span>
                <input type="email" autoComplete="email" required value={email}
                       onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" autoFocus />
              </label>
            )}

            {mode === 'signup' && (
              <label className="auth-field">
                <span>Name <em>(optional)</em></span>
                <input type="text" autoComplete="name" value={name}
                       onChange={(e) => setName(e.target.value)} placeholder="Your name" />
              </label>
            )}

            {(mode === 'login' || mode === 'signup' || mode === 'reset') && (
              <label className="auth-field">
                <span>Password</span>
                <input type="password" required minLength={8}
                       autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                       value={password} onChange={(e) => setPassword(e.target.value)}
                       placeholder={mode === 'login' ? 'Your password' : 'At least 8 characters'} />
              </label>
            )}

            {(mode === 'signup' || mode === 'reset') && (
              <label className="auth-field">
                <span>Confirm password</span>
                <input type="password" required minLength={8} autoComplete="new-password"
                       value={confirm} onChange={(e) => setConfirm(e.target.value)}
                       placeholder="Re-enter password" />
              </label>
            )}

            {mode === 'login' && (
              <button type="button" className="auth-link auth-link--right" onClick={() => go('forgot')}>
                Forgot password?
              </button>
            )}
          </div>

          {error && <div className="auth-msg auth-msg--err">{error}</div>}
          {info && <div className="auth-msg auth-msg--ok">{info}</div>}
          {devLink && (
            <div className="auth-msg auth-msg--dev">
              Dev (no email configured): <a href={devLink}>open reset link</a>
            </div>
          )}

          <button type="submit" className="auth-submit" disabled={busy}>
            <span className="auth-submit-label">
              {busy ? 'Please wait…'
                : mode === 'login' ? 'Sign in'
                : mode === 'signup' ? 'Create account'
                : mode === 'forgot' ? 'Send reset link'
                : 'Update password'}
            </span>
            {!busy && (
              <svg className="auth-submit-arrow" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
                <use href="#i-arrow-right" />
              </svg>
            )}
          </button>

          <div className="auth-foot">
            {mode === 'login' && (
              <span>New here? <button type="button" className="auth-link" onClick={() => go('signup')}>Create an account</button></span>
            )}
            {mode === 'signup' && (
              <span>Already have an account? <button type="button" className="auth-link" onClick={() => go('login')}>Sign in</button></span>
            )}
            {(mode === 'forgot' || mode === 'reset') && (
              <button type="button" className="auth-link" onClick={() => go('login')}>← Back to sign in</button>
            )}
          </div>
        </form>
      </main>
    </div>
  );
}
