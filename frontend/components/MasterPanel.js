'use client';

import './MasterPanel.css';
import { AtmosphorMark } from './AtmosphorLogo';

const ICONS = {
  chat: (
    <svg width="19" height="19" viewBox="0 0 20 20" fill="none">
      <path d="M4 4.5h12a1.5 1.5 0 0 1 1.5 1.5v7A1.5 1.5 0 0 1 16 14.5H8.5L5 17.5V14.5H4A1.5 1.5 0 0 1 2.5 13V6A1.5 1.5 0 0 1 4 4.5z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  ),
  integrations: (
    <svg width="19" height="19" viewBox="0 0 20 20" fill="none">
      <rect x="3" y="3" width="6" height="6" rx="1.6" stroke="currentColor" strokeWidth="1.5" />
      <rect x="11" y="3" width="6" height="6" rx="1.6" stroke="currentColor" strokeWidth="1.5" />
      <rect x="3" y="11" width="6" height="6" rx="1.6" stroke="currentColor" strokeWidth="1.5" />
      <rect x="11" y="11" width="6" height="6" rx="1.6" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  ),
  review: (
    <svg width="19" height="19" viewBox="0 0 20 20" fill="none">
      <rect x="4" y="4" width="12" height="13" rx="2" stroke="currentColor" strokeWidth="1.5" />
      <path d="M7.5 3.5h5v2h-5z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M7.5 10.5l2 2 3.5-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
  graph: (
    <svg width="19" height="19" viewBox="0 0 20 20" fill="none">
      <circle cx="5" cy="5" r="2" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="15" cy="7" r="2" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="8" cy="15" r="2.2" stroke="currentColor" strokeWidth="1.5" />
      <path d="M6.6 6.4l4.8 1M13.6 8.6l-4.2 4.6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  ),
};

const SECTIONS = [
  { id: 'chat', label: 'Chat' },
  { id: 'integrations', label: 'Integrations' },
  { id: 'review', label: 'Review' },
  { id: 'graph', label: 'Graph' },
];

export default function MasterPanel({ activeSection, onSectionChange, reviewCount = 0 }) {
  return (
    <nav className="master-panel" aria-label="Primary">
      <div className="master-panel-brand" title="Atmosphor">
        <AtmosphorMark size={24} />
      </div>
      <div className="master-panel-divider" />
      <div className="master-panel-nav">
        {SECTIONS.map((section, i) => {
          const active = activeSection === section.id;
          return (
            <button
              key={section.id}
              className={`master-nav-item${active ? ' master-nav-item--active' : ''}`}
              style={{ animationDelay: `${60 + i * 55}ms` }}
              aria-current={active ? 'page' : undefined}
              onClick={() => onSectionChange(section.id)}
            >
              <span className="master-nav-icon">
                {ICONS[section.id]}
                {section.id === 'review' && reviewCount > 0 && (
                  <span className="master-nav-badge">{reviewCount > 99 ? '99+' : reviewCount}</span>
                )}
              </span>
              <span className="master-nav-label">{section.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
