'use client';

import { useState } from 'react';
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
    <div >
      {/* ── LEFT: dark brand rail with the boxy stepper ───────────────────── */}
      <aside  aria-hidden="true">
        <div  />
        <div >
          <span >Atmosphor</span>
          <span >Setup</span>
        </div>
        <div >
          <p >[ your profile ]</p>
          <h2 >Put a face<br />to your name.</h2>
          <ol >
            <li >
              <span ><></></span>
              <span ><b>Account</b><em>Signed in</em></span>
            </li>
            <li >
              <span >2</span>
              <span ><b>Your profile</b><em>Name &amp; avatar</em></span>
            </li>
            <li >
              <span >3</span>
              <span ><b>Workspace</b><em>Create or join</em></span>
            </li>
          </ol>
        </div>
        <div >
          <span>Seen by teammates</span><span  />
          <span>Change anytime</span>
        </div>
      </aside>

      {/* ── RIGHT: the profile form column ─────────────────────────────────── */}
      <main >
        <div >
          <div ><AtmosphorLogo height={28} /></div>

          <header >
            <span >Your profile</span>
            <h1 >Set up your profile</h1>
            <p >
              {user?.name ? `Almost there, ${user.name.split(' ')[0]}. ` : ''}
              A few details so teammates recognise you across chat, comments and calendar. You can change them anytime.
            </p>
          </header>

          <form  onSubmit={submit}>
            {/* live preview header */}
            <div >
              <span ><Avatar id={avatar} seed={seed} size={60} /></span>
              <div >
                <span >{name.trim() || 'Your name'}</span>
                <span >{title.trim() || user?.email || 'Add a role below'}</span>
              </div>
            </div>

            <label >
              <span>Display name <i >required</i></span>
              <input type="text" required autoFocus value={name} maxLength={80}
                     onChange={(e) => setName(e.target.value)} placeholder="e.g. Alex Chen" />
            </label>

            <label >
              <span>Role / title <i >optional</i></span>
              <input type="text" value={title} maxLength={120}
                     onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Product Manager" />
            </label>

            <label >
              <span>About you <i >optional</i></span>
              <textarea  value={bio} maxLength={300} rows={2}
                        onChange={(e) => setBio(e.target.value)}
                        placeholder="A short line about what you do — shown on your profile." />
            </label>

            <div >
              <span>Choose your avatar <i >required</i></span>
              <div >
                <IdentityGrid kind="avatar" value={avatar} seed={seed} onSelect={setAvatar} tile={46} label="Pick a character" />
              </div>
            </div>

            {error && <div >{error}</div>}

            <button type="submit"  disabled={!valid || busy}>
              <span >{busy ? 'Saving…' : 'Continue'}</span>
              {!busy && (
                <></>
              )}
            </button>
          </form>

          <div >
            <button type="button"  onClick={onLogout}>Sign out</button>
          </div>
        </div>
      </main>
    </div>
  );
}
