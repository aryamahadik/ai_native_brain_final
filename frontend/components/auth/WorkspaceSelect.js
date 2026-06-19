'use client';

import './Onboarding.css';
import './WorkspaceSelect.css';
import { AtmosphorLogo } from '../AtmosphorLogo';
import { WorkspaceLogo } from '@/lib/workspaceLogos';

// The workspace PICKER — shown after login and after deleting a workspace. The user opens one of their
// existing workspaces, or clicks "Create or join" to reveal the Onboarding create/join form. (Onboarding
// is the FORM; this is the chooser.) Reuses the Onboarding shell/rail/card chrome for a consistent look.
export default function WorkspaceSelect({ user, workspaces = [], onEnter, onCreate, onLogout }) {
  return (
    <div className="onb-shell">
      <aside className="onb-rail" aria-hidden="true">
        <div className="onb-rail-grid" />
        <div className="onb-rail-top">
          <span className="onb-rail-wordmark">Atmosphor</span>
          <span className="onb-rail-tag">Workspaces</span>
        </div>
        <div className="onb-rail-body">
          <p className="onb-rail-kicker">[ welcome back ]</p>
          <h2 className="onb-rail-head">Pick up<br />where you left off.</h2>
        </div>
        <div className="onb-rail-foot">
          <span>Isolated data</span><span className="onb-rail-foot-sep" />
          <span>Switch anytime</span>
        </div>
      </aside>

      <main className="onb-formcol">
        <div className="onb-card">
          <div className="onb-brand"><AtmosphorLogo height={28} /></div>

          <header className="onb-head">
            <span className="onb-eyebrow">Your workspaces</span>
            <h1 className="onb-title">Choose a workspace</h1>
            <p className="onb-sub">
              {user?.name ? `Welcome, ${user.name}. ` : ''}
              Open one of your workspaces, or create / join a new one.
            </p>
          </header>

          <div className="wsel-list">
            {workspaces.map((w) => (
              <button key={w.id} type="button" className="wsel-item" onClick={() => onEnter?.(w.id)}>
                <span className="wsel-item-art">
                  <WorkspaceLogo id={w.logo} seed={w.slug || w.name} size={42} rounded={false} />
                </span>
                <span className="wsel-item-body">
                  <span className="wsel-item-name">{w.name}</span>
                  <span className="wsel-item-sub">
                    <span className="wsel-item-role">{w.role || 'member'}</span>
                    <span className={`wsel-item-tag wsel-item-tag--${w.tag || 'created'}`}>{w.tag || 'created'}</span>
                  </span>
                </span>
                <svg className="wsel-item-arrow" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
                  <use href="#i-arrow-right" />
                </svg>
              </button>
            ))}
            {workspaces.length === 0 && (
              <div className="wsel-empty">You don’t have any workspaces yet.</div>
            )}
          </div>

          <button type="button" className="wsel-create" onClick={onCreate}>
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><use href="#i-plus" /></svg>
            <span>Create or join a workspace</span>
          </button>

          <div className="onb-foot">
            <button type="button" className="onb-link" onClick={onLogout}>Sign out</button>
          </div>
        </div>
      </main>
    </div>
  );
}
