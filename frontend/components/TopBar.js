'use client';
// Top navbar for the content/section pages — re-skinned onto atmos-ui (Path A:
// UI-only component, presentation swapped to atmos tokens/components; no handlers
// existed to preserve). A global command Search on the left (atmos `Search` /
// `.search`) led by a NEUTRAL mono eyebrow + a ⌘K hint; a Quick add (atmos accent
// Button — the one accent action) and a ghost notifications IconButton on the right.
import { Button, IconButton } from '@/components/atmos-ui';
import './TopBar.css';

export default function TopBar() {
  return (
    <header className="atmos-ui topbar">
      <div className="topbar-lead">
        <span className="topbar-eyebrow eyebrow">Command</span>
        <span className="search topbar-search">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"
               strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="11" cy="11" r="6.5" /><path d="m20 20-3.5-3.5" />
          </svg>
          <input
            type="text"
            className="input"
            placeholder="Search initiatives, signals, internal data…"
            aria-label="Search"
          />
          <kbd className="topbar-kbd mono">⌘K</kbd>
        </span>
      </div>

      <div className="topbar-actions">
        <Button variant="accent" icon="plus" className="topbar-quickadd">Quick add</Button>
        <IconButton variant="ghost" icon="bell" title="Notifications" aria-label="Notifications" />
      </div>
    </header>
  );
}
