'use client';
// /atmos-lab/shell — verifies the AppShell frame (density, fixed-height, sidebar +
// subnav + topbar + scrolling main, active nav = neutral fill).
import React, { useState } from 'react';
import {
  AtmosProvider, AppShell, Sidebar, NavGroup, NavItem, Brand, Account,
  SubnavShell, SubnavGroup, SubItem, Button, IconButton, Search, Tabs, KPIs, Delta, Table,
} from '../../../components/atmos-ui';

const NAV = [
  { group: 'Workspace', items: [['home', 'Dashboard'], ['inbox', 'Inbox', 4], ['grid', 'Initiatives'], ['activity', 'Activity']] },
  { group: 'Build', items: [['plug', 'Integrations'], ['db', 'Data'], ['layers', 'Graph'], ['rocket', 'Launches']] },
  { group: 'Team', items: [['team', 'Team'], ['settings', 'Settings']] },
];

export default function ShellDemo() {
  const [active, setActive] = useState('Initiatives');
  const [tab, setTab] = useState('overview');
  return (
    <AtmosProvider>
      <AppShell
        route="initiatives"
        sidebar={
          <Sidebar
            brand={<Brand name="Atmos" />}
            account={<Account name="Grace Hopper" status="Active now" />}
          >
            {NAV.map((g) => (
              <NavGroup key={g.group} title={g.group}>
                {g.items.map(([icon, label, badge]) => (
                  <NavItem key={label} icon={icon} label={label} badge={badge} active={label === active} onClick={() => setActive(label)} />
                ))}
              </NavGroup>
            ))}
          </Sidebar>
        }
        subnav={
          <SubnavShell title="Initiatives" sub="42 OPEN" actions={<IconButton icon="plus" size="sm" />}>
            <SubnavGroup>Pinned</SubnavGroup>
            <SubItem icon="target" label="Promo-code failures" meta="IN-142" badge={3} badgeAccent active />
            <SubItem icon="flag" label="Checkout latency" meta="IN-138" badge={1} />
            <SubItem avatar="Ada Lovelace" label="Cart abandon spike" meta="IN-155" />
          </SubnavShell>
        }
        topbar={
          <>
            <Search placeholder="Search initiatives…" />
            <span className="topbar__spacer" style={{ flex: 1 }} />
            <Button icon="refresh" size="sm">Run AI Brain</Button>
            <Button variant="accent" icon="plus" size="sm">New</Button>
          </>
        }
      >
        <div style={{ padding: 'var(--s6)', display: 'flex', flexDirection: 'column', gap: 'var(--s5)' }}>
          <div>
            <div className="eyebrow eyebrow--accent">INITIATIVE · IN-142</div>
            <h1 style={{ marginTop: 6 }}>Promo-code failures at checkout</h1>
          </div>
          <Tabs value={tab} onChange={setTab} tabs={[{ value: 'overview', label: 'Overview' }, { value: 'signals', label: 'Signals', count: 42 }, { value: 'measure', label: 'Measure' }]} />
          <KPIs items={[
            { label: 'Confidence', value: '0.74', accent: true, sub: <Delta dir="up">▲</Delta> },
            { label: 'Signals', value: '42' },
            { label: 'Sources', value: '4' },
            { label: 'Hypotheses', value: '3' },
          ]} />
          <Table
            columns={[
              { key: 'id', label: 'ID', mono: true },
              { key: 'source', label: 'Source' },
              { key: 'metric', label: 'Metric', mono: true },
              { key: 'v', label: 'Value', mono: true, align: 'right' },
            ]}
            rows={[
              { id: 'SIG-4120', source: 'Stripe', metric: 'fail_rate', v: '4.9%' },
              { id: 'SIG-4121', source: 'Sentry', metric: 'p99_ms', v: '812' },
              { id: 'SIG-4122', source: 'Datadog', metric: 'retries', v: '134' },
            ]}
            rowKey="id"
          />
        </div>
      </AppShell>
    </AtmosProvider>
  );
}
