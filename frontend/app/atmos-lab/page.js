'use client';
import React, { useRef, useState } from 'react';
import {
  AtmosProvider, AtmosRoot, useAtmos, Icon,
  Button, IconButton, Chip, SegmentedControl, Badge, StatusPill, PillFlag, Label, TaskChip,
  Field, Input, Textarea, Search, Switch, Checkbox,
  Avatar, AvatarStack, BrandLogo, FileBadge, Presence, Select,
  useMenu, useModal, useDrawer, useToast, useDatePicker, useFileViewer, Modal, PersonClickHandler, Tooltip,
  Gauge, Ring, Bars, Spark, Ladder, KPIs, Delta,
  Card, MergedList, DrailCard, DrailSection, ExpandableRow, AttachmentRow,
  EmptyState, Thinking, Spinner, Skeleton,
} from '../../components/atmos-ui';

// fake member resolver so clicking any avatar (they carry data-pname) opens the card
const resolveMember = ({ name }) =>
  name ? { name, title: 'Staff Engineer', role: 'Engineering', perm: 'Admin', tz: 'PST · UTC−8', last: '2h' } : null;

function Spec({ title, children }) {
  return (
    <div  >
      <div >{title}</div>
      <div  >{children}</div>
    </div>
  );
}

function LabBody() {
  const { density, setDensity, theme, setTheme } = useAtmos();
  const openModal = useModal();
  const openDrawer = useDrawer();
  const toast = useToast();
  const [modalOpen, setModalOpen] = useState(false);
  const [due, setDue] = useState('');
  const openDate = useDatePicker();
  const openFile = useFileViewer();
  const menuBtn = useRef(null);
  const [seg, setSeg] = useState('board');
  const [chips, setChips] = useState(['Checkout', 'v2.2.1']);
  const [txt, setTxt] = useState('');
  const [on, setOn] = useState(true);
  const [ck, setCk] = useState(true);
  const [owner, setOwner] = useState('grace');
  const [src, setSrc] = useState('');
  const [prio, setPrio] = useState('high');

  const openMenu = useMenu();

  // context menu — avatar ▸ brand ▸ dot ▸ icon visuals, danger + separators
  const openContext = (e) => openMenu(e.currentTarget, [
    { label: 'Assign to', icon: 'users', onClick: () => {} },
    { label: 'Grace Hopper', avatar: 'Grace Hopper', selected: true, onClick: () => {} },
    { label: 'Ada Lovelace', avatar: 'Ada Lovelace', onClick: () => {} },
    { sep: true },
    { label: 'Open in Jira', brand: 'jira', sub: 'AT-355', onClick: () => {} },
    { label: 'High priority', dot: 'var(--danger)', onClick: () => {} },
    { sep: true },
    { label: 'Delete', icon: 'trash', danger: true, onClick: () => {} },
  ]);

  // ≥6 options → auto search box
  const openSearch = (e) => openMenu(e.currentTarget,
    ['stripe', 'jira', 'github', 'sentry', 'notion', 'datadog', 'mixpanel', 'linear'].map((b) => ({ label: b, brand: b, onClick: () => {} })));

  // scored (people ranked best-match first for ticket assignment)
  const openScored = (e) => openMenu(e.currentTarget, [
    { label: 'Grace Hopper', avatar: 'Grace Hopper', score: 92, scoreBand: 'hi', onClick: () => {} },
    { label: 'Ada Lovelace', avatar: 'Ada Lovelace', score: 61, scoreBand: 'mid', onClick: () => {} },
    { label: 'Alan Turing', avatar: 'Alan Turing', score: 24, scoreBand: 'lo', onClick: () => {} },
  ]);

  // imperative modal — `+ / create` actions open a fill-in modal
  const openImperativeModal = () => {
    const h = openModal({
      eyebrow: 'NEW INITIATIVE',
      title: 'Create initiative',
      body: <p >Portaled to the overlay host at <code>&lt;body&gt;</code>, self-zoomed to density,
        sharp corners, centered on the true viewport. Esc or scrim closes.</p>,
      foot: (
        <>
          <Button onClick={() => h.close()}>Cancel</Button>
          <Button variant="accent" onClick={() => { h.close(); toast('Initiative created', { kind: 'success' }); }}>Create</Button>
        </>
      ),
    });
  };

  return (
    <AtmosRoot >
      <div >
        <div  >
          <div>
            <div >ATMOS-UI · LAB</div>
            <h1 >UNIT 1 — Foundation</h1>
            <p  >Scoped tokens · verbatim CSS · density · overlay host</p>
          </div>
          <div >
            <div >
              {[0.8, 0.9, 1].map((d) => (
                <button key={d}  onClick={() => setDensity(d)}>{Math.round(d * 100)}%</button>
              ))}
            </div>
            <button  onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} title="Toggle theme">
              <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={16} />
            </button>
          </div>
        </div>

        <Spec title="Button — box register (default) · pill · accent · ghost · danger · sizes">
          <Button>Box</Button>
          <Button variant="primary">Primary</Button>
          <Button variant="accent">Accent CTA</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="danger">Danger</Button>
          <Button variant="primary" pill>Pill</Button>
          <Button size="sm">Small</Button>
          <Button size="lg">Large</Button>
          <Button icon="upload">With icon</Button>
          <Button disabled>Disabled</Button>
        </Spec>

        <Spec title="IconButton — circular icon-only (30 · 26)">
          <IconButton icon="plus" />
          <IconButton icon="filter" variant="ghost" />
          <IconButton icon="dots" size="sm" />
          <IconButton icon="x" variant="ghost" size="sm" />
          <IconButton icon="check" variant="accent" />
        </Spec>

        <Spec title="Chip — filter/selectable tag (mono · active · accent · closable)">
          <Chip>Filter</Chip>
          <Chip mono>MONO-42</Chip>
          <Chip active>Active</Chip>
          <Chip accent>Accent</Chip>
          {chips.map((c) => (
            <Chip key={c} mono onClose={() => setChips((l) => l.filter((x) => x !== c))}>{c}</Chip>
          ))}
        </Spec>

        <Spec title="SegmentedControl — controlled view switch (+ box variant)">
          <SegmentedControl
            options={[{ value: 'board', label: 'Board' }, { value: 'list', label: 'List' }, { value: 'table', label: 'Table' }]}
            value={seg}
            onChange={setSeg}
          />
          <SegmentedControl
            box
            options={[{ value: 'board', label: 'Board', icon: 'grid' }, { value: 'list', label: 'List', icon: 'layers' }]}
            value={seg}
            onChange={setSeg}
          />
          <span  >→ {seg}</span>
        </Spec>

        <Spec title="Status markers — StatusPill · PillFlag · Label · TaskChip · Badge">
          <StatusPill>Neutral</StatusPill>
          <StatusPill tone="ok">Resolved</StatusPill>
          <StatusPill tone="off">Closed</StatusPill>
          <PillFlag dot="var(--success)">Live</PillFlag>
          <PillFlag accent dot="var(--accent)">Priority</PillFlag>
          <Label>LABEL</Label>
          <TaskChip color="steelblue">Engineering</TaskChip>
          <TaskChip color="seagreen">Design</TaskChip>
          <TaskChip color="indianred">Bug</TaskChip>
          <Badge>3</Badge>
          <Badge accent>9</Badge>
        </Spec>

        <Spec title="Type — instruments (mono) vs voice (Inter)">
          <span >EYEBROW LABEL</span>
          <span >ACCENT EYEBROW</span>
          <span >SIG-4120 · 14:02</span>
          <span >bracketed</span>
          <span >0.74</span>
        </Spec>

        <Spec title="Fields — Input · Textarea · Search · Switch · Checkbox (controlled, no native select)">
          <Field label="LABEL" >
            <Input value={txt} onChange={(e) => setTxt(e.target.value)} placeholder="Input…" />
          </Field>
          <Textarea value={txt} onChange={(e) => setTxt(e.target.value)} placeholder="Textarea…"  />
          <Search value={txt} onChange={(e) => setTxt(e.target.value)} />
          <Switch checked={on} onChange={setOn} />
          <Checkbox checked={ck} onChange={setCk} />
          <Checkbox checked={!ck} onChange={() => setCk((v) => !v)} />
        </Spec>

        <Spec title="Identity — Avatar (seeded, sizes) · AvatarStack · Presence">
          <Avatar name="Ada Lovelace" size="xs" />
          <Avatar name="Grace Hopper" size="sm" />
          <Avatar name="Katherine Johnson" />
          <Avatar name="Alan Turing" size="lg" />
          <Avatar name="Radia Perlman" size="xl" />
          <AvatarStack names={['Ada Lovelace', 'Grace Hopper', 'Alan Turing', 'Katherine Johnson']} />
          <span ><Presence status="online" /><Presence status="away" /><Presence status="dnd" /><Presence status="offline" /></span>
        </Spec>

        <Spec title="BrandLogo (favicon) · FileBadge (typed color)">
          <BrandLogo name="stripe" /><BrandLogo name="jira" /><BrandLogo name="github" /><BrandLogo name="sentry" /><BrandLogo name="notion" size={22} />
          <FileBadge ext="pdf" /><FileBadge ext="csv" /><FileBadge ext="doc" /><FileBadge ext="fig" /><FileBadge ext="json" />
        </Spec>

        <Spec title="Data viz — Gauge · Ring · Bars · Spark (interactive) · Ladder">
          <Gauge value={0.74} />
          <Gauge value={0.42} size={96} label="RISK" />
          <Ring value={0.66} />
          <Bars values={[3, 5, 2, 8, 6, 9, 4, 11]} highlight={3} />
          <Spark values={[12, 18, 9, 22, 16, 28, 20, 31]} w={120} h={34} interactive labels={['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun', 'Now']} format={(v) => v + ' events'} />
          <Ladder done={2} total={5} current />
        </Spec>

        <Spec title="KPIs — one hairline frame, border-left segments, ONE accent hero number">
          <KPIs
            
            items={[
              { label: 'Signals today', value: '1.2M', accent: true, sub: <Delta dir="up">▲ 18.4%</Delta> },
              { label: 'Connected integrations', value: '15 / 18', sub: <span>3 available to connect</span> },
              { label: 'Entities', value: '658' },
              { label: 'Topics', value: '33', sub: <Delta dir="down">▼ 2</Delta> },
            ]}
          />
        </Spec>

        <Spec title="MergedList (one box, hairline dividers) · ExpandableRow · AttachmentRow">
          <MergedList >
            <div  ><span >Promo validation</span><span >AT-355</span></div>
            <div  ><span >Checkout timeout</span><span >AT-361</span></div>
            <div  ><span >Cart abandon spike</span><span >AT-370</span></div>
          </MergedList>
          <ExpandableRow  src="🔧" title="v2.2.1 cart-fix commit" meta={<><span >github</span><span >·</span><span >2h ago</span></>}>
            <p>Revealed detail region — the chevron rotates on open.</p>
          </ExpandableRow>
          <div >
            <AttachmentRow file={{ name: 'checkout-incident.pdf', ext: 'pdf', size: '212 KB' }} tag="EVIDENCE" />
            <AttachmentRow file={{ name: 'signals.csv', ext: 'csv' }} tag="DATA" />
          </div>
        </Spec>

        <Spec title="DrailCard (rail) · States — EmptyState · Thinking · Spinner · Skeleton">
          <DrailCard boxed >
            <DrailSection>
              <div  >DETAILS</div>
              <div ><span >Confidence</span><span >0.74</span></div>
              <div ><span >Sources</span><span >4</span></div>
            </DrailSection>
          </DrailCard>
          <div ><EmptyState icon="inbox" title="Nothing yet">Connect a source to begin.</EmptyState></div>
          <Thinking />
          <Spinner />
          <div ><Skeleton width="70%" /><Skeleton /><Skeleton width="45%" /></div>
        </Spec>

        <Spec title="Select — the only dropdown (no native select); visual on trigger + in menu">
          <Select
            value={owner} onChange={setOwner} placeholder="Assignee"
            options={[
              { value: 'grace', label: 'Grace Hopper', avatar: 'Grace Hopper' },
              { value: 'ada', label: 'Ada Lovelace', avatar: 'Ada Lovelace' },
              { value: 'alan', label: 'Alan Turing', avatar: 'Alan Turing' },
            ]}
          />
          <Select
            value={src} onChange={setSrc} placeholder="Source" icon="plug"
            options={['stripe', 'jira', 'github', 'sentry', 'notion', 'datadog', 'mixpanel'].map((b) => ({ value: b, label: b, brand: b }))}
          />
          <Select
            sm value={prio} onChange={setPrio} placeholder="Priority"
            options={[
              { value: 'high', label: 'High', dot: 'var(--danger)' },
              { value: 'med', label: 'Medium', dot: 'var(--warn)' },
              { value: 'low', label: 'Low', dot: 'var(--text-3)' },
            ]}
          />
        </Spec>

        <Spec title="Menu — itemVisual (avatar▸brand▸dot▸icon) · auto-search ≥6 · scored · sharp corners">
          <Button ref={menuBtn} icon="dots" onClick={openContext}>Context menu</Button>
          <Button icon="filter" onClick={openSearch}>Search menu (8)</Button>
          <Button icon="users" onClick={openScored}>Scored (assign)</Button>
          <span ><i /><i /><i /></span>
        </Spec>

        <Spec title="Modal · Drawer · Toast — declarative + imperative">
          <Button variant="accent" icon="plus" onClick={() => setModalOpen(true)}>Modal (declarative)</Button>
          <Button icon="edit" onClick={openImperativeModal}>Modal (imperative)</Button>
          <Button icon="layers" onClick={() => openDrawer({ eyebrow: 'DETAILS', title: 'Signal SIG-4120', body: <p >Right slide-in drawer, body-mounted + self-zoomed, hairline border-left.</p> })}>Drawer</Button>
          <Button icon="bell" onClick={() => toast('Saved', { kind: 'success' })}>Toast success</Button>
          <Button icon="bell" onClick={() => toast('Something failed', { kind: 'danger' })}>Toast danger</Button>
          <Button icon="calendar" onClick={(e) => openDate(e.currentTarget, { value: due, onPick: (v) => setDue(v || '') })}>{due ? `Due ${due}` : 'Pick date'}</Button>
        </Spec>

        <Spec title="FileViewer (type-routed) · Tooltip">
          <Button icon="file" onClick={() => openFile({ name: 'checkout-incident.pdf', ext: 'pdf', size: '212 KB', by: 'Grace Hopper' })}>Open PDF</Button>
          <Button icon="grid" onClick={() => openFile({ name: 'signals.csv', ext: 'csv', size: '18 KB' })}>Open CSV</Button>
          <Button icon="db" onClick={() => openFile({ name: 'initiative.json', ext: 'json' })}>Open JSON</Button>
          <Button icon="eye" onClick={() => openFile({ name: 'mock.png', ext: 'png' })}>Open image</Button>
          <Tooltip label="Copy email"><IconButton icon="mail" variant="ghost" /></Tooltip>
          <Tooltip label="This is a tooltip"><Chip mono>hover me</Chip></Tooltip>
        </Spec>

        <Modal
          open={modalOpen}
          onClose={() => setModalOpen(false)}
          eyebrow="NEW INITIATIVE"
          title="Create initiative"
          footer={<><Button onClick={() => setModalOpen(false)}>Cancel</Button><Button variant="accent" onClick={() => { setModalOpen(false); toast('Initiative created', { kind: 'success' }); }}>Create</Button></>}
        >
          <p >A declarative <code>&lt;Modal open&gt;</code> controlled by React state — same host, zoom, and sharp corners as the imperative one.</p>
        </Modal>

        <div  />
        <p  >
          Everything above is raw atmosphor markup rendered through the scoped `.atmos-ui` CSS — proves the foundation.
          Later units replace these with real atmos-ui React components.
        </p>
      </div>
    </AtmosRoot>
  );
}

export default function AtmosLabPage() {
  return (
    <AtmosProvider>
      <PersonClickHandler resolveMember={resolveMember} />
      <LabBody />
    </AtmosProvider>
  );
}
