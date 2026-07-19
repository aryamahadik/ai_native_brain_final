'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import authApi from '@/lib/authApi';
import workspaceApi from '@/lib/workspaceApi';
import codebaseApi from '@/lib/codebaseApi';
import billingApi from '@/lib/billingApi';
import memoryApi from '@/lib/memoryApi';
import PlanSelection from '@/components/billing/PlanSelection';
import { CHAT_MODELS, EFFORT_LEVELS, DEFAULT_MODEL } from '@/lib/chatModels';
import PermissionEditor from '@/components/iam/PermissionEditor';
import '@/components/iam/permissions.css';
import WorkflowsEditor from '@/components/products/WorkflowsEditor';
import { listProducts } from '@/lib/productsApi';
import IdentityGrid from '@/components/identity/IdentityGrid';
import { Avatar } from '@/lib/avatars';
import { WorkspaceLogo } from '@/lib/workspaceLogos';
import { confirmDialog } from '@/lib/notify';
import { NOTIF_SETTINGS, getNotifPrefs, setNotifPref, desktopPermission, requestDesktopPermission } from '@/lib/notifications';
import { PRESENCE_OPTIONS } from '@/lib/presence';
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
    { id: 'workflows',     label: 'Workflows',         icon: 'layers' },
    { id: 'codebase',      label: 'Codebase',          icon: 'layers' },
    { id: 'invitations',   label: 'Invitations',       icon: 'link' },
    { id: 'billing',       label: 'Plan & usage',      icon: 'card' },
  ] },
  { group: 'Preferences', items: [
    { id: 'appearance',    label: 'Appearance',        icon: 'moon' },
    { id: 'chat',          label: 'Chat & AI',         icon: 'ai' },
    { id: 'memory',        label: 'Memory',            icon: 'spark' },
  ] },
];
const ALL_IDS = NAV.flatMap((g) => g.items.map((i) => i.id));

const fmtDate = (iso) => {
  if (!iso) return '';
  const d = new Date(iso.includes?.('T') ? iso : String(iso).replace(' ', 'T'));
  if (isNaN(d)) return '';
  return d.toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' });
};
const fmtNum = (n) => (n == null ? '' : Number(n).toLocaleString());
// No roles anymore — a person is either the workspace Owner (creator) or a Member whose exact
// permissions the owner assigns. Any legacy role key falls back to 'Member'.
const ROLE_LABEL = { owner: 'Owner', created: 'Owner' };

function Row({ label, help, children, htmlFor, stack }) {
  return (
    <div className="set-row" style={stack ? { alignItems: 'flex-start', flexDirection: 'column', gap: 8 } : undefined}>
      <div className="col gap1" style={stack ? { width: '100%' } : undefined}>
        <label htmlFor={htmlFor} className="strong" style={{ fontSize: 'var(--t-sm)' }}>{label}</label>
        {help && <span className="faint" style={{ fontSize: 'var(--t-xs)' }}>{help}</span>}
      </div>
      <div style={stack ? { width: '100%' } : { flex: 'none' }}>{children}</div>
    </div>
  );
}

function Section({ title, desc, children, footer, danger }) {
  return (
    <div className="set-sec" style={danger ? { borderColor: 'var(--danger-weak)' } : undefined}>
      {(title || desc) && (
        <div className="set-sec__head">
          {title && <h3 style={danger ? { color: 'var(--danger)' } : undefined}>{title}</h3>}
          {desc && <p className="set-sec__desc">{desc}</p>}
        </div>
      )}
      {children}
      {footer && <div style={{ marginTop: 16, paddingTop: 14, borderTop: '1px solid var(--hairline)' }}>{footer}</div>}
    </div>
  );
}

export default function SettingsPage({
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

  // Gate the WORKSPACE admin panes by permission — a non-admin sees ONLY personal panes. This is what
  // Gate panes the caller can't use: workspace-admin panes need their perm; the Chat & AI defaults are
  // only relevant to someone who can actually use AI chat (chat.use) — a Power seat / AI-disabled member
  // never sees it. (settings.personal panes — Profile/Login/Notifications — are always available.)
  const PANE_PERM = {
    workspace: 'workspace.settings', permissions: 'team.manage',
    workflows: 'workspace.settings', invitations: 'team.manage', codebase: 'codebase.manage',
    chat: 'chat.use',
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

  return (
    <div className="view__pad set">
      <div className="psettings">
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

        <main className="set-main">
          <div className="phead">
            <div className="phead__title">
              <div className="eyebrow">CONTROL CENTER</div>
              <h1>Settings</h1>
            </div>
            <div className="row gap2" style={{ alignItems: 'center' }}>
              <span style={ART_BOX}>
                <WorkspaceLogo id={activeWorkspace?.logo} seed={activeWorkspace?.slug || activeWorkspace?.name} size={34} rounded={false} />
              </span>
              <span className="col gap1">
                <span className="strong" style={{ fontSize: 'var(--t-sm)' }}>{activeWorkspace?.name || 'Workspace'}</span>
              </span>
            </div>
          </div>
          {cat === 'profile' && (
              <ProfilePane user={user} activeWorkspace={activeWorkspace} applyPayload={applyPayload} notify={notify} onLogout={onLogout} />
            )}
            {cat === 'security' && <SecurityPane user={user} notify={notify} onLogout={onLogout} />}
            {cat === 'notifications' && <NotificationsPane notify={notify} />}
            {cat === 'memory' && <MemoryPane notify={notify} />}
            {cat === 'workspace' && (
              <WorkspacePane session={session} applyPayload={applyPayload} notify={notify}
                onSwitchWorkspace={onSwitchWorkspace} onAddWorkspace={onAddWorkspace}
                onDeleteWorkspace={onDeleteWorkspace} onLeaveWorkspace={onLeaveWorkspace} />
            )}
            {cat === 'permissions' && (
              <div className="col" style={{ gap: 14 }}>
                <div className="row between" style={{ alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <h2 style={{ fontSize: 'var(--t-h3)', fontWeight: 600, letterSpacing: '-.02em', margin: 0 }}>Members &amp; permissions</h2>
                </div>
                <PermissionEditor />
              </div>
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
            {cat === 'chat' && <ChatPane notify={notify} />}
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

function PaneHeader({ eyebrow, title, desc }) {
  return (
    <div className="set-sec__head" style={{ border: 0, padding: 0, margin: 0 }}>
      {eyebrow && <div className="eyebrow eyebrow--accent">{eyebrow}</div>}
      <h2 style={{ fontSize: 'var(--t-h2)', fontWeight: 500, letterSpacing: '-.025em', marginTop: 7 }}>{title}</h2>
      {desc && <p className="set-sec__desc" style={{ marginTop: 8, maxWidth: '58ch' }}>{desc}</p>}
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
    <div className="col gap4">
      <PaneHeader eyebrow="Workspace" title="Workflows"
        desc="The states work moves through — a state can branch to multiple next states. Workflows are set per product: only the initiatives assigned to a product follow its workflow, so editing one product never changes another's board. Assign an initiative to a product (Initiatives → ⋯ → Add to product) to put it on that workflow." />
      {products === null ? (
        <Section><Spinner size={16} /> <span className="muted" style={{ fontSize: 'var(--t-sm)' }}>Loading products…</span></Section>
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
            <span className="faint mono" style={{ fontSize: 'var(--t-xs)' }}>{(selected?.workflows || []).length} workflow{(selected?.workflows || []).length === 1 ? '' : 's'}</span>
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
    </div>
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
    <div className="col gap4">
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
              <div className="col gap1"><span className="strong" style={{ fontSize: 'var(--t-sm)' }}>Currently approved</span><span className="mono faint" style={{ fontSize: 'var(--t-xs)' }}>{active.full_name} · {active.default_branch || 'main'}</span></div>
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
      <Section title="Temporary analysis storage" desc="When Chat or Act analyzes code, it creates a read-only temporary checkout isolated to the requesting workspace and user. It is removed automatically after one hour; to analyze it again, clone it again.">
        <div className="faint" style={{ fontSize: 'var(--t-sm)', lineHeight: 1.55 }}>
          Repository files are treated as untrusted data. The AI cannot switch to a local server checkout, another workspace’s checkout, or a repository that was not explicitly approved for Act.
        </div>
      </Section>
    </div>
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

  async function pickAvatar(id) {
    if (avBusy) return;
    setAvBusy(true);
    try { applyPayload(await authApi.updateAvatar(id)); notify('Avatar updated.'); }
    catch (e) { notify(e.message || 'Could not update your avatar.', 'err'); }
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
    <div className="col gap4">
      <PaneHeader eyebrow="Account" title="Profile" desc="Your personal details across every workspace you belong to." />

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
          <span className="set-id__chip set-id__chip--off">Member since {fmtDate(user.created_at)}</span>
        </div>
      </div>

      <Section title="Avatar" desc="Your cartoon character — shown on the sidebar, members, and anything you create.">
        <Row label="Your avatar" help={user.avatar ? 'A character you picked.' : 'Automatically chosen for you — pick your own below.'}>
          <div className="row gap3" style={{ alignItems: 'center' }}>
            <span style={ART_BOX} className="set-photo__avatar">
              <Avatar id={user.avatar} seed={user.email || user.name} size={48} rounded={false} />
            </span>
            <Button variant="ghost" icon="spark" onClick={() => setAvOpen((o) => !o)} aria-expanded={avOpen}>
              {avOpen ? 'Close' : 'Change avatar'}
            </Button>
          </div>
        </Row>
        {avOpen && (
          <div style={{ marginTop: 14 }}>
            <IdentityGrid kind="avatar" value={user.avatar || ''} seed={user.email || user.name}
              onSelect={pickAvatar} tile={56} />
          </div>
        )}
      </Section>

      <Section title="Display name" desc="Shown on activity, members, and anything you create.">
        <Row label="Name" htmlFor="set-name" help="Up to 80 characters.">
          <div className="row gap2">
            <input id="set-name" className="input" value={name} maxLength={80}
              onChange={(e) => setName(e.target.value)} placeholder="Your name" />
            <Button variant="primary" disabled={!nameDirty || savingName} onClick={saveName}>
              {savingName ? 'Saving…' : 'Save'}
            </Button>
          </div>
        </Row>
      </Section>

      <Section title="Role & about" desc="Your title and a short description — shown on your profile card to everyone in the workspace.">
        <Row label="Role / title" htmlFor="set-title" help="e.g. Product Manager. Up to 120 characters.">
          <input id="set-title" className="input" value={title} maxLength={120}
            onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Product Manager" />
        </Row>
        <Row label="About you" htmlFor="set-bio" stack help="A short line about what you do — up to 300 characters.">
          <textarea id="set-bio" className="textarea" value={bio} maxLength={300} rows={4}
            style={{ width: '100%', minHeight: 96, resize: 'vertical' }}
            onChange={(e) => setBio(e.target.value)} placeholder="A short line about what you do — shown on your profile." />
        </Row>
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <Button variant="primary" disabled={!aboutDirty || savingAbout} onClick={saveAbout}>
            {savingAbout ? 'Saving…' : 'Save'}
          </Button>
        </div>
      </Section>

      <Section title="Email address" desc="Changing your email requires confirming from the new address.">
        <Row label="Current email" help="This is how you sign in.">
          <span className="mono strong" style={{ fontSize: 'var(--t-sm)' }}>{user.email}</span>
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
            {emailMsg && <div className="faint" style={{ fontSize: 'var(--t-xs)' }}>{emailMsg}</div>}
            {devLink && <div className="faint mono" style={{ fontSize: 'var(--t-2xs)' }}>Dev: <a href={devLink}>open confirmation link</a></div>}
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
            <span className="faint" style={{ fontSize: 'var(--t-xs)' }}>Workspaces you own are deleted for everyone. This can&apos;t be undone.</span>
          </div>
          <Button variant="danger" pill icon="trash" onClick={() => setDelOpen(true)}>Delete account</Button>
        </div>
      </Section>

      {delOpen && <DeleteAccountModal user={user} onClose={() => setDelOpen(false)} onDeleted={onLogout} notify={notify} />}
    </div>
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
              <span className="strong" style={{ fontSize: 'var(--t-sm)' }}>Google sign-in confirmed</span>
              <span className="faint" style={{ fontSize: 'var(--t-xs)' }}>Your active Google-authenticated session authorizes this deletion. You do not need to create a password first.</span>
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
    <div className="col gap4">
      <PaneHeader eyebrow="Account" title="Login & security" desc="Manage your password and the devices signed in to your account." />

      {googleOnly ? (
        <Section title="Add a password" desc="You currently sign in with Google. Adding a password is optional and does not disconnect Google sign-in.">
          <div className="row gap2" style={{ flexWrap: 'wrap' }}>
            <Button variant="primary" onClick={requestPasswordSetup} disabled={setupBusy}>
              {setupBusy ? 'Preparing…' : 'Send password setup link'}
            </Button>
            {setupMessage && <span className="faint" style={{ fontSize: 'var(--t-xs)' }}>{setupMessage}</span>}
          </div>
          {setupLink && <div className="faint mono" style={{ fontSize: 'var(--t-2xs)', marginTop: 10 }}>Development delivery: <a href={setupLink}>open secure password setup link</a></div>}
        </Section>
      ) : (
      <Section title="Change password" desc="Changing your password signs out every other device.">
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
        desc="Devices currently signed in to your account."
        footer={others > 0 && (
          <Button variant="ghost" icon="logout" onClick={revokeOthers}>Sign out of all other devices</Button>
        )}>
        {sessLoading ? (
          <Skeleton height={48} />
        ) : (sessions || []).length === 0 ? (
          <div className="muted" style={{ fontSize: 'var(--t-sm)' }}>No active sessions found.</div>
        ) : (
          (sessions || []).map((s) => (
            <div className="set-row" key={s.id}>
              <div className="row gap3">
                <span className="set-dev"><Icon name="globe" size={15} /></span>
                <div className="col gap1">
                  <span className="strong" style={{ fontSize: 'var(--t-sm)' }}>
                    {s.label}
                    {s.current && <span className="set-cur-tag" style={{ marginLeft: 8 }}>This device</span>}
                  </span>
                  <span className="mono faint" style={{ fontSize: 'var(--t-2xs)' }}>{s.ip} · signed in {fmtDate(s.created_at)}</span>
                </div>
              </div>
              <IconButton variant="ghost" size="sm" icon="logout" title={s.current ? 'Sign out' : 'Revoke session'}
                disabled={busyId === s.id} onClick={() => revoke(s)} />
            </div>
          ))
        )}
      </Section>
    </div>
  );
}

/* ── Notifications (device preferences — the SAME store lib/notifications enforces) ───── */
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
    <div className="col gap4">
      <PaneHeader eyebrow="Account" title="Notifications" desc="Choose how and what Vernais alerts you about. Your status (set from your avatar) can mute these — see below. Saved on this device." />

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

      <Section title="Your status controls notifications">
        <p className="faint" style={{ fontSize: 'var(--t-xs)', marginBottom: 10 }}>
          Set your status from your profile avatar in the sidebar. It overrides everything above:
        </p>
        {PRESENCE_OPTIONS.map((s) => (
          <Row key={s.id} label={(
            <span className="row gap2" style={{ alignItems: 'center' }}>
              <span style={{ fontSize: 15, lineHeight: 1 }}>{s.emoji}</span>
              {s.label}
            </span>
          )} help={s.desc}>
            <span className="faint" style={{ fontSize: 'var(--t-xs)' }}>{POLICY_LABEL[s.notify]}</span>
          </Row>
        ))}
      </Section>
    </div>
  );
}
const POLICY_LABEL = { all: 'All alerts', mentions: 'Mentions & DMs', urgent: 'Urgent only', none: 'Muted' };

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
  async function pickLogo(id) {
    if (logoBusy) return;
    setLogoBusy(true);
    try {
      const payload = await workspaceApi.update(activeId, { logo: id });
      applyPayload(payload);
      setDetail((d) => ({ ...d, logo: id }));
      notify('Workspace logo updated.');
    } catch (e) { notify(e.message || 'Could not update the logo.', 'err'); }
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

  if (loading) return <div className="col gap4"><PaneHeader eyebrow="Workspace" title="General" /><Skeleton height={120} /></div>;

  return (
    <div className="col gap4">
      <PaneHeader eyebrow="Workspace" title="General" desc="The identity and settings of the workspace you're in." />

      <Section title="Workspace details"
        desc={canEdit ? 'Rename or describe this workspace.' : 'Only owners and admins can change these.'}>
        <Row label="Name" htmlFor="set-ws-name" help="The display name across the app.">
          <input id="set-ws-name" className="input" value={name} maxLength={60} disabled={!canEdit}
            onChange={(e) => setName(e.target.value)} placeholder="Workspace name" />
        </Row>
        <Row label="Description" htmlFor="set-ws-desc" help="A short line about what this workspace is for." stack>
          <textarea id="set-ws-desc" className="textarea" rows={2} maxLength={500} disabled={!canEdit}
            value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="What this workspace tracks…" />
        </Row>
        <Row label="Workspace ID (slug)" help="A permanent identifier — it can't be changed.">
          <code className="mono faint" style={{ fontSize: 'var(--t-xs)' }}>{detail?.slug}</code>
        </Row>
        {canEdit && (
          <div style={{ marginTop: 14 }}>
            <Button variant="primary" disabled={!dirty || saving} onClick={save}>
              {saving ? 'Saving…' : 'Save changes'}
            </Button>
          </div>
        )}
      </Section>

      <Section title="Workspace logo"
        desc={canEdit ? 'The pixel mark for this workspace, shown in the switcher and across the app.'
                      : 'Only owners and admins can change the workspace logo.'}>
        <Row label="Logo" help={detail?.logo ? 'A custom pixel mark.' : 'Automatically derived from the workspace name.'}>
          <div className="row gap3" style={{ alignItems: 'center' }}>
            <span style={ART_BOX} className="set-photo__avatar">
              <WorkspaceLogo id={detail?.logo} seed={detail?.slug || detail?.name} size={48} rounded={false} />
            </span>
            {canEdit && (
              <Button variant="ghost" icon="grid" onClick={() => setLogoOpen((o) => !o)} aria-expanded={logoOpen}>
                {logoOpen ? 'Close' : 'Change logo'}
              </Button>
            )}
          </div>
        </Row>
        {canEdit && logoOpen && (
          <div style={{ marginTop: 14 }}>
            <IdentityGrid kind="workspace" value={detail?.logo || ''} seed={detail?.slug || detail?.name}
              onSelect={pickLogo} tile={56} />
          </div>
        )}
      </Section>

      <Section title="About">
        <Row label="Owner"><span className="mono" style={{ fontSize: 'var(--t-sm)' }}>{detail?.owner?.name || detail?.owner?.email || ''}{detail?.owner?.is_me && <span className="chip" style={{ marginLeft: 6 }}>You</span>}</span></Row>
        <Row label="Members"><span className="num" style={{ fontSize: 'var(--t-sm)' }}>{fmtNum(detail?.member_count)} {detail?.member_count === 1 ? 'person' : 'people'}</span></Row>
        <Row label="Created"><span className="mono faint" style={{ fontSize: 'var(--t-xs)' }}>{fmtDate(detail?.created_at)}</span></Row>
      </Section>

      <Section title="Your workspaces" desc="Switch between workspaces, or create and join more."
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
                    <span className="strong" style={{ fontSize: 'var(--t-sm)' }}>{w.name}</span>
                    <Chip mono>{w.tag === 'joined' ? 'Joined' : 'Created'}</Chip>
                  </span>
                  <span className="mono faint" style={{ fontSize: 'var(--t-2xs)' }}>{w.slug} · {ROLE_LABEL[w.role] || 'Member'}</span>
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
              <span className="faint" style={{ fontSize: 'var(--t-xs)' }}>Permanently erases its data. Integrations stay connected.</span>
            </div>
            <Button variant="danger" pill icon="trash" onClick={async () => {
              if (await confirmDialog('This permanently erases all of its data.', { title: `Delete workspace "${detail?.name}"?`, confirmLabel: 'Delete', danger: true })) onDeleteWorkspace?.(activeId);
            }}>Delete workspace</Button>
          </div>
        ) : (
          <div className="set-danger">
            <div className="col gap1">
              <span className="set-danger__t">Leave this workspace</span>
              <span className="faint" style={{ fontSize: 'var(--t-xs)' }}>You&apos;ll need a new invite to return.</span>
            </div>
            <Button variant="danger" pill icon="logout" disabled={leaveBusy} onClick={leave}>{leaveBusy ? 'Leaving…' : 'Leave workspace'}</Button>
          </div>
        )}
      </Section>
    </div>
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

  if (loading) return <div className="col gap4"><PaneHeader eyebrow="Workspace" title="Invitations" /><Skeleton height={120} /></div>;

  return (
    <div className="col gap4">
      <PaneHeader eyebrow="Workspace" title="Invitations" desc="Bring teammates into this workspace." />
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
    </div>
  );
}

/* ── Plan & usage ──────────────────────────────────────────────────────────── */
function _limitLabel(v) { return v == null ? 'Unlimited' : fmtNum(v); }
function _pct(used, limit) {
  if (limit == null || !limit) return 0;
  return Math.min(100, Math.round((Number(used || 0) / limit) * 100));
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
  else foot = <span>{pct}% of {_limitLabel(limit)}{unit ? ` ${unit}` : ''} included</span>;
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
  return (
    <div className="bill__plan bill__box bill__box--flush">
      <div className="bill__plan-head">
        <div className="bill__plan-id">
          <span className="eyebrow">{badge}</span>
          <div className="bill__tier" style={{ marginTop: 9 }}>{name}</div>
          <p className="bill__tagline">{desc}</p>
        </div>
        <div className="bill__plan-price">
          <span className="bill__price-v">{price}</span>
          <span className="bill__price-u">{cycle}</span>
        </div>
      </div>
      {children && <div className="bill__plan-foot">{children}</div>}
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
  const plan = summary?.plan || billing.plan || null;
  const usage = summary?.usage || billing.usage || {};
  const canManageBilling = !!summary?.can_manage_billing;

  // Billing disabled → the original self-hosted card (unlimited, no metering).
  if (!enabled) {
    return (
      <div className="col gap4">
        <PaneHeader eyebrow="Workspace" title="Plan & usage" desc="Your plan and how much of Vernais you're using." />
        <PlanCard badge="CURRENT PLAN" name="Vernais · Self-hosted" price="$0"
          desc="Billing is disabled on this deployment — all features are unlimited and unmetered." />
      </div>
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
      <div className="col gap4">
        <PaneHeader eyebrow="Workspace" title="Your seat" desc="Your access in this workspace." />
        <PlanCard badge="YOUR SEAT" name={power ? 'Power seat' : 'Max seat'} price={power ? 'Power' : 'Max'} cycle="access"
          desc={power
            ? 'Data, dashboards, and the knowledge graph. Your seat does not include AI chat or investigations — ask an owner or admin for a Max seat to unlock them.'
            : 'Full access — AI chat, investigations, data, dashboards, and the knowledge graph.'} />
        <p className="faint" style={{ fontSize: 'var(--t-xs)' }}>
          You&apos;re a member of this workspace — the owner manages the plan and billing. You hold a seat, with nothing to pay.
        </p>
      </div>
    );
  }

  const rows = [
    { label: 'Workspaces owned', used: usage.workspaces, limit: plan?.max_workspaces },
    { label: 'Seats', used: usage.seats, limit: plan?.max_seats },
    { label: 'Signals today', used: usage.signals_today, limit: plan?.signals_per_day },
    { label: 'Storage', used: usage.storage_gb, limit: plan?.storage_included_gb, unit: 'GB' },
    { label: 'Scrapes today', used: usage.scrapes_today, limit: null },
  ];

  return (
    <div className="col gap4">
      <PaneHeader eyebrow="Workspace" title="Plan & usage" desc="Your plan and how much of Vernais you're using." />

      <PlanCard
        badge={bypass ? 'TESTING ACCOUNT' : 'CURRENT PLAN'}
        name={bypass ? 'Internal · unlimited (test)' : (plan ? `Vernais · ${plan.name}` : 'No plan selected')}
        price={`$${(plan?.platform_fee || 0).toLocaleString()}`}
        desc={bypass
          ? 'This account bypasses billing — every limit is waived and nothing is metered or charged.'
          : (plan ? (plan.blurb || 'Your current plan.') : 'Choose a plan to start using Vernais.')}>
        {!bypass && canManageBilling && (
          <Button variant="primary" onClick={() => setShowPicker(true)}>{plan ? 'Change plan' : 'Choose a plan'}</Button>
        )}
        {!bypass && !canManageBilling && (
          <span className="faint" style={{ fontSize: 'var(--t-xs)' }}>Only an owner or admin can change the plan.</span>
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
          <Row label="Web scraping"><span className="mono" style={{ fontSize: 'var(--t-sm)' }}>{plan.scraping === 'unlimited' ? 'Unlimited' : 'Pay-as-you-go'}</span></Row>
          <Row label="Custom integrations"><span className="mono" style={{ fontSize: 'var(--t-sm)' }}>{plan.custom_integrations ? 'Included' : 'Enterprise only'}</span></Row>
          <Row label="SSO / SCIM"><span className="mono" style={{ fontSize: 'var(--t-sm)' }}>{plan.sso ? 'Included' : 'Enterprise only'}</span></Row>
          <Row label="Signal overage"><span className="mono" style={{ fontSize: 'var(--t-sm)' }}>{plan.signal_overage_per_m ? `$${plan.signal_overage_per_m} / million` : 'Negotiated'}</span></Row>
          <Row label="Storage included"><span className="mono" style={{ fontSize: 'var(--t-sm)' }}>{plan.storage_included_gb == null ? 'Unlimited' : `${plan.storage_included_gb.toLocaleString()} GB`}</span></Row>
          <Row label="Storage overage"><span className="mono" style={{ fontSize: 'var(--t-sm)' }}>{plan.storage_overage_per_gb ? `$${plan.storage_overage_per_gb} / GB` : 'No overage charge'}</span></Row>
          <Row label="Support"><span className="mono" style={{ fontSize: 'var(--t-sm)' }}>{plan.support} · SLA {plan.sla}</span></Row>
        </Section>
      )}

      <p className="faint mono" style={{ fontSize: 'var(--t-2xs)' }}>
        Payments aren&apos;t wired yet — selecting a plan applies it immediately for testing. Stripe checkout drops in here later.
      </p>

      {showPicker && (
        <>
          <div className="scrim" onClick={() => setShowPicker(false)} />
          <div style={{
            position: 'fixed', left: '50%', top: '50%', transform: 'translate(-50%,-50%)',
            zIndex: 'var(--z-modal)', width: 'min(1200px,calc(100vw - 48px))',
            maxHeight: 'calc(100vh - 48px)', overflow: 'auto',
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
    </div>
  );
}

/* ── Appearance ────────────────────────────────────────────────────────────── */
function AppearancePane({ theme, setTheme, notify }) {
  const [collapsedDefault, setCollapsedDefault] = useState(false);
  useEffect(() => { try { setCollapsedDefault(localStorage.getItem('masterCollapsed') === '1'); } catch { /* ignore */ } }, []);
  const setCollapse = (v) => {
    setCollapsedDefault(v);
    try { localStorage.setItem('masterCollapsed', v ? '1' : '0'); } catch { /* ignore */ }
    notify('Preference saved — applies on next reload.');
  };

  // Accent color — frontend-only, wired to the same mechanism as theme (a CSS custom
  // property on <html> + localStorage), re-applied on mount so it survives a reload.
  const [accent, setAccentState] = useState(DEFAULT_ACCENT);
  useEffect(() => { const stored = getStoredAccent(); setAccentState(stored); applyAccent(stored); }, []);
  const pickAccent = (hex) => {
    setAccentState(hex);
    applyAccent(hex);
    notify('Accent color updated.');
  };

  return (
    <div className="col gap4">
      <PaneHeader eyebrow="Preferences" title="Appearance" desc="How Vernais looks on this device." />
      <Section title="Theme" desc="Switch between the warm light and dark palettes.">
        <SegmentedControl box value={theme}
          onChange={(v) => setTheme?.(v)}
          options={[
            { value: 'light', label: 'Light', icon: 'sun' },
            { value: 'dark', label: 'Dark', icon: 'moon' },
          ]} />
      </Section>

      <Section title="Accent color"
        desc="One accent color across the product. Only the accent changes — every other surface, text and tone stays exactly the same. Saved on this device.">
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
      </Section>
    </div>
  );
}

/* ── Chat & AI ─────────────────────────────────────────────────────────────── */
/* ── Memory — what the AI has learned about you, per workspace + per member.
      Previously invisible and writable only by the model; this is the inspect/edit/forget surface.
      The identity guard lives on the BACKEND (memory/facts.py), not here — a client-side check
      would be trivially bypassed by calling the endpoint directly, so a rejected edit comes back
      as HTTP 422 and we surface the server's own explanation. ── */
function MemoryPane({ notify }) {
  const [facts, setFacts] = useState(null);        // null = loading
  const [err, setErr] = useState('');
  const [maxChars, setMaxChars] = useState(600);
  const [editId, setEditId] = useState(null);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const d = await memoryApi.list();
      setFacts(d.facts || []);
      if (d.max_chars) setMaxChars(d.max_chars);
      setErr('');
    } catch (e) { setErr(e.message || 'Could not load memory.'); setFacts([]); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const startEdit = (f) => { setEditId(f.id); setDraft(f.text); setErr(''); };
  const cancelEdit = () => { setEditId(null); setDraft(''); setErr(''); };

  const save = async (id) => {
    const text = draft.trim();
    if (!text) return;
    setBusy(true);
    try {
      await memoryApi.edit(id, text);
      cancelEdit();
      await load();
      notify('Memory updated.');
    } catch (e) {
      // 422 = the identity guard refused it. Keep the editor open so the text isn't lost.
      setErr(e.message || 'Could not save.');
    }
    setBusy(false);
  };

  const remove = async (f) => {
    const ok = await confirmDialog(f.text, { title: 'Forget this?', confirmLabel: 'Forget' });
    if (!ok) return;
    try { await memoryApi.remove(f.id); await load(); notify('Forgotten.'); }
    catch (e) { notify(e.message || 'Could not forget that.', 'error'); }
  };

  const clearAll = async () => {
    const ok = await confirmDialog(
      `This permanently deletes all ${facts?.length || 0} things the AI remembers about you in this workspace. It cannot be undone.`,
      { title: 'Forget everything?', confirmLabel: 'Forget everything' });
    if (!ok) return;
    try { const d = await memoryApi.clear(); await load(); notify(`Forgot ${d.removed} ${d.removed === 1 ? 'memory' : 'memories'}.`); }
    catch (e) { notify(e.message || 'Could not clear memory.', 'error'); }
  };

  return (
    <>
      <PaneHeader
        eyebrow="Chat"
        title="Memory"
        desc="Things the AI has picked up about you from your conversations, and uses to personalise its answers. This is scoped to you in this workspace — nobody else on the team can see it."
      />

      <Section
        title="What the AI remembers"
        desc="Saved automatically as you chat. Edit anything that's wrong, or forget it entirely."
      >
        {facts === null && (
          <div className="col gap1">
            <Skeleton height={18} /><Skeleton height={18} width="72%" /><Skeleton height={18} width="55%" />
          </div>
        )}

        {facts !== null && facts.length === 0 && (
          <EmptyState icon="ai" title="Nothing remembered yet">
            As you chat, the AI saves durable facts about your preferences and work here. Your name,
            role and email are never stored — those come from your verified account.
          </EmptyState>
        )}

        {facts !== null && facts.length > 0 && (
          <div className="col gap1">
            {facts.map((f) => (
              <div className="set-row" key={f.id} style={{ alignItems: 'flex-start' }}>
                {editId === f.id ? (
                  <div className="col gap1" style={{ width: '100%' }}>
                    <textarea
                      className="textarea"
                      value={draft}
                      maxLength={maxChars}
                      rows={3}
                      autoFocus
                      onChange={(e) => setDraft(e.target.value)}
                      style={{ width: '100%', resize: 'vertical', fontSize: 'var(--t-sm)' }}
                    />
                    {err && <span style={{ color: 'var(--danger)', fontSize: 'var(--t-xs)' }}>{err}</span>}
                    <div className="row gap1" style={{ justifyContent: 'flex-end' }}>
                      <span className="faint" style={{ fontSize: 'var(--t-xs)', marginRight: 'auto' }}>
                        {draft.length} / {maxChars}
                      </span>
                      <Button variant="ghost" size="sm" onClick={cancelEdit} disabled={busy}>Cancel</Button>
                      <Button size="sm" onClick={() => save(f.id)} disabled={busy || !draft.trim()}>
                        {busy ? 'Saving…' : 'Save'}
                      </Button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="col gap1" style={{ minWidth: 0 }}>
                      <span style={{ fontSize: 'var(--t-sm)' }}>{f.text}</span>
                      {f.updated_at && (
                        <span className="faint" style={{ fontSize: 'var(--t-xs)' }}>
                          Updated {fmtDate(f.updated_at)}
                        </span>
                      )}
                    </div>
                    <div className="row gap1" style={{ flex: 'none' }}>
                      <IconButton variant="ghost" size="sm" icon="edit" title="Edit" aria-label="Edit this memory"
                                  onClick={() => startEdit(f)} />
                      <IconButton variant="ghost" size="sm" icon="trash" title="Forget" aria-label="Forget this memory"
                                  onClick={() => remove(f)} />
                    </div>
                  </>
                )}
              </div>
            ))}
          </div>
        )}

        {err && editId === null && (
          <p style={{ color: 'var(--danger)', fontSize: 'var(--t-xs)', marginTop: 10 }}>{err}</p>
        )}
      </Section>

      {facts !== null && facts.length > 0 && (
        <Section
          danger
          title="Forget everything"
          desc="Clears everything the AI remembers about you in this workspace. Your chats themselves are not deleted."
        >
          <Button variant="danger" onClick={clearAll}>Forget everything</Button>
        </Section>
      )}
    </>
  );
}

function ChatPane({ notify }) {
  const [model, setModel] = useState(DEFAULT_MODEL);
  const [thinking, setThinking] = useState(null);   // null | true | false
  const [effort, setEffort] = useState(null);        // null | low | medium | high

  useEffect(() => {
    try {
      const m = localStorage.getItem('atmos_chat_model'); if (m) setModel(m);
      const t = localStorage.getItem('atmos_chat_thinking'); if (t === 'true' || t === 'false') setThinking(t === 'true');
      const e = localStorage.getItem('atmos_chat_effort'); if (e) setEffort(e);
    } catch { /* ignore */ }
  }, []);

  const saveModel = (id) => { setModel(id); try { localStorage.setItem('atmos_chat_model', id); } catch { /* ignore */ } notify('Default model saved.'); };
  const saveThinking = (v) => { setThinking(v); try { localStorage.setItem('atmos_chat_thinking', String(v)); } catch { /* ignore */ } notify('Preference saved.'); };
  const saveEffort = (v) => {
    setEffort(v);
    try { if (v == null) localStorage.removeItem('atmos_chat_effort'); else localStorage.setItem('atmos_chat_effort', v); } catch { /* ignore */ }
    notify('Preference saved.');
  };

  return (
    <div className="col gap4">
      <PaneHeader eyebrow="Preferences" title="Chat & AI" desc="Defaults for new chats. Applies on this device." />

      <Section title="Default model" desc="The model new chats open with. You can still switch per chat.">
        {/* merged list — one box with hairline-divided selectable rows */}
        <div className="au-list">
          {CHAT_MODELS.map((m) => {
            const on = model === m.id;
            return (
              <button key={m.id} type="button"
                className="set-row"
                style={{ width: '100%', background: 'none', border: 0, borderBottom: '1px solid var(--hairline)', cursor: 'pointer', textAlign: 'left' }}
                onClick={() => saveModel(m.id)}
              >
                <span className="dot" style={{ background: on ? 'var(--accent)' : 'var(--hairline)' }} />
                <span className="col gap1" style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
                  <span className="row gap2" style={{ alignItems: 'center' }}>
                    <span className="strong" style={{ fontSize: 'var(--t-sm)' }}>{m.label}</span>
                    {m.primary && <Chip mono>Recommended</Chip>}
                  </span>
                  <span className="faint" style={{ fontSize: 'var(--t-xs)' }}>{m.desc}</span>
                </span>
                {on && <Icon name="check" size={15} style={{ color: 'var(--accent)' }} />}
              </button>
            );
          })}
        </div>
      </Section>

      <Section title="Reasoning">
        <Row label="Show the model's thinking" help="Reveal the live reasoning timeline as answers stream in.">
          <Switch checked={thinking !== false} onChange={(v) => saveThinking(v)} />
        </Row>
        <Row label="Reasoning effort" help="Higher effort means deeper reasoning and slower answers (for models that support it).">
          <SegmentedControl box value={effort || 'default'} onChange={(v) => saveEffort(v === 'default' ? null : v)}
            options={[{ value: 'default', label: 'Auto' }, ...EFFORT_LEVELS.filter((e) => e.id !== 'max').map((e) => ({ value: e.id, label: e.label }))]} />
        </Row>
      </Section>
    </div>
  );
}
