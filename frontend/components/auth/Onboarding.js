'use client';

import { useState, useEffect } from 'react';
import './Onboarding.css';
import { AtmosphorLogo } from '../AtmosphorLogo';
import IdentityGrid from '@/components/identity/IdentityGrid';
import { Avatar } from '@/lib/avatars';
import { WorkspaceLogo } from '@/lib/workspaceLogos';

// Shown right after sign-in when the user has no active workspace. Create a brand-new (blank,
// isolated) workspace, or join an existing one by invite code. The user also picks a cartoon
// avatar (their account identity) and — when creating — a pixel workspace logo. On submit it hands the
// form to onSubmit(form); the parent runs the (slow) create/join INSIDE the workspace-transition
// animation (so the build is covered by the scene, not a "Working…" button) and reveals the workspace.
export default function Onboarding({ user, onSubmit, submitError = '', onLogout, canCancel = false, onCancel,
                                     canCreate = true, onBackToPlans }) {
  const [mode, setMode] = useState(canCreate ? 'create' : 'join');   // create | join
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const [avatar, setAvatar] = useState(user?.avatar || '');   // '' = automatic default
  const [logo, setLogo] = useState('');
  const [picker, setPicker] = useState(null);                 // 'avatar' | 'logo' | null
  const togglePicker = (which) => setPicker((p) => (p === which ? null : which));

  // Hand the form to the parent, which runs the (slow) create/join INSIDE the full-screen transition
  // animation — so the user sees the walking-cat scene during the build, not a "Working…" button.
  function submit(e) {
    e.preventDefault();
    setError('');
    setBusy(true);
    onSubmit({ mode, name, code, logo, avatar, avatarChanged: avatar !== (user?.avatar || '') });
  }

  // If the create/join fails, the parent surfaces the message via `submitError`; re-enable the form.
  useEffect(() => { if (submitError) setBusy(false); }, [submitError]);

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
          <p className="onb-rail-kicker">[ first run ]</p>
          <h2 className="onb-rail-head">One workspace,<br />fully isolated.</h2>

          {/* confident boxy stepper */}
          <ol className="onb-steps">
            <li className="onb-step is-done">
              <span className="onb-step-dot"><svg viewBox="0 0 24 24" width="13" height="13"><use href="#i-check" /></svg></span>
              <span className="onb-step-text"><b>Account</b><em>Signed in</em></span>
            </li>
            <li className="onb-step is-active">
              <span className="onb-step-dot">2</span>
              <span className="onb-step-text"><b>Workspace</b><em>Create or join</em></span>
            </li>
            <li className="onb-step">
              <span className="onb-step-dot">3</span>
              <span className="onb-step-text"><b>Connect data</b><em>18 tools, shared</em></span>
            </li>
          </ol>
        </div>

        <div className="onb-rail-foot">
          <span>Blank &amp; private</span><span className="onb-rail-foot-sep" />
          <span>Switch anytime</span>
        </div>
      </aside>

      {/* ── RIGHT: the choice + form column ───────────────────────────────── */}
      <main className="onb-formcol">
        <div className="onb-card">
          <div className="onb-brand"><AtmosphorLogo height={28} /></div>

          <header className="onb-head">
            <span className="onb-eyebrow">{canCreate ? 'New workspace' : 'Join a workspace'}</span>
            <h1 className="onb-title">{canCreate ? 'Set up your workspace' : 'Join with an invite code'}</h1>
            <p className="onb-sub">
              {user?.name ? `Welcome, ${user.name}. ` : ''}
              {canCreate
                ? 'A workspace keeps its own data, isolated from every other. Integrations are shared across all of them.'
                : 'Enter the invite code a teammate shared — no plan needed. You’ll join their workspace as a seat.'}
            </p>
          </header>

          {/* two large stone choice cards (hidden when the account can't create yet — join only) */}
          {canCreate && (
          <div className="onb-choices" role="tablist">
            <button type="button" role="tab" aria-selected={mode === 'create'}
                    className={`onb-choice${mode === 'create' ? ' onb-choice--active' : ''}`}
                    onClick={() => { setMode('create'); setError(''); }}>
              <span className="onb-choice-ico"><svg viewBox="0 0 24 24" width="20" height="20"><use href="#i-plus" /></svg></span>
              <span className="onb-choice-text">
                <b>Create a workspace</b>
                <em>Start fresh and empty</em>
              </span>
              <span className="onb-choice-tick"><svg viewBox="0 0 24 24" width="14" height="14"><use href="#i-check" /></svg></span>
            </button>
            <button type="button" role="tab" aria-selected={mode === 'join'}
                    className={`onb-choice${mode === 'join' ? ' onb-choice--active' : ''}`}
                    onClick={() => { setMode('join'); setError(''); }}>
              <span className="onb-choice-ico"><svg viewBox="0 0 24 24" width="20" height="20"><use href="#i-link" /></svg></span>
              <span className="onb-choice-text">
                <b>Join with a code</b>
                <em>Use an invite code</em>
              </span>
              <span className="onb-choice-tick"><svg viewBox="0 0 24 24" width="14" height="14"><use href="#i-check" /></svg></span>
            </button>
          </div>
          )}

          <form className="onb-body" onSubmit={submit}>
            {mode === 'create' ? (
              <>
                <label className="onb-field">
                  <span>Workspace name</span>
                  <input type="text" required autoFocus value={name}
                         onChange={(e) => setName(e.target.value)} placeholder="e.g. Jiffy Shirts" />
                  <em className="onb-hint">We’ll create a fresh, empty workspace and tag it <b>created</b>.</em>
                </label>

                <div className="onb-pick">
                  <button type="button" className="onb-pick-head" onClick={() => togglePicker('logo')}
                          aria-expanded={picker === 'logo'}>
                    <WorkspaceLogo id={logo} seed={name || 'workspace'} size={44} className="onb-pick-art" />
                    <span className="onb-pick-meta">
                      <span className="onb-pick-title">Workspace logo</span>
                      <span className="onb-pick-sub">{logo ? 'Custom pixel mark' : 'A pixel mark from your name'}</span>
                    </span>
                    <span className="onb-pick-cta">{picker === 'logo' ? 'Done' : 'Choose'}</span>
                  </button>
                  {picker === 'logo' && (
                    <div className="onb-pick-body">
                      <IdentityGrid kind="workspace" value={logo} seed={name || 'workspace'} onSelect={setLogo} tile={52} />
                    </div>
                  )}
                </div>
              </>
            ) : (
              <label className="onb-field">
                <span>Invite code</span>
                <input type="text" required autoFocus value={code}
                       onChange={(e) => setCode(e.target.value)} placeholder="Paste the invite code" />
                <em className="onb-hint">You’ll join the existing workspace, tagged <b>joined</b>.</em>
              </label>
            )}

            <div className="onb-pick">
              <button type="button" className="onb-pick-head" onClick={() => togglePicker('avatar')}
                      aria-expanded={picker === 'avatar'}>
                <Avatar id={avatar} seed={user?.email || user?.name} size={44} className="onb-pick-art" />
                <span className="onb-pick-meta">
                  <span className="onb-pick-title">Your avatar</span>
                  <span className="onb-pick-sub">{avatar ? 'Custom character' : 'A character picked for you'}</span>
                </span>
                <span className="onb-pick-cta">{picker === 'avatar' ? 'Done' : 'Choose'}</span>
              </button>
              {picker === 'avatar' && (
                <div className="onb-pick-body">
                  <IdentityGrid kind="avatar" value={avatar} seed={user?.email || user?.name} onSelect={setAvatar} tile={52} />
                </div>
              )}
            </div>

            {(submitError || error) && <div className="onb-msg onb-msg--err">{submitError || error}</div>}

            <button type="submit" className="onb-submit" disabled={busy}>
              <span className="onb-submit-label">{busy ? 'Working…' : mode === 'create' ? 'Create workspace' : 'Join workspace'}</span>
              {!busy && (
                <svg className="onb-submit-arrow" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
                  <use href="#i-arrow-right" />
                </svg>
              )}
            </button>
          </form>

          <div className="onb-foot">
            {onBackToPlans ? (
              <>
                <button type="button" className="onb-link" onClick={onBackToPlans}>← Back to plans</button>
                <span className="onb-foot-sep"> · </span>
                <button type="button" className="onb-link" onClick={onLogout}>Sign out</button>
              </>
            ) : canCancel
              ? <button type="button" className="onb-link" onClick={onCancel}>Cancel</button>
              : <button type="button" className="onb-link" onClick={onLogout}>Sign out</button>}
          </div>
        </div>
      </main>
    </div>
  );
}
