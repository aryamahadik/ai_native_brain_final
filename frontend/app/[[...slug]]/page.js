import AppShell from '../AppShell';

// ONE optional catch-all serves EVERY app URL — `/`, `/chat`, `/dashboard`, `/initiative/:id`,
// `/settings/billing`, and so on — so they all render the SAME <AppShell/> instance. Navigating
// between sections is a URL change, never a page swap, so the persistent (keep-alive) ChatWorkspace,
// the IAM gating, and the workspace-keyed remount are never torn down by routing.
//
// More specific routes still win: /report-preview → app/report-preview, /atmos-lab/* → app/atmos-lab,
// /api/favicon → its route handler. Only unmatched paths fall through to this shell.
export const dynamic = 'force-dynamic';   // the shell is fully client-rendered behind auth

export default function CatchAllPage() {
  return <AppShell />;
}
