'use client';

import { useState, useEffect } from 'react';
import './App.css';
import MasterPanel from '@/components/MasterPanel';
import IntegrationsPage from '@/components/IntegrationsPage';
import GraphPage from '@/components/GraphPage';
import ChatWorkspace from '@/components/chat/ChatWorkspace';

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

  if (activeSection === 'integrations') {
    return (
      <div className={`app${sidebarCollapsed ? ' sidebar-collapsed' : ''}`}>
        <MasterPanel activeSection={activeSection} onSectionChange={setActiveSection} reviewCount={3} />
        <IntegrationsPage theme={theme} onToggleTheme={toggleTheme} />
      </div>
    );
  }
  if (activeSection === 'graph') {
    return (
      <div className={`app${sidebarCollapsed ? ' sidebar-collapsed' : ''}`}>
        <MasterPanel activeSection={activeSection} onSectionChange={setActiveSection} reviewCount={3} />
        <GraphPage />
      </div>
    );
  }
  if (activeSection === 'review') {
    return (
      <div className={`app${sidebarCollapsed ? ' sidebar-collapsed' : ''}`}>
        <MasterPanel activeSection={activeSection} onSectionChange={setActiveSection} reviewCount={3} />
        <div className="placeholder-page">
          <h2>Review</h2>
          <p>Coming soon — this section isn&apos;t built yet.</p>
        </div>
      </div>
    );
  }

  // ── Chat ──
  return (
    <div className="app">
      <MasterPanel activeSection={activeSection} onSectionChange={setActiveSection} reviewCount={3} />
      <ChatWorkspace theme={theme} onToggleTheme={toggleTheme} />
    </div>
  );
}
