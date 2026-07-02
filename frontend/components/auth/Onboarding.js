'use client';

import { useState, useEffect } from 'react';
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
    <div >

      {/* ── LEFT: dark brand rail with the boxy stepper ───────────────────── */}
      <aside  aria-hidden="true">
        <div  />
        <div >
          <span >Atmosphor</span>
          <span >Setup</span>
        </div>

        <div >
          <p >[ first run ]</p>
          <h2 >One workspace,<br />fully isolated.</h2>

          {/* confident boxy stepper */}
          <ol >
            <li >
              <span ><></></span>
              <span ><b>Account</b><em>Signed in</em></span>
            </li>
            <li >
              <span >2</span>
              <span ><b>Workspace</b><em>Create or join</em></span>
            </li>
            <li >
              <span >3</span>
              <span ><b>Connect data</b><em>18 tools, shared</em></span>
            </li>
          </ol>
        </div>

        <div >
          <span>Blank &amp; private</span><span  />
          <span>Switch anytime</span>
        </div>
      </aside>

      {/* ── RIGHT: the choice + form column ───────────────────────────────── */}
      <main >
        <div >
          <div ><AtmosphorLogo height={28} /></div>

          <header >
            <span >{canCreate ? 'New workspace' : 'Join a workspace'}</span>
            <h1 >{canCreate ? 'Set up your workspace' : 'Join with an invite code'}</h1>
            <p >
              {user?.name ? `Welcome, ${user.name}. ` : ''}
              {canCreate
                ? 'A workspace keeps its own data, isolated from every other. Integrations are shared across all of them.'
                : 'Enter the invite code a teammate shared — no plan needed. You’ll join their workspace as a seat.'}
            </p>
          </header>

          {/* two large stone choice cards (hidden when the account can't create yet — join only) */}
          {canCreate && (
          <div  role="tablist">
            <button type="button" role="tab" aria-selected={mode === 'create'}
                    
                    onClick={() => { setMode('create'); setError(''); }}>
              <span ><></></span>
              <span >
                <b>Create a workspace</b>
                <em>Start fresh and empty</em>
              </span>
              <span ><></></span>
            </button>
            <button type="button" role="tab" aria-selected={mode === 'join'}
                    
                    onClick={() => { setMode('join'); setError(''); }}>
              <span ><></></span>
              <span >
                <b>Join with a code</b>
                <em>Use an invite code</em>
              </span>
              <span ><></></span>
            </button>
          </div>
          )}

          <form  onSubmit={submit}>
            {mode === 'create' ? (
              <>
                <label >
                  <span>Workspace name</span>
                  <input type="text" required autoFocus value={name}
                         onChange={(e) => setName(e.target.value)} placeholder="e.g. Jiffy Shirts" />
                  <em >We’ll create a fresh, empty workspace and tag it <b>created</b>.</em>
                </label>

                <div >
                  <button type="button"  onClick={() => togglePicker('logo')}
                          aria-expanded={picker === 'logo'}>
                    <WorkspaceLogo id={logo} seed={name || 'workspace'} size={44}  />
                    <span >
                      <span >Workspace logo</span>
                      <span >{logo ? 'Custom pixel mark' : 'A pixel mark from your name'}</span>
                    </span>
                    <span >{picker === 'logo' ? 'Done' : 'Choose'}</span>
                  </button>
                  {picker === 'logo' && (
                    <div >
                      <IdentityGrid kind="workspace" value={logo} seed={name || 'workspace'} onSelect={setLogo} tile={52} />
                    </div>
                  )}
                </div>
              </>
            ) : (
              <label >
                <span>Invite code</span>
                <input type="text" required autoFocus value={code}
                       onChange={(e) => setCode(e.target.value)} placeholder="Paste the invite code" />
                <em >You’ll join the existing workspace, tagged <b>joined</b>.</em>
              </label>
            )}

            <div >
              <button type="button"  onClick={() => togglePicker('avatar')}
                      aria-expanded={picker === 'avatar'}>
                <Avatar id={avatar} seed={user?.email || user?.name} size={44}  />
                <span >
                  <span >Your avatar</span>
                  <span >{avatar ? 'Custom character' : 'A character picked for you'}</span>
                </span>
                <span >{picker === 'avatar' ? 'Done' : 'Choose'}</span>
              </button>
              {picker === 'avatar' && (
                <div >
                  <IdentityGrid kind="avatar" value={avatar} seed={user?.email || user?.name} onSelect={setAvatar} tile={52} />
                </div>
              )}
            </div>

            {(submitError || error) && <div >{submitError || error}</div>}

            <button type="submit"  disabled={busy}>
              <span >{busy ? 'Working…' : mode === 'create' ? 'Create workspace' : 'Join workspace'}</span>
              {!busy && (
                <></>
              )}
            </button>
          </form>

          <div >
            {onBackToPlans ? (
              <>
                <button type="button"  onClick={onBackToPlans}>← Back to plans</button>
                <span > · </span>
                <button type="button"  onClick={onLogout}>Sign out</button>
              </>
            ) : canCancel
              ? <button type="button"  onClick={onCancel}>Cancel</button>
              : <button type="button"  onClick={onLogout}>Sign out</button>}
          </div>
        </div>
      </main>
    </div>
  );
}
