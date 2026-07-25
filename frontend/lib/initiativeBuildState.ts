"use client";

/* Tiny cross-component signal: "is an initiative build (started from THIS assistant
   message's Generate-initiative button) currently in flight?" — keyed by message id.

   WHY THIS EXISTS: `GenerateInitiativeButton` (generate-initiative-button.tsx) owns the
   build's lifecycle (invoking → creating → building → done/error) as local component
   state, but the surrounding `<ActionBarPrimitive.Root autohide="not-last">` that wraps
   it (AssistantActionBar in components/examples/base.tsx) is a SIBLING, not a parent —
   it has no visibility into that state via props. Per the assistant-ui primitive
   (ActionBarRoot.tsx), when `autohide` puts the bar in "Hidden" status the whole
   `<ActionBarPrimitive.Root>` (and everything inside it, including this button) UNMOUNTS
   (`return null`) — so the ONLY way to keep the button on-screen while its own build runs,
   regardless of hover, is to feed "is this message building" back into the `autohide` PROP
   passed to that Root. This module is the minimal channel for that, without prop-drilling
   through the whole message tree or duplicating the button's build-tracking logic.

   A plain module-level Set + useSyncExternalStore (not React context) because the two
   consumers — the button (writer) and the action bar (reader) — are siblings under
   `MessagePrimitive.Root`, not in an ancestor/descendant relationship a Context could
   span cleanly, and there can be many messages/buttons on screen at once, each keyed
   independently by its own message id. */

import { useSyncExternalStore } from "react";

const buildingIds = new Set<string>();
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((l) => l());
}

/** Called by GenerateInitiativeButton whenever its own status changes. */
export function setInitiativeBuilding(messageId: string, active: boolean) {
  const had = buildingIds.has(messageId);
  if (active) buildingIds.add(messageId);
  else buildingIds.delete(messageId);
  if (had !== active) emit();
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

const SNAPSHOT_FALSE = false;

/** Read by AssistantActionBar to decide whether to force the action bar visible for this
 *  message regardless of hover. `messageId` may be undefined on the very first render
 *  (before the message state settles) — treated as "not building". */
export function useIsInitiativeBuilding(messageId: string | undefined): boolean {
  return useSyncExternalStore(
    subscribe,
    () => (messageId ? buildingIds.has(messageId) : SNAPSHOT_FALSE),
    () => SNAPSHOT_FALSE,
  );
}
