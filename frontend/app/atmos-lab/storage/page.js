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
  /* Mounted inside the REAL shell chrome (.app > .main > .view). Storage is an ordinary
     one-column page now, and the scroll behaviour it had to be fixed for is a property of
     that chrome (.main is the scrollport) — previewing it bare would hide exactly the thing
     worth looking at. */
  return (
    <AtmosProvider>
      <div className="app atmos-app" data-route="storage" data-collapsed="0">
        <main className="main">
          <div className="topbar"><div className="crumb">Storage</div><div className="topbar__slot" id="atmos-topbar-slot" /></div>
          <div className="view">
            <StoragePage onNavigate={() => {}} openFileId={null} onConsumeOpen={() => {}} />
          </div>
        </main>
      </div>
    </AtmosProvider>
  );
}
