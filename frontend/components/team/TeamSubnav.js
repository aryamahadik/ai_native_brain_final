'use client';
// Team subnav — the contextual left filter rail (SubnavShell / SubnavGroup / SubItem),
// mapped exactly onto the atmos-react dummy's left-panel pattern and the app's own
// Data / Launches / My-tasks rails. Holds the section switch (Members / Roles &
// permissions) + every member filter, with live counts. Active = --fill-2 fill + ink
// (NOT orange, NO left marker) — the canonical `.subitem--active` look.
import { SubnavShell, SubnavGroup, SubItem, Icon } from '@/components/atmos-ui';

export default function TeamSubnav({
  tab,
  onTab,
  memberCount = 0,
  roleCount = 0,
  filter,
  onFilter,
  railFilters = [],
  onClear,
  hideRoles = false,
}) {
  const filtered = !!filter && filter !== 'all';
  return (
    <SubnavShell className="tm-nav" sub="WORKSPACE" title="Team">
      <SubnavGroup>Section</SubnavGroup>
      <SubItem
        icon="team"
        label="Members"
        badge={memberCount}
        badgeAccent={tab === 'members'}
        active={tab === 'members'}
        onClick={() => onTab('members')}
      />
      {!hideRoles && (
        <SubItem
          icon="settings"
          label="Roles & permissions"
          badge={roleCount}
          badgeAccent={tab === 'roles'}
          active={tab === 'roles'}
          onClick={() => onTab('roles')}
        />
      )}

      {tab === 'members' && (
        <>
          <div className="subnav__group row between" style={{ alignItems: 'center' }}>
            <span className="row gap1" style={{ alignItems: 'center' }}>
              <Icon name="filter" size={13} style={{ color: 'var(--text-3)', flex: 'none' }} />
              <span>Filters{filtered ? ' · 1 on' : ''}</span>
            </span>
            {filtered && (
              <button
                type="button"
                className="link"
                style={{ fontSize: 'var(--t-xs)', fontWeight: 600 }}
                onClick={onClear}
              >
                Clear all
              </button>
            )}
          </div>
          {railFilters.map((f) => (
            <SubItem
              key={f.key}
              icon={f.icon}
              label={f.label}
              badge={f.count}
              badgeAccent={filter === f.key}
              active={filter === f.key}
              onClick={() => onFilter(f.key)}
            />
          ))}
        </>
      )}
    </SubnavShell>
  );
}
