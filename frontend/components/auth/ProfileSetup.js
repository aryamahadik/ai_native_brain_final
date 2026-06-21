'use client';

import { useState } from 'react';
import './Onboarding.css';
import './ProfileSetup.css';
import { AtmosphorLogo } from '../AtmosphorLogo';
import IdentityGrid from '@/components/identity/IdentityGrid';
import { Avatar, resolveAvatarId } from '@/lib/avatars';
import authApi from '@/lib/authApi';

// The account-level profile-setup step. Shown once, right after the billing plan is chosen and
// before the user creates/joins a workspace. Collects a display name (required), an optional role
// title + short bio, and a COMPULSORY avatar pick (the grid is always open, pre-selected). On submit
// it calls /api/auth/onboard (saves everything + marks the account onboarded) and hands the refreshed
// session payload back to the parent, which advances to the workspace step.
export default function ProfileSetup({ user, onCompleted, onLogout }) {
  const seed = user?.email || user?.name || '';
  const [name, setName] = useState(user?.name || '');
  const [title, setTitle] = useState(user?.title || '');
  const [bio, setBio] = useState(user?.bio || '');
  const [avatar, setAvatar] = useState(() => resolveAvatarId(user?.avatar, seed));   // pre-selected, concrete id
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const valid = name.trim().length > 0;

  async function submit(e) {
    e.preventDefault();
    if (!valid || busy) return;
    setError(''); setBusy(true);
    try {
      const payload = await authApi.onboard({
        name: name.trim(),
        title: title.trim(),
        bio: bio.trim(),
        avatar: avatar || '',
      });
      onCompleted(payload);
    } catch (err) {
      setError(err.message || 'Could not save your profile. Please try again.');
      setBusy(false);
    }
  }

  return (
    <div className="onb-shell">
      {/* ── LEFT: dark brand rail with the boxy stepper ───────────────────── */}
      <aside className="onb-rail" aria-hidden="true">
        <div className="onb-rail-grid" />
        <div className="onb-rail-top">
          <span className="onb-rail-wordmark">Atmosphor</span>
          <span className="onb-rail-tag">Setup</span>
        </div>
        <div className="onb-rail-body">
          <p className="onb-rail-kicker">[ your profile ]</p>
          <h2 className="onb-rail-head">Put a face<br />to your name.</h2>
          <ol className="onb-steps">
            <li className="onb-step is-done">
              <span className="onb-step-dot"><svg viewBox="0 0 24 24" width="13" height="13"><use href="#i-check" /></svg></span>
              <span className="onb-step-text"><b>Account</b><em>Signed in</em></span>
            </li>
            <li className="onb-step is-active">
              <span className="onb-step-dot">2</span>
              <span className="onb-step-text"><b>Your profile</b><em>Name &amp; avatar</em></span>
            </li>
            <li className="onb-step">
              <span className="onb-step-dot">3</span>
              <span className="onb-step-text"><b>Workspace</b><em>Create or join</em></span>
            </li>
          </ol>
        </div>
        <div className="onb-rail-foot">
          <span>Seen by teammates</span><span className="onb-rail-foot-sep" />
          <span>Change anytime</span>
        </div>
      </aside>

      {/* ── RIGHT: the profile form column ─────────────────────────────────── */}
      <main className="onb-formcol">
        <div className="onb-card">
          <div className="onb-brand"><AtmosphorLogo height={28} /></div>

          <header className="onb-head">
            <span className="onb-eyebrow">Your profile</span>
            <h1 className="onb-title">Set up your profile</h1>
            <p className="onb-sub">
              {user?.name ? `Almost there, ${user.name.split(' ')[0]}. ` : ''}
              A few details so teammates recognise you across chat, comments and calendar. You can change them anytime.
            </p>
          </header>

          <form className="onb-body" onSubmit={submit}>
            {/* live preview header */}
            <div className="ps-preview">
              <span className="ps-preview-av"><Avatar id={avatar} seed={seed} size={60} /></span>
              <div className="ps-preview-meta">
                <span className="ps-preview-name">{name.trim() || 'Your name'}</span>
                <span className="ps-preview-sub">{title.trim() || user?.email || 'Add a role below'}</span>
              </div>
            </div>

            <label className="onb-field">
              <span>Display name <i className="ps-req">required</i></span>
              <input type="text" required autoFocus value={name} maxLength={80}
                     onChange={(e) => setName(e.target.value)} placeholder="e.g. Alex Chen" />
            </label>

            <label className="onb-field">
              <span>Role / title <i className="ps-opt">optional</i></span>
              <input type="text" value={title} maxLength={120}
                     onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Product Manager" />
            </label>

            <label className="onb-field">
              <span>About you <i className="ps-opt">optional</i></span>
              <textarea className="ps-textarea" value={bio} maxLength={300} rows={2}
                        onChange={(e) => setBio(e.target.value)}
                        placeholder="A short line about what you do — shown on your profile." />
            </label>

            <div className="onb-field">
              <span>Choose your avatar <i className="ps-req">required</i></span>
              <div className="ps-avatar">
                <IdentityGrid kind="avatar" value={avatar} seed={seed} onSelect={setAvatar} tile={46} label="Pick a character" />
              </div>
            </div>

            {error && <div className="onb-msg onb-msg--err">{error}</div>}

            <button type="submit" className="onb-submit" disabled={!valid || busy}>
              <span className="onb-submit-label">{busy ? 'Saving…' : 'Continue'}</span>
              {!busy && (
                <svg className="onb-submit-arrow" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
                  <use href="#i-arrow-right" />
                </svg>
              )}
            </button>
          </form>

          <div className="onb-foot">
            <button type="button" className="onb-link" onClick={onLogout}>Sign out</button>
          </div>
        </div>
      </main>
    </div>
  );
}
