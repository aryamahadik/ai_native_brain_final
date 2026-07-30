'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import dynamic from 'next/dynamic';
import { usePathname } from 'next/navigation';
import '@/lib/apiFetch';   // patch fetch to send the session cookie to the API (side-effect import)
import { EXIT_MS, reducedMotion } from '@/lib/motion';
import { getShellNav } from '@/lib/shellNav';
import MasterPanel, { NAV_LABELS } from '@/components/MasterPanel';
import TopBar from '@/components/TopBar';
import { useAtmos } from '@/components/atmos-ui';
import DashboardPage from '@/components/dashboard/DashboardPage';
import IntegrationsPage from '@/components/IntegrationsPage';
import TeamPage from '@/components/team/TeamPage';
import ActivityLog from '@/components/activity/ActivityLog';
import BiPage from '@/components/bi/BiPage';
import ProductsPage from '@/components/products/ProductsPage';
import InitiativesPage from '@/components/initiatives/InitiativesPage';
import MyTasksPage from '@/components/tasks/MyTasksPage';
import PagesPage from '@/components/pages/PagesPage';
import CalendarPage from '@/components/calendar/CalendarPage';
import LiveChatPage from '@/components/livechat/LiveChatPage';
import NotifyHost from '@/components/NotifyHost';
import MeetingHost from '@/components/calendar/MeetingHost';
import ProfileCardHost from '@/components/profile/ProfileCard';
import { resetMemberCache } from '@/lib/userProfile';
import { initPresence, stopPresence } from '@/lib/presence';
import InboxPage from '@/components/inbox/InboxPage';
import DataPage from '@/components/data/DataPage';
import LaunchesPage from '@/components/launches/LaunchesPage';
import ReportsPage from '@/components/reports/ReportsPage';
// Help & docs carries the whole docs corpus (~135KB gzipped of static content), and
// most sessions never open it — so it is code-split out of the main bundle.
const HelpPage = dynamic(() => import('@/components/help/HelpPage'), { ssr: false });
/* The AI chat pulls assistant-ui + lexical + radix + ai-sdk + react-markdown — measured at
   ≈1.19MB raw / 360KB gzipped across four blocking initial chunks, 23.9% of this route's initial
   JS. All of it had to download, parse and execute BEFORE hydration completed, and therefore
   before the boot effect could even issue its /api/auth/me call, for a subtree that renders
   nothing until a workspace is entered.

   Deferring it does NOT weaken the keep-alive invariant: next/dynamic only defers the FIRST load.
   The slot below renders as soon as `entered` flips (hidden with display:none when another
   section is active), so the chunk starts fetching in the background the moment a workspace
   opens — well before anyone clicks Chat — and once resolved the component stays mounted across
   section switches exactly as before, so in-flight streams still survive. */
const AiChatPage = dynamic(() => import('@/components/aichat/AiChatPage'), { ssr: false });
import StoragePage from '@/components/storage/StoragePage';
import SettingsPage from '@/components/settings/SettingsPage';
import AuthFlow from '@/components/auth/AuthFlow';
import EmailVerify from '@/components/auth/EmailVerify';
import CodeVerify from '@/components/auth/CodeVerify';
import Onboarding from '@/components/auth/Onboarding';
import ProfileSetup from '@/components/auth/ProfileSetup';
import DomainVerification from '@/components/auth/DomainVerification';
import PlanSelection from '@/components/billing/PlanSelection';
import WorkspaceSelect from '@/components/auth/WorkspaceSelect';
import AccountModal from '@/components/auth/AccountModal';
import WorkspaceTransition from '@/components/WorkspaceTransition';
import VernaisLoader from '@/components/VernaisLoader';
import authApi from '@/lib/authApi';
import workspaceApi from '@/lib/workspaceApi';
import { inboxUnread } from '@/lib/meetingsApi';
import { getUnread as getLiveChatUnread } from '@/lib/livechatApi';
import iamApi from '@/lib/iamApi';
import { clearShellNav } from '@/lib/shellNav';
import { pathForState, stateFromPath, SECTIONS } from '@/lib/appRoutes';
import * as navStack from '@/lib/navStack';

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000';

// A permission response is usable only for the exact signed-in person and active workspace that
// requested it.  This prevents an in-flight owner response from ever being applied after a logout /
// login or workspace switch has put a different principal on screen.
function isBoundIam(iam, userId, workspaceId) {
  return !!iam && !!userId && !!workspaceId && Array.isArray(iam.permissions)
    && String(iam.user_id || '') === String(userId)
    && String(iam.workspace_id || '') === String(workspaceId);
}

function iamFromSession(payload) {
  const snapshot = payload?.iam;
  return isBoundIam(snapshot, payload?.user?.id, payload?.active_workspace_id) ? snapshot : null;
}

// ── history-entry helpers (see the URL ⇆ section sync block below) ───────────────────────────
// One canonical string for "which place is this", so the URL reader can cheaply tell a real
// navigation from a redundant re-notification of the place we are already on.
function placeSig(path, s) {
  return `${path}|${s?.section || ''}|${s?.detailId || ''}|${s?.sub || ''}|${s?.settingsCat || ''}`;
}

// Which PLACE a state is, for the push-vs-replace decision. `sub` is "<tab>" or "<tab>/<entityId>"
// (e.g. 'act/TASK-9'); the tab alone is a view of the SAME place, but the entity after it is a new
// one — so Back closes an open task/solution drawer, while flipping between tabs does not pile up
// one history entry per click.
function placeKey({ section, detailId, sub } = {}) {
  const entity = String(sub || '').split('/').slice(1).join('/');
  return `${section || ''}|${detailId || ''}|${entity}`;
}

// The app state we STORED in the current history entry — the exact place the user was, not a
// re-derivation from the path. Falls back to parsing the path (a foreign / pre-app entry, or a
// hard reload, where nothing was stored).
function readEntry(path) {
  let stored = null;
  try { stored = (window.history.state && window.history.state.__atmos) || null; } catch { /* ignore */ }
  if (stored && stored.path === path) return stored;
  return stateFromPath(path) || {};
}

// App root. Gates the whole product behind auth + onboarding:
//   not signed in            → <AuthFlow>
//   signed in, no workspace  → <Onboarding> (create or join)
//   signed in + a workspace  → the shell (per-workspace data via the session cookie)
// Every section's data is scoped to the ACTIVE workspace server-side; switching workspaces
// remounts the section (keyed by workspace id) so it re-fetches that workspace's (blank) data.
export default function AppShell() {
  // Adaptive app zoom — follows the viewport width (AtmosProvider computes it) so the shell fits
  // and reads well on any laptop/desktop. Applied to `.app` via the `--zoom` CSS var (which the
  // `.app{ zoom:var(--zoom,.8) }` + `--vh100` rules already consume).
  const { zoom } = useAtmos();
  // Current URL path. Next keeps this in sync even when we shallow-update the URL via
  // history.pushState/replaceState (no route swap, no remount).
  const pathname = usePathname();
  // Mirror the app zoom onto <html> so the auth / onboarding pages — a fixed overlay rendered
  // OUTSIDE `.app` — render at the SAME scale as the product (they were stuck at 100%).
  useEffect(() => { document.documentElement.style.setProperty('--zoom', String(zoom)); }, [zoom]);
  // ── Theme ──
  const [theme, setTheme] = useState('dark');
  useEffect(() => {
    try { setTheme(localStorage.getItem('theme') || 'light'); } catch { /* ignore */ }
  }, []);
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try { localStorage.setItem('theme', theme); } catch { /* ignore */ }
  }, [theme]);
  const toggleTheme = () => setTheme((t) => (t === 'dark' ? 'light' : 'dark'));

  // ── Auth / session ──
  const [authLoading, setAuthLoading] = useState(true);
  const [session, setSession] = useState(null);     // {user, workspaces, active_workspace_id} | null
  // Always keep this scoped to the exact session principal + tenant.  Do not use an unbound response
  // as a temporary UI policy: that was the account-switch isolation leak.
  const [iam, setIam] = useState(null);
  const iamRequestRef = useRef(0);
  const [showAddWorkspace, setShowAddWorkspace] = useState(false);
  const [showAccount, setShowAccount] = useState(false);
  const [transition, setTransition] = useState(null);   // {name,logo,slug,kind,phase} while a workspace transition plays
  const [onbError, setOnbError] = useState('');          // create/join error surfaced back to the Onboarding form
  const [entered, setEntered] = useState(false);         // has the user entered a workspace (→ show the shell)?
  const [creating, setCreating] = useState(false);       // on the picker: is the create/join form open?
  const [pendingInvite, setPendingInvite] = useState(null);  // an ?invite_token= to accept once signed in
  const [pendingPasswordReset, setPendingPasswordReset] = useState(''); // a #reset_token= always takes precedence over an active session

  // Bootstrap: consume one-time email proofs first, capture an invite token, then load the session.
  useEffect(() => {
    // NOTE: app/error.js's reload guard is a TIMESTAMP with its own cooldown and is deliberately
    // NOT cleared here. Clearing it on every successful boot looked right, but the errors it
    // recovers from come from LAZY imports that fire long AFTER the shell mounts — so the flag was
    // always clean by then and the "one reload" budget reset on every pass, i.e. an infinite
    // reload loop for a genuinely missing chunk. The cooldown handles expiry on its own.
    (async () => {
      try {
        const params = new URLSearchParams(window.location.search);
        const hashParams = new URLSearchParams((window.location.hash || '').replace(/^#/, ''));
        const reset = hashParams.get('reset_token');
        // A recovery link can be opened while the person is still signed in with Google.  Route it
        // to the password-reset form before resolving the cookie session, otherwise the app shell
        // would swallow the single-use fragment and make the link look broken.
        if (reset) {
          setPendingPasswordReset(reset);
          try { window.history.replaceState({}, '', window.location.pathname + window.location.search); } catch { /* ignore */ }
          setSession(null);
          setIam(null);
          setAuthLoading(false);   // CRITICAL: this early return skips the try/finally below, so clear
                                   // the boot loader here — otherwise the reset UI is stuck behind the spinner.
          return;
        }
        const ect = params.get('email_change_token');
        if (ect) {
          try { await authApi.confirmEmailChange(ect); } catch { /* show via toast later */ }
          try { window.history.replaceState({}, '', window.location.pathname); } catch { /* ignore */ }
        }
        const vet = hashParams.get('verify_email_token');
        if (vet) {
          try { await authApi.verifyEmail(vet); } catch { /* an expired token is handled by the resend screen */ }
          try { window.history.replaceState({}, '', window.location.pathname + window.location.search); } catch { /* ignore */ }
        }
        const inv = params.get('invite_token');
        if (inv) {
          setPendingInvite(inv);
          try { window.history.replaceState({}, '', window.location.pathname); } catch { /* ignore */ }
        }
      } catch { /* ignore */ }
      try {
        const payload = await authApi.me();
        setSession(payload);   // null when not signed in
        setIam(iamFromSession(payload));
        // Invite-only access is carried on the session itself (user.code_verified) and gated in the
        // ladder below (the CodeVerify step) — nothing to resolve here.
        // Always land on the workspace PICKER after sign-in / app-open — do NOT auto-enter the last
        // workspace; the user explicitly chooses which workspace to open (WorkspaceSelect).
      } catch {
        setSession(null);
        setIam(null);
      } finally {
        setAuthLoading(false);
      }
    })();
  }, []);

  // Accept a pending email invitation once the user is signed in (→ joins that workspace + enters it).
  useEffect(() => {
    if (!pendingInvite || !session?.user) return;
    // Personal accounts are independent billing principals.  Keep an invite pending until they
    // have selected their own plan; otherwise this effect could accept it before the plan gate
    // renders. Company members remain company-funded and do not have this gate.
    if (session?.billing?.enabled && session?.billing?.needs_plan &&
        session?.billing?.company?.kind === 'individual') return;
    let live = true;
    (async () => {
      try {
        const payload = await workspaceApi.acceptInvite(pendingInvite);
        if (!live) return;
        setSession(payload);
        setIam(iamFromSession(payload));
        if (payload?.active_workspace_id) setEntered(true);
      } catch (e) {
        if (live) setOnbError(e.message || 'That invitation could not be accepted.');
      } finally {
        if (live) setPendingInvite(null);
      }
    })();
    return () => { live = false; };
  }, [pendingInvite, session?.user, session?.billing?.needs_plan, session?.billing?.company?.kind]);

  const applyPayload = useCallback((payload) => {
    // These updates are intentionally batched: a newly received session must never render once with
    // the previous account's permission set.  A missing/invalid snapshot is represented by null and
    // the workspace gate below blocks until the no-store IAM endpoint verifies it.
    iamRequestRef.current += 1;
    setSession(payload);
    setIam(iamFromSession(payload));
    setShowAddWorkspace(false);
  }, []);

  const onLogout = useCallback(async () => {
    setTransition({ kind: 'signout', phase: 'in' });     // cover the app with the Vernais splash while we sign out
    iamRequestRef.current += 1;                           // invalidate any owner/member response in flight
    setIam(null);                                         // remove privileged UI before the network round-trip
    try { await authApi.logout(); } catch { /* ignore */ }
    setSession(null);
    setShowAddWorkspace(false);
    setEntered(false);
    setCreating(false);
    setActiveSection('dashboard');
    await new Promise((r) => setTimeout(r, 850));         // let the splash read before revealing the sign-in screen
    setTransition((t) => (t ? { ...t, phase: 'out' } : t));
    setTimeout(() => setTransition(null), 560);
  }, []);

  // Wait for the workspace's REAL data to come back from the backend — this is what completes the
  // loader, NOT a fixed timer. We fetch the key workspace-scoped endpoints in parallel; the loader
  // finishes when they actually resolve (so it tracks network + server speed). Best-effort: a CAP
  // guards against a dead endpoint trapping the user, and a failed probe never blocks the reveal.
  const prefetchWorkspaceData = useCallback(async () => {
    const paths = ['/api/integrations', '/api/data/facets'];
    const get = (p) => fetch(`${API_BASE}${p}`, { credentials: 'include' }).then((r) => r && r.text()).catch(() => null);
    const CAP = 20000;   // hard safety cap so a hung endpoint can't trap the loader forever
    await Promise.race([
      Promise.allSettled(paths.map(get)),
      new Promise((r) => setTimeout(r, CAP)),
    ]);
  }, []);

  const wsMeta = useCallback((payload, kind) => {
    const w = (payload?.workspaces || []).find((x) => x.id === payload?.active_workspace_id) || {};
    return { name: w.name || 'workspace', logo: w.logo, slug: w.slug || w.name,
             kind: kind || (w.tag === 'joined' ? 'join' : 'create') };
  }, []);

  // Play the full-screen illustrated transition. The `action` is the actual async work (switch /
  // create / join / sign-in), so the animation is shown WHILE that work runs — e.g. it covers the
  // several seconds a brand-new workspace's databases take to build, instead of a "Working…" button.
  // On success: show the real workspace name/logo, apply the session behind the overlay, wait for the
  // workspace's real data, then reveal. On failure: hide the overlay and surface the error to the form.
  const runTransition = useCallback(async (meta, action, opts = {}) => {
    setTransition({ ...meta, phase: 'in' });
    const t0 = Date.now();
    let payload = null, failure = null;
    try { payload = await action(); } catch (e) { failure = e; }
    if (failure) {                                        // create/join/switch failed → drop the overlay
      setTransition(null);
      if (opts.onError) opts.onError(failure.message || 'Something went wrong.');
      return;
    }
    if (payload) {
      if (!opts.keepMeta) setTransition((t) => (t ? { ...t, ...wsMeta(payload, meta.kind) } : t));   // real name/logo
      applyPayload(payload);                             // mount the new workspace behind the overlay
      if (opts.onSuccess) opts.onSuccess(payload);
    }
    await prefetchWorkspaceData();                       // REAL completion gate (network/backend bound)
    // Anti-flash floor only. Everything genuinely slow — the workspace switch, a brand-new
    // workspace's database build, the data prefetch — is already awaited ABOVE, and if any of it
    // runs long the loader simply stays up for its full duration. So this floor is dead time by
    // construction: it is paid only when the work already finished, and it blocks clicks the whole
    // way (`.vload` is fixed, inset 0, z-index 2000).
    //
    // It was 5000ms. That is 6-8x what an anti-flash hold needs, and `entered` does not persist and
    // the boot deliberately lands on the workspace picker, so it was paid on EVERY app open, every
    // reload and every deep link — not just on an explicit switch. ~4s of every entry was a sleep.
    const MIN_LOADING_MS = 900;                          // enough that the splash reads as intentional
    await new Promise((r) => setTimeout(r, Math.max(0, MIN_LOADING_MS - (Date.now() - t0))));
    setTransition((t) => (t ? { ...t, phase: 'out' } : t));
    setTimeout(() => setTransition(null), 560);          // matches the .55s opacity transition
  }, [applyPayload, prefetchWorkspaceData, wsMeta]);

  // create / join from Onboarding → run the create/join INSIDE the transition so the animation covers
  // the (slow) workspace build; any failure is surfaced back to the Onboarding form.
  const onWorkspaceSubmit = useCallback((form) => {
    const { mode, name, code, logo, avatar, avatarChanged } = form;
    setOnbError('');
    const nm = (name || '').trim();
    const meta = mode === 'join'
      ? { name: 'your workspace', logo: undefined, slug: undefined, kind: 'join' }
      : { name: nm || 'your workspace', logo: logo || undefined, slug: nm, kind: 'create' };
    runTransition(meta, async () => {
      if (avatarChanged) { try { await authApi.updateAvatar(avatar); } catch { /* non-fatal */ } }
      return mode === 'create'
        ? workspaceApi.create(nm, logo || undefined)
        : workspaceApi.join((code || '').trim());
    }, { onError: (msg) => setOnbError(msg), onSuccess: () => { setEntered(true); setCreating(false); } });
  }, [runTransition]);

  // login / signup success → land on the workspace PICKER (don't auto-enter); the user chooses which
  // workspace to open, or creates / joins one.
  const [signupDevCode, setSignupDevCode] = useState('');   // dev-surfaced 6-digit verify code (non-prod)
  const onAuthed = useCallback((payload) => {
    applyPayload(payload);
    setEntered(false);
    setCreating(false);
    // Dev: a configured relay can silently spam-drop the verification email, so the backend surfaces
    // the 6-digit code (AUTH_DEV_SURFACE_CODES, non-prod only). Show it on the verify screen at once.
    if (payload?.dev_verify_email_code) setSignupDevCode(String(payload.dev_verify_email_code));
  }, [applyPayload]);

  // pick an existing workspace from the picker → enter it (with the transition animation)
  const onEnterWorkspace = useCallback((id) => {
    const w = (session?.workspaces || []).find((x) => x.id === id) || {};
    runTransition(
      { name: w.name || 'workspace', logo: w.logo, slug: w.slug || w.name, kind: 'switch' },
      () => workspaceApi.switch(id),
      { onSuccess: () => setEntered(true) },
    );
  }, [session, runTransition]);

  const onSwitchWorkspace = useCallback((id) => {
    if (id === session?.active_workspace_id) return;
    const w = (session?.workspaces || []).find((x) => x.id === id) || {};
    runTransition(
      { name: w.name || 'workspace', logo: w.logo, slug: w.slug || w.name, kind: 'switch' },
      () => workspaceApi.switch(id),
      { onSuccess: () => setEntered(true) },
    );
  }, [session, runTransition]);

  // Delete the active workspace → play the transition while it's removed, then drop to the workspace
  // PICKER (entered=false) so the user chooses where to go next — NOT auto-entering another workspace.
  // (If it was the last workspace, the picker is empty → the create/join form opens automatically.)
  const onDeleteWorkspace = useCallback((id) => {
    const w = (session?.workspaces || []).find((x) => x.id === id) || {};
    runTransition(
      { name: w.name || 'workspace', logo: w.logo, slug: w.slug || w.name, kind: 'deleting' },
      () => workspaceApi.remove(id),
      { keepMeta: true, onSuccess: () => { setEntered(false); setCreating(false); } },
    );
  }, [session, runTransition]);

  // Leave a JOINED workspace (non-owners) → drop access, then return to the workspace SELECTION screen.
  const onLeaveWorkspace = useCallback(async (id) => {
    try {
      const payload = await workspaceApi.leave(id);
      applyPayload(payload);
      setEntered(false);     // back to the workspace picker (or onboarding if none left)
      setCreating(false);
    } catch (e) {
      try { window.alert(e.message || 'Could not leave the workspace.'); } catch { /* ignore */ }
    }
  }, [applyPayload]);

  // ── Shell section state ──
  // Initialise from the URL so a hard load / refresh on /dashboard, /initiative/:id, … lands
  // on the right section with no flash. usePathname is identical on server + client, so this is
  // hydration-safe (both start on the same section).
  const [activeSection, setActiveSection] = useState(() => stateFromPath(pathname)?.section || 'dashboard');
  const [settingsCategory, setSettingsCategory] = useState(() => stateFromPath(pathname)?.settingsCat || 'profile');
  // The open DETAIL of the active section (product / report / page / file / conversation / event /
  // node / doc / integration-slug / initiative), fed UP from each section via its onOpenChange
  // callback, plus an optional nested sub-tab. This keeps /products/:id, /reports/:id,
  // /initiative/:id/:tab, … correct in the URL in BOTH directions. Only one section renders at a
  // time, so one pair covers them all. Initialised from the URL so WRITE doesn't strip the id
  // before the section reports it back.
  const [detailId, setDetailId] = useState(() => stateFromPath(pathname)?.detailId || null);
  const [detailSub, setDetailSub] = useState(() => stateFromPath(pathname)?.sub || null);
  // Bumped ONLY as the fallback path of "click the active section to go to its root" (see
  // navigateTo): it forces a remount for a section that reports a trail but no onRoot handler.
  const [sectionNonce, setSectionNonce] = useState(0);
  // Live chat is kept MOUNTED across section switches (Discord/Slack-style: its WebSocket stays
  // connected so new messages + notifications arrive from ANY section, and returning to it is instant).
  // A hidden, kept-alive LiveChatPage must NOT rewrite another section's URL, so its open-conversation
  // report is routed through this guard (only propagates to detailId while livechat is the active view).
  const liveSectionRef = useRef(activeSection);
  useEffect(() => { liveSectionRef.current = activeSection; }, [activeSection]);

  // ── the section's report of WHICH detail it has open ──
  // A section that has just (re)mounted publishes its EMPTY state one render BEFORE it applies the
  // deep link the URL asked for (its onOpenChange effect fires with the initial null). Taken at face
  // value that null is a navigation: it rewrites the URL to the section root and — since opening a
  // detail is now its own history entry — pushes a junk entry, which on a Back into another
  // section's detail would also destroy the forward history. So while a URL restore is still
  // settling, that one echo is ignored; the moment the section reports the id we asked for, the
  // latch clears and it is authoritative again. Time-bounded so a detail that never loads (deleted
  // record) can't leave the shell deaf to a real close.
  // The latch is deliberately NOT keyed on the active section: a remounting child's effects run
  // BEFORE the parent's, so any ref the shell updates in an effect is still one render stale here.
  // It is scoped instead by being short-lived — the section reports the id we asked for on the very
  // next render, which clears it, so a real close a moment later is still honoured.
  const restoreRef = useRef(null);   // { detailId, at } the URL restored, not yet echoed back
  const reportOpen = useCallback((id) => {
    const r = restoreRef.current;
    if (r && Date.now() - r.at < 6000) {
      if (!id) return;                                                  // the mount-time echo — drop it
      if (String(id) === String(r.detailId)) restoreRef.current = null;  // caught up → authoritative again
    }
    setDetailId(id);
  }, []);
  const onLiveChatOpenChange = useCallback((id) => {
    if (liveSectionRef.current === 'livechat') reportOpen(id);
  }, [reportOpen]);
  const prevSectionRef = useRef(activeSection);
  // Set true right before WE change the URL, so the URL→state reader ignores that one change and we
  // don't fight our own write.
  const urlWroteRef = useRef(false);
  // Per-section INBOUND open-signals (one-shots), set by the URL→state reader to open a detail on a
  // hard load / Back-Forward. Each section consumes its own and reports back up via onOpenChange.
  const [productDeepLink, setProductDeepLink] = useState(null);
  const [reportDeepLink, setReportDeepLink] = useState(null);
  const [pageDeepLink, setPageDeepLink] = useState(null);
  const [liveChatOpenId, setLiveChatOpenId] = useState(null);
  const [dataOpenNode, setDataOpenNode] = useState(null);
  const [helpDeepLink, setHelpDeepLink] = useState(null);
  const [integrationsDeepLink, setIntegrationsDeepLink] = useState(null);
  const [sidebarCollapsed] = useState(false);

  // ── SETTINGS EXIT ──────────────────────────────────────────────────────────────────────────
  // Settings short-circuits the whole shell (see `shell()` below), so navigating out USED to
  // delete the rail and the page in a single paint: it slid in over --d3 and vanished in 0.
  // Hold the settings branch mounted for one beat, flagged, then swap — the same two-phase idiom
  // components/NotifyHost.js uses for toasts (flag → exit animation → remove).
  // The trigger is an EFFECT on `activeSection`, NOT the click handler: `navigateTo` bails early
  // when the target is invalid or permission-blocked, so a handler-set flag could strand a
  // phantom overlay over a section the user never left.
  const [settingsLeaving, setSettingsLeaving] = useState(false);
  const wasSettingsRef = useRef(false);
  const lastSettingsRef = useRef({ node: null, route: 'settings' });
  useEffect(() => {
    const isSettings = activeSection === 'settings' || activeSection === 'billing';
    const was = wasSettingsRef.current;
    wasSettingsRef.current = isSettings;
    if (!was || isSettings) return undefined;      // not a settings→elsewhere transition
    if (reducedMotion()) return undefined;         // no motion → no delay, unmount now
    setSettingsLeaving(true);
    // StrictMode double-invokes this effect in dev; the cleanup clears the first timer and
    // setSettingsLeaving(true) is idempotent, so the beat still lasts exactly EXIT_MS.
    const t = setTimeout(() => setSettingsLeaving(false), EXIT_MS);
    return () => clearTimeout(t);
  }, [activeSection]);

  // Nested pages publish their own route context. Clear it whenever the shell
  // section changes so a breadcrumb from another section cannot linger.
  useEffect(() => { clearShellNav(); }, [activeSection]);

  // Open Settings on a specific pane (used by the sidebar account button).
  const openSettings = useCallback((category) => {
    setSettingsCategory(category || 'profile');
    setActiveSection('settings');
  }, []);

  const workspaces = session?.workspaces || [];
  const activeWorkspaceId = session?.active_workspace_id || null;
  const activeWorkspace = workspaces.find((w) => w.id === activeWorkspaceId) || null;
  // IAM: the caller's EFFECTIVE permissions for the active workspace.  The authenticated session
  // carries an identity-bound snapshot so join/login/switch is safe immediately; this no-store fetch
  // then refreshes it for changes made from another tab.  Null is deliberately FAIL-CLOSED.
  const refetchIam = useCallback(() => {
    const userId = session?.user?.id;
    const workspaceId = activeWorkspaceId;
    if (!userId || !workspaceId) { iamRequestRef.current += 1; setIam(null); return; }
    const request = ++iamRequestRef.current;
    iamApi.me().then((d) => {
      if (request !== iamRequestRef.current) return;
      setIam(isBoundIam(d, userId, workspaceId) ? d : null);
    }).catch(() => {
      if (request === iamRequestRef.current) setIam(null);
    });
  }, [session?.user?.id, activeWorkspaceId]);
  useEffect(() => {
    const userId = session?.user?.id;
    const workspaceId = activeWorkspaceId;
    if (!userId || !workspaceId) { iamRequestRef.current += 1; setIam(null); return undefined; }
    // Re-seed from the current session before fetching.  This is important for a member who joins
    // while an earlier owner's /api/iam/me request is still resolving.
    setIam(iamFromSession(session));
    const request = ++iamRequestRef.current;
    iamApi.me().then((d) => {
      if (request !== iamRequestRef.current) return;
      setIam(isBoundIam(d, userId, workspaceId) ? d : null);
    }).catch(() => {
      if (request === iamRequestRef.current) setIam(null);
    });
    return () => {
      if (request === iamRequestRef.current) iamRequestRef.current += 1;
    };
  }, [session?.user?.id, activeWorkspaceId, session?.iam?.user_id, session?.iam?.workspace_id]);
  // Live-refresh the caller's OWN permission gate when their permissions change: same-tab via the
  // 'atmos:iam-changed' event (the owner just edited it), and cross-tab/cross-user on window FOCUS —
  // so when the owner changes a member's permissions in another session, that member's nav + controls
  // update the moment they return to the tab (no manual reload). The server is always the real gate.
  useEffect(() => {
    const h = () => refetchIam();
    window.addEventListener('atmos:iam-changed', h);
    window.addEventListener('focus', h);
    return () => { window.removeEventListener('atmos:iam-changed', h); window.removeEventListener('focus', h); };
  }, [refetchIam]);
  const iamReady = isBoundIam(iam, session?.user?.id, activeWorkspaceId);
  const perms = new Set(iamReady ? iam.permissions : []);
  const can = (p) => iamReady && perms.has(p);  // ONE gate threaded into every section; never fail open
  // Every nav section is gated by the ONE view/use permission below. Disabling that permission for a
  // member HIDES the section from their nav AND blocks its route. Baseline-gated sections show by
  // default (baseline is granted to every member); elevated-gated sections (integrations) are owner/
  // granted-only by default, per the seat matrix. The owner can switch any of them on/off per person.
  const SECTION_PERM = {
    dashboard: 'dashboard.view', tasks: 'mytasks.view_own', inbox: 'inbox.view_own',
    products: 'products.view', initiatives: 'initiative.view', launches: 'launch.view', livechat: 'livechat.use',
    pages: 'pages.use', calendar: 'calendar.use', data: 'data.view', reports: 'reports.view',
    team: 'team.view_members', activity: 'activity.view', integrations: 'integrations.manage',
    storage: 'storage.view_own', billing: 'billing.view_own', settings: 'settings.personal', help: 'help.view',
    // BI reads this workspace's own data, so it is gated by the same permission the Data
    // section uses. Reached from the Dashboard's BI button — no master-rail entry.
    bi: 'data.view',
  };
  // A section is blocked when the verified caller lacks its gate permission. While verification is
  // in progress the full workspace is replaced by the access gate below.
  const sectionBlocked = (id) => iamReady && !!SECTION_PERM[id] && !perms.has(SECTION_PERM[id]);
  const hiddenSections = Object.keys(SECTION_PERM).filter(sectionBlocked);

  // ── The ONE way one section jumps to another ──
  // Every in-app "go to X" button is handed this as `onNavigate`, so they all pass the same guards:
  //   • the target must be a REAL section — SECTIONS and SECTION_PERM are two hand-maintained lists,
  //     and a typo'd id (e.g. 'graph') used to fall through to the "Coming soon" terminal else and
  //     strand the caller in whatever pathForState defaulted to;
  //   • a section the caller can't reach is a SILENT no-op (the button should not have been offered);
  //   • detailId/detailSub are cleared in the SAME batch as the section flip. The URL WRITE effect
  //     below runs before the :598 clear-on-section-change effect, so without this the URL was written
  //     with the PREVIOUS section's open id — e.g. leaving a product for Integrations wrote
  //     /integrations/<productId>/settings, which the READ effect then re-opened as an integration
  //     detail for a slug that does not exist.
  // The :598 effect stays as the fallback: the URL-READ and window-event paths set activeSection
  // directly and deliberately bypass this helper (they carry their own deep-link state).
  // The ref keeps `navigateTo` referentially STABLE (it is a prop on the keep-alive Live chat) while
  // still reading the CURRENT permission set at click time.
  const navBlockedRef = useRef(() => false);
  useEffect(() => { navBlockedRef.current = sectionBlocked; });
  // read the CURRENT section without making navigateTo re-create (it is a prop on the keep-alive Live chat)
  const activeSectionRef = useRef(null);
  const navigateTo = useCallback((id) => {
    if (!id || !SECTIONS.includes(id)) return;
    if (navBlockedRef.current(id)) return;
    // ── clicking the section you are ALREADY in returns to that section's ROOT ──
    // Sections own their sub-view state internally (InitiativesPage keeps the open initiative,
    // StoragePage the open folder, …). Clearing detailId here only resets the SHELL's copy, so
    // the sidebar looked dead once you were deep inside a section. Every such page already
    // registers `onRoot` with shellNav for its root breadcrumb — reuse exactly that, so this
    // works for every current and future section without per-section wiring.
    if (id === activeSectionRef.current) {
      const nav = getShellNav();
      if (nav.section === id && typeof nav.onRoot === 'function') {
        setDetailId(null);
        setDetailSub(null);
        nav.onRoot();
        return;
      }
      // No onRoot registered: either the section is already at its root (nothing to do) or it
      // never reports a trail. Remount it so any internal sub-view is dropped — a deliberate
      // last resort, since it also discards scroll/filters.
      if (nav.section === id && nav.trail.length) setSectionNonce((n) => n + 1);
    }
    setDetailId(null);
    setDetailSub(null);
    setActiveSection(id);
  }, []);
  useEffect(() => { activeSectionRef.current = activeSection; }, [activeSection]);

  // Creating a workspace requires the account's OWN plan (billing off / bypass / a chosen plan).
  // A member with no plan can JOIN but never CREATE — so the create card is hidden for them.
  const bill = session?.billing || {};
  const canCreateWorkspace = !bill.enabled || !!bill.bypass || !!bill.can_create_workspace;

  // Never sit on a section the caller can't access (stale deep-link / localStorage / a just-revoked
  // permission) — bounce to the first section they CAN see (Dashboard preferred, Settings as the last
  // resort since personal settings are always baseline).
  useEffect(() => {
    if (!sectionBlocked(activeSection)) return;
    const order = Object.keys(SECTION_PERM);
    const fallback = !sectionBlocked('dashboard') ? 'dashboard' : (order.find((s) => !sectionBlocked(s)) || 'settings');
    if (fallback !== activeSection) setActiveSection(fallback);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [iamReady, iam, activeSection]);

  // Opening a calendar invite from the Inbox jumps to the Calendar section AND remembers which event to
  // open — CalendarPage may not be mounted yet, so we capture the id here and pass it down.
  const [pendingCalEvent, setPendingCalEvent] = useState(null);
  useEffect(() => {
    const h = (e) => { setPendingCalEvent((e && e.detail && e.detail.eid) || null); setActiveSection('calendar'); };
    window.addEventListener('atmos-open-calendar-event', h);
    return () => window.removeEventListener('atmos-open-calendar-event', h);
  }, []);

  // Deep-link a Storage file (from a Page's storage-file block → "Open in Storage").
  const [pendingStorageFile, setPendingStorageFile] = useState(null);

  // Deep-link an initiative from Launches (open at Measure tab), or from a hard load of /initiative/:id.
  const [initiativeDeepLink, setInitiativeDeepLink] = useState(() => {
    const t = stateFromPath(pathname);
    return t && t.section === 'initiatives' && t.detailId ? { id: t.detailId } : null;
  });

  // Deep-link the Data section with filters pre-applied (from an Identify signal-cluster click).
  const [pendingDataFilter, setPendingDataFilter] = useState(null);
  useEffect(() => {
    const h = (e) => { setPendingDataFilter((e && e.detail) || null); setActiveSection('data'); };
    window.addEventListener('atmos-open-data-filter', h);
    return () => window.removeEventListener('atmos-open-data-filter', h);
  }, []);

  // Clicking a chat notification (desktop or toast) jumps to Live chat AND opens that conversation.
  // A profile card's "Send message" dispatches this too, with {userId} → LiveChatPage opens the DM.
  const [pendingLiveChat, setPendingLiveChat] = useState(null);
  useEffect(() => {
    const h = (e) => { setPendingLiveChat((e && e.detail) || null); setActiveSection('livechat'); };
    window.addEventListener('atmos-open-livechat', h);
    return () => window.removeEventListener('atmos-open-livechat', h);
  }, []);

  // Deep-link an initiative via the window event (any host component can dispatch it).
  useEffect(() => {
    const h = (e) => {
      const d = (e && e.detail) || {};
      if (!d.id) return;
      setInitiativeDeepLink({ id: d.id, ...(d.tab ? { tab: d.tab } : {}) });
      setActiveSection('initiatives');
    };
    window.addEventListener('atmos-open-initiative', h);
    return () => window.removeEventListener('atmos-open-initiative', h);
  }, []);

  // Deep-link to a Pages page (e.g. the inbox meeting-card Transcript button opens the transcript page).
  useEffect(() => {
    const h = (e) => {
      const d = (e && e.detail) || {};
      if (!d.id) return;
      setPageDeepLink(d.id);
      setActiveSection('pages');
    };
    window.addEventListener('atmos-open-page', h);
    return () => window.removeEventListener('atmos-open-page', h);
  }, []);

  // ── URL ⇆ section sync ─────────────────────────────────────────────────────────────────────
  // The section state above stays the render source of truth; here we project it onto the browser
  // URL (so every section is a real, shareable, back/forward-able URL) and read the URL back on a
  // hard load or browser Back/Forward. Every app URL renders the SAME shell (one optional catch-all
  // route), so this never remounts the shell or the keep-alive Live chat.
  //
  // Signature of the place we last SETTLED on, in either direction. The reader skips a path it has
  // already applied (so popstate + the pathname effect firing for the SAME Back is harmless), and
  // the writer refreshes it so navigating away and coming back is still seen as a real move.
  const lastPlaceRef = useRef(null);

  // Seed the navigation stack the moment a workspace is entered (and re-seed on a switch): stamp the
  // CURRENT entry with our state so a Back that lands here restores exactly, and make it the BOTTOM
  // of the stack so an in-app Back can never walk out of the app.
  const seedKeyRef = useRef(null);
  useEffect(() => {
    if (!entered) { seedKeyRef.current = null; navStack.reset(null); return; }
    const key = String(activeWorkspaceId || '');
    if (seedKeyRef.current === key) return;
    seedKeyRef.current = key;
    let current = '/';
    try { current = window.location.pathname || '/'; } catch { /* ignore */ }
    const entry = { seq: navStack.nextSeq(), path: current, section: activeSection,
                    detailId: detailId || null, sub: detailSub || null,
                    settingsCat: settingsCategory || null, label: NAV_LABELS[activeSection] || activeSection };
    // Keep Next's own history payload — dropping it makes its router treat a later popstate as a
    // foreign entry and hard-navigate.
    try { window.history.replaceState({ ...(window.history.state || {}), __atmos: entry }, '', current); } catch { /* ignore */ }
    navStack.reset(entry);
    lastPlaceRef.current = placeSig(current, entry);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entered, activeWorkspaceId]);

  // WRITE: state → URL. Deliberately does NOT depend on `pathname`, so a Back/Forward (which changes
  // the URL first) can't be instantly overwritten.
  // PUSH vs REPLACE is decided by whether this is a different PLACE (section or open detail changed)
  // rather than merely a different section: opening a detail is a place you can go Back FROM, while
  // switching a detail's tab or a settings pane is not — that keeps browser Back meaningful without
  // one history entry per tab click.
  // Each entry also CARRIES the app state (`__atmos`), so restoring it on Back is a replay of what we
  // stored, not a lossy re-derivation from the path.
  useEffect(() => {
    if (!entered) return;
    const desired = pathForState({ section: activeSection, detailId, sub: detailSub, settingsCat: settingsCategory });
    let current = '/';
    try { current = window.location.pathname || '/'; } catch { /* ignore */ }
    if (desired === current) return;
    const here = { section: activeSection, detailId, sub: detailSub };
    const newPlace = placeKey(readEntry(current)) !== placeKey(here);
    const entry = { seq: navStack.nextSeq(), path: desired, section: activeSection,
                    detailId: detailId || null, sub: detailSub || null,
                    settingsCat: settingsCategory || null, label: NAV_LABELS[activeSection] || activeSection };
    urlWroteRef.current = true;   // the pathname change this causes is ours → the reader skips it
    try {
      const next = { ...(window.history.state || {}), __atmos: entry };   // preserve Next's internals
      if (newPlace) window.history.pushState(next, '', desired);
      else window.history.replaceState(next, '', desired);
    } catch { /* ignore */ }
    navStack.record(entry, newPlace ? 'push' : 'replace');
    lastPlaceRef.current = placeSig(desired, entry);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entered, activeSection, detailId, detailSub, settingsCategory]);

  // READ: URL → state. ONE implementation shared by the initial load, browser Back/Forward and any
  // router-driven pathname change, so all three restore identically. Idempotent (see lastPlaceRef),
  // which is what makes it safe for both readers below to fire for a single Back.
  const applyUrl = useCallback((path) => {
    const p = path || '/';
    const t = readEntry(p);
    if (!t || !t.section) return;
    const sig = placeSig(p, t);
    if (lastPlaceRef.current === sig) return;
    lastPlaceRef.current = sig;
    setActiveSection(t.section);
    // We are restoring the ENTIRE place from the URL, so stop the section-change effect below from
    // wiping the detail we are about to restore in the same commit.
    prevSectionRef.current = t.section;
    if (t.section === 'settings' || t.section === 'billing') {
      if (t.settingsCat) setSettingsCategory(t.settingsCat);
      setDetailId(null);
      setDetailSub(null);
      return;
    }
    // Route the URL's open detail (+ sub-tab) to the active section's inbound open-signal, so a hard
    // load / Back-Forward of /section/:id opens (or re-opens) that detail.
    const id = t.detailId || null, sub = t.sub || null;
    // Latch what we just restored, so the section's mount-time "nothing is open" echo can't undo it
    // (see reportOpen). Cleared for a list restore — there is nothing to protect.
    restoreRef.current = id ? { detailId: id, at: Date.now() } : null;
    setDetailId(id);
    setDetailSub(sub);
    if (!id) {
      // Back to a section's LIST while its detail is open: ask the section to close it, reusing the
      // very "go to my root" action it already registers for the breadcrumb — so this works for
      // every section that has one, with no per-section wiring here.
      const nav = getShellNav();
      if (nav.section === t.section && typeof nav.onRoot === 'function') nav.onRoot();
      return;
    }
    if (t.section === 'initiatives') {
      // sub = 'tab' or 'tab/entityId' → e.g. 'act/TASK-9', 'decide/SOL-3', 'validate/HYP-2'. The URL
      // tab is lowercase; the detail's tab values are Capitalized (DETAIL_TABS), so restore the case.
      const [tabSlug, entId] = String(sub || '').split('/');
      const dl = { id };
      if (tabSlug) dl.tab = tabSlug.charAt(0).toUpperCase() + tabSlug.slice(1);
      if (entId) {
        if (tabSlug === 'act') dl.taskId = entId;
        else if (tabSlug === 'decide') dl.solutionId = entId;
        else if (tabSlug === 'validate') dl.hypId = entId;
      } else {
        try { const q = new URLSearchParams(window.location.search).get('taskId'); if (q) dl.taskId = q; } catch { /* ignore */ }
      }
      setInitiativeDeepLink(dl);
    } else if (t.section === 'products') setProductDeepLink({ id, sub });
    else if (t.section === 'reports') setReportDeepLink(id);
    else if (t.section === 'pages') setPageDeepLink(id);
    else if (t.section === 'storage') setPendingStorageFile(id);
    else if (t.section === 'calendar') setPendingCalEvent(id);
    else if (t.section === 'livechat') setLiveChatOpenId(id);
    else if (t.section === 'data') setDataOpenNode(id);
    else if (t.section === 'help') setHelpDeepLink(id);
    else if (t.section === 'integrations') setIntegrationsDeepLink({ slug: id, tab: sub });
  }, []);

  // READER 1 — browser Back / Forward. This is the ONE that has to be right: a raw history.pushState
  // does not go through the Next app-router, so `usePathname()` never re-fires for OUR url writes —
  // which left `urlWroteRef` latched TRUE, and the user's next real Back was then swallowed by that
  // stale guard (measured: URL changed to /initiatives while the app kept rendering Products).
  // popstate fires for real traversals ONLY (never for our own push/replaceState), so reading
  // window.location here is both sufficient and unspoofable by our own writes.
  useEffect(() => {
    const onPop = () => {
      let path = '/';
      try { path = window.location.pathname || '/'; } catch { /* ignore */ }
      urlWroteRef.current = false;   // a real traversal — any pending "that change was ours" marker is stale
      let stored = null;
      try { stored = (window.history.state && window.history.state.__atmos) || null; } catch { /* ignore */ }
      navStack.syncToSeq(stored ? stored.seq : null);   // Back AND Forward both just move the pointer
      applyUrl(path);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [applyUrl]);

  // READER 2 — the initial load, plus any pathname change the Next router itself makes. Kept as a
  // second entry point (it is what restores a hard-loaded deep URL); `urlWroteRef` still stops our
  // own writes feeding back, and applyUrl's idempotence means overlapping with READER 1 is a no-op.
  useEffect(() => {
    if (urlWroteRef.current) { urlWroteRef.current = false; return; }
    applyUrl(pathname);
  }, [pathname, applyUrl]);

  // On a section CHANGE (not on mount, not on open/close within a section), forget the open-detail
  // id + sub so returning to a section starts on its list and doesn't leave a stale /section/:id in
  // the URL. prevSectionRef guards the initial hard-loaded detail id through mount.
  useEffect(() => {
    if (prevSectionRef.current === activeSection) return;
    prevSectionRef.current = activeSection;
    setDetailId(null);
    setDetailSub(null);
  }, [activeSection]);

  // Command-palette (⌘K) entity open — routes each search hit to its section's deep-link.
  const openEntity = (sec, deep = {}, item) => {
    if (sec === 'initiatives') { setDetailId(null); setDetailSub(null); setInitiativeDeepLink({ id: deep.id }); setActiveSection('initiatives'); return; }
    if (sec === 'tasks') {
      if (deep.iid) { setDetailId(null); setDetailSub(null); setInitiativeDeepLink({ id: deep.iid, tab: 'Act', taskId: deep.id }); setActiveSection('initiatives'); }
      else { setDetailId(null); setDetailSub(null); setActiveSection('tasks'); }
      return;
    }
    if (sec === 'calendar') { setDetailId(null); setDetailSub(null); setPendingCalEvent(deep.eid || null); setActiveSection('calendar'); return; }
    if (sec === 'data') { setDetailId(null); setDetailSub(null); setPendingDataFilter(deep.node_id ? { node_ids: [deep.node_id] } : null); setActiveSection('data'); return; }
    if (sec === 'livechat') { setDetailId(null); setDetailSub(null); setPendingLiveChat(deep || null); setActiveSection('livechat'); return; }
    // products · pages · team · storage · integrations · reports — jump to the section.
    // These carry NO deep-link state of their own, so they go through navigateTo like every other
    // in-app jump: without it the stale detailId of the section being LEFT is still set when the URL
    // WRITE effect runs, and the READ effect re-opens it as a detail of the section being ENTERED.
    navigateTo(sec || 'dashboard');
  };

  // A profile card's "Edit profile" (your own avatar) jumps to Settings → Profile.
  useEffect(() => {
    const h = (e) => openSettings((e && e.detail && e.detail.category) || 'profile');
    window.addEventListener('atmos-open-settings', h);
    return () => window.removeEventListener('atmos-open-settings', h);
  }, [openSettings]);

  // The profile-card enrichment cache is per-workspace (team members) → drop it on a switch.
  useEffect(() => { resetMemberCache(); }, [activeWorkspaceId]);

  // Presence — once inside the app, sync my status + heartbeat so others see me online, and poll the
  // statuses of users whose avatars are on screen. Stops (→ others see me go offline via the TTL) on exit.
  useEffect(() => {
    if (entered && session?.user?.id) { initPresence(session.user.id); return () => stopPresence(); }
    return undefined;
  }, [entered, session?.user?.id]);

  // Live Inbox unread count → the sidebar badge (was hardcoded). Polls on focus + every 45s, and
  // refreshes IMMEDIATELY when the Inbox reads/archives/deletes (via the `atmos-inbox-changed` event)
  // so the count stays in sync instead of lagging behind the poll.
  const [inboxCount, setInboxCount] = useState(0);
  useEffect(() => {
    if (!activeWorkspaceId) { setInboxCount(0); return undefined; }
    let alive = true;
    const tick = () => { inboxUnread().then((n) => { if (alive) setInboxCount(n || 0); }).catch(() => {}); };
    // The inbox dispatches `atmos-inbox-changed` after every read/archive/delete. If it carries the
    // new count in detail.unread, apply it INSTANTLY (optimistic) so the badge disappears the moment
    // the user clears it — the round-trip re-poll below then just reconciles. Without the detail the
    // badge lagged by one API round-trip (the "dot disappears late" bug).
    const onChanged = (e) => {
      const n = e && e.detail && typeof e.detail.unread === 'number' ? e.detail.unread : null;
      // A carried count comes from the user's OWN local read/archive/delete — it is authoritative,
      // so apply it and do NOT immediately re-poll: a poll racing the just-fired mark-read POST could
      // return the stale higher count and flicker the badge back up. The 45s poll + focus reconcile
      // any cross-device drift. Only re-poll when no count was carried (a bare/legacy trigger).
      if (n !== null) { if (alive) setInboxCount(n); return; }
      tick();
    };
    tick();
    const onFocus = () => { if (document.visibilityState !== 'hidden') tick(); };
    window.addEventListener('focus', onFocus);
    window.addEventListener('atmos-inbox-changed', onChanged);
    const t = setInterval(onFocus, 45000);
    return () => {
      alive = false; clearInterval(t);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('atmos-inbox-changed', onChanged);
    };
  }, [activeWorkspaceId]);

  // Live-chat unread total for the sidebar badge (Discord/Slack-style). The kept-alive LiveChatPage
  // holds the authoritative per-conversation unread map (kept fresh in real time by its WebSocket)
  // and broadcasts the summed total on `atmos-livechat-unread`; we mirror it here so the badge is
  // live from ANY section. A poll seeds it before LiveChatPage has emitted (e.g. right after entering).
  const [liveChatUnread, setLiveChatUnread] = useState(0);
  useEffect(() => {
    if (!activeWorkspaceId) { setLiveChatUnread(0); return undefined; }
    let alive = true;
    const onLc = (e) => {
      const n = e && e.detail && typeof e.detail.total === 'number' ? e.detail.total : null;
      if (n !== null && alive) setLiveChatUnread(n);
    };
    window.addEventListener('atmos-livechat-unread', onLc);
    getLiveChatUnread().then((m) => {
      if (!alive) return;
      const total = Object.values(m || {}).reduce((s, v) => s + (Number(v && v.unread) || 0), 0);
      setLiveChatUnread(total);
    }).catch(() => {});
    return () => { alive = false; window.removeEventListener('atmos-livechat-unread', onLc); };
  }, [activeWorkspaceId]);

  // Sections that render their OWN full-height layout (their own `.main` + `.view` + header/command
  // bar). They must be mounted DIRECTLY under `.app` — nesting them inside the shell's `.main`/`.view`
  // double-nests the columns and drops their content below the shell (the bug the user saw on Products
  // & Initiatives). Every other ("bare") section renders into the shell's `.view`.
  const SELF_LAYOUT = new Set(['products', 'initiatives', 'integrations', 'launches', 'help', 'pages']);
  const shell = (content) => {
    const self = SELF_LAYOUT.has(activeSection);
    const onLiveChat = activeSection === 'livechat' && !sectionBlocked('livechat');
    const onChat = activeSection === 'chat' && !sectionBlocked('chat');

    /* KEEP-ALIVE CHAT LAYER — the AI chat + Live chat, mounted ONCE and hidden (display:none)
       off-section so their in-memory threads, any in-flight streamed reply, and the live-chat
       WebSocket all survive a section switch. It is rendered as the FIRST CHILD of BOTH the
       settings `.app` and the normal `.app` at the SAME position, so React preserves the single
       instance even across the Settings short-circuit below (which otherwise replaces the whole
       tree and unmounted the chat — the "chat vanishes when I open Settings" bug). It sits INSIDE
       `.app`, so the `.app[data-route="chat"|"livechat"]` layout CSS still applies; `.shell-keep`
       gives it `order:9` so it lays out AFTER the master rail, and it only occupies space when its
       own section is active. */
    const keepAlive = (
      <div className="main shell-keep" style={{ display: (onChat || onLiveChat) ? undefined : 'none' }}>
        <div className="view">
          {entered && !sectionBlocked('livechat') && (
            <div style={{ display: onLiveChat ? 'contents' : 'none' }}>
              <LiveChatPage
                key={activeWorkspaceId}
                user={session?.user}
                workspaceName={activeWorkspace?.name}
                openTarget={pendingLiveChat}
                onConsumeOpen={() => setPendingLiveChat(null)}
                openConversationId={liveChatOpenId}
                onConsumeConversation={() => setLiveChatOpenId(null)}
                onOpenChange={onLiveChatOpenChange}
              />
            </div>
          )}
          {entered && !sectionBlocked('chat') && (
            <div style={{ display: onChat ? 'contents' : 'none' }}>
              <AiChatPage key={activeWorkspaceId} />
            </div>
          )}
        </div>
      </div>
    );

    /* SETTINGS IS ITS OWN DESTINATION (2026-07-21) — like Jira's or Amplitude's settings: it
       replaces the whole app chrome (master panel + breadcrumb bar) with a dedicated rail led by
       "Back to app". So it short-circuits the normal shell entirely rather than rendering into a
       section slot. `billing` rides along because SettingsPage owns that pane too.
       The keep-alive chat is rendered here TOO (first child), so opening Settings no longer
       unmounts the chat. */
    const inSettings = activeSection === 'settings' || activeSection === 'billing';
    // The nav-rail props, shared by BOTH branches so React keeps ONE MasterPanel instance across a
    // Settings open/close — it never remounts, so its `rail-in-left` enter animation never replays
    // (the glitch: Settings had no MasterPanel, so returning to the app remounted + re-animated it).
    const mpProps = {
      activeSection, onSectionChange: navigateTo, reviewCount: inboxCount, liveChatCount: liveChatUnread,
      workspaces, activeWorkspaceId, user: session?.user, onSwitchWorkspace,
      onAddWorkspace: () => setShowAddWorkspace(true), onDeleteWorkspace, onLeaveWorkspace, onLogout,
      onOpenAccount: () => openSettings('profile'), hiddenSections, theme, onToggleTheme: toggleTheme,
    };
    if (inSettings || settingsLeaving) {
      // `frozen` = the exit beat: we have already navigated away, but we keep rendering the
      // settings subtree we captured on the last settings paint so the slide-out shows SETTINGS
      // leaving rather than the destination section flashing inside `.app--settings`.
      // data-route is frozen too, so [data-route="settings"] rules can't flip mid-exit.
      const frozen = !inSettings && settingsLeaving;
      return (
        <div className="app atmos-app app--settings"
             data-route={frozen ? lastSettingsRef.current.route : activeSection}
             data-collapsed="0"
             data-leaving={frozen ? '1' : undefined}
             style={{ '--zoom': String(zoom) }}>
          {keepAlive}
          {/* Rail kept MOUNTED (display:none) at the SAME child index as the normal branch, so React
              preserves the single instance across Settings → no remount → no enter-animation replay. */}
          <MasterPanel {...mpProps} hidden />
          {/* No transition loader here — settings opens instantly (the loader was tried and
              removed 2026-07-21: it made a local nav change feel slower than it is). */}
          {frozen ? lastSettingsRef.current.node : content}
        </div>
      );
    }
    return (
      <div className="app atmos-app" data-route={activeSection} data-collapsed={sidebarCollapsed ? '1' : '0'} style={{ '--zoom': String(zoom) }}>
        {/* First child, SAME position as in the settings branch above, so React keeps this one
            instance mounted across a Settings open/close (the fix for chat vanishing). */}
        {keepAlive}
        {/* Same MasterPanel instance as the Settings branch (shared mpProps, same child index) — never
            remounts across a Settings open/close, so the rail-in-left enter animation only plays once. */}
        <MasterPanel {...mpProps} />
        {/* Shell main = TopBar + the single scrolling view, holding every "bare" section. When a
            self-layout section (or chat/livechat, now hoisted into `keepAlive`) owns the column it
            is display:none'd without taking a flex slot. */}
        <main className="main" style={(self || onChat || onLiveChat) ? { display: 'none' } : undefined}>
          {!self && !onChat && !onLiveChat && (
            <TopBar
              section={activeSection}
              onNavigate={navigateTo}
              onOpenEntity={openEntity}
              hiddenSections={hiddenSections}
            />
          )}
          <div className="view" key={`${activeWorkspaceId || 'none'}:${sectionNonce}`}>
            {!self && !onLiveChat && !onChat && content}
          </div>
        </main>
        {/* Self-layout sections render their own full-height layout — but now inside a `.main` with the
            global TopBar on top, so the breadcrumb + ⌘K search is CONSISTENT across every section. Their
            own layout root (`.split`/`.view`, all `flex:1;min-height:0`) fills the space below the TopBar.
            Keyed by workspace so a switch remounts + refetches. */}
        {self && (
          <main className="main" key={`${activeWorkspaceId || 'none'}:${sectionNonce}`} style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
            {/* Pages is a full document workspace with its own left rail + breadcrumb — the shell TopBar
                (Back + crumb) is redundant chrome there, so it's suppressed for pages only. */}
            {activeSection !== 'pages' && (
              <TopBar
                section={activeSection}
                onNavigate={navigateTo}
                onOpenEntity={openEntity}
                hiddenSections={hiddenSections}
              />
            )}
            {content}
          </main>
        )}
      </div>
    );
  };

  // ── Built pages (only when a workspace is entered) ──
  let content = null;
  if (entered) {
    // Generic route guard: a section the caller can't access renders a "no access" placeholder (the
    // bounce effect also moves them away — this prevents the section from mounting during the bounce).
    if (sectionBlocked(activeSection)) content = (
      <div className="view__pad"><p style={{ color: 'var(--text-2)', padding: 24 }}>You don’t have access to this section.</p></div>
    );
    else if (activeSection === 'dashboard') content = (
      <DashboardPage
        key={activeWorkspaceId}
        user={session?.user}
        onNavigate={navigateTo}
        onOpenEntity={openEntity}
        onOpenInitiative={(id) => { setDetailId(null); setDetailSub(null); setInitiativeDeepLink({ id }); setActiveSection('initiatives'); }}
        /* the Escalations / Decision-ready KPI cards open the LIST pre-scoped to exactly the rows
           they counted (filter = 'escalated' | 'decision_ready'); a falsy filter is the plain
           navigate the cards did before. */
        onOpenInitiatives={(filter) => { setDetailId(null); setDetailSub(null); if (filter) setInitiativeDeepLink({ filter }); setActiveSection('initiatives'); }}
        /* the dashboard's "My tasks" rows open the actual task — the SAME deep-link MyTasksPage
           uses below. They used to just navigate to the tasks section with default filters, which
           (because that board hid every non-nontech type) landed the user on a board that provably
           did not contain the row they had just clicked. */
        onOpenTask={(iid, taskId) => { setDetailId(null); setDetailSub(null); setInitiativeDeepLink({ id: iid, tab: 'Act', taskId }); setActiveSection('initiatives'); }}
      />
    );
    else if (activeSection === 'integrations') content = <IntegrationsPage theme={theme} onToggleTheme={toggleTheme} deepLink={integrationsDeepLink} onConsumeDeepLink={() => setIntegrationsDeepLink(null)} onOpenChange={reportOpen} onSubChange={setDetailSub} />;
    else if (activeSection === 'team') content = <TeamPage onUpgrade={() => setActiveSection('billing')} can={can} />;
    else if (activeSection === 'activity') content = <ActivityLog />;
    // BI — native charts + dashboards over this workspace's live graph (components/bi/)
    else if (activeSection === 'bi') content = <BiPage onNavigate={navigateTo} />;
    else if (activeSection === 'products') content = (
      <ProductsPage
        workspaceId={activeWorkspaceId}
        workspaceName={activeWorkspace?.name}
        theme={theme}
        onToggleTheme={toggleTheme}
        onNavigate={navigateTo}
        onOpenInitiative={(id) => { setDetailId(null); setDetailSub(null); setInitiativeDeepLink({ id }); setActiveSection('initiatives'); }}
        openId={productDeepLink}
        onConsumeOpen={() => setProductDeepLink(null)}
        onOpenChange={reportOpen}
        onSubChange={setDetailSub}
        can={can}
      />
    );
    else if (activeSection === 'initiatives') content = (
      <InitiativesPage
        workspaceId={activeWorkspaceId}
        onNavigate={navigateTo}
        deepLink={initiativeDeepLink}
        onDeepLinkConsumed={() => setInitiativeDeepLink(null)}
        onOpenChange={reportOpen}
        onSubChange={setDetailSub}
        can={can}
      />
    );
    // My tasks — the signed-in user's cross-initiative queue. Clicking a task deep-links into its
    // initiative's Act tab and opens that task's drawer (via the initiativeDeepLink {tab,taskId} path).
    else if (activeSection === 'tasks') content = (
      <MyTasksPage
        key={activeWorkspaceId}
        onOpenTask={(iid, taskId) => { setDetailId(null); setDetailSub(null); setInitiativeDeepLink({ id: iid, tab: 'Act', taskId }); setActiveSection('initiatives'); }}
      />
    );
    else if (activeSection === 'launches') content = (
      <LaunchesPage
        onOpenInitiative={(id) => {
          setInitiativeDeepLink({ id, tab: 'Measure' });
          setActiveSection('initiatives');
        }}
        can={can}
      />
    );
    else if (activeSection === 'reports') content = <ReportsPage openId={reportDeepLink} onConsumeOpen={() => setReportDeepLink(null)} onOpenChange={reportOpen} can={can} />;
    else if (activeSection === 'help') content = <HelpPage onNavigate={navigateTo} openId={helpDeepLink} onConsumeOpen={() => setHelpDeepLink(null)} onOpenChange={reportOpen} />;
    else if (activeSection === 'pages') content = <PagesPage key={activeWorkspaceId} onNavigate={(section, fileId) => { if (section === 'storage') setPendingStorageFile(fileId || null); navigateTo(section); }} openId={pageDeepLink} onConsumeOpen={() => setPageDeepLink(null)} onOpenChange={reportOpen} />;
    else if (activeSection === 'calendar') content = <CalendarPage key={activeWorkspaceId} openEventId={pendingCalEvent} onConsumeOpen={() => setPendingCalEvent(null)} onOpenChange={reportOpen} />;
    // Live chat is rendered PERSISTENTLY in the shell (kept mounted across section switches so its
    // WebSocket stays connected — background delivery + notifications). content stays null here.
    else if (activeSection === 'livechat') content = null;
    // AI chat (assistant-ui port) is also rendered persistently in the shell — content stays null.
    else if (activeSection === 'chat') content = null;
    else if (activeSection === 'inbox') content = (
      <InboxPage
        key={activeWorkspaceId}
        // `extra` carries a SPECIFIC target (solutionId / taskId) — InitiativesPage already reads
        // both off the deep link, so a notification can land on the exact row rather than the tab.
        onOpenInitiative={(id, tab, extra) => { setInitiativeDeepLink({ id, tab, ...(extra || {}) }); setActiveSection('initiatives'); }}
        onOpenCalendar={(eid) => { setPendingCalEvent(eid); setActiveSection('calendar'); }}
        onOpenLiveChat={(target) => { setPendingLiveChat(target); setActiveSection('livechat'); }}
        // Reconnect lands on the named integration. The state and its consumer already existed;
        // nothing was setting it from the inbox.
        onOpenIntegration={(slug) => { setIntegrationsDeepLink({ slug }); setActiveSection('integrations'); }}
        onNavigate={navigateTo}
      />
    );
    else if (activeSection === 'data') content = <DataPage openFilters={pendingDataFilter} onConsumeOpen={() => setPendingDataFilter(null)} openNodeId={dataOpenNode} onConsumeNode={() => setDataOpenNode(null)} onOpenChange={reportOpen} can={can} />;
    else if (activeSection === 'storage') content = <StoragePage key={activeWorkspaceId} onNavigate={navigateTo} openFileId={pendingStorageFile} onConsumeOpen={() => setPendingStorageFile(null)} onOpenChange={reportOpen} can={can} />;
    else if (activeSection === 'settings' || activeSection === 'billing') content = (
      <SettingsPage
        standalone
        initialCategory={activeSection === 'billing' ? 'billing' : settingsCategory}
        session={session}
        applyPayload={applyPayload}
        theme={theme}
        setTheme={setTheme}
        onLogout={onLogout}
        onSwitchWorkspace={onSwitchWorkspace}
        onAddWorkspace={() => setShowAddWorkspace(true)}
        onDeleteWorkspace={onDeleteWorkspace}
        onLeaveWorkspace={onLeaveWorkspace}
        onNavigate={navigateTo}
        can={can}
      />
    );
    else content = (
      <div >
        <h2>{NAV_LABELS[activeSection] || 'Coming soon'}</h2>
        <p>Coming soon — this section isn&apos;t built yet.</p>
      </div>
    );
  }

  // Add-a-workspace overlay (from the in-shell switcher) while already inside a workspace. It is
  // rendered AFTER the shell, so it must be a FIXED full-screen takeover (.auth-overlay) — otherwise
  // the onboarding (a normal min-height:100vh block) stacks BELOW the app instead of covering it.
  const addOverlay = showAddWorkspace ? (
    <div className="auth-overlay">
      <Onboarding
        user={session?.user}
        onSubmit={onWorkspaceSubmit}
        submitError={onbError}
        canCreate={canCreateWorkspace}
        company={session?.billing?.company}
        canCancel
        onCancel={() => setShowAddWorkspace(false)}
      />
    </div>
  ) : null;

  // ── Gate: auth → choose / create a workspace → the shell ──
  let gate;
  if (authLoading) {
    gate = <VernaisLoader kind="boot" />;
  } else if (pendingPasswordReset) {
    gate = <AuthFlow onAuthed={onAuthed} initialResetToken={pendingPasswordReset}
      onResetConsumed={() => setPendingPasswordReset('')} />;
  } else if (!session || !session.user) {
    // Open signup / login — anyone can create an account (exactly as the app always did).
    gate = <AuthFlow onAuthed={onAuthed} />;
  } else if (!session.user.email_verified && !pendingInvite) {
    // Step 1 — EMAIL VERIFICATION (hard gate): a new email/password account must enter the 6-digit code
    // emailed to it before anything else. Google accounts arrive email_verified and skip this; an
    // email-invited teammate (pendingInvite) is trusted via the invite. Refreshed payload advances.
    gate = <EmailVerify user={session.user} initialDevCode={signupDevCode} onVerified={applyPayload} onLogout={onLogout} />;
  } else if (!session.user.code_verified && !pendingInvite) {
    // Invite-only ACTIVATION: a freshly-created account is LOCKED until it redeems a single-use access
    // code once (which permanently authorizes the email). An email-invited teammate (pendingInvite) is
    // already authorized and skips this. verify-code returns the refreshed payload (code_verified=true),
    // applyPayload updates the session, and the gate advances.
    gate = <CodeVerify user={session.user} onVerified={applyPayload} onLogout={onLogout} />;
  } else if (session.billing?.company?.requires_email_verification && !pendingInvite) {
    gate = <DomainVerification user={session.user} onVerified={applyPayload} onLogout={onLogout} />;
  } else if (session.billing?.enabled && session.billing?.needs_plan) {
    // A personal account has no shared company billing principal, so selecting its own plan is a
    // hard prerequisite for BOTH creating and joining a workspace.  A pending invite waits above
    // and is accepted only after this transition. Company members never reach this picker.
    gate = <PlanSelection user={session.user} onSelected={applyPayload} onLogout={onLogout} />;
  } else if (!session.user?.onboarded && !pendingInvite) {
    // Account-level profile setup (name · avatar · role · bio), once, after the plan is chosen and
    // before any workspace. Marks the account onboarded; the refreshed payload advances the gate.
    gate = <ProfileSetup user={session.user} onCompleted={applyPayload} onLogout={onLogout} />;
  } else if (pendingInvite) {
    // Accepting an email invitation → land straight in the workspace (no plan picker, no onboarding flash).
    gate = <VernaisLoader kind="switch" />;
  } else if (!entered) {
    // After login or a delete: PICK an existing workspace, or open the create/join form. With no
    // workspaces (or when the user chose "create"), show the Onboarding form directly.
    gate = (workspaces.length === 0 || creating) ? (
      <Onboarding
        user={session.user}
        onSubmit={onWorkspaceSubmit}
        submitError={onbError}
        canCreate={canCreateWorkspace}
        company={session?.billing?.company}
        canCancel={workspaces.length > 0}
        onCancel={() => setCreating(false)}
        onLogout={onLogout}
      />
    ) : (
      <WorkspaceSelect
        user={session.user}
        workspaces={workspaces}
        onEnter={onEnterWorkspace}
        onCreate={() => setCreating(true)}
        onLogout={onLogout}
        canCreate={canCreateWorkspace}
        company={session?.billing?.company}
      />
    );
  } else if (activeWorkspaceId && !iamReady) {
    // Security boundary: never render a workspace while its active principal/tenant policy is
    // unknown.  Normally this is instantaneous because _session_payload includes the snapshot;
    // it also safely covers an API hiccup or an old server during a rolling deploy.
    gate = <VernaisLoader kind="switch" />;
  } else {
    // Remember the settings subtree so the leaving beat renders SETTINGS inside `.app--settings`,
    // not the destination section. Same element type + props ⇒ React keeps it mounted.
    if (activeSection === 'settings' || activeSection === 'billing') {
      lastSettingsRef.current = { node: content, route: activeSection };
    }
    gate = shell(content);
  }

  return (
    <>
      {gate}
      {entered && addOverlay}
      {showAccount && session?.user && (
        <AccountModal
          user={session.user}
          onClose={() => setShowAccount(false)}
          onLogout={() => { setShowAccount(false); onLogout(); }}
        />
      )}
      {transition && <WorkspaceTransition key="wst" {...transition} />}
      <NotifyHost />
      <MeetingHost />
      {entered && session?.user && <ProfileCardHost meId={session.user.id} />}
    </>
  );
}
