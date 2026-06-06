'use client';

import './WelcomeScreen.css';
import { AtmosphorLogo } from './AtmosphorLogo';

// New-chat hero — the Atmosphor wordmark + a one-line subtitle. The composer sits
// directly below it (centered) in the empty state. No example prompts, by design.
export default function WelcomeScreen() {
  return (
    <div className="welcome-head">
      <div className="welcome-logo welcome-logo--wordmark">
        <AtmosphorLogo height={42} />
      </div>
      <p className="welcome-sub">Investigate your workspace data</p>
    </div>
  );
}
