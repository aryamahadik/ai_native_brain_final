'use client';

import { useState, useEffect } from 'react';
import { AtmosphorLogo } from '../AtmosphorLogo';
import IdentityGrid from '@/components/identity/IdentityGrid';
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
    <div className="row" style={{ minHeight: '100vh', alignItems: 'stretch' }}>

      {/* ── LEFT: dark brand rail with the boxy stepper ───────────────────── */}
      <aside
        aria-hidden="true"
        className="col between"
        style={{ flex: '0 0 42%', minWidth: 380, background: 'var(--ink-panel)', color: 'var(--on-panel)', padding: '48px 48px' }}
      >
        <div className="row gap2">
          <span
            className="atmosphor-mark atmosphor-mark--solo"
            role="img" aria-label="Atmosphor"
            style={{
              width: 28, height: 28, display: 'inline-block', backgroundImage: 'url(/atmosphor-mark.png)',
              backgroundSize: '158%', backgroundPosition: 'center', backgroundRepeat: 'no-repeat', filter: 'invert(1) brightness(2)',
            }}
          />
          <span style={{ fontSize: 17, fontWeight: 600, letterSpacing: '-.02em' }}>Atmosphor</span>
          <span className="eyebrow" style={{ color: 'var(--on-panel-2)' }}>Setup</span>
        </div>

        <div>
          <div className="eyebrow eyebrow--accent" style={{ marginBottom: 14 }}>FIRST RUN</div>
          <h2 style={{ fontSize: 30, color: 'var(--on-panel)', letterSpacing: '-.03em', marginBottom: 30, fontWeight: 500 }}>
            One workspace,<br />fully isolated.
          </h2>

          {/* confident boxy stepper */}
          <ol className="col gap3" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
            <li className="row gap3">
              <span style={{
                width: 26, height: 26, borderRadius: 'var(--r-sm)', background: 'var(--accent)', color: 'var(--on-accent)',
                display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none',
              }}><Icon name="check" size={13} /></span>
              <span className="col" style={{ gap: 1 }}>
                <b style={{ fontWeight: 500, color: 'var(--on-panel)' }}>Account</b>
                <em style={{ fontStyle: 'normal', fontSize: 'var(--t-xs)', color: 'var(--on-panel-2)' }}>Signed in</em>
              </span>
            </li>
            <li className="row gap3">
              <span className="mono" style={{
                width: 26, height: 26, borderRadius: 'var(--r-sm)', border: '1.5px solid var(--accent)', color: 'var(--accent)',
                display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none', fontSize: 12,
              }}>2</span>
              <span className="col" style={{ gap: 1 }}>
                <b style={{ fontWeight: 500, color: 'var(--on-panel)' }}>Workspace</b>
                <em style={{ fontStyle: 'normal', fontSize: 'var(--t-xs)', color: 'var(--on-panel-2)' }}>Create or join</em>
              </span>
            </li>
            <li className="row gap3">
              <span className="mono" style={{
                width: 26, height: 26, borderRadius: 'var(--r-sm)', border: '1.5px solid rgba(255,255,255,.2)', color: 'var(--on-panel-2)',
                display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none', fontSize: 12,
              }}>3</span>
              <span className="col" style={{ gap: 1 }}>
                <b style={{ fontWeight: 500, color: 'var(--on-panel)' }}>Connect data</b>
                <em style={{ fontStyle: 'normal', fontSize: 'var(--t-xs)', color: 'var(--on-panel-2)' }}>18 tools, shared</em>
              </span>
            </li>
          </ol>
        </div>

        <div className="row gap2 mono" style={{ fontSize: 'var(--t-2xs)', color: 'var(--on-panel-2)' }}>
          <span>Blank &amp; private</span><span className="dot" style={{ background: 'rgba(255,255,255,.3)' }} />
          <span>Switch anytime</span>
        </div>
      </aside>

      {/* ── RIGHT: the choice + form column ───────────────────────────────── */}
      <main className="row center" style={{ flex: 1, background: 'var(--bg)', padding: '40px 24px' }}>
        <div style={{ width: 420 }}>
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
                  <span className="choice__t">Create a workspace</span>
                  <span className="choice__d">Start fresh and empty</span>
                </span>
              </button>
              <button
                type="button" role="tab" aria-selected={mode === 'join'}
                className="choice" style={{ flex: 1, borderColor: mode === 'join' ? 'var(--accent-line)' : undefined, background: mode === 'join' ? 'var(--accent-weak)' : undefined }}
                onClick={() => { setMode('join'); setError(''); }}
              >
                <span className="choice__i"><Icon name="link" size={16} /></span>
                <span className="choice__b">
                  <span className="choice__t">Join with a code</span>
                  <span className="choice__d">Use an invite code</span>
                </span>
              </button>
            </div>
          )}

          <form onSubmit={submit} className="col gap3">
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
                    <span className="bracket" style={{ fontSize: 'var(--t-xs)' }}>{picker === 'logo' ? 'Done' : 'Choose'}</span>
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
              <Field label="Invite code">
                <input
                  type="text" required autoFocus value={code} className="input"
                  onChange={(e) => setCode(e.target.value)} placeholder="Paste the invite code"
                />
                <em className="faint" style={{ fontStyle: 'normal', fontSize: 'var(--t-xs)', marginTop: 4, display: 'block' }}>
                  You’ll join the existing workspace, tagged <b className="strong">joined</b>.
                </em>
              </Field>
            )}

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
                <span className="bracket" style={{ fontSize: 'var(--t-xs)' }}>{picker === 'avatar' ? 'Done' : 'Choose'}</span>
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
                <button type="button" className="bracket" style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer' }} onClick={onBackToPlans}>← Back to plans</button>
                <span>·</span>
                <button type="button" className="bracket" style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer' }} onClick={onLogout}>Sign out</button>
              </>
            ) : canCancel
              ? <button type="button" className="bracket" style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer' }} onClick={onCancel}>Cancel</button>
              : <button type="button" className="bracket" style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer' }} onClick={onLogout}>Sign out</button>}
          </div>
        </div>
      </main>
    </div>
  );
}
