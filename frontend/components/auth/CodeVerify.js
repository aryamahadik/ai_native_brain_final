'use client';

import { useState } from 'react';
import { AtmosphorLogo } from '../AtmosphorLogo';
import accessApi from '@/lib/accessApi';
import { Button, Field, Input } from '@/components/atmos-ui';
import './auth.css';

// The invite-only ACTIVATION step — shown after a user creates an account but before they can use the
// product, whenever `user.code_verified` is false. They enter the single-use access code an admin sent
// them ONCE; on success the account is permanently authorized (code_verified=true) and they never see
// this again. The verify-code endpoint returns the refreshed session payload → onVerified(payload)
// applies it and the gate advances. Layout mirrors AuthFlow so it reads as the same product surface.
export default function CodeVerify({ user, onVerified, onLogout }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    const trimmed = code.trim();
    if (!trimmed) { setError('Enter your access code to activate your account.'); return; }
    setError(''); setBusy(true);
    try {
      const payload = await accessApi.verifyCode(trimmed);
      onVerified?.(payload);   // refreshed session (user.code_verified === true) → gate advances
    } catch (err) {
      setError(err?.message || 'That access code is invalid, expired, or already used.');
    } finally {
      setBusy(false);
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
              One code activates your account.{' '}
              <em>Then never again.</em>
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
            <div className="eyebrow eyebrow--accent" style={{ marginBottom: 8 }}>ACTIVATE ACCESS</div>
            <h1 style={{ fontSize: 27, marginBottom: 7, letterSpacing: '-.02em' }}>Enter your access code</h1>
            <p className="faint" style={{ fontSize: 'var(--t-sm)' }}>
              Vernais is invite-only. Enter the code we sent{user?.email ? <> to <b>{user.email}</b></> : null} to
              activate your account. You will only need it this once.
            </p>
          </header>

          <div className="col gap3" style={{ marginBottom: 6 }}>
            <Field label="Access code">
              <Input
                type="text" required value={code} autoFocus autoComplete="one-time-code"
                onChange={(e) => setCode(e.target.value)} placeholder="XXXX-XXXX-XXXX"
                style={{ letterSpacing: '.14em', textTransform: 'uppercase' }}
              />
            </Field>
          </div>

          {error && (
            <div style={{ marginTop: 14, padding: '10px 12px', borderRadius: 'var(--r)', background: 'var(--danger-weak)', color: 'var(--danger)', fontSize: 'var(--t-sm)' }}>
              {error}
            </div>
          )}

          <Button
            type="submit" variant="accent" size="lg" pill
            style={{ width: '100%', justifyContent: 'center', marginTop: 18 }}
            disabled={busy}
            iconRight={!busy ? 'arrowR' : undefined}
          >
            {busy ? 'Activating…' : 'Activate account'}
          </Button>

          <div className="auth-alt">
            Don&apos;t have a code? <a className="auth-link" href="mailto:sales@atmosphor.com">Request an invite</a>
            <span aria-hidden="true"> · </span>
            <button type="button" className="auth-link" onClick={onLogout} style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer' }}>
              Sign out
            </button>
          </div>
        </form>
      </main>
    </div>
  );
}
