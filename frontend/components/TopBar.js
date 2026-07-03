'use client';
// Top navbar for the content/section pages — re-skinned onto atmos-ui (Path A:
// UI-only component, presentation swapped to atmos tokens/components; no handlers
// existed to preserve). A global command Search on the left (atmos `.cmd` pill)
// led by a NEUTRAL mono eyebrow + a ⌘K hint; a Quick add (atmos accent
// Button — the one accent action) and a ghost notifications IconButton on the right.
import { Button, IconButton, Icon } from '@/components/atmos-ui';

export default function TopBar() {
  return (
    <header className="topbar">
      <div className="crumb">
        <span className="crumb__link">Command</span>
      </div>

      <div className="cmd">
        <Icon name="search" size={14} />
        <input
          type="text"
          style={{ flex: 1, border: 0, background: 'transparent', outline: 'none', color: 'inherit', font: 'inherit' }}
          placeholder="Search initiatives, signals, internal data…"
          aria-label="Search"
        />
        <kbd>⌘K</kbd>
      </div>

      <div className="topbar__spacer" />

      <div className="row gap2">
        <Button variant="accent" icon="plus">Quick add</Button>
        <IconButton variant="ghost" icon="bell" title="Notifications" aria-label="Notifications" />
      </div>
    </header>
  );
}
