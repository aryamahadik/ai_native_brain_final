'use client';
// /atmos-lab/help — ungated preview of the Help & docs screen so it can be eyeballed
// against the app3 reference without signing in. Renders the REAL HelpPage inside an
// AtmosProvider (for any atmos overlays / toasts). Mirrors the reports preview route.
import React from 'react';
import { AtmosProvider } from '../../../components/atmos-ui';
import HelpPage from '../../../components/help/HelpPage';

export default function HelpPreview() {
  return (
    <AtmosProvider>
      <div style={{ height: '100vh', overflow: 'hidden', background: 'var(--ground)' }}>
        <HelpPage />
      </div>
    </AtmosProvider>
  );
}
