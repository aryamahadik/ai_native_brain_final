'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import authApi from '@/lib/authApi';
import { WEEKDAYS_FULL } from '@/components/calendar/calUtils';
import { back as navBack } from '@/lib/navStack';
import workspaceApi from '@/lib/workspaceApi';
import codebaseApi from '@/lib/codebaseApi';
import billingApi from '@/lib/billingApi';
import { PRICING_VISIBLE, PRICE_SOON } from '@/lib/pricing';
import PlanSelection from '@/components/billing/PlanSelection';
import PermissionEditor from '@/components/iam/PermissionEditor';
import { iamApi } from '@/lib/iamApi';
import '@/components/iam/permissions.css';
import WorkflowsEditor from '@/components/products/WorkflowsEditor';
import { listProducts } from '@/lib/productsApi';
import IdentityGrid from '@/components/identity/IdentityGrid';
import { Avatar, isPhotoId } from '@/lib/avatars';
import { WorkspaceLogo, isPhotoLogo } from '@/lib/workspaceLogos';
import '@/components/settings/settings.css';
import { confirmDialog } from '@/lib/notify';
import { NOTIF_SETTINGS, getNotifPrefs, setNotifPref, desktopPermission, requestDesktopPermission } from '@/lib/notifications';
import { PRESENCE_OPTIONS, getPresence, setPresence, onPresence } from '@/lib/presence';
import { getRailFixed, setRailFixed } from '@/lib/railPrefs';
import { ACCENT_COLORS, DEFAULT_ACCENT, applyAccent, getStoredAccent } from '@/components/settings/accent';
import {
  Button, IconButton, Chip, SegmentedControl, Switch, Select, Modal,
  Field, EmptyState, Skeleton, Spinner, Icon,
  SubnavShell, SubnavGroup, SubItem,
} from '@/components/atmos-ui';

// Render the generated art inside an existing avatar box: drop the color fallback + clip to its radius.
const ART_BOX = { background: 'transparent', overflow: 'hidden', padding: 0, borderColor: 'transparent' };

/* ─────────────────────────────────────────────────────────────────────────────
   Settings — the comprehensive control center: account, workspace, team & roles,
   invitations, plan & usage, and personal preferences. A left rail navigates
   panes; each pane is grounded in the live session + backend (auth/workspaces/team)
   so every control actually does something.

   Ported onto the Atmosphor reference design (atmos-react/app/(app)/settings +
   billing): a sticky left SettingsNav (pset-nav / pset-item, active = --fill-2 +
   ink, danger item = --danger), a focused content column of `.set-sec` cards, a
   `.set-id` account/workspace summary strip, `.set-row` toggle/device rows, and
   the billing pane reproduced from the reference's `.bill__plan` hero + `.bill__cap`
   usage meters. Interactive bits go through atmos-ui only — no native <select>.
   ──────────────────────────────────────────────────────────────────────────── */

// NOTE: the reference (atmos-react/app/(app)/settings/page.tsx) also has an "API keys"
// pane (ApiPane, mock create/revoke). Not ported here — it needs a real backend
// (key issuance/storage/scopes/revocation) that doesn't exist yet in this app. Follow-up:
// add auth/routes.py endpoints for API key CRUD, then a NAV entry + pane here that calls them.
// Do not fabricate a frontend-only mock for it.
const NAV = [
  { group: 'Account', items: [
    { id: 'profile',       label: 'Profile',           icon: 'team' },
    { id: 'security',      label: 'Login & security',  icon: 'settings' },
    { id: 'notifications', label: 'Notifications',     icon: 'bell' },
  ] },
  { group: 'Workspace', items: [
    { id: 'workspace',     label: 'General',           icon: 'grid' },
    { id: 'permissions',   label: 'Members & permissions', icon: 'users' },
    { id: 'workflows',     label: 'Workflows',         icon: 'share' },
    { id: 'codebase',      label: 'Codebase',          icon: 'file' },
    { id: 'invitations',   label: 'Invitations',       icon: 'link' },
    { id: 'billing',       label: 'Plan & usage',      icon: 'card' },
  ] },
  { group: 'Preferences', items: [
    { id: 'appearance',    label: 'Appearance',        icon: 'moon' },
    { id: 'schedule',      label: 'Working hours',     icon: 'calendar' },
  ] },
];
const ALL_IDS = NAV.flatMap((g) => g.items.map((i) => i.id));

const fmtDate = (iso) => {
  if (!iso) return '';
  // Backend timestamps are UTC but carry no zone marker (auth.store.now_iso writes
  // "2026-08-03T12:00:00"), and bare `new Date(...)` on that reads it as LOCAL time — so the value was
  // being shifted by the viewer's offset before being rendered back into their local zone. Mark it as
  // UTC first; toLocaleDateString then does the (correct) conversion.
  let s = String(iso).trim().replace(' ', 'T');
  if (s.includes('T') && !/[zZ]$/.test(s) && !/[+-]\d\d:?\d\d$/.test(s)) s += 'Z';
  const d = new Date(s);
  if (isNaN(d)) return '';
  return d.toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' });
};
const fmtNum = (n) => (n == null ? '' : Number(n).toLocaleString());
// No roles anymore — a person is either the workspace Owner (creator) or a Member whose exact
// permissions the owner assigns. Any legacy role key falls back to 'Member'.
const ROLE_LABEL = { owner: 'Owner', created: 'Owner' };

/* ─── THE FOUR LAYOUT PRIMITIVES ─────────────────────────────────────────────
   Every pane is built from exactly these, and none of them takes a style prop.
   That is the whole point: the panes used to hand-roll their spacing with inline
   styles, so each one drifted a few pixels from the next (different label sizes,
   different gaps, headings at three different weights). Structure lives here; the
   measurements live in views.css. Add a modifier before you add a style={{}}.
   ──────────────────────────────────────────────────────────────────────────── */

/* The pane shell — owns the one vertical rhythm every pane shares. */
function Pane({ children }) {
  return <div className="set-pane">{children}</div>;
}

/* The single heading of a pane. Was a `.set-sec__head` with its border/padding/margin
   reset inline — i.e. a card head pretending not to be one. It has its own class now. */
function PaneHeader({ eyebrow, title, desc }) {
  return (
    <header className="set-phead">
      {eyebrow && <div className="eyebrow eyebrow--accent">{eyebrow}</div>}
      <h1 className="set-phead__t">{title}</h1>
      {desc && <p className="set-phead__d">{desc}</p>}
    </header>
  );
}

/* A labelled control line inside a Section. `stack` puts the control under the label
   for wide inputs (textarea, full-width Select). */
function Row({ label, help, children, htmlFor, stack }) {
  return (
    <div className={`set-row${stack ? ' set-row--stack' : ''}`}>
      <div className="set-row__lead">
        <label htmlFor={htmlFor} className="set-row__l">{label}</label>
        {help && <span className="set-row__h">{help}</span>}
      </div>
      <div className="set-row__ctl">{children}</div>
    </div>
  );
}

/* One card. `danger` tints the frame + heading; `footer` gets a divided action strip. */
function Section({ title, desc, children, footer, danger }) {
  return (
    <section className={`set-sec${danger ? ' set-sec--danger' : ''}`}>
      {(title || desc) && (
        <div className="set-sec__head">
          {title && <h2 className="set-sec__t">{title}</h2>}
          {desc && <p className="set-sec__desc">{desc}</p>}
        </div>
      )}
      {children}
      {footer && <div className="set-sec__foot">{footer}</div>}
    </section>
  );
}

/* Two Sections side by side. NOT `.set-2col` — that is the FORM-FIELD grid (14px gutter,
   align-items:start), and reusing it for cards gave the pairs a tighter gutter than the
   stacked cards above them plus ragged bottom edges where the two cards differed in height.
   The grid aligns START (row stretch made expanding one card grow its neighbor — the old
   avatar-picker bug); `minh` gives BOTH cards the same static min-height when the pair's
   collapsed contents differ, so their bottom edges still line up at rest. */
function Duo({ children, minh }) {
  return <div className="set-duo" style={minh ? { '--duo-minh': `${minh}px` } : undefined}>{children}</div>;
}

/* ── photo upload ────────────────────────────────────────────────────────────
   Upload a REAL picture as your avatar, or a real image as the workspace logo.
   An ADDITION to the generated-art pickers, never a replacement: the id the
   backend returns (`ph:<hex>`) lives in the same column as `a42` / `wa3`, so
   picking a character afterwards simply switches back.

   The flow is stage-then-confirm like the pickers around it: choosing a file
   shows a live local preview (an object URL — no upload yet), and only "Use
   this photo" sends it. Every failure is reported INLINE (house rule: no
   browser popups), including the client-side type/size checks that stop an
   obviously-bad file before it crosses the network. */
const PHOTO_MAX_BYTES = 5 * 1024 * 1024;
const PHOTO_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
const PHOTO_API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000';

function PhotoUpload({ endpoint, label = 'Upload photo', disabled, hint, onUploaded, onRemove, canRemove }) {
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const inputRef = useRef(null);

  // Revoke the object URL when the staged file changes or the pane unmounts — an un-revoked blob
  // URL keeps the whole image alive in memory for the life of the document.
  useEffect(() => {
    if (!file) { setPreview(''); return undefined; }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  function clear() {
    setFile(null); setErr('');
    if (inputRef.current) inputRef.current.value = '';   // let the SAME file be re-picked
  }

  function pick(e) {
    const f = e.target.files?.[0];
    if (!f) return;
    setErr('');
    if (!PHOTO_TYPES.includes(f.type)) {
      setFile(null); setErr('Unsupported file type — choose a PNG, JPEG, GIF or WebP image.');
      if (inputRef.current) inputRef.current.value = '';
      return;
    }
    if (f.size > PHOTO_MAX_BYTES) {
      setFile(null); setErr(`That image is ${(f.size / (1024 * 1024)).toFixed(1)} MB — the limit is 5 MB.`);
      if (inputRef.current) inputRef.current.value = '';
      return;
    }
    setFile(f);
  }

  async function upload() {
    if (!file || busy) return;
    setBusy(true); setErr('');
    const body = new FormData();
    body.append('file', file, file.name);
    try {
      // Multipart, so no Content-Type header (the browser sets the boundary). credentials is
      // explicit rather than relying on the lib/apiFetch shim, since this is a raw fetch.
      const res = await fetch(`${PHOTO_API_BASE}${endpoint}`, { method: 'POST', credentials: 'include', body });
      let data = null;
      try { data = await res.json(); } catch { /* empty body */ }
      if (!res.ok) throw new Error((data && (data.detail || data.message)) || `Upload failed (${res.status})`);
      clear();
      onUploaded?.(data);
    } catch (e) {
      setErr(e.message || 'Could not upload that image.');
    } finally { setBusy(false); }
  }

  return (
    <div className="set-up">
      {err && (
        <div className="set-up__err" role="alert">
          <Icon name="alertTriangle" size={13} />
          <span>{err}</span>
        </div>
      )}
      {file ? (
        <div className="set-up__preview">
          {/* square, matching the identity tiles it sits beside (both render rounded={false}) */}
          <img className="set-up__thumb" src={preview} alt="" />
          <div className="set-up__meta">
            <span className="set-up__name" title={file.name}>{file.name}</span>
            <span className="set-up__size">{(file.size / 1024).toFixed(0)} KB</span>
          </div>
          <div className="set-up__actions">
            <Button variant="ghost" size="sm" disabled={busy} onClick={clear}>Cancel</Button>
            <Button variant="accent" size="sm" disabled={busy} onClick={upload}>
              {busy ? 'Uploading…' : 'Use this photo'}
            </Button>
          </div>
        </div>
      ) : (
        <div className="set-up__row">
          <label className="set-up__btn" aria-disabled={disabled ? 'true' : undefined}>
            <Icon name="upload" size={13} />
            <span>{label}</span>
            <input ref={inputRef} type="file" className="set-up__input" disabled={disabled}
              accept={PHOTO_TYPES.join(',')} onChange={pick} />
          </label>
          {canRemove && (
            <button type="button" className="set-up__link" disabled={disabled || busy} onClick={onRemove}>
              Remove photo
            </button>
          )}
        </div>
      )}
      {hint && !file && <span className="set-up__hint">{hint}</span>}
    </div>
  );
}

export default function SettingsPage({
  standalone = false,   // full-screen shell with its own rail + "Back to app" (AppShell passes this)
  session,
  applyPayload,
  theme = 'dark',
  setTheme,
  onLogout,
  onSwitchWorkspace,
  onAddWorkspace,
  onDeleteWorkspace,
  onLeaveWorkspace,
  onNavigate,
  initialCategory = 'profile',
  can = () => true,
}) {
  const user = session?.user || {};
  const workspaces = session?.workspaces || [];
  const activeWorkspaceId = session?.active_workspace_id || null;
  const activeWorkspace = workspaces.find((w) => w.id === activeWorkspaceId) || null;

  const [cat, setCat] = useState(ALL_IDS.includes(initialCategory) ? initialCategory : 'profile');
  useEffect(() => { if (ALL_IDS.includes(initialCategory)) setCat(initialCategory); }, [initialCategory]);

  // Gate workspace-admin panes by permission; personal panes remain available to every member.
  const PANE_PERM = {
    workspace: 'workspace.settings', permissions: 'team.manage',
    workflows: 'workspace.settings', invitations: 'team.manage', codebase: 'codebase.manage',
  };
  const visibleNav = NAV
    .map((g) => ({ ...g, items: g.items.filter((it) => !PANE_PERM[it.id] || can(PANE_PERM[it.id])) }))
    .filter((g) => g.items.length);
  useEffect(() => { if (cat && PANE_PERM[cat] && !can(PANE_PERM[cat])) setCat('profile'); }, [cat, can]);

  // ── toast ──
  const [toast, setToast] = useState(null);   // {kind, msg}
  const toastTimer = useRef(null);
  const notify = useCallback((msg, kind = 'ok') => {
    setToast({ msg, kind });
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3200);
  }, []);
  useEffect(() => () => clearTimeout(toastTimer.current), []);

  const activeNav = NAV.flatMap((g) => g.items).find((i) => i.id === cat) || null;
  const activeGroup = NAV.find((g) => g.items.some((i) => i.id === cat))?.group || '';

  /* STANDALONE SETTINGS SHELL (2026-07-21) — Settings is its own destination, like Jira's or
     Amplitude's: it replaces the app chrome entirely with a dedicated rail led by "Back to app",
     rather than sitting inside the normal section layout. `standalone` is passed by AppShell;
     the Settings-embedded contexts (and any future inline use) keep the original layout. */
  const railNav = (
    <nav className="set-rail" aria-label="Settings">
      {/* Back to WHERE YOU CAME FROM, not to a hardcoded Dashboard: opening Settings from Act and
          closing it used to dump you on the Dashboard, losing your place. Walks the browser history
          (lib/navStack) so it agrees with the browser's own Back; the old hardcoded jump survives as
          the FALLBACK, for the case where Settings was opened directly by URL and there is no
          previous in-app place. */}
      <button type="button" className="set-rail__back" onClick={() => navBack(() => onNavigate?.('dashboard'))}>
        <Icon name="back" size={15} />
        <span>Back to app</span>
      </button>
      {/* WHICH workspace you are configuring is context, not a page title. It used to be a
          right-aligned logo+name inside a `.phead` that ALSO said "CONTROL CENTER / Settings" —
          so every pane rendered two stacked headers, one of them repeating the rail. It belongs
          here, next to the navigation it scopes. */}
      <div className="set-rail__ws">
        <span style={ART_BOX} className="set-rail__wslogo">
          <WorkspaceLogo id={activeWorkspace?.logo} seed={activeWorkspace?.slug || activeWorkspace?.name} size={26} rounded={false} />
        </span>
        <span className="set-rail__wsname">{activeWorkspace?.name || 'Workspace'}</span>
      </div>
      <div className="set-rail__scroll">
        {visibleNav.map((g) => (
          <div className="set-rail__group" key={g.group}>
            <div className="set-rail__gtitle">{g.group}</div>
            {g.items.map((it) => (
              <button
                type="button"
                key={it.id}
                className={`set-rail__item${cat === it.id ? ' is-active' : ''}`}
                aria-current={cat === it.id ? 'page' : undefined}
                onClick={() => setCat(it.id)}
              >
                <span className="set-rail__ico"><Icon name={it.icon} size={15} /></span>
                <span>{it.label}</span>
              </button>
            ))}
          </div>
        ))}
      </div>
      <button type="button" className="set-rail__item set-rail__item--danger" onClick={async () => {
        if (await confirmDialog('You’ll need to sign in again to get back in.', { title: 'Sign out?', confirmLabel: 'Sign out' })) onLogout();
      }}>
        <span className="set-rail__ico"><Icon name="logout" size={15} /></span>
        <span>Sign out</span>
      </button>
    </nav>
  );

  return (
    <div className={standalone ? 'set-shell' : 'view__pad set'}>
      <div className={standalone ? 'set-shell__body' : 'psettings'}>
        {standalone ? railNav : (
        <SubnavShell title="Settings">
          {visibleNav.flatMap((g) => [
            <SubnavGroup key={g.group}>{g.group}</SubnavGroup>,
            ...g.items.map((it) => (
              <SubItem
                key={it.id}
                label={it.label}
                icon={it.icon}
                active={cat === it.id}
                aria-current={cat === it.id ? 'page' : undefined}
                onClick={() => setCat(it.id)}
              />
            )),
          ])}
          <SubItem label="Sign out" icon="logout" className="subitem--danger" onClick={async () => {
            if (await confirmDialog('You’ll need to sign in again to get back in.', { title: 'Sign out?', confirmLabel: 'Sign out' })) onLogout();
          }} />
        </SubnavShell>
        )}

        {/* EVERY pane renders exactly one <Pane>: a PaneHeader (eyebrow · h1 · optional lede)
            followed by <Section> cards. No pane carries its own heading markup — that is what
            made Members & permissions read a size and weight apart from the other eight. */}
        <main className="set-main">
          {cat === 'profile' && (
            <ProfilePane user={user} activeWorkspace={activeWorkspace} applyPayload={applyPayload} notify={notify} onLogout={onLogout} />
          )}
          {cat === 'security' && <SecurityPane user={user} notify={notify} onLogout={onLogout} />}
          {cat === 'notifications' && <NotificationsPane notify={notify} />}
          {cat === 'workspace' && (
            <WorkspacePane session={session} applyPayload={applyPayload} notify={notify}
              onSwitchWorkspace={onSwitchWorkspace} onAddWorkspace={onAddWorkspace}
              onDeleteWorkspace={onDeleteWorkspace} onLeaveWorkspace={onLeaveWorkspace} />
          )}
          {cat === 'permissions' && (
            <Pane>
              <PaneHeader eyebrow="Workspace" title="Members & permissions" />
              <CalendarPrivacyCard notify={notify} />
              <PermissionEditor />
            </Pane>
          )}
          {cat === 'schedule' && (
            <WorkingHoursPane user={user} applyPayload={applyPayload} notify={notify} />
          )}
          {cat === 'workflows' && (
            <WorkflowsSettingsPane activeWorkspaceId={activeWorkspaceId} onNavigate={onNavigate} can={can} />
          )}
          {cat === 'codebase' && (
            <CodebaseSettingsPane activeWorkspaceId={activeWorkspaceId} onNavigate={onNavigate} notify={notify} can={can} />
          )}
          {cat === 'invitations' && (
            <InvitationsPane activeWorkspaceId={activeWorkspaceId} notify={notify} onNavigate={onNavigate} can={can} />
          )}
          {cat === 'billing' && (
            <BillingPane session={session} activeWorkspaceId={activeWorkspaceId} onNavigate={onNavigate} applyPayload={applyPayload} />
          )}
          {cat === 'appearance' && <AppearancePane theme={theme} setTheme={setTheme} notify={notify} />}
        </main>
      </div>

      {toast && (
        <div className="savebar" role="status" style={{ transform: 'translateX(-50%)' }}>
          <span className="savebar__dot" style={toast.kind === 'err' ? { background: 'var(--danger)' } : undefined} />
          <span className="savebar__t">{toast.msg}</span>
        </div>
      )}
    </div>
  );
}

/* ── Workflows — the per-product workflow editor, homed here in the main Settings.
      Workflows live ON a product, so the pane leads with a product picker; the editor
      itself (Workflows | Templates | Official + persistence) is the shared
      components/products/WorkflowsEditor. ── */
function WorkflowsSettingsPane({ activeWorkspaceId, onNavigate, can = () => false }) {
  const [products, setProducts] = useState(null);   // null = loading
  const [selId, setSelId] = useState(null);
  useEffect(() => {
    let alive = true;
    setProducts(null); setSelId(null);
    listProducts()
      .then((ps) => { if (!alive) return; setProducts(ps); setSelId(ps[0]?.id || null); })
      .catch(() => { if (alive) setProducts([]); });
    return () => { alive = false; };
  }, [activeWorkspaceId]);
  const selected = (products || []).find((p) => p.id === selId) || null;

  return (
    <Pane>
      <PaneHeader eyebrow="Workspace" title="Workflows" />
      {products === null ? (
        <Section><Spinner size={16} /> <span className="muted set-val">Loading products…</span></Section>
      ) : products.length === 0 ? (
        <Section>
          <EmptyState icon="layers" title="No products yet">
            Workflows are configured per product. Create one in the Products section first.
          </EmptyState>
          {/* Same gate the Products section itself is behind — a jump the shell will refuse is a
              button that does nothing, which is exactly what used to read as "it went nowhere". */}
          {can('products.view') ? (
            <div className="row" style={{ justifyContent: 'center', marginTop: 12 }}>
              <Button onClick={() => onNavigate && onNavigate('products')}>Go to Products</Button>
            </div>
          ) : null}
        </Section>
      ) : (
        <>
          <div className="row gap3" style={{ alignItems: 'center' }}>
            <span className="label">Product</span>
            <Select value={selId || ''} onChange={setSelId} placeholder="Product" width={280}
              options={products.map((p) => ({ value: p.id, label: `${p.name}${p.area ? ` · ${p.area}` : ''}` }))} />
            <span className="faint mono set-note">{(selected?.workflows || []).length} workflow{(selected?.workflows || []).length === 1 ? '' : 's'}</span>
          </div>
          {selected && (
            <WorkflowsEditor
              key={selected.id}
              product={selected}
              onProductUpdated={(u) => setProducts((ps) => (ps || []).map((p) => (p.id === u.id ? { ...p, ...u } : p)))}
            />
          )}
        </>
      )}
    </Pane>
  );
}

/* ── Codebase — the ONE approved GitHub repo Act may inspect ───────────────── */
function CodebaseSettingsPane({ activeWorkspaceId, onNavigate, notify, can = () => false }) {
  const [status, setStatus] = useState(null);
  const [repos, setRepos] = useState(null);
  const [selected, setSelected] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setStatus(null); setRepos(null); setError('');
    try {
      const s = await codebaseApi.status();
      setStatus(s);
      setSelected(s?.repo?.full_name || '');
      if (s?.connected) {
        try {
          const r = await codebaseApi.githubRepositories();
          setRepos(r.repos || []);
        } catch (e) { setRepos([]); setError(e.message || 'Could not load GitHub repositories.'); }
      } else setRepos([]);
    } catch (e) { setStatus({ ok: false }); setRepos([]); setError(e.message || 'Could not load codebase settings.'); }
  }, []);
  useEffect(() => { load(); }, [load, activeWorkspaceId]);

  const save = async () => {
    if (!selected) return;
    setBusy(true); setError('');
    try {
      const r = await codebaseApi.select(selected);
      setStatus((s) => ({ ...(s || {}), repo: r.repo, connected: true }));
      notify(`Act will analyze ${r.repo?.full_name || selected}.`);
    } catch (e) { setError(e.message || 'Could not save the codebase.'); }
    finally { setBusy(false); }
  };
  const clear = async () => {
    if (!(await confirmDialog('Technical tasks will be blocked until a repository is selected again.', { title: 'Clear approved codebase?', confirmLabel: 'Clear', danger: true }))) return;
    setBusy(true); setError('');
    try {
      await codebaseApi.clear();
      setStatus((s) => ({ ...(s || {}), repo: null })); setSelected('');
      notify('Approved codebase cleared.');
    } catch (e) { setError(e.message || 'Could not clear the codebase.'); }
    finally { setBusy(false); }
  };

  const active = status?.repo;
  return (
    <Pane>
      <PaneHeader eyebrow="Workspace security" title="Codebase" />
      <Section title="Approved repository"
        desc="Technical tasks are never grounded against Vernais’s own server source. If no repository is selected, Act stops before creating a technical task.">
        {status === null ? <Skeleton height={54} /> : !status?.connected ? (
          <EmptyState icon="layers" title="Connect GitHub first">
            Connect the workspace GitHub integration, then return here to choose a repository.
            {/* Same gate the Integrations section itself is behind — otherwise this offers a jump the
                shell will refuse, which used to read as "it just went to the dashboard". */}
            {can('integrations.manage') ? (
              <div style={{ marginTop: 12 }}><Button onClick={() => onNavigate?.('integrations')}>Open Integrations</Button></div>
            ) : null}
          </EmptyState>
        ) : (
          <div className="col gap3">
            <Row label="GitHub repository" help="Only repositories available to the connected workspace GitHub account are shown." stack>
              <Select value={selected} onChange={setSelected} placeholder={repos === null ? 'Loading repositories…' : 'Select a repository'}
                width="100%" options={(repos || []).map((r) => ({ value: r.full_name, label: `${r.full_name}${r.private ? ' · private' : ''}`, sub: `default: ${r.default_branch || 'main'}` }))} />
            </Row>
            {active && <div className="set-row" style={{ alignItems: 'flex-start' }}>
              <div className="col gap1"><span className="strong set-val">Currently approved</span><span className="mono faint set-note">{active.full_name} · {active.default_branch || 'main'}</span></div>
              <span className="chip">Act only</span>
            </div>}
            {error && <div className="faint" style={{ color: 'var(--danger)', fontSize: 'var(--t-xs)' }}>{error}</div>}
            <div className="row gap2" style={{ flexWrap: 'wrap' }}>
              <Button variant="primary" disabled={busy || !selected || selected === active?.full_name} onClick={save}>{busy ? 'Saving…' : 'Save repository'}</Button>
              {active && <Button variant="ghost" disabled={busy} onClick={clear}>Clear</Button>}
            </div>
          </div>
        )}
      </Section>
      <Section title="Temporary analysis storage" desc="When Act analyzes code, it creates a read-only temporary checkout isolated to the requesting workspace and user. It is removed automatically after one hour; to analyze it again, clone it again.">
        <div className="faint" style={{ fontSize: 'var(--t-sm)', lineHeight: 1.55 }}>
          Repository files are treated as untrusted data. The AI cannot switch to a local server checkout, another workspace’s checkout, or a repository that was not explicitly approved for Act.
        </div>
      </Section>
    </Pane>
  );
}

/* ── Profile ───────────────────────────────────────────────────────────────── */
function ProfilePane({ user, activeWorkspace, applyPayload, notify, onLogout }) {
  const [name, setName] = useState(user.name || '');
  const [savingName, setSavingName] = useState(false);
  useEffect(() => { setName(user.name || ''); }, [user.name]);
  const nameDirty = name.trim() && name.trim() !== (user.name || '');

  // Role/title + a short "about" description — shown on your profile card to everyone in the workspace.
  const [title, setTitle] = useState(user.title || '');
  const [bio, setBio] = useState(user.bio || '');
  const [savingAbout, setSavingAbout] = useState(false);
  useEffect(() => { setTitle(user.title || ''); setBio(user.bio || ''); }, [user.title, user.bio]);
  const aboutDirty = title.trim() !== (user.title || '') || bio.trim() !== (user.bio || '');
  async function saveAbout() {
    if (!aboutDirty) return;
    setSavingAbout(true);
    try { applyPayload(await authApi.updateProfile({ title: title.trim(), bio: bio.trim() })); notify('Profile updated.'); }
    catch (e) { notify(e.message || 'Could not update your profile.', 'err'); }
    finally { setSavingAbout(false); }
  }

  const [emailOpen, setEmailOpen] = useState(false);
  const [newEmail, setNewEmail] = useState('');
  const [emailPw, setEmailPw] = useState('');
  const [emailBusy, setEmailBusy] = useState(false);
  const [emailMsg, setEmailMsg] = useState('');
  const [devLink, setDevLink] = useState('');

  const [delOpen, setDelOpen] = useState(false);
  const [avOpen, setAvOpen] = useState(false);
  const [avBusy, setAvBusy] = useState(false);
  // The picker STAGES a choice — nothing is committed until Save. Staged resyncs to the
  // saved avatar whenever it changes (or the picker is reopened), so Save is only live
  // when the staged pick actually differs.
  const [avStaged, setAvStaged] = useState(user.avatar || '');
  useEffect(() => { setAvStaged(user.avatar || ''); }, [user.avatar]);
  const avDirty = avStaged !== (user.avatar || '');

  async function saveAvatar() {
    if (!avDirty || avBusy) return;
    setAvBusy(true);
    try { applyPayload(await authApi.updateAvatar(avStaged)); notify('Avatar updated.'); }
    catch (e) { notify(e.message || 'Could not update your avatar.', 'err'); }
    finally { setAvBusy(false); }
  }

  // Drop an uploaded photo and fall back to the generated character (clearing the id makes the
  // backend delete the stored file and the UI resolve the seed-derived default again).
  async function removeAvatarPhoto() {
    if (avBusy) return;
    setAvBusy(true);
    try { applyPayload(await authApi.updateAvatar('')); notify('Photo removed.'); }
    catch (e) { notify(e.message || 'Could not remove your photo.', 'err'); }
    finally { setAvBusy(false); }
  }

  async function saveName() {
    if (!nameDirty) return;
    setSavingName(true);
    try { applyPayload(await authApi.updateProfile(name.trim())); notify('Name updated.'); }
    catch (e) { notify(e.message || 'Could not update your name.', 'err'); }
    finally { setSavingName(false); }
  }
  async function submitEmail(e) {
    e.preventDefault(); setEmailMsg(''); setDevLink(''); setEmailBusy(true);
    try {
      const r = await authApi.requestEmailChange(newEmail.trim(), emailPw);
      setEmailMsg(r.message || 'If that address is available, a confirmation link has been sent.');
      if (r.dev_email_change_link) setDevLink(r.dev_email_change_link);
      setNewEmail(''); setEmailPw('');
    } catch (err) { setEmailMsg(err.message || 'Could not request the change.'); }
    finally { setEmailBusy(false); }
  }

  return (
    <Pane>
      <PaneHeader eyebrow="Account" title="Profile" />

      {/* Identity card — app3 `.set-id` account summary */}
      <div className="set-id">
        <div className="set-id__top">
          <span style={ART_BOX} className="set-id__avatarbox">
            <Avatar id={user.avatar} seed={user.email || user.name} size={56} rounded={false} />
          </span>
          <div className="set-id__who">
            <span className="set-id__name">{user.name || user.email}</span>
            <span className="set-id__role">{user.email}</span>
            <span className="status" style={{ fontSize: 'var(--t-2xs)', marginTop: 5 }}>
              {user.email_verified
                ? <><span className="dot dot--success" /> Verified</>
                : <><span className="dot dot--warn" /> Unverified</>}
            </span>
          </div>
        </div>
        <div className="set-id__sec">
          <span className="set-id__chip">{ROLE_LABEL[activeWorkspace?.role] || 'Member'}</span>
          <span className="set-id__chip set-id__chip--off">Since {fmtDate(user.created_at)}</span>
        </div>
      </div>

      {/* Avatar and Display name are both short, fixed-height controls, so they genuinely pair.
          (Duo, not set-2col — set-2col is the FORM-FIELD grid; see the note on Duo.) */}
      <Duo>
        <Section title="Avatar">
          <div className="row gap3" style={{ alignItems: 'center' }}>
            <span style={ART_BOX} className="set-photo__avatar">
              <Avatar id={avOpen ? avStaged : user.avatar} seed={user.email || user.name} size={48} rounded={false} />
            </span>
            <Button variant="ghost" icon="smile" aria-expanded={avOpen}
              onClick={() => { setAvStaged(user.avatar || ''); setAvOpen((o) => !o); }}>
              {avOpen ? 'Close' : 'Change avatar'}
            </Button>
          </div>
          {/* Upload a real photo — sits ALONGSIDE the character picker, not instead of it. */}
          <div style={{ marginTop: 12 }}>
            <PhotoUpload
              endpoint="/api/auth/avatar/photo"
              label="Upload a photo"
              hint="PNG, JPEG, GIF or WebP · up to 5 MB. It replaces your character avatar everywhere."
              canRemove={isPhotoId(user.avatar)}
              onRemove={removeAvatarPhoto}
              onUploaded={(payload) => { applyPayload(payload); setAvOpen(false); notify('Avatar photo updated.'); }}
            />
          </div>
          {avOpen && (
            /* The grid is 100 tiles. Rendered at full height it pushed "Save avatar" far below the
               fold — you picked a face and then had to hunt for the button. The grid now SCROLLS
               inside a fixed-height well and the action bar is pinned under it, so the choice and
               the confirmation are always on screen together. */
            <div className="set-avpick">
              <div className="set-avpick__scroll">
                <IdentityGrid kind="avatar" value={avStaged} seed={user.email || user.name}
                  onSelect={setAvStaged} tile={56} />
              </div>
              {avDirty && (
                <div className="set-avpick__bar">
                  <span className="faint" style={{ fontSize: 'var(--t-xs)' }}>Avatar selected</span>
                  <Button variant="accent" disabled={avBusy} onClick={saveAvatar}>
                    {avBusy ? 'Saving…' : 'Save avatar'}
                  </Button>
                </div>
              )}
            </div>
          )}
        </Section>

        <Section title="Display name">
          <div className="row gap2">
            <input id="set-name" className="input" value={name} maxLength={80}
              onChange={(e) => setName(e.target.value)} placeholder="Your name" />
            <Button variant="primary" disabled={!nameDirty || savingName} onClick={saveName}>
              {savingName ? 'Saving…' : 'Save'}
            </Button>
          </div>
          <span className="set-hint">Up to 80 characters.</span>
        </Section>
      </Duo>

      <Section title="Role & about">
        <div className="set-2col">
          <Field label="Role / title">
            <input id="set-title" className="input" value={title} maxLength={120}
              onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Product Manager" />
            <span className="set-hint">Up to 120 characters.</span>
          </Field>
          <Field label="About you">
            {/* Same 32px box as the Role/title input so the two columns sit at ONE uniform
                height at rest (drag the handle for more room — align-start on the grid means
                growing it never stretches the neighbor column). */}
            <textarea id="set-bio" className="textarea" value={bio} maxLength={300} rows={1}
              style={{ width: '100%', height: 32, minHeight: 32, padding: '5px 11px', resize: 'vertical' }}
              onChange={(e) => setBio(e.target.value)} placeholder="A short line about what you do." />
            <span className="set-hint">Up to 300 characters.</span>
          </Field>
        </div>
        <div className="row" style={{ justifyContent: 'flex-end', marginTop: 12 }}>
          <Button variant="primary" disabled={!aboutDirty || savingAbout} onClick={saveAbout}>
            {savingAbout ? 'Saving…' : 'Save'}
          </Button>
        </div>
      </Section>

      <Section title="Email address">
        <Row label="Current email">
          <span className="mono strong set-val">{user.email}</span>
        </Row>
        {!emailOpen ? (
          <div style={{ marginTop: 4 }}>
            <Button variant="ghost" icon="mail" onClick={() => { setEmailOpen(true); setEmailMsg(''); }}>Change email</Button>
          </div>
        ) : (
          <form onSubmit={submitEmail} className="col gap3" style={{ marginTop: 10 }}>
            <div className="set-2col">
              <Field label="New email">
                <input id="set-new-email" type="email" required className="input" value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)} placeholder="new@company.com" autoFocus />
              </Field>
              <Field label="Current password">
                <input id="set-email-pw" type="password" required className="input" value={emailPw}
                  onChange={(e) => setEmailPw(e.target.value)} autoComplete="current-password" />
              </Field>
            </div>
            {emailMsg && <div className="faint set-note">{emailMsg}</div>}
            {devLink && <div className="faint mono set-meta">Dev: <a href={devLink}>open confirmation link</a></div>}
            <div className="row gap2">
              <Button variant="ghost" onClick={() => setEmailOpen(false)}>Cancel</Button>
              <Button variant="primary" type="submit" disabled={emailBusy}>
                {emailBusy ? 'Sending…' : 'Send confirmation link'}
              </Button>
            </div>
          </form>
        )}
      </Section>

      <Section title="Delete account" desc="Permanently remove your account and personal data." danger>
        <div className="set-danger">
          <div className="col gap1">
            <span className="set-danger__t">Delete this account</span>
            <span className="faint set-note">Workspaces you own are deleted for everyone. This can&apos;t be undone.</span>
          </div>
          <Button variant="danger" pill icon="trash" onClick={() => setDelOpen(true)}>Delete account</Button>
        </div>
      </Section>

      {delOpen && <DeleteAccountModal user={user} onClose={() => setDelOpen(false)} onDeleted={onLogout} notify={notify} />}
    </Pane>
  );
}

function DeleteAccountModal({ user, onClose, onDeleted, notify }) {
  const [pw, setPw] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const googleOnly = !user?.has_password && String(user?.auth_provider || '').split(',').includes('google');
  const ready = (googleOnly || pw) && confirm.trim().toUpperCase() === 'DELETE';

  async function go() {
    if (!ready) return;
    setBusy(true); setErr('');
    try {
      await authApi.deleteAccount({ password: googleOnly ? undefined : pw, confirmation: confirm });
      notify('Account deleted.');
      onClose();
      onDeleted?.();
    } catch (e) { setErr(e.message || 'Could not delete the account.'); setBusy(false); }
  }
  return (
    <Modal open onClose={onClose} eyebrow="DELETE ACCOUNT" title="Delete your account?"
      footer={(
        <>
          <Button variant="ghost" pill onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="danger" pill disabled={!ready || busy} onClick={go}>
            {busy ? 'Deleting…' : 'Delete account'}
          </Button>
        </>
      )}>
      <p className="faint" style={{ fontSize: 'var(--t-sm)', lineHeight: 1.6 }}>
        This permanently deletes <b className="strong">{user.email}</b>. Workspaces you own — and all of their
        data — are removed for everyone in them. This cannot be undone.
      </p>
      <div className="col gap3" style={{ marginTop: 14 }}>
        {googleOnly ? (
          <div className="set-row" style={{ alignItems: 'flex-start' }}>
            <div className="col gap1">
              <span className="strong set-val">Google sign-in confirmed</span>
              <span className="faint set-note">Your active Google-authenticated session authorizes this deletion. You do not need to create a password first.</span>
            </div>
          </div>
        ) : (
          <Field label="Confirm your password">
            <input type="password" className="input" value={pw} onChange={(e) => setPw(e.target.value)}
              autoComplete="current-password" autoFocus />
          </Field>
        )}
        <Field label="Type DELETE to confirm">
          <input className="input" value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder="DELETE" />
        </Field>
      </div>
      {err && <div className="faint" style={{ fontSize: 'var(--t-xs)', color: 'var(--danger)', marginTop: 10 }}>{err}</div>}
    </Modal>
  );
}

/* ── Security ──────────────────────────────────────────────────────────────── */
function SecurityPane({ user, notify, onLogout }) {
  const [curPw, setCurPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [confPw, setConfPw] = useState('');
  const [pwBusy, setPwBusy] = useState(false);
  const [setupBusy, setSetupBusy] = useState(false);
  const [setupMessage, setSetupMessage] = useState('');
  const [setupLink, setSetupLink] = useState('');

  const [sessions, setSessions] = useState(null);
  const [sessLoading, setSessLoading] = useState(true);
  const [busyId, setBusyId] = useState(null);

  const loadSessions = useCallback(async () => {
    try { const r = await authApi.listSessions(); setSessions(r.sessions || []); }
    catch { setSessions([]); }
    finally { setSessLoading(false); }
  }, []);
  useEffect(() => { loadSessions(); }, [loadSessions]);

  async function changePw(e) {
    e.preventDefault();
    if (newPw !== confPw) { notify('New passwords do not match.', 'err'); return; }
    if (newPw.length < 8) { notify('Password must be at least 8 characters.', 'err'); return; }
    setPwBusy(true);
    try {
      await authApi.changePassword(curPw, newPw);
      setCurPw(''); setNewPw(''); setConfPw('');
      notify('Password changed. Other sessions were signed out.');
      loadSessions();
    } catch (err) { notify(err.message || 'Could not change the password.', 'err'); }
    finally { setPwBusy(false); }
  }
  async function requestPasswordSetup() {
    setSetupBusy(true); setSetupMessage(''); setSetupLink('');
    try {
      const result = await authApi.requestPasswordSetup();
      setSetupMessage(result.message || 'A secure password setup link has been sent.');
      if (result.dev_reset_link) setSetupLink(result.dev_reset_link);
    } catch (err) { notify(err.message || 'Could not create a password setup link.', 'err'); }
    finally { setSetupBusy(false); }
  }
  async function revoke(s) {
    setBusyId(s.id);
    try {
      await authApi.revokeSession(s.id);
      if (s.current) { onLogout?.(); return; }
      notify('Session revoked.');
      loadSessions();
    } catch (e) { notify(e.message || 'Could not revoke the session.', 'err'); setBusyId(null); }
  }
  async function revokeOthers() {
    try { await authApi.revokeOtherSessions(); notify('Signed out of all other devices.'); loadSessions(); }
    catch (e) { notify(e.message || 'Could not sign out other sessions.', 'err'); }
  }

  const others = (sessions || []).filter((s) => !s.current).length;
  const googleOnly = !user?.has_password && String(user?.auth_provider || '').split(',').includes('google');

  return (
    <Pane>
      <PaneHeader eyebrow="Account" title="Login & security" />

      {/* Both full width, NOT a 50/50 pair. "Active sessions" is a list whose height depends on how
          many devices you are signed in on, so pairing it with the fixed-height password form left
          one card floating in a column of dead space whenever the two disagreed — the ragged edge is
          exactly what read as "misaligned". A variable-length list gets the full measure. */}
      {googleOnly ? (
        <Section title="Add a password" desc="You currently sign in with Google. Adding a password is optional and does not disconnect Google sign-in.">
          <div className="row gap2" style={{ flexWrap: 'wrap' }}>
            <Button variant="primary" onClick={requestPasswordSetup} disabled={setupBusy}>
              {setupBusy ? 'Preparing…' : 'Send password setup link'}
            </Button>
            {setupMessage && <span className="faint set-note">{setupMessage}</span>}
          </div>
          {setupLink && <div className="faint mono" style={{ fontSize: 'var(--t-2xs)', marginTop: 10 }}>Development delivery: <a href={setupLink}>open secure password setup link</a></div>}
        </Section>
      ) : (
      <Section title="Change password">
        <form className="col gap3" onSubmit={changePw}>
          <Field label="Current password">
            <input id="set-cur-pw" type="password" required className="input" value={curPw}
              onChange={(e) => setCurPw(e.target.value)} autoComplete="current-password" />
          </Field>
          <Field label="New password">
            <input id="set-new-pw" type="password" required minLength={8} className="input" value={newPw}
              onChange={(e) => setNewPw(e.target.value)} autoComplete="new-password" placeholder="At least 8 characters" />
          </Field>
          <Field label="Confirm new password">
            <input id="set-conf-pw" type="password" required minLength={8} className="input" value={confPw}
              onChange={(e) => setConfPw(e.target.value)} autoComplete="new-password" />
          </Field>
          <div style={{ marginTop: 4 }}>
            <Button variant="primary" type="submit" disabled={pwBusy || !curPw || !newPw}>
              {pwBusy ? 'Saving…' : 'Update password'}
            </Button>
          </div>
        </form>
      </Section>
      )}

      <Section title="Active sessions"
        footer={others > 0 && (
          <Button variant="ghost" icon="logout" onClick={revokeOthers}>Sign out of all other devices</Button>
        )}>
        {sessLoading ? (
          <Skeleton height={48} />
        ) : (sessions || []).length === 0 ? (
          <div className="muted set-val">No active sessions found.</div>
        ) : (
          (sessions || []).map((s) => (
            <div className="set-row" key={s.id}>
              <div className="row gap3">
                <span className="set-dev"><Icon name="globe" size={15} /></span>
                <div className="col gap1">
                  <span className="strong set-val">
                    {s.label}
                    {s.current && <span className="set-cur-tag" style={{ marginLeft: 8 }}>This device</span>}
                  </span>
                  <span className="mono faint set-meta">
                    {s.ip} · signed in {fmtDate(s.created_at)}
                    {s.last_seen_at ? ` · last used ${fmtDate(s.last_seen_at)}` : ''}
                  </span>
                </div>
              </div>
              <IconButton variant="ghost" size="sm" icon="logout" title={s.current ? 'Sign out' : 'Revoke session'}
                disabled={busyId === s.id} onClick={() => revoke(s)} />
            </div>
          ))
        )}
      </Section>
    </Pane>
  );
}

/* ── Notifications (device preferences — the SAME store lib/notifications enforces) ───── */

/* ── WORKING HOURS ────────────────────────────────────────────────────────────────────────────────
   The days and hours this person actually works. Two things read it: the calendar hatches the rest
   of the day, and the slot suggester stops treating non-working time as free.

   THE SHAPE IS A LIST OF RANGES PER DAY, not one start/end, and that is what makes the table honest:
   a lunch break is simply two blocks, and "not working" is an empty list rather than a separate
   enabled flag that could disagree with the hours next to it. Minutes are on THIS person's clock;
   the stored `tz` is what lets another viewer's calendar place them correctly. */
const WH_DAYS = [1, 2, 3, 4, 5, 6, 0];   // Mon-first, which is how a work week reads
const WH_TIMES = Array.from({ length: 24 * 4 + 1 }, (_, i) => i * 15).filter((m) => m <= 1440);
const whLabel = (m) => {
  const h = Math.floor(m / 60); const mm = m % 60;
  const ap = h >= 12 && h < 24 ? 'pm' : 'am';
  const hh = h % 12 === 0 ? 12 : h % 12;
  return m === 1440 ? '12am' : `${hh}${mm ? `:${String(mm).padStart(2, '0')}` : ''}${ap}`;
};
const WH_OPTS = WH_TIMES.map((m) => ({ value: String(m), label: whLabel(m) }));

function WorkingHoursPane({ user, applyPayload, notify }) {
  const initial = (user && user.working_hours) || { tz: '', days: {} };
  const [days, setDays] = useState(() => {
    const d = {};
    for (const k of WH_DAYS) d[String(k)] = (initial.days || {})[String(k)] || [];
    return d;
  });
  const [tz, setTz] = useState(() => initial.tz || (() => {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { return ''; }
  })());
  const [saving, setSaving] = useState(false);

  const setRange = (d, i, which, v) => setDays((prev) => {
    const next = { ...prev, [d]: (prev[d] || []).map((r, j) => (j === i ? [...r] : r)) };
    next[d][i][which] = Number(v);
    return next;
  });
  const toggleDay = (d, on) => setDays((prev) => ({ ...prev, [d]: on ? [[540, 1020]] : [] }));
  const addBlock = (d) => setDays((prev) => {
    const cur = prev[d] || [];
    const last = cur.length ? cur[cur.length - 1][1] : 540;
    return { ...prev, [d]: [...cur, [Math.min(1380, last + 60), Math.min(1440, last + 180)]] };
  });
  const removeBlock = (d, i) => setDays((prev) => ({ ...prev, [d]: (prev[d] || []).filter((_, j) => j !== i) }));
  // The single most common edit, so it is one click rather than five identical ones.
  const copyMonToWeekdays = () => setDays((prev) => {
    const src = (prev['1'] || []).map((r) => [...r]);
    const next = { ...prev };
    for (const d of ['2', '3', '4', '5']) next[d] = src.map((r) => [...r]);
    return next;
  });

  const save = async () => {
    setSaving(true);
    try {
      const payload = await authApi.updateProfile({ working_hours: { tz, days } });
      applyPayload(payload);
      notify('Working hours saved.');
    } catch (e) {
      notify(e.message || 'Could not save your working hours.', 'err');
    }
    setSaving(false);
  };

  return (
    <Pane>
      <PaneHeader eyebrow="Preferences" title="Working hours"
        desc="When you are available for work. Your calendar shades the rest of the day, and suggested meeting times skip it." />
      <Section title="Your week"
        desc="Add a second block on a day to carve out a lunch break. A day with no hours is a non-working day.">
        {WH_DAYS.map((n) => {
          const d = String(n);
          const rows = days[d] || [];
          const on = rows.length > 0;
          return (
            <Row key={d} label={WEEKDAYS_FULL[n]} stack={on}>
              <div className="set-wh__day">
                <Switch checked={on} onChange={(v) => toggleDay(d, v)} aria-label={`Work on ${WEEKDAYS_FULL[n]}`} />
                {!on ? <span className="set-wh__off">Not working</span> : null}
                {on ? (
                  <div className="set-wh__blocks">
                    {rows.map((r, i) => (
                      <div className="set-wh__block" key={i}>
                        <Select value={String(r[0])} onChange={(v) => setRange(d, i, 0, v)} options={WH_OPTS} width={104} />
                        <span className="set-wh__to">to</span>
                        <Select value={String(r[1])} onChange={(v) => setRange(d, i, 1, v)} options={WH_OPTS} width={104} />
                        {rows.length > 1 ? (
                          <IconButton variant="ghost" size="sm" icon="x" aria-label="Remove this block"
                            onClick={() => removeBlock(d, i)} />
                        ) : null}
                      </div>
                    ))}
                    {rows.length < 3 ? (
                      <Button variant="ghost" size="sm" onClick={() => addBlock(d)}>+ Add a block</Button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </Row>
          );
        })}
      </Section>
      <Section title="Timezone"
        desc="Your hours are stored on this clock, so teammates elsewhere see them at the right time of their day."
        footer={<Button variant="accent" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save working hours'}</Button>}>
        <Row label="Timezone" help="Used to place your hours on someone else's calendar.">
          <input className="input" value={tz} onChange={(e) => setTz(e.target.value)} placeholder="e.g. America/New_York" />
        </Row>
        <Row label="Shortcut" help="Copy Monday's hours to Tuesday through Friday.">
          <Button variant="ghost" size="sm" onClick={copyMonToWeekdays}>Copy Monday to weekdays</Button>
        </Row>
      </Section>
    </Pane>
  );
}

function NotificationsPane({ notify }) {
  const [prefs, setPrefs] = useState(() => getNotifPrefs());
  const [perm, setPerm] = useState('default');
  useEffect(() => { setPerm(desktopPermission()); }, []);

  const set = (id, v) => { const next = setNotifPref(id, v); setPrefs(next); notify('Notification preferences saved.'); };

  const onDesktop = async (v) => {
    if (v) {
      const p = await requestDesktopPermission();
      setPerm(p);
      if (p !== 'granted') {
        notify(p === 'denied'
          ? 'Desktop notifications are blocked in your browser — enable them in site settings.'
          : 'Permission not granted.', 'err');
        return; // don't flip the toggle on if not granted
      }
    }
    set('desktop', v);
  };

  const delivery = NOTIF_SETTINGS.filter((o) => o.kind === 'channel');
  const events = NOTIF_SETTINGS.filter((o) => o.kind === 'event');

  return (
    <Pane>
      <PaneHeader eyebrow="Account" title="Notifications" />

      <Section title="Delivery">
        {delivery.map((o) => {
          const isDesktop = o.id === 'desktop';
          const blocked = isDesktop && perm === 'denied';
          const help = isDesktop && blocked ? 'Blocked in your browser — allow notifications in site settings to enable.' : o.help;
          return (
            <Row key={o.id} label={o.label} help={help}>
              <Switch checked={isDesktop ? (perm === 'granted' && !!prefs.desktop) : !!prefs[o.id]}
                onChange={(v) => (isDesktop ? onDesktop(v) : set(o.id, v))} disabled={blocked} />
            </Row>
          );
        })}
      </Section>

      <Section title="Notify me about">
        {events.map((o) => (
          <Row key={o.id} label={o.label} help={o.help}>
            <Switch checked={!!prefs[o.id]} onChange={(v) => set(o.id, v)} />
          </Row>
        ))}
      </Section>

      <StatusSection />
    </Pane>
  );
}
const POLICY_LABEL = { all: 'All alerts', mentions: 'Mentions & DMs', urgent: 'Urgent only', none: 'Muted' };

/* YOUR STATUS — settable here, not just described.
   This listed the five statuses and told the user to go and set them somewhere else, which is a
   strange thing for a settings page to do: it is the one screen whose whole job is changing
   settings, and status is the control that OVERRIDES every switch above it. Each row is now a
   radio that writes through `setPresence`, the same store the sidebar avatar menu uses — so the
   two surfaces cannot disagree, and `onPresence` keeps this in sync when it is changed there. */
function StatusSection() {
  const [current, setCurrent] = useState('online');
  useEffect(() => {
    setCurrent(getPresence());
    return onPresence((id) => setCurrent(id));
  }, []);
  return (
    <Section title="Your status">
      <p className="faint" style={{ fontSize: 'var(--t-xs)', marginBottom: 10 }}>
        Your status overrides every switch above. It is the same status as the one on your avatar
        in the sidebar.
      </p>
      <div className="set-status" role="radiogroup" aria-label="Your status">
        {PRESENCE_OPTIONS.map((s) => {
          const on = current === s.id;
          return (
            <button
              key={s.id}
              type="button"
              role="radio"
              aria-checked={on}
              className={'set-status__opt' + (on ? ' set-status__opt--on' : '')}
              onClick={() => { setPresence(s.id); setCurrent(s.id); }}
            >
              <span className="set-status__dot" style={{ background: s.color }} aria-hidden="true" />
              <span className="set-status__body">
                <span className="set-status__t">{s.label}</span>
                <span className="set-status__d">{s.desc}</span>
              </span>
              <span className="set-status__policy">{POLICY_LABEL[s.notify]}</span>
              {on && <Icon name="check" size={15} />}
            </button>
          );
        })}
      </div>
    </Section>
  );
}

/* ── Calendar privacy (workspace-wide, admin-only) ───────────────────────────────
   Everyone in a workspace sees WHEN a colleague is busy; only the people on an event see WHAT it is.
   This is the one switch that widens that for admins. It sits in the Members & permissions pane
   because that pane is already gated on `team.manage` — so the switch is admin-only for exactly the
   same reason the editor beside it is, with no second rule to keep in sync.

   It is a WORKSPACE decision, not a per-member permission, which is why it isn't a row in the editor's
   grid: that grid is read-only for the owner, so the one person most likely to want this would have
   had nowhere to click. Default OFF; the server is the real gate (calevents/store._admin_sees_all). */
function CalendarPrivacyCard({ notify }) {
  const [on, setOn] = useState(null);      // null = still loading; never render a guessed state
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    iamApi.privacy()
      .then((d) => { if (live) setOn(!!d.calendar_admin_view_all); })
      .catch(() => { if (live) setOn(false); });
    return () => { live = false; };
  }, []);

  const change = async (next) => {
    const prev = on;
    setOn(next); setBusy(true);                       // optimistic, reverted below if the write fails
    try {
      const d = await iamApi.setPrivacy({ calendar_admin_view_all: next });
      setOn(!!d.calendar_admin_view_all);
      notify?.(next ? 'Admins can now see event details.' : 'Admins now see "Busy" only.');
    } catch (e) {
      setOn(prev);
      notify?.(e.message || 'Could not save that setting.', 'err');
    } finally { setBusy(false); }
  };

  return (
    <Section title="Calendar privacy"
             desc="Everyone sees when a colleague is busy. Event titles, descriptions, locations and links stay with the people on the event.">
      <Row label="Let admins see other people's event details"
           help={'Off (recommended): anyone who can manage this workspace sees "Busy" on events they are not on, like everybody else. On: they see the full title and details of every event in the workspace.'}>
        <Switch checked={!!on} disabled={on === null || busy} onChange={change}
                aria-label="Let admins see other people's event details" />
      </Row>
    </Section>
  );
}

/* ── Workspace general ───────────────────────────────────────────────────────── */
function WorkspacePane({ session, applyPayload, notify, onSwitchWorkspace, onAddWorkspace, onDeleteWorkspace, onLeaveWorkspace }) {
  const workspaces = session?.workspaces || [];
  const activeId = session?.active_workspace_id || null;
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(true);

  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  const [saving, setSaving] = useState(false);
  const [leaveBusy, setLeaveBusy] = useState(false);
  const [logoOpen, setLogoOpen] = useState(false);
  const [logoBusy, setLogoBusy] = useState(false);
  // Staged-then-Save, mirroring the avatar picker: picking a logo commits nothing until Save.
  const [logoStaged, setLogoStaged] = useState('');

  const load = useCallback(async () => {
    if (!activeId) { setLoading(false); return; }
    setLoading(true);
    try {
      const d = await workspaceApi.detail(activeId);
      setDetail(d); setName(d.name || ''); setDesc(d.description || '');
    } catch { setDetail(null); }
    finally { setLoading(false); }
  }, [activeId]);
  useEffect(() => { load(); }, [load]);

  const canEdit = !!detail?.can_manage_workspace;
  const isOwner = !!detail?.is_owner;
  const dirty = (name.trim() && name.trim() !== (detail?.name || '')) || (desc !== (detail?.description || ''));

  async function save() {
    if (!dirty) return;
    setSaving(true);
    try {
      const payload = await workspaceApi.update(activeId, { name: name.trim(), description: desc });
      applyPayload(payload);
      setDetail((d) => ({ ...d, name: name.trim(), description: desc }));
      notify('Workspace updated.');
    } catch (e) { notify(e.message || 'Could not update the workspace.', 'err'); }
    finally { setSaving(false); }
  }
  const logoDirty = logoStaged !== (detail?.logo || '');
  async function saveLogo() {
    if (!logoDirty || logoBusy) return;
    setLogoBusy(true);
    try {
      const payload = await workspaceApi.update(activeId, { logo: logoStaged });
      applyPayload(payload);
      setDetail((d) => ({ ...d, logo: logoStaged }));
      notify('Workspace logo updated.');
    } catch (e) { notify(e.message || 'Could not update the logo.', 'err'); }
    finally { setLogoBusy(false); }
  }
  // Uploaded logo → back to a generated mark (the backend removes the stored file).
  async function removeLogoPhoto() {
    if (logoBusy) return;
    setLogoBusy(true);
    try {
      applyPayload(await workspaceApi.update(activeId, { logo: '' }));
      setDetail((d) => ({ ...d, logo: '' }));
      setLogoStaged('');
      notify('Logo removed.');
    } catch (e) { notify(e.message || 'Could not remove the logo.', 'err'); }
    finally { setLogoBusy(false); }
  }
  async function leave() {
    if (!(await confirmDialog("You'll lose access until you're invited again.", { title: `Leave "${detail?.name}"?`, confirmLabel: 'Leave', danger: true }))) return;
    setLeaveBusy(true);
    // Defer to the app-level handler so leaving returns to the workspace SELECTION screen.
    if (onLeaveWorkspace) { onLeaveWorkspace(activeId); return; }
    try { applyPayload(await workspaceApi.leave(activeId)); notify('You left the workspace.'); }
    catch (e) { notify(e.message || 'Could not leave the workspace.', 'err'); setLeaveBusy(false); }
  }

  if (loading) return <Pane><PaneHeader eyebrow="Workspace" title="General" /><Skeleton height={120} /></Pane>;

  return (
    <Pane>
      <PaneHeader eyebrow="Workspace" title="General" />

      <Section title="Workspace details"
        desc={canEdit ? undefined : 'Only owners and admins can change these.'}>
        <Row label="Name" htmlFor="set-ws-name">
          <input id="set-ws-name" className="input" value={name} maxLength={60} disabled={!canEdit}
            onChange={(e) => setName(e.target.value)} placeholder="Workspace name" />
        </Row>
        <Row label="Description" htmlFor="set-ws-desc" help="A short line about what this workspace is for." stack>
          <textarea id="set-ws-desc" className="textarea" rows={2} maxLength={500} disabled={!canEdit}
            value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="What this workspace tracks…" />
        </Row>
        <Row label="Workspace ID (slug)" help="A permanent identifier — it can't be changed.">
          <code className="mono faint set-note">{detail?.slug}</code>
        </Row>
        {canEdit && (
          <div style={{ marginTop: 14 }}>
            <Button variant="primary" disabled={!dirty || saving} onClick={save}>
              {saving ? 'Saving…' : 'Save changes'}
            </Button>
          </div>
        )}
      </Section>

      {/* minh: the About card's three rows set the pair's static height — give the logo card
          the same floor so the collapsed bottom edges line up (align-start grid, no stretch). */}
      <Duo minh={210}>
      <Section title="Workspace logo"
        desc={canEdit ? undefined : 'Only owners and admins can change the workspace logo.'}>
        <Row label="Logo">
          <div className="row gap3" style={{ alignItems: 'center' }}>
            <span style={ART_BOX} className="set-photo__avatar">
              <WorkspaceLogo id={logoOpen ? logoStaged : detail?.logo} seed={detail?.slug || detail?.name} size={48} rounded={false} />
            </span>
            {canEdit && (
              <Button variant="ghost" icon="grid" aria-expanded={logoOpen}
                onClick={() => { setLogoStaged(detail?.logo || ''); setLogoOpen((o) => !o); }}>
                {logoOpen ? 'Close' : 'Change logo'}
              </Button>
            )}
          </div>
        </Row>
        {/* Upload the company's REAL logo — an addition to the built-in marks. */}
        {canEdit && (
          <div style={{ marginTop: 12 }}>
            <PhotoUpload
              endpoint={`/api/workspaces/${activeId}/logo/photo`}
              label="Upload a logo"
              hint="PNG, JPEG, GIF or WebP · up to 5 MB. A square image looks best."
              canRemove={isPhotoLogo(detail?.logo)}
              onRemove={removeLogoPhoto}
              onUploaded={(payload) => {
                applyPayload(payload);
                setDetail((d) => ({ ...d, logo: payload?.logo || '' }));
                setLogoStaged(payload?.logo || '');
                setLogoOpen(false);
                notify('Workspace logo updated.');
              }}
            />
          </div>
        )}
        {canEdit && logoOpen && (
          <div style={{ marginTop: 14 }}>
            <IdentityGrid kind="workspace" value={logoStaged} seed={detail?.slug || detail?.name}
              onSelect={setLogoStaged} tile={56} />
            {logoDirty && (
              <div className="row" style={{ justifyContent: 'flex-end', marginTop: 12 }}>
                <Button variant="accent" disabled={logoBusy} onClick={saveLogo}>
                  {logoBusy ? 'Saving…' : 'Save logo'}
                </Button>
              </div>
            )}
          </div>
        )}
      </Section>

      <Section title="About">
        <Row label="Owner"><span className="mono set-val">{detail?.owner?.name || detail?.owner?.email || ''}{detail?.owner?.is_me && <span className="chip" style={{ marginLeft: 6 }}>You</span>}</span></Row>
        <Row label="Members"><span className="num set-val">{fmtNum(detail?.member_count)} {detail?.member_count === 1 ? 'person' : 'people'}</span></Row>
        <Row label="Created"><span className="mono faint set-note">{fmtDate(detail?.created_at)}</span></Row>
      </Section>
      </Duo>

      <Section title="Your workspaces"
        footer={<Button variant="ghost" icon="plus" onClick={onAddWorkspace}>Create or join workspace</Button>}>
        {/* merged list — one box with hairline-divided rows */}
        <div className="au-list">
          {workspaces.map((w) => {
            const active = w.id === activeId;
            return (
              <div className="set-row" key={w.id}>
                <span className="set-dev">
                  <WorkspaceLogo id={w.logo} seed={w.slug || w.name} size={30} rounded={false} />
                </span>
                <div className="col gap1" style={{ flex: 1, minWidth: 0 }}>
                  <span className="row gap2" style={{ alignItems: 'center' }}>
                    <span className="strong set-val">{w.name}</span>
                    <Chip mono>{w.tag === 'joined' ? 'Joined' : 'Created'}</Chip>
                  </span>
                  <span className="mono faint set-meta">{w.slug} · {ROLE_LABEL[w.role] || 'Member'}</span>
                </div>
                {active
                  ? <span className="set-cur-tag">Current</span>
                  : <Button variant="ghost" size="sm" onClick={() => onSwitchWorkspace?.(w.id)}>Switch</Button>}
              </div>
            );
          })}
        </div>
      </Section>

      <Section title="Danger zone" danger
        desc={isOwner ? 'Deleting a workspace erases all of its data for everyone.' : 'Leave this workspace if you no longer need access.'}>
        {isOwner ? (
          <div className="set-danger">
            <div className="col gap1">
              <span className="set-danger__t">Delete this workspace</span>
              <span className="faint set-note">Permanently erases its data. Integrations stay connected.</span>
            </div>
            <Button variant="danger" pill icon="trash" onClick={async () => {
              if (await confirmDialog('This permanently erases all of its data.', { title: `Delete workspace "${detail?.name}"?`, confirmLabel: 'Delete', danger: true })) onDeleteWorkspace?.(activeId);
            }}>Delete workspace</Button>
          </div>
        ) : (
          <div className="set-danger">
            <div className="col gap1">
              <span className="set-danger__t">Leave this workspace</span>
              <span className="faint set-note">You&apos;ll need a new invite to return.</span>
            </div>
            <Button variant="danger" pill icon="logout" disabled={leaveBusy} onClick={leave}>{leaveBusy ? 'Leaving…' : 'Leave workspace'}</Button>
          </div>
        )}
      </Section>
    </Pane>
  );
}

/* ── Invitations ───────────────────────────────────────────────────────────── */
function InvitationsPane({ activeWorkspaceId, notify, onNavigate, can = () => false }) {
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState(false);
  const [regenBusy, setRegenBusy] = useState(false);

  const load = useCallback(async () => {
    if (!activeWorkspaceId) { setLoading(false); return; }
    try { setDetail(await workspaceApi.detail(activeWorkspaceId)); } catch { setDetail(null); }
    finally { setLoading(false); }
  }, [activeWorkspaceId]);
  useEffect(() => { load(); }, [load]);

  const code = detail?.invite_code;
  function copy() {
    try { navigator.clipboard.writeText(code); setCopied(true); setTimeout(() => setCopied(false), 1600); } catch { /* ignore */ }
  }
  async function regen() {
    if (!(await confirmDialog('The current one will stop working.', { title: 'Generate a new invite code?', confirmLabel: 'Regenerate', danger: false }))) return;
    setRegenBusy(true);
    try { const r = await workspaceApi.regenerateInvite(activeWorkspaceId); setDetail((d) => ({ ...d, invite_code: r.invite_code })); notify('New invite code generated.'); }
    catch (e) { notify(e.message || 'Could not regenerate the code.', 'err'); }
    finally { setRegenBusy(false); }
  }

  if (loading) return <Pane><PaneHeader eyebrow="Workspace" title="Invitations" /><Skeleton height={120} /></Pane>;

  return (
    <Pane>
      <PaneHeader eyebrow="Workspace" title="Invitations" />
      {code ? (
        <>
          <Section title="Invite code" desc="Share this code. Anyone who joins gets basic access — tailor their exact permissions anytime in Members & permissions."
            footer={(
              <div className="row gap2">
                <Button variant="ghost" icon="refresh" disabled={regenBusy} onClick={regen}>{regenBusy ? 'Generating…' : 'Regenerate code'}</Button>
                {/* Same gate the Team section itself is behind — see WorkflowsSettingsPane. */}
                {can('team.view_members') ? (
                  <Button variant="ghost" icon="users" onClick={() => onNavigate?.('team')}>Manage members</Button>
                ) : null}
              </div>
            )}>
            <div className="row gap2" style={{ alignItems: 'center' }}>
              <code className="mono strong" style={{ fontSize: 'var(--t-lg)', letterSpacing: '.06em' }}>{code}</code>
              <Button variant="ghost" icon={copied ? 'check' : 'copy'} onClick={copy}>{copied ? 'Copied' : 'Copy'}</Button>
            </div>
          </Section>
          <Section title="How joining works">
            <ol className="col gap2" style={{ fontSize: 'var(--t-sm)', color: 'var(--text-2)', paddingLeft: 18 }}>
              <li>Send the invite code to your teammate.</li>
              <li>They sign up (or sign in) and choose <b className="strong">Join a workspace</b>.</li>
              <li>They paste the code and land in this workspace as a member with basic access.</li>
            </ol>
          </Section>
        </>
      ) : (
        <Section>
          <EmptyState icon="settings" title="You can't manage invitations">
            Only owners and admins can invite people. Ask a workspace admin to add you.
          </EmptyState>
        </Section>
      )}
    </Pane>
  );
}

/* ── Plan & usage ──────────────────────────────────────────────────────────── */
function _limitLabel(v) { return v == null ? 'Unlimited' : fmtNum(v); }
function _pct(used, limit) {
  if (limit == null || !limit) return 0;
  return Math.min(100, Math.max(0, (Number(used || 0) / limit) * 100));
}
/* Percentage COPY. Small-but-real usage must never read as a flat "0%" (a few MB against a 2 GB plan
   is ~0.3%, and rounding it to a whole number made the meter look broken/unwired). Whole numbers at
   10%+, one decimal below that, and an explicit "<0.1" floor so any real usage is visibly non-zero. */
function _pctLabel(pct) {
  const p = Number(pct) || 0;
  if (p <= 0) return '0';
  if (p < 0.1) return '<0.1';
  if (p < 10) return String(Math.round(p * 10) / 10);
  return String(Math.round(p));
}

/* One usage meter — app3 `.bill__cap` (state-colored bar + tag + overage/pct copy). */
function UsageCap({ label, used, limit, unit }) {
  const unlimited = limit == null;
  const u = Number(used || 0);
  const pct = unlimited ? 0 : _pct(u, limit);
  const over = !unlimited && u > limit;
  const state = over ? 'over' : pct >= 90 ? 'warn' : 'ok';
  const col = over ? 'var(--danger)' : pct >= 90 ? 'var(--warn)' : 'var(--text-strong)';
  // For a GB meter, show the USED value in a human byte unit so a few KB reads as "2.7 KB", not "0.00 GB"
  // (which looks like a broken/empty bar). The LIMIT stays in GB.
  const usedLabel = unit === 'GB'
    ? (u >= 1 ? `${u.toFixed(2)} GB` : (u * 1024) >= 1 ? `${(u * 1024).toFixed((u * 1024) < 10 ? 1 : 0)} MB` : `${Math.round(u * 1024 * 1024)} KB`)
    : fmtNum(u);
  const right = unit === 'GB'
    ? (unlimited ? `${usedLabel} used` : `${usedLabel} / ${_limitLabel(limit)} ${unit}`)
    : (unlimited ? `${usedLabel} used` : `${usedLabel} / ${_limitLabel(limit)}${unit ? ` ${unit}` : ''}`);
  // any real usage shows at least a sliver so the bar never looks dead when a tiny amount is used.
  const barPct = unlimited ? 6 : (u > 0 ? Math.max(2, pct) : 0);
  let foot;
  if (unlimited) foot = <span>No limit on your plan</span>;
  else if (over) foot = <span className="bill__over-tag">{fmtNum(u - limit)}{unit ? ` ${unit}` : ''} over your plan limit</span>;
  else foot = <span>{_pctLabel(pct)}% of {_limitLabel(limit)}{unit ? ` ${unit}` : ''} included</span>;
  return (
    <div className={`bill__cap bill__cap--${state}`}>
      <div className="bill__cap-head">
        <span className="bill__cap-lead"><span className="bill__cap-label">{label}</span></span>
        <span className="num bill__cap-num" style={{ color: col }}>{right}</span>
      </div>
      <div className={`usage-bar${over ? ' usage-bar--over' : ''}`}>
        <div className="usage-bar__fill" style={{ width: `${barPct}%`, background: col }} />
      </div>
      <div className="bill__cap-foot">
        <span className="bill__cap-cap mono">{foot}</span>
      </div>
    </div>
  );
}

/* Hero plan card — app3 `.bill__plan` (flush-boxed plan header). */
function PlanCard({ badge, name, desc, price, cycle = '/ month', children }) {
  // `bill__price-v` is a 30px MONO TABULAR face, built for "$2,199" — a word set in it reads as a
  // malformed number. Words get the display face instead.
  const isWord = !/\d/.test(String(price ?? ''));
  // An array of `false`s is TRUTHY, so `{children && …}` still rendered an empty, padded footer
  // once every button inside it was conditioned away.
  // Not React.Children — `React` is not imported in this module (only the named hooks are), so it
  // would be a runtime ReferenceError that compiles perfectly.
  const hasFoot = (Array.isArray(children) ? children : [children]).some(Boolean);
  return (
    <div className="bill__plan bill__box bill__box--flush">
      <div className="bill__plan-head">
        <div className="bill__plan-id">
          <span className="eyebrow">{badge}</span>
          <div className="bill__tier" style={{ marginTop: 9 }}>{name}</div>
          <p className="bill__tagline">{desc}</p>
        </div>
        <div className="bill__plan-price">
          <span className="bill__price-v" style={isWord ? { fontFamily: 'var(--font-display)', letterSpacing: '-.02em', whiteSpace: 'nowrap' } : undefined}>{price}</span>
          {cycle ? <span className="bill__price-u">{cycle}</span> : null}
        </div>
      </div>
      {hasFoot && <div className="bill__plan-foot">{children}</div>}
    </div>
  );
}

function BillingPane({ session, activeWorkspaceId, onNavigate, applyPayload }) {
  const [summary, setSummary] = useState(null);
  const [showPicker, setShowPicker] = useState(false);
  const billing = session?.billing || {};

  const load = useCallback(async () => {
    try { const s = await billingApi.summary(); setSummary(s); }
    catch { /* ignore — fall back to the session payload */ }
  }, []);
  useEffect(() => { load(); }, [load, session]);

  const enabled = summary?.enabled ?? billing.enabled;
  const bypass = summary?.bypass ?? billing.bypass;
  // Granted via a trial access code: a real plan, real capacity, no price.
  const trial = summary?.trial ?? billing.trial ?? false;
  const plan = summary?.plan || billing.plan || null;
  const usage = summary?.usage || billing.usage || {};
  const canManageBilling = !!summary?.can_manage_billing;
  // Prefer the RAW byte count: the API also sends `storage_gb` but rounded to 3dp, which quantises a
  // few MB into 0.001-GB steps. Bytes keep the meter and the "6.1 MB" label exact.
  const storageUsedGb = usage.storage_bytes != null
    ? Number(usage.storage_bytes) / (1024 ** 3)
    : Number(usage.storage_gb || 0);

  // Billing disabled → the original self-hosted card (unlimited, no metering).
  if (!enabled) {
    return (
      <Pane>
        <PaneHeader eyebrow="Workspace" title="Plan & usage" desc="Your plan and how much of Vernais you're using." />
        {/* "$0" is honest here (billing is off, nothing is owed) but it is still a currency
            figure, so with prices hidden it says the same thing without one. NOT "Coming soon" —
            a self-hosted deployment has no price coming. */}
        <PlanCard badge="CURRENT PLAN" name="Vernais · Self-hosted" price={PRICING_VISIBLE ? '$0' : 'Free'}
          desc="Billing is disabled on this deployment — all features are unlimited and unmetered." />
      </Pane>
    );
  }

  // A MEMBER (not the workspace owner) holds a SEAT — they don't pick a plan. Show their seat +
  // the workspace's plan read-only, never a picker. (Owner signal from the summary, with a session
  // fallback so there's no flash before the summary loads.)
  const activeWs = (session?.workspaces || []).find((w) => w.id === (activeWorkspaceId || session?.active_workspace_id));
  const isOwner = summary ? !!summary.is_workspace_owner : (activeWs?.role === 'owner');
  const seatType = summary?.seat_type || session?.seat_type || 'chat';

  if (!bypass && !isOwner) {
    const power = seatType === 'power';
    return (
      <Pane>
        <PaneHeader eyebrow="Workspace" title="Your seat" />
        <PlanCard badge="YOUR SEAT" name={power ? 'Power seat' : 'Max seat'} price={power ? 'Power' : 'Max'} cycle="access"
          desc={power
            ? 'Data, dashboards, and the knowledge graph. Your seat does not include AI chat or investigations — ask an owner or admin for a Max seat to unlock them.'
            : 'Full access — AI chat, investigations, data, dashboards, and the knowledge graph.'} />
      </Pane>
    );
  }

  const rows = [
    { label: 'Workspaces owned', used: usage.workspaces, limit: plan?.max_workspaces },
    { label: 'Seats', used: usage.seats, limit: plan?.max_seats },
    { label: 'Signals today', used: usage.signals_today, limit: plan?.signals_per_day },
    { label: 'Storage', used: storageUsedGb, limit: plan?.storage_included_gb, unit: 'GB' },
    { label: 'Scrapes today', used: usage.scrapes_today, limit: null },
  ];

  return (
    <Pane>
      <PaneHeader eyebrow="Workspace" title="Plan & usage" desc="Your plan and how much of Vernais you're using." />

      {/* A TRIAL account holds a REAL plan with that plan's real capacity — it simply was not
          bought. So the meters below are unchanged and honest, and only the PRICE changes: quoting
          $2,199/month to someone who was handed a code reads as a bill they owe. */}
      <PlanCard
        badge={bypass ? 'TESTING ACCOUNT' : trial ? 'FREE TRIAL' : 'CURRENT PLAN'}
        name={bypass ? 'Internal · unlimited (test)' : (plan ? `Vernais · ${plan.name}` : 'No plan selected')}
        // No figure at all on a trial. "Free" beside a "/ trial" unit still reads as a price line,
        // and any number here reads as something owed. Just say what it is.
        price={trial ? 'Free trial' : bypass ? 'Free' : PRICING_VISIBLE ? `$${(plan?.platform_fee || 0).toLocaleString()}` : PRICE_SOON}
        cycle={trial || bypass || !PRICING_VISIBLE ? '' : '/ month'}
        desc={bypass
          ? 'This account bypasses billing — every limit is waived and nothing is metered or charged.'
          : trial
            ? `You're on a free trial of ${plan?.name || 'Vernais'} — the full plan, nothing to pay. The limits below are the ones that apply.`
            : (plan ? (plan.blurb || 'Your current plan.') : 'Choose a plan to start using Vernais.')}>
        {!bypass && !trial && canManageBilling && (
          <Button variant="primary" onClick={() => setShowPicker(true)}>{plan ? 'Change plan' : 'Choose a plan'}</Button>
        )}
        {!bypass && !trial && !canManageBilling && (
          <span className="faint set-note">Only an owner or admin can change the plan.</span>
        )}
      </PlanCard>

      {/* Usage — app3 `.bill__cap` meters (over/warn/ok state, tag pill, action). */}
      <Section title="Usage & capacity" desc="Where you stand against your plan's included limits.">
        <div className="bill__caps">
          {rows.map((u) => <UsageCap key={u.label} {...u} />)}
        </div>
      </Section>

      {plan && !bypass && (
        <Section title="Plan features" desc="What's included on your current plan.">
          <Row label="Web scraping"><span className="mono set-val">{plan.scraping === 'unlimited' ? 'Unlimited' : 'Pay-as-you-go'}</span></Row>
          <Row label="Custom integrations"><span className="mono set-val">{plan.custom_integrations ? 'Included' : 'Enterprise only'}</span></Row>
          <Row label="SSO / SCIM"><span className="mono set-val">{plan.sso ? 'Included' : 'Enterprise only'}</span></Row>
          <Row label="Signal overage"><span className="mono set-val">{!PRICING_VISIBLE ? PRICE_SOON : plan.signal_overage_per_m ? `$${plan.signal_overage_per_m} / million` : 'Negotiated'}</span></Row>
          <Row label="Storage included"><span className="mono set-val">{plan.storage_included_gb == null ? 'Unlimited' : `${plan.storage_included_gb.toLocaleString()} GB`}</span></Row>
          <Row label="Storage overage"><span className="mono set-val">{!PRICING_VISIBLE ? PRICE_SOON : plan.storage_overage_per_gb ? `$${plan.storage_overage_per_gb} / GB` : 'No overage charge'}</span></Row>
          <Row label="Support"><span className="mono set-val">{plan.support} · SLA {plan.sla}</span></Row>
        </Section>
      )}

      <p className="faint mono set-meta">
        Payments aren&apos;t wired yet — selecting a plan applies it immediately for testing. Stripe checkout drops in here later.
      </p>

      {showPicker && (
        <>
          <div className="scrim" onClick={() => setShowPicker(false)} />
          {/* Caps divide by --zoom. This sits inside `.app{zoom}`, which AtmosProvider now drives
              to 1.0-1.25, and viewport units ignore zoom — so `calc(100vh - 48px)` rendered ~22%
              TALLER than the screen on a wide monitor and the dialog ran off both the top and the
              bottom, cutting off "Change your plan" and the tier buttons. Same correction as the
              .modal base in atmosphor.css; an identity at zoom 1. */}
          <div style={{
            position: 'fixed', left: '50%', top: '50%', transform: 'translate(-50%,-50%)',
            zIndex: 'var(--z-modal)', width: 'min(1200px,calc((100vw - 48px) / var(--zoom,1)))',
            maxHeight: 'calc((100dvh - 48px) / var(--zoom,1))', overflow: 'auto',
            background: 'var(--over)', border: '1.5px solid var(--frame)',
            borderRadius: 'var(--r-lg)', boxShadow: 'var(--shadow-modal)', padding: '32px',
          }}>
            <PlanSelection
              user={session?.user}
              currentPlan={plan?.key}
              title="Change your plan"
              subtitle="Switch tiers anytime. Downgrades keep your data — you just can't exceed the new limits."
              onClose={() => setShowPicker(false)}
              onSelected={(payload) => { setShowPicker(false); applyPayload?.(payload); load(); }}
            />
          </div>
        </>
      )}
    </Pane>
  );
}

/* ── Appearance ────────────────────────────────────────────────────────────── */
/* The two palettes, as LITERAL hex — a preview must paint the theme you are not currently in, so
   it cannot use tokens (those always resolve to the ACTIVE theme). Values mirror tokens.css:
   `:root` for light and the dark block for dark. If the palette is retuned, retune these. */
const THEME_PREVIEWS = [
  { id: 'light', label: 'Light', bg: '#ffffff', rail: '#f7f6f5', card: '#ffffff',
    frame: '#e7e3de', line: '#d8d3cc', accent: '#ff6300' },
  { id: 'dark', label: 'Dark', bg: '#100f0e', rail: '#1a1815', card: '#1c1a17',
    frame: '#322e29', line: '#3d3833', accent: '#ff6300' },
];

function AppearancePane({ theme, setTheme, notify }) {
  const [collapsedDefault, setCollapsedDefault] = useState(false);
  useEffect(() => { try { setCollapsedDefault(localStorage.getItem('masterCollapsed') === '1'); } catch { /* ignore */ } }, []);
  const setCollapse = (v) => {
    setCollapsedDefault(v);
    try { localStorage.setItem('masterCollapsed', v ? '1' : '0'); } catch { /* ignore */ }
    notify('Preference saved — applies on next reload.');
  };

  // Rail width lock. Unlike the collapse pref this applies IMMEDIATELY — the pref module
  // broadcasts and MasterPanel re-reads, so the handle goes inert as soon as the switch flips.
  const [railLocked, setRailLocked] = useState(false);
  useEffect(() => { setRailLocked(getRailFixed()); }, []);
  const lockRail = (v) => {
    setRailLocked(v);
    setRailFixed(v);
    notify(v ? 'Sidebar width locked.' : 'Sidebar width unlocked — drag its edge to resize.');
  };

  // Accent color — frontend-only, wired to the same mechanism as theme (a CSS custom
  // property on <html> + localStorage), re-applied on mount so it survives a reload.
  const [accent, setAccentState] = useState(DEFAULT_ACCENT);
  // persist:false — re-applying the SAVED accent must never WRITE one. It used to, which is how simply
  // opening this pane permanently stamped the (then blue) default onto every user. See accent.js.
  useEffect(() => { const stored = getStoredAccent(); setAccentState(stored); applyAccent(stored, { persist: false }); }, []);
  const pickAccent = (hex) => {
    setAccentState(hex);
    applyAccent(hex);
    notify('Accent color updated.');
  };

  return (
    <Pane>
      <PaneHeader eyebrow="Preferences" title="Appearance" />
      <Section title="Theme" desc="Switch between the warm light and dark palettes.">
        {/* PREVIEW CARDS, not a segmented control. A two-word toggle asks the user to remember what
            each palette looks like; a card SHOWS it — the rail, the surface, the accent — so the
            choice is made by looking rather than by guessing. Each preview is a handful of divs
            painted with that palette's LITERAL hex values, deliberately not tokens: the whole point
            is to render the palette you are NOT currently in. */}
        <div className="set-themes" role="radiogroup" aria-label="Theme">
          {THEME_PREVIEWS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="radio"
              aria-checked={theme === t.id}
              className={'set-theme' + (theme === t.id ? ' set-theme--on' : '')}
              onClick={() => setTheme?.(t.id)}
            >
              <span className="set-theme__art" style={{ background: t.bg, borderColor: t.frame }} aria-hidden="true">
                <span className="set-theme__rail" style={{ background: t.rail, borderColor: t.frame }}>
                  <span className="set-theme__dot" style={{ background: t.accent }} />
                  <span className="set-theme__line" style={{ background: t.line }} />
                  <span className="set-theme__line" style={{ background: t.line, width: '58%' }} />
                  <span className="set-theme__line" style={{ background: t.line, width: '72%' }} />
                </span>
                <span className="set-theme__body">
                  <span className="set-theme__bar" style={{ background: t.line, width: '54%' }} />
                  <span className="set-theme__card" style={{ background: t.card, borderColor: t.frame }} />
                  <span className="set-theme__card" style={{ background: t.card, borderColor: t.frame }} />
                </span>
              </span>
              <span className="set-theme__foot">
                <span className="set-theme__name">{t.label}</span>
                {theme === t.id && <Icon name="check" size={14} />}
              </span>
            </button>
          ))}
        </div>
      </Section>

      <Section title="Accent color"
        desc="One accent color across the product. Only the accent changes — every other surface, text and tone stays exactly the same.">
        <div className="cgrid">
          {ACCENT_COLORS.map((c) => {
            const on = c.hex.toLowerCase() === (accent || '').toLowerCase();
            return (
              <button
                key={c.hex}
                type="button"
                className={`cswatch ${on ? 'cswatch--on' : ''}`}
                title={c.name}
                aria-pressed={on}
                onClick={() => pickAccent(c.hex)}
              >
                <span className="cswatch__dot" style={{ background: c.hex }}>
                  {on && <Icon name="check" size={12} />}
                </span>
                <span className="cswatch__name">
                  {c.name}{c.def && <span className="faint"> · default</span>}
                </span>
              </button>
            );
          })}
        </div>
      </Section>

      <Section title="Layout">
        <Row label="Collapse the sidebar by default" help="Start with a compact navigation rail. Applies on the next reload.">
          <Switch checked={collapsedDefault} onChange={setCollapse} />
        </Row>
        <Row label="Lock the sidebar width"
             help="Keep the navigation rail at its standard width. The drag handle is disabled while this is on.">
          <Switch checked={railLocked} onChange={lockRail} />
        </Row>
      </Section>
    </Pane>
  );
}

