'use client';
// Top navbar for the content/section pages — re-skinned onto atmos-ui (Path A:
// UI-only component, presentation swapped to atmos tokens/components; no handlers
// existed to preserve). A global command Search on the left (atmos `Search` /
// `.search`) led by a NEUTRAL mono eyebrow + a ⌘K hint; a Quick add (atmos accent
// Button — the one accent action) and a ghost notifications IconButton on the right.
import { Button, IconButton } from '@/components/atmos-ui';

export default function TopBar() {
  return (
    <header className="atmos-ui topbar">
      <div >
        <span >Command</span>
        <span >
          <></>
          <input
            type="text"
            
            placeholder="Search initiatives, signals, internal data…"
            aria-label="Search"
          />
          <kbd >⌘K</kbd>
        </span>
      </div>

      <div >
        <Button variant="accent" icon="plus" >Quick add</Button>
        <IconButton variant="ghost" icon="bell" title="Notifications" aria-label="Notifications" />
      </div>
    </header>
  );
}
