'use client';

import { useState, useEffect, useCallback } from 'react';
import '@/lib/apiFetch';   // patch fetch to send the session cookie to the API (side-effect import)
import './App.css';
import MasterPanel, { NAV_LABELS } from '@/components/MasterPanel';
import TopBar from '@/components/TopBar';
import IntegrationsPage from '@/components/IntegrationsPage';
import GraphPage from '@/components/GraphPage';
import ChatWorkspace from '@/components/chat/ChatWorkspace';
import SourcesPage from '@/components/SourcesPage';
import TeamPage from '@/components/team/TeamPage';
import ActivityLog from '@/components/activity/ActivityLog';
import ProductsPage from '@/components/products/ProductsPage';
import DataPage from '@/components/data/DataPage';
import SettingsPage from '@/components/settings/SettingsPage';
import AuthFlow from '@/components/auth/AuthFlow';
import Onboarding from '@/components/auth/Onboarding';
import AccountModal from '@/components/auth/AccountModal';
import authApi from '@/lib/authApi';
import workspaceApi from '@/lib/workspaceApi';

// App root. Gates the whole product behind auth + onboarding:
//   not signed in            → <AuthFlow>
//   signed in, no workspace  → <Onboarding> (create or join)
//   signed in + a workspace  → the shell (per-workspace data via the session cookie)
// Every section's data is scoped to the ACTIVE workspace server-side; switching workspaces
// remounts the section (keyed by workspace id) so it re-fetches that workspace's (blank) data.
export default function App() {
  // ── Theme ──
  const [theme, setTheme] = useState('dark');
  useEffect(() => {
    try { setTheme(localStorage.getItem('theme') || 'dark'); } catch { /* ignore */ }
  }, []);
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try { localStorage.setItem('theme', theme); } catch { /* ignore */ }
  }, [theme]);
  const toggleTheme = () => setTheme((t) => (t === 'dark' ? 'light' : 'dark'));

  // ── Auth / session ──
  const [authLoading, setAuthLoading] = useState(true);
  const [session, setSession] = useState(null);     // {user, workspaces, active_workspace_id} | null
  const [showAddWorkspace, setShowAddWorkspace] = useState(false);
  const [showAccount, setShowAccount] = useState(false);

  // Bootstrap: confirm any email-change link, then load the session.
  useEffect(() => {
    (async () => {
      try {
        const params = new URLSearchParams(window.location.search);
        const ect = params.get('email_change_token');
        if (ect) {
          try { await authApi.confirmEmailChange(ect); } catch { /* show via toast later */ }
          try { window.history.replaceState({}, '', window.location.pathname); } catch { /* ignore */ }
        }
      } catch { /* ignore */ }
      try {
        const payload = await authApi.me();
        setSession(payload);   // null when not signed in
      } catch {
        setSession(null);
      } finally {
        setAuthLoading(false);
      }
    })();
  }, []);

  const applyPayload = useCallback((payload) => {
    setSession(payload);
    setShowAddWorkspace(false);
  }, []);

  const onLogout = useCallback(async () => {
    try { await authApi.logout(); } catch { /* ignore */ }
    setSession(null);
    setShowAddWorkspace(false);
    setActiveSection('chat');
  }, []);

  const onSwitchWorkspace = useCallback(async (id) => {
    if (id === session?.active_workspace_id) return;
    try { applyPayload(await workspaceApi.switch(id)); } catch (e) { console.error('switch failed', e); }
  }, [session, applyPayload]);

  const onDeleteWorkspace = useCallback(async (id) => {
    try { applyPayload(await workspaceApi.remove(id)); } catch (e) { console.error('delete failed', e); }
  }, [applyPayload]);

  // ── Shell section state ──
  const [activeSection, setActiveSection] = useState('chat');
  const [settingsCategory, setSettingsCategory] = useState('profile');
  const [sidebarCollapsed] = useState(false);

  // Open Settings on a specific pane (used by the sidebar account button).
  const openSettings = useCallback((category) => {
    setSettingsCategory(category || 'profile');
    setActiveSection('settings');
  }, []);

  const workspaces = session?.workspaces || [];
  const activeWorkspaceId = session?.active_workspace_id || null;
  const activeWorkspace = workspaces.find((w) => w.id === activeWorkspaceId) || null;

  const shell = (content) => (
    <div className={`app${sidebarCollapsed ? ' sidebar-collapsed' : ''}`}>
      <MasterPanel
        activeSection={activeSection}
        onSectionChange={setActiveSection}
        reviewCount={3}
        workspaces={workspaces}
        activeWorkspaceId={activeWorkspaceId}
        user={session?.user}
        onSwitchWorkspace={onSwitchWorkspace}
        onAddWorkspace={() => setShowAddWorkspace(true)}
        onDeleteWorkspace={onDeleteWorkspace}
        onLogout={onLogout}
        onOpenAccount={() => openSettings('profile')}
      />
      <div className="app-content">
        <TopBar />
        {/* keyed by workspace so a switch remounts the section → it re-fetches that workspace's data */}
        <div className="app-section" key={activeWorkspaceId || 'none'} style={{ display: 'contents' }}>
          {content}
        </div>
      </div>
    </div>
  );

  // ── Gate ──
  if (authLoading) {
    return <div className="auth-boot" aria-busy="true" />;
  }
  if (!session || !session.user) {
    return <AuthFlow onAuthed={applyPayload} />;
  }
  if (!activeWorkspaceId) {
    return <Onboarding user={session.user} onDone={applyPayload} onLogout={onLogout} />;
  }

  // Add-a-workspace overlay (from the switcher) while already inside a workspace.
  const addOverlay = showAddWorkspace ? (
    <Onboarding
      user={session.user}
      onDone={applyPayload}
      canCancel
      onCancel={() => setShowAddWorkspace(false)}
    />
  ) : null;

  // ── Built pages ──
  let content;
  if (activeSection === 'integrations') content = <IntegrationsPage theme={theme} onToggleTheme={toggleTheme} />;
  else if (activeSection === 'graph') content = <GraphPage />;
  else if (activeSection === 'chat') content = <ChatWorkspace theme={theme} onToggleTheme={toggleTheme} user={session.user} />;
  else if (activeSection === 'sources') content = <SourcesPage />;
  else if (activeSection === 'team') content = <TeamPage />;
  else if (activeSection === 'activity') content = <ActivityLog />;
  else if (activeSection === 'products') content = <ProductsPage workspaceId={activeWorkspaceId} />;
  else if (activeSection === 'data') content = <DataPage />;
  else if (activeSection === 'settings' || activeSection === 'billing') content = (
    <SettingsPage
      initialCategory={activeSection === 'billing' ? 'billing' : settingsCategory}
      session={session}
      applyPayload={applyPayload}
      theme={theme}
      setTheme={setTheme}
      onLogout={onLogout}
      onSwitchWorkspace={onSwitchWorkspace}
      onAddWorkspace={() => setShowAddWorkspace(true)}
      onDeleteWorkspace={onDeleteWorkspace}
      onNavigate={setActiveSection}
    />
  );
  else content = (
    <div className="placeholder-page">
      <h2>{NAV_LABELS[activeSection] || 'Coming soon'}</h2>
      <p>Coming soon — this section isn&apos;t built yet.</p>
    </div>
  );

  return (
    <>
      {shell(content)}
      {addOverlay}
      {showAccount && (
        <AccountModal
          user={session.user}
          onClose={() => setShowAccount(false)}
          onLogout={() => { setShowAccount(false); onLogout(); }}
        />
      )}
    </>
  );
}
