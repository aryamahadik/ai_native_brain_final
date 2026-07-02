'use client';
// /atmos-lab/pages — ungated preview of the re-skinned Pages section so it can be
// eyeballed against the app3 reference without signing in. Renders the REAL PagesPage
// inside an AtmosProvider (so any atmos overlays have their host). PagesPage fetches
// live pages via the API — ungated that returns 401 and the component degrades to its
// error/empty/blank state, which is enough to review the re-skinned chrome (rail
// header, search, filter, new-menu, context menu, blank state) + the shell layout.
import React from 'react';
import { AtmosProvider } from '../../../components/atmos-ui';
import PagesPage from '../../../components/pages/PagesPage';

export default function PagesPreview() {
  return (
    <AtmosProvider>
      <div style={{ height: '100vh', overflow: 'hidden', background: 'var(--ground)' }}>
        <PagesPage onNavigate={() => {}} />
      </div>
    </AtmosProvider>
  );
}
