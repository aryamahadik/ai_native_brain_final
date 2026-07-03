'use client';

/*
  InitiativeSidebar — the per-initiative left subnav, ported faithfully from the
  app2 `subnavDetail` design: an "INITIATIVE" eyebrow + name + back affordance,
  three grouped sections (Workspace · Workflow · Attachments) whose phase rows
  carry a done-check / current-dot progress indicator, and a conf + signals foot.

  Reskinned onto Atmosphor: SubnavShell/SubnavGroup/SubItem ('@/components/atmos-ui')
  drive the real .subnav / .subnav__* / .subitem* classes (active = --fill-2 + ink,
  no orange line). Logic/props unchanged.
*/
import { SubnavShell, SubnavGroup, SubItem, IconButton } from '@/components/atmos-ui';

// The five workflow phases, in order — used to derive each row's done/current state.
const STAGE_ORDER = ['Identify', 'Validate', 'Decide', 'Act', 'Measure'];

const SECTIONS = [
  { label: 'Workspace', items: [{ key: 'Overview', label: 'Overview', icon: 'home' }] },
  {
    label: 'Workflow',
    items: [
      { key: 'Identify', label: 'Identify', icon: 'target' },
      { key: 'Validate', label: 'Validate', icon: 'share' },
      { key: 'Decide', label: 'Decide', icon: 'spark' },
      { key: 'Act', label: 'Act', icon: 'rocket' },
      { key: 'Measure', label: 'Measure', icon: 'chart' },
    ],
  },
  { label: 'Attachments', items: [{ key: 'Files', label: 'Files', icon: 'file' }] },
];

export default function InitiativeSidebar({
  activeTab,
  onTabChange,
  onBack,
  initiativeName = 'Initiative',
  stageIdx = 0,
  conf = 0,
  signals = 0,
}) {
  const confReady = conf >= 0.7;

  return (
    <SubnavShell
      sub="INITIATIVE"
      title={initiativeName}
      actions={
        <IconButton
          variant="ghost"
          size="sm"
          icon="chevLeft"
          onClick={onBack}
          title="All initiatives"
          aria-label="All initiatives"
        />
      }
      foot={
        <div className="row between">
          <span className="mono faint" style={{ fontSize: 'var(--t-xs)' }}>
            <span
              className="dot"
              style={{ background: confReady ? 'var(--accent)' : 'var(--ink-4)', marginRight: 6 }}
            />
            conf {Number(conf || 0).toFixed(2)}
          </span>
          <span className="mono faint" style={{ fontSize: 'var(--t-xs)' }}>
            {Number(signals || 0).toLocaleString()} signals
          </span>
        </div>
      }
    >
      {SECTIONS.map((section) => (
        <div key={section.label}>
          <SubnavGroup>{section.label}</SubnavGroup>
          {section.items.map((item) => {
            const si = STAGE_ORDER.indexOf(item.key);
            const done = si > -1 && si < stageIdx;
            const current = si > -1 && si === stageIdx;
            return (
              <SubItem
                key={item.key}
                icon={item.icon}
                label={item.label}
                active={activeTab === item.key}
                badge={done ? '✓' : current ? '•' : null}
                badgeAccent={current}
                onClick={() => onTabChange(item.key)}
                role="button"
                tabIndex={0}
              />
            );
          })}
        </div>
      ))}
    </SubnavShell>
  );
}
