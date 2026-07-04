'use client';

import { AtmosphorLogo } from '../AtmosphorLogo';
import AuthScene from './AuthScene';
import { WorkspaceLogo } from '@/lib/workspaceLogos';
import { Button, Icon, EmptyState } from '@/components/atmos-ui';
import './auth.css';

// The workspace PICKER — shown after login and after deleting a workspace. The user opens one of their
// existing workspaces, or clicks "Create or join" to reveal the Onboarding create/join form. Shares the
// same cinematic-landscape shell as AuthFlow / Onboarding for one cohesive pre-app experience.
export default function WorkspaceSelect({ user, workspaces = [], onEnter, onCreate, onLogout }) {
  return (
    <div className="auth-wrap">
      {/* ── LEFT: landscape brand panel ── */}
      <aside className="auth-brand" aria-hidden="true">
        <AuthScene />
        <div className="auth-brand__inner">
          <div className="auth-brand__logo">
            <span className="amark" role="img" aria-label="Atmosphor" />
          </div>
          <div>
            <div className="auth-brand__eyebrow">WELCOME BACK</div>
            <h2 className="auth-brand__title">Pick up<br /><em>where you left off.</em></h2>
          </div>
          <div className="auth-brand__foot">
            <span>Isolated data</span><span className="dot" /><span>Switch anytime</span>
          </div>
        </div>
      </aside>

      {/* ── RIGHT: the chooser ── */}
      <main className="auth-form-col">
        <div className="auth-card" style={{ maxWidth: 424 }}>
          <div style={{ marginBottom: 30 }}><AtmosphorLogo height={26} /></div>

          <header style={{ marginBottom: 22 }}>
            <div className="eyebrow eyebrow--accent" style={{ marginBottom: 8 }}>Your workspaces</div>
            <h1 style={{ fontSize: 27, marginBottom: 7, letterSpacing: '-.02em' }}>Choose a workspace</h1>
            <p className="faint" style={{ fontSize: 'var(--t-sm)' }}>
              {user?.name ? `Welcome, ${user.name}. ` : ''}
              Open one of your workspaces, or create / join a new one.
            </p>
          </header>

          <div className="wpick" style={{ marginBottom: 16 }}>
            {workspaces.map((w) => (
              <button key={w.id} type="button" className="wpick__row" onClick={() => onEnter?.(w.id)}>
                <span className="wpick__tile" aria-hidden="true">
                  <WorkspaceLogo id={w.logo} seed={w.slug || w.name} size={46} rounded={false} />
                </span>
                <span className="col grow" style={{ gap: 4, minWidth: 0 }}>
                  <span className="strong" style={{ fontSize: 'var(--t-body)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{w.name}</span>
                  <span className="row gap2" style={{ alignItems: 'center' }}>
                    <span className="chip chip--mono" style={{ padding: '2px 7px' }}>{w.role || 'member'}</span>
                    <span className="wpick__tag">{w.tag || 'created'}</span>
                  </span>
                </span>
                <Icon name="chevRight" size={17} className="wpick__go" />
              </button>
            ))}
            {workspaces.length === 0 && (
              <EmptyState icon="grid" title="No workspaces yet">
                You don’t have any workspaces yet.
              </EmptyState>
            )}
          </div>

          <Button
            variant="default" size="lg" pill icon="plus"
            style={{ width: '100%', justifyContent: 'center' }}
            onClick={onCreate}
          >
            Create or join a workspace
          </Button>

          <div style={{ display: 'flex', justifyContent: 'center', marginTop: 22 }}>
            <button type="button" className="auth-btn2" onClick={onLogout}>
              <Icon name="share" size={14} /> Sign out
            </button>
          </div>
        </div>
      </main>
    </div>
  );
}
