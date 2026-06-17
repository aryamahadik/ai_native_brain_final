'use client';

import { useState, useEffect } from 'react';
import './App.css';
import MasterPanel, { NAV_LABELS } from '@/components/MasterPanel';
import TopBar from '@/components/TopBar';
import IntegrationsPage from '@/components/IntegrationsPage';
import GraphPage from '@/components/GraphPage';
import ChatWorkspace from '@/components/chat/ChatWorkspace';
import SourcesPage from '@/components/SourcesPage';

// The chat section hosts a plain-frontend chat shell (thread panel + chat view) in
// components/chat/. It is UI-only for now. The deep-investigation route is preserved
// end-to-end and ready to wire into it later:
//   • backend  — POST /api/investigate (SSE) + brain/read/ (the RJR engine)
//   • frontend — components/Investigation*, components/viz/*, components/report/*,
//                components/LookupResults, components/Timeline, lib/investigateStream.js,
//                lib/parseCaseFile.js  (all intact)
// To wire answers: drive ChatWorkspace's onSend through lib/investigateStream.js.

export default function App() {
  // ── Theme ──
  const [theme, setTheme] = useState('dark');
  useEffect(() => {
    try { setTheme(localStorage.getItem('theme') || 'dark'); } catch { /* ignore */ }
  }, []);
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try { localStorage.setItem('theme', theme); } catch { /* ignore */ }
  }, [theme]);
  const toggleTheme = () => setTheme((t) => (t === 'dark' ? 'light' : 'dark'));

  // ── Shell ──
  const [activeSection, setActiveSection] = useState('chat');
  const [sidebarCollapsed] = useState(false);

  // Shell: master panel (left, full height) + a content column with the fixed TopBar on top
  // and the active section below it — so the search navbar is present in EVERY section.
  const shell = (content) => (
    <div className={`app${sidebarCollapsed ? ' sidebar-collapsed' : ''}`}>
      <MasterPanel activeSection={activeSection} onSectionChange={setActiveSection} reviewCount={3} />
      <div className="app-content">
        <TopBar />
        {content}
      </div>
    </div>
  );

  // ── Built pages ──
  if (activeSection === 'integrations') return shell(<IntegrationsPage theme={theme} onToggleTheme={toggleTheme} />);
  if (activeSection === 'graph') return shell(<GraphPage />);
  if (activeSection === 'chat') return shell(<ChatWorkspace theme={theme} onToggleTheme={toggleTheme} />);
  if (activeSection === 'sources') return shell(<SourcesPage />);

  // ── Everything else — not built yet ──
  return shell(
    <div className="placeholder-page">
      <h2>{NAV_LABELS[activeSection] || 'Coming soon'}</h2>
      <p>Coming soon — this section isn&apos;t built yet.</p>
    </div>
  );
}
