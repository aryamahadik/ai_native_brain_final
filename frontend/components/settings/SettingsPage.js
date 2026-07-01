'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import './settings.css';
import authApi from '@/lib/authApi';
import workspaceApi from '@/lib/workspaceApi';
import billingApi from '@/lib/billingApi';
import PlanSelection from '@/components/billing/PlanSelection';
import { getCatalog } from '@/lib/integrationsApi';
import { CHAT_MODELS, EFFORT_LEVELS, DEFAULT_MODEL } from '@/lib/chatModels';
import TeamPage from '@/components/team/TeamPage';
import WorkflowsEditor from '@/components/products/WorkflowsEditor';
import { listProducts } from '@/lib/productsApi';
import Dropdown from '@/components/ui/Dropdown';
import IdentityGrid from '@/components/identity/IdentityGrid';
import { Avatar } from '@/lib/avatars';
import { WorkspaceLogo } from '@/lib/workspaceLogos';
import { confirmDialog } from '@/lib/notify';
import { NOTIF_SETTINGS, getNotifPrefs, setNotifPref, desktopPermission, requestDesktopPermission } from '@/lib/notifications';
import { PRESENCE_OPTIONS } from '@/lib/presence';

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
    { id: 'profile',       label: 'Profile',           icon: 'i-user' },
    { id: 'security',      label: 'Login & security',  icon: 'i-lock' },
    { id: 'notifications', label: 'Notifications',     icon: 'i-bell' },
  ] },
  { group: 'Workspace', items: [
    { id: 'workspace',     label: 'General',           icon: 'i-grid' },
    { id: 'members',       label: 'Members & roles',   icon: 'i-users' },
    { id: 'workflows',     label: 'Workflows',         icon: 'i-layers' },
    { id: 'invitations',   label: 'Invitations',       icon: 'i-link' },
    { id: 'billing',       label: 'Plan & usage',      icon: 'i-card' },
  ] },
  { group: 'Preferences', items: [
    { id: 'appearance',    label: 'Appearance',        icon: 'i-moon' },
    { id: 'chat',          label: 'Chat & AI',         icon: 'i-spark' },
  ] },
];
const ALL_IDS = NAV.flatMap((g) => g.items.map((i) => i.id));

const AVATAR_COLORS = ['#1863dc', '#5b6ee1', '#0e8a9b', '#2f9e6b', '#b8862f', '#9b5bb0', '#3b7dd8', '#cf5a7a'];
const hashOf = (s) => { let h = 0; for (let i = 0; i < (s || '').length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return Math.abs(h); };
const avatarColor = (key) => AVATAR_COLORS[hashOf(key || '') % AVATAR_COLORS.length];
const initials = (name, email) => {
  const base = (name || email || '?').trim();
  const parts = base.split(/[\s@.]+/).filter(Boolean);
  return ((parts[0]?.[0] || '') + (parts[1]?.[0] || '')).toUpperCase() || base[0]?.toUpperCase() || '?';
};
const fmtDate = (iso) => {
  if (!iso) return '';
  const d = new Date(iso.includes?.('T') ? iso : String(iso).replace(' ', 'T'));
  if (isNaN(d)) return '';
  return d.toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' });
};
const fmtNum = (n) => (n == null ? '' : Number(n).toLocaleString());
const ROLE_LABEL = { owner: 'Owner', admin: 'Admin', manager: 'Manager', engineer: 'Engineer', viewer: 'Viewer', member: 'Member' };
const ROLE_COLOR = { owner: '#1863dc', admin: '#5b6ee1', manager: '#0e8a9b', engineer: '#2f9e6b', viewer: '#8a8478', member: '#8a8478' };

function Icon({ id, className = 'ic' }) {
  return <svg className={className} aria-hidden="true"><use href={`#${id}`} /></svg>;
}

/* A premium on/off switch (role=switch). */
function Switch({ on, onChange, disabled, label }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled}
      className={`set-switch${on ? ' set-switch--on' : ''}`} onClick={() => !disabled && onChange(!on)}>
      <span className="set-switch-knob" />
    </button>
  );
}

/* Two-column field row: label/help on the left, control on the right. */
function Row({ label, help, children, htmlFor, stack }) {
  return (
    <div className={`set-row${stack ? ' set-row--stack' : ''}`}>
      <div className="set-row-label">
        <label htmlFor={htmlFor}>{label}</label>
        {help && <p className="set-row-help">{help}</p>}
      </div>
      <div className="set-row-ctrl">{children}</div>
    </div>
  );
}

function Card({ title, desc, children, footer, tone }) {
  return (
    <section className={`set-card${tone ? ` set-card--${tone}` : ''}`}>
      {(title || desc) && (
        <header className="set-card-head">
          {title && <h3 className="set-card-title">{title}</h3>}
          {desc && <p className="set-card-desc">{desc}</p>}
        </header>
      )}
      <div className="set-card-body">{children}</div>
      {footer && <div className="set-card-foot">{footer}</div>}
    </section>
  );
}

function Segmented({ value, options, onChange }) {
  return (
    <div className="set-seg" role="tablist">
      {options.map((o) => (
        <button key={o.value} role="tab" aria-selected={value === o.value}
          className={`set-seg-opt${value === o.value ? ' set-seg-opt--on' : ''}`}
          onClick={() => onChange(o.value)}>
          {o.icon && <Icon id={o.icon} />}{o.label}
        </button>
      ))}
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
    <div className="set-page">
      <aside className="set-rail">
        <div className="set-rail-head">
          <span className="set-rail-eyebrow">Control center</span>
          <h1 className="set-rail-title">Settings</h1>
        </div>
        <nav className="set-rail-nav">
          {NAV.map((g) => (
            <div className="set-rail-group" key={g.group}>
              <div className="set-rail-grouplabel">{g.group}</div>
              {g.items.map((it) => (
                <button key={it.id}
                  className={`set-rail-item${cat === it.id ? ' set-rail-item--active' : ''}`}
                  aria-current={cat === it.id ? 'page' : undefined}
                  onClick={() => setCat(it.id)}>
                  <span className="set-rail-ico"><Icon id={it.icon} /></span>
                  <span className="set-rail-label">{it.label}</span>
                  <span className="set-rail-chev"><Icon id="i-chev" /></span>
                </button>
              ))}
            </div>
          ))}
        </nav>
        <div className="set-rail-foot">
          <button className="set-rail-signout" onClick={onLogout}>
            <Icon id="i-logout" /><span>Sign out</span>
          </button>
        </div>
      </aside>

      <main className="set-main">
        {/* dark control-center band — the Cohere signature header strip */}
        <header className="set-band">
          <div className="set-band-inner">
            <div className="set-band-top">
              <span className="set-band-eyebrow">{activeGroup || 'Settings'}</span>
              <span className="set-band-crumb">{activeNav?.label || ''}</span>
            </div>
            <div className="set-band-id">
              <span className="set-band-avatar" style={ART_BOX}>
                <WorkspaceLogo id={activeWorkspace?.logo} seed={activeWorkspace?.slug || activeWorkspace?.name} size={48} rounded={false} />
              </span>
              <div className="set-band-meta">
                <span className="set-band-name">{activeWorkspace?.name || 'Workspace'}</span>
                <span className="set-band-sub">
                  <span className="set-band-role">{ROLE_LABEL[activeWorkspace?.role] || 'Member'}</span>
                  <span className="set-band-dot" />
                  signed in as {user.email}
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
        <div className={`set-toast set-toast--${toast.kind}`} role="status">
          <Icon id={toast.kind === 'err' ? 'i-warn' : 'i-check'} />
          <span>{toast.msg}</span>
        </div>
      )}
    </div>
  );
}

function PaneHeader({ eyebrow, title, desc }) {
  return (
    <div className="set-head">
      {eyebrow && <span className="set-head-eyebrow">{eyebrow}</span>}
      <h2 className="set-head-title">{title}</h2>
      {desc && <p className="set-head-desc">{desc}</p>}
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
        <div className="set-card"><span className="set-static">Loading products…</span></div>
      ) : products.length === 0 ? (
        <div className="set-card">
          <span className="set-static">No products yet — workflows are configured per product. Create one in the Products section first.</span>
          <div style={{ marginTop: 12 }}>
            <button className="set-btn" onClick={() => onNavigate && onNavigate('products')}>Go to Products</button>
          </div>
        </div>
      ) : (
        <>
          <div className="set-wfpick">
            <span className="set-wfpick-label">Product</span>
            <Dropdown value={selId || ''} onChange={setSelId} ariaLabel="Product"
              options={products.map((p) => ({ value: p.id, label: `${p.name}${p.area ? ` · ${p.area}` : ''}` }))} />
            <span className="set-wfpick-count">{(selected?.workflows || []).length} workflow{(selected?.workflows || []).length === 1 ? '' : 's'}</span>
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

      <Card>
        <div className="set-identity">
          <span className="set-identity-avatar" style={ART_BOX}>
            <Avatar id={user.avatar} seed={user.email || user.name} size={60} rounded={false} />
          </span>
          <div className="set-identity-meta">
            <div className="set-identity-name">{user.name || user.email}</div>
            <div className="set-identity-email">
              {user.email}
              {user.email_verified
                ? <span className="set-pill set-pill--ok"><Icon id="i-check" />Verified</span>
                : <span className="set-pill set-pill--warn">Unverified</span>}
            </div>
            <div className="set-identity-tags">
              <span className="set-tag" style={{ color: ROLE_COLOR[activeWorkspace?.role] || '#8a8478', background: `${ROLE_COLOR[activeWorkspace?.role] || '#8a8478'}1a` }}>
                {ROLE_LABEL[activeWorkspace?.role] || 'Member'}
              </span>
              <span className="set-tag set-tag--quiet">Member since {fmtDate(user.created_at)}</span>
            </div>
          </div>
        </div>
      </Card>

      <Card title="Avatar" desc="Your cartoon character — shown on the sidebar, members, and anything you create.">
        <Row label="Your avatar" help={user.avatar ? 'A character you picked.' : 'Automatically chosen for you — pick your own below.'}>
          <div className="set-avatar-edit">
            <span className="set-avatar-preview" style={ART_BOX}>
              <Avatar id={user.avatar} seed={user.email || user.name} size={56} rounded={false} />
            </span>
            <button className="set-btn set-btn--ghost" onClick={() => setAvOpen((o) => !o)} aria-expanded={avOpen}>
              <Icon id="i-spark" />{avOpen ? 'Close' : 'Change avatar'}
            </button>
          </div>
        </Row>
        {avOpen && (
          <div className="set-picker">
            <IdentityGrid kind="avatar" value={user.avatar || ''} seed={user.email || user.name}
              onSelect={pickAvatar} tile={56} />
          </div>
        )}
      </Card>

      <Card title="Display name" desc="Shown on activity, members, and anything you create.">
        <Row label="Name" htmlFor="set-name" help="Up to 80 characters.">
          <div className="set-inline">
            <input id="set-name" className="set-input" value={name} maxLength={80}
              onChange={(e) => setName(e.target.value)} placeholder="Your name" />
            <button className="set-btn set-btn--primary" disabled={!nameDirty || savingName} onClick={saveName}>
              {savingName ? 'Saving…' : 'Save'}
            </button>
          </div>
        </Row>
      </Card>

      <Card title="Email address" desc="Changing your email requires confirming from the new address.">
        <Row label="Current email" help="This is how you sign in.">
          <span className="set-static">{user.email}</span>
        </Row>
        {!emailOpen ? (
          <div className="set-card-action">
            <button className="set-btn set-btn--ghost" onClick={() => { setEmailOpen(true); setEmailMsg(''); }}>
              <Icon id="i-mail" />Change email
            </button>
          </div>
        ) : (
          <form className="set-subform" onSubmit={submitEmail}>
            <Row label="New email" htmlFor="set-new-email" stack>
              <input id="set-new-email" type="email" required className="set-input" value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)} placeholder="new@company.com" autoFocus />
            </Row>
            <Row label="Current password" htmlFor="set-email-pw" help="Confirm it's you." stack>
              <input id="set-email-pw" type="password" required className="set-input" value={emailPw}
                onChange={(e) => setEmailPw(e.target.value)} autoComplete="current-password" />
            </Row>
            {emailMsg && <div className="set-note">{emailMsg}</div>}
            {devLink && <div className="set-note set-note--dev">Dev: <a href={devLink}>open confirmation link</a></div>}
            <div className="set-subform-actions">
              <button type="button" className="set-btn set-btn--ghost" onClick={() => setEmailOpen(false)}>Cancel</button>
              <button type="submit" className="set-btn set-btn--primary" disabled={emailBusy}>
                {emailBusy ? 'Sending…' : 'Send confirmation link'}
              </button>
            </div>
          </form>
        )}
      </Card>

      <Card title="Delete account" desc="Permanently remove your account and personal data." tone="danger">
        <Row label="Delete this account" help="Workspaces you own are deleted for everyone. This can't be undone.">
          <button className="set-btn set-btn--danger" onClick={() => setDelOpen(true)}>
            <Icon id="i-trash" />Delete account
          </button>
        </Row>
      </Card>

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
    <div className="set-modal-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="set-modal" role="dialog" aria-modal="true" aria-label="Delete account">
        <div className="set-modal-icon set-modal-icon--danger"><Icon id="i-warn" /></div>
        <h3 className="set-modal-title">Delete your account?</h3>
        <p className="set-modal-text">
          This permanently deletes <b>{user.email}</b>. Workspaces you own — and all of their
          data — are removed for everyone in them. This cannot be undone.
        </p>
        <label className="set-modal-field"><span>Confirm your password</span>
          <input type="password" className="set-input" value={pw} onChange={(e) => setPw(e.target.value)}
            autoComplete="current-password" autoFocus />
        </label>
        <label className="set-modal-field"><span>Type <code>DELETE</code> to confirm</span>
          <input className="set-input" value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder="DELETE" />
        </label>
        {err && <div className="set-note set-note--err">{err}</div>}
        <div className="set-modal-actions">
          <button className="set-btn set-btn--ghost" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="set-btn set-btn--danger" disabled={!ready || busy} onClick={go}>
            {busy ? 'Deleting…' : 'Delete account'}
          </button>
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

      <Card title="Change password" desc="Changing your password signs out every other device.">
        <form className="set-subform set-subform--flat" onSubmit={changePw}>
          <Row label="Current password" htmlFor="set-cur-pw" stack>
            <input id="set-cur-pw" type="password" required className="set-input" value={curPw}
              onChange={(e) => setCurPw(e.target.value)} autoComplete="current-password" />
          </Row>
          <Row label="New password" htmlFor="set-new-pw" help="At least 8 characters." stack>
            <input id="set-new-pw" type="password" required minLength={8} className="set-input" value={newPw}
              onChange={(e) => setNewPw(e.target.value)} autoComplete="new-password" />
          </Row>
          <Row label="Confirm new password" htmlFor="set-conf-pw" stack>
            <input id="set-conf-pw" type="password" required minLength={8} className="set-input" value={confPw}
              onChange={(e) => setConfPw(e.target.value)} autoComplete="new-password" />
          </Row>
          <div className="set-subform-actions">
            <button type="submit" className="set-btn set-btn--primary" disabled={pwBusy || !curPw || !newPw}>
              {pwBusy ? 'Saving…' : 'Update password'}
            </button>
          </div>
        </form>
      </Card>

      <Card title="Active sessions"
        desc="Devices currently signed in to your account."
        footer={others > 0 && (
          <button className="set-btn set-btn--ghost" onClick={revokeOthers}>
            <Icon id="i-logout" />Sign out of all other devices
          </button>
        )}>
        {sessLoading ? (
          <div className="set-skel" />
        ) : (sessions || []).length === 0 ? (
          <div className="set-empty">No active sessions found.</div>
        ) : (
          <ul className="set-sessions">
            {sessions.map((s) => (
              <li className="set-session" key={s.id}>
                <span className="set-session-ico"><Icon id="i-globe" /></span>
                <div className="set-session-meta">
                  <div className="set-session-top">
                    <span className="set-session-label">{s.label}</span>
                    {s.current && <span className="set-pill set-pill--ok">This device</span>}
                  </div>
                  <div className="set-session-sub">{s.ip} · signed in {fmtDate(s.created_at)}</div>
                </div>
                <button className="set-iconbtn set-iconbtn--danger" title={s.current ? 'Sign out' : 'Revoke session'}
                  disabled={busyId === s.id} onClick={() => revoke(s)}>
                  <Icon id="i-logout" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>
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

      <Card title="Delivery">
        {delivery.map((o) => {
          const isDesktop = o.id === 'desktop';
          const blocked = isDesktop && perm === 'denied';
          const help = isDesktop && blocked ? 'Blocked in your browser — allow notifications in site settings to enable.' : o.help;
          return (
            <Row key={o.id} label={o.label} help={help}>
              <Switch on={isDesktop ? (perm === 'granted' && !!prefs.desktop) : !!prefs[o.id]}
                onChange={(v) => (isDesktop ? onDesktop(v) : set(o.id, v))} disabled={blocked} label={o.label} />
            </Row>
          );
        })}
      </Card>

      <Card title="Notify me about">
        {events.map((o) => (
          <Row key={o.id} label={o.label} help={o.help}>
            <Switch on={!!prefs[o.id]} onChange={(v) => set(o.id, v)} label={o.label} />
          </Row>
        ))}
      </Card>

      <Card title="Your status controls notifications">
        <p style={{ margin: '0 0 10px', fontSize: 13, color: 'var(--ink-3)' }}>
          Set your status from your profile avatar in the sidebar. It overrides everything above:
        </p>
        {PRESENCE_OPTIONS.map((s) => (
          <Row key={s.id} label={(
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <span style={{ width: 10, height: 10, borderRadius: '50%', background: s.color, display: 'inline-block' }} />
              {s.label}
            </span>
          )} help={s.desc}>
            <span style={{ fontSize: 12, fontWeight: 600, color: s.notify === 'none' ? 'var(--danger, #b30000)' : 'var(--ink-3)', whiteSpace: 'nowrap' }}>{POLICY_LABEL[s.notify]}</span>
          </Row>
        ))}
      </Card>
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

  if (loading) return <div className="set-section"><PaneHeader eyebrow="Workspace" title="General" /><div className="set-skel" /></div>;

  return (
    <div className="set-section">
      <PaneHeader eyebrow="Workspace" title="General" desc="The identity and settings of the workspace you're in." />

      <Card title="Workspace details"
        desc={canEdit ? 'Rename or describe this workspace.' : 'Only owners and admins can change these.'}>
        <Row label="Name" htmlFor="set-ws-name" help="The display name across the app.">
          <input id="set-ws-name" className="set-input" value={name} maxLength={60} disabled={!canEdit}
            onChange={(e) => setName(e.target.value)} placeholder="Workspace name" />
        </Row>
        <Row label="Description" htmlFor="set-ws-desc" help="A short line about what this workspace is for." stack>
          <textarea id="set-ws-desc" className="set-input set-textarea" rows={2} maxLength={500} disabled={!canEdit}
            value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="What this workspace tracks…" />
        </Row>
        <Row label="Workspace ID (slug)" help="A permanent identifier — it can't be changed.">
          <code className="set-code">{detail?.slug}</code>
        </Row>
        {canEdit && (
          <div className="set-card-action">
            <button className="set-btn set-btn--primary" disabled={!dirty || saving} onClick={save}>
              {saving ? 'Saving…' : 'Save changes'}
            </button>
          </div>
        )}
      </Card>

      <Card title="Workspace logo"
        desc={canEdit ? 'The pixel mark for this workspace, shown in the switcher and across the app.'
                      : 'Only owners and admins can change the workspace logo.'}>
        <Row label="Logo" help={detail?.logo ? 'A custom pixel mark.' : 'Automatically derived from the workspace name.'}>
          <div className="set-avatar-edit">
            <span className="set-wslogo-preview" style={ART_BOX}>
              <WorkspaceLogo id={detail?.logo} seed={detail?.slug || detail?.name} size={56} rounded={false} />
            </span>
            {canEdit && (
              <button className="set-btn set-btn--ghost" onClick={() => setLogoOpen((o) => !o)} aria-expanded={logoOpen}>
                <Icon id="i-grid" />{logoOpen ? 'Close' : 'Change logo'}
              </button>
            )}
          </div>
        </Row>
        {canEdit && logoOpen && (
          <div className="set-picker">
            <IdentityGrid kind="workspace" value={detail?.logo || ''} seed={detail?.slug || detail?.name}
              onSelect={pickLogo} tile={56} />
          </div>
        )}
      </Card>

      <Card title="About">
        <Row label="Owner"><span className="set-static">{detail?.owner?.name || detail?.owner?.email || ''}{detail?.owner?.is_me && <span className="set-tag set-tag--quiet" style={{ marginLeft: 8 }}>You</span>}</span></Row>
        <Row label="Members"><span className="set-static">{fmtNum(detail?.member_count)} {detail?.member_count === 1 ? 'person' : 'people'}</span></Row>
        <Row label="Created"><span className="set-static">{fmtDate(detail?.created_at)}</span></Row>
      </Card>

      <Card title="Your workspaces" desc="Switch between workspaces, or create and join more.">
        <ul className="set-wslist">
          {workspaces.map((w) => {
            const active = w.id === activeId;
            return (
              <li className={`set-wsitem${active ? ' set-wsitem--active' : ''}`} key={w.id}>
                <span className="set-wsitem-avatar" style={ART_BOX}>
                  <WorkspaceLogo id={w.logo} seed={w.slug || w.name} size={34} rounded={false} />
                </span>
                <div className="set-wsitem-meta">
                  <span className="set-wsitem-name">{w.name}
                    <span className={`set-wsbadge set-wsbadge--${w.tag || 'created'}`}>{w.tag === 'joined' ? 'Joined' : 'Created'}</span>
                  </span>
                  <span className="set-wsitem-sub">{w.slug} · {ROLE_LABEL[w.role] || 'Member'}</span>
                </div>
                {active
                  ? <span className="set-wsitem-current">Current</span>
                  : <button className="set-btn set-btn--ghost set-btn--sm" onClick={() => onSwitchWorkspace?.(w.id)}>Switch</button>}
              </li>
            );
          })}
        </ul>
        <div className="set-card-action">
          <button className="set-btn set-btn--ghost" onClick={onAddWorkspace}><Icon id="i-plus" />Create or join workspace</button>
        </div>
      </Card>

      <Card title="Danger zone" tone="danger"
        desc={isOwner ? 'Deleting a workspace erases all of its data for everyone.' : 'Leave this workspace if you no longer need access.'}>
        {isOwner ? (
          <Row label="Delete this workspace" help="Permanently erases its data. Integrations stay connected.">
            <button className="set-btn set-btn--danger" onClick={async () => {
              if (await confirmDialog('This permanently erases all of its data.', { title: `Delete workspace “${detail?.name}”?`, confirmLabel: 'Delete', danger: true })) onDeleteWorkspace?.(activeId);
            }}><Icon id="i-trash" />Delete workspace</button>
          </Row>
        ) : (
          <Row label="Leave this workspace" help="You'll need a new invite to return.">
            <button className="set-btn set-btn--danger" disabled={leaveBusy} onClick={leave}>
              <Icon id="i-logout" />{leaveBusy ? 'Leaving…' : 'Leave workspace'}
            </button>
          </Row>
        )}
      </Card>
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

  if (loading) return <div className="set-section"><PaneHeader eyebrow="Workspace" title="Invitations" /><div className="set-skel" /></div>;

  return (
    <div className="set-section">
      <PaneHeader eyebrow="Workspace" title="Invitations" desc="Bring teammates into this workspace." />
      {code ? (
        <>
          <Card title="Invite code" desc="Share this code. Anyone who joins with it becomes an Engineer — change their role anytime in Members & roles.">
            <div className="set-invite">
              <code className="set-invite-code">{code}</code>
              <button className="set-btn set-btn--ghost" onClick={copy}>
                <Icon id={copied ? 'i-check' : 'i-copy'} />{copied ? 'Copied' : 'Copy'}
              </button>
            </div>
            <div className="set-card-action">
              <button className="set-btn set-btn--ghost" disabled={regenBusy} onClick={regen}>
                <Icon id="i-refresh" />{regenBusy ? 'Generating…' : 'Regenerate code'}
              </button>
              <button className="set-btn set-btn--ghost" onClick={() => onNavigate?.('team')}>
                <Icon id="i-users" />Manage members
              </button>
            </div>
          </Card>
          <Card title="How joining works">
            <ol className="set-steps">
              <li>Send the invite code to your teammate.</li>
              <li>They sign up (or sign in) and choose <b>Join a workspace</b>.</li>
              <li>They paste the code and land in this workspace as an Engineer.</li>
            </ol>
          </Card>
        </>
      ) : (
        <Card>
          <div className="set-empty">
            <Icon id="i-lock" className="set-empty-ico" />
            <div className="set-empty-title">You can't manage invitations</div>
            <p className="set-empty-sub">Only owners and admins can invite people. Ask a workspace admin to add you.</p>
          </div>
        </Card>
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
        <Card>
          <div className="set-plan">
            <div className="set-plan-left">
              <span className="set-plan-badge">Current plan</span>
              <div className="set-plan-name">Atmos · Self-hosted</div>
              <p className="set-plan-desc">Billing is disabled on this deployment — all features are unlimited and unmetered.</p>
            </div>
            <div className="set-plan-price"><span className="set-plan-amount">$0</span><span className="set-plan-cycle">/ month</span></div>
          </div>
        </Card>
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
        <Card>
          <div className="set-plan">
            <div className="set-plan-left">
              <span className="set-plan-badge">Your seat</span>
              <div className="set-plan-name">{power ? 'Power seat' : 'Max seat'}</div>
              <p className="set-plan-desc">{power
                ? 'Data, dashboards, and the knowledge graph. Your seat does not include AI chat or investigations — ask an owner or admin for a Max seat to unlock them.'
                : 'Full access — AI chat, investigations, data, dashboards, and the knowledge graph.'}</p>
            </div>
          </div>
        </Card>
        <p className="set-hint" style={{ marginTop: 12, color: 'var(--ink-4)', fontSize: 'var(--t-xs, 12px)' }}>
          You’re a member of this workspace — the owner manages the plan and billing. You hold a seat, with nothing to pay.
        </p>
      </div>
    );
  }

  const rows = [
    { label: 'Workspaces owned', used: usage.workspaces, limit: plan?.max_workspaces, icon: 'i-grid' },
    { label: 'Seats', used: usage.seats, limit: plan?.max_seats, icon: 'i-users' },
    { label: 'Signals today', used: usage.signals_today, limit: plan?.signals_per_day, icon: 'i-activity' },
    { label: 'Storage', used: usage.storage_gb, limit: plan?.storage_included_gb, icon: 'i-folder', unit: 'GB' },
    { label: 'Scrapes today', used: usage.scrapes_today, limit: null, icon: 'i-globe' },
  ];

  return (
    <div className="set-section">
      <PaneHeader eyebrow="Workspace" title="Plan & usage" desc="Your plan and how much of Atmos you're using." />

      <Card>
        <div className="set-plan">
          <div className="set-plan-left">
            <span className="set-plan-badge">{bypass ? 'Testing account' : 'Current plan'}</span>
            <div className="set-plan-name">{bypass ? 'Internal · unlimited (test)' : (plan ? `Atmos · ${plan.name}` : 'No plan selected')}</div>
            <p className="set-plan-desc">{bypass
              ? 'This account bypasses billing — every limit is waived and nothing is metered or charged.'
              : (plan ? (plan.blurb || 'Your current plan.') : 'Choose a plan to start using Atmos.')}</p>
          </div>
          <div className="set-plan-price">
            <span className="set-plan-amount">${(plan?.platform_fee || 0).toLocaleString()}</span>
            <span className="set-plan-cycle">/ month</span>
          </div>
        </div>
        {!bypass && canManageBilling && (
          <div className="set-card-action">
            <button className="set-btn set-btn--primary" onClick={() => setShowPicker(true)}>
              {plan ? 'Change plan' : 'Choose a plan'}
            </button>
          </div>
        )}
        {!bypass && !canManageBilling && (
          <div className="set-card-action">
            <span className="set-static set-static--muted">Only an owner or admin can change the plan.</span>
          </div>
        )}
      </Card>

      <div className="set-usage-grid">
        {rows.map((u) => (
          <div className="set-usage" key={u.label}>
            <span className="set-usage-ico"><Icon id={u.icon} /></span>
            <div className="set-usage-num">
              {u.used == null ? '' : (u.unit === 'GB' ? Number(u.used || 0).toFixed(Number(u.used) < 10 ? 2 : 0) : fmtNum(u.used))}
              <span className="set-usage-of"> / {_limitLabel(u.limit)}{u.unit ? ` ${u.unit}` : ''}</span>
            </div>
            <div className="set-usage-label">{u.label}</div>
            {u.limit != null && (
              <div style={{ height: 5, marginTop: 8, borderRadius: 4, background: 'var(--hairline)', overflow: 'hidden' }}>
                <div style={{ height: '100%', width: `${_pct(u.used, u.limit)}%`,
                  background: _pct(u.used, u.limit) >= 90 ? 'var(--danger, #b30000)' : 'var(--accent)' }} />
              </div>
            )}
          </div>
        ))}
      </div>

      {plan && !bypass && (
        <Card title="Plan features" desc="What's included on your current plan.">
          <Row label="Web scraping"><span className="set-static">{plan.scraping === 'unlimited' ? 'Unlimited' : 'Pay-as-you-go'}</span></Row>
          <Row label="Custom integrations"><span className="set-static">{plan.custom_integrations ? 'Included' : 'Enterprise only'}</span></Row>
          <Row label="SSO / SCIM"><span className="set-static">{plan.sso ? 'Included' : 'Enterprise only'}</span></Row>
          <Row label="Signal overage"><span className="set-static">{plan.signal_overage_per_m ? `$${plan.signal_overage_per_m} / million` : 'Negotiated'}</span></Row>
          <Row label="Storage included"><span className="set-static">{plan.storage_included_gb == null ? 'Unlimited' : `${plan.storage_included_gb.toLocaleString()} GB`}</span></Row>
          <Row label="Storage overage"><span className="set-static">{plan.storage_overage_per_gb ? `$${plan.storage_overage_per_gb} / GB` : 'No overage charge'}</span></Row>
          <Row label="Support"><span className="set-static">{plan.support} · SLA {plan.sla}</span></Row>
        </Card>
      )}

      <p className="set-hint" style={{ marginTop: 12, color: 'var(--ink-4)', fontSize: 'var(--t-xs, 12px)' }}>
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
      <Card title="Theme" desc="Switch between the warm light and dark palettes.">
        <div className="set-theme-grid">
          {[
            { value: 'light', label: 'Light', icon: 'i-sun' },
            { value: 'dark', label: 'Dark', icon: 'i-moon' },
          ].map((t) => (
            <button key={t.value} className={`set-theme-card set-theme-card--${t.value}${theme === t.value ? ' set-theme-card--on' : ''}`}
              onClick={() => setTheme?.(t.value)}>
              <span className="set-theme-preview" data-theme-preview={t.value}>
                <span className="set-theme-bar" /><span className="set-theme-line" /><span className="set-theme-line set-theme-line--short" />
              </span>
              <span className="set-theme-foot"><Icon id={t.icon} />{t.label}
                {theme === t.value && <span className="set-theme-check"><Icon id="i-check" /></span>}
              </span>
            </button>
          ))}
        </div>
      </Card>
      <Card title="Layout">
        <Row label="Collapse the sidebar by default" help="Start with a compact navigation rail. Applies on the next reload.">
          <Switch on={collapsedDefault} onChange={setCollapse} label="Collapse sidebar by default" />
        </Row>
      </Card>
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

      <Card title="Default model" desc="The model new chats open with. You can still switch per chat.">
        <div className="set-modellist">
          {CHAT_MODELS.map((m) => (
            <button key={m.id} className={`set-model${model === m.id ? ' set-model--on' : ''}`} onClick={() => saveModel(m.id)}>
              <span className="set-model-radio" />
              <span className="set-model-meta">
                <span className="set-model-name">{m.label}{m.primary && <span className="set-tag set-tag--quiet">Recommended</span>}</span>
                <span className="set-model-desc">{m.desc}</span>
              </span>
              {model === m.id && <span className="set-model-check"><Icon id="i-check" /></span>}
            </button>
          ))}
        </div>
      </Card>

      <Card title="Reasoning">
        <Row label="Show the model's thinking" help="Reveal the live reasoning timeline as answers stream in.">
          <Switch on={thinking !== false} onChange={(v) => saveThinking(v)} label="Show thinking" />
        </Row>
        <Row label="Reasoning effort" help="Higher effort means deeper reasoning and slower answers (for models that support it).">
          <Segmented value={effort || 'default'} onChange={(v) => saveEffort(v === 'default' ? null : v)}
            options={[{ value: 'default', label: 'Auto' }, ...EFFORT_LEVELS.filter((e) => e.id !== 'max').map((e) => ({ value: e.id, label: e.label }))]} />
        </Row>
      </Card>
    </div>
  );
}
