'use client';

import { useState, useEffect } from 'react';
import { AtmosphorLogo } from '../AtmosphorLogo';
import authApi from '@/lib/authApi';
import { Button, Field, Label, Input, Icon, useToast } from '@/components/atmos-ui';
import './auth.css';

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
  const toast = useToast();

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
      toast(err.message || 'Something went wrong.', { kind: 'danger' });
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
    <div className="row" style={{ minHeight: '100vh', alignItems: 'stretch' }}>

      {/* ── LEFT: full-bleed dark brand panel ─────────────────────────────── */}
      <aside
        aria-hidden="true"
        className="col between"
        style={{
          flex: '0 0 42%', minWidth: 380, background: 'var(--ink-panel)', color: 'var(--on-panel)',
          padding: '48px 48px', position: 'relative', overflow: 'hidden',
        }}
      >
        <div className="row gap2">
          <span style={{ width: 28, height: 28, display: 'flex', alignItems: 'center' }}>
            <span
              className="atmosphor-mark atmosphor-mark--solo"
              role="img" aria-label="Atmosphor"
              style={{
                width: 28, height: 28, display: 'inline-block', backgroundImage: 'url(/atmosphor-mark.png)',
                backgroundSize: '158%', backgroundPosition: 'center', backgroundRepeat: 'no-repeat', filter: 'invert(1) brightness(2)',
              }}
            />
          </span>
          <span style={{ fontSize: 17, fontWeight: 600, letterSpacing: '-.02em' }}>Atmos</span>
        </div>

        <div>
          <div className="eyebrow eyebrow--accent" style={{ marginBottom: 18 }}>PRECISION AI FOR INSTITUTIONS</div>
          <h2 style={{ fontSize: 32, lineHeight: 1.12, color: 'var(--on-panel)', letterSpacing: '-.03em', fontWeight: 500 }}>
            Delegate the repetitive work.{' '}
            <span style={{ color: 'var(--on-panel-2)' }}>Keep the judgement.</span>
          </h2>
        </div>

        <div className="row gap1">
          {Array.from({ length: 9 }).map((_, i) => (
            <span
              key={i}
              style={{
                width: 6, height: 6, borderRadius: '50%',
                background: i === 2 ? 'var(--accent)' : 'rgba(255,255,255,.18)',
              }}
            />
          ))}
        </div>
      </aside>

      {/* ── RIGHT: stark white form column ────────────────────────────────── */}
      <main className="row center" style={{ flex: 1, background: 'var(--bg)', padding: '40px 24px' }}>
        <form onSubmit={submit} style={{ width: 340 }}>
          <div style={{ marginBottom: 34 }}><AtmosphorLogo height={26} /></div>

          <header style={{ marginBottom: 24 }}>
            <div className="eyebrow eyebrow--accent" style={{ marginBottom: 8 }}>{eyebrows[mode]}</div>
            <h1 style={{ fontSize: 26, marginBottom: 6 }}>{titles[mode]}</h1>
            <p className="faint" style={{ fontSize: 'var(--t-sm)' }}>{subtitles[mode]}</p>
          </header>

          {googleEnabled && (mode === 'login' || mode === 'signup') && (
            <div style={{ marginBottom: 18 }}>
              <Button
                type="button"
                size="lg"
                pill
                style={{ width: '100%', justifyContent: 'center' }}
                onClick={startGoogle}
                disabled={googleBusy || busy}
              >
                <svg width="15" height="15" viewBox="0 0 18 18" aria-hidden="true">
                  <path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.9c1.7-1.56 2.7-3.86 2.7-6.62z"/>
                  <path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.9-2.26c-.8.54-1.84.86-3.06.86-2.35 0-4.34-1.59-5.05-3.72H.95v2.33A9 9 0 0 0 9 18z"/>
                  <path fill="#FBBC05" d="M3.95 10.7A5.4 5.4 0 0 1 3.67 9c0-.59.1-1.17.28-1.7V4.97H.95A9 9 0 0 0 0 9c0 1.45.35 2.83.95 4.03l3-2.33z"/>
                  <path fill="#EA4335" d="M9 3.58c1.32 0 2.51.46 3.44 1.35l2.58-2.58C13.46.89 11.43 0 9 0A9 9 0 0 0 .95 4.97l3 2.33C4.66 5.17 6.65 3.58 9 3.58z"/>
                </svg>
                <span>{googleBusy ? 'Redirecting…' : 'Continue with Google'}</span>
              </Button>
              <div className="row gap2" style={{ margin: '16px 0' }}>
                <span className="hairline grow" />
                <span className="eyebrow">OR</span>
                <span className="hairline grow" />
              </div>
            </div>
          )}

          <div className="col gap3" style={{ marginBottom: 6 }}>
            {(mode === 'login' || mode === 'signup' || mode === 'forgot') && (
              <Field label="Email">
                <Input
                  type="email" autoComplete="email" required value={email}
                  onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" autoFocus
                />
              </Field>
            )}

            {mode === 'signup' && (
              <Field label={<>Name <em className="faint">(optional)</em></>}>
                <Input
                  type="text" autoComplete="name" value={name}
                  onChange={(e) => setName(e.target.value)} placeholder="Your name"
                />
              </Field>
            )}

            {(mode === 'login' || mode === 'signup' || mode === 'reset') && (
              <Field label="Password">
                <Input
                  type="password" required minLength={8}
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  value={password} onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === 'login' ? 'Your password' : 'At least 8 characters'}
                />
              </Field>
            )}

            {(mode === 'signup' || mode === 'reset') && (
              <Field label="Confirm password">
                <Input
                  type="password" required minLength={8} autoComplete="new-password"
                  value={confirm} onChange={(e) => setConfirm(e.target.value)}
                  placeholder="Re-enter password"
                />
              </Field>
            )}

            {mode === 'login' && (
              <button
                type="button"
                className="bracket"
                style={{ background: 'none', border: 0, padding: 0, fontSize: 'var(--t-xs)', alignSelf: 'flex-end', cursor: 'pointer' }}
                onClick={() => go('forgot')}
              >
                Forgot password?
              </button>
            )}
          </div>

          {error && (
            <div style={{ marginTop: 14, padding: '10px 12px', borderRadius: 'var(--r)', background: 'var(--danger-weak)', color: 'var(--danger)', fontSize: 'var(--t-sm)' }}>
              {error}
            </div>
          )}
          {info && (
            <div style={{ marginTop: 14, padding: '10px 12px', borderRadius: 'var(--r)', background: 'var(--success-weak)', color: 'var(--success)', fontSize: 'var(--t-sm)' }}>
              {info}
            </div>
          )}
          {devLink && (
            <div className="mono faint" style={{ marginTop: 10, fontSize: 'var(--t-2xs)' }}>
              Dev (no email configured): <a href={devLink} style={{ color: 'var(--accent)' }}>open reset link</a>
            </div>
          )}

          <Button
            type="submit" variant="accent" size="lg" pill
            style={{ width: '100%', justifyContent: 'center', marginTop: 18 }}
            disabled={busy}
            iconRight={!busy ? 'arrowR' : undefined}
          >
            {busy ? 'Please wait…'
              : mode === 'login' ? 'Sign in'
              : mode === 'signup' ? 'Create account'
              : mode === 'forgot' ? 'Send reset link'
              : 'Update password'}
          </Button>

          <div className="faint" style={{ fontSize: 'var(--t-sm)', marginTop: 20, textAlign: 'center' }}>
            {mode === 'login' && (
              <span>New here?{' '}
                <button type="button" className="bracket" style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer' }} onClick={() => go('signup')}>
                  Create an account
                </button>
              </span>
            )}
            {mode === 'signup' && (
              <span>Already have an account?{' '}
                <button type="button" className="bracket" style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer' }} onClick={() => go('login')}>
                  Sign in
                </button>
              </span>
            )}
            {(mode === 'forgot' || mode === 'reset') && (
              <button type="button" className="bracket" style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer' }} onClick={() => go('login')}>
                ← Back to sign in
              </button>
            )}
          </div>
        </form>
      </main>
    </div>
  );
}
