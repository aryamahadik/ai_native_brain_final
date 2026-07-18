import React, { useEffect, useMemo, useState } from 'react'
import { api } from '../lib/api.js'
import { Icon } from '../lib/icons.jsx'
import { initials } from '../lib/format.js'
import { useToast } from '../ui/Toast.jsx'
import { Select } from '../ui/Select.jsx'
import Overview from '../pages/Overview.jsx'
import Workspaces from '../pages/Workspaces.jsx'
import Plans from '../pages/Plans.jsx'
import Access from '../pages/Access.jsx'
import Codes from '../pages/Codes.jsx'
import Audit from '../pages/Audit.jsx'
import Announcements from '../pages/Announcements.jsx'
import Settings from '../pages/Settings.jsx'
import System from '../pages/System.jsx'
import Usage from '../pages/Usage.jsx'
import Integrations from '../pages/Integrations.jsx'
import UserDetail from '../pages/UserDetail.jsx'

const NAV = [
  { group: 'Operate', items: [
    { key: 'overview', label: 'Overview', icon: 'grid', perm: 'view_analytics' },
    { key: 'workspaces', label: 'Workspaces', icon: 'building', perm: 'view_users' },
    { key: 'usage', label: 'Usage & quotas', icon: 'gauge', perm: 'view_analytics' },
    { key: 'integrations', label: 'Integration health', icon: 'plug', perm: 'view_analytics' },
    { key: 'system', label: 'System health', icon: 'gauge', perm: 'view_analytics' },
  ] },
  { group: 'Monetize', items: [
    { key: 'plans', label: 'Plans & catalog', icon: 'layers', perm: 'view_billing' },
  ] },
  { group: 'Govern', items: [
    { key: 'access', label: 'Admins & roles', icon: 'shield', perm: 'view_users' },
    { key: 'codes', label: 'Access codes', icon: 'key', perm: 'manage_access_codes' },
    { key: 'audit', label: 'Audit log', icon: 'history', perm: 'view_audit' },
    { key: 'announce', label: 'Announcements', icon: 'megaphone', perm: 'view_users' },
    { key: 'settings', label: 'Settings', icon: 'sliders', perm: null },
  ] },
]

const PAGES = { overview: Overview, workspaces: Workspaces, usage: Usage, integrations: Integrations, system: System, plans: Plans, access: Access, codes: Codes, audit: Audit, announce: Announcements, settings: Settings }
const TITLES = { overview: 'Overview', workspaces: 'Workspaces', usage: 'Usage & quotas', 'user-detail': 'Account', integrations: 'Integration health', system: 'System health', plans: 'Plans & catalog', access: 'Admins & roles', codes: 'Access codes', audit: 'Audit log', announce: 'Announcements', settings: 'Settings' }

export default function Shell({ admin, meta, onReload }) {
  const toast = useToast()
  const [theme, setTheme] = useState(() => document.documentElement.getAttribute('data-theme') || 'light')
  const [command, setCommand] = useState('')
  const [commandOpen, setCommandOpen] = useState(false)
  const can = useMemo(() => (p) => !p || admin.permissions.includes(p) || admin.admin_role === 'super_admin', [admin])
  const visibleNav = NAV.map((g) => ({ ...g, items: g.items.filter((i) => can(i.perm)) })).filter((g) => g.items.length)
  const firstKey = visibleNav[0]?.items[0]?.key || 'settings'

  const [section, setSection] = useState(() => {
    const h = (location.hash || '').replace('#', '')
    return PAGES[h] && can(NAV.flatMap((g) => g.items).find((i) => i.key === h)?.perm) ? h : firstKey
  })
  const [accountRoute, setAccountRoute] = useState(null) // { id, origin }
  const [accountTrail, setAccountTrail] = useState([])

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

  const openAccount = (id) => {
    if (!id) return
    if (section === 'user-detail' && accountRoute?.id && accountRoute.id !== id) {
      setAccountTrail((trail) => [...trail, accountRoute])
    } else if (section !== 'user-detail') {
      setAccountTrail([])
      setAccountRoute({ id, origin: section })
    }
    setSection('user-detail')
  }

  const goBackAccount = () => {
    if (accountTrail.length) {
      const previous = accountTrail[accountTrail.length - 1]
      setAccountTrail((trail) => trail.slice(0, -1))
      setAccountRoute(previous)
      return
    }
    const origin = accountRoute?.origin
    setAccountRoute(null)
    setSection(PAGES[origin] ? origin : 'usage')
  }

  const navigate = (next, payload) => {
    if (next === 'user-detail') { openAccount(payload?.id || payload); return }
    setSection(next)
  }

  const Page = section === 'user-detail' ? UserDetail : (PAGES[section] || Overview)
  const commandMatches = visibleNav.flatMap((group) => group.items.map((item) => ({ ...item, group: group.group })))
    .filter((item) => !command.trim() || `${item.label} ${item.group}`.toLowerCase().includes(command.trim().toLowerCase()))

  useEffect(() => {
    const onKey = (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setCommandOpen(true)
        requestAnimationFrame(() => document.querySelector('[data-admin-command]')?.focus())
      }
      if (event.key === 'Escape') setCommandOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const chooseCommand = (key) => {
    navigate(key)
    setCommand('')
    setCommandOpen(false)
  }

  return (
    <div className="shell">
      <nav className="side">
        <div className="side-brand">
          <div className="mark" />
          <div className="wm">Vernais<small>Control center</small></div>
        </div>
        <div className="side-scroll">
          {visibleNav.map((g) => (
            <div className="side-group" key={g.group}>
              <h6>{g.group}</h6>
              {g.items.map((it) => (
                <button key={it.key} className={`nav-item ${section === it.key ? 'active' : ''}`}
                  onClick={() => navigate(it.key)}>
                  <Icon name={it.icon} size={17} />{it.label}
                </button>
              ))}
            </div>
          ))}
        </div>
        <div className="side-foot">
          <div className="side-user">
            <div className="av" >{initials(admin.name, admin.email)}</div>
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
            <span className="eyebrow">Vernais</span>
            <span className="sep">/</span>
            <span className="cur">{TITLES[section]}</span>
          </div>
          <div className="command-wrap">
            <Icon name="search" size={14} />
            <input data-admin-command value={command} onFocus={() => setCommandOpen(true)}
              onChange={(event) => { setCommand(event.target.value); setCommandOpen(true) }}
              onKeyDown={(event) => { if (event.key === 'Enter' && commandMatches[0]) chooseCommand(commandMatches[0].key) }}
              placeholder="Jump to…" aria-label="Jump to an admin section" />
            <kbd>⌘K</kbd>
            {commandOpen && <div className="command-menu">
              <div className="command-label">Navigate control center</div>
              {commandMatches.length ? commandMatches.map((item) => <button key={item.key} onMouseDown={(event) => event.preventDefault()} onClick={() => chooseCommand(item.key)}>
                <Icon name={item.icon} size={15} /><span className="grow">{item.label}</span><small>{item.group}</small>
              </button>) : <div className="command-empty">No matching section</div>}
            </div>}
          </div>
          <span className="badge badge--accent top-role" title="Your admin role">
            <Icon name="shield" size={11} />{(meta.roles.find((r) => r.key === admin.admin_role) || {}).label || admin.admin_role}
          </span>
          <button className="iconbtn" onClick={toggleTheme} title="Toggle theme">
            <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={17} />
          </button>
        </header>
        <main className="content">
          <Page admin={admin} meta={meta} can={can} toast={toast} onReload={onReload} onNavigate={navigate}
            userId={accountRoute?.id} onBack={goBackAccount}
            backLabel={accountTrail.length ? 'previous account' : (TITLES[accountRoute?.origin] || 'Usage & quotas')} />
        </main>
      </div>
    </div>
  )
}
