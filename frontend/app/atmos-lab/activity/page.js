'use client';
// /atmos-lab/activity — ungated preview of the re-skinned Activity log screen so it can be
// eyeballed against the app3 reference without signing in. Renders the REAL ActivityLog
// inside an AtmosProvider (for any atmos overlays). The activity feed loads from
// /api/activity — when unauthenticated the endpoint returns empty/errors and the screen
// shows its empty/error state, which is enough to verify the re-skin's layout + styling.
import React from 'react';
import { AtmosProvider } from '../../../components/atmos-ui';
import ActivityLog from '../../../components/activity/ActivityLog';

export default function ActivityPreview() {
  return (
    <AtmosProvider>
      <div style={{ height: '100vh', overflow: 'hidden', background: 'var(--ground)' }}>
        <ActivityLog />
      </div>
    </AtmosProvider>
  );
}
