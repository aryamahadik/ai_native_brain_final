'use client';

import { useState } from 'react';
import './Onboarding.css';
import { AtmosphorLogo } from '../AtmosphorLogo';
import workspaceApi from '@/lib/workspaceApi';

// Shown right after sign-in when the user has no active workspace. Create a brand-new (blank,
// isolated) workspace, or join an existing one by invite code. On success calls onDone(payload)
// with the refreshed session so the app can enter the workspace.
export default function Onboarding({ user, onDone, onLogout, canCancel = false, onCancel }) {
  const [mode, setMode] = useState('create');   // create | join
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(e) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const payload = mode === 'create'
        ? await workspaceApi.create(name.trim())
        : await workspaceApi.join(code.trim());
      onDone(payload);
    } catch (err) {
      setError(err.message || 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="onb-shell">
      <div className="onb-card">
        <div className="onb-brand"><AtmosphorLogo height={28} /></div>
        <h1 className="onb-title">Set up your workspace</h1>
        <p className="onb-sub">
          {user?.name ? `Welcome, ${user.name}. ` : ''}
          A workspace keeps its own data, isolated from every other. Integrations are shared across all of them.
        </p>

        <div className="onb-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={mode === 'create'}
                  className={`onb-tab${mode === 'create' ? ' onb-tab--active' : ''}`}
                  onClick={() => { setMode('create'); setError(''); }}>
            Create a workspace
          </button>
          <button type="button" role="tab" aria-selected={mode === 'join'}
                  className={`onb-tab${mode === 'join' ? ' onb-tab--active' : ''}`}
                  onClick={() => { setMode('join'); setError(''); }}>
            Join with a code
          </button>
        </div>

        <form className="onb-body" onSubmit={submit}>
          {mode === 'create' ? (
            <label className="onb-field">
              <span>Workspace name</span>
              <input type="text" required autoFocus value={name}
                     onChange={(e) => setName(e.target.value)} placeholder="e.g. Jiffy Shirts" />
              <em className="onb-hint">We’ll create a fresh, empty workspace and tag it <b>created</b>.</em>
            </label>
          ) : (
            <label className="onb-field">
              <span>Invite code</span>
              <input type="text" required autoFocus value={code}
                     onChange={(e) => setCode(e.target.value)} placeholder="Paste the invite code" />
              <em className="onb-hint">You’ll join the existing workspace, tagged <b>joined</b>.</em>
            </label>
          )}

          {error && <div className="onb-msg onb-msg--err">{error}</div>}

          <button type="submit" className="onb-submit" disabled={busy}>
            {busy ? 'Working…' : mode === 'create' ? 'Create workspace' : 'Join workspace'}
          </button>
        </form>

        <div className="onb-foot">
          {canCancel
            ? <button type="button" className="onb-link" onClick={onCancel}>Cancel</button>
            : <button type="button" className="onb-link" onClick={onLogout}>Sign out</button>}
        </div>
      </div>
    </div>
  );
}
