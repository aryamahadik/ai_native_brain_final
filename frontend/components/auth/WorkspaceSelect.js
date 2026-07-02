'use client';

import { AtmosphorLogo } from '../AtmosphorLogo';
import { WorkspaceLogo } from '@/lib/workspaceLogos';

// The workspace PICKER — shown after login and after deleting a workspace. The user opens one of their
// existing workspaces, or clicks "Create or join" to reveal the Onboarding create/join form. (Onboarding
// is the FORM; this is the chooser.) Reuses the Onboarding shell/rail/card chrome for a consistent look.
export default function WorkspaceSelect({ user, workspaces = [], onEnter, onCreate, onLogout }) {
  return (
    <div >
      <aside  aria-hidden="true">
        <div  />
        <div >
          <span >Atmosphor</span>
          <span >Workspaces</span>
        </div>
        <div >
          <p >[ welcome back ]</p>
          <h2 >Pick up<br />where you left off.</h2>
        </div>
        <div >
          <span>Isolated data</span><span  />
          <span>Switch anytime</span>
        </div>
      </aside>

      <main >
        <div >
          <div ><AtmosphorLogo height={28} /></div>

          <header >
            <span >Your workspaces</span>
            <h1 >Choose a workspace</h1>
            <p >
              {user?.name ? `Welcome, ${user.name}. ` : ''}
              Open one of your workspaces, or create / join a new one.
            </p>
          </header>

          <div >
            {workspaces.map((w) => (
              <button key={w.id} type="button"  onClick={() => onEnter?.(w.id)}>
                <span >
                  <WorkspaceLogo id={w.logo} seed={w.slug || w.name} size={42} rounded={false} />
                </span>
                <span >
                  <span >{w.name}</span>
                  <span >
                    <span >{w.role || 'member'}</span>
                    <span >{w.tag || 'created'}</span>
                  </span>
                </span>
                <></>
              </button>
            ))}
            {workspaces.length === 0 && (
              <div >You don’t have any workspaces yet.</div>
            )}
          </div>

          <button type="button"  onClick={onCreate}>
            <></>
            <span>Create or join a workspace</span>
          </button>

          <div >
            <button type="button"  onClick={onLogout}>Sign out</button>
          </div>
        </div>
      </main>
    </div>
  );
}
