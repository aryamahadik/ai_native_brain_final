import React, { useEffect, useMemo, useState } from 'react'
import { api } from '../lib/api.js'
import { Icon } from '../lib/icons.jsx'
import { initials } from '../lib/format.js'
import { useToast } from '../ui/Toast.jsx'
import Overview from '../pages/Overview.jsx'
import Users from '../pages/Users.jsx'
import Companies from '../pages/Companies.jsx'
import Workspaces from '../pages/Workspaces.jsx'
import Plans from '../pages/Plans.jsx'
import Access from '../pages/Access.jsx'
import Codes from '../pages/Codes.jsx'
import Audit from '../pages/Audit.jsx'
import Announcements from '../pages/Announcements.jsx'
import Email from '../pages/Email.jsx'
import Settings from '../pages/Settings.jsx'
import System from '../pages/System.jsx'
import Usage from '../pages/Usage.jsx'
import Integrations from '../pages/Integrations.jsx'
import UserDetail from '../pages/UserDetail.jsx'

const NAV = [
  { group: 'Overview', items: [
    { key: 'overview', label: 'Overview', icon: 'grid', perm: 'view_analytics' },
  ] },
  { group: 'Accounts', items: [
    { key: 'users', label: 'People', icon: 'users', perm: 'view_users' },
    { key: 'companies', label: 'Companies', icon: 'briefcase', perm: 'view_users' },
    { key: 'workspaces', label: 'Workspaces', icon: 'building', perm: 'view_users' },
  ] },
  { group: 'Monetize', items: [
    { key: 'plans', label: 'Plans & catalog', icon: 'layers', perm: 'view_billing' },
    { key: 'usage', label: 'Usage & quotas', icon: 'gauge', perm: 'view_analytics' },
  ] },
  { group: 'Operate', items: [
    { key: 'integrations', label: 'Integration health', icon: 'plug', perm: 'view_analytics' },
    { key: 'system', label: 'System health', icon: 'activity', perm: 'view_analytics' },
  ] },
  { group: 'Govern', items: [
    { key: 'access', label: 'Admins & roles', icon: 'shield', perm: 'view_users' },
    { key: 'codes', label: 'Access codes', icon: 'key', perm: 'manage_access_codes' },
    { key: 'audit', label: 'Audit log', icon: 'history', perm: 'view_audit' },
    { key: 'announce', label: 'Announcements', icon: 'megaphone', perm: 'view_users' },
    { key: 'email', label: 'Broadcast email', icon: 'mail', perm: 'broadcast' },
    { key: 'settings', label: 'Settings', icon: 'sliders', perm: null },
  ] },
]

const PAGES = {
  overview: Overview, users: Users, companies: Companies, workspaces: Workspaces,
  usage: Usage, integrations: Integrations, system: System, plans: Plans,
  access: Access, codes: Codes, audit: Audit, announce: Announcements, email: Email,
  settings: Settings,
}
const TITLES = {
  overview: 'Overview', users: 'People', companies: 'Companies', workspaces: 'Workspaces',
  usage: 'Usage & quotas', 'user-detail': 'Account', integrations: 'Integration health',
  system: 'System health', plans: 'Plans & catalog', access: 'Admins & roles', codes: 'Access codes',
  audit: 'Audit log', announce: 'Announcements', email: 'Broadcast email',
  settings: 'Settings',
}

export default function Shell({ admin, meta, onReload }) {
  const toast = useToast()
  const [theme, setTheme] = useState(() => document.documentElement.getAttribute('data-theme') || 'light')
  const [command, setCommand] = useState('')
  const [commandOpen, setCommandOpen] = useState(false)
  const [navOpen, setNavOpen] = useState(false)   // mobile off-canvas drawer
  const [results, setResults] = useState({ users: [], companies: [] })  // global ⌘K search
  const [searching, setSearching] = useState(false)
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
  // lock body scroll while the mobile nav drawer is open
  useEffect(() => {
    document.body.style.overflow = navOpen ? 'hidden' : ''
    return () => { document.body.style.overflow = '' }
  }, [navOpen])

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
    setSection(PAGES[origin] ? origin : 'overview')
  }

  const navigate = (next, payload) => {
    setNavOpen(false)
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
      if (event.key === 'Escape') { setCommandOpen(false); setNavOpen(false) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Global ⌘K search — jump straight to any person or company across the platform (grounded in the
  // live users/companies APIs). Debounced; only when the console can view accounts.
  useEffect(() => {
    const term = command.trim()
    if (!commandOpen || term.length < 2 || !can('view_users')) {
      setResults({ users: [], companies: [] }); setSearching(false); return
    }
    let alive = true
    setSearching(true)
    const t = setTimeout(async () => {
      try {
        const [u, c] = await Promise.all([
          api.users({ q: term, page_size: 6 }).catch(() => ({ rows: [] })),
          api.companies({ q: term, page_size: 4 }).catch(() => ({ rows: [] })),
        ])
        if (alive) setResults({ users: u.rows || [], companies: c.rows || [] })
      } finally { if (alive) setSearching(false) }
    }, 220)
    return () => { alive = false; clearTimeout(t) }
  }, [command, commandOpen, can])

  const chooseCommand = (key) => {
    navigate(key)
    setCommand('')
    setCommandOpen(false)
  }
  const chooseUser = (id) => { navigate('user-detail', { id }); setCommand(''); setCommandOpen(false) }
  const chooseCompany = () => { navigate('companies'); setCommand(''); setCommandOpen(false) }

  const roleLabel = (meta.roles.find((r) => r.key === admin.admin_role) || {}).label || admin.admin_role

  return (
    <div className="shell">
      {navOpen && <div className="nav-scrim" onClick={() => setNavOpen(false)} />}
      <nav className={`side ${navOpen ? 'open' : ''}`}>
        <div className="side-brand">
          <div className="brand-mark"><Icon name="logo" size={19} /></div>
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
            <div className="av cell-id">{initials(admin.name, admin.email)}</div>
            <div className="who">
              <b className="truncate">{admin.name || admin.email}</b>
              <span className="truncate">{roleLabel}</span>
            </div>
            <button className="iconbtn" onClick={logout} title="Sign out"><Icon name="logout" size={16} /></button>
          </div>
        </div>
      </nav>

      <div className="main">
        <header className="topbar">
          <button className="iconbtn nav-toggle" onClick={() => setNavOpen((o) => !o)} aria-label="Open navigation">
            <Icon name="menu" size={19} />
          </button>
          <div className="crumbs">
            <span className="eyebrow">Vernais</span>
            <span className="sep">/</span>
            <span className="cur">{TITLES[section] || 'Control center'}</span>
          </div>
          <div className="command-wrap">
            <Icon name="search" size={14} />
            <input data-admin-command value={command} onFocus={() => setCommandOpen(true)}
              onChange={(event) => { setCommand(event.target.value); setCommandOpen(true) }}
              onBlur={() => setTimeout(() => setCommandOpen(false), 140)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter') return
                if (commandMatches[0]) chooseCommand(commandMatches[0].key)
                else if (results.users[0]) chooseUser(results.users[0].id)
              }}
              placeholder="Search people, companies, sections…" aria-label="Search the control center" />
            <kbd>⌘K</kbd>
            {commandOpen && <div className="command-menu">
              <div className="command-label">Sections</div>
              {commandMatches.length ? commandMatches.map((item) => <button key={item.key} onMouseDown={(event) => event.preventDefault()} onClick={() => chooseCommand(item.key)}>
                <Icon name={item.icon} size={15} /><span className="grow">{item.label}</span><small>{item.group}</small>
              </button>) : <div className="command-empty">No matching section</div>}
              {command.trim().length >= 2 && can('view_users') && <>
                <div className="command-label">People{searching ? ' · searching…' : ''}</div>
                {results.users.length ? results.users.map((u) => (
                  <button key={u.id} onMouseDown={(event) => event.preventDefault()} onClick={() => chooseUser(u.id)}>
                    <span className="av cell-id" style={{ width: 22, height: 22, fontSize: 10 }}>{initials(u.name, u.email)}</span>
                    <span className="grow truncate">{u.name}</span><small className="truncate">{u.email}</small>
                  </button>
                )) : (!searching && <div className="command-empty">No matching people</div>)}
                {results.companies.length > 0 && <>
                  <div className="command-label">Companies</div>
                  {results.companies.map((c) => (
                    <button key={c.id} onMouseDown={(event) => event.preventDefault()} onClick={chooseCompany}>
                      <Icon name="briefcase" size={15} /><span className="grow truncate">{c.display_name || c.domain}</span><small className="truncate">@{c.domain}</small>
                    </button>
                  ))}
                </>}
              </>}
            </div>}
          </div>
          <span className="badge badge--accent top-role" title="Your admin role">
            <Icon name="shield" size={11} />{roleLabel}
          </span>
          <button className="iconbtn" onClick={toggleTheme} title="Toggle theme">
            <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={17} />
          </button>
        </header>
        <main className="content">
          <Page admin={admin} meta={meta} can={can} toast={toast} onReload={onReload} onNavigate={navigate}
            userId={accountRoute?.id} onBack={goBackAccount}
            backLabel={accountTrail.length ? 'previous account' : (TITLES[accountRoute?.origin] || 'Overview')} />
        </main>
      </div>
    </div>
  )
}
