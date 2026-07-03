'use client';

import { useState } from 'react';
import authApi from '@/lib/authApi';
import { Modal, Tabs, Field, Input, Button } from '@/components/atmos-ui';

// Account settings — change email (two-step, confirmed via a link to the new address) and change
// password (revokes other sessions, keeps this one). Reached from the sidebar account button.
export default function AccountModal({ user, onClose, onLogout }) {
  const [tab, setTab] = useState('email');   // email | password
  const [newEmail, setNewEmail] = useState('');
  const [emailPw, setEmailPw] = useState('');
  const [curPw, setCurPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [devLink, setDevLink] = useState('');

  const reset = () => { setError(''); setInfo(''); setDevLink(''); };

  async function submitEmail(e) {
    e.preventDefault(); reset(); setBusy(true);
    try {
      const r = await authApi.requestEmailChange(newEmail.trim(), emailPw);
      setInfo(r.message || 'If that address is available, a confirmation link has been sent.');
      if (r.dev_email_change_link) setDevLink(r.dev_email_change_link);
      setNewEmail(''); setEmailPw('');
    } catch (err) { setError(err.message || 'Could not request the change.'); }
    finally { setBusy(false); }
  }

  async function submitPassword(e) {
    e.preventDefault(); reset();
    if (newPw !== confirmPw) { setError('New passwords do not match.'); return; }
    setBusy(true);
    try {
      await authApi.changePassword(curPw, newPw);
      setInfo('Password changed. Other sessions were signed out.');
      setCurPw(''); setNewPw(''); setConfirmPw('');
    } catch (err) { setError(err.message || 'Could not change the password.'); }
    finally { setBusy(false); }
  }

  return (
    <Modal
      open
      onClose={onClose}
      eyebrow="ACCOUNT"
      title="Account settings"
      width={420}
      footer={
        <div className="row between" style={{ width: '100%' }}>
          <span className="faint" style={{ fontSize: 'var(--t-sm)' }}>{user?.email}</span>
          <Button variant="ghost" onClick={onLogout}>Sign out</Button>
        </div>
      }
    >
      <Tabs
        tabs={[{ value: 'email', label: 'Change email' }, { value: 'password', label: 'Change password' }]}
        value={tab}
        onChange={(v) => { setTab(v); reset(); }}
      />

      {tab === 'email' ? (
        <form onSubmit={submitEmail} className="col gap3" style={{ marginTop: 16 }}>
          <Field label="New email">
            <Input
              type="email" required value={newEmail} onChange={(e) => setNewEmail(e.target.value)}
              placeholder="new@company.com" autoFocus
            />
          </Field>
          <Field label="Current password">
            <Input
              type="password" required value={emailPw} onChange={(e) => setEmailPw(e.target.value)}
              placeholder="Confirm it's you" autoComplete="current-password"
            />
          </Field>
          {error && (
            <div style={{ padding: '10px 12px', borderRadius: 'var(--r)', background: 'var(--danger-weak)', color: 'var(--danger)', fontSize: 'var(--t-sm)' }}>
              {error}
            </div>
          )}
          {info && (
            <div style={{ padding: '10px 12px', borderRadius: 'var(--r)', background: 'var(--success-weak)', color: 'var(--success)', fontSize: 'var(--t-sm)' }}>
              {info}
            </div>
          )}
          {devLink && (
            <div className="mono faint" style={{ fontSize: 'var(--t-2xs)' }}>
              Dev: <a href={devLink} style={{ color: 'var(--accent)' }}>open confirm link</a>
            </div>
          )}
          <Button type="submit" variant="accent" pill style={{ width: '100%', justifyContent: 'center' }} disabled={busy}>
            {busy ? 'Sending…' : 'Send confirmation link'}
          </Button>
        </form>
      ) : (
        <form onSubmit={submitPassword} className="col gap3" style={{ marginTop: 16 }}>
          <Field label="Current password">
            <Input
              type="password" required value={curPw} onChange={(e) => setCurPw(e.target.value)}
              autoComplete="current-password" autoFocus
            />
          </Field>
          <Field label="New password">
            <Input
              type="password" required minLength={8} value={newPw} onChange={(e) => setNewPw(e.target.value)}
              placeholder="At least 8 characters" autoComplete="new-password"
            />
          </Field>
          <Field label="Confirm new password">
            <Input
              type="password" required minLength={8} value={confirmPw}
              onChange={(e) => setConfirmPw(e.target.value)} autoComplete="new-password"
            />
          </Field>
          {error && (
            <div style={{ padding: '10px 12px', borderRadius: 'var(--r)', background: 'var(--danger-weak)', color: 'var(--danger)', fontSize: 'var(--t-sm)' }}>
              {error}
            </div>
          )}
          {info && (
            <div style={{ padding: '10px 12px', borderRadius: 'var(--r)', background: 'var(--success-weak)', color: 'var(--success)', fontSize: 'var(--t-sm)' }}>
              {info}
            </div>
          )}
          <Button type="submit" variant="accent" pill style={{ width: '100%', justifyContent: 'center' }} disabled={busy}>
            {busy ? 'Saving…' : 'Update password'}
          </Button>
        </form>
      )}
    </Modal>
  );
}
