'use client';

import { useState } from 'react';
import { AtmosphorLogo } from '../AtmosphorLogo';
import authApi from '@/lib/authApi';
import { Button, Field, Input } from '@/components/atmos-ui';
import './auth.css';

// The EMAIL VERIFICATION step — shown right after signup, before anything else, whenever
// `user.email_verified` is false. The user enters the 6-digit code emailed to them to prove they own
// the address (hard gate: AppShell blocks the product until verified). On success verify-email-code
// returns the refreshed session payload → onVerified(payload) advances the gate. Google accounts arrive
// verified and never see this. Layout mirrors AuthFlow so it reads as the same product surface.
export default function EmailVerify({ user, onVerified, onLogout, initialDevCode }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Dev: the backend may surface the code up-front (relay accepted but Gmail can spam-drop it) — show it.
  const [info, setInfo] = useState(initialDevCode ? `Dev mode — your code is ${initialDevCode} (also emailed; check Spam)` : '');
  const [resendBusy, setResendBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    const c = code.trim();
    if (!/^\d{6}$/.test(c)) { setError('Enter the 6-digit code from your email.'); return; }
    setError(''); setInfo(''); setBusy(true);
    try {
      const payload = await authApi.verifyEmailCode(c);
      onVerified?.(payload);   // refreshed session (user.email_verified === true) → gate advances
    } catch (err) {
      setError(err?.message || 'That code is invalid or has expired.');
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    setError(''); setInfo(''); setResendBusy(true);
    try {
      const r = await authApi.resendEmailCode();
      setInfo(r?.dev_verify_email_code
        ? `Dev mode — your code is ${r.dev_verify_email_code} (also emailed; check Spam)`
        : 'A new code is on its way to your inbox.');
    } catch (err) {
      setError(err?.message || 'Could not resend the code. Please wait a moment and try again.');
    } finally {
      setResendBusy(false);
    }
  };

  return (
    <div className="auth-wrap">
      <aside className="auth-brand auth-brand--login" aria-hidden="true">
        <div className="auth-brand__inner">
          <div className="auth-brand__logo">
            <span className="amark" role="img" aria-label="Vernais" />
          </div>
          <div>
            <div className="auth-brand__eyebrow">PRECISION AI FOR INSTITUTIONS</div>
            <h2 className="auth-brand__title">
              Confirm it&rsquo;s you.{' '}
              <em>One quick code.</em>
            </h2>
          </div>
          <div className="auth-brand__foot">
            <span>Investigate 18 tools</span>
            <span className="dot" />
            <span>Grounded, cited answers</span>
          </div>
        </div>
      </aside>

      <main className="auth-form-col">
        <form onSubmit={submit} className="auth-card">
          <div style={{ marginBottom: 30 }}><AtmosphorLogo height={26} /></div>

          <header style={{ marginBottom: 24 }}>
            <div className="eyebrow eyebrow--accent" style={{ marginBottom: 8 }}>VERIFY EMAIL</div>
            <h1 style={{ fontSize: 27, marginBottom: 7, letterSpacing: '-.02em' }}>Enter your verification code</h1>
            <p className="faint" style={{ fontSize: 'var(--t-sm)' }}>
              We sent a 6-digit code{user?.email ? <> to <b>{user.email}</b></> : null}. Enter it below to
              verify your email.
            </p>
          </header>

          <div className="col gap3" style={{ marginBottom: 6 }}>
            <Field label="Verification code">
              <Input
                type="text" inputMode="numeric" maxLength={6} required value={code} autoFocus
                autoComplete="one-time-code"
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="123456"
                style={{ letterSpacing: '.4em', textAlign: 'center', fontSize: 22, fontFamily: 'var(--font-mono, monospace)' }}
              />
            </Field>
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

          <Button
            type="submit" variant="accent" size="lg" pill
            style={{ width: '100%', justifyContent: 'center', marginTop: 18 }}
            disabled={busy}
            iconRight={!busy ? 'arrowR' : undefined}
          >
            {busy ? 'Verifying…' : 'Verify email'}
          </Button>

          <div className="auth-alt">
            Didn&apos;t get it?{' '}
            <button type="button" className="auth-link" onClick={resend} disabled={resendBusy}
              style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer' }}>
              {resendBusy ? 'Sending…' : 'Resend code'}
            </button>
            <span aria-hidden="true"> · </span>
            <button type="button" className="auth-link" onClick={onLogout}
              style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer' }}>
              Sign out
            </button>
          </div>
        </form>
      </main>
    </div>
  );
}
