'use client';

import { useState } from 'react';
import { AtmosphorLogo } from '../AtmosphorLogo';
import authApi from '@/lib/authApi';
import { Button, Icon } from '@/components/atmos-ui';

// A corporate email needs mailbox proof before its first plan can establish the company account.
// This screen is intentionally not a domain auto-join: after verification, coworkers still need a
// secret invite code or a signed email invitation to enter a workspace.
export default function DomainVerification({ user, onVerified, onLogout }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('Send a single-use verification link to your work email.');
  const [error, setError] = useState('');
  const [devLink, setDevLink] = useState('');
  const domain = (user?.email || '').split('@')[1] || 'your company domain';

  const resend = async () => {
    setBusy(true); setError(''); setDevLink('');
    try {
      const result = await authApi.requestEmailVerification();
      setMessage(result.message || 'Verification instructions have been sent.');
      if (result.dev_verify_email_link) setDevLink(result.dev_verify_email_link);
      if (result.already_verified) {
        const payload = await authApi.me();
        if (payload) onVerified(payload);
      }
    } catch (err) {
      setError(err.message || 'Could not send a verification link.');
    } finally { setBusy(false); }
  };

  return (
    <div className="auth-wrap">
      <aside className="auth-brand auth-brand--onboard" aria-hidden="true">
        <div className="auth-brand__inner">
          <div className="auth-brand__logo"><span className="amark" role="img" aria-label="Atmosphor" /></div>
          <div><div className="auth-brand__eyebrow">COMPANY SETUP</div><h2 className="auth-brand__title">One company plan.<br /><em>One accountable owner.</em></h2></div>
          <div className="auth-brand__foot"><span>Invite-only membership</span><span className="dot" /><span>Company-level billing</span></div>
        </div>
      </aside>
      <main className="auth-form-col"><div className="auth-card" style={{ maxWidth: 424 }}>
        <div style={{ marginBottom: 28 }}><AtmosphorLogo height={24} /></div>
        <div className="eyebrow eyebrow--accent" style={{ marginBottom: 8 }}>Verify work email</div>
        <h1 style={{ fontSize: 25, marginBottom: 8 }}>Confirm @{domain}</h1>
        <p className="faint" style={{ fontSize: 'var(--t-sm)', lineHeight: 1.6 }}>Verify control of <b>{user?.email}</b> before buying the first plan for @{domain}, which establishes its company account. Verification never grants workspace access by itself—an invite code is still required.</p>
        <div className="ob-note" style={{ marginTop: 20 }}><span className="ob-note__i"><Icon name="mail" size={16} /></span><span className="col" style={{ gap: 3 }}><span className="strong" style={{ fontSize: 'var(--t-sm)' }}>Check your inbox</span><span className="faint" style={{ fontSize: 'var(--t-xs)' }}>{message}</span></span></div>
        {error && <div style={{ marginTop: 14, padding: '10px 12px', borderRadius: 'var(--r)', background: 'var(--danger-weak)', color: 'var(--danger)', fontSize: 'var(--t-sm)' }}>{error}</div>}
        {devLink && <div className="mono faint" style={{ marginTop: 12, fontSize: 'var(--t-2xs)' }}>Dev (no email configured): <a href={devLink} style={{ color: 'var(--accent)' }}>open verification link</a></div>}
        <Button type="button" variant="accent" size="lg" pill style={{ width: '100%', justifyContent: 'center', marginTop: 22 }} disabled={busy} onClick={resend}>{busy ? 'Sending…' : 'Resend verification email'}</Button>
        <div className="faint" style={{ fontSize: 'var(--t-sm)', marginTop: 20, textAlign: 'center' }}><button type="button" className="bracket" style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer' }} onClick={onLogout}>Sign out</button></div>
      </div></main>
    </div>
  );
}
