'use client';
// /atmos-lab/livechat — ungated preview of the re-skinned Live chat screen so it can be
// eyeballed against the app3 Slack reference without signing in. Renders the REAL
// LiveChatPage inside an AtmosProvider (for the atmos overlays: Menu/Modal/PersonCard).
// NOTE: LiveChatPage bootstraps from the authed /api/livechat/* backend, so ungated it
// resolves to the atmos EmptyState "Chat unavailable" state — which still exercises the
// atmos scope + states. The full three-column Slack layout renders for an authed session.
import React from 'react';
import { AtmosProvider } from '../../../components/atmos-ui';
import LiveChatPage from '../../../components/livechat/LiveChatPage';

export default function LiveChatPreview() {
  return (
    <AtmosProvider>
      <div style={{ height: '100vh', overflow: 'hidden', background: 'var(--ground)' }}>
        <LiveChatPage user={{ name: 'Preview User' }} workspaceName="Atmos Preview" />
      </div>
    </AtmosProvider>
  );
}
