'use client';
import { useState, useEffect, useCallback, useRef } from 'react';
import teamApi from '@/lib/teamApi';
import workspaceApi from '@/lib/workspaceApi';
import { confirmDialog, toast } from '@/lib/notify';
import UserAvatar from '@/components/UserAvatar';
import StatusDot from '@/components/StatusDot';
import {
  Button, IconButton, Chip, Select, Switch, Icon, Field, PillFlag,
  MergedList, EmptyState, Thinking, SegmentedControl, Modal,
} from '@/components/atmos-ui';
import SectionFilter, { TopBarSearch } from '@/components/common/SectionFilter';
import MemberPermissions from '@/components/iam/MemberPermissions';
import '@/components/iam/permissions.css';
import './team.css';

// Backend timestamps are UTC but carry no zone marker (auth.store.now_iso writes
// "2026-08-03T12:00:00"), and bare `new Date('2026-08-03T12:00:00')` is parsed as LOCAL time — which
// silently shifts every stamp by the viewer's offset. Harmless-ish on a join DATE; not harmless on a
// relative "last active", where it reads as hours in the future.
const parseTs = (iso) => {
  if (iso == null || iso === '') return null;
  if (typeof iso === 'number') return new Date(iso * 1000);
  let s = String(iso).trim().replace(' ', 'T');
  if (s.includes('T') && !/[zZ]$/.test(s) && !/[+-]\d\d:?\d\d$/.test(s)) s += 'Z';
  const d = new Date(s);
  return isNaN(d.getTime()) ? null : d;
};

const fmtDate = (iso) => {
  const d = parseTs(iso);
  if (!d) return '';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
};

const relTime = (iso) => {
  const d = parseTs(iso);
  if (!d) return '';
  const s = Math.floor((Date.now() - d.getTime()) / 1000);
  if (s < 45) return 'just now';                    // also covers small clock skew (negative s)
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const days = Math.floor(h / 24);
  if (days < 30) return `${days}d ago`;
  const mo = Math.floor(days / 30);
  return mo < 12 ? `${mo}mo ago` : `${Math.floor(mo / 12)}y ago`;
};

// `can` FAILS CLOSED (mirrors app/page.js: "ONE gate threaded into every section; never fail open").
// It decides read-only vs manage, so a call site that forgets to pass it must degrade to the safe
// read-only roster, never to management controls. The owner is unaffected — `isOwner` is server-derived.
export default function TeamPage({ embedded = false, onUpgrade, can = () => false }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [permMember, setPermMember] = useState(null);   // { uid, name } for the per-user permission modal
  const [filter, setFilter] = useState('all');
  const [q, setQ] = useState('');
  const [busyUser, setBusyUser] = useState(null);
  const [copied, setCopied] = useState(false);
  const [showInvite, setShowInvite] = useState(false); // consolidated invite modal
  // The invite dialog is ONE panel with two methods, never both at once — the old side-by-side
  // layout showed two half-forms with two seat pickers and two competing CTAs.
  const [inviteMode, setInviteMode] = useState('email'); // 'email' | 'code'
  // invite-by-email + seat config
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteSeat, setInviteSeat] = useState('chat');
  const [inviteBusy, setInviteBusy] = useState(false);
  const [inviteMsg, setInviteMsg] = useState('');
  const [inviteErr, setInviteErr] = useState(false);
  const [devInviteLink, setDevInviteLink] = useState('');
  const [seatBusy, setSeatBusy] = useState(null);
  // invite-CODE saved config: seat for code-joiners (permissions default to basic; the owner
  // then tailors each person from the Team list). One busy flag PER action — they used to share
  // one, so flipping Super invite made Save read "Saving…" and disabled Regenerate.
  const [codeSeat, setCodeSeat] = useState('chat');
  const [saveBusy, setSaveBusy] = useState(false);
  const [regenBusy, setRegenBusy] = useState(false);
  const [openBusy, setOpenBusy] = useState(false);
  const emailRef = useRef(null);

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setError('');
    try { setData(await teamApi.get()); }
    // A background refresh must not paint an error banner over a roster that is on screen and fine —
    // the visible rows simply age until the next tick lands.
    catch (e) { if (!quiet) setError(e.message || 'Could not load the team.'); }
    finally { if (!quiet) setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  // Keep "Last active" true while the page is open, and catch up the moment the tab is looked at
  // again. Paused while a per-row action is in flight so a refresh can't land mid-mutation.
  useEffect(() => {
    // …and while a dialog holds unsaved input, so a refresh can never rewrite what is under the cursor.
    if (busyUser || seatBusy || permMember || showInvite) return undefined;
    const tick = () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      load(true);
    };
    const id = setInterval(tick, 45000);
    // `visibilitychange` covers a tab switch; `focus` covers a second window already on screen, where
    // visibilitychange never fires — that is the case where a stale row is actually being looked at.
    const onWake = () => { if (document.visibilityState === 'visible') tick(); };
    document.addEventListener('visibilitychange', onWake);
    window.addEventListener('focus', onWake);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onWake);
      window.removeEventListener('focus', onWake);
    };
  }, [load, busyUser, seatBusy, permMember, showInvite]);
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

  function openInvite() {
    setInviteMode('email');
    setShowInvite(true);
    requestAnimationFrame(() => { emailRef.current?.focus(); });
  }
  // Closing must CLEAR the transient result state — otherwise re-opening the dialog still shows
  // the previous "Invitation sent to …" line (and its dev link) as if it had just happened.
  // The code seat rewinds to the SAVED value too, so an unsaved pick can't linger as a phantom.
  function closeInvite() {
    setShowInvite(false);
    setInviteMsg(''); setInviteErr(false); setDevInviteLink(''); setInviteEmail('');
    setCodeSeat(data?.default_seat || 'chat');
  }
  async function removeMember(userId, name) {
    if (!(await confirmDialog(`${name} will lose access to this workspace until invited again.`, { title: `Remove ${name}?`, confirmLabel: 'Remove', danger: true }))) return;
    setBusyUser(userId);
    try { setData(await teamApi.removeMember(userId)); }
    catch (e) { setError(e.message); }
    finally { setBusyUser(null); }
  }
  function copyInvite() {
    try {
      navigator.clipboard.writeText(data.invite_code);
      setCopied(true); setTimeout(() => setCopied(false), 1600);
      toast('Invite code copied');
    } catch { /* ignore */ }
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
    setSaveBusy(true);
    try {
      setData(await teamApi.setJoinDefault(codeSeat, ''));
      toast('Invite code settings saved');
    } catch (err) { setError(err.message); }
    finally { setSaveBusy(false); }
  }
  async function regenerateCode() {
    if (!data?.workspace?.id) return;
    if (!(await confirmDialog('The current code will stop working for anyone who hasn’t joined yet.', { title: 'Generate a new invite code?', confirmLabel: 'Regenerate', danger: false }))) return;
    setRegenBusy(true);
    try { await workspaceApi.regenerateInvite(data.workspace.id); setData(await teamApi.get()); toast('New invite code generated'); }
    catch (err) { setError(err.message); }
    finally { setRegenBusy(false); }
  }
  async function toggleOpenInvite(on) {
    setOpenBusy(true);
    try { setData(await teamApi.setOpenInvite(on)); }
    catch (err) { setError(err.message); }
    finally { setOpenBusy(false); }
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
    { key: 'max', label: 'Max seat', icon: 'star', count: maxCount },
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

  const seatOptions = seatTypes.map((s) => ({ value: s.key, label: s.label }));

  // segmented seat-usage bar cells (for the plan card)

  // Only surface a filter row when it has members (or is the active pick) — 'All members'
  // is always shown. Mirrors DataSubnav, which hides empty facets rather than parking dead "0" rows.
  // 'Pending invites' is ALWAYS offered: the filter dropdown is its only home (the stat tile and
  // the inline block are gone), so hiding it at 0 would make the invites view unreachable.
  const shownFilters = railFilters.filter((f) => f.key === 'all' || f.key === 'pending' || f.count > 0 || filter === f.key);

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
          {/* The plan + seat usage moved HERE as a quiet caption (2026-07-21). It used to be a
              full-width "Growth / 50 seats · Full AI chat + investigations" card that repeated the
              Seats-used tile and hung a divider under itself. (The "Everyone with access to …"
              strapline was removed 2026-07-22 — it said nothing the page title doesn't.) */}
          {!readOnly && (data.plan || data.seats) && (
            <span>
              <b className="strong">{data.plan?.name || 'Workspace plan'}</b>
              {' · '}
              {seatLimit == null
                ? <>{seatUsed} seats used</>
                : <>{seatUsed} of {seatLimit} {seatLimit === 1 ? 'seat' : 'seats'} used</>}
            </span>
          )}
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
        {atCapacity && !membersLocked && (
          <Button icon="arrowR" onClick={upgrade}>Upgrade to add seats</Button>
        )}
        {canInvite && !membersLocked && (
          <Button icon="mail" onClick={openInvite}>Invite member</Button>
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

  // ── Members tab body (plan gate · roster) — shared by standalone + embedded ──
  // (The STAT-TILES card — Members / Max seats / Pending invites / Seats used — was removed
  //  2026-07-22: the header caption already carries the seat usage, and pending invites live
  //  behind the header Filter dropdown.)
  const membersBody = (
    <>
      {/* (The PLAN card was removed — its plan name + seat usage are now the header caption,
          and its Upgrade action moved to the header action row where the other buttons live.) */}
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

      {/* (The inline "Pending invitations" block moved behind the header Filter dropdown —
          pick "Pending invites" there to see + revoke them. One home, not two.) */}

      {/* Members roster — premium hairline table */}
      <div className="block">
        {/* The "MEMBERS n" eyebrow + count was removed (2026-07-23, user request): it repeated the
            seat count already stated in the page caption ("Growth · 3 of 50 seats used") and the
            roster below it is self-evident. The row now exists ONLY to carry the embedded
            "Invite member" action — standalone has that button in the page header, so there it
            renders nothing at all (and with no head, `.block > .block__head`'s top rule goes too). */}
        {embedded && canInvite && !membersLocked && (
          <div className="block__head row gap2" style={{ alignItems: 'center', justifyContent: 'flex-end' }}>
            <Button variant="accent" pill size="sm" icon="plus" onClick={openInvite}>
              Invite member
            </Button>
          </div>
        )}

        {/* member SEARCH — standalone puts it in the breadcrumb bar (TopBarSearch, same as
            Reports/Storage/Initiatives); the Settings embed has no breadcrumb bar, so it keeps
            the inline bottom-accent-line input. */}
        {embedded && (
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
        )}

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
                <div className="tm-th tm-th--seat">Seat</div>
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
                  <div className="tm-seat">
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
                  {/* LAST ACTIVE — the real thing now (`last_active_at` = the latest of the app
                      heartbeat, an authenticated request, and their sign-in). Only when a member has
                      no recorded activity at all does this fall back to naming the join date, and
                      then it says so rather than labelling a join "last active". */}
                  <div className="tm-last tm-col--last">
                    {m.online ? (
                      <>
                        <span className="tm-last__live"><i aria-hidden="true" />Online now</span>
                        <span className="tm-last__sub">in the app</span>
                      </>
                    ) : m.last_active_at ? (
                      <>
                        <span>{relTime(m.last_active_at)}</span>
                        <span className="tm-last__sub">{fmtDate(m.last_active_at) || '—'}</span>
                      </>
                    ) : (
                      <>
                        <span>No activity yet</span>
                        <span className="tm-last__sub">
                          {m.tag === 'created' ? 'Creator' : 'Joined'} {fmtDate(m.joined_at) || '—'}
                        </span>
                      </>
                    )}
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
          <Button variant="accent" pill size="sm" icon="plus" onClick={openInvite} style={{ marginLeft: 'auto' }}>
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

  // ── Invite dialog — ONE panel, two METHODS, one CTA ──────────────────────────────────────────
  // It used to be two half-forms side by side (email | code) each with its own seat dropdown and
  // its own accent button, plus a third section underneath — three competing actions in one
  // dialog. Now the method is a switch, so only one form, one seat picker and one primary action
  // are ever on screen, and the code's own settings (default seat, Super invite) live WITH the code.
  const inviteModalNode = (canInvite && !membersLocked) ? (() => {
    const hasCode = !!data.invite_code;                       // null for non-managers → email only
    const mode = hasCode ? inviteMode : 'email';
    const dirty = codeSeat !== (data.default_seat || 'chat');
    // seat_types ships a `desc`; the offline fallback (seatTypes above) doesn't, so restate it here.
    const seatDesc = (s) => s.desc || (s.key === 'power' ? 'Data & dashboards, no AI chat' : 'Full AI chat + investigations');
    // Seat as radio CARDS (the app-wide `.choice--radio`), not a dropdown: there are exactly two
    // options and the thing that separates them IS the description — which a <Select> could only
    // show one of at a time, so it used to hang detached under the row as an unattributed line.
    const seatPicker = (name, value, onPick) => (
      <div className="tm-inv__seats">
        {seatTypes.map((s) => (
          <label key={s.key} className="choice choice--radio">
            <input type="radio" name={name} value={s.key} checked={value === s.key} onChange={() => onPick(s.key)} />
            <span className="choice__i"><Icon name={s.key === 'power' ? 'layers' : 'star'} size={16} /></span>
            <span className="choice__b">
              <span className="choice__t">{s.label}</span>
              <span className="choice__d">{seatDesc(s)}</span>
            </span>
            <span className="choice__rb" />
          </label>
        ))}
      </div>
    );
    const footer = mode === 'code' ? (
      <>
        <Button variant="ghost" pill onClick={closeInvite}>Done</Button>
        <Button variant="accent" pill icon="check" disabled={!dirty || saveBusy} onClick={saveJoinDefaults}>
          {saveBusy ? 'Saving…' : 'Save changes'}
        </Button>
      </>
    ) : (
      <>
        <Button variant="ghost" pill onClick={closeInvite}>Cancel</Button>
        {/* `form=` keeps this a real submit for the form below even though it renders in
            `.modal__foot`, so Enter in the email field still sends the invitation. */}
        <Button type="submit" form="tm-inv-email" variant="accent" pill icon="mail"
                disabled={inviteBusy || !inviteEmail.trim()}>
          {inviteBusy ? 'Sending…' : 'Send invite'}
        </Button>
      </>
    );
    return (
      <Modal
        open={showInvite}
        onClose={closeInvite}
        eyebrow="TEAM"
        title="Invite members"
        className="modal--tm-invite"
        footer={footer}
      >
        <div className="tm-inv">
          <p className="tm-inv__intro">
            Add people to <b className="strong">{wsName}</b>. Everyone arrives on a seat you choose &mdash;
            you tailor their exact permissions from the Team list afterwards.
          </p>

          {hasCode && (
            <SegmentedControl
              box
              className="tm-inv__modes"
              value={mode}
              onChange={setInviteMode}
              aria-label="Invite method"
              options={[
                { value: 'email', label: 'By email', icon: 'mail' },
                { value: 'code', label: 'Invite code', icon: 'link' },
              ]}
            />
          )}

          {mode === 'email' ? (
            <form id="tm-inv-email" className="tm-inv__form" onSubmit={sendInvite}>
              <Field label="Email address">
                <input ref={emailRef} className="input" type="email" required placeholder="teammate@company.com"
                       value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} />
              </Field>

              <div className="tm-inv__group">
                <div className="tm-inv__t">Seat</div>
                <div className="tm-inv__d">Their AI ceiling and billing seat &mdash; not their permissions.</div>
                {seatPicker('tm-inv-seat', inviteSeat, setInviteSeat)}
              </div>

              {inviteMsg && (
                <div className={`tm-inv__msg${inviteErr ? ' tm-inv__msg--err' : ' tm-inv__msg--ok'}`}>
                  <Icon name={inviteErr ? 'alertTriangle' : 'check'} size={14} />
                  <span>{inviteMsg}</span>
                </div>
              )}

              {/* No mailer configured (dev) — the server hands back the link so it can be sent by hand. */}
              {devInviteLink && (
                <div className="tm-inv__group">
                  <div className="tm-inv__d">No mailer is configured, so send this link yourself.</div>
                  <div className="tm-inv__code tm-inv__code--link">
                    <code>{devInviteLink}</code>
                    <IconButton size="sm" variant="ghost" icon="copy" title="Copy invite link"
                                onClick={() => { try { navigator.clipboard.writeText(devInviteLink); toast('Invite link copied'); } catch { /* ignore */ } }} />
                  </div>
                </div>
              )}
            </form>
          ) : (
            <div className="tm-inv__form">
              <div className="tm-inv__group">
                <div className="tm-inv__t">Workspace code</div>
                {/* Deliberately NOT called a "link": no route redeems a CODE from a URL — it is
                    pasted during sign-up. Only the emailed invitation carries a real link. */}
                <div className="tm-inv__d">Teammates paste this when they sign up. It works until you regenerate it.</div>
                <div className="tm-inv__code">
                  <code>{data.invite_code}</code>
                  <IconButton size="sm" variant="ghost" icon={copied ? 'check' : 'copy'}
                              title="Copy code" aria-label="Copy invite code" onClick={copyInvite} />
                </div>
                <div className="tm-inv__codefoot">
                  <Button variant="ghost" size="sm" icon="refresh" disabled={regenBusy} onClick={regenerateCode}>
                    {regenBusy ? 'Regenerating…' : 'Regenerate'}
                  </Button>
                  <span>Anyone who hasn&rsquo;t joined yet will need the new code.</span>
                </div>
              </div>

              <div className="tm-inv__group">
                <div className="tm-inv__t">Seat for code joiners</div>
                <div className="tm-inv__d">Everyone who joins with this code starts here.</div>
                {seatPicker('tm-inv-codeseat', codeSeat, setCodeSeat)}
              </div>

              <div className="tm-inv__group">
                <div className="tm-inv__row">
                  <div className="col gap1 grow">
                    <div className="tm-inv__t">Super invite</div>
                    <div className="tm-inv__d">Let anyone with any email address join with this code.</div>
                  </div>
                  <Switch checked={!!data.open_invite} disabled={openBusy} onChange={toggleOpenInvite} title="Super invite" />
                </div>
                {/* Speak in BOTH states: ON is the one that REMOVES a restriction, so it is the
                    state that most needs saying out loud. A null org_domain is a real state —
                    the server then rejects every code join, so don't imply the code works. */}
                <div className={`tm-inv__note${data.open_invite ? ' tm-inv__note--warn' : ''}`}>
                  <Icon name={data.open_invite ? 'globe' : 'lock'} size={14} />
                  <span>
                    {data.open_invite
                      ? <>Anyone with <b>any email address</b> can join with this code.</>
                      : data.org_domain
                        ? <>Only people with an <b>@{data.org_domain}</b> email can join with this code.</>
                        : 'This code can’t be redeemed right now — invite teammates by email, or turn Super invite on to let anyone join.'}
                  </span>
                </div>
              </div>
            </div>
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
      {/* Search lives in the breadcrumb bar — same as every other section. */}
      <TopBarSearch value={q} onChange={setQ} placeholder="Search members…" ariaLabel="Search members" />
      <div className="split" data-team style={{ minHeight: 'calc(var(--shell-h) - var(--topbar-h))', overflow: 'visible' }}>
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
