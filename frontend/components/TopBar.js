'use client';
// Breadcrumb bar for content/section pages. It renders the clickable navigation path and
// NOTHING else — the search field, quick-add menu, notifications bell and theme toggle were
// removed (each is still reachable: ⌘K, the section New buttons, the master-rail Inbox item,
// and Settings › Appearance respectively).
// Still mounted here: the ⌘K command palette and the New-initiative / New-report flow modals,
// so the keyboard shortcut and any programmatic flow keep working.
import { useEffect, useMemo, useState } from 'react';
import { Icon, Modal, Search, useToast } from '@/components/atmos-ui';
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
  onNavigate,
  onOpenEntity,
  hiddenSections = [],
}) {
  const toast = useToast();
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

  const rootLabel = NAV_LABELS[section] || cap(section);

  return (
    <header className="topbar">
      {/* NO UNIVERSAL BACK BUTTON. It was removed because its LABEL was the duplicate the crumb
          trail already showed: `previousLabel` comes from the nav-stack entry, and every entry is
          stamped with `NAV_LABELS[activeSection]` — which does not change while drilling
          initiatives-list -> initiative -> solution. So the bar read
          "[<-] Initiatives | Initiatives / <name> / Decide / IN-36-S1": the back button and the
          root crumb were the same word twice. The root crumb is the one that stays, because it is
          the clickable return path AND it names where you are; the browser's own Back still walks
          the same history this button walked. */}
      <div className="crumb">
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

      {/* LEFT SECTION SLOT — the mirror of `#atmos-topbar-slot` at the other end of the bar: a
          section can portal its OWN control in here, directly after the breadcrumb. Empty for every
          section that doesn't use it, and `.topbar__slot:empty` collapses, so the bar is
          byte-identical wherever nothing is portalled in. */}
      <div className="topbar__slot topbar__slot--left" id="atmos-topbar-left-slot" />

      {/* The "Back to X" button is GONE. It duplicated the breadcrumb it sat next to — the trail
          already names every ancestor and each one is clickable, which is strictly more capable
          (you can jump to ANY level, not just one step up). `shellNav.back` is still accepted by
          the store so no page has to change; it simply isn't rendered as a second control. */}

      {/* The bar carries the breadcrumb (left) and ONE search field (right) — nothing else. The
          quick-add, bell and theme toggle stay removed: each is reachable elsewhere (section New
          buttons · the master-rail Inbox item with its badge · Settings › Appearance).
          The field is a BUTTON, not an <input>: typing happens in the ⌘K palette it opens, so
          there is one search surface rather than two that could disagree. */}
      <div className="topbar__spacer" />

      {/* SECTION SLOT — the right end of the bar is lent to whatever section is on screen, so a
          section can put its OWN control up here (Initiatives portals its initiative-search field
          in). Deliberately not a global search: a bar-level field that searched everything would
          sit next to a list it does not filter, which is the confusing part. Empty = collapses. */}
      <div className="topbar__slot" id="atmos-topbar-slot" />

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
          <ChoiceRow icon="edit" title="Create an initiative" desc="Fill in the initiative yourself"
                     onClick={() => go('initiatives')} />
        </div>
      </Modal>

      {/* New report — choice modal */}
      <Modal open={flow === 'newreport'} onClose={() => setFlow(null)} eyebrow="NEW REPORT" title="What is this report about?">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <ChoiceRow icon="star" title="From an existing initiative" desc="Overview, tracking, or both"
                     onClick={() => { toast?.('Generating report…', { kind: 'accent' }); go('reports'); }} />
        </div>
      </Modal>
    </header>
  );
}
