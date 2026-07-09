'use client';
import { useState, useEffect, useCallback, useRef } from 'react';
import teamApi from '@/lib/teamApi';
import workspaceApi from '@/lib/workspaceApi';
import { confirmDialog } from '@/lib/notify';
import { Avatar as RealAvatar } from '@/lib/avatars';
import { openUserProfile } from '@/lib/userProfile';
import StatusDot from '@/components/StatusDot';
import {
  Button, IconButton, Chip, Select, Switch, Icon, Field, KPIs, PillFlag, Search,
  MergedList, EmptyState, Thinking, Tabs, Modal,
} from '@/components/atmos-ui';
import TeamSubnav from './TeamSubnav';
import MemberPermissions from '@/components/iam/MemberPermissions';
import '@/components/iam/permissions.css';
import './team.css';

const fmtDate = (iso) => {
  if (!iso) return '';
  const d = new Date(iso.includes('T') ? iso : iso.replace(' ', 'T'));
  if (isNaN(d)) return '';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
};

function Avatar({ name, email, avatar, size = 36, userId }) {
  // canonical DiceBear avatar (same as the rest of the app); CIRCULAR so the corner presence dot nests
  // cleanly on the edge (a dot on a rounded-square corner reads as detached / misaligned).
  const art = <RealAvatar id={avatar} seed={email || name} size={size} rounded={false} style={{ borderRadius: '50%' }} title={name || email} />;
  if (!userId) return art;   // an invited (not-yet-joined) email has no user → not clickable
  const open = (e) => { e.stopPropagation(); openUserProfile({ id: userId, name, email, avatar }); };
  // StatusDot positions ITSELF absolutely at the avatar's bottom-right (relative to this wrapper), so it
  // must NOT be wrapped in another absolute span (that double-positioning made it float off the corner).
  // `ring` matches the table-row surface (--over) so the presence badge reads as sitting ON the avatar.
  return (
    <span className="tm-avatar" style={{ position: 'relative', display: 'inline-flex', flex: 'none', cursor: 'pointer' }}
          role="button" tabIndex={0} title={name || email}
          onClick={open} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(e); } }}>
      {art}
      <StatusDot userId={userId} size={Math.max(8, Math.round(size * 0.3))} ring="var(--over)" />
    </span>
  );
}

function RoleBadge({ role, meta }) {
  const m = meta[role] || { label: role, color: 'var(--text-3)' };
  return <span className="role-pill">{m.label}</span>;
}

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

export default function TeamPage({ embedded = false, onUpgrade, can = () => true }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('members');
  const [permMember, setPermMember] = useState(null);   // { uid, name } for the per-user permission modal
  const [filter, setFilter] = useState('all');
  const [q, setQ] = useState('');
  const [busyUser, setBusyUser] = useState(null);
  const [copied, setCopied] = useState(false);
  const [savedRole, setSavedRole] = useState('');
  const [showInvite, setShowInvite] = useState(false); // consolidated invite modal
  // invite-by-email + seat config
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState('engineer');
  const [inviteSeat, setInviteSeat] = useState('chat');
  const [inviteBusy, setInviteBusy] = useState(false);
  const [inviteMsg, setInviteMsg] = useState('');
  const [inviteErr, setInviteErr] = useState(false);
  const [devInviteLink, setDevInviteLink] = useState('');
  const [seatBusy, setSeatBusy] = useState(null);
  // invite-LINK (code) saved config: role + seat for code-joiners
  const [codeRole, setCodeRole] = useState('engineer');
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
    setCodeRole(data.default_role || 'engineer');
    setCodeSeat(data.default_seat || 'chat');
  }, [data?.default_role, data?.default_seat]);

  const roleMeta = (data?.roles || []).reduce((acc, r) => { acc[r.key] = r; return acc; }, {});
  const isOwner = !!data?.is_owner;
  const canManageTeam = isOwner || can('team.manage');   // owner OR a role/user granted team.manage

  function focusInvite() {
    setTab('members');
    setShowInvite(true);
    requestAnimationFrame(() => { emailRef.current?.focus(); });
  }
  async function changeRole(userId, role) {
    setBusyUser(userId);
    try { setData(await teamApi.setMemberRole(userId, role)); }
    catch (e) { setError(e.message); }
    finally { setBusyUser(null); }
  }
  async function removeMember(userId, name) {
    if (!(await confirmDialog(`${name} will lose access to this workspace until invited again.`, { title: `Remove ${name}?`, confirmLabel: 'Remove', danger: true }))) return;
    setBusyUser(userId);
    try { setData(await teamApi.removeMember(userId)); }
    catch (e) { setError(e.message); }
    finally { setBusyUser(null); }
  }
  async function togglePerm(role, permKey, currentlyOn) {
    const enabled = new Set(data.matrix[role] || []);
    if (currentlyOn) enabled.delete(permKey); else enabled.add(permKey);
    const perms = {};
    (data.permissions || []).forEach((p) => { perms[p.key] = enabled.has(p.key); });
    try {
      setData(await teamApi.setRolePermissions(role, perms));
      setSavedRole(role); setTimeout(() => setSavedRole(''), 1400);
    } catch (e) { setError(e.message); }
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
      const payload = await teamApi.invite(email, inviteRole, inviteSeat);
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
      setData(await teamApi.setJoinDefault(codeSeat, codeRole));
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
    try { setData(await teamApi.setSeatType(userId, seat)); }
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
          <Thinking />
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
  const countByRole = members.reduce((acc, m) => { acc[m.role] = (acc[m.role] || 0) + 1; return acc; }, {});
  const roleCount = (data.roles || []).length;
  const pendingInvites = (data.invitations || []);
  const pendingCount = pendingInvites.length;
  const adminCount = countByRole['admin'] || 0;
  // Left-rail filters. NOTE: the backend supplies no department field on members —
  // only role-based filters have real backing data (Admins = role 'admin',
  // Engineering = role 'engineer'). Product/Design map to role keys that may not
  // exist in this workspace, so they will simply show 0 until backed by data.
  const railFilters = [
    { key: 'all', label: 'All members', icon: 'users', count: memberCount },
    { key: 'admins', label: 'Admins', icon: 'star', count: adminCount },
    { key: 'engineering', label: 'Engineering', icon: 'layers', count: countByRole['engineer'] || 0 },
    { key: 'product', label: 'Product', icon: 'flag', count: countByRole['product'] || countByRole['manager'] || 0 },
    { key: 'design', label: 'Design', icon: 'spark', count: countByRole['design'] || countByRole['designer'] || 0 },
    { key: 'pending', label: 'Pending invites', icon: 'mail', count: pendingCount },
  ];
  const railMatch = (m) => {
    switch (filter) {
      case 'admins': return m.role === 'admin';
      case 'engineering': return m.role === 'engineer';
      case 'product': return m.role === 'product' || m.role === 'manager';
      case 'design': return m.role === 'design' || m.role === 'designer';
      default: return true; // 'all' (and 'pending', which shows an invitations view, not members)
    }
  };
  // live-filter the roster by the active rail filter, then by name / email / role
  const needle = q.trim().toLowerCase();
  const shownMembers = members.filter((m) => {
    if (!railMatch(m)) return false;
    if (!needle) return true;
    return `${m.name || ''} ${m.email || ''} ${roleMeta[m.role]?.label || m.role || ''}`.toLowerCase().includes(needle);
  });
  // short human summary of a role's permissions (for the PERMISSION column)
  const permSummary = (roleKey) => {
    const enabled = (data.matrix?.[roleKey] || []);
    if (roleKey === 'owner') return 'Full access';
    if (!enabled.length) return 'View only';
    const labels = (data.permissions || []).filter((p) => enabled.includes(p.key)).map((p) => p.label);
    if (labels.length >= (data.permissions || []).length) return 'Full access';
    return `${labels.length} permission${labels.length === 1 ? '' : 's'}`;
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

  const roleOptions = (data.assignable_roles || []).map((rk) => ({ value: rk, label: roleMeta[rk]?.label || rk, dot: roleMeta[rk]?.color }));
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
    <div className="tm-head">
      <div>
        <div className="tm-head__eyebrow">WORKSPACE</div>
        <h1 className="tm-head__title">Team</h1>
        <div className="tm-head__sub">
          Manage who has access to <b>{wsName}</b> — roles, permissions, and what each person can do.
        </div>
      </div>
      {canInvite && !membersLocked && (
        <Button variant="accent" pill icon="link" onClick={focusInvite}>Invite member</Button>
      )}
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
      {/* STAT TILES */}
      <div className="tm-tiles">
        <div className="tm-tile">
          <div className="tm-tile__label">{memberCount === 1 ? 'Member' : 'Members'}</div>
          <div className="tm-tile__value">{memberCount}</div>
        </div>
        <div className="tm-tile tm-tile--accent">
          <div className="tm-tile__label">Admins</div>
          <div className="tm-tile__value">{adminCount}</div>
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
                  <Avatar email={inv.email} size={30} />
                  <span style={{ fontSize: 'var(--t-sm)' }}>{inv.email}</span>
                </div>
                <div className="row gap3" style={{ alignItems: 'center' }}>
                  <PillFlag>Pending</PillFlag>
                  <span className="faint mono" style={{ fontSize: 'var(--t-xs)' }}>{roleMeta[inv.role]?.label || inv.role} · {seatLabel(inv.seat_type)}</span>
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
          <div className="tm-table">
            {/* head */}
            <div className="tm-thead">
              <div className="tm-trow">
                <div className="tm-th">Member</div>
                <div className="tm-th">Role</div>
                <div className="tm-th tm-col--perm">Permission</div>
                <div className="tm-th">Status</div>
                <div className="tm-th tm-col--last">Last active</div>
                <div className="tm-th" aria-hidden="true" />
              </div>
            </div>
            {/* body */}
            <div className="tm-tbody">
              {shownMembers.map((m) => (
                <div className="tm-trow" key={m.user_id}>
                  {/* MEMBER */}
                  <div className="tm-member">
                    <Avatar name={m.name} email={m.email} avatar={m.avatar} userId={m.user_id} />
                    <div style={{ minWidth: 0 }}>
                      <div className="tm-member__name">
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.name || m.email}</span>
                        {m.is_me && <Chip mono accent>You</Chip>}
                      </div>
                      <div className="tm-member__email">{m.email}</div>
                    </div>
                  </div>
                  {/* ROLE */}
                  <div>
                    {canManageTeam && !m.is_owner ? (
                      <Select value={m.role} onChange={(v) => changeRole(m.user_id, v)} disabled={busyUser === m.user_id}
                        aria-label="Role" options={roleOptions} sm width="100%" />
                    ) : (
                      <span className="tm-role-chip">{roleMeta[m.role]?.label || m.role}</span>
                    )}
                  </div>
                  {/* PERMISSION */}
                  <div className="tm-perm tm-col--perm">
                    {canManageTeam && !m.is_owner ? (
                      <button type="button" className="link" style={{ fontWeight: 600 }}
                        onClick={() => setPermMember({ uid: m.user_id, name: m.name || m.email })}>
                        Manage permissions
                      </button>
                    ) : (
                      <span>{permSummary(m.role)}</span>
                    )}
                  </div>
                  {/* STATUS */}
                  <div className="tm-status">
                    <StatusDot userId={m.user_id} size={9} />
                    <span className="tm-status__label">{m.is_owner ? 'Owner' : (m.tag === 'created' ? 'Creator' : 'Active')}</span>
                  </div>
                  {/* LAST ACTIVE — no per-member last-active field in the data; fall back to join date */}
                  <div className="tm-last tm-col--last">
                    <span>{m.tag === 'created' ? 'Creator' : 'Joined'}</span>
                    <span className="tm-last__sub">{fmtDate(m.joined_at) || '—'}</span>
                  </div>
                  {/* trailing action / ⋯ */}
                  <div className="tm-actions">
                    {canManageTeam && !m.is_owner ? (
                      <IconButton variant="danger" size="sm" icon="trash" title="Remove from workspace"
                              disabled={busyUser === m.user_id} onClick={() => removeMember(m.user_id, m.name || m.email)} />
                    ) : (
                      <IconButton variant="ghost" size="sm" icon="dots" title="Member options" disabled />
                    )}
                  </div>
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
                <Avatar email={inv.email} size={32} />
                <div className="col" style={{ minWidth: 0 }}>
                  <span style={{ fontSize: 'var(--t-sm)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{inv.email}</span>
                  <span className="faint mono" style={{ fontSize: 'var(--t-2xs)' }}>{roleMeta[inv.role]?.label || inv.role} · {seatLabel(inv.seat_type)}</span>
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

  // ── Roles & permissions tab body ──
  const rolesBody = (
    <>
      <div className="block">
        <div className="block__head"><span className="eyebrow">The {roleCount === 5 ? 'five' : roleCount} roles</span></div>
        <div className="row gap3 wrap">
          {(data.roles || []).map((r) => (
            <div className="card card--pad col gap2" style={{ flex: '1 1 200px', minWidth: 180 }} key={r.key}>
              <div className="row gap2" style={{ alignItems: 'center' }}>
                <span className="dot" style={{ background: r.color || 'var(--text-3)' }} />
                <span className="strong" style={{ fontSize: 'var(--t-sm)' }}>{r.label}</span>
                <span className="faint mono" style={{ fontSize: 'var(--t-2xs)', marginLeft: 'auto' }}>{countByRole[r.key] || 0}</span>
              </div>
              <p className="faint" style={{ fontSize: 'var(--t-xs)', margin: 0 }}>{r.desc}</p>
            </div>
          ))}
        </div>
      </div>

      <div className="block">
        <div className="faint" style={{ fontSize: 'var(--t-sm)', marginBottom: 14 }}>
          {isOwner ? 'Toggle what each role can do. Changes apply to everyone with that role.' : 'What each role can do in this workspace. Only the owner can change these.'}
        </div>
        <div className="card" style={{ overflowX: 'auto' }}>
          <div style={{ display: 'grid', gridTemplateColumns: `minmax(180px,1fr) repeat(${(data.roles || []).length}, 120px)`, borderBottom: '1px solid var(--hairline)' }}>
            <div className="faint" style={{ fontSize: 'var(--t-2xs)', textTransform: 'uppercase', letterSpacing: '.06em', padding: '11px 14px' }}>Permission</div>
            {(data.roles || []).map((r) => (
              <div className="col gap1 center" style={{ padding: '11px 6px', position: 'relative' }} key={r.key}>
                <span className="dot" style={{ background: r.color || 'var(--text-3)' }} />
                <span style={{ fontSize: 'var(--t-2xs)' }}>{r.label}</span>
                {savedRole === r.key && <span className="faint" style={{ fontSize: 'var(--t-2xs)', color: 'var(--success)', position: 'absolute', top: 2, right: 4 }}>Saved</span>}
              </div>
            ))}
          </div>
          {groupPermissions(data.permissions).map((grp) => (
            <div key={grp.group}>
              <div className="eyebrow" style={{ padding: '10px 14px 4px' }}>{grp.group}</div>
              {grp.items.map((perm) => (
                <div style={{ display: 'grid', gridTemplateColumns: `minmax(180px,1fr) repeat(${(data.roles || []).length}, 120px)`, borderBottom: '1px solid var(--hairline)', alignItems: 'center' }} key={perm.key}>
                  <div style={{ fontSize: 'var(--t-sm)', padding: '9px 14px' }}>{perm.label}</div>
                  {(data.roles || []).map((r) => {
                    const on = (data.matrix[r.key] || []).includes(perm.key);
                    const locked = r.key === 'owner' || !isOwner;
                    return (
                      <div className="center" style={{ padding: '9px 6px' }} key={r.key}>
                        <button
                          type="button"
                          className="btn btn--icon btn--sm"
                          style={{
                            background: on ? 'var(--accent-weak)' : 'transparent',
                            borderColor: on ? 'var(--accent-line)' : 'var(--border)',
                            color: on ? 'var(--accent)' : 'var(--text-3)',
                            cursor: locked ? 'default' : 'pointer',
                            opacity: locked && !on ? 0.5 : 1,
                          }}
                          disabled={locked}
                          aria-pressed={on}
                          title={locked ? (r.key === 'owner' ? 'Owner always has full access' : 'Only the owner can change this') : (on ? 'Allowed — click to revoke' : 'Click to allow')}
                          onClick={() => !locked && togglePerm(r.key, perm.key, on)}
                        >
                          {on
                            ? <Icon name="check" size={14} />
                            : <span className="dot" />}
                        </button>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </>
  );

  // ── Consolidated invite modal — email · link · super invite ──
  const inviteModalNode = (canInvite && !membersLocked) ? (() => {
    const dirty = codeRole !== (data.default_role || 'engineer') || codeSeat !== (data.default_seat || 'chat');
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
                <Field label="Role" className="grow">
                  <Select value={inviteRole} onChange={setInviteRole} aria-label="Role" options={roleOptions} width="100%" />
                </Field>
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
                <Field label="New members join as">
                  <div className="row gap2" style={{ alignItems: 'center' }}>
                    <div className="grow">
                      <Select value={codeRole} onChange={setCodeRole} aria-label="Default role" options={roleOptions} width="100%" />
                    </div>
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
              <div className="status faint" style={{ fontSize: 'var(--t-xs)' }}>
                <Icon name={data.open_invite ? 'link' : (data.org_domain ? 'flag' : 'help')} size={14} />
                <span>
                  {data.open_invite
                    ? <>Super invite is <b>on</b> — anyone with any email address can join with this code.</>
                    : data.org_domain
                      ? <>Only people with an <b>@{data.org_domain}</b> email can join with this code.</>
                      : 'This code is restricted — invite teammates by email, or turn on Super invite to let anyone join.'}
                </span>
              </div>
            </section>
          )}
        </div>
      </Modal>
    );
  })() : null;

  const permModalNode = permMember ? (
    <MemberPermissions uid={permMember.uid} name={permMember.name} onClose={() => setPermMember(null)} />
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
      <div className="split" data-team style={{ minHeight: 'calc(var(--vh100) - 52px)', overflow: 'visible' }}>
        <TeamSubnav
          tab="members"
          onTab={setTab}
          memberCount={memberCount}
          roleCount={roleCount}
          filter={filter}
          onFilter={setFilter}
          railFilters={shownFilters}
          onClear={() => setFilter('all')}
          hideRoles
        />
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

function groupPermissions(perms) {
  const order = ['Administration', 'Work', 'Data'];
  const by = {};
  (perms || []).forEach((p) => { (by[p.group] = by[p.group] || []).push(p); });
  return order.filter((g) => by[g]).map((g) => ({ group: g, items: by[g] }))
    .concat(Object.keys(by).filter((g) => !order.includes(g)).map((g) => ({ group: g, items: by[g] })));
}
