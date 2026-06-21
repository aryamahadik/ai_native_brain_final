'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import './team.css';
import teamApi from '@/lib/teamApi';
import workspaceApi from '@/lib/workspaceApi';
import { confirmDialog } from '@/lib/notify';
import Dropdown from '@/components/ui/Dropdown';
import { Avatar as RealAvatar } from '@/lib/avatars';
import { openUserProfile } from '@/lib/userProfile';
import StatusDot from '@/components/StatusDot';
import '@/components/profile/profile.css';

// Avatar palette — deterministic per person, gives the roster a designed feel (action-blue led, Cohere editorial).
const AVATAR_COLORS = ['#1863dc', '#0e8a9b', '#2f9e6b', '#7a59c0', '#b8862f', '#3b7dd8', '#0d7a6a', '#9b5bb0'];
const hashOf = (s) => { let h = 0; for (let i = 0; i < (s || '').length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return Math.abs(h); };
const avatarColor = (key) => AVATAR_COLORS[hashOf(key) % AVATAR_COLORS.length];
const initials = (name, email) => {
  const base = (name || email || '?').trim();
  const parts = base.split(/[\s@.]+/).filter(Boolean);
  return ((parts[0]?.[0] || '') + (parts[1]?.[0] || '')).toUpperCase() || base[0]?.toUpperCase() || '?';
};
const fmtDate = (iso) => {
  if (!iso) return '';
  const d = new Date(iso.includes('T') ? iso : iso.replace(' ', 'T'));
  if (isNaN(d)) return '';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
};

function Icon({ id }) {
  return <svg className="ic" aria-hidden="true"><use href={`#${id}`} /></svg>;
}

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
  const m = meta[role] || { label: role, color: '#8a8478' };
  return <span className="tm-rolebadge" style={{ background: `${m.color}1a`, color: m.color }}>{m.label}</span>;
}

// Calm seat-budget meter — segmented pips for small plans, a slim bar for large,
// a pill for unlimited. Never an alarming full-width red strip (the old bug).
function SeatMeter({ used, limit }) {
  if (limit == null) {
    return <span className="tm-unlimited"><Icon id="i-bolt" /> Unlimited seats</span>;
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

  const pageCls = `tm-page${embedded ? ' tm-page--embed' : ''}`;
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

  return (
    <div className={pageCls}>
      <div className="tm-inner">
      {/* Header (hidden when embedded inside Settings, which provides its own) */}
      {!embedded && (
      <>
      <div className="tm-head">
        <div>
          <span className="tm-eyebrow">Workspace</span>
          <h1 className="tm-title">Team</h1>
          <p className="tm-sub">
            Manage who has access to <b>{wsName}</b> — roles, permissions, and what each person can do.
          </p>
        </div>
        {canInvite && !membersLocked && (
          <button className="tm-btn tm-btn--primary" onClick={focusInvite}>
            <Icon id="i-link" /> Invite people
          </button>
        )}
      </div>

      {/* Workspace identity band — carries display-face stats */}
      <div className="tm-band">
        <div className="tm-band-lead">
          <div className="tm-band-mark">{(wsName[0] || 'W').toUpperCase()}</div>
          <div className="tm-band-id">
            <div className="tm-band-eyebrow">Workspace</div>
            <div className="tm-band-name">{wsName}</div>
          </div>
        </div>
        <div className="tm-band-stats">
          <div className="tm-band-stat">
            <div className="tm-band-num">{memberCount}</div>
            <div className="tm-band-lbl">{memberCount === 1 ? 'Member' : 'Members'}</div>
          </div>
          <div className="tm-band-stat">
            <div className="tm-band-num">{seatStat}</div>
            <div className="tm-band-lbl">Seats</div>
          </div>
          <div className="tm-band-stat">
            <div className="tm-band-num">{roleCount}</div>
            <div className="tm-band-lbl">Roles</div>
          </div>
        </div>
      </div>
      </>
      )}

      {/* Tabs */}
      <div className="tm-tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'members'} className={`tm-tab${tab === 'members' ? ' tm-tab--active' : ''}`} onClick={() => setTab('members')}>Members</button>
        <button role="tab" aria-selected={tab === 'roles'} className={`tm-tab${tab === 'roles' ? ' tm-tab--active' : ''}`} onClick={() => setTab('roles')}>Roles &amp; permissions</button>
      </div>

      {error && <div className="tm-error tm-error--inline">{error}</div>}

      {/* Members */}
      {tab === 'members' && (
        <>
          {/* Plan & seats — a calm budget panel, not a glaring usage bar */}
          {(data.plan || data.seats) && (
            <div className="tm-plan">
              <div className="tm-plan-info">
                <div className="tm-plan-eyebrow">Plan</div>
                <div className="tm-plan-name">
                  {data.plan?.name || ''}
                  {membersLocked && <span className="tm-plan-pill">Single seat</span>}
                </div>
                <div className="tm-plan-sub">
                  {seatTypes.find((s) => s.key === 'chat')?.desc || 'Full AI chat + investigations'}
                </div>
              </div>
              <div className="tm-plan-seats">
                <div className="tm-seat-head">
                  {seatLimit == null
                    ? <b>{seatUsed}</b>
                    : <><b>{seatUsed} of {seatLimit}</b> <span className="tm-seat-sub">{seatLimit === 1 ? 'seat' : 'seats'} used</span></>}
                </div>
                <SeatMeter used={seatUsed} limit={seatLimit} />
                {(membersLocked || atCapacity) && (
                  <button className="tm-upgrade" onClick={upgrade}>
                    {membersLocked ? 'Upgrade to add teammates' : 'Upgrade to add seats'} <Icon id="i-arrow-right" />
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Invite — gated upgrade panel on single-seat plans, otherwise two balanced surfaces */}
          {canInvite && membersLocked && (
            <div className="tm-section">
              <div className="tm-section-head"><span className="tm-section-eyebrow">Invite teammates</span></div>
              <div className="tm-locked">
                <div className="tm-locked-ico"><Icon id="i-lock" /></div>
                <div className="tm-locked-body">
                  <div className="tm-locked-title">Inviting teammates is a Growth feature</div>
                  <div className="tm-locked-sub">Your <b>{data.plan?.name || 'current'}</b> plan includes a single seat. Upgrade to Growth or higher to invite people into <b>{wsName}</b>.</div>
                </div>
                <button className="tm-btn tm-btn--primary" onClick={upgrade}><Icon id="i-rocket" /> Upgrade plan</button>
              </div>
            </div>
          )}

          {canInvite && !membersLocked && (
            <div className="tm-section">
              <div className="tm-section-head"><span className="tm-section-eyebrow">Invite teammates</span></div>
              <div className="tm-invite-grid">
                {/* Invite by email */}
                <div className="tm-panel">
                  <div className="tm-panel-head"><Icon id="i-mail" /><span className="tm-panel-title">Invite by email</span></div>
                  <div className="tm-panel-body">
                    <form className="tm-form" onSubmit={sendInvite}>
                      <div className="tm-field">
                        <label className="tm-field-label">Email address</label>
                        <input ref={emailRef} className="tm-input" type="email" required placeholder="teammate@company.com"
                               value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} />
                      </div>
                      <div className="tm-row">
                        <div className="tm-field">
                          <label className="tm-field-label">Role</label>
                          <Dropdown className="tm-dd is-block" value={inviteRole} onChange={setInviteRole} ariaLabel="Role"
                            options={(data.assignable_roles || []).map((rk) => ({ value: rk, label: roleMeta[rk]?.label || rk }))} />
                        </div>
                        <div className="tm-field">
                          <label className="tm-field-label">Seat</label>
                          <Dropdown className="tm-dd is-block" value={inviteSeat} onChange={setInviteSeat} ariaLabel="Seat"
                            options={seatTypes.map((s) => ({ value: s.key, label: s.label }))} />
                        </div>
                      </div>
                      <div className="tm-hint">
                        {seatTypes.find((s) => s.key === inviteSeat)?.desc || (inviteSeat === 'power' ? 'Data & dashboards, no AI chat.' : 'Full AI chat + investigations.')}
                      </div>
                      <div className="tm-form-actions">
                        <button type="submit" className="tm-btn tm-btn--primary" disabled={inviteBusy || !inviteEmail.trim()}>
                          <Icon id="i-send" /> {inviteBusy ? 'Sending…' : 'Send invite'}
                        </button>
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
                      <div className="tm-panel-head"><Icon id="i-link" /><span className="tm-panel-title">Share an invite link</span></div>
                      <div className="tm-panel-body">
                        <div className="tm-field">
                          <label className="tm-field-label">New members join as</label>
                          <div className="tm-defaults">
                            <div className="tm-field">
                              <Dropdown className="tm-dd is-block" value={codeRole} onChange={setCodeRole} ariaLabel="Default role"
                                options={(data.assignable_roles || []).map((rk) => ({ value: rk, label: roleMeta[rk]?.label || rk }))} />
                            </div>
                            <div className="tm-field">
                              <Dropdown className="tm-dd is-block" value={codeSeat} onChange={setCodeSeat} ariaLabel="Default seat"
                                options={seatTypes.map((s) => ({ value: s.key, label: s.label }))} />
                            </div>
                            <button type="button" className="tm-btn tm-btn--primary tm-btn--sm" disabled={!dirty || codeBusy} onClick={saveJoinDefaults}>
                              {codeBusy ? 'Saving…' : codeSaved ? 'Saved ✓' : 'Save'}
                            </button>
                          </div>
                        </div>
                        {/* SUPER INVITE — let anyone with any email join via the code (overrides the domain lock) */}
                        <div className={`tm-superinvite${data.open_invite ? ' on' : ''}`}>
                          <div className="tm-superinvite-text">
                            <div className="tm-superinvite-title">Super invite</div>
                            <div className="tm-superinvite-sub">Let anyone with <b>any email</b> join with this code — overrides the domain / email-only restriction.</div>
                          </div>
                          <label className="tm-switch" title="Super invite">
                            <input type="checkbox" checked={!!data.open_invite} disabled={codeBusy} onChange={(e) => toggleOpenInvite(e.target.checked)} />
                            <span className="tm-switch-track"><span className="tm-switch-thumb" /></span>
                          </label>
                        </div>
                        <div className="tm-note">
                          <Icon id={data.open_invite ? 'i-link' : (data.org_domain ? 'i-lock' : 'i-info')} />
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
                          <button type="button" className="tm-btn tm-btn--ghost tm-btn--sm" onClick={copyInvite}>
                            <Icon id={copied ? 'i-check' : 'i-copy'} /> {copied ? 'Copied' : 'Copy'}
                          </button>
                          <button type="button" className="tm-btn tm-btn--ghost tm-btn--sm" disabled={codeBusy} onClick={regenerateCode}>
                            <Icon id="i-refresh" /> Regenerate
                          </button>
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
                <span className="tm-section-eyebrow">Pending invitations</span>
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
                      <button className="tm-btn tm-btn--ghost tm-btn--sm" onClick={() => revokeInvite(inv.id)}>Revoke</button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Members roster */}
          <div className="tm-section">
            <div className="tm-section-head">
              <span className="tm-section-eyebrow">Members</span>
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
                        <div className="tm-member-name">{m.name || m.email}{m.is_me && <span className="tm-you">You</span>}</div>
                        <div className="tm-member-email">{m.email}</div>
                      </div>
                    </div>
                    <div className="tm-td tm-col-role">
                      {isOwner && !m.is_owner ? (
                        <Dropdown className="tm-dd is-block tm-dd--sm" value={m.role} disabled={busyUser === m.user_id} ariaLabel="Role"
                          onChange={(v) => changeRole(m.user_id, v)}
                          options={(data.assignable_roles || []).map((rk) => ({ value: rk, label: roleMeta[rk]?.label || rk }))} />
                      ) : (
                        <RoleBadge role={m.role} meta={roleMeta} />
                      )}
                    </div>
                    <div className="tm-td tm-col-seat">
                      {canInvite && !m.is_owner ? (
                        <Dropdown className="tm-dd is-block tm-dd--sm" value={m.seat_type || 'chat'} disabled={seatBusy === m.user_id} ariaLabel="Seat"
                          onChange={(v) => changeSeat(m.user_id, v)}
                          options={seatTypes.map((s) => ({ value: s.key, label: s.label }))} />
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
                        <button className="tm-iconbtn tm-iconbtn--danger" title="Remove from workspace"
                                disabled={busyUser === m.user_id} onClick={() => removeMember(m.user_id, m.name || m.email)}>
                          <Icon id="i-trash" />
                        </button>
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
            <div className="tm-section-head"><span className="tm-section-eyebrow">The {roleCount === 5 ? 'five' : roleCount} roles</span></div>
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
                              style={on ? { background: `${r.color}1f`, borderColor: `${r.color}77`, color: r.color } : undefined}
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
