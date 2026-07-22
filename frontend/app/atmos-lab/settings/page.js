'use client';
// /atmos-lab/settings — ungated preview of the re-skinned Settings screen so it can be
// eyeballed against the app3 reference without signing in. Renders the REAL SettingsPage
// with a mock session inside an AtmosProvider (for atmos overlays). The workspace/team/
// invitations/billing panes call the backend on mount and fall back to empty states
// without a session — Profile / Appearance render fully from the mock prop.
import React, { useState } from 'react';
import { AtmosProvider } from '../../../components/atmos-ui';
import SettingsPage from '../../../components/settings/SettingsPage';

const MOCK_SESSION = {
  user: {
    name: 'Alberto Ruiz',
    email: 'alberto@acme.co',
    email_verified: true,
    avatar: 'a7',
    created_at: '2024-03-11T09:00:00Z',
  },
  active_workspace_id: 'ws_acme',
  seat_type: 'chat',
  billing: { enabled: false },
  workspaces: [
    { id: 'ws_acme', name: 'Acme Capital · Diligence', slug: 'acme-diligence', logo: 'w4', role: 'owner', tag: 'created' },
    { id: 'ws_lab', name: 'Product Lab', slug: 'product-lab', logo: 'w12', role: 'engineer', tag: 'joined' },
  ],
};

export default function SettingsPreview() {
  const [theme, setTheme] = useState('dark');
  return (
    <AtmosProvider>
      <div className="app atmos-app app--settings" data-route="settings">
        <SettingsPage
          /* `standalone` is what AppShell passes, so the preview must too — without it this
             renders the SubnavShell fallback, i.e. a layout the app never actually shows. */
          standalone
          session={MOCK_SESSION}
          initialCategory="profile"
          theme={theme}
          setTheme={setTheme}
          applyPayload={() => {}}
          onLogout={() => {}}
          onSwitchWorkspace={() => {}}
          onAddWorkspace={() => {}}
          onDeleteWorkspace={() => {}}
          onLeaveWorkspace={() => {}}
          onNavigate={() => {}}
        />
      </div>
    </AtmosProvider>
  );
}
