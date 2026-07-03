'use client';

import { AtmosphorLogo } from '../AtmosphorLogo';
import { WorkspaceLogo } from '@/lib/workspaceLogos';
import { Button, Icon, EmptyState } from '@/components/atmos-ui';

// The workspace PICKER — shown after login and after deleting a workspace. The user opens one of their
// existing workspaces, or clicks "Create or join" to reveal the Onboarding create/join form. (Onboarding
// is the FORM; this is the chooser.) Reuses the Onboarding shell/rail/card chrome for a consistent look.
export default function WorkspaceSelect({ user, workspaces = [], onEnter, onCreate, onLogout }) {
  return (
    <div className="row" style={{ minHeight: '100vh', alignItems: 'stretch' }}>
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
          <span className="eyebrow" style={{ color: 'var(--on-panel-2)' }}>Workspaces</span>
        </div>
        <div>
          <div className="eyebrow eyebrow--accent" style={{ marginBottom: 14 }}>WELCOME BACK</div>
          <h2 style={{ fontSize: 30, color: 'var(--on-panel)', letterSpacing: '-.03em', fontWeight: 500 }}>
            Pick up<br />where you left off.
          </h2>
        </div>
        <div className="row gap2 mono" style={{ fontSize: 'var(--t-2xs)', color: 'var(--on-panel-2)' }}>
          <span>Isolated data</span><span className="dot" style={{ background: 'rgba(255,255,255,.3)' }} />
          <span>Switch anytime</span>
        </div>
      </aside>

      <main className="row center" style={{ flex: 1, background: 'var(--bg)', padding: '40px 24px' }}>
        <div style={{ width: 420 }}>
          <div style={{ marginBottom: 28 }}><AtmosphorLogo height={24} /></div>

          <header style={{ marginBottom: 22 }}>
            <div className="eyebrow eyebrow--accent" style={{ marginBottom: 8 }}>Your workspaces</div>
            <h1 style={{ fontSize: 24, marginBottom: 6 }}>Choose a workspace</h1>
            <p className="faint" style={{ fontSize: 'var(--t-sm)' }}>
              {user?.name ? `Welcome, ${user.name}. ` : ''}
              Open one of your workspaces, or create / join a new one.
            </p>
          </header>

          <div className="col gap2" style={{ marginBottom: 16 }}>
            {workspaces.map((w) => (
              <button
                key={w.id} type="button"
                className="row gap3"
                style={{ width: '100%', textAlign: 'left', padding: '12px 14px', border: '1px solid var(--border)', borderRadius: 'var(--r)', background: 'var(--over)', cursor: 'pointer', transition: 'border-color var(--d1), background var(--d1)' }}
                onClick={() => onEnter?.(w.id)}
              >
                <span style={{ flex: 'none' }}>
                  <WorkspaceLogo id={w.logo} seed={w.slug || w.name} size={42} rounded={false} />
                </span>
                <span className="col grow" style={{ gap: 3, minWidth: 0 }}>
                  <span className="strong" style={{ fontSize: 'var(--t-body)' }}>{w.name}</span>
                  <span className="row gap2">
                    <span className="chip chip--mono" style={{ padding: '2px 7px' }}>{w.role || 'member'}</span>
                    <span className="faint mono" style={{ fontSize: 'var(--t-2xs)' }}>{w.tag || 'created'}</span>
                  </span>
                </span>
                <Icon name="chevRight" size={16} style={{ color: 'var(--text-3)', flex: 'none' }} />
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

          <div className="faint" style={{ fontSize: 'var(--t-sm)', marginTop: 20, textAlign: 'center' }}>
            <button type="button" className="bracket" style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer' }} onClick={onLogout}>Sign out</button>
          </div>
        </div>
      </main>
    </div>
  );
}
