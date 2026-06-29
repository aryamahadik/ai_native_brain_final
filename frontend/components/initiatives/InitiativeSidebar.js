'use client';

/*
  InitiativeSidebar — design-system left nav for the initiative detail workspace.
  Matches the Atmosphor Design System reference: fixed left rail, monospace section labels,
  accent active marker, brand square-diamond, status dot on avatar.
*/

import { activity as activityApi } from '@/lib/activityApi';

const SECTIONS = [
  {
    label: 'Workflow',
    items: [
      { key: 'Identify', label: 'Identify', icon: 'tag' },
      { key: 'Validate', label: 'Validate', icon: 'check' },
      { key: 'Decide', label: 'Decide', icon: 'branch' },
      { key: 'Act', label: 'Act', icon: 'zap' },
      { key: 'Measure', label: 'Measure', icon: 'chart' },
    ],
  },
  {
    label: 'Context',
    items: [
      { key: 'Discussion', label: 'Discussion', icon: 'chat' },
      { key: 'Files', label: 'Files', icon: 'file' },
      { key: 'Activity', label: 'Activity', icon: 'clock' },
    ],
  },
];

const G = {
  tag: <path d="M3 12l9-9 9 9-9 9-9-9z M12 8a1 1 0 110 2 1 1 0 010-2z" />,
  check: <path d="M5 12.5l4 4L19 6.5" />,
  branch: <path d="M12 3v12 M6 9a3 3 0 016 0 M18 15a3 3 0 01-6 0" />,
  zap: <path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z" />,
  chart: <path d="M4 20h16 M6 16V10 M11 16V6 M16 16v-8" />,
  chat: <path d="M4 5h16v11H7l-3 3V5z" />,
  file: <path d="M6 3h8l5 5v13H6V3z M13 3v6h6" />,
  clock: <path d="M12 7v5l3 2 M12 22a10 10 0 100-20 10 10 0 000 20z" />,
  back: <path d="M19 12H5 M12 6l-6 6 6 6" />,
};

const ICON_SIZE = 16;

function Icon({ name }) {
  const path = G[name] || G.tag;
  return (
    <svg viewBox="0 0 24 24" width={ICON_SIZE} height={ICON_SIZE} fill="none"
      stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"
      aria-hidden="true">{path}</svg>
  );
}

export default function InitiativeSidebar({ activeTab, onTabChange, onBack, workspaceName, initiativeId }) {
  return (
    <aside className="iv-ds-sidebar">
      {/* brand */}
      <div className="iv-ds-brand" onClick={onBack} role="button" title="Back to initiatives">
        <span className="iv-ds-brand-mark">
          <span className="iv-ds-diamond" />
        </span>
        <span className="iv-ds-brand-text">{workspaceName || 'Atmosphor'}</span>
        <span className="iv-ds-brand-chev">›</span>
      </div>

      {/* nav */}
      <nav className="iv-ds-nav">
        {SECTIONS.map((section) => (
          <div key={section.label} className="iv-ds-nav-group">
            <div className="iv-ds-nav-label">{section.label.toUpperCase()}</div>
            {section.items.map((item) => (
              <button
                key={item.key}
                className={`iv-ds-nav-item${activeTab === item.key ? ' on' : ''}`}
                onClick={() => onTabChange(item.key)}
              >
                <Icon name={item.icon} />
                <span>{item.label}</span>
              </button>
            ))}
          </div>
        ))}
      </nav>

      {/* footer */}
      <div className="iv-ds-foot">
        <div className="iv-ds-foot-row">
          <span className="iv-ds-foot-dot" />
          <span>Connected</span>
        </div>
      </div>
    </aside>
  );
}
