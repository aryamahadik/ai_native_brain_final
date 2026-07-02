'use client';
// /atmos-lab/calendar — ungated preview of the re-skinned Calendar screen so it can be
// eyeballed against the app3 reference without signing in. Renders the REAL CalendarPage
// inside an AtmosProvider (for the atmos overlays: Select menus, etc.). Live data calls
// (listEvents / members / initiatives) fail closed under the auth gate → the component
// renders its empty calendar shell (header · sidebar · mini-month · grid), which is enough
// to review the re-skin. NotifyHost is not mounted here, so toasts are no-ops — fine.
import React from 'react';
import { AtmosProvider } from '../../../components/atmos-ui';
import CalendarPage from '../../../components/calendar/CalendarPage';

export default function CalendarPreview() {
  return (
    <AtmosProvider>
      <div style={{ height: '100vh', overflow: 'hidden', background: 'var(--ground)' }}>
        <CalendarPage />
      </div>
    </AtmosProvider>
  );
}
