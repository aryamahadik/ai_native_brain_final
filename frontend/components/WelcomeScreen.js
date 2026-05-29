'use client';

import './WelcomeScreen.css';
import { AtmosphorLogo } from './AtmosphorLogo';

const PROMPTS = [
  { icon: '🔍', label: 'What are the biggest open issues in Jira?' },
  { icon: '🔐', label: 'Find clusters related to login failures' },
  { icon: '📊', label: 'Summarize customer complaints from last month' },
  { icon: '🐛', label: 'Search GitHub for recent bug reports' },
];

export default function WelcomeScreen({ onSendMessage }) {
  return (
    <div className="welcome">
      <div className="welcome-content">
        <div className="welcome-logo welcome-logo--wordmark">
          <AtmosphorLogo height={56} />
        </div>
        <p className="welcome-sub">Investigate your workspace data</p>
        <div className="welcome-prompts">
          {PROMPTS.map((p, i) => (
            <button
              key={p.label}
              className="welcome-prompt"
              style={{ animationDelay: `${80 + i * 50}ms` }}
              onClick={() => onSendMessage(p.label)}
            >
              <span className="welcome-prompt-icon">{p.icon}</span>
              <span className="welcome-prompt-text">{p.label}</span>
              <svg className="welcome-prompt-arrow" width="11" height="11" viewBox="0 0 11 11" fill="none">
                <path d="M3 8L8 3M4 3h4v4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
