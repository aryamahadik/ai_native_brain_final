'use client';
// /atmos-lab/data — ungated preview of the re-skinned Data screen so it can be
// eyeballed against the app3 reference without signing in. Renders the REAL
// DataPage inside an AtmosProvider (native scale, density=1) for atmos overlays
// (the detail Drawer). DataPage fetches from /api/data* — in the lab the fetches
// may 401/empty, so the honest empty state + skeletons show; the full re-skinned
// chrome (subnav rail, phead, filterbar, seg toggle, chips, footer) still renders.
import React from 'react';
import { AtmosProvider } from '../../../components/atmos-ui';
import DataPage from '../../../components/data/DataPage';

export default function DataPreview() {
  return (
    <AtmosProvider density={1}>
      <div style={{ height: '100vh', overflow: 'hidden', background: 'var(--ground)' }}>
        <DataPage />
      </div>
    </AtmosProvider>
  );
}
