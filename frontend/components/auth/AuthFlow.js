'use client';

import { useState, useEffect } from 'react';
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
    <div >

      {/* ── LEFT: full-bleed dark brand panel ─────────────────────────────── */}
      <aside  aria-hidden="true">
        <div  />
        <div >
          <span >Atmosphor</span>
          <span >PM intelligence console</span>
        </div>

        <div >
          <p >[ ai investigator ]</p>
          <h2 >
            Ask why,<br />not just what.
          </h2>
          <p >
            One brain over 18 product tools. It traces a question across your data
            and returns the root cause — cited, never guessed.
          </p>
        </div>

        {/* quiet thin-line console / agent motif */}
        <div >
          <div >
            <span  />
            <span >investigation · live</span>
          </div>
          <ul >
            <li><span  />Scope topics</li>
            <li><span  />Traverse the graph</li>
            <li><span  />Weigh the evidence</li>
            <li ><span  />Cite the answer</li>
          </ul>
        </div>

        <div >
          <span>Grounded</span><span  />
          <span>Isolated workspaces</span><span  />
          <span>No hallucination</span>
        </div>
      </aside>

      {/* ── RIGHT: stark white form column ────────────────────────────────── */}
      <main >
        <form  onSubmit={submit}>
          <div ><AtmosphorLogo height={30} /></div>

          <header >
            <span >{eyebrows[mode]}</span>
            <h1 >{titles[mode]}</h1>
            <p >{subtitles[mode]}</p>
          </header>

          {googleEnabled && (mode === 'login' || mode === 'signup') && (
            <div >
              <button type="button"  onClick={startGoogle} disabled={googleBusy || busy}>
                <></>
                <span>{googleBusy ? 'Redirecting…' : `Continue with Google`}</span>
              </button>
              <div ><span>or</span></div>
            </div>
          )}

          <div >
            {(mode === 'login' || mode === 'signup' || mode === 'forgot') && (
              <label >
                <span>Email</span>
                <input type="email" autoComplete="email" required value={email}
                       onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" autoFocus />
              </label>
            )}

            {mode === 'signup' && (
              <label >
                <span>Name <em>(optional)</em></span>
                <input type="text" autoComplete="name" value={name}
                       onChange={(e) => setName(e.target.value)} placeholder="Your name" />
              </label>
            )}

            {(mode === 'login' || mode === 'signup' || mode === 'reset') && (
              <label >
                <span>Password</span>
                <input type="password" required minLength={8}
                       autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                       value={password} onChange={(e) => setPassword(e.target.value)}
                       placeholder={mode === 'login' ? 'Your password' : 'At least 8 characters'} />
              </label>
            )}

            {(mode === 'signup' || mode === 'reset') && (
              <label >
                <span>Confirm password</span>
                <input type="password" required minLength={8} autoComplete="new-password"
                       value={confirm} onChange={(e) => setConfirm(e.target.value)}
                       placeholder="Re-enter password" />
              </label>
            )}

            {mode === 'login' && (
              <button type="button"  onClick={() => go('forgot')}>
                Forgot password?
              </button>
            )}
          </div>

          {error && <div >{error}</div>}
          {info && <div >{info}</div>}
          {devLink && (
            <div >
              Dev (no email configured): <a href={devLink}>open reset link</a>
            </div>
          )}

          <button type="submit"  disabled={busy}>
            <span >
              {busy ? 'Please wait…'
                : mode === 'login' ? 'Sign in'
                : mode === 'signup' ? 'Create account'
                : mode === 'forgot' ? 'Send reset link'
                : 'Update password'}
            </span>
            {!busy && (
              <></>
            )}
          </button>

          <div >
            {mode === 'login' && (
              <span>New here? <button type="button"  onClick={() => go('signup')}>Create an account</button></span>
            )}
            {mode === 'signup' && (
              <span>Already have an account? <button type="button"  onClick={() => go('login')}>Sign in</button></span>
            )}
            {(mode === 'forgot' || mode === 'reset') && (
              <button type="button"  onClick={() => go('login')}>← Back to sign in</button>
            )}
          </div>
        </form>
      </main>
    </div>
  );
}
