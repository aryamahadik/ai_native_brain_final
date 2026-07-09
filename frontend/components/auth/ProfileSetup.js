'use client';

import { useState } from 'react';
import { AtmosphorLogo } from '../AtmosphorLogo';
import IdentityGrid from '@/components/identity/IdentityGrid';
import { Avatar, resolveAvatarId } from '@/lib/avatars';
import authApi from '@/lib/authApi';
import { Button, Field, Icon } from '@/components/atmos-ui';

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
          <div className="eyebrow eyebrow--accent" style={{ marginBottom: 14 }}>YOUR PROFILE</div>
          <h2 style={{ fontSize: 30, color: 'var(--on-panel)', letterSpacing: '-.03em', marginBottom: 30, fontWeight: 500 }}>
            Put a face<br />to your name.
          </h2>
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
                <b style={{ fontWeight: 500, color: 'var(--on-panel)' }}>Your profile</b>
                <em style={{ fontStyle: 'normal', fontSize: 'var(--t-xs)', color: 'var(--on-panel-2)' }}>Name &amp; avatar</em>
              </span>
            </li>
            <li className="row gap3">
              <span className="mono" style={{
                width: 26, height: 26, borderRadius: 'var(--r-sm)', border: '1.5px solid rgba(255,255,255,.2)', color: 'var(--on-panel-2)',
                display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none', fontSize: 12,
              }}>3</span>
              <span className="col" style={{ gap: 1 }}>
                <b style={{ fontWeight: 500, color: 'var(--on-panel)' }}>Workspace</b>
                <em style={{ fontStyle: 'normal', fontSize: 'var(--t-xs)', color: 'var(--on-panel-2)' }}>Create or join</em>
              </span>
            </li>
          </ol>
        </div>
        <div className="row gap2 mono" style={{ fontSize: 'var(--t-2xs)', color: 'var(--on-panel-2)' }}>
          <span>Seen by teammates</span><span className="dot" style={{ background: 'rgba(255,255,255,.3)' }} />
          <span>Change anytime</span>
        </div>
      </aside>

      {/* ── RIGHT: the profile form column ─────────────────────────────────── */}
      <main className="row center" style={{ flex: 1, background: 'var(--bg)', padding: '40px 24px' }}>
        <div style={{ width: 420 }}>
          <div style={{ marginBottom: 28 }}><AtmosphorLogo height={24} /></div>

          <header style={{ marginBottom: 22 }}>
            <div className="eyebrow eyebrow--accent" style={{ marginBottom: 8 }}>Your profile</div>
            <h1 style={{ fontSize: 24, marginBottom: 6 }}>Set up your profile</h1>
            <p className="faint" style={{ fontSize: 'var(--t-sm)' }}>
              {user?.name ? `Almost there, ${user.name.split(' ')[0]}. ` : ''}
              A few details so teammates recognise you across chat, comments and calendar. You can change them anytime.
            </p>
          </header>

          <form onSubmit={submit} className="col gap3">
            {/* live preview header */}
            <div className="row gap3" style={{ padding: '12px 14px', border: '1px solid var(--border)', borderRadius: 'var(--r)', background: 'var(--fill)', marginBottom: 4 }}>
              <span style={{ flex: 'none' }}><Avatar id={avatar} seed={seed} size={56} /></span>
              <div className="col" style={{ gap: 2, minWidth: 0 }}>
                <span className="strong" style={{ fontSize: 'var(--t-lg)' }}>{name.trim() || 'Your name'}</span>
                <span className="faint" style={{ fontSize: 'var(--t-sm)' }}>{title.trim() || user?.email || 'Add a role below'}</span>
              </div>
            </div>

            <Field label={<>Display name <i className="faint" style={{ fontStyle: 'normal' }}>required</i></>}>
              <input
                type="text" required autoFocus value={name} maxLength={80} className="input"
                onChange={(e) => setName(e.target.value)} placeholder="e.g. Alex Chen"
              />
            </Field>

            <Field label={<>Role / title <i className="faint" style={{ fontStyle: 'normal' }}>optional</i></>}>
              <input
                type="text" value={title} maxLength={120} className="input"
                onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Product Manager"
              />
            </Field>

            <Field label={<>About you <i className="faint" style={{ fontStyle: 'normal' }}>optional</i></>}>
              <textarea
                className="textarea" value={bio} maxLength={300} rows={4}
                style={{ width: '100%', minHeight: 96, resize: 'vertical' }}
                onChange={(e) => setBio(e.target.value)}
                placeholder="A short line about what you do — shown on your profile."
              />
            </Field>

            <div>
              <span className="eyebrow" style={{ display: 'block', marginBottom: 8 }}>
                Choose your avatar <i className="faint" style={{ fontStyle: 'normal' }}>required</i>
              </span>
              <div className="card card--pad">
                <div className="idg-scroll" style={{ maxHeight: 220, overflowY: 'auto' }}>
                  <IdentityGrid kind="avatar" value={avatar} seed={seed} onSelect={setAvatar} tile={46} label="Pick a character" />
                </div>
              </div>
            </div>

            {error && (
              <div style={{ padding: '10px 12px', borderRadius: 'var(--r)', background: 'var(--danger-weak)', color: 'var(--danger)', fontSize: 'var(--t-sm)' }}>
                {error}
              </div>
            )}

            <Button
              type="submit" variant="accent" size="lg" pill
              style={{ width: '100%', justifyContent: 'center', marginTop: 4 }}
              disabled={!valid || busy}
              iconRight={!busy ? 'arrowR' : undefined}
            >
              {busy ? 'Saving…' : 'Continue'}
            </Button>
          </form>

          <div className="faint" style={{ fontSize: 'var(--t-sm)', marginTop: 20, textAlign: 'center' }}>
            <button type="button" className="bracket" style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer' }} onClick={onLogout}>Sign out</button>
          </div>
        </div>
      </main>
    </div>
  );
}
