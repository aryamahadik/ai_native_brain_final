'use client';
// Team — re-skinned onto atmos-ui (Path A: data/state/handlers UNCHANGED, only
// presentation swapped). Adopts app3's Team design language: `.phead` header,
// `KPIs` band, `.tbl` member table, `.tabs` underline, atmos Select (no native
// dropdown), Avatar+Presence, `role-pill`, `.field`/`.input`, Switch, EmptyState.
// Scoped under `.atmos-ui`; the section's structural layout containers stay in
// team.css (page geometry: table/matrix/invite grids, section spacing).
import { useState, useEffect, useCallback, useRef } from 'react';
import './team.css';
import teamApi from '@/lib/teamApi';
import workspaceApi from '@/lib/workspaceApi';
import { confirmDialog } from '@/lib/notify';
import { Avatar as RealAvatar } from '@/lib/avatars';
import { openUserProfile } from '@/lib/userProfile';
import StatusDot from '@/components/StatusDot';
import {
  Button, IconButton, Chip, Select, Switch, Icon, Field, KPIs,
} from '@/components/atmos-ui';
import '@/components/profile/profile.css';

const fmtDate = (iso) => {
  if (!iso) return '';
  const d = new Date(iso.includes('T') ? iso : iso.replace(' ', 'T'));
  if (isNaN(d)) return '';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
};

function Avatar({ name, email, avatar, size = 36, userId }) {
  // canonical DiceBear avatar (same as the rest of the app); seed-derived when no id picked yet
  const art = <RealAvatar id={avatar} seed={email || name} size={size} rounded title={name || email}
    style={{ borderRadius: '50%' }} />;
  if (!userId) return art;   // an invited (not-yet-joined) email has no user → not clickable
  const open = (e) => { e.stopPropagation(); openUserProfile({ id: userId, name, email, avatar }); };
  return (
    <span className="user-av" role="button" tabIndex={0} title={name || email}
          onClick={open} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(e); } }}>
      {art}
      <StatusDot userId={userId} size={Math.max(9, Math.round(size * 0.32))} />
    </span>
  );
}

function RoleBadge({ role, meta }) {
  const m = meta[role] || { label: role, color: 'var(--text-3)' };
  return <span className="role-pill" style={{ color: m.color, boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${m.color} 28%, transparent)` }}>{m.label}</span>;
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
    for (let i = 0; i < limit; i++) pips.push(<span key={i} className={`tm-pip${i < used ? ' tm-pip--on' : ''}`} />);
    for (let i = 0; i < over; i++) pips.push(<span key={`o${i}`} className="tm-pip tm-pip--over" />);
    return <div className="tm-seatmeter" aria-hidden="true">{pips}</div>;
  }
  const pct = Math.min(100, Math.round((used / limit) * 100));
  return (
    <div className="tm-seatbar" aria-hidden="true">
      <div className={`tm-seatbar-fill${over ? ' is-over' : ''}`} style={{ width: `${pct}%` }} />
    </div>
  );
}

export default function TeamPage({ embedded = false, onUpgrade }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('members');
  const [busyUser, setBusyUser] = useState(null);
  const [copied, setCopied] = useState(false);
  const [savedRole, setSavedRole] = useState('');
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

  function focusInvite() {
    setTab('members');
    requestAnimationFrame(() => {
      emailRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      emailRef.current?.focus();
    });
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
  if (loading) return <div className={pageCls}><div className="tm-inner"><div className="tm-skel" /></div></div>;
  if (error && !data) return <div className={pageCls}><div className="tm-inner"><div className="tm-error">{error}</div></div></div>;
  if (!data) return null;

  const members = data.members || [];
  const memberCount = members.length;
  const countByRole = members.reduce((acc, m) => { acc[m.role] = (acc[m.role] || 0) + 1; return acc; }, {});
  const roleCount = (data.roles || []).length;
  const seatTypes = data.seat_types || [{ key: 'chat', label: 'Max seat' }, { key: 'power', label: 'Power seat' }];
  const wsName = data.workspace?.name || 'This workspace';

  // seat budget
  const seatUsed = data.seats?.used ?? memberCount;
  const seatLimit = data.seats?.limit;
  const atCapacity = seatLimit != null && seatUsed >= seatLimit;
  const canInvite = !!data.can_manage_members;
  const membersLocked = data.plan_allows_members === false; // single-seat plan → invite gated
  const seatStat = seatLimit == null ? '∞' : `${seatUsed}/${seatLimit}`;

  const roleOptions = (data.assignable_roles || []).map((rk) => ({ value: rk, label: roleMeta[rk]?.label || rk, dot: roleMeta[rk]?.color }));
  const seatOptions = seatTypes.map((s) => ({ value: s.key, label: s.label }));

  return (
    <div className={pageCls}>
      <div className="tm-inner">
      {/* Header (hidden when embedded inside Settings, which provides its own) */}
      {!embedded && (
      <>
      <div className="phead">
        <div className="phead__title">
          <div className="eyebrow">WORKSPACE</div>
          <h1>Team</h1>
          <div className="phead__sub">
            Manage who has access to <b>{wsName}</b> — roles, permissions, and what each person can do.
          </div>
        </div>
        {canInvite && !membersLocked && (
          <Button variant="accent" pill icon="link" onClick={focusInvite}>Invite people</Button>
        )}
      </div>

      {/* Workspace identity band — display-face stats through KPIs (ONE hairline frame) */}
      <KPIs style={{ marginBottom: 18 }} items={[
        { label: 'Workspace', value: wsName },
        { label: memberCount === 1 ? 'Member' : 'Members', value: memberCount, accent: true },
        { label: 'Seats', value: seatStat },
        { label: 'Roles', value: roleCount },
      ]} />
      </>
      )}

      {/* Tabs — flat accent underline */}
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'members'} className={`tab${tab === 'members' ? ' tab--active' : ''}`} onClick={() => setTab('members')}>Members</button>
        <button role="tab" aria-selected={tab === 'roles'} className={`tab${tab === 'roles' ? ' tab--active' : ''}`} onClick={() => setTab('roles')}>Roles &amp; permissions</button>
      </div>

      {error && <div className="tm-error tm-error--inline">{error}</div>}

      {/* Members */}
      {tab === 'members' && (
        <>
          {/* Plan & seats — a calm budget card, not a glaring usage bar */}
          {(data.plan || data.seats) && (
            <div className="card card--pad row between" style={{ marginBottom: 'var(--s3)', alignItems: 'center' }}>
              <div className="col">
                <span className="eyebrow">PLAN</span>
                <span className="strong" style={{ fontSize: 'var(--t-subtitle)', display: 'inline-flex', alignItems: 'center', gap: 10 }}>
                  {data.plan?.name || ''}
                  {membersLocked && <Chip mono>Single seat</Chip>}
                </span>
                <span className="faint" style={{ fontSize: 'var(--t-xs)' }}>
                  {seatTypes.find((s) => s.key === 'chat')?.desc || 'Full AI chat + investigations'}
                </span>
              </div>
              <div className="col" style={{ alignItems: 'flex-end', gap: 'var(--s2)' }}>
                <div className="tm-seat-head">
                  {seatLimit == null
                    ? <b>{seatUsed}</b>
                    : <><b>{seatUsed} of {seatLimit}</b> <span className="tm-seat-sub">{seatLimit === 1 ? 'seat' : 'seats'} used</span></>}
                </div>
                <SeatMeter used={seatUsed} limit={seatLimit} />
                {(membersLocked || atCapacity) && (
                  <Button variant="ghost" size="sm" iconRight="arrowR" onClick={upgrade}>
                    {membersLocked ? 'Upgrade to add teammates' : 'Upgrade to add seats'}
                  </Button>
                )}
              </div>
            </div>
          )}

          {/* Invite — gated upgrade panel on single-seat plans, otherwise two balanced surfaces */}
          {canInvite && membersLocked && (
            <div className="tm-section">
              <div className="tm-section-head"><span className="eyebrow">Invite teammates</span></div>
              <div className="tm-locked">
                <div className="tm-locked-ico"><Icon name="flag" size={20} /></div>
                <div className="tm-locked-body">
                  <div className="tm-locked-title">Inviting teammates is a Growth feature</div>
                  <div className="tm-locked-sub">Your <b>{data.plan?.name || 'current'}</b> plan includes a single seat. Upgrade to Growth or higher to invite people into <b>{wsName}</b>.</div>
                </div>
                <Button variant="accent" pill icon="rocket" onClick={upgrade}>Upgrade plan</Button>
              </div>
            </div>
          )}

          {canInvite && !membersLocked && (
            <div className="tm-section">
              <div className="tm-section-head"><span className="eyebrow">Invite teammates</span></div>
              <div className="tm-invite-grid">
                {/* Invite by email */}
                <div className="tm-panel">
                  <div className="tm-panel-head"><Icon name="mail" size={15} /><span className="tm-panel-title">Invite by email</span></div>
                  <div className="tm-panel-body">
                    <form className="tm-form" onSubmit={sendInvite}>
                      <Field label="Email address">
                        <input ref={emailRef} className="input" type="email" required placeholder="teammate@company.com"
                               value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} />
                      </Field>
                      <div className="tm-row">
                        <Field label="Role" className="grow">
                          <Select value={inviteRole} onChange={setInviteRole} aria-label="Role" options={roleOptions} width="100%" />
                        </Field>
                        <Field label="Seat" className="grow">
                          <Select value={inviteSeat} onChange={setInviteSeat} aria-label="Seat" options={seatOptions} width="100%" />
                        </Field>
                      </div>
                      <div className="tm-hint">
                        {seatTypes.find((s) => s.key === inviteSeat)?.desc || (inviteSeat === 'power' ? 'Data & dashboards, no AI chat.' : 'Full AI chat + investigations.')}
                      </div>
                      <div className="tm-form-actions">
                        <Button type="submit" variant="accent" pill icon="mail" disabled={inviteBusy || !inviteEmail.trim()}>
                          {inviteBusy ? 'Sending…' : 'Send invite'}
                        </Button>
                      </div>
                      {inviteMsg && <div className={`tm-msg ${inviteErr ? 'tm-msg--err' : 'tm-msg--ok'}`}>{inviteMsg}</div>}
                      {devInviteLink && (
                        <div className="tm-devlink">Dev (no email configured): <a href={devInviteLink}>open invite link</a></div>
                      )}
                    </form>
                  </div>
                </div>

                {/* Share an invite link */}
                {data.invite_code && (() => {
                  const dirty = codeRole !== (data.default_role || 'engineer') || codeSeat !== (data.default_seat || 'chat');
                  return (
                    <div className="tm-panel">
                      <div className="tm-panel-head"><Icon name="link" size={15} /><span className="tm-panel-title">Share an invite link</span></div>
                      <div className="tm-panel-body">
                        <Field label="New members join as">
                          <div className="tm-defaults">
                            <div className="tm-field">
                              <Select value={codeRole} onChange={setCodeRole} aria-label="Default role" options={roleOptions} width="100%" />
                            </div>
                            <div className="tm-field">
                              <Select value={codeSeat} onChange={setCodeSeat} aria-label="Default seat" options={seatOptions} width="100%" />
                            </div>
                            <Button variant="accent" pill size="sm" disabled={!dirty || codeBusy} onClick={saveJoinDefaults}>
                              {codeBusy ? 'Saving…' : codeSaved ? 'Saved ✓' : 'Save'}
                            </Button>
                          </div>
                        </Field>
                        {/* SUPER INVITE — let anyone with any email join via the code (overrides the domain lock) */}
                        <div className={`tm-superinvite${data.open_invite ? ' on' : ''}`}>
                          <div className="tm-superinvite-text">
                            <div className="tm-superinvite-title">Super invite</div>
                            <div className="tm-superinvite-sub">Let anyone with <b>any email</b> join with this code — overrides the domain / email-only restriction.</div>
                          </div>
                          <Switch checked={!!data.open_invite} disabled={codeBusy} onChange={toggleOpenInvite} title="Super invite" />
                        </div>
                        <div className="tm-note">
                          <Icon name={data.open_invite ? 'link' : (data.org_domain ? 'flag' : 'help')} size={14} />
                          <span>
                            {data.open_invite
                              ? <>Super invite is <b>on</b> — anyone with any email address can join with this code.</>
                              : data.org_domain
                                ? <>Only people with an <b>@{data.org_domain}</b> email can join with this code.</>
                                : 'This code is restricted — invite teammates by email, or turn on Super invite to let anyone join.'}
                          </span>
                        </div>
                        <div className="tm-codeline">
                          <span className="tm-codeline-lbl">Invite code</span>
                          <code className="tm-code">{data.invite_code}</code>
                          <Button variant="ghost" size="sm" icon={copied ? 'check' : 'copy'} onClick={copyInvite}>
                            {copied ? 'Copied' : 'Copy'}
                          </Button>
                          <Button variant="ghost" size="sm" icon="refresh" disabled={codeBusy} onClick={regenerateCode}>
                            Regenerate
                          </Button>
                        </div>
                      </div>
                    </div>
                  );
                })()}
              </div>
            </div>
          )}

          {/* Pending invitations */}
          {canInvite && (data.invitations || []).length > 0 && (
            <div className="tm-section">
              <div className="tm-section-head">
                <span className="eyebrow">Pending invitations</span>
                <span className="tm-section-count">{data.invitations.length}</span>
              </div>
              <div className="tm-panel">
                {data.invitations.map((inv) => (
                  <div key={inv.id} className="tm-inv-row">
                    <div className="tm-inv-left">
                      <Avatar email={inv.email} size={30} />
                      <span className="tm-inv-email">{inv.email}</span>
                    </div>
                    <div className="tm-inv-meta">
                      <span className="tm-inv-pending">Pending</span>
                      <span className="tm-inv-role">{roleMeta[inv.role]?.label || inv.role} · {seatLabel(inv.seat_type)}</span>
                      <Button variant="ghost" size="sm" onClick={() => revokeInvite(inv.id)}>Revoke</Button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Members roster — merged hairline table */}
          <div className="tm-section">
            <div className="tm-section-head">
              <span className="eyebrow">Members</span>
              <span className="tm-section-count">{memberCount}</span>
            </div>
            <div className="tm-card">
              <div className="tm-table">
                <div className="tm-tr tm-tr--head">
                  <div className="tm-th tm-col-member">Member</div>
                  <div className="tm-th tm-col-role">Role</div>
                  <div className="tm-th tm-col-seat">Seat</div>
                  <div className="tm-th tm-col-joined">Joined</div>
                  <div className="tm-th tm-col-actions" />
                </div>
                {members.map((m) => (
                  <div className="tm-tr" key={m.user_id}>
                    <div className="tm-td tm-col-member">
                      <Avatar name={m.name} email={m.email} avatar={m.avatar} userId={m.user_id} />
                      <div className="tm-member-id">
                        <div className="tm-member-name">{m.name || m.email}{m.is_me && <Chip mono accent>You</Chip>}</div>
                        <div className="tm-member-email">{m.email}</div>
                      </div>
                    </div>
                    <div className="tm-td tm-col-role">
                      {isOwner && !m.is_owner ? (
                        <Select value={m.role} onChange={(v) => changeRole(m.user_id, v)} disabled={busyUser === m.user_id}
                          aria-label="Role" options={roleOptions} sm width="100%" />
                      ) : (
                        <RoleBadge role={m.role} meta={roleMeta} />
                      )}
                    </div>
                    <div className="tm-td tm-col-seat">
                      {canInvite && !m.is_owner ? (
                        <Select value={m.seat_type || 'chat'} onChange={(v) => changeSeat(m.user_id, v)} disabled={seatBusy === m.user_id}
                          aria-label="Seat" options={seatOptions} sm width="100%" />
                      ) : (
                        <span className={`tm-seatbadge${(m.seat_type || 'chat') === 'chat' ? ' tm-seatbadge--chat' : ''}`}>{seatLabel(m.seat_type)}</span>
                      )}
                    </div>
                    <div className="tm-td tm-col-joined">
                      <span className={`tm-tag tm-tag--${m.tag || 'created'}`}>{m.tag === 'created' ? 'Creator' : 'Joined'}</span>
                      <span className="tm-joined-date">{fmtDate(m.joined_at)}</span>
                    </div>
                    <div className="tm-td tm-col-actions">
                      {isOwner && !m.is_owner && (
                        <IconButton variant="danger" size="sm" icon="trash" title="Remove from workspace"
                                disabled={busyUser === m.user_id} onClick={() => removeMember(m.user_id, m.name || m.email)} />
                      )}
                    </div>
                  </div>
                ))}
              </div>
              {memberCount === 1 && (data.invitations || []).length === 0 && (
                <div className="tm-empty">You’re the only one here yet{canInvite && !membersLocked ? ' — invite teammates by email above.' : '.'}</div>
              )}
            </div>
          </div>
        </>
      )}

      {/* Roles & permissions */}
      {tab === 'roles' && (
        <>
          <div className="tm-section">
            <div className="tm-section-head"><span className="eyebrow">The {roleCount === 5 ? 'five' : roleCount} roles</span></div>
            <div className="tm-rolecards">
              {(data.roles || []).map((r) => (
                <div className="tm-rolecard" key={r.key}>
                  <div className="tm-rolecard-head">
                    <span className="tm-roledot" style={{ background: r.color }} />
                    <span className="tm-rolecard-name">{r.label}</span>
                    <span className="tm-rolecard-count">{countByRole[r.key] || 0}</span>
                  </div>
                  <p className="tm-rolecard-desc">{r.desc}</p>
                </div>
              ))}
            </div>
          </div>

          <div className="tm-card">
            <div className="tm-matrix-note">
              {isOwner ? 'Toggle what each role can do. Changes apply to everyone with that role.' : 'What each role can do in this workspace. Only the owner can change these.'}
            </div>
            <div className="tm-matrix" style={{ '--role-n': (data.roles || []).length }}>
              <div className="tm-mrow tm-mrow--head">
                <div className="tm-mcell tm-mcell--perm">Permission</div>
                {(data.roles || []).map((r) => (
                  <div className="tm-mcell tm-mcell--role" key={r.key}>
                    <span className="tm-roledot tm-roledot--sm" style={{ background: r.color }} />
                    <span>{r.label}</span>
                    {savedRole === r.key && <span className="tm-saved">Saved</span>}
                  </div>
                ))}
              </div>
              {groupPermissions(data.permissions).map((grp) => (
                <div key={grp.group}>
                  <div className="tm-mgroup">{grp.group}</div>
                  {grp.items.map((perm) => (
                    <div className="tm-mrow" key={perm.key}>
                      <div className="tm-mcell tm-mcell--perm">{perm.label}</div>
                      {(data.roles || []).map((r) => {
                        const on = (data.matrix[r.key] || []).includes(perm.key);
                        const locked = r.key === 'owner' || !isOwner;
                        return (
                          <div className="tm-mcell tm-mcell--role" key={r.key}>
                            <button
                              className={`tm-check${on ? ' tm-check--on' : ''}${locked ? ' tm-check--locked' : ''}`}
                              disabled={locked}
                              aria-pressed={on}
                              title={locked ? (r.key === 'owner' ? 'Owner always has full access' : 'Only the owner can change this') : (on ? 'Allowed — click to revoke' : 'Click to allow')}
                              onClick={() => !locked && togglePerm(r.key, perm.key, on)}
                            >
                              {on
                                ? <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="m20 6-11 11-5-5" /></svg>
                                : <span className="tm-dash" />}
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
      )}
      </div>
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
