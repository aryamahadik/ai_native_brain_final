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
  /* Mounted inside the REAL shell chrome (.app > .main > .view). Calendar is a full-height
     workspace whose layout depends on that chrome — most of all now that it renders no
     breadcrumb bar, so the height it claims has to be checked against the actual card. */
  return (
    <AtmosProvider>
      <div className="app atmos-app" data-route="calendar" data-collapsed="0">
        <main className="main">
          <div className="topbar"><div className="crumb">Calendar</div><div className="topbar__slot" id="atmos-topbar-slot" /></div>
          <div className="view">
            <CalendarPage />
          </div>
        </main>
      </div>
    </AtmosProvider>
  );
}
