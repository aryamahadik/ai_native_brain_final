'use client';

import { useState } from 'react';
import './AccountModal.css';
import authApi from '@/lib/authApi';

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
    <div className="acct-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="acct-modal" role="dialog" aria-modal="true" aria-label="Account settings">
        <div className="acct-head">
          <div>
            <h2 className="acct-title">Account</h2>
            <p className="acct-email">{user?.email}</p>
          </div>
          <button className="acct-x" onClick={onClose} aria-label="Close">×</button>
        </div>

        <div className="acct-tabs" role="tablist">
          <button role="tab" aria-selected={tab === 'email'}
                  className={`acct-tab${tab === 'email' ? ' acct-tab--active' : ''}`}
                  onClick={() => { setTab('email'); reset(); }}>Change email</button>
          <button role="tab" aria-selected={tab === 'password'}
                  className={`acct-tab${tab === 'password' ? ' acct-tab--active' : ''}`}
                  onClick={() => { setTab('password'); reset(); }}>Change password</button>
        </div>

        {tab === 'email' ? (
          <form className="acct-body" onSubmit={submitEmail}>
            <label className="acct-field"><span>New email</span>
              <input type="email" required value={newEmail} onChange={(e) => setNewEmail(e.target.value)}
                     placeholder="new@company.com" autoFocus /></label>
            <label className="acct-field"><span>Current password</span>
              <input type="password" required value={emailPw} onChange={(e) => setEmailPw(e.target.value)}
                     placeholder="Confirm it's you" autoComplete="current-password" /></label>
            {error && <div className="acct-msg acct-msg--err">{error}</div>}
            {info && <div className="acct-msg acct-msg--ok">{info}</div>}
            {devLink && <div className="acct-msg acct-msg--dev">Dev: <a href={devLink}>open confirm link</a></div>}
            <button type="submit" className="acct-submit" disabled={busy}>
              {busy ? 'Sending…' : 'Send confirmation link'}</button>
          </form>
        ) : (
          <form className="acct-body" onSubmit={submitPassword}>
            <label className="acct-field"><span>Current password</span>
              <input type="password" required value={curPw} onChange={(e) => setCurPw(e.target.value)}
                     autoComplete="current-password" autoFocus /></label>
            <label className="acct-field"><span>New password</span>
              <input type="password" required minLength={8} value={newPw} onChange={(e) => setNewPw(e.target.value)}
                     placeholder="At least 8 characters" autoComplete="new-password" /></label>
            <label className="acct-field"><span>Confirm new password</span>
              <input type="password" required minLength={8} value={confirmPw}
                     onChange={(e) => setConfirmPw(e.target.value)} autoComplete="new-password" /></label>
            {error && <div className="acct-msg acct-msg--err">{error}</div>}
            {info && <div className="acct-msg acct-msg--ok">{info}</div>}
            <button type="submit" className="acct-submit" disabled={busy}>
              {busy ? 'Saving…' : 'Update password'}</button>
          </form>
        )}

        <div className="acct-foot">
          <button className="acct-link acct-link--danger" onClick={onLogout}>Sign out</button>
        </div>
      </div>
    </div>
  );
}
