'use client';
// AppShell — `.app` (density zoom) + `.side` (248px, collapses to 64px) + `.subnav`
// (236px contextual rail) + `.main` (the ONLY scrolling region) + `.topbar` (52px
// sticky). Fixed-height shell; sidebars/topbar never scroll. Active nav = --fill-2
// bg + ink text, NO left-marker line, NOT orange (DESIGN-RULES).
//
// Wrapped in <AtmosRoot shell> so `.atmos-ui .app{zoom:var(--zoom)}` owns density
// (no double-zoom). Compose: <AppShell sidebar={<Sidebar/>} subnav={<SubnavShell/>}
// topbar={<Topbar/>}>{page}</AppShell>.
import React from 'react';
import Icon from '../Icon';
import Avatar from '../primitives/Avatar';
import Presence from '../primitives/Presence';
import AtmosRoot from '../AtmosRoot';

export function Brand({ name = 'Vernais', mark = true }) {
  return (
    <div className="brand">
      {mark && <div className="brand__mark"><i /></div>}
      <span className="brand__name">{name}</span>
    </div>
  );
}

export function NavGroup({ title, children }) {
  return (
    <div className="nav-group">
      {title && <div className="nav-group__title">{title}</div>}
      {children}
    </div>
  );
}

export function NavItem({ icon, label, badge, active = false, className = '', ...rest }) {
  return (
    <div className={['nav-item', active && 'nav-item--active', className].filter(Boolean).join(' ')} {...rest}>
      {icon && <span className="nav-item__icon"><Icon name={icon} size={16} /></span>}
      <span className="nav-item__label">{label}</span>
      {badge != null && <span className="nav-item__badge">{badge}</span>}
    </div>
  );
}

export function Account({ name, status = 'Active', avatar, presence = 'online', ...rest }) {
  return (
    <div className="acct" data-acct {...rest}>
      <span className="acct__av">
        <Avatar name={avatar || name} size="lg" />
        <Presence status={presence} className="acct__pres" />
      </span>
      <div className="acct__meta">
        <div className="acct__name">{name}</div>
        <div className="acct__status">{status}</div>
      </div>
    </div>
  );
}

export function Sidebar({ brand, workspace, account, className = '', children, ...rest }) {
  return (
    <aside className={['side', className].filter(Boolean).join(' ')} {...rest}>
      {brand}
      {workspace}
      <div style={{ flex: 1, overflowY: 'auto', minHeight: 0 }}>{children}</div>
      {account}
    </aside>
  );
}

export function Topbar({ className = '', children, ...rest }) {
  return <div className={['topbar', className].filter(Boolean).join(' ')} {...rest}>{children}</div>;
}

export default function AppShell({ collapsed = false, subnav, route, sidebar, topbar, className = '', children, ...rest }) {
  return (
    <AtmosRoot shell>
      <div
        className={['app', className].filter(Boolean).join(' ')}
        data-collapsed={collapsed ? '1' : undefined}
        data-subnav={subnav ? undefined : '0'}
        data-route={route}
        {...rest}
      >
        {sidebar}
        {subnav}
        <div className="main">
          {topbar && <Topbar>{topbar}</Topbar>}
          {children}
        </div>
      </div>
    </AtmosRoot>
  );
}
