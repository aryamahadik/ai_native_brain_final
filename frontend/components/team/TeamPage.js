'use client';
import { useState, useEffect, useCallback, useRef } from 'react';
import teamApi from '@/lib/teamApi';
import workspaceApi from '@/lib/workspaceApi';
import { confirmDialog } from '@/lib/notify';
import UserAvatar from '@/components/UserAvatar';
import StatusDot from '@/components/StatusDot';
import {
  Button, IconButton, Chip, Select, Switch, Icon, Field, KPIs, PillFlag, Search,
  MergedList, EmptyState, Thinking, Tabs, Modal,
} from '@/components/atmos-ui';
import SectionFilter from '@/components/common/SectionFilter';
import MemberPermissions from '@/components/iam/MemberPermissions';
import '@/components/iam/permissions.css';
import './team.css';

const fmtDate = (iso) => {
  if (!iso) return '';
  const d = new Date(iso.includes('T') ? iso : iso.replace(' ', 'T'));
  if (isNaN(d)) return '';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
};

// Calm seat-budget meter — segmented pips for small plans, a slim bar for large,
// a chip for unlimited. Never an alarming full-width red strip (the old bug).
function SeatMeter({ used, limit }) {
  if (limit == null) {
    return <Chip mono accent><Icon name="bolt" size={12} /> Unlimited seats</Chip>;
  }
  const over = Math.max(0, used - limit);
  if (limit <= 12) {
    const pips = [];
    for (let i = 0; i < limit; i++) {
      pips.push(<span key={i} className="ladder__seg ladder__seg--done" />);
    }
    for (let i = 0; i < over; i++) {
      pips.push(<span key={`o${i}`} className="ladder__seg" style={{ background: 'var(--danger)' }} />);
    }
    return <div className="ladder" aria-hidden="true">{pips}</div>;
  }
  const pct = Math.min(100, Math.round((used / limit) * 100));
  return (
    <div className="bar" aria-hidden="true" style={{ width: 140 }}>
      <div className="bar__fill" style={{ width: `${pct}%` }} />
    </div>
  );
}

// `can` FAILS CLOSED (mirrors app/page.js: "ONE gate threaded into every section; never fail open").
// It decides read-only vs manage, so a call site that forgets to pass it must degrade to the safe
// read-only roster, never to management controls. The owner is unaffected — `isOwner` is server-derived.
export default function TeamPage({ embedded = false, onUpgrade, can = () => false }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('members');
  const [permMember, setPermMember] = useState(null);   // { uid, name } for the per-user permission modal
  const [filter, setFilter] = useState('all');
  const [q, setQ] = useState('');
  const [busyUser, setBusyUser] = useState(null);
  const [copied, setCopied] = useState(false);
  const [showInvite, setShowInvite] = useState(false); // consolidated invite modal
  // invite-by-email + seat config
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteSeat, setInviteSeat] = useState('chat');
  const [inviteBusy, setInviteBusy] = useState(false);
  const [inviteMsg, setInviteMsg] = useState('');
  const [inviteErr, setInviteErr] = useState(false);
  const [devInviteLink, setDevInviteLink] = useState('');
  const [seatBusy, setSeatBusy] = useState(null);
  // invite-LINK (code) saved config: seat for code-joiners (permissions default to basic; the owner
  // then tailors each person from the Team list)
  const [codeSeat, setCodeSeat] = useState('chat');
  const [codeBusy, setCodeBusy] = useState(false);
  const [codeSaved, setCodeSaved] = useState(false);
  const emailRef = useRef(null);

  const load = useCallback(async () => {
    setError('');
    try { setData(await teamApi.get()); }
    catch (e) { setError(e.message || 'Could not load the team.'); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);
  // Mirror the saved invite-link defaults into the editable form whenever they change (load / save).
  useEffect(() => {
    if (!data) return;
    setCodeSeat(data.default_seat || 'chat');
  }, [data?.default_seat]);

  const isOwner = !!data?.is_owner;
  const canManageTeam = isOwner || can('team.manage');   // owner OR a member granted team.manage
  // A plain VIEWER holds `team.view_members` and nothing else: they read the same roster in the same
  // table, but act on nothing — and see only the roster. Every management surface (stat tiles, plan +
  // seat budget, invites, the per-row seat / permissions / remove controls) is hidden, not disabled.
  const readOnly = !canManageTeam;

  function focusInvite() {
    setTab('members');
    setShowInvite(true);
    requestAnimationFrame(() => { emailRef.current?.focus(); });
  }
  async function removeMember(userId, name) {
    if (!(await confirmDialog(`${name} will lose access to this workspace until invited again.`, { title: `Remove ${name}?`, confirmLabel: 'Remove', danger: true }))) return;
    setBusyUser(userId);
    try { setData(await teamApi.removeMember(userId)); }
    catch (e) { setError(e.message); }
    finally { setBusyUser(null); }
  }
  function copyInvite() {
    try { navigator.clipboard.writeText(data.invite_code); setCopied(true); setTimeout(() => setCopied(false), 1600); } catch { /* ignore */ }
  }
  async function sendInvite(e) {
    e?.preventDefault?.();
    const email = inviteEmail.trim();
    if (!email) return;
    setInviteBusy(true); setInviteMsg(''); setInviteErr(false); setDevInviteLink('');
    try {
      const payload = await teamApi.invite(email, '', inviteSeat);
      setData(payload);
      setInviteMsg(`Invitation sent to ${payload.invited_email || email}.`);
      if (payload.dev_invite_link) setDevInviteLink(payload.dev_invite_link);
      setInviteEmail('');
    } catch (err) { setInviteMsg(err.message || 'Could not send the invitation.'); setInviteErr(true); }
    finally { setInviteBusy(false); }
  }
  async function revokeInvite(id) {
    try { setData(await teamApi.revokeInvite(id)); } catch (err) { setError(err.message); }
  }
  async function saveJoinDefaults() {
    setCodeBusy(true);
    try {
      setData(await teamApi.setJoinDefault(codeSeat, ''));
      setCodeSaved(true); setTimeout(() => setCodeSaved(false), 2000);
    } catch (err) { setError(err.message); }
    finally { setCodeBusy(false); }
  }
  async function regenerateCode() {
    if (!data?.workspace?.id) return;
    if (!(await confirmDialog('The current code will stop working for anyone who hasn’t joined yet.', { title: 'Generate a new invite code?', confirmLabel: 'Regenerate', danger: false }))) return;
    setCodeBusy(true);
    try { await workspaceApi.regenerateInvite(data.workspace.id); setData(await teamApi.get()); }
    catch (err) { setError(err.message); }
    finally { setCodeBusy(false); }
  }
  async function toggleOpenInvite(on) {
    setCodeBusy(true);
    try { setData(await teamApi.setOpenInvite(on)); }
    catch (err) { setError(err.message); }
    finally { setCodeBusy(false); }
  }
  async function changeSeat(userId, seat) {
    setSeatBusy(userId);
    try {
      setData(await teamApi.setSeatType(userId, seat));
      // seat is the AI ceiling — a seat change alters effective AI perms; refresh the gate if it's the caller
      if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('atmos:iam-changed'));
    }
    catch (err) { setError(err.message); }
    finally { setSeatBusy(null); }
  }
  function upgrade() {
    if (typeof onUpgrade === 'function') onUpgrade();
    else { try { window.dispatchEvent(new CustomEvent('atmos:navigate', { detail: 'billing' })); } catch { /* ignore */ } }
  }
  const seatLabel = (st) => (st === 'power' ? 'Power seat' : 'Max seat');

  const pageCls = `atmos-ui tm-page${embedded ? ' tm-page--embed' : ''}`;

  if (loading) {
    return (
      <div className={pageCls}>
        <div className="view__pad view__pad--wide">
          <div className="tm-loading"><Thinking /><span>Loading team…</span></div>
        </div>
      </div>
    );
  }
  if (error && !data) {
    return (
      <div className={pageCls}>
        <div className="view__pad view__pad--wide">
          <EmptyState icon="team" title="Couldn&rsquo;t load the team">{error}</EmptyState>
        </div>
      </div>
    );
  }
  if (!data) return null;

  const members = data.members || [];
  const memberCount = members.length;
  const pendingInvites = (data.invitations || []);
  const pendingCount = pendingInvites.length;
  const maxCount = members.filter((m) => (m.seat_type || 'chat') !== 'power').length;
  const powerCount = members.filter((m) => (m.seat_type || 'chat') === 'power').length;
  // Left-rail filters — by SEAT (Max/Power) + pending invites. No roles.
  /* `count` was MISSING here, and shownFilters below drops anything with `count > 0` false —
     so Max/Power/Pending were only ever visible while already selected. Every number was
     already computed above; wiring them makes the filter list complete. */
  const railFilters = [
    { key: 'all', label: 'All members', icon: 'users', count: memberCount },
    { key: 'max', label: 'Max seat', icon: 'spark', count: maxCount },
    { key: 'power', label: 'Power seat', icon: 'layers', count: powerCount },
    { key: 'pending', label: 'Pending invites', icon: 'mail', count: pendingCount },
  ];
  const railMatch = (m) => {
    switch (filter) {
      case 'max': return (m.seat_type || 'chat') !== 'power';
      case 'power': return (m.seat_type || 'chat') === 'power';
      default: return true; // 'all' (and 'pending', which shows an invitations view, not members)
    }
  };
  // live-filter the roster by the active rail filter, then by name / email
  const needle = q.trim().toLowerCase();
  const shownMembers = members.filter((m) => {
    if (!railMatch(m)) return false;
    if (!needle) return true;
    return `${m.name || ''} ${m.email || ''}`.toLowerCase().includes(needle);
  });
  // short human summary of a member's assigned permissions (for the PERMISSIONS column)
  const permSummary = (m) => {
    if (m.is_owner) return 'Full access';
    const n = m.perm_count ?? 0, total = m.total_perms ?? 0;
    if (n <= 0) return 'No access';
    if (total && n >= total) return 'Full access';
    return `${n} permission${n === 1 ? '' : 's'}`;
  };
  const seatTypes = data.seat_types || [{ key: 'chat', label: 'Max seat' }, { key: 'power', label: 'Power seat' }];
  const wsName = data.workspace?.name || 'This workspace';

  // seat budget
  const seatUsed = data.seats?.used ?? memberCount;
  const seatLimit = data.seats?.limit;
  const atCapacity = seatLimit != null && seatUsed >= seatLimit;
  const canInvite = !!data.can_manage_members && can('team.manage');
  const membersLocked = data.plan_allows_members === false; // single-seat plan → invite gated
  const seatStat = seatLimit == null ? '∞' : `${seatUsed}/${seatLimit}`;

  const seatOptions = seatTypes.map((s) => ({ value: s.key, label: s.label }));

  // segmented seat-usage bar cells (for the plan card)
  const segCells = (seatLimit != null && seatLimit <= 20)
    ? Array.from({ length: Math.max(seatLimit, seatUsed) }, (_, i) => (i < Math.min(seatUsed, seatLimit) ? 'used' : (i < seatUsed ? 'over' : 'free')))
    : null;

  // Only surface a filter row when it has members (or is the active pick) — 'All members'
  // is always shown. Mirrors DataSubnav, which hides empty facets rather than parking dead "0" rows.
  const shownFilters = railFilters.filter((f) => f.key === 'all' || f.count > 0 || filter === f.key);

  const errorCard = error ? (
    <div className="card card--danger card--pad" style={{ marginBottom: 16, fontSize: 'var(--t-sm)' }}>{error}</div>
  ) : null;

  // ── Section header (main column) — shown standalone; the Settings embed provides its own PaneHeader ──
  const tmHead = !embedded ? (
    <div className="phead">
      <div className="phead__title">
        <div className="eyebrow">WORKSPACE</div>
        {/* The title stays "Team" for everyone — it must agree with the nav item, the breadcrumb and
            the subnav rail head. Only the strapline adapts: a viewer manages nothing. */}
        <h1>Team</h1>
        <div className="phead__sub">
          {readOnly
            ? <>Everyone with access to <b>{wsName}</b>.</>
            : <>Manage who has access to <b>{wsName}</b> — roles, permissions, and what each person can do.</>}
        </div>
      </div>
      {/* Filter + Invite, same anatomy and the same STANDARD outlined button register as
          Initiatives — the accent-filled pill made Invite shout over the whole page. The
          "Section / Filters" left rail was removed; its seat filters are the dropdown row. */}
      <div className="row gap2">
        <SectionFilter
          ariaLabel="Filter members"
          rows={[{ key: 'seat', label: 'Members', value: filter,
            onChange: setFilter,
            options: shownFilters.map((f) => ({ value: f.key, label: f.label, count: f.count })) }]}
          onReset={() => { setFilter('all'); setQ(''); }}
        />
        {canInvite && !membersLocked && (
          <Button icon="link" onClick={focusInvite}>Invite member</Button>
        )}
      </div>
    </div>
  ) : null;

  // ── Embedded department filter (horizontal chips) — standalone puts these in the left rail ──
  const chipBar = (
    <div className="tm-chipbar">
      {shownFilters.map((f) => (
        <button
          key={f.key}
          type="button"
          className={`tm-chip${filter === f.key ? ' is-active' : ''}`}
          onClick={() => setFilter(f.key)}
        >
          <Icon name={f.icon} size={13} />
          <span>{f.label}</span>
          <span className="tm-chip__count">{f.count}</span>
        </button>
      ))}
    </div>
  );

  // ── Members tab body (tiles · plan · pending · roster) — shared by standalone + embedded ──
  const membersBody = (
    <>
      {/* STAT TILES — seat/invite counts are management info; a viewer gets the roster only. */}
      {!readOnly && (
        <div className="tm-tiles">
          <div className="tm-tile">
            <div className="tm-tile__label">{memberCount === 1 ? 'Member' : 'Members'}</div>
            <div className="tm-tile__value">{memberCount}</div>
          </div>
          <div className="tm-tile tm-tile--accent">
            <div className="tm-tile__label">Max seats</div>
            <div className="tm-tile__value">{maxCount}</div>
          </div>
          <div className="tm-tile">
            <div className="tm-tile__label">Pending invites</div>
            <div className="tm-tile__value">{pendingCount}</div>
          </div>
          <div className="tm-tile">
            <div className="tm-tile__label">Seats used</div>
            <div className="tm-tile__value">{seatStat}</div>
          </div>
        </div>
      )}

      {/* PLAN card with segmented seat-usage bar */}
      {(data.plan || data.seats) && (
        <div className="tm-plan">
          <div>
            <div className="tm-plan__name">
              {data.plan?.name || 'Workspace plan'}
              {membersLocked && <Chip mono>Single seat</Chip>}
            </div>
            <div className="tm-plan__desc">
              {seatLimit == null
                ? 'Unlimited seats'
                : `${seatLimit} ${seatLimit === 1 ? 'seat' : 'seats'} · `}
              {seatTypes.find((s) => s.key === 'chat')?.desc || 'Full AI chat + investigations'}
            </div>
          </div>
          <div className="tm-plan__right">
            {segCells ? (
              <div className="tm-segbar" aria-hidden="true">
                {segCells.map((k, i) => (
                  <span key={i} className={`tm-seg${k === 'used' ? ' is-used' : k === 'over' ? ' is-over' : ''}`} />
                ))}
              </div>
            ) : (
              <SeatMeter used={seatUsed} limit={seatLimit} />
            )}
            <div className="tm-plan__usage">
              {seatLimit == null
                ? <><b>{seatUsed}</b> used</>
                : <><b>{seatUsed} of {seatLimit}</b> {seatLimit === 1 ? 'seat' : 'seats'} used</>}
            </div>
            {(membersLocked || atCapacity) && (
              <Button variant="ghost" size="sm" iconRight="arrowR" onClick={upgrade}>
                {membersLocked ? 'Upgrade to add teammates' : 'Upgrade to add seats'}
              </Button>
            )}
          </div>
        </div>
      )}

      {/* Invite — gated upgrade panel on single-seat plans (invite modal is triggered by the header button) */}
      {canInvite && membersLocked && (
        <div className="block">
          <div className="block__head"><span className="eyebrow">Invite teammates</span></div>
          <div className="card card--pad row gap4" style={{ alignItems: 'center' }}>
            <div className="none" style={{ color: 'var(--accent)' }}><Icon name="flag" size={20} /></div>
            <div className="col gap1 grow">
              <div className="strong">Inviting teammates is a Growth feature</div>
              <div className="muted" style={{ fontSize: 'var(--t-sm)' }}>
                Your <b>{data.plan?.name || 'current'}</b> plan includes a single seat. Upgrade to Growth or higher to invite people into <b>{wsName}</b>.
              </div>
            </div>
            <Button variant="accent" pill icon="rocket" onClick={upgrade}>Upgrade plan</Button>
          </div>
        </div>
      )}

      {/* Pending invitations */}
      {canInvite && (data.invitations || []).length > 0 && (
        <div className="block">
          <div className="block__head row gap2" style={{ alignItems: 'center' }}>
            <span className="eyebrow">Pending invitations</span>
            <span className="faint mono" style={{ fontSize: 'var(--t-xs)' }}>{data.invitations.length}</span>
          </div>
          <MergedList>
            {data.invitations.map((inv) => (
              <div key={inv.id} className="row between" style={{ padding: '11px 14px', alignItems: 'center' }}>
                <div className="row gap3" style={{ alignItems: 'center' }}>
                  <UserAvatar user={{ email: inv.email }} size={30} rounded={false} avatarStyle={{ borderRadius: '50%' }} showStatus />
                  <span style={{ fontSize: 'var(--t-sm)' }}>{inv.email}</span>
                </div>
                <div className="row gap3" style={{ alignItems: 'center' }}>
                  <PillFlag>Pending</PillFlag>
                  <span className="faint mono" style={{ fontSize: 'var(--t-xs)' }}>{seatLabel(inv.seat_type)}</span>
                  <Button variant="ghost" size="sm" onClick={() => revokeInvite(inv.id)}>Revoke</Button>
                </div>
              </div>
            ))}
          </MergedList>
        </div>
      )}

      {/* Members roster — premium hairline table */}
      <div className="block">
        <div className="block__head row gap2" style={{ alignItems: 'center' }}>
          <span className="eyebrow">Members</span>
          <span className="faint mono" style={{ fontSize: 'var(--t-xs)' }}>{shownMembers.length}</span>
          {/* only in the embedded (Settings) context — standalone already has the header "Invite member" */}
          {embedded && canInvite && !membersLocked && (
            <Button variant="accent" pill size="sm" icon="plus" onClick={() => setShowInvite(true)} style={{ marginLeft: 'auto' }}>
              Invite member
            </Button>
          )}
        </div>

        {/* member SEARCH — bottom accent line, no box */}
        <div className="tm-search">
          <span className="tm-search__ico"><Icon name="search" size={15} /></span>
          <input
            type="text"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search members…"
            aria-label="Search members"
          />
        </div>

        {shownMembers.length === 0 ? (
          <div className="tm-empty">
            {needle
              ? <>No members match &ldquo;{q}&rdquo;.</>
              : 'No members in this group yet.'}
          </div>
        ) : (
          <div className={`tm-table${readOnly ? ' tm-table--ro' : ''}`}>
            {/* head */}
            <div className="tm-thead">
              <div className="tm-trow">
                <div className="tm-th">Member</div>
                <div className="tm-th">Seat</div>
                <div className="tm-th tm-col--perm">Permissions</div>
                <div className="tm-th">Status</div>
                <div className="tm-th tm-col--last">Last active</div>
                {/* the trailing action column doesn't exist for a viewer — no column of dead buttons */}
                {!readOnly && <div className="tm-th" aria-hidden="true" />}
              </div>
            </div>
            {/* body */}
            <div className="tm-tbody">
              {shownMembers.map((m) => (
                <div className="tm-trow" key={m.user_id}>
                  {/* MEMBER */}
                  <div className="tm-member">
                    <UserAvatar user={{ id: m.user_id, name: m.name, email: m.email, avatar: m.avatar }} size={36} rounded={false} avatarStyle={{ borderRadius: '50%' }} dotRing="var(--over)" showStatus />
                    <div style={{ minWidth: 0 }}>
                      <div className="tm-member__name">
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.name || m.email}</span>
                        {m.is_me && <Chip mono accent>You</Chip>}
                      </div>
                      <div className="tm-member__email">{m.email}</div>
                    </div>
                  </div>
                  {/* SEAT — Max (AI) vs Power (no AI); the billing ceiling. OWNER-only to change (billing). */}
                  <div>
                    {isOwner && !m.is_owner ? (
                      <Select value={m.seat_type || 'chat'} onChange={(v) => changeSeat(m.user_id, v)} disabled={seatBusy === m.user_id}
                        aria-label="Seat" options={seatOptions} sm width="100%" />
                    ) : (
                      <span className="tm-role-chip">{m.seat_type === 'power' ? 'Power seat' : 'Max seat'}</span>
                    )}
                  </div>
                  {/* PERMISSIONS — the owner assigns each person their exact set */}
                  <div className="tm-perm tm-col--perm">
                    {canManageTeam && !m.is_owner ? (
                      <button type="button" className="link" style={{ fontWeight: 600 }}
                        onClick={() => setPermMember({ uid: m.user_id, name: m.name || m.email })}>
                        {permSummary(m)} · Manage
                      </button>
                    ) : (
                      <span>{permSummary(m)}</span>
                    )}
                  </div>
                  {/* STATUS */}
                  <div className="tm-status">
                    {/* `inline` is REQUIRED here: a bare StatusDot is position:absolute (it's built to
                        pin to an avatar's corner), and .tm-status isn't positioned — so it escaped to
                        a distant ancestor and every row's dot stacked in the page's bottom-right. */}
                    <StatusDot userId={m.user_id} size={9} inline />
                    <span className="tm-status__label">{m.is_owner ? 'Owner' : (m.tag === 'created' ? 'Creator' : 'Active')}</span>
                  </div>
                  {/* LAST ACTIVE — no per-member last-active field in the data; fall back to join date */}
                  <div className="tm-last tm-col--last">
                    <span>{m.tag === 'created' ? 'Creator' : 'Joined'}</span>
                    <span className="tm-last__sub">{fmtDate(m.joined_at) || '—'}</span>
                  </div>
                  {/* trailing action / ⋯ */}
                  {!readOnly && (
                    <div className="tm-actions">
                      {canManageTeam && !m.is_owner ? (
                        <IconButton variant="danger" size="sm" icon="trash" title="Remove from workspace"
                                disabled={busyUser === m.user_id} onClick={() => removeMember(m.user_id, m.name || m.email)} />
                      ) : (
                        <IconButton variant="ghost" size="sm" icon="dots" title="Member options" disabled />
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
        {memberCount === 1 && (data.invitations || []).length === 0 && (
          <div className="faint" style={{ fontSize: 'var(--t-sm)', padding: '14px 4px' }}>
            You&rsquo;re the only one here yet{canInvite && !membersLocked ? ' — invite teammates by email above.' : '.'}
          </div>
        )}
      </div>
    </>
  );

  // ── Pending-invitations body — shown when the 'Pending invites' filter is active
  //    (mirrors the atmos-react reference, which swaps the roster for a dedicated invites view). ──
  const pendingBody = (
    <div className="block">
      <div className="block__head row gap2" style={{ alignItems: 'center' }}>
        <span className="eyebrow">Pending invitations</span>
        <span className="faint mono" style={{ fontSize: 'var(--t-xs)' }}>{pendingCount}</span>
        {canInvite && !membersLocked && (
          <Button variant="accent" pill size="sm" icon="plus" onClick={() => setShowInvite(true)} style={{ marginLeft: 'auto' }}>
            Invite member
          </Button>
        )}
      </div>
      {pendingCount === 0 ? (
        <div className="tm-empty">No pending invitations. Invite a teammate to see them here.</div>
      ) : (
        <MergedList>
          {pendingInvites.map((inv) => (
            <div key={inv.id} className="row between" style={{ padding: '12px 14px', alignItems: 'center' }}>
              <div className="row gap3" style={{ alignItems: 'center', minWidth: 0 }}>
                <UserAvatar user={{ email: inv.email }} size={32} rounded={false} avatarStyle={{ borderRadius: '50%' }} showStatus />
                <div className="col" style={{ minWidth: 0 }}>
                  <span style={{ fontSize: 'var(--t-sm)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{inv.email}</span>
                  <span className="faint mono" style={{ fontSize: 'var(--t-2xs)' }}>{seatLabel(inv.seat_type)}</span>
                </div>
              </div>
              <div className="row gap3" style={{ alignItems: 'center' }}>
                <PillFlag>Pending</PillFlag>
                {canInvite && <Button variant="ghost" size="sm" onClick={() => revokeInvite(inv.id)}>Revoke</Button>}
              </div>
            </div>
          ))}
        </MergedList>
      )}
    </div>
  );

  // The members tab shows either the roster or, when the 'Pending invites' filter is picked, the invites view.
  const membersTabBody = filter === 'pending' ? pendingBody : membersBody;

  // ── Consolidated invite modal — email · link · super invite ──
  const inviteModalNode = (canInvite && !membersLocked) ? (() => {
    const dirty = codeSeat !== (data.default_seat || 'chat');
    return (
      <Modal
        open={showInvite}
        onClose={() => setShowInvite(false)}
        eyebrow="TEAM"
        title="Invite members"
        width={560}
      >
        <div className="tm-invite">
          {/* ── Invite by email ── */}
          <section className="tm-invite__sec">
            <div className="tm-invite__sec-head">
              <span className="tm-invite__sec-ico"><Icon name="mail" size={15} /></span>
              <div className="col gap1">
                <div className="tm-invite__sec-title">Invite by email</div>
                <div className="tm-invite__sec-sub">Send a personal invitation straight to someone&rsquo;s inbox.</div>
              </div>
            </div>
            <form className="col gap3" onSubmit={sendInvite}>
              <Field label="Email address">
                <input ref={emailRef} className="input" type="email" required placeholder="teammate@company.com"
                       value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} />
              </Field>
              <div className="row gap3">
                <Field label="Seat" className="grow">
                  <Select value={inviteSeat} onChange={setInviteSeat} aria-label="Seat" options={seatOptions} width="100%" />
                </Field>
              </div>
              <div className="faint" style={{ fontSize: 'var(--t-xs)' }}>
                {seatTypes.find((s) => s.key === inviteSeat)?.desc || (inviteSeat === 'power' ? 'Data & dashboards, no AI chat.' : 'Full AI chat + investigations.')}
              </div>
              <div>
                <Button type="submit" variant="accent" pill icon="mail" disabled={inviteBusy || !inviteEmail.trim()}>
                  {inviteBusy ? 'Sending…' : 'Send invite'}
                </Button>
              </div>
              {inviteMsg && (
                <div className={inviteErr ? 'card card--danger card--pad' : 'faint'} style={{ fontSize: 'var(--t-xs)' }}>{inviteMsg}</div>
              )}
              {devInviteLink && (
                <div className="faint mono" style={{ fontSize: 'var(--t-2xs)' }}>Dev (no email configured): <a href={devInviteLink}>open invite link</a></div>
              )}
            </form>
          </section>

          {/* ── Share an invite link ── */}
          {data.invite_code && (
            <section className="tm-invite__sec">
              <div className="tm-invite__sec-head">
                <span className="tm-invite__sec-ico"><Icon name="link" size={15} /></span>
                <div className="col gap1">
                  <div className="tm-invite__sec-title">Share an invite link</div>
                  <div className="tm-invite__sec-sub">Set what new joiners get, then share the code below.</div>
                </div>
              </div>
              <div className="col gap3">
                <Field label="New members join with this seat">
                  <div className="row gap2" style={{ alignItems: 'center' }}>
                    <div className="grow">
                      <Select value={codeSeat} onChange={setCodeSeat} aria-label="Default seat" options={seatOptions} width="100%" />
                    </div>
                    <Button variant="accent" pill size="sm" disabled={!dirty || codeBusy} onClick={saveJoinDefaults}>
                      {codeBusy ? 'Saving…' : codeSaved ? 'Saved ✓' : 'Save'}
                    </Button>
                  </div>
                </Field>
                <div className="tm-invite__code">
                  <span className="faint" style={{ fontSize: 'var(--t-xs)' }}>Invite code</span>
                  <code className="mono strong" style={{ fontSize: 'var(--t-sm)' }}>{data.invite_code}</code>
                  <div className="grow" />
                  <Button variant="ghost" size="sm" icon={copied ? 'check' : 'copy'} onClick={copyInvite}>
                    {copied ? 'Copied' : 'Copy'}
                  </Button>
                  <Button variant="ghost" size="sm" icon="refresh" disabled={codeBusy} onClick={regenerateCode}>
                    Regenerate
                  </Button>
                </div>
              </div>
            </section>
          )}

          {/* ── Super invite ── */}
          {data.invite_code && (
            <section className="tm-invite__sec">
              <div className="tm-invite__sec-head">
                <span className="tm-invite__sec-ico"><Icon name="bolt" size={15} /></span>
                <div className="col gap1 grow">
                  <div className="tm-invite__sec-title">Super invite</div>
                  <div className="tm-invite__sec-sub">Let anyone with <b>any email</b> join with this code — overrides the domain / email-only restriction.</div>
                </div>
                <Switch checked={!!data.open_invite} disabled={codeBusy} onChange={toggleOpenInvite} title="Super invite" />
              </div>
              {!data.open_invite && (
                <div className="status faint" style={{ fontSize: 'var(--t-xs)' }}>
                  <Icon name={data.org_domain ? 'flag' : 'help'} size={14} />
                  <span>
                    {data.org_domain
                      ? <>Only people with an <b>@{data.org_domain}</b> email can join with this code.</>
                      : 'This code is restricted — invite teammates by email, or turn on Super invite to let anyone join.'}
                  </span>
                </div>
              )}
            </section>
          )}
        </div>
      </Modal>
    );
  })() : null;

  const permModalNode = permMember ? (
    <MemberPermissions uid={permMember.uid} name={permMember.name}
      onSaved={() => { load(); if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('atmos:iam-changed')); }}
      onClose={() => setPermMember(null)} />
  ) : null;

  // ── Embedded (Settings) — no shell rail; a compact horizontal filter + the shared bodies ──
  if (embedded) {
    return (
      <div className={pageCls}>
        {errorCard}
        {chipBar}{membersTabBody}
        {inviteModalNode}
        {permModalNode}
      </div>
    );
  }

  // ── Standalone — the canonical shell subnav left rail (Data / My-tasks pattern) ──
  return (
    <div className={pageCls}>
      <div className="split" data-team style={{ minHeight: 'calc(var(--vh100) - var(--topbar-h))', overflow: 'visible' }}>
        <div className="split__main">
          <div className="view__pad view__pad--wide">
            {tmHead}
            {errorCard}
            {membersTabBody}
          </div>
        </div>
      </div>
      {inviteModalNode}
      {permModalNode}
    </div>
  );
}
