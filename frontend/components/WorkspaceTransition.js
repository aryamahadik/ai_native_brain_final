'use client';

import VernaisLoader from './VernaisLoader';

// Workspace transition = the shared Vernais loading splash. Kept as its own export (with the same
// props page.js already passes — name/logo/slug/kind/phase) so the app wiring is unchanged; the visual
// is now the single premium off-white Vernais loader (animated circle mark + the "vernais" wordmark).
export default function WorkspaceTransition({ kind = 'switch', phase = 'in' }) {
  return <VernaisLoader kind={kind} phase={phase} />;
}
