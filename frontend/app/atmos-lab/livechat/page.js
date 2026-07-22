'use client';
// /atmos-lab/livechat — ungated preview of the Live chat screen, mounted inside the REAL shell
// chrome (.app > .main > .view) so the layout it is judged on is the layout the app ships.
// LiveChatPage bootstraps from the authed /api/livechat/* backend, so ungated it resolves to the
// "Chat unavailable" state; the CDP driver in the scratchpad injects `mock-livechat.js` (stubbed
// fetch + WebSocket) to render the populated three-column layout for visual review.
import React from 'react';
import { AtmosProvider } from '../../../components/atmos-ui';
import LiveChatPage from '../../../components/livechat/LiveChatPage';

export default function LiveChatPreview() {
  return (
    <AtmosProvider>
      <div className="app atmos-app" data-route="livechat" data-collapsed="0">
        <main className="main">
          <div className="topbar"><div className="crumb">Live chat</div><div className="topbar__slot" id="atmos-topbar-slot" /></div>
          <div className="view">
            <LiveChatPage user={{ name: 'Preview User' }} workspaceName="Acme Capital · Diligence" />
          </div>
        </main>
      </div>
    </AtmosProvider>
  );
}
