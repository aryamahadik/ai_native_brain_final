'use client';

import { useState, useEffect, useRef } from 'react';
import { WorkspaceLogo } from '@/lib/workspaceLogos';
import { Avatar } from '@/lib/avatars';
import { AtmosphorLogo, AtmosphorMark } from '@/components/AtmosphorLogo';
import { Icon, useAtmos } from '@/components/atmos-ui';
import StatusDot, { dotAnchor } from '@/components/StatusDot';
import { useResizable, ResizeHandle } from '@/lib/useResizable';
import { getRailFixed, onRailFixed, RAIL_STANDARD_WIDTH } from '@/lib/railPrefs';
import { createPortal } from 'react-dom';
import ExpressionPicker from '@/components/livechat/ExpressionPicker';
import { confirmDialog } from '@/lib/notify';
import { getPresence, setPresence, onPresence, PRESENCE_OPTIONS, suggestEmoji,
  getCustomStatus, setCustomStatus, clearCustomStatus, subscribePresence } from '@/lib/presence';

// Render the generated art inside a fixed avatar box: the container clips to the app's radius,
// so the square SVG fills it edge-to-edge with no colored fallback peeking at the corners.
const ART_BOX = { background: 'transparent', overflow: 'hidden', padding: 0 };


// Grouped primary navigation (Pinned · Work · Knowledge · Setup). Items whose id maps to a
// built page (data · integrations · …) route there; every other
// item renders a "coming soon" placeholder (see app/page.js). Order/labels mirror the design.
// Icon ids map onto the shared atmos-ui <Icon/> glyph set (spark/home/inbox/grid/star/…).
export const NAV_GROUPS = [
  { title: 'Pinned', items: [
    /* Chat is a nav ENTRY ONLY for now — the AI-chat frontend was removed (2026-07-22) and a new
       one will be wired to the still-open backend later. It is NOT in appRoutes SECTIONS, so
       clicking it is a silent no-op (AppShell's navigateTo guard). */
    { id: 'chat',         label: 'Chat',              icon: 'ai' },
    { id: 'dashboard',    label: 'Dashboard',         icon: 'home' },
    { id: 'tasks',        label: 'My tasks',          icon: 'check' },
    { id: 'inbox',        label: 'Inbox',             icon: 'inbox', badge: true },
  ] },
  { title: 'Work', items: [
    { id: 'products',     label: 'Products',          icon: 'grid' },
    { id: 'initiatives',  label: 'Initiatives',       icon: 'star' },
    { id: 'launches',     label: 'Launches',          icon: 'rocket' },
    { id: 'livechat',     label: 'Wire',              icon: 'users', badge: true },
    { id: 'pages',        label: 'Codex',             icon: 'file' },
    { id: 'calendar',     label: 'Beam',              icon: 'calendar' },
  ] },
  { title: 'Knowledge', items: [
    { id: 'data',         label: 'Data',              icon: 'db' },
    { id: 'reports',      label: 'Reports',           icon: 'chart' },
  ] },
  { title: 'Setup', items: [
    { id: 'team',         label: 'Team',              icon: 'team' },
    { id: 'activity',     label: 'Activity log',      icon: 'activity' },
    { id: 'integrations', label: 'Integrations',      icon: 'plug' },
    { id: 'storage',      label: 'Storage',           icon: 'archive' },
    /* Billing was removed from the rail (2026-07-21). The section itself still exists —
       Settings → "Plan & usage" renders it (SettingsPage handles activeSection 'billing'),
       so the route stays reachable without a top-level nav item. */
    { id: 'settings',     label: 'Settings',          icon: 'settings' },
    { id: 'help',         label: 'Help & docs',       icon: 'help' },
  ] },
];

// Routes reachable WITHOUT a rail item (opened from inside another section) still need a
// breadcrumb label, or TopBar falls back to capitalising the slug — which rendered "bi" as "Bi".
const OFF_RAIL_LABELS = { bi: 'BI Dashboard' };

// id → label, so app/page.js can title the placeholder for unbuilt sections.
// Rail items win over the off-rail fallbacks if an id ever appears in both.
export const NAV_LABELS = {
  ...OFF_RAIL_LABELS,
  ...Object.fromEntries(NAV_GROUPS.flatMap((g) => g.items.map((it) => [it.id, it.label]))),
};

// The workspace drop-up is FLUSH WITH THE RAIL — same left edge, same width, never overhanging
// into the content area. An earlier cut widened it to 288px to stop the slugs truncating; that
// fixed the truncation and introduced two worse problems (it overlapped the section content, and
// on the routes where `.subnav` outranks `.side` its overhang was unclickable). The right lever
// was the other one the design allows: shrink what is INSIDE the row — smaller mark, smaller
// type — until the name, the CREATED/JOINED tag and the full slug all fit the rail's width.
// Kept only as a floor for a pathologically narrow rail, well under the real collapsed width.
const WS_MENU_MIN = 180;

export default function MasterPanel({
  activeSection,
  onSectionChange,
  reviewCount = 0,
  liveChatCount = 0,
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
  theme = 'dark',
  onToggleTheme,
  hidden = false,   // keep the rail MOUNTED but display:none (Settings) so it never remounts + re-animates
}) {
  // The rail's ancestor `.app` applies an adaptive `zoom` (0.8 on a MacBook-size viewport → up to 1.0 on
  // a big monitor, see AtmosProvider.computeAutoZoom). getBoundingClientRect() already returns POST-ZOOM
  // (true screen) pixels — but a position:fixed dropdown built from those coordinates and rendered as a
  // plain DOM child here is STILL inside the zoomed `.app` subtree, so the ambient zoom scales it AGAIN
  // (a double-zoom). At zoom≈1 (a big external monitor) the error vanishes; at zoom≈0.8 (a MacBook) it's
  // a real, visible offset — measured live: a menu meant to land at left:8/width:182 actually rendered at
  // left:6/width:146. Dividing every JS-computed coordinate by the CURRENT zoom exactly cancels the
  // ambient re-zoom, so the dropdown lands pixel-true regardless of viewport/zoom.
  let _zoom = 1;
  try { _zoom = useAtmos().zoom || 1; } catch { /* no provider in some standalone usage — no correction */ }
  const _hidden = new Set(hiddenSections);
  const activeWorkspace = workspaces.find((w) => w.id === activeWorkspaceId) || workspaces[0] || null;
  const activeName = activeWorkspace?.name || 'Workspace';
  const activeRole = activeWorkspace?.role || 'member';
  const [collapsed, setCollapsed] = useState(false);
  const [wsOpen, setWsOpen] = useState(false);
  const [wsPos, setWsPos] = useState(null);   // fixed-position coords so the dropdown escapes the sidebar's overflow clip
  const wsMenuRef = useRef(null);            // the PORTALED menu — not inside wsRef any more (see below)
  const wsRef = useRef(null);
  const [presence, setPresenceState] = useState('online');
  const [custom, setCustom] = useState({ text: '', emoji: '' });   // the saved custom status
  const [draft, setDraft] = useState({ text: '', emoji: '' });     // the custom-status input drafts
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false);   // the custom-status emoji picker popover
  const emojiBtnRef = useRef(null);
  const [statusOpen, setStatusOpen] = useState(false);
  const [statusPos, setStatusPos] = useState(null);   // fixed-position coords (collapsed rail only) so the menu escapes the clip
  const statusRef = useRef(null);
  const acctRef = useRef(null);   // the full-width account row → the status drop-up aligns to the PANEL, not the tiny avatar
  const menuRef = useRef(null);

  // open the status menu anchored above the avatar via FIXED positioning — works whether the rail is
  // expanded or the narrow collapsed rail (which clips overflow), so the menu is never cramped/clipped.
  const toggleStatus = (e) => {
    e.stopPropagation();
    setStatusOpen((s) => {
      const next = !s;
      if (next) {
        setDraft({ text: custom.text || '', emoji: custom.emoji || '' });
        if (statusRef.current) {
          const r = statusRef.current.getBoundingClientRect();  // the avatar (for the collapsed rail)
          if (collapsed) {
            // divide by _zoom to cancel the ambient re-zoom this fixed box inherits from `.app` (see the
            // note above _zoom's declaration) — without it the popover drifts off the panel on a MacBook.
            setStatusPos({ left: Math.round((r.right + 12) / _zoom), bottom: Math.round((window.innerHeight - r.bottom - 4) / _zoom), width: 200 });
          } else {
            // EXPANDED: align the drop-up to the LEFT of the account row (8px inset), a compact fixed width
            // (small + boxy, not the full panel width), clamped so it never exceeds the panel.
            const a = (acctRef.current || statusRef.current).getBoundingClientRect();
            setStatusPos({ left: Math.round((a.left + 8) / _zoom), bottom: Math.round((window.innerHeight - a.top + 6) / _zoom), width: Math.min(204, Math.round((a.width - 16) / _zoom)) });
          }
        }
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
    const h = (e) => { if (statusRef.current?.contains(e.target) || menuRef.current?.contains(e.target) || e.target?.closest?.('.pg-emoji-portal')) return; setStatusOpen(false); };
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
    const onDoc = (e) => {
      // The menu is PORTALED to <body>, so it is no longer a descendant of wsRef — without this
      // second containment test a mousedown on a menu item reads as "outside", closes the menu,
      // and the click lands on nothing. (The same trap the livechat row menus hit.)
      const t = e.target;
      if (wsRef.current && wsRef.current.contains(t)) return;
      if (wsMenuRef.current && wsMenuRef.current.contains(t)) return;
      setWsOpen(false);
    };
    const onKey = (e) => { if (e.key === 'Escape') setWsOpen(false); };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [wsOpen]);

  const roleLabel = activeRole === 'owner' ? 'Owner' : activeRole === 'admin' ? 'Admin' : 'Member';

  // DRAG-TO-RESIZE — the rail's width is the user's, persisted across reloads. 216 is the CSS
  // default (`.side` in app.css) so a fresh profile is byte-identical to before; the floor keeps
  // the longest nav label ("Integrations") on one line and the ceiling stops the rail eating the
  // content column. Inert while collapsed — that state is a fixed 64px icon rail.
  // LOCK THE WIDTH — Settings → Appearance → Layout. When on, the rail sits at the standard width
  // and the drag handle is inert (useResizable's own `enabled` flag hides it and ignores pointers),
  // so the rail cannot be resized at all. Live, not on-reload: the pref module broadcasts.
  const [railFixed, setRailFixed] = useState(false);
  useEffect(() => {
    setRailFixed(getRailFixed());
    return onRailFixed(setRailFixed);
  }, []);
  const rail = useResizable({
    storageKey: 'master-rail', side: 'left', defaultWidth: RAIL_STANDARD_WIDTH, min: 180, max: 360,
    enabled: !collapsed && !railFixed, label: 'Resize the navigation rail',
  });

  // Collapse is normally driven by an ancestor `.app[data-collapsed="1"]` selector (app3 shell); this
  // component owns its own root, so the same widths/visibility are applied inline when collapsed —
  // same visual contract, self-contained.
  const railStyle = collapsed ? { width: 64 }
    : { width: railFixed ? RAIL_STANDARD_WIDTH : rail.width };

  return (
    <nav className="side" aria-label="Primary" data-collapsed={collapsed ? '1' : '0'}
      style={hidden ? { ...railStyle, display: 'none' } : railStyle}>
      {/* Brand — the vector Vernais lockup (accent mark + 800-weight wordmark), shared with the
          login / sign-up / profile-setup screens. Themes by token, so no invert filter.
          Collapsed rail → the mark alone, centered. */}
      <div className="brand" style={collapsed ? { justifyContent: 'center', padding: '16px 0 14px' } : undefined}>
        {collapsed
          ? <AtmosphorMark size={28} />
          : <AtmosphorLogo height={28} />}
      </div>

      <div className="nav" style={{ position: 'relative' }}>
        {NAV_GROUPS.map((group) => {
          const items = group.items.filter((it) => !_hidden.has(it.id));
          if (items.length === 0) return null;
          return (
          <div className="nav-group" key={group.title}>
            {!collapsed && <div className="nav-group__title">{group.title}</div>}
            {items.map((item) => {
              const active = activeSection === item.id;
              // per-item unread: inbox uses reviewCount, livechat uses liveChatCount
              const count = item.badge
                ? (item.id === 'livechat' ? liveChatCount : reviewCount)
                : 0;
              return (
                <button
                  key={item.id}
                  className={'nav-item' + (active ? ' nav-item--active' : '')}
                  style={{ border: 0, cursor: 'pointer', ...(collapsed ? { justifyContent: 'center', padding: 0 } : { width: '100%' }) }}
                  aria-current={active ? 'page' : undefined}
                  onClick={() => onSectionChange(item.id)}
                  title={item.label}
                >
                  <span className="nav-item__icon">
                    <Icon name={item.icon} size={16} />
                    {/* collapsed rail — the count can't fit, so show a small accent dot instead */}
                    {count > 0 && collapsed && (
                      <span className="nav-item__dot" aria-label={`${count} unread`} />
                    )}
                  </span>
                  {!collapsed && <span className="nav-item__label">{item.label}</span>}
                  {count > 0 && !collapsed && (
                    <span className="nav-item__badge">{count > 99 ? '99+' : count}</span>
                  )}
                </button>
              );
            })}
          </div>
          );
        })}
      </div>

      {/* Footer — account row → workspace switcher → collapse control, pinned to the base.
          flex-column + `order` renders the switcher UNDER the profile row without moving the DOM. */}
      <div className="side-foot" style={{ flex: 'none', position: 'relative', display: 'flex', flexDirection: 'column' }}>
        {/* Workspace switcher — a boxy bordered card sitting UNDER the account/profile row;
            the chevron opens a drop-UP menu aligned flush with the panel. Collapsed rail → only the logo. */}
        <div className="ws" ref={wsRef} data-open={wsOpen && !collapsed ? 'true' : undefined} style={collapsed ? { order: 2, justifyContent: 'center' } : { order: 2 }}>
          <button
            className="row gap2"
            style={{ width: '100%', background: 'transparent', border: 0, padding: 0, cursor: 'pointer', textAlign: 'left', alignItems: 'center', ...(collapsed ? { justifyContent: 'center' } : null) }}
            onClick={() => {
              if (collapsed) { toggle(); return; }
              if (!wsOpen && wsRef.current) {
                const r = wsRef.current.getBoundingClientRect();                         // switcher card → vertical anchor
                const a = (acctRef.current || wsRef.current).getBoundingClientRect();     // account row (= full panel width) → horizontal
                // Align the drop-UP FLUSH with the master panel — 8px inset each side, panel width, exactly
                // like the status menu — and anchor its BOTTOM just above the switcher card. /_zoom cancels
                // the ambient .app re-zoom so it lands pixel-true on any viewport.
                // Width tracks the PANEL, so the menu sits exactly over the rail — 8px inset each
                // side, same as the status menu. It is clamped to the viewport as a backstop and
                // floored at WS_MENU_MIN so a very narrow rail still yields a usable menu.
                const _vw = window.innerWidth / _zoom;
                const _left = Math.round((a.left + 8) / _zoom);
                const _w = Math.max(Math.round((a.width - 16) / _zoom), WS_MENU_MIN);
                setWsPos({
                  left: _left,
                  bottom: Math.round((window.innerHeight - r.top + 6) / _zoom),
                  width: Math.round(Math.max(160, Math.min(_w, _vw - _left - 8))),
                });
              }
              setWsOpen((o) => !o);
            }}
            aria-haspopup="menu"
            aria-expanded={wsOpen}
            title={collapsed ? 'Expand sidebar' : `${activeName} — workspace`}
          >
            <span className="ws__tile" aria-hidden="true">
              <WorkspaceLogo id={activeWorkspace?.logo} seed={activeWorkspace?.slug || activeName} size={collapsed ? 28 : 36} rounded />
            </span>
            <span className="grow ws__id" style={{ minWidth: 0, ...(collapsed ? { display: 'none' } : null) }}>
              <span className="ws__name" style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{activeName}</span>
              <span className="ws__plan">{roleLabel}</span>
            </span>
            <span className="ws__chev" style={collapsed ? { display: 'none' } : undefined}><Icon name="chevDown" size={14} /></span>
          </button>
          {wsOpen && (() => {
            /* PORTALED OUT OF `.side`. The rail is a flex item with `z-index:var(--z-nav)` (100),
               which per the flexbox spec makes it a STACKING CONTEXT — so everything inside it is
               capped at layer 100 no matter what z-index it declares. On products/initiatives/
               launches/data/help/inbox/integrations the section `.subnav` is raised to
               calc(--z-sticky + 1) = 201, so the part of this menu that now overhangs the rail
               was painted UNDER the subnav and could not be clicked. (Invisible before, because
               the menu used to be exactly the rail's width and never overhung.)
               Measured in Chrome: inside `.side` the right edge is covered at every zoom even
               with z-index 500; portaled it is clickable at every zoom.
               `zoom` is carried onto the node so the geometry — which is still computed in the
               zoom-cancelled space — and the content density both stay exactly as before. */
            const menu = (
              <div className="menu ws-menu" role="menu" ref={wsMenuRef}
                style={wsPos
                  ? { position: 'fixed', bottom: wsPos.bottom, left: wsPos.left, width: wsPos.width, zIndex: 'var(--z-modal)', zoom: _zoom }
                  : { position: 'absolute', bottom: 'calc(100% + 6px)', left: 0, right: 0, zIndex: 'var(--z-modal)' }}>
              <div className="ws-menu__head">Switch workspace</div>
              <div className="menu__list" style={{ maxHeight: 232 }}>
                {workspaces.length === 0 && (
                  <div className="faint" style={{ padding: '10px 11px' }}>No workspaces yet.</div>
                )}
                {workspaces.map((w) => {
                  const isActive = w.id === activeWorkspaceId;
                  return (
                    <button
                      key={w.id}
                      className={'menu__item' + (isActive ? ' menu__item--on' : '')}
                      style={{ width: '100%', background: 'transparent', border: 0, cursor: 'pointer' }}
                      role="menuitemradio"
                      aria-checked={isActive}
                      onClick={() => { setWsOpen(false); if (!isActive) onSwitchWorkspace?.(w.id); }}
                    >
                      {/* 26, matching .ws-menu__tile — a smaller mark leaves the row's width to the
                          name + tag + slug, which is what was being squeezed out. */}
                      <span aria-hidden="true" className="ws-menu__tile" style={{ width: 22, height: 22, flex: 'none' }}>
                        <WorkspaceLogo id={w.logo} seed={w.slug || w.name} size={22} rounded />
                      </span>
                      <span className="menu__item-t">
                        <span className="ws-menu__name">{w.name}</span>
                        <span className="ws-menu__meta">
                          <span className={'ws-menu__tag ws-menu__tag--' + (w.tag || 'created')}>{w.tag || 'created'}</span>
                          <span className="ws-menu__slug">{w.slug}</span>
                        </span>
                      </span>
                      {isActive && <span className="menu__item-ck"><Icon name="check" size={15} /></span>}
                    </button>
                  );
                })}
              </div>

              <div className="menu__sep" />

              <button className="menu__item" style={{ width: '100%', background: 'transparent', border: 0, cursor: 'pointer' }}
                      role="menuitem"
                      onClick={() => { setWsOpen(false); onAddWorkspace?.(); }}>
                <Icon name="plus" size={14} />
                <span>Create or join workspace</span>
              </button>
              {activeWorkspace?.role === 'owner' ? (
                <button
                  className="menu__item menu__item--danger"
                  style={{ width: '100%', background: 'transparent', border: 0, cursor: 'pointer' }}
                  role="menuitem"
                  onClick={async () => {
                    setWsOpen(false);
                    if (activeWorkspaceId && await confirmDialog(
                      'This permanently erases all of its data. Integrations stay connected.',
                      { title: `Delete workspace "${activeName}"?`, confirmLabel: 'Delete', danger: true })) {
                      onDeleteWorkspace?.(activeWorkspaceId);
                    }
                  }}
                >
                  <Icon name="trash" size={14} />
                  <span>Delete this workspace</span>
                </button>
              ) : (
                activeWorkspaceId && (
                  <button
                    className="menu__item menu__item--danger"
                    style={{ width: '100%', background: 'transparent', border: 0, cursor: 'pointer' }}
                    role="menuitem"
                    onClick={async () => {
                      setWsOpen(false);
                      if (await confirmDialog(
                        "You'll lose access until someone invites you again.",
                        { title: `Leave workspace "${activeName}"?`, confirmLabel: 'Leave', danger: true })) {
                        onLeaveWorkspace?.(activeWorkspaceId);
                      }
                    }}
                  >
                    <Icon name="x" size={14} />
                    <span>Leave this workspace</span>
                  </button>
                )
              )}
              </div>
            );
            // Only the MEASURED (fixed) form is portaled — the absolute fallback positions itself
            // against `.ws`, so moving it to <body> would strand it in the top-left corner.
            return wsPos && typeof document !== 'undefined'
              ? createPortal(menu, document.body)
              : menu;
          })()}
        </div>
        <button
          ref={acctRef}
          className="acct"
          style={{ order: 1, borderWidth: 0, borderStyle: 'solid', borderColor: 'var(--hairline)', textAlign: 'left', ...(collapsed ? { justifyContent: 'center' } : { width: '100%', borderTopWidth: '1px' }) }}
          type="button"
          title={user?.email ? `Account — ${user.email}` : 'Account'}
          onClick={() => onOpenAccount?.()}
        >
          <span
            ref={statusRef}
            className="acct__av sd-host"
            /* The badge straddles this tile's edge and the gap is masked out of the picture, so the
               host declares the badge's diameter AND where the edge is. The tile is a rounded square
               (`--r` = 8px) rather than a circle, so its 45° point is derived from the real radius —
               8px on a 32px box is a very different corner from 8px on the collapsed 28px one, and
               one fixed percentage would be wrong for whichever it was not tuned for. */
            style={{
              '--sd-dot': collapsed ? '9px' : '10px',
              '--sd-anchor': dotAnchor(8 / (collapsed ? 28 : 32)),
            }}
            role="button"
            tabIndex={0}
            title="Set your status"
            onClick={toggleStatus}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleStatus(e); } }}
          >
            <span style={{ ...ART_BOX, width: collapsed ? 28 : 32, height: collapsed ? 28 : 32, borderRadius: 'var(--r)', display: 'inline-flex' }}>
              <Avatar id={user?.avatar} seed={user?.email || user?.name} size={collapsed ? 28 : 32} rounded={false} />
            </span>
            {/* StatusDot anchors to the .acct__av corner directly — NOT inside an overflow:hidden
                bubble that clipped it and double-painted a green background. No `ring`: the glyph
                cut-outs are transparent and show whatever is actually behind them, which is what
                keeps them right while this button is hovered (a fixed --bg-elev was not). */}
            <StatusDot status={presence} size={collapsed ? 9 : 10} />
          </span>
          {!collapsed && (
            <span className="acct__meta">
              <span className="acct__name">{user?.name || user?.email || 'Account'}</span>
              <span className="acct__status">
                {custom.text || custom.emoji
                  ? <>{custom.emoji ? <span>{custom.emoji} </span> : null}{custom.text || (PRESENCE_OPTIONS.find((o) => o.id === presence) || {}).label}</>
                  : (user?.email && user?.name ? user.email : 'Manage account')}
              </span>
            </span>
          )}
        </button>

        {/* Status menu — anchored INSIDE the panel (absolute) when expanded; popped out to the right
            (fixed coords) only on the narrow collapsed rail, which clips overflow. */}
        {statusOpen && (
          // DROP-UP: a fixed-positioned menu anchored just ABOVE the avatar (statusPos computed from the
          // avatar's rect in toggleStatus) — works from the expanded rail AND the narrow collapsed rail.
          <div className="menu acct-menu" ref={menuRef} role="menu" onClick={(e) => e.stopPropagation()}
               style={statusPos
                 ? { position: 'fixed', left: statusPos.left, bottom: statusPos.bottom, width: statusPos.width || 200, zIndex: 'var(--z-modal)' }
                 : { position: 'absolute', left: 10, right: 10, bottom: '100%', marginBottom: 6, zIndex: 'var(--z-modal)' }}>
            <div className="eyebrow" style={{ padding: '9px 11px 5px' }}>Set a status</div>
            {PRESENCE_OPTIONS.map((o) => (
              <button key={o.id} type="button" className={'menu__item' + (presence === o.id ? ' menu__item--on' : '')}
                      style={{ width: '100%', background: 'transparent', border: 0, cursor: 'pointer' }}
                      onClick={(e) => { e.stopPropagation(); setPresence(o.id); setStatusOpen(false); }}>
                {/* the status emoji (its glyph conveys the status) */}
                <span style={{ fontSize: 13, lineHeight: 1, width: 16, textAlign: 'center', flex: 'none' }}>{o.emoji}</span>
                <span className="menu__item-t">{o.label}</span>
                {presence === o.id && <span className="menu__item-ck"><Icon name="check" size={14} /></span>}
              </button>
            ))}
            <div className="menu__sep" />
            <div className="eyebrow" style={{ padding: '0 11px 5px' }}>Custom status</div>
            <div className="row gap1" style={{ padding: '0 11px 8px' }}>
              <button ref={emojiBtnRef} type="button" className="input" aria-label="Pick status emoji"
                      style={{ width: 44, textAlign: 'center', flex: 'none', cursor: 'pointer', fontSize: 16, lineHeight: 1 }}
                      onClick={(e) => { e.stopPropagation(); setEmojiPickerOpen((o) => !o); }}>
                {draft.emoji || '😀'}
              </button>
              <input className="input grow" value={draft.text} maxLength={120}
                     onChange={(e) => setDraft((d) => { const text = e.target.value; return { ...d, text, emoji: d._manual ? d.emoji : suggestEmoji(text) }; })}
                     onKeyDown={(e) => { if (e.key === 'Enter') saveCustom(); }}
                     placeholder="What's happening?" aria-label="Custom status" />
            </div>
            {emojiPickerOpen && typeof document !== 'undefined' && (() => {
              const r = emojiBtnRef.current && emojiBtnRef.current.getBoundingClientRect();
              if (!r) return null;
              // PORTAL to <body> so the picker escapes the narrow, overflow-clipped .acct-menu AND the .app
              // zoom — it then renders as a clean, fully-visible emoji grid docked above the button. Because
              // it's outside .app, getBoundingClientRect's viewport coords map 1:1 (no ÷ _zoom needed).
              const style = {
                position: 'fixed', left: Math.max(8, Math.round(r.left)),
                bottom: Math.round(window.innerHeight - r.top + 8),
                right: 'auto', top: 'auto', width: 300, height: 340, zIndex: 3000,
              };
              return createPortal(
                <div className="atmos-ui pg-emoji-portal">
                  <ExpressionPicker mode="emoji" anchorStyle={style}
                    onPick={({ char }) => { setDraft((d) => ({ ...d, emoji: char, _manual: true })); setEmojiPickerOpen(false); }}
                    onClose={() => setEmojiPickerOpen(false)} />
                </div>, document.body);
            })()}
            <div className="row between" style={{ padding: '0 11px 11px' }}>
              {(custom.text || custom.emoji) ? <button type="button" className="btn btn--ghost btn--sm" onClick={clearCustom}>Clear status</button> : <span />}
              <button type="button" className="btn btn--sm btn--primary" onClick={saveCustom}>Save</button>
            </div>
          </div>
        )}
        {/* dark-mode toggle removed here — the global top-right toggle (TopBar) owns theme switching. */}

        <button
          className="nav-item"
          /* Icon only, and NO rule above it — the label repeated what the glyph already says and
             the divider was the only line in the rail, so it read as a stray edge. Same 36×32 icon
             tile in both states, so the control doesn't jump when the rail collapses.
             No inline `background` either: an inline value would outrank `.nav-item:hover`'s
             `--fill`, making this the ONE tile in the rail that never highlights. `.nav-item`
             already sets a transparent rest state. */
          style={{ order: 3, border: 0, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0, width: 36, height: 32,
                   /* RIGHT-cornered in the expanded rail: `margin-left:auto` in the column pushes
                      the tile to the right edge, and the 10px inset lands it flush with every
                      .nav-item (.nav has `padding:0 10px`) and the workspace card.
                      The 64px collapsed rail has NO horizontal padding and every sibling tile is
                      CENTERED, so a 10px inset there would sit off-column — collapsed stays auto. */
                   margin: collapsed ? '2px auto' : '2px 10px 2px auto',
                   borderRadius: 'var(--r)' }}
          onClick={toggle}
          aria-label={collapsed ? 'Expand navigation' : 'Collapse navigation'}
          aria-expanded={!collapsed}
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          {/* The glyph is a PANEL (a frame with its divider on one side), not a chevron — so the
              honest state change is to mirror which side the divider sits on, not to rotate the
              whole panel 180°. `panelRight` is that mirror and reads correctly at a right-hand
              anchor; a rotated frame just looks like the same frame. */}
          <span className="nav-item__icon" style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 20, flex: 'none' }}>
            <Icon name={collapsed ? 'panelRight' : 'collapse'} size={17} />
          </span>
        </button>
      </div>

      {/* Width grip — invisible until you approach the rail's right edge, then a col-resize
          cursor and an accent hairline. Last child so it paints above the nav; it lives inside
          the rail's own 10px gutter, so it never steals a click from a nav item. Hidden by
          `.rz-handle[data-disabled="1"]` while the rail is the fixed 64px icon column. */}
      <ResizeHandle {...rail.handleProps} />
    </nav>
  );
}
