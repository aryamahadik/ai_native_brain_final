'use client';
// /atmos-lab/chat — ungated preview of the re-skinned Chat section so it can be eyeballed against
// the app3 reference without signing in. Renders the REAL ChatWorkspace inside an AtmosProvider (for
// atmos overlays/toasts). It boots to the empty "Ask Atmosphor" home state (the greeting + composer +
// starter cards) — the thread-list fetch degrades gracefully when the backend is unreachable, so the
// premium home screen renders regardless. `theme` is a plain string prop (no live theme toggle wiring
// needed for the preview).
import React, { useState } from 'react';
import { AtmosProvider } from '../../../components/atmos-ui';
import ChatWorkspace from '../../../components/chat/ChatWorkspace';

export default function ChatPreview() {
  const [theme, setTheme] = useState('light');
  return (
    <AtmosProvider>
      <div style={{ height: '100vh', overflow: 'hidden', background: 'var(--ground)' }}>
        <ChatWorkspace
          theme={theme}
          onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
          user={{ name: 'Arya' }}
          onNavigate={() => {}}
        />
      </div>
    </AtmosProvider>
  );
}
