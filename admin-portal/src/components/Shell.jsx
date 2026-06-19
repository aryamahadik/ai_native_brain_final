import React, { useEffect, useMemo, useState } from 'react'
import { api } from '../lib/api.js'
import { Icon } from '../lib/icons.jsx'
import { initials } from '../lib/format.js'
import { useToast } from '../ui/Toast.jsx'
import { Select } from '../ui/Select.jsx'
import Overview from '../pages/Overview.jsx'
import Users from '../pages/Users.jsx'
import Workspaces from '../pages/Workspaces.jsx'
import Plans from '../pages/Plans.jsx'
import Access from '../pages/Access.jsx'
import Audit from '../pages/Audit.jsx'
import Announcements from '../pages/Announcements.jsx'
import Settings from '../pages/Settings.jsx'

const NAV = [
  { group: 'Operate', items: [
    { key: 'overview', label: 'Overview', icon: 'grid', perm: 'view_analytics' },
    { key: 'users', label: 'Users', icon: 'users', perm: 'view_users' },
    { key: 'workspaces', label: 'Workspaces', icon: 'building', perm: 'view_users' },
  ] },
  { group: 'Monetize', items: [
    { key: 'plans', label: 'Plans & catalog', icon: 'layers', perm: 'view_billing' },
  ] },
  { group: 'Govern', items: [
    { key: 'access', label: 'Admins & roles', icon: 'shield', perm: 'view_users' },
    { key: 'audit', label: 'Audit log', icon: 'history', perm: 'view_audit' },
    { key: 'announce', label: 'Announcements', icon: 'megaphone', perm: 'view_users' },
    { key: 'settings', label: 'Settings', icon: 'sliders', perm: null },
  ] },
]

const PAGES = { overview: Overview, users: Users, workspaces: Workspaces, plans: Plans, access: Access, audit: Audit, announce: Announcements, settings: Settings }
const TITLES = { overview: 'Overview', users: 'Users', workspaces: 'Workspaces', plans: 'Plans & catalog', access: 'Admins & roles', audit: 'Audit log', announce: 'Announcements', settings: 'Settings' }

export default function Shell({ admin, meta, onReload }) {
  const toast = useToast()
  const [theme, setTheme] = useState(() => document.documentElement.getAttribute('data-theme') || 'light')
  const can = useMemo(() => (p) => !p || admin.permissions.includes(p) || admin.admin_role === 'super_admin', [admin])
  const visibleNav = NAV.map((g) => ({ ...g, items: g.items.filter((i) => can(i.perm)) })).filter((g) => g.items.length)
  const firstKey = visibleNav[0]?.items[0]?.key || 'settings'

  const [section, setSection] = useState(() => {
    const h = (location.hash || '').replace('#', '')
    return PAGES[h] && can(NAV.flatMap((g) => g.items).find((i) => i.key === h)?.perm) ? h : firstKey
  })

  useEffect(() => { location.hash = section }, [section])

  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark'
    setTheme(next)
    document.documentElement.setAttribute('data-theme', next)
    localStorage.setItem('admin_theme', next)
  }

  const logout = async () => {
    try { await api.logout() } catch {}
    location.reload()
  }

  const Page = PAGES[section] || Overview

  return (
    <div className="shell">
      <nav className="side">
        <div className="side-brand">
          <div className="mark" />
          <div className="wm">Atmos<small>Control center</small></div>
        </div>
        <div className="side-scroll">
          {visibleNav.map((g) => (
            <div className="side-group" key={g.group}>
              <h6>{g.group}</h6>
              {g.items.map((it) => (
                <button key={it.key} className={`nav-item ${section === it.key ? 'active' : ''}`}
                  onClick={() => setSection(it.key)}>
                  <Icon name={it.icon} size={17} />{it.label}
                </button>
              ))}
            </div>
          ))}
        </div>
        <div className="side-foot">
          <div className="side-user">
            <div className="av" style={{ width: 32, height: 32 }}>{initials(admin.name, admin.email)}</div>
            <div className="who">
              <b className="truncate">{admin.name || admin.email}</b>
              <span className="truncate">{(meta.roles.find((r) => r.key === admin.admin_role) || {}).label || admin.admin_role}</span>
            </div>
            <button className="iconbtn" onClick={logout} title="Sign out"><Icon name="logout" size={16} /></button>
          </div>
        </div>
      </nav>

      <div className="main">
        <header className="topbar">
          <div className="crumbs">
            <span className="eyebrow">Atmos</span>
            <span className="sep">/</span>
            <span className="cur">{TITLES[section]}</span>
          </div>
          <span className="badge badge--accent" title="Your admin role">
            <Icon name="shield" size={11} />{(meta.roles.find((r) => r.key === admin.admin_role) || {}).label || admin.admin_role}
          </span>
          <button className="iconbtn" onClick={toggleTheme} title="Toggle theme">
            <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={17} />
          </button>
        </header>
        <main className="content">
          <Page admin={admin} meta={meta} can={can} toast={toast} onReload={onReload} />
        </main>
      </div>
    </div>
  )
}
