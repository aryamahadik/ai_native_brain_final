'use client';
// /atmos-lab/products — ungated preview of the re-skinned Products screen so it can be
// eyeballed against the app3 reference without signing in. Renders the REAL ProductsPage
// inside an AtmosProvider (for any atmos overlays). NOTE: ProductsPage loads its data from
// the real /api/products, /api/initiatives and /api/team endpoints — ungated it will show
// the skeleton then the (empty / error) states, but the full catalog + detail + settings
// chrome renders. The section carries its own layout shell, so no additional props are
// required beyond the theme handles.
import React, { useState } from 'react';
import { AtmosProvider } from '../../../components/atmos-ui';
import ProductsPage from '../../../components/products/ProductsPage';

export default function ProductsPreview() {
  const [theme, setTheme] = useState('light');
  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    if (typeof document !== 'undefined') document.documentElement.setAttribute('data-theme', next);
  };
  return (
    <AtmosProvider>
      <div style={{ height: '100vh', overflow: 'hidden', background: 'var(--ground)', display: 'flex' }}>
        <ProductsPage
          workspaceId="lab"
          workspaceName="Atmos Lab"
          theme={theme}
          onToggleTheme={toggleTheme}
          onNavigate={() => {}}
          onOpenInitiative={() => {}}
        />
      </div>
    </AtmosProvider>
  );
}
