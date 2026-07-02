'use client';
// /atmos-lab/integrations — ungated preview of the re-skinned Integrations screen so it
// can be eyeballed against the app3 reference without signing in. Renders the REAL
// IntegrationsPage inside an AtmosProvider (for the atmos overlays/modals/menus).
// NOTE: the catalog/detail data comes from authed API calls (getCatalog / getIntegrations),
// which will be empty/unauthorized in this ungated route — so the catalog shows its
// skeleton/empty state and the brain tab shows its hero. The layout, header, cards,
// tabs, KPIs, rails and overlay chrome all render for visual review.
import React from 'react';
import { AtmosProvider } from '../../../components/atmos-ui';
import IntegrationsPage from '../../../components/IntegrationsPage';

export default function IntegrationsPreview() {
  const [theme, setTheme] = React.useState('light');
  return (
    <AtmosProvider>
      <div style={{ height: '100vh', overflow: 'hidden', background: 'var(--ground)' }}>
        <IntegrationsPage theme={theme} onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))} />
      </div>
    </AtmosProvider>
  );
}
