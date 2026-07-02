'use client';
// /atmos-lab/team — ungated preview of the re-skinned Team screen so it can be
// eyeballed against the app3 reference without signing in. Renders the REAL
// TeamPage inside an AtmosProvider. TeamPage fetches from teamApi (auth-gated) —
// ungated it will surface its own loading/skeleton/error state, which is enough
// to eyeball the header, tabs, band, invite, and matrix chrome.
import React from 'react';
import { AtmosProvider } from '../../../components/atmos-ui';
import TeamPage from '../../../components/team/TeamPage';

export default function TeamPreview() {
  return (
    <AtmosProvider>
      <div style={{ height: '100vh', overflow: 'hidden', background: 'var(--ground)' }}>
        <TeamPage onUpgrade={() => {}} />
      </div>
    </AtmosProvider>
  );
}
