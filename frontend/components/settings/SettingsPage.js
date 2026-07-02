'use client';

// Settings — re-skinned onto atmos-ui (Path A: data/state/handlers UNCHANGED, only
// presentation swapped). Adopts app3's Settings design language: a `.phead` rail
// header + `SettingsNav` (`.pset-nav`) grouped nav, a `.phead` pane header + an
// account/workspace `.metastrip`, app3 `.set-sec` sections with `.set-row`/`.set-2col`
// rows, atmos Field/Input/Select/Switch/SegmentedControl/Button, KPIs for usage, and a
// `.set-danger` danger zone. The Billing "Plan & usage" pane is covered. Every logic
// hook, API call, and prop is preserved; scoped under `.atmos-ui`.
import { useState, useEffect, useCallback, useRef } from 'react';
import './settings.css';
import authApi from '@/lib/authApi';
import workspaceApi from '@/lib/workspaceApi';
import billingApi from '@/lib/billingApi';
import PlanSelection from '@/components/billing/PlanSelection';
import { CHAT_MODELS, EFFORT_LEVELS, DEFAULT_MODEL } from '@/lib/chatModels';
import TeamPage from '@/components/team/TeamPage';
import WorkflowsEditor from '@/components/products/WorkflowsEditor';
import { listProducts } from '@/lib/productsApi';
import IdentityGrid from '@/components/identity/IdentityGrid';
import { Avatar } from '@/lib/avatars';
import { WorkspaceLogo } from '@/lib/workspaceLogos';
import { confirmDialog } from '@/lib/notify';
import { NOTIF_SETTINGS, getNotifPrefs, setNotifPref, desktopPermission, requestDesktopPermission } from '@/lib/notifications';
import { PRESENCE_OPTIONS } from '@/lib/presence';
import {
  Button, IconButton, Chip, SegmentedControl, Switch, Select,
  Field, Input, Textarea, KPIs, KPI, EmptyState, Skeleton, Spinner, Icon,
} from '@/components/atmos-ui';

// Render the generated art inside an existing avatar box: drop the color fallback + clip to its radius.
const ART_BOX = { background: 'transparent', overflow: 'hidden', padding: 0, borderColor: 'transparent' };

/* ─────────────────────────────────────────────────────────────────────────────
   Settings — the comprehensive control center: account, workspace, team & roles,
   invitations, plan & usage, and personal preferences. A left rail navigates
   panes; each pane is grounded in the live session + backend (auth/workspaces/team)
   so every control actually does something.
   ──────────────────────────────────────────────────────────────────────────── */

const NAV = [
  { group: 'Account', items: [
    { id: 'profile',       label: 'Profile',           icon: 'team' },
    { id: 'security',      label: 'Login & security',  icon: 'settings' },
    { id: 'notifications', label: 'Notifications',     icon: 'bell' },
  ] },
  { group: 'Workspace', items: [
    { id: 'workspace',     label: 'General',           icon: 'grid' },
    { id: 'members',       label: 'Members & roles',   icon: 'users' },
    { id: 'workflows',     label: 'Workflows',         icon: 'layers' },
    { id: 'invitations',   label: 'Invitations',       icon: 'link' },
    { id: 'billing',       label: 'Plan & usage',      icon: 'card' },
  ] },
  { group: 'Preferences', items: [
    { id: 'appearance',    label: 'Appearance',        icon: 'moon' },
    { id: 'chat',          label: 'Chat & AI',         icon: 'spark' },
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
const ROLE_LABEL = { owner: 'Owner', admin: 'Admin', manager: 'Manager', engineer: 'Engineer', viewer: 'Viewer', member: 'Member' };

/* Two-column field row: label/help on the left, control on the right — app3 `.set-row`. */
function Row({ label, help, children, htmlFor, stack }) {
  return (
    <div className="set-row" style={stack ? { alignItems: 'stretch', flexDirection: 'column', gap: 8 } : undefined}>
      <div className="col gap1" style={{ minWidth: 0 }}>
        <label htmlFor={htmlFor} className="strong" style={{ fontSize: 'var(--t-sm)' }}>{label}</label>
        {help && <span className="faint" style={{ fontSize: 'var(--t-xs)', lineHeight: 1.45 }}>{help}</span>}
      </div>
      <div style={{ flex: stack ? '1 1 auto' : 'none', width: stack ? '100%' : undefined }}>{children}</div>
    </div>
  );
}

/* app3 `.set-sec` — a white boxed section with a hairline-divided head. */
function Section({ title, desc, children, footer, danger }) {
  return (
    <div className={`set-sec${danger ? ' set-sec--danger' : ''}`}>
      {(title || desc) && (
        <div className="set-sec__head">
          {title && <h3>{title}</h3>}
          {desc && <p className="set-sec__desc">{desc}</p>}
        </div>
      )}
      {children}
      {footer && <div style={{ marginTop: 16 }}>{footer}</div>}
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
}) {
  const user = session?.user || {};
  const workspaces = session?.workspaces || [];
  const activeWorkspaceId = session?.active_workspace_id || null;
  const activeWorkspace = workspaces.find((w) => w.id === activeWorkspaceId) || null;

  const [cat, setCat] = useState(ALL_IDS.includes(initialCategory) ? initialCategory : 'profile');
  useEffect(() => { if (ALL_IDS.includes(initialCategory)) setCat(initialCategory); }, [initialCategory]);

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
    <div className="atmos-ui set-page">
      <aside className="set-rail">
        <div className="set-rail-head phead__title">
          <div className="eyebrow">Control center</div>
          <h1>Settings</h1>
        </div>
        <nav className="set-rail-nav">
          {NAV.map((g) => (
            <div className="pset-nav" key={g.group} style={{ position: 'static' }}>
              <div className="pset-nav__group">{g.group}</div>
              {g.items.map((it) => (
                <button key={it.id}
                  type="button"
                  className={`pset-item${cat === it.id ? ' pset-item--active' : ''}`}
                  aria-current={cat === it.id ? 'page' : undefined}
                  onClick={() => setCat(it.id)}>
                  <Icon name={it.icon} size={15} />
                  <span style={{ flex: 1, minWidth: 0 }}>{it.label}</span>
                </button>
              ))}
            </div>
          ))}
        </nav>
        <div className="set-rail-foot">
          <Button variant="ghost" icon="share" onClick={onLogout} style={{ width: '100%', justifyContent: 'flex-start' }}>Sign out</Button>
        </div>
      </aside>

      <main className="set-main">
        {/* pane header — eyebrow (group) + carved title + workspace identity metastrip */}
        <header className="set-band">
          <div className="set-band-inner">
            <div className="phead" style={{ marginBottom: 4 }}>
              <div className="phead__title">
                <div className="eyebrow">{activeGroup || 'Settings'}</div>
                <h1>{activeNav?.label || 'Settings'}</h1>
              </div>
            </div>
            <div className="row gap3 metastrip" style={{ alignItems: 'center' }}>
              <span className="set-band-avatar" style={ART_BOX}>
                <WorkspaceLogo id={activeWorkspace?.logo} seed={activeWorkspace?.slug || activeWorkspace?.name} size={40} rounded={false} />
              </span>
              <div className="col" style={{ minWidth: 0 }}>
                <span className="strong" style={{ fontSize: 'var(--t-subtitle)', letterSpacing: '-.02em' }}>{activeWorkspace?.name || 'Workspace'}</span>
                <span className="row gap2 faint" style={{ fontSize: 'var(--t-xs)' }}>
                  <span className="strong" style={{ fontSize: 'var(--t-xs)' }}>{ROLE_LABEL[activeWorkspace?.role] || 'Member'}</span>
                  <span className="ms__div" />
                  <span className="mono">signed in as {user.email}</span>
                </span>
              </div>
            </div>
          </div>
        </header>

        <div className="set-pane">
          {cat === 'profile' && (
            <ProfilePane user={user} activeWorkspace={activeWorkspace} applyPayload={applyPayload} notify={notify} onLogout={onLogout} />
          )}
          {cat === 'security' && <SecurityPane notify={notify} onLogout={onLogout} />}
          {cat === 'notifications' && <NotificationsPane notify={notify} />}
          {cat === 'workspace' && (
            <WorkspacePane session={session} applyPayload={applyPayload} notify={notify}
              onSwitchWorkspace={onSwitchWorkspace} onAddWorkspace={onAddWorkspace}
              onDeleteWorkspace={onDeleteWorkspace} onLeaveWorkspace={onLeaveWorkspace} />
          )}
          {cat === 'members' && (
            <div className="set-section">
              <PaneHeader eyebrow="Workspace" title="Members & roles"
                desc="Who's in this workspace and what each role can do. Owners can change roles and tune permissions." />
              <TeamPage embedded onUpgrade={() => setCat('billing')} />
            </div>
          )}
          {cat === 'workflows' && (
            <WorkflowsSettingsPane activeWorkspaceId={activeWorkspaceId} onNavigate={onNavigate} />
          )}
          {cat === 'invitations' && (
            <InvitationsPane activeWorkspaceId={activeWorkspaceId} notify={notify} onNavigate={onNavigate} />
          )}
          {cat === 'billing' && (
            <BillingPane session={session} activeWorkspaceId={activeWorkspaceId} onNavigate={onNavigate} applyPayload={applyPayload} />
          )}
          {cat === 'appearance' && <AppearancePane theme={theme} setTheme={setTheme} notify={notify} />}
          {cat === 'chat' && <ChatPane notify={notify} />}
        </div>
      </main>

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
    <div className="phead" style={{ display: 'block', marginBottom: 4 }}>
      <div className="phead__title">
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        <h2 style={{ fontSize: 'var(--t-h2, 26px)' }}>{title}</h2>
        {desc && <div className="phead__sub" style={{ display: 'block', color: 'var(--text-2)', maxWidth: 640 }}>{desc}</div>}
      </div>
    </div>
  );
}

/* ── Workflows — the per-product workflow editor, homed here in the main Settings.
      Workflows live ON a product, so the pane leads with a product picker; the editor
      itself (Workflows | Templates | Official + persistence) is the shared
      components/products/WorkflowsEditor. ── */
function WorkflowsSettingsPane({ activeWorkspaceId, onNavigate }) {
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
    <div className="set-section">
      <PaneHeader eyebrow="Workspace" title="Workflows"
        desc="The states each initiative's work moves through — a state can branch to multiple next states. Workflows are set per product; every initiative's Act board follows what you set here." />
      {products === null ? (
        <Section><span className="faint">Loading products…</span></Section>
      ) : products.length === 0 ? (
        <Section>
          <span className="faint">No products yet — workflows are configured per product. Create one in the Products section first.</span>
          <div style={{ marginTop: 12 }}>
            <Button onClick={() => onNavigate && onNavigate('products')}>Go to Products</Button>
          </div>
        </Section>
      ) : (
        <>
          <div className="row gap3" style={{ alignItems: 'center' }}>
            <span className="label" style={{ marginBottom: 0 }}>Product</span>
            <Select value={selId || ''} onChange={setSelId} placeholder="Product" width={280}
              options={products.map((p) => ({ value: p.id, label: `${p.name}${p.area ? ` · ${p.area}` : ''}` }))} />
            <span className="mono faint" style={{ fontSize: 'var(--t-xs)' }}>{(selected?.workflows || []).length} workflow{(selected?.workflows || []).length === 1 ? '' : 's'}</span>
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

/* ── Profile ───────────────────────────────────────────────────────────────── */
function ProfilePane({ user, activeWorkspace, applyPayload, notify, onLogout }) {
  const [name, setName] = useState(user.name || '');
  const [savingName, setSavingName] = useState(false);
  useEffect(() => { setName(user.name || ''); }, [user.name]);
  const nameDirty = name.trim() && name.trim() !== (user.name || '');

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
    <div className="set-section">
      <PaneHeader eyebrow="Account" title="Profile" desc="Your personal details across every workspace you belong to." />

      {/* Identity card — app3 `.set-id` account summary */}
      <div className="set-id">
        <div className="set-id__top">
          <span style={{ ...ART_BOX, width: 56, height: 56, flex: 'none', borderRadius: 'var(--r-md)', overflow: 'hidden', lineHeight: 0, boxShadow: 'inset 0 0 0 1px var(--hairline)' }}>
            <Avatar id={user.avatar} seed={user.email || user.name} size={56} rounded={false} />
          </span>
          <div className="set-id__who">
            <span className="set-id__name">{user.name || user.email}</span>
            <span className="set-id__role">{user.email}</span>
            <span className="status" style={{ marginTop: 5 }}>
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
            <span style={{ ...ART_BOX, width: 48, height: 48, flex: 'none', borderRadius: 'var(--r)', overflow: 'hidden', lineHeight: 0, boxShadow: 'inset 0 0 0 1px var(--hairline)' }}>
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
          <div className="row gap2" style={{ alignItems: 'center' }}>
            <input id="set-name" className="input" value={name} maxLength={80} style={{ minWidth: 240 }}
              onChange={(e) => setName(e.target.value)} placeholder="Your name" />
            <Button variant="primary" disabled={!nameDirty || savingName} onClick={saveName}>
              {savingName ? 'Saving…' : 'Save'}
            </Button>
          </div>
        </Row>
      </Section>

      <Section title="Email address" desc="Changing your email requires confirming from the new address.">
        <Row label="Current email" help="This is how you sign in.">
          <span className="mono strong" style={{ fontSize: 'var(--t-sm)' }}>{user.email}</span>
        </Row>
        {!emailOpen ? (
          <div style={{ marginTop: 14 }}>
            <Button variant="ghost" icon="mail" onClick={() => { setEmailOpen(true); setEmailMsg(''); }}>Change email</Button>
          </div>
        ) : (
          <form onSubmit={submitEmail} style={{ marginTop: 14 }}>
            <div className="col gap4">
              <Field label="New email">
                <input id="set-new-email" type="email" required className="input" value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)} placeholder="new@company.com" autoFocus />
              </Field>
              <Field label="Current password">
                <input id="set-email-pw" type="password" required className="input" value={emailPw}
                  onChange={(e) => setEmailPw(e.target.value)} autoComplete="current-password" />
              </Field>
            </div>
            {emailMsg && <div className="set-note">{emailMsg}</div>}
            {devLink && <div className="set-note set-note--dev">Dev: <a href={devLink}>open confirmation link</a></div>}
            <div className="row gap2" style={{ marginTop: 14, justifyContent: 'flex-end' }}>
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
            <span className="faint" style={{ fontSize: 'var(--t-xs)' }}>Workspaces you own are deleted for everyone. This can't be undone.</span>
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
  const ready = pw && confirm.trim().toUpperCase() === 'DELETE';

  async function go() {
    if (!ready) return;
    setBusy(true); setErr('');
    try {
      await authApi.deleteAccount(pw);
      notify('Account deleted.');
      onClose();
      onDeleted?.();
    } catch (e) { setErr(e.message || 'Could not delete the account.'); setBusy(false); }
  }
  return (
    <div className="scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
      style={{ position: 'fixed', inset: 0, display: 'grid', placeItems: 'center', zIndex: 'var(--z-modal, 1000)' }}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="Delete account" onMouseDown={(e) => e.stopPropagation()} style={{ maxWidth: 440 }}>
        <div className="modal__head">
          <div>
            <div className="eyebrow" style={{ color: 'var(--danger)', marginBottom: 6 }}>Delete account</div>
            <h2 style={{ fontSize: 21 }}>Delete your account?</h2>
          </div>
          <IconButton icon="x" variant="ghost" onClick={onClose} aria-label="Close" />
        </div>
        <div className="modal__body">
          <p className="faint" style={{ fontSize: 'var(--t-sm)', lineHeight: 1.6 }}>
            This permanently deletes <b className="strong">{user.email}</b>. Workspaces you own — and all of their
            data — are removed for everyone in them. This cannot be undone.
          </p>
          <div className="col gap3" style={{ marginTop: 14 }}>
            <Field label="Confirm your password">
              <input type="password" className="input" value={pw} onChange={(e) => setPw(e.target.value)}
                autoComplete="current-password" autoFocus />
            </Field>
            <Field label="Type DELETE to confirm">
              <input className="input" value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder="DELETE" />
            </Field>
          </div>
          {err && <div className="set-note set-note--err">{err}</div>}
        </div>
        <div className="modal__foot">
          <Button variant="ghost" pill onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="danger" pill disabled={!ready || busy} onClick={go}>
            {busy ? 'Deleting…' : 'Delete account'}
          </Button>
        </div>
      </div>
    </div>
  );
}

/* ── Security ──────────────────────────────────────────────────────────────── */
function SecurityPane({ notify, onLogout }) {
  const [curPw, setCurPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [confPw, setConfPw] = useState('');
  const [pwBusy, setPwBusy] = useState(false);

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

  return (
    <div className="set-section">
      <PaneHeader eyebrow="Account" title="Login & security" desc="Manage your password and the devices signed in to your account." />

      <Section title="Change password" desc="Changing your password signs out every other device.">
        <form className="col gap4" onSubmit={changePw}>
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
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <Button variant="primary" type="submit" disabled={pwBusy || !curPw || !newPw}>
              {pwBusy ? 'Saving…' : 'Update password'}
            </Button>
          </div>
        </form>
      </Section>

      <Section title="Active sessions"
        desc="Devices currently signed in to your account."
        footer={others > 0 && (
          <Button variant="ghost" icon="share" onClick={revokeOthers}>Sign out of all other devices</Button>
        )}>
        {sessLoading ? (
          <Skeleton height={48} />
        ) : (sessions || []).length === 0 ? (
          <div className="faint" style={{ fontSize: 'var(--t-sm)' }}>No active sessions found.</div>
        ) : (
          (sessions || []).map((s) => (
            <div className="set-row" key={s.id}>
              <div className="row gap3" style={{ minWidth: 0 }}>
                <span className="set-dev"><Icon name="globe" size={15} /></span>
                <div className="col gap1" style={{ minWidth: 0 }}>
                  <span className="strong" style={{ fontSize: 'var(--t-sm)' }}>
                    {s.label}
                    {s.current && <span className="set-cur-tag" style={{ marginLeft: 8 }}>This device</span>}
                  </span>
                  <span className="mono faint" style={{ fontSize: 'var(--t-2xs)' }}>{s.ip} · signed in {fmtDate(s.created_at)}</span>
                </div>
              </div>
              <IconButton variant="ghost" size="sm" icon="share" title={s.current ? 'Sign out' : 'Revoke session'}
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
          : 'Permission not granted.', { type: 'warning' });
        return; // don't flip the toggle on if not granted
      }
    }
    set('desktop', v);
  };

  const delivery = NOTIF_SETTINGS.filter((o) => o.kind === 'channel');
  const events = NOTIF_SETTINGS.filter((o) => o.kind === 'event');

  return (
    <div className="set-section">
      <PaneHeader eyebrow="Account" title="Notifications" desc="Choose how and what Atmosphor alerts you about. Your status (set from your avatar) can mute these — see below. Saved on this device." />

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
        <p className="faint" style={{ margin: '0 0 12px', fontSize: 'var(--t-sm)' }}>
          Set your status from your profile avatar in the sidebar. It overrides everything above:
        </p>
        {PRESENCE_OPTIONS.map((s) => (
          <Row key={s.id} label={(
            <span className="row gap2" style={{ alignItems: 'center' }}>
              <span className="dot" style={{ background: s.color }} />
              {s.label}
            </span>
          )} help={s.desc}>
            <span className="mono" style={{ fontSize: 'var(--t-xs)', fontWeight: 600, color: s.notify === 'none' ? 'var(--danger)' : 'var(--text-2)', whiteSpace: 'nowrap' }}>{POLICY_LABEL[s.notify]}</span>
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
    if (!(await confirmDialog("You'll lose access until you're invited again.", { title: `Leave “${detail?.name}”?`, confirmLabel: 'Leave', danger: true }))) return;
    setLeaveBusy(true);
    // Defer to the app-level handler so leaving returns to the workspace SELECTION screen.
    if (onLeaveWorkspace) { onLeaveWorkspace(activeId); return; }
    try { applyPayload(await workspaceApi.leave(activeId)); notify('You left the workspace.'); }
    catch (e) { notify(e.message || 'Could not leave the workspace.', 'err'); setLeaveBusy(false); }
  }

  if (loading) return <div className="set-section"><PaneHeader eyebrow="Workspace" title="General" /><Skeleton height={120} /></div>;

  return (
    <div className="set-section">
      <PaneHeader eyebrow="Workspace" title="General" desc="The identity and settings of the workspace you're in." />

      <Section title="Workspace details"
        desc={canEdit ? 'Rename or describe this workspace.' : 'Only owners and admins can change these.'}>
        <Row label="Name" htmlFor="set-ws-name" help="The display name across the app.">
          <input id="set-ws-name" className="input" value={name} maxLength={60} disabled={!canEdit} style={{ minWidth: 260 }}
            onChange={(e) => setName(e.target.value)} placeholder="Workspace name" />
        </Row>
        <Row label="Description" htmlFor="set-ws-desc" help="A short line about what this workspace is for." stack>
          <textarea id="set-ws-desc" className="textarea" rows={2} maxLength={500} disabled={!canEdit}
            value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="What this workspace tracks…" />
        </Row>
        <Row label="Workspace ID (slug)" help="A permanent identifier — it can't be changed.">
          <code className="mono" style={{ fontSize: 'var(--t-sm)', color: 'var(--text-strong)' }}>{detail?.slug}</code>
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
            <span style={{ ...ART_BOX, width: 48, height: 48, flex: 'none', borderRadius: 'var(--r)', overflow: 'hidden', lineHeight: 0, boxShadow: 'inset 0 0 0 1px var(--hairline)' }}>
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
        <Row label="Owner"><span className="strong" style={{ fontSize: 'var(--t-sm)' }}>{detail?.owner?.name || detail?.owner?.email || ''}{detail?.owner?.is_me && <span className="set-id__chip set-id__chip--off" style={{ marginLeft: 8 }}>You</span>}</span></Row>
        <Row label="Members"><span className="strong" style={{ fontSize: 'var(--t-sm)' }}>{fmtNum(detail?.member_count)} {detail?.member_count === 1 ? 'person' : 'people'}</span></Row>
        <Row label="Created"><span className="mono faint" style={{ fontSize: 'var(--t-sm)' }}>{fmtDate(detail?.created_at)}</span></Row>
      </Section>

      <Section title="Your workspaces" desc="Switch between workspaces, or create and join more."
        footer={<Button variant="ghost" icon="plus" onClick={onAddWorkspace}>Create or join workspace</Button>}>
        {/* merged list — one box with hairline-divided rows */}
        <div style={{ border: '1px solid var(--hairline)', borderRadius: 'var(--r)', overflow: 'hidden' }}>
          {workspaces.map((w, i) => {
            const active = w.id === activeId;
            return (
              <div className="row gap3" key={w.id}
                style={{ alignItems: 'center', padding: '11px 13px', borderTop: i ? '1px solid var(--hairline)' : 'none', background: active ? 'var(--fill-2)' : undefined }}>
                <span style={{ ...ART_BOX, width: 30, height: 30, flex: 'none', borderRadius: 'var(--r)', overflow: 'hidden', lineHeight: 0 }}>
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
              if (await confirmDialog('This permanently erases all of its data.', { title: `Delete workspace “${detail?.name}”?`, confirmLabel: 'Delete', danger: true })) onDeleteWorkspace?.(activeId);
            }}>Delete workspace</Button>
          </div>
        ) : (
          <div className="set-danger">
            <div className="col gap1">
              <span className="set-danger__t">Leave this workspace</span>
              <span className="faint" style={{ fontSize: 'var(--t-xs)' }}>You'll need a new invite to return.</span>
            </div>
            <Button variant="danger" pill icon="share" disabled={leaveBusy} onClick={leave}>{leaveBusy ? 'Leaving…' : 'Leave workspace'}</Button>
          </div>
        )}
      </Section>
    </div>
  );
}

/* ── Invitations ───────────────────────────────────────────────────────────── */
function InvitationsPane({ activeWorkspaceId, notify, onNavigate }) {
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

  if (loading) return <div className="set-section"><PaneHeader eyebrow="Workspace" title="Invitations" /><Skeleton height={120} /></div>;

  return (
    <div className="set-section">
      <PaneHeader eyebrow="Workspace" title="Invitations" desc="Bring teammates into this workspace." />
      {code ? (
        <>
          <Section title="Invite code" desc="Share this code. Anyone who joins with it becomes an Engineer — change their role anytime in Members & roles."
            footer={(
              <div className="row gap2">
                <Button variant="ghost" icon="refresh" disabled={regenBusy} onClick={regen}>{regenBusy ? 'Generating…' : 'Regenerate code'}</Button>
                <Button variant="ghost" icon="users" onClick={() => onNavigate?.('team')}>Manage members</Button>
              </div>
            )}>
            <div className="row gap3" style={{ alignItems: 'center' }}>
              <code className="mono strong" style={{ fontSize: 'var(--t-lg)', letterSpacing: '.06em', padding: '10px 14px', background: 'var(--fill)', border: '1px solid var(--hairline)', borderRadius: 'var(--r)' }}>{code}</code>
              <Button variant="ghost" icon={copied ? 'check' : 'copy'} onClick={copy}>{copied ? 'Copied' : 'Copy'}</Button>
            </div>
          </Section>
          <Section title="How joining works">
            <ol className="col gap2" style={{ margin: 0, paddingLeft: 18, fontSize: 'var(--t-sm)', color: 'var(--text-2)', lineHeight: 1.6 }}>
              <li>Send the invite code to your teammate.</li>
              <li>They sign up (or sign in) and choose <b className="strong">Join a workspace</b>.</li>
              <li>They paste the code and land in this workspace as an Engineer.</li>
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

/* Hero plan card — app3 `.bill__plan` (flush-boxed plan header). */
function PlanCard({ badge, name, desc, price, cycle = '/ month', children }) {
  return (
    <div className="bill__box bill__box--flush" style={{ padding: '20px 22px' }}>
      <div className="row between" style={{ alignItems: 'flex-start', gap: 20 }}>
        <div className="col gap1" style={{ minWidth: 0 }}>
          <span className="eyebrow">{badge}</span>
          <div className="strong" style={{ fontSize: 'var(--t-h3, 22px)', letterSpacing: '-.02em', marginTop: 4 }}>{name}</div>
          <p className="faint" style={{ fontSize: 'var(--t-sm)', lineHeight: 1.5, marginTop: 4, maxWidth: 520 }}>{desc}</p>
        </div>
        <div className="col" style={{ alignItems: 'flex-end', flex: 'none' }}>
          <span className="num" style={{ fontSize: 'var(--t-display, 34px)', fontWeight: 500, color: 'var(--accent)', letterSpacing: '-.02em', lineHeight: 1 }}>{price}</span>
          <span className="mono faint" style={{ fontSize: 'var(--t-2xs)' }}>{cycle}</span>
        </div>
      </div>
      {children && <div style={{ marginTop: 16 }}>{children}</div>}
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
      <div className="set-section">
        <PaneHeader eyebrow="Workspace" title="Plan & usage" desc="Your plan and how much of Atmos you're using." />
        <PlanCard badge="Current plan" name="Atmos · Self-hosted" price="$0"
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
      <div className="set-section">
        <PaneHeader eyebrow="Workspace" title="Your seat" desc="Your access in this workspace." />
        <PlanCard badge="Your seat" name={power ? 'Power seat' : 'Max seat'} price={power ? 'Power' : 'Max'} cycle="access"
          desc={power
            ? 'Data, dashboards, and the knowledge graph. Your seat does not include AI chat or investigations — ask an owner or admin for a Max seat to unlock them.'
            : 'Full access — AI chat, investigations, data, dashboards, and the knowledge graph.'} />
        <p className="mono faint" style={{ marginTop: 12, fontSize: 'var(--t-xs)' }}>
          You’re a member of this workspace — the owner manages the plan and billing. You hold a seat, with nothing to pay.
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
    <div className="set-section">
      <PaneHeader eyebrow="Workspace" title="Plan & usage" desc="Your plan and how much of Atmos you're using." />

      <PlanCard
        badge={bypass ? 'Testing account' : 'Current plan'}
        name={bypass ? 'Internal · unlimited (test)' : (plan ? `Atmos · ${plan.name}` : 'No plan selected')}
        price={`$${(plan?.platform_fee || 0).toLocaleString()}`}
        desc={bypass
          ? 'This account bypasses billing — every limit is waived and nothing is metered or charged.'
          : (plan ? (plan.blurb || 'Your current plan.') : 'Choose a plan to start using Atmos.')}>
        {!bypass && canManageBilling && (
          <Button variant="primary" onClick={() => setShowPicker(true)}>{plan ? 'Change plan' : 'Choose a plan'}</Button>
        )}
        {!bypass && !canManageBilling && (
          <span className="faint" style={{ fontSize: 'var(--t-sm)' }}>Only an owner or admin can change the plan.</span>
        )}
      </PlanCard>

      {/* Usage — through KPIs (one hairline frame, per DESIGN-RULES §Don't invent components) */}
      <KPIs>
        {rows.map((u) => {
          const pct = u.limit != null ? _pct(u.used, u.limit) : 0;
          const near = pct >= 90;
          const val = u.used == null ? '' : (u.unit === 'GB' ? Number(u.used || 0).toFixed(Number(u.used) < 10 ? 2 : 0) : fmtNum(u.used));
          return (
            <KPI key={u.label} label={u.label}
              value={<span>{val}<span className="faint" style={{ fontSize: 'var(--t-xs)', fontWeight: 400 }}> / {_limitLabel(u.limit)}{u.unit ? ` ${u.unit}` : ''}</span></span>}
              sub={u.limit != null ? (
                <span className="usage-bar" style={{ display: 'block', marginTop: 8 }}>
                  <span className="usage-bar__fill" style={{ display: 'block', width: `${pct}%`, background: near ? 'var(--danger)' : 'var(--accent)' }} />
                </span>
              ) : null}
            />
          );
        })}
      </KPIs>

      {plan && !bypass && (
        <Section title="Plan features" desc="What's included on your current plan.">
          <Row label="Web scraping"><span className="strong" style={{ fontSize: 'var(--t-sm)' }}>{plan.scraping === 'unlimited' ? 'Unlimited' : 'Pay-as-you-go'}</span></Row>
          <Row label="Custom integrations"><span className="strong" style={{ fontSize: 'var(--t-sm)' }}>{plan.custom_integrations ? 'Included' : 'Enterprise only'}</span></Row>
          <Row label="SSO / SCIM"><span className="strong" style={{ fontSize: 'var(--t-sm)' }}>{plan.sso ? 'Included' : 'Enterprise only'}</span></Row>
          <Row label="Signal overage"><span className="mono strong" style={{ fontSize: 'var(--t-sm)' }}>{plan.signal_overage_per_m ? `$${plan.signal_overage_per_m} / million` : 'Negotiated'}</span></Row>
          <Row label="Storage included"><span className="mono strong" style={{ fontSize: 'var(--t-sm)' }}>{plan.storage_included_gb == null ? 'Unlimited' : `${plan.storage_included_gb.toLocaleString()} GB`}</span></Row>
          <Row label="Storage overage"><span className="mono strong" style={{ fontSize: 'var(--t-sm)' }}>{plan.storage_overage_per_gb ? `$${plan.storage_overage_per_gb} / GB` : 'No overage charge'}</span></Row>
          <Row label="Support"><span className="strong" style={{ fontSize: 'var(--t-sm)' }}>{plan.support} · SLA {plan.sla}</span></Row>
        </Section>
      )}

      <p className="mono faint" style={{ marginTop: 12, fontSize: 'var(--t-xs)' }}>
        Payments aren’t wired yet — selecting a plan applies it immediately for testing. Stripe checkout drops in here later.
      </p>

      {showPicker && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'var(--canvas)' }}>
          <PlanSelection
            user={session?.user}
            currentPlan={plan?.key}
            title="Change your plan"
            subtitle="Switch tiers anytime. Downgrades keep your data — you just can’t exceed the new limits."
            onClose={() => setShowPicker(false)}
            onSelected={(payload) => { setShowPicker(false); applyPayload?.(payload); load(); }}
          />
        </div>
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
  return (
    <div className="set-section">
      <PaneHeader eyebrow="Preferences" title="Appearance" desc="How Atmos looks on this device." />
      <Section title="Theme" desc="Switch between the warm light and dark palettes.">
        <SegmentedControl box value={theme}
          onChange={(v) => setTheme?.(v)}
          options={[
            { value: 'light', label: 'Light', icon: 'sun' },
            { value: 'dark', label: 'Dark', icon: 'moon' },
          ]} />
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
    <div className="set-section">
      <PaneHeader eyebrow="Preferences" title="Chat & AI" desc="Defaults for new chats. Applies on this device." />

      <Section title="Default model" desc="The model new chats open with. You can still switch per chat.">
        {/* merged list — one box with hairline-divided selectable rows */}
        <div style={{ border: '1px solid var(--hairline)', borderRadius: 'var(--r)', overflow: 'hidden' }}>
          {CHAT_MODELS.map((m, i) => {
            const on = model === m.id;
            return (
              <button key={m.id} type="button"
                className="choice choice--radio"
                onClick={() => saveModel(m.id)}
                style={{ border: 'none', borderTop: i ? '1px solid var(--hairline)' : 'none', borderRadius: 0, background: on ? 'var(--accent-weak)' : undefined }}>
                <span className="choice__rb" style={on ? { borderColor: 'var(--accent)', boxShadow: 'inset 0 0 0 4.5px var(--accent)' } : undefined} />
                <span className="choice__b">
                  <span className="choice__t">
                    {m.label}
                    {m.primary && <span className="set-id__chip set-id__chip--off" style={{ marginLeft: 8 }}>Recommended</span>}
                  </span>
                  <span className="choice__d">{m.desc}</span>
                </span>
                {on && <Icon name="check" size={15} style={{ color: 'var(--accent)', flex: 'none' }} />}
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
