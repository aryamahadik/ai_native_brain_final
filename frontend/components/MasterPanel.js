'use client';

import { useState, useEffect, useRef } from 'react';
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
// built page (chat · data · integrations) route there; every other
// item renders a "coming soon" placeholder (see app/page.js). Order/labels mirror the design.
export const NAV_GROUPS = [
  { title: 'Pinned', items: [
    { id: 'chat',         label: 'Chat',              icon: 'i-spark' },
    { id: 'dashboard',    label: 'Dashboard',         icon: 'i-home' },
    { id: 'tasks',        label: 'My tasks',          icon: 'i-check' },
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
    { id: 'data',         label: 'Data',              icon: 'i-db' },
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
    <nav  aria-label="Primary">
      {/* Brand lockup — atmos brand mark (accent square, the one sanctioned accent here) + wordmark */}
      <div >
        <div >
          <div ><i /></div>
          <span >Atmosphor</span>
        </div>
      </div>

      {/* Workspace switcher — a boxy bordered card; the chevron opens the dropdown */}
      <div  ref={wsRef}>
        <button
          
          onClick={() => { if (collapsed) { toggle(); } else { setWsOpen((o) => !o); } }}
          aria-haspopup="menu"
          aria-expanded={wsOpen}
          title={collapsed ? 'Expand sidebar' : `${activeName} — workspace`}
        >
          <span  aria-hidden="true" >
            <WorkspaceLogo id={activeWorkspace?.logo} seed={activeWorkspace?.slug || activeName} size={34} rounded={false} />
          </span>
          <span >
            <span >Workspace</span>
            <span >{activeName}</span>
            <span >{roleLabel}</span>
          </span>
          <></>
        </button>
        {wsOpen && (
          <div  role="menu">
            <div >Switch workspace</div>
            <div >
              {workspaces.length === 0 && (
                <div >No workspaces yet.</div>
              )}
              {workspaces.map((w) => {
                const isActive = w.id === activeWorkspaceId;
                return (
                  <button
                    key={w.id}
                    
                    role="menuitemradio"
                    aria-checked={isActive}
                    onClick={() => { setWsOpen(false); if (!isActive) onSwitchWorkspace?.(w.id); }}
                  >
                    <span  aria-hidden="true" >
                      <WorkspaceLogo id={w.logo} seed={w.slug || w.name} size={32} rounded={false} />
                    </span>
                    <span >
                      <span >
                        <span >{w.name}</span>
                        <span >{w.tag || 'created'}</span>
                      </span>
                      <span >{w.slug}</span>
                    </span>
                    {isActive && (
                      <></>
                    )}
                  </button>
                );
              })}
            </div>

            <div  />

            <button  role="menuitem"
                    onClick={() => { setWsOpen(false); onAddWorkspace?.(); }}>
              <></>
              <span>Create or join workspace</span>
            </button>
            {activeWorkspace?.role === 'owner' ? (
              <button
                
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
                <></>
                <span>Delete this workspace</span>
              </button>
            ) : (
              activeWorkspaceId && (
                <button
                  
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
                  <></>
                  <span>Leave this workspace</span>
                </button>
              )
            )}
          </div>
        )}
      </div>

      <div >
        {NAV_GROUPS.map((group) => {
          const items = group.items.filter((it) => !_hidden.has(it.id));
          if (items.length === 0) return null;
          return (
          <div  key={group.title}>
            <div >{group.title}</div>
            {items.map((item) => {
              const active = activeSection === item.id;
              return (
                <button
                  key={item.id}
                  
                  aria-current={active ? 'page' : undefined}
                  onClick={() => onSectionChange(item.id)}
                  title={item.label}
                >
                  <span >
                    <></>
                  </span>
                  <span >{item.label}</span>
                  {item.badge && reviewCount > 0 && (
                    <span >{reviewCount > 99 ? '99+' : reviewCount}</span>
                  )}
                </button>
              );
            })}
          </div>
          );
        })}
      </div>

      {/* Footer — account row + collapse control, pinned to the base */}
      <div >
        <button
          
          type="button"
          title={user?.email ? `Account — ${user.email}` : 'Account'}
          onClick={() => onOpenAccount?.()}
        >
          <span
            ref={statusRef}
            
            
            role="button"
            tabIndex={0}
            title="Set your status"
            onClick={toggleStatus}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleStatus(e); } }}
          >
            <Avatar id={user?.avatar} seed={user?.email || user?.name} size={32} rounded={false} />
            <StatusDot status={presence} size={13} ring="var(--parchment)" />
          </span>
          <span >
            <span >{user?.name || user?.email || 'Account'}</span>
            <span >
              {custom.text || custom.emoji
                ? <>{custom.emoji ? <span >{custom.emoji}</span> : null}{custom.text || (PRESENCE_OPTIONS.find((o) => o.id === presence) || {}).label}</>
                : (user?.email && user?.name ? user.email : 'Manage account')}
            </span>
          </span>
          <></>
        </button>

        {/* Status menu — anchored INSIDE the panel (absolute) when expanded; popped out to the right
            (fixed coords) only on the narrow collapsed rail, which clips overflow. */}
        {statusOpen && (
          <div  ref={menuRef}
               
               role="menu" onClick={(e) => e.stopPropagation()}>
            <div >Set a status</div>
            {PRESENCE_OPTIONS.map((o) => (
              <button key={o.id} type="button" 
                      onClick={(e) => { e.stopPropagation(); setPresence(o.id); setStatusOpen(false); }}>
                <StatusDot status={o.id} size={12}  ring="var(--canvas)" />
                <span >{o.label}</span>
                {presence === o.id && (
                  <></>
                )}
              </button>
            ))}
            <div  />
            <div >Custom status</div>
            <div >
              {STATUS_EMOJI.map((em) => (
                <button key={em} type="button" title={`Use ${em}`}
                        
                        onClick={(e) => { e.stopPropagation(); setDraft((d) => ({ ...d, emoji: em })); }}>{em}</button>
              ))}
            </div>
            <div >
              <input  value={draft.emoji} maxLength={8}
                     onChange={(e) => setDraft((d) => ({ ...d, emoji: e.target.value }))}
                     placeholder="😀" aria-label="Status emoji" />
              <input  value={draft.text} maxLength={120}
                     onChange={(e) => setDraft((d) => ({ ...d, text: e.target.value }))}
                     onKeyDown={(e) => { if (e.key === 'Enter') saveCustom(); }}
                     placeholder="What's happening?" aria-label="Custom status" />
            </div>
            <div >
              {(custom.text || custom.emoji) ? <button type="button"  onClick={clearCustom}>Clear status</button> : <span />}
              <button type="button"  onClick={saveCustom}>Save</button>
            </div>
          </div>
        )}

        <button
          
          onClick={toggle}
          aria-label={collapsed ? 'Expand navigation' : 'Collapse navigation'}
          aria-expanded={!collapsed}
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          <span >
            <></>
          </span>
          <span >Collapse</span>
        </button>
      </div>
    </nav>
  );
}
