'use client';
import React from 'react';
import Icon from '../Icon';
import Avatar from '../primitives/Avatar';
import Presence from '../primitives/Presence';
import AtmosRoot from '../AtmosRoot';

export function Brand({ name = 'Atmos', mark = true }) {
  return (
    <div >
      {mark && <div ><i /></div>}
      <span >{name}</span>
    </div>
  );
}

export function NavGroup({ title, children }) {
  return (
    <div >
      {title && <div >{title}</div>}
      {children}
    </div>
  );
}

export function NavItem({ icon, label, badge, active = false, className = '', ...rest }) {
  return (
    <div  {...rest}>
      {icon && <span ><Icon name={icon} size={16} /></span>}
      <span >{label}</span>
      {badge != null && <span >{badge}</span>}
    </div>
  );
}

export function Account({ name, status = 'Active', avatar, presence = 'online', ...rest }) {
  return (
    <div  data-acct {...rest}>
      <span >
        <Avatar name={avatar || name} size="lg" />
        <Presence status={presence}  />
      </span>
      <div >
        <div >{name}</div>
        <div >{status}</div>
      </div>
    </div>
  );
}

export function Sidebar({ brand, workspace, account, className = '', children, ...rest }) {
  return (
    <aside  {...rest}>
      {brand}
      {workspace}
      <div >{children}</div>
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
        
        data-collapsed={collapsed ? '1' : undefined}
        data-subnav={subnav ? undefined : '0'}
        data-route={route}
        {...rest}
      >
        {sidebar}
        {subnav}
        <div >
          {topbar && <Topbar>{topbar}</Topbar>}
          {children}
        </div>
      </div>
    </AtmosRoot>
  );
}
