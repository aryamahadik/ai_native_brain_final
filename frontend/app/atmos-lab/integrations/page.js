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
      {/* Mounted inside the REAL shell chrome (.app > .main > .view) AND behind a master-panel-
          width spacer. Integrations is a constrained full-height flex column — `.main` and
          `.ig-work` both clip — so a bare mount gives the page unlimited height and hides exactly
          the class of bug (a flex child shrinking under `overflow:hidden`) worth looking for. */}
      <div className="app atmos-app" data-route="integrations" data-collapsed="0">
        <aside className="side" aria-hidden="true" />
        <main className="main">
          <div className="topbar"><div className="crumb">Integrations</div><div className="topbar__slot" id="atmos-topbar-slot" /></div>
          <div className="view">
            <IntegrationsPage theme={theme} onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))} />
          </div>
        </main>
      </div>
    </AtmosProvider>
  );
}
