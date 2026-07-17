'use client';
// Top navbar for content/section pages — faithful port of atmos-react's shell Topbar,
// wired to the REAL single-page shell state (props from app/page.js). Left: workspace →
// section breadcrumb. Center/right: a ⌘K command palette (jump to any section), a quick-add
// menu (New initiative / page / report, with the reference's "With AI / Without AI" choice
// modals), a notifications bell (→ inbox, accent dot when unread), and the theme toggle.
// Composes atmos-ui (Modal/Search/IconButton/useMenu/useToast) + the real .topbar/.crumb/
// .cmd/.subitem atmosphor classes. Density is intentionally omitted (the shell doesn't expose
// a zoom control here).
import { useEffect, useMemo, useRef, useState } from 'react';
import { IconButton, Icon, Modal, Search, useMenu, useToast } from '@/components/atmos-ui';
import { NAV_GROUPS, NAV_LABELS } from '@/components/MasterPanel';
import { searchAll } from '@/lib/searchApi';
import { useShellNav } from '@/lib/shellNav';

// section id → its nav icon (reuses the real, valid icon names)
const NAV_ICON = Object.fromEntries(NAV_GROUPS.flatMap((g) => g.items.map((it) => [it.id, it.icon])));

function cap(s) { return (s || '').charAt(0).toUpperCase() + (s || '').slice(1); }

// Reference ChoiceRow — a bordered option card used inside the new-initiative / new-report modals.
function ChoiceRow({ icon, title, desc, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{ display: 'flex', alignItems: 'center', gap: 12, width: '100%', textAlign: 'left', padding: '12px 14px', border: '1px solid var(--border)', borderRadius: 'var(--r)', background: 'var(--over)', cursor: 'pointer' }}
    >
      <span style={{ display: 'inline-flex', color: 'var(--accent)' }}><Icon name={icon} size={18} /></span>
      <span style={{ flex: 1 }}>
        <span style={{ display: 'block', fontWeight: 500, color: 'var(--text-strong)', fontSize: 'var(--t-sm)' }}>{title}</span>
        <span style={{ display: 'block', color: 'var(--text-2)', fontSize: 'var(--t-xs)' }}>{desc}</span>
      </span>
      <Icon name="arrowR" size={15} />
    </button>
  );
}

export default function TopBar({
  section = 'dashboard',
  workspaceName = 'Workspace',
  onNavigate,
  onOpenEntity,
  theme = 'dark',
  onToggleTheme,
  notifications = 0,
  hiddenSections = [],
}) {
  const openMenu = useMenu();
  const toast = useToast();
  const addRef = useRef(null);
  const [palette, setPalette] = useState(false);
  const [flow, setFlow] = useState(null); // 'newini' | 'newreport' | null
  const [q, setQ] = useState('');
  const [entityGroups, setEntityGroups] = useState([]); // live cross-entity hits from /api/search
  const [searching, setSearching] = useState(false);
  const shellNav = useShellNav(section);

  // ⌘K opens the command palette
  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette(true); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  // Only sections the caller can access — a hidden (no-permission) section must not be reachable via ⌘K.
  const items = useMemo(() => {
    const hidden = new Set(hiddenSections);
    return NAV_GROUPS.flatMap((g) => g.items)
      .filter((it) => !hidden.has(it.id))
      .map((it) => ({ id: it.id, label: it.label, icon: it.icon }));
  }, [hiddenSections]);

  // Debounced cross-entity backend search (initiatives/tasks/products/events/pages/team/data)
  useEffect(() => {
    const s = q.trim();
    if (s.length < 2) { setEntityGroups([]); setSearching(false); return; }
    setSearching(true);
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      const { groups } = await searchAll(s, { signal: ctrl.signal });
      setEntityGroups(groups || []);
      setSearching(false);
    }, 220);
    return () => { clearTimeout(t); ctrl.abort(); };
  }, [q]);

  // Client-only groups: nav sections + the (mock) Reports list
  const clientGroups = useMemo(() => {
    const s = q.trim().toLowerCase();
    const out = [];
    const secHits = (s ? items.filter((i) => i.label.toLowerCase().includes(s)) : items)
      .map((i) => ({ id: i.id, title: i.label, subtitle: 'Section', icon: i.icon, _section: i.id }));
    if (secHits.length) out.push({ entity: 'section', label: 'Go to', items: secHits.slice(0, s ? 6 : 100) });
    return out;
  }, [q, items]);

  // sections first, then reports, then all live entity groups
  const allGroups = useMemo(() => {
    const cg = clientGroups.slice();
    const sec = cg.filter((g) => g.entity === 'section');
    const rep = cg.filter((g) => g.entity === 'report');
    return [...sec, ...entityGroups, ...rep];
  }, [clientGroups, entityGroups]);

  const closePalette = () => { setPalette(false); setFlow(null); setQ(''); setEntityGroups([]); };
  const go = (id) => { closePalette(); onNavigate?.(id); };
  const openEntity = (group, item) => {
    closePalette();
    const sec = group.section || item._section;
    if (group.entity === 'section') { onNavigate?.(item.id); return; }
    if (onOpenEntity) onOpenEntity(sec, item.deep_link || { id: item.id }, item);
    else onNavigate?.(sec);
  };

  const openAdd = () => openMenu(addRef.current, [
    { label: 'New initiative', icon: 'star', onClick: () => setFlow('newini') },
    { label: 'New page', icon: 'file', onClick: () => go('pages') },
    { label: 'New report', icon: 'chart', onClick: () => setFlow('newreport') },
  ]);
  const rootLabel = NAV_LABELS[section] || cap(section);

  return (
    <header className="topbar">
      <div className="crumb">
        <button
          className="crumb__link"
          style={{ background: 'transparent', border: 0, padding: 0, cursor: 'pointer', font: 'inherit', color: 'inherit' }}
          onClick={() => go('dashboard')}
        >
          {workspaceName}
        </button>
        <Icon name="chevRight" size={14} />
        {shellNav.trail.length ? (
          <button
            type="button"
            className="crumb__link"
            style={{ background: 'transparent', border: 0, padding: 0, cursor: 'pointer', font: 'inherit', color: 'inherit' }}
            onClick={() => (shellNav.onRoot ? shellNav.onRoot() : go(section))}
          >
            {rootLabel}
          </button>
        ) : <b>{rootLabel}</b>}
        {shellNav.trail.map((item, index) => {
          const isCurrent = index === shellNav.trail.length - 1;
          return (
            <span key={`${item.label}-${index}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
              <Icon name="chevRight" size={14} />
              {isCurrent || typeof item.onClick !== 'function' ? (
                <b style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 260 }}>{item.label}</b>
              ) : (
                <button
                  type="button"
                  className="crumb__link"
                  style={{ background: 'transparent', border: 0, padding: 0, cursor: 'pointer', font: 'inherit', color: 'inherit', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 220 }}
                  onClick={item.onClick}
                >
                  {item.label}
                </button>
              )}
            </span>
          );
        })}
      </div>

      {shellNav.back && (
        <button
          type="button"
          className="btn btn--ghost topbar__back"
          onClick={shellNav.back.onClick}
          title={`Back to ${shellNav.back.label}`}
          style={{ marginLeft: 14, padding: '4px 8px', minHeight: 28, fontSize: 'var(--t-xs)', whiteSpace: 'nowrap' }}
        >
          <Icon name="chevLeft" size={13} /> <span className="topbar__back-label">Back to {shellNav.back.label}</span>
        </button>
      )}

      <div className="topbar__spacer" />

      <button className="cmd" onClick={() => setPalette(true)}>
        <Icon name="search" size={14} />
        <span>Search or jump to…</span>
        <kbd>⌘K</kbd>
      </button>

      <IconButton ref={addRef} variant="ghost" icon="plus" title="Quick add" aria-label="Quick add" onClick={openAdd} />

      <IconButton
        variant="ghost"
        icon="bell"
        title="Notifications"
        aria-label="Notifications"
        onClick={() => go('inbox')}
        style={{ position: 'relative' }}
      >
        {notifications > 0 && <span className="dot dot--accent" style={{ position: 'absolute', top: 5, right: 5 }} />}
      </IconButton>

      <IconButton
        variant="ghost"
        icon={theme === 'dark' ? 'sun' : 'moon'}
        title="Theme"
        aria-label="Toggle theme"
        onClick={() => onToggleTheme?.()}
      />

      {/* Command palette — search every entity (initiatives · tasks · products · events · pages · team · data · reports) or jump to a section */}
      <Modal open={palette} onClose={closePalette} width={660} eyebrow="SEARCH" title="Search or jump to…">
        <Search autoFocus placeholder="Search initiatives, tasks, pages, events, data…" value={q} onChange={(e) => setQ(e.target.value)} />
        <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 12, maxHeight: 'min(56vh, 520px)', overflow: 'auto' }}>
          {allGroups.map((group) => (
            <div key={group.entity + (group.section || '')}>
              <div className="eyebrow" style={{ padding: '4px 4px 2px', color: 'var(--text-3)' }}>{group.label}</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                {group.items.map((item) => (
                  <button
                    key={group.entity + ':' + item.id}
                    className="subitem"
                    style={{ width: '100%', textAlign: 'left' }}
                    onClick={() => openEntity(group, item)}
                  >
                    <span className="subitem__icon"><Icon name={item.icon || NAV_ICON[group.section || item._section] || 'search'} size={16} /></span>
                    <span className="subitem__main" style={{ minWidth: 0 }}>
                      <span className="subitem__t">{item.title}</span>
                      {item.subtitle ? <span className="subitem__sub" style={{ display: 'block', fontSize: 'var(--t-xs)', color: 'var(--text-3)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{item.subtitle}</span> : null}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ))}
          {q.trim().length >= 2 && !searching && allGroups.every((g) => !g.items.length) && (
            <div className="faint" style={{ padding: '10px 4px', fontSize: 'var(--t-sm)' }}>No matches</div>
          )}
          {searching && <div className="faint" style={{ padding: '8px 4px', fontSize: 'var(--t-xs)' }}>Searching…</div>}
        </div>
      </Modal>

      {/* New initiative — choice modal */}
      <Modal open={flow === 'newini'} onClose={() => setFlow(null)} eyebrow="NEW INITIATIVE" title="How do you want to start?">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <ChoiceRow icon="ai" title="With AI" desc="Vernais frames the problem with you in Chat"
                     onClick={() => { toast?.('Frame your initiative with Vernais', { kind: 'accent' }); go('chat'); }} />
          <ChoiceRow icon="edit" title="Without AI" desc="Fill in the initiative yourself"
                     onClick={() => go('initiatives')} />
        </div>
      </Modal>

      {/* New report — choice modal */}
      <Modal open={flow === 'newreport'} onClose={() => setFlow(null)} eyebrow="NEW REPORT" title="What is this report about?">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <ChoiceRow icon="star" title="From an existing initiative" desc="Overview, tracking, or both"
                     onClick={() => { toast?.('Generating report…', { kind: 'accent' }); go('reports'); }} />
          <ChoiceRow icon="ai" title="A new question" desc="Ask Vernais in Chat — no initiative needed"
                     onClick={() => { toast?.('Ask your question — Vernais will synthesize a cited report', { kind: 'accent' }); go('chat'); }} />
        </div>
      </Modal>
    </header>
  );
}
