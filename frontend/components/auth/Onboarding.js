'use client';

import { useState, useEffect } from 'react';
import { AtmosphorLogo } from '../AtmosphorLogo';
import AuthScene from './AuthScene';
import IdentityGrid from '@/components/identity/IdentityGrid';
import './auth.css';
import { Avatar } from '@/lib/avatars';
import { WorkspaceLogo } from '@/lib/workspaceLogos';
import { Button, Field, Icon } from '@/components/atmos-ui';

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
    <div className="auth-wrap">

      {/* ── LEFT: cinematic landscape brand panel with the setup stepper ───── */}
      <aside className="auth-brand" aria-hidden="true">
        <AuthScene />
        <div className="auth-brand__inner">
          <div className="auth-brand__logo">
            <span className="amark" role="img" aria-label="Atmosphor" />
          </div>

          <div>
            <div className="auth-brand__eyebrow">FIRST RUN</div>
            <h2 className="auth-brand__title">One workspace,<br /><em>fully isolated.</em></h2>

            <ol className="auth-steps">
              <li className="auth-step auth-step--done">
                <span className="auth-step__n"><Icon name="check" size={13} /></span>
                <span className="col" style={{ gap: 1 }}>
                  <span className="auth-step__t">Account</span>
                  <span className="auth-step__s">Signed in</span>
                </span>
              </li>
              <li className="auth-step auth-step--now">
                <span className="auth-step__n">2</span>
                <span className="col" style={{ gap: 1 }}>
                  <span className="auth-step__t">Workspace</span>
                  <span className="auth-step__s">Create or join</span>
                </span>
              </li>
              <li className="auth-step">
                <span className="auth-step__n">3</span>
                <span className="col" style={{ gap: 1 }}>
                  <span className="auth-step__t">Connect data</span>
                  <span className="auth-step__s">18 tools, shared</span>
                </span>
              </li>
            </ol>
          </div>

          <div className="auth-brand__foot">
            <span>Blank &amp; private</span><span className="dot" /><span>Switch anytime</span>
          </div>
        </div>
      </aside>

      {/* ── RIGHT: the choice + form column ───────────────────────────────── */}
      <main className="auth-form-col">
        <div className="auth-card" style={{ maxWidth: 424 }}>
          <div style={{ marginBottom: 28 }}><AtmosphorLogo height={24} /></div>

          <header style={{ marginBottom: 22 }}>
            <div className="eyebrow eyebrow--accent" style={{ marginBottom: 8 }}>{canCreate ? 'New workspace' : 'Join a workspace'}</div>
            <h1 style={{ fontSize: 24, marginBottom: 6 }}>{canCreate ? 'Set up your workspace' : 'Join with an invite code'}</h1>
            <p className="faint" style={{ fontSize: 'var(--t-sm)' }}>
              {user?.name ? `Welcome, ${user.name}. ` : ''}
              {canCreate
                ? 'A workspace keeps its own data, isolated from every other. Integrations are shared across all of them.'
                : 'Enter the invite code a teammate shared — no plan needed. You’ll join their workspace as a seat.'}
            </p>
          </header>

          {/* two large stone choice cards (hidden when the account can't create yet — join only) */}
          {canCreate && (
            <div className="row gap2" role="tablist" style={{ marginBottom: 20 }}>
              <button
                type="button" role="tab" aria-selected={mode === 'create'}
                className="choice" style={{ flex: 1, borderColor: mode === 'create' ? 'var(--accent-line)' : undefined, background: mode === 'create' ? 'var(--accent-weak)' : undefined }}
                onClick={() => { setMode('create'); setError(''); }}
              >
                <span className="choice__i"><Icon name="plus" size={16} /></span>
                <span className="choice__b">
                  <span className="choice__t">New workspace</span>
                  <span className="choice__d">Start fresh &amp; empty</span>
                </span>
              </button>
              <button
                type="button" role="tab" aria-selected={mode === 'join'}
                className="choice" style={{ flex: 1, borderColor: mode === 'join' ? 'var(--accent-line)' : undefined, background: mode === 'join' ? 'var(--accent-weak)' : undefined }}
                onClick={() => { setMode('join'); setError(''); }}
              >
                <span className="choice__i"><Icon name="link" size={16} /></span>
                <span className="choice__b">
                  <span className="choice__t">Join with code</span>
                  <span className="choice__d">Use an invite code</span>
                </span>
              </button>
            </div>
          )}

          <form onSubmit={submit} className="col gap3">
            <div className="auth-modefield">
            {mode === 'create' ? (
              <>
                <Field label="Workspace name">
                  <input
                    type="text" required autoFocus value={name} className="input"
                    onChange={(e) => setName(e.target.value)} placeholder="e.g. Jiffy Shirts"
                  />
                  <em className="faint" style={{ fontStyle: 'normal', fontSize: 'var(--t-xs)', marginTop: 4, display: 'block' }}>
                    We’ll create a fresh, empty workspace and tag it <b className="strong">created</b>.
                  </em>
                </Field>

                <div>
                  <button
                    type="button"
                    className="row gap3"
                    style={{ width: '100%', textAlign: 'left', padding: '10px 12px', border: '1px solid var(--border)', borderRadius: 'var(--r)', background: 'var(--over)', cursor: 'pointer' }}
                    onClick={() => togglePicker('logo')}
                    aria-expanded={picker === 'logo'}
                  >
                    <WorkspaceLogo id={logo} seed={name || 'workspace'} size={44} rounded />
                    <span className="col grow" style={{ gap: 2 }}>
                      <span className="strong" style={{ fontSize: 'var(--t-sm)' }}>Workspace logo</span>
                      <span className="faint" style={{ fontSize: 'var(--t-xs)' }}>{logo ? 'Custom pixel mark' : 'A pixel mark from your name'}</span>
                    </span>
                    <span className="auth-link" style={{ fontSize: 'var(--t-xs)' }}>{picker === 'logo' ? 'Done' : 'Choose'}</span>
                  </button>
                  {picker === 'logo' && (
                    <div className="card card--pad" style={{ marginTop: 8 }}>
                      <div className="idg-scroll" style={{ maxHeight: 220, overflowY: 'auto' }}>
                        <IdentityGrid kind="workspace" value={logo} seed={name || 'workspace'} onSelect={setLogo} tile={52} />
                      </div>
                    </div>
                  )}
                </div>
              </>
            ) : (
              <>
                <Field label="Invite code">
                  <input
                    type="text" required autoFocus value={code} className="input"
                    onChange={(e) => setCode(e.target.value)} placeholder="Paste the invite code"
                  />
                  <em className="faint" style={{ fontStyle: 'normal', fontSize: 'var(--t-xs)', marginTop: 4, display: 'block' }}>
                    You’ll join the existing workspace, tagged <b className="strong">joined</b>.
                  </em>
                </Field>
                <div className="ob-note">
                  <span className="ob-note__i" aria-hidden="true"><Icon name="users" size={16} /></span>
                  <span className="col" style={{ gap: 3, minWidth: 0 }}>
                    <span className="strong" style={{ fontSize: 'var(--t-sm)' }}>You’ll join as a teammate</span>
                    <span className="faint" style={{ fontSize: 'var(--t-xs)', lineHeight: 1.5 }}>A seat in the existing workspace — its data stays isolated, and you’ll see it the moment you join.</span>
                  </span>
                </div>
              </>
            )}
            </div>

            <div>
              <button
                type="button"
                className="row gap3"
                style={{ width: '100%', textAlign: 'left', padding: '10px 12px', border: '1px solid var(--border)', borderRadius: 'var(--r)', background: 'var(--over)', cursor: 'pointer' }}
                onClick={() => togglePicker('avatar')}
                aria-expanded={picker === 'avatar'}
              >
                <Avatar id={avatar} seed={user?.email || user?.name} size={44} rounded />
                <span className="col grow" style={{ gap: 2 }}>
                  <span className="strong" style={{ fontSize: 'var(--t-sm)' }}>Your avatar</span>
                  <span className="faint" style={{ fontSize: 'var(--t-xs)' }}>{avatar ? 'Custom character' : 'A character picked for you'}</span>
                </span>
                <span className="auth-link" style={{ fontSize: 'var(--t-xs)' }}>{picker === 'avatar' ? 'Done' : 'Choose'}</span>
              </button>
              {picker === 'avatar' && (
                <div className="card card--pad" style={{ marginTop: 8 }}>
                  <div className="idg-scroll" style={{ maxHeight: 220, overflowY: 'auto' }}>
                    <IdentityGrid kind="avatar" value={avatar} seed={user?.email || user?.name} onSelect={setAvatar} tile={52} />
                  </div>
                </div>
              )}
            </div>

            {(submitError || error) && (
              <div style={{ padding: '10px 12px', borderRadius: 'var(--r)', background: 'var(--danger-weak)', color: 'var(--danger)', fontSize: 'var(--t-sm)' }}>
                {submitError || error}
              </div>
            )}

            <Button
              type="submit" variant="accent" size="lg" pill
              style={{ width: '100%', justifyContent: 'center', marginTop: 4 }}
              disabled={busy}
              iconRight={!busy ? 'arrowR' : undefined}
            >
              {busy ? 'Working…' : mode === 'create' ? 'Create workspace' : 'Join workspace'}
            </Button>
          </form>

          <div className="faint row center gap2" style={{ fontSize: 'var(--t-sm)', marginTop: 18 }}>
            {onBackToPlans ? (
              <>
                <button type="button" className="auth-link" onClick={onBackToPlans}>← Back to plans</button>
                <span>·</span>
                <button type="button" className="auth-link" onClick={onLogout}>Sign out</button>
              </>
            ) : canCancel
              ? <button type="button" className="auth-link" onClick={onCancel}>Cancel</button>
              : <button type="button" className="auth-link" onClick={onLogout}>Sign out</button>}
          </div>
        </div>
      </main>
    </div>
  );
}
