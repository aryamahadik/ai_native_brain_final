'use client';
// /atmos-lab/storage — ungated preview of the re-skinned Storage screen so it can be
// eyeballed against the atmos design language without signing in. Renders the REAL
// StoragePage inside an AtmosProvider (for the atmos Select/Menu overlays). The
// storageApi calls will 401 without a session — the shell, rail, toolbar, empty
// state, and all atmos chrome still render, which is what this preview verifies.
import React from 'react';
import { AtmosProvider } from '../../../components/atmos-ui';
import StoragePage from '../../../components/storage/StoragePage';

export default function StoragePreview() {
  return (
    <AtmosProvider>
      <div style={{ height: '100vh', overflow: 'hidden', background: 'var(--ground)' }}>
        <StoragePage onNavigate={() => {}} openFileId={null} onConsumeOpen={() => {}} />
      </div>
    </AtmosProvider>
  );
}
