'use client';
// /atmos-lab/reports — ungated preview of the re-skinned Reports screen so it can be
// eyeballed against the app3 reference without signing in. Renders the REAL
// ReportsPage (mock REPORTS data) inside an AtmosProvider (for any atmos overlays).
import React from 'react';
import { AtmosProvider } from '../../../components/atmos-ui';
import ReportsPage from '../../../components/reports/ReportsPage';

export default function ReportsPreview() {
  return (
    <AtmosProvider>
      <div style={{ height: '100vh', overflow: 'hidden', background: 'var(--ground)' }}>
        <ReportsPage />
      </div>
    </AtmosProvider>
  );
}
