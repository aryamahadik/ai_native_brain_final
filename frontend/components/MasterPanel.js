'use client';

import { useState, useEffect } from 'react';
import './MasterPanel.css';
import { AtmosphorLogo } from './AtmosphorLogo';

const SECTIONS = [
  { id: 'chat', label: 'Chat', icon: 'i-message' },
  { id: 'integrations', label: 'Integrations', icon: 'i-grid' },
  { id: 'review', label: 'Review', icon: 'i-inbox' },
  { id: 'graph', label: 'Graph', icon: 'i-share' },
];

export default function MasterPanel({ activeSection, onSectionChange, reviewCount = 0 }) {
  const [collapsed, setCollapsed] = useState(false);
  // restore the last choice (client-only, so SSR stays expanded)
  useEffect(() => {
    try { setCollapsed(localStorage.getItem('masterCollapsed') === '1'); } catch { /* ignore */ }
  }, []);
  const toggle = () => setCollapsed((c) => {
    const next = !c;
    try { localStorage.setItem('masterCollapsed', next ? '1' : '0'); } catch { /* ignore */ }
    return next;
  });

  return (
    <nav className={`master-panel${collapsed ? ' master-panel--collapsed' : ''}`} aria-label="Primary">
      {collapsed ? (
        <button
          className="master-expand-btn"
          onClick={toggle}
          aria-label="Expand navigation"
          aria-expanded="false"
          title="Expand"
        >
          <svg className="ic" aria-hidden="true"><use href="#i-chev-right" /></svg>
        </button>
      ) : (
        <>
          <div className="master-panel-brand">
            <span className="master-brand-mark" title="Atmosphor"><AtmosphorLogo height={26} /></span>
          </div>

          <div className="master-panel-nav">
            {SECTIONS.map((section, i) => {
              const active = activeSection === section.id;
              return (
                <button
                  key={section.id}
                  className={`master-nav-item${active ? ' master-nav-item--active' : ''}`}
                  style={{ animationDelay: `${70 + i * 50}ms` }}
                  aria-current={active ? 'page' : undefined}
                  onClick={() => onSectionChange(section.id)}
                >
                  <span className="master-nav-icon">
                    <svg className="ic" aria-hidden="true">
                      <use href={`#${section.icon}`} />
                    </svg>
                  </span>
                  <span className="master-nav-label">{section.label}</span>
                  {section.id === 'review' && reviewCount > 0 && (
                    <span className="master-nav-count">{reviewCount > 99 ? '99+' : reviewCount}</span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="master-panel-foot">
            <button className="master-nav-item master-nav-account" type="button" aria-label="Account" title="Account">
              <span className="master-nav-icon">
                <svg className="ic" aria-hidden="true">
                  <use href="#i-user" />
                </svg>
              </span>
              <span className="master-nav-label">Account</span>
            </button>
            <button
              className="master-collapse-btn"
              onClick={toggle}
              aria-label="Collapse navigation"
              aria-expanded="true"
              title="Collapse sidebar"
            >
              <span className="master-nav-icon">
                <svg className="ic" aria-hidden="true"><use href="#i-chev-left" /></svg>
              </span>
              <span className="master-nav-label">Collapse</span>
            </button>
          </div>
        </>
      )}
    </nav>
  );
}
