'use client';

/*
  InitiativeSidebar — the per-initiative left subnav, ported faithfully from the
  app2 `subnavDetail` design: an "INITIATIVE" eyebrow + name + back affordance,
  three grouped sections (Workspace · Workflow · Attachments) whose phase rows
  carry a done-check / current-dot progress indicator, and a conf + signals foot.
*/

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

const G = {
  home: <><path d="M4 11.5 12 5l8 6.5" /><path d="M6 10v9h12v-9" /></>,
  target: (
    <>
      <circle cx="12" cy="12" r="8" />
      <circle cx="12" cy="12" r="4" />
      <circle cx="12" cy="12" r=".6" fill="currentColor" stroke="none" />
    </>
  ),
  share: (
    <>
      <circle cx="6" cy="12" r="2.5" />
      <circle cx="17" cy="6" r="2.5" />
      <circle cx="17" cy="18" r="2.5" />
      <path d="M8.2 10.8 14.8 7.2M8.2 13.2l6.6 3.6" />
    </>
  ),
  spark: (
    <>
      <path d="M12 3v6M12 15v6M3 12h6M15 12h6" />
      <path d="M12 9a3 3 0 0 0 3 3 3 3 0 0 0-3 3 3 3 0 0 0-3-3 3 3 0 0 0 3-3z" />
    </>
  ),
  rocket: <path d="M5 15c-1 2-1 4-1 4s2 0 4-1m-3-3 3 3m-3-3c0-4 2-8 8-11 3 1 4 2 5 5-3 6-7 8-11 8m4-9a1.5 1.5 0 1 0 2 2 1.5 1.5 0 0 0-2-2z" />,
  chart: <><path d="M4 4v16h16" /><path d="M8 16v-4M12 16V9M16 16v-6" /></>,
  file: (
    <>
      <path d="M7 3h7l4 4v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" />
      <path d="M14 3v4h4" />
      <path d="M9 13h6M9 16h6" />
    </>
  ),
  check: <path d="m5 12 4.5 4.5L19 7" />,
  chevLeft: <path d="m15 6-6 6 6 6" />,
};

function Icon({ name, size = 16 }) {
  return (
    <></>
  );
}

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
    <aside >
      {/* header — INITIATIVE eyebrow · name · back */}
      <div >
        <div >
          <div >INITIATIVE</div>
          <div  title={initiativeName}>{initiativeName}</div>
        </div>
        <button  onClick={onBack} title="All initiatives" aria-label="All initiatives">
          <Icon name="chevLeft" size={15} />
        </button>
      </div>

      {/* nav — grouped phase rows with progress indicators */}
      <nav >
        {SECTIONS.map((section) => (
          <div key={section.label} >
            <div >{section.label}</div>
            {section.items.map((item) => {
              const si = STAGE_ORDER.indexOf(item.key);
              const done = si > -1 && si < stageIdx;
              const current = si > -1 && si === stageIdx;
              return (
                <button
                  key={item.key}
                  
                  onClick={() => onTabChange(item.key)}
                >
                  <span ><Icon name={item.icon} /></span>
                  <span >{item.label}</span>
                  {done ? (
                    <span  aria-hidden="true"><Icon name="check" size={12} /></span>
                  ) : current ? (
                    <span  title="Current phase" />
                  ) : null}
                </button>
              );
            })}
          </div>
        ))}
      </nav>

      {/* footer — conf · signals */}
      <div >
        <span >
          <span  />
          conf {Number(conf || 0).toFixed(2)}
        </span>
        <span >{Number(signals || 0).toLocaleString()} signals</span>
      </div>
    </aside>
  );
}
