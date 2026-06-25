'use client';

import { useState, useEffect, useRef } from 'react';
import './MasterPanel.css';
import { AtmosphorLogo, AtmosphorMark } from './AtmosphorLogo';
import { WorkspaceLogo } from '@/lib/workspaceLogos';
import { Avatar } from '@/lib/avatars';
import StatusDot from '@/components/StatusDot';
import { confirmDialog } from '@/lib/notify';
import { getPresence, setPresence, onPresence, PRESENCE_OPTIONS,
  getCustomStatus, setCustomStatus, clearCustomStatus, subscribePresence } from '@/lib/presence';

// Render the generated art inside a fixed avatar box: the container clips to the app's radius,
// so the square SVG fills it edge-to-edge with no colored fallback peeking at the corners.
const ART_BOX = { background: 'transparent', overflow: 'hidden', padding: 0 };

// One-tap emojis for the custom status (clicking one fills the emoji field — you can still type your own).
const STATUS_EMOJI = ['💬', '🎯', '☕', '🍽️', '🏠', '🌴', '🤒', '🎧', '🚀', '💻', '📅', '✈️'];

// Grouped primary navigation (Pinned · Work · Knowledge · Setup). Items whose id maps to a
// built page (chat · graph → "Validation graph" · integrations) route there; every other
// item renders a "coming soon" placeholder (see app/page.js). Order/labels mirror the design.
export const NAV_GROUPS = [
  { title: 'Pinned', items: [
    { id: 'chat',         label: 'Chat',              icon: 'i-spark' },
    { id: 'dashboard',    label: 'Dashboard',         icon: 'i-home' },
    { id: 'inbox',        label: 'Inbox',             icon: 'i-inbox', badge: true },
  ] },
  { title: 'Work', items: [
    { id: 'products',     label: 'Products',          icon: 'i-grid' },
    { id: 'initiatives',  label: 'Initiatives',       icon: 'i-star' },
    { id: 'launches',     label: 'Launches',          icon: 'i-rocket' },
    { id: 'livechat',     label: 'Live chat',         icon: 'i-users' },
    { id: 'pages',        label: 'Pages',             icon: 'i-file' },
    { id: 'calendar',     label: 'Calendar',          icon: 'i-calendar' },
  ] },
  { title: 'Knowledge', items: [
    { id: 'sources',      label: 'Sources & scrapes', icon: 'i-layers' },
    { id: 'data',         label: 'Data',              icon: 'i-db' },
    { id: 'graph',        label: 'Validation graph',  icon: 'i-share' },
    { id: 'reports',      label: 'Reports',           icon: 'i-chart' },
  ] },
  { title: 'Setup', items: [
    { id: 'team',         label: 'Team',              icon: 'i-users' },
    { id: 'activity',     label: 'Activity log',      icon: 'i-bolt' },
    { id: 'integrations', label: 'Integrations',      icon: 'i-link' },
    { id: 'storage',      label: 'Storage',           icon: 'i-folder' },
    { id: 'billing',      label: 'Billing',           icon: 'i-card' },
    { id: 'settings',     label: 'Settings',          icon: 'i-sliders' },
    { id: 'help',         label: 'Help & docs',       icon: 'i-help' },
  ] },
];

// id → label, so app/page.js can title the placeholder for unbuilt sections.
export const NAV_LABELS = Object.fromEntries(
  NAV_GROUPS.flatMap((g) => g.items.map((it) => [it.id, it.label]))
);

export default function MasterPanel({
  activeSection,
  onSectionChange,
  reviewCount = 0,
  workspaces = [],
  activeWorkspaceId = null,
  user = null,
  onSwitchWorkspace,
  onAddWorkspace,
  onDeleteWorkspace,
  onLeaveWorkspace,
  onLogout,
  onOpenAccount,
  hiddenSections = [],
}) {
  const _hidden = new Set(hiddenSections);
  const activeWorkspace = workspaces.find((w) => w.id === activeWorkspaceId) || workspaces[0] || null;
  const activeName = activeWorkspace?.name || 'Workspace';
  const activeRole = activeWorkspace?.role || 'member';
  const [collapsed, setCollapsed] = useState(false);
  const [wsOpen, setWsOpen] = useState(false);
  const wsRef = useRef(null);
  const [presence, setPresenceState] = useState('online');
  const [custom, setCustom] = useState({ text: '', emoji: '' });   // the saved custom status
  const [draft, setDraft] = useState({ text: '', emoji: '' });     // the custom-status input drafts
  const [statusOpen, setStatusOpen] = useState(false);
  const [statusPos, setStatusPos] = useState(null);   // fixed-position coords (collapsed rail only) so the menu escapes the clip
  const statusRef = useRef(null);
  const menuRef = useRef(null);

  // open the status menu anchored above the avatar via FIXED positioning — works whether the rail is
  // expanded or the narrow collapsed rail (which clips overflow), so the menu is never cramped/clipped.
  const toggleStatus = (e) => {
    e.stopPropagation();
    setStatusOpen((s) => {
      const next = !s;
      if (next) {
        setDraft({ text: custom.text || '', emoji: custom.emoji || '' });
        // EXPANDED: the menu is absolutely positioned INSIDE the panel (CSS). COLLAPSED: the narrow rail
        // clips overflow, so pop it out to the RIGHT via fixed coords.
        if (collapsed && statusRef.current) {
          const r = statusRef.current.getBoundingClientRect();
          setStatusPos({ left: Math.round(r.right + 12), bottom: Math.round(window.innerHeight - r.bottom - 4) });
        } else setStatusPos(null);
      }
      return next;
    });
  };

  // presence (online/away/dnd/in_call/invisible + a custom status) — set here, read app-wide
  useEffect(() => {
    setPresenceState(getPresence()); setCustom(getCustomStatus() || { text: '', emoji: '' });
    const off1 = onPresence(setPresenceState);
    const off2 = subscribePresence(() => { setPresenceState(getPresence()); setCustom(getCustomStatus() || { text: '', emoji: '' }); });
    return () => { off1(); off2(); };
  }, []);
  useEffect(() => {
    if (!statusOpen) return undefined;
    const h = (e) => { if (statusRef.current?.contains(e.target) || menuRef.current?.contains(e.target)) return; setStatusOpen(false); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [statusOpen]);

  const saveCustom = () => { const t = draft.text.trim(); const em = draft.emoji.trim(); setCustomStatus(t, em); setCustom({ text: t, emoji: em }); setStatusOpen(false); };
  const clearCustom = () => { clearCustomStatus(); setCustom({ text: '', emoji: '' }); setDraft({ text: '', emoji: '' }); };

  // restore the last choice (client-only, so SSR stays expanded)
  useEffect(() => {
    try { setCollapsed(localStorage.getItem('masterCollapsed') === '1'); } catch { /* ignore */ }
  }, []);
  const toggle = () => setCollapsed((c) => {
    const next = !c;
    try { localStorage.setItem('masterCollapsed', next ? '1' : '0'); } catch { /* ignore */ }
    if (next) setWsOpen(false); // close the workspace menu when collapsing
    return next;
  });

  // close the workspace dropdown on outside-click / Escape
  useEffect(() => {
    if (!wsOpen) return undefined;
    const onDoc = (e) => { if (wsRef.current && !wsRef.current.contains(e.target)) setWsOpen(false); };
    const onKey = (e) => { if (e.key === 'Escape') setWsOpen(false); };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [wsOpen]);

  const roleLabel = activeRole === 'owner' ? 'Owner' : activeRole === 'admin' ? 'Admin' : 'Member';

  return (
    <nav className={`master-panel${collapsed ? ' master-panel--collapsed' : ''}`} aria-label="Primary">
      {/* Brand lockup — display-face wordmark + a small uppercase-mono system marker.
          Collapses to the "A" mark. */}
      <div className="master-panel-brand" title="Atmosphor">
        <div className="master-brand-lockup">
          {collapsed ? <AtmosphorMark size={28} /> : <AtmosphorLogo height={24} />}
        </div>
      </div>

      {/* Workspace switcher — a boxy bordered card; the chevron opens the dropdown */}
      <div className="master-workspace" ref={wsRef}>
        <button
          className="master-ws-trigger"
          onClick={() => { if (collapsed) { toggle(); } else { setWsOpen((o) => !o); } }}
          aria-haspopup="menu"
          aria-expanded={wsOpen}
          title={collapsed ? 'Expand sidebar' : `${activeName} — workspace`}
        >
          <span className="master-ws-avatar" aria-hidden="true" style={ART_BOX}>
            <WorkspaceLogo id={activeWorkspace?.logo} seed={activeWorkspace?.slug || activeName} size={34} rounded={false} />
          </span>
          <span className="master-ws-meta">
            <span className="master-ws-eyebrow eyebrow">Workspace</span>
            <span className="master-ws-name">{activeName}</span>
            <span className="master-ws-role">{roleLabel}</span>
          </span>
          <svg className="ic master-ws-chev" aria-hidden="true"><use href="#i-chev-down" /></svg>
        </button>
        {wsOpen && (
          <div className="master-ws-menu" role="menu">
            <div className="master-ws-menu-label">Switch workspace</div>
            <div className="master-ws-list">
              {workspaces.length === 0 && (
                <div className="master-ws-empty">No workspaces yet.</div>
              )}
              {workspaces.map((w) => {
                const isActive = w.id === activeWorkspaceId;
                return (
                  <button
                    key={w.id}
                    className={`master-ws-item${isActive ? ' master-ws-item--active' : ''}`}
                    role="menuitemradio"
                    aria-checked={isActive}
                    onClick={() => { setWsOpen(false); if (!isActive) onSwitchWorkspace?.(w.id); }}
                  >
                    <span className="master-ws-item-avatar" aria-hidden="true" style={ART_BOX}>
                      <WorkspaceLogo id={w.logo} seed={w.slug || w.name} size={32} rounded={false} />
                    </span>
                    <span className="master-ws-item-body">
                      <span className="master-ws-item-top">
                        <span className="master-ws-item-name">{w.name}</span>
                        <span className={`master-ws-badge master-ws-badge--${w.tag || 'created'}`}>{w.tag || 'created'}</span>
                      </span>
                      <span className="master-ws-item-slug">{w.slug}</span>
                    </span>
                    {isActive && (
                      <svg className="master-ws-item-check" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                           strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="m20 6-11 11-5-5" />
                      </svg>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="master-ws-menusep" />

            <button className="master-ws-menuitem" role="menuitem"
                    onClick={() => { setWsOpen(false); onAddWorkspace?.(); }}>
              <svg className="ic" aria-hidden="true"><use href="#i-plus" /></svg>
              <span>Create or join workspace</span>
            </button>
            {activeWorkspace?.role === 'owner' ? (
              <button
                className="master-ws-menuitem master-ws-menuitem--danger"
                role="menuitem"
                onClick={async () => {
                  setWsOpen(false);
                  if (activeWorkspaceId && await confirmDialog(
                    'This permanently erases all of its data. Integrations stay connected.',
                    { title: `Delete workspace “${activeName}”?`, confirmLabel: 'Delete', danger: true })) {
                    onDeleteWorkspace?.(activeWorkspaceId);
                  }
                }}
              >
                <svg className="ic" aria-hidden="true"><use href="#i-trash" /></svg>
                <span>Delete this workspace</span>
              </button>
            ) : (
              activeWorkspaceId && (
                <button
                  className="master-ws-menuitem master-ws-menuitem--danger"
                  role="menuitem"
                  onClick={async () => {
                    setWsOpen(false);
                    if (await confirmDialog(
                      "You'll lose access until someone invites you again.",
                      { title: `Leave workspace “${activeName}”?`, confirmLabel: 'Leave', danger: true })) {
                      onLeaveWorkspace?.(activeWorkspaceId);
                    }
                  }}
                >
                  <svg className="ic" aria-hidden="true"><use href="#i-logout" /></svg>
                  <span>Leave this workspace</span>
                </button>
              )
            )}
          </div>
        )}
      </div>

      <div className="master-panel-nav">
        {NAV_GROUPS.map((group) => {
          const items = group.items.filter((it) => !_hidden.has(it.id));
          if (items.length === 0) return null;
          return (
          <div className="master-nav-group" key={group.title}>
            <div className="master-nav-grouptitle">{group.title}</div>
            {items.map((item) => {
              const active = activeSection === item.id;
              return (
                <button
                  key={item.id}
                  className={`master-nav-item${active ? ' master-nav-item--active' : ''}`}
                  aria-current={active ? 'page' : undefined}
                  onClick={() => onSectionChange(item.id)}
                  title={item.label}
                >
                  <span className="master-nav-icon">
                    <svg className="ic" aria-hidden="true">
                      <use href={`#${item.icon}`} />
                    </svg>
                  </span>
                  <span className="master-nav-label">{item.label}</span>
                  {item.badge && reviewCount > 0 && (
                    <span className="master-nav-num">{reviewCount > 99 ? '99+' : reviewCount}</span>
                  )}
                </button>
              );
            })}
          </div>
          );
        })}
      </div>

      {/* Footer — account row + collapse control, pinned to the base */}
      <div className="master-panel-foot">
        <button
          className="master-nav-account"
          type="button"
          title={user?.email ? `Account — ${user.email}` : 'Account'}
          onClick={() => onOpenAccount?.()}
        >
          <span
            ref={statusRef}
            className="master-account-avatar master-account-avatar--status"
            style={{ ...ART_BOX, overflow: 'visible' }}
            role="button"
            tabIndex={0}
            title="Set your status"
            onClick={toggleStatus}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleStatus(e); } }}
          >
            <Avatar id={user?.avatar} seed={user?.email || user?.name} size={32} rounded={false} />
            <StatusDot status={presence} size={13} ring="var(--parchment)" />
          </span>
          <span className="master-account-meta">
            <span className="master-account-name">{user?.name || user?.email || 'Account'}</span>
            <span className="master-account-sub">
              {custom.text || custom.emoji
                ? <>{custom.emoji ? <span className="master-account-emoji">{custom.emoji}</span> : null}{custom.text || (PRESENCE_OPTIONS.find((o) => o.id === presence) || {}).label}</>
                : (user?.email && user?.name ? user.email : 'Manage account')}
            </span>
          </span>
          <svg className="ic master-account-chev" aria-hidden="true"><use href="#i-chev-right" /></svg>
        </button>

        {/* Status menu — anchored INSIDE the panel (absolute) when expanded; popped out to the right
            (fixed coords) only on the narrow collapsed rail, which clips overflow. */}
        {statusOpen && (
          <div className={`master-status-menu${statusPos ? ' master-status-menu--out' : ''}`} ref={menuRef}
               style={statusPos ? { left: statusPos.left, bottom: statusPos.bottom } : undefined}
               role="menu" onClick={(e) => e.stopPropagation()}>
            <div className="master-status-head">Set a status</div>
            {PRESENCE_OPTIONS.map((o) => (
              <button key={o.id} type="button" className={`master-status-item ${presence === o.id ? 'sel' : ''}`}
                      onClick={(e) => { e.stopPropagation(); setPresence(o.id); setStatusOpen(false); }}>
                <StatusDot status={o.id} size={12} className="av-dot--inline" ring="var(--canvas)" />
                <span className="master-status-label">{o.label}</span>
                {presence === o.id && (
                  <svg className="master-status-check" viewBox="0 0 24 24" width="14" height="14" fill="none"
                       stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6 9 17l-5-5" /></svg>
                )}
              </button>
            ))}
            <div className="master-status-sep" />
            <div className="master-status-head">Custom status</div>
            <div className="master-status-cquick">
              {STATUS_EMOJI.map((em) => (
                <button key={em} type="button" title={`Use ${em}`}
                        className={`master-status-qemoji${draft.emoji === em ? ' sel' : ''}`}
                        onClick={(e) => { e.stopPropagation(); setDraft((d) => ({ ...d, emoji: em })); }}>{em}</button>
              ))}
            </div>
            <div className="master-status-cform">
              <input className="master-status-cemoji" value={draft.emoji} maxLength={8}
                     onChange={(e) => setDraft((d) => ({ ...d, emoji: e.target.value }))}
                     placeholder="😀" aria-label="Status emoji" />
              <input className="master-status-cinput" value={draft.text} maxLength={120}
                     onChange={(e) => setDraft((d) => ({ ...d, text: e.target.value }))}
                     onKeyDown={(e) => { if (e.key === 'Enter') saveCustom(); }}
                     placeholder="What's happening?" aria-label="Custom status" />
            </div>
            <div className="master-status-cactions">
              {(custom.text || custom.emoji) ? <button type="button" className="master-status-clink" onClick={clearCustom}>Clear status</button> : <span />}
              <button type="button" className="master-status-csave" onClick={saveCustom}>Save</button>
            </div>
          </div>
        )}

        <button
          className="master-collapse-btn"
          onClick={toggle}
          aria-label={collapsed ? 'Expand navigation' : 'Collapse navigation'}
          aria-expanded={!collapsed}
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          <span className="master-nav-icon">
            <svg className="ic" aria-hidden="true"><use href={collapsed ? '#i-chev-right' : '#i-chev-left'} /></svg>
          </span>
          <span className="master-nav-label">Collapse</span>
        </button>
      </div>
    </nav>
  );
}
