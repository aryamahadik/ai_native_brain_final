'use client';

import { useState, useEffect, useCallback } from 'react';
import './team.css';
import teamApi from '@/lib/teamApi';
import workspaceApi from '@/lib/workspaceApi';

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
  if (!iso) return '—';
  const d = new Date(iso.includes('T') ? iso : iso.replace(' ', 'T'));
  if (isNaN(d)) return '—';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
};

function Avatar({ name, email, size = 36 }) {
  const c = avatarColor(email || name);
  return (
    <span className="tm-avatar" style={{ width: size, height: size, background: `${c}1f`, color: c, borderColor: `${c}55` }}>
      {initials(name, email)}
    </span>
  );
}

function RoleBadge({ role, meta }) {
  const m = meta[role] || { label: role, color: '#8a8478' };
  return <span className="tm-rolebadge" style={{ background: `${m.color}1a`, color: m.color }}>{m.label}</span>;
}

export default function TeamPage({ embedded = false }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('members');
  const [busyUser, setBusyUser] = useState(null);
  const [inviteOpen, setInviteOpen] = useState(false);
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

  async function changeRole(userId, role) {
    setBusyUser(userId);
    try { setData(await teamApi.setMemberRole(userId, role)); }
    catch (e) { setError(e.message); }
    finally { setBusyUser(null); }
  }
  async function removeMember(userId, name) {
    if (!window.confirm(`Remove ${name} from this workspace?`)) return;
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
    if (!window.confirm('Generate a new invite code? The current code will stop working for anyone who hasn’t joined yet.')) return;
    setCodeBusy(true);
    try { await workspaceApi.regenerateInvite(data.workspace.id); setData(await teamApi.get()); }
    catch (err) { setError(err.message); }
    finally { setCodeBusy(false); }
  }
  async function changeSeat(userId, seat) {
    setSeatBusy(userId);
    try { setData(await teamApi.setSeatType(userId, seat)); }
    catch (err) { setError(err.message); }
    finally { setSeatBusy(null); }
  }
  const seatLabel = (st) => (st === 'power' ? 'Power seat' : 'Max seat');

  const pageCls = `tm-page${embedded ? ' tm-page--embed' : ''}`;
  if (loading) return <div className={pageCls}><div className="tm-skel" /></div>;
  if (error && !data) return <div className={pageCls}><div className="tm-error">{error}</div></div>;
  if (!data) return null;

  const members = data.members || [];
  const memberCount = members.length;
  const countByRole = members.reduce((acc, m) => { acc[m.role] = (acc[m.role] || 0) + 1; return acc; }, {});

  const roleCount = (data.roles || []).length;

  return (
    <div className={pageCls}>
      {/* Header (hidden when embedded inside Settings, which provides its own) */}
      {!embedded && (
      <>
      <div className="tm-head">
        <div>
          <span className="tm-eyebrow">Workspace</span>
          <h1 className="tm-title">Team</h1>
          <p className="tm-sub">
            Manage who has access to <b>{data.workspace?.name}</b> — roles, permissions, and what each person can do.
          </p>
        </div>
        {data.can_manage_members && (
          <button className="tm-btn tm-btn--primary" onClick={() => { setTab('members'); setInviteOpen(true); }}>
            <svg className="ic" aria-hidden="true"><use href="#i-link" /></svg> Invite people
          </button>
        )}
      </div>

      {/* Dark product band — Cohere signature, carries display-face workspace stats */}
      <div className="tm-band">
        <div className="tm-band-lead">
          <div className="tm-band-eyebrow">Workspace</div>
          <div className="tm-band-name">{data.workspace?.name || 'This workspace'}</div>
        </div>
        <div className="tm-band-stats">
          <div className="tm-band-stat">
            <div className="tm-band-num">{memberCount}</div>
            <div className="tm-band-lbl">{memberCount === 1 ? 'Member' : 'Members'}</div>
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
          {/* Plan + seat usage summary — every member sees which plan is selected + the seat budget */}
          {(data.plan || data.seats) && (() => {
            const used = data.seats?.used ?? memberCount;
            const limit = data.seats?.limit;
            const pct = limit ? Math.min(100, Math.round((used / limit) * 100)) : 0;
            return (
              <div className="tm-card" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, padding: '14px 18px', flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', gap: 28, flexWrap: 'wrap', alignItems: 'baseline' }}>
                  <div><span style={{ color: 'var(--ink-4)', fontSize: 12, textTransform: 'uppercase', letterSpacing: '0.05em' }}>Plan</span>{' '}
                    <b style={{ marginLeft: 6 }}>{data.plan?.name || '—'}</b></div>
                  <div><span style={{ color: 'var(--ink-4)', fontSize: 12, textTransform: 'uppercase', letterSpacing: '0.05em' }}>Seats</span>{' '}
                    <b style={{ marginLeft: 6 }}>{used}{limit != null ? ` of ${limit}` : ''}</b>
                    {limit == null && <span style={{ color: 'var(--ink-4)', marginLeft: 4 }}>(unlimited)</span>}</div>
                </div>
                {limit != null && (
                  <div style={{ flex: '1 1 160px', maxWidth: 240, height: 6, borderRadius: 4, background: 'var(--hairline)', overflow: 'hidden' }}>
                    <div style={{ height: '100%', width: `${pct}%`, background: pct >= 90 ? 'var(--danger, #b30000)' : 'var(--accent)' }} />
                  </div>
                )}
              </div>
            );
          })()}

          {/* Invite by email — role + seat type */}
          {data.can_manage_members && (
            <div className="tm-card" style={{ padding: '16px 18px' }}>
              <div className="tm-section-eyebrow" style={{ marginTop: 0 }}>Invite a teammate</div>
              <form onSubmit={sendInvite} style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                <input type="email" required placeholder="teammate@company.com" value={inviteEmail}
                       onChange={(e) => setInviteEmail(e.target.value)}
                       style={{ flex: '2 1 220px', height: 40, padding: '0 12px', borderRadius: 7, border: '1px solid var(--hairline-strong, var(--hairline))', background: 'var(--canvas)', color: 'var(--ink)', fontSize: 14 }} />
                <div className="tm-select-wrap" style={{ flex: '1 1 130px' }}>
                  <select className="tm-select" value={inviteRole} onChange={(e) => setInviteRole(e.target.value)}>
                    {(data.assignable_roles || []).map((rk) => (
                      <option key={rk} value={rk}>{roleMeta[rk]?.label || rk}</option>
                    ))}
                  </select>
                  <svg className="ic tm-select-chev" aria-hidden="true"><use href="#i-chev-down" /></svg>
                </div>
                <div className="tm-select-wrap" style={{ flex: '1 1 150px' }}>
                  <select className="tm-select" value={inviteSeat} onChange={(e) => setInviteSeat(e.target.value)}>
                    {(data.seat_types || [{ key: 'chat', label: 'Max seat' }, { key: 'power', label: 'Power seat' }]).map((s) => (
                      <option key={s.key} value={s.key}>{s.label}</option>
                    ))}
                  </select>
                  <svg className="ic tm-select-chev" aria-hidden="true"><use href="#i-chev-down" /></svg>
                </div>
                <button type="submit" className="tm-btn tm-btn--primary" disabled={inviteBusy || !inviteEmail.trim()}>
                  {inviteBusy ? 'Sending…' : 'Send invite'}
                </button>
              </form>
              <div style={{ marginTop: 8, fontSize: 12, color: 'var(--ink-4)' }}>
                {data.seat_types?.find((s) => s.key === inviteSeat)?.desc || (inviteSeat === 'power' ? 'Data & dashboards, no AI chat' : 'Full AI chat + investigations')}
              </div>
              {inviteMsg && <div style={{ marginTop: 8, fontSize: 13, color: inviteErr ? 'var(--danger, #b30000)' : 'var(--success, #1d7a48)' }}>{inviteMsg}</div>}
              {devInviteLink && (
                <div style={{ marginTop: 6, fontSize: 12, color: 'var(--ink-3)' }}>
                  Dev (no email configured): <a href={devInviteLink} style={{ color: 'var(--accent)', fontWeight: 500 }}>open invite link</a>
                </div>
              )}
            </div>
          )}

          {/* Invite-link settings — a SAVED config: the role + seat EVERYONE who joins with the code gets */}
          {data.can_manage_members && data.invite_code && (() => {
            const dirty = codeRole !== (data.default_role || 'engineer') || codeSeat !== (data.default_seat || 'chat');
            const seatOpts = data.seat_types || [{ key: 'chat', label: 'Max seat' }, { key: 'power', label: 'Power seat' }];
            return (
              <div className="tm-card" style={{ padding: '16px 18px' }}>
                <div className="tm-section-eyebrow" style={{ marginTop: 0 }}>Invite link settings</div>
                <p style={{ margin: '0 0 12px', fontSize: 13, color: 'var(--ink-3)' }}>
                  Anyone who joins with this code becomes a <b>{roleMeta[codeRole]?.label || codeRole}</b> on a <b>{seatLabel(codeSeat)}</b>. Change it, then Save.
                </p>
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                  <label style={{ fontSize: 12, color: 'var(--ink-4)' }}>Role</label>
                  <div className="tm-select-wrap" style={{ minWidth: 140 }}>
                    <select className="tm-select" value={codeRole} onChange={(e) => setCodeRole(e.target.value)}>
                      {(data.assignable_roles || []).map((rk) => (<option key={rk} value={rk}>{roleMeta[rk]?.label || rk}</option>))}
                    </select>
                    <svg className="ic tm-select-chev" aria-hidden="true"><use href="#i-chev-down" /></svg>
                  </div>
                  <label style={{ fontSize: 12, color: 'var(--ink-4)' }}>Seat</label>
                  <div className="tm-select-wrap" style={{ minWidth: 150 }}>
                    <select className="tm-select" value={codeSeat} onChange={(e) => setCodeSeat(e.target.value)}>
                      {seatOpts.map((s) => (<option key={s.key} value={s.key}>{s.label}</option>))}
                    </select>
                    <svg className="ic tm-select-chev" aria-hidden="true"><use href="#i-chev-down" /></svg>
                  </div>
                  <button type="button" className="tm-btn tm-btn--primary" disabled={!dirty || codeBusy} onClick={saveJoinDefaults}>
                    {codeBusy ? 'Saving…' : codeSaved ? 'Saved ✓' : 'Save settings'}
                  </button>
                </div>
                <div style={{ marginTop: 10, fontSize: 12, color: 'var(--ink-4)', lineHeight: 1.5 }}>
                  {data.plan_allows_members === false
                    ? '⚠ Your plan is single-seat (Starter). Upgrade to Growth or higher in Billing to add teammates.'
                    : data.org_domain
                      ? <>Only people with an <b style={{ color: 'var(--ink-2, var(--ink))' }}>@{data.org_domain}</b> email can join with this code.</>
                      : 'This code is restricted — invite teammates by email above (your workspace email is a personal provider, so an open code isn’t allowed).'}
                </div>
                <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--hairline)', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 13, color: 'var(--ink-3)' }}>
                  Invite code:
                  <code style={{ background: 'var(--pearl, var(--hairline))', padding: '3px 8px', borderRadius: 5, fontSize: 12 }}>{data.invite_code}</code>
                  <button type="button" className="tm-btn tm-btn--ghost" onClick={copyInvite}>{copied ? 'Copied' : 'Copy'}</button>
                  <button type="button" className="tm-btn tm-btn--ghost" disabled={codeBusy} onClick={regenerateCode}>Regenerate</button>
                </div>
              </div>
            );
          })()}

          {/* Pending invitations */}
          {data.can_manage_members && (data.invitations || []).length > 0 && (
            <div className="tm-card" style={{ padding: '14px 18px' }}>
              <div className="tm-section-eyebrow" style={{ marginTop: 0 }}>Pending invitations ({data.invitations.length})</div>
              {data.invitations.map((inv) => (
                <div key={inv.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '8px 0', borderTop: '1px solid var(--hairline)' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                    <Avatar email={inv.email} size={28} />
                    <span style={{ fontSize: 14, color: 'var(--ink)', overflow: 'hidden', textOverflow: 'ellipsis' }}>{inv.email}</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <span style={{ fontSize: 12, color: 'var(--ink-4)' }}>{roleMeta[inv.role]?.label || inv.role} · {seatLabel(inv.seat_type)}</span>
                    <button className="tm-btn tm-btn--ghost" onClick={() => revokeInvite(inv.id)}>Revoke</button>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="tm-card">
            <div className="tm-table">
              <div className="tm-tr tm-tr--head">
                <div className="tm-th tm-col-member">Member</div>
                <div className="tm-th tm-col-access">Access &amp; seat</div>
                <div className="tm-th tm-col-joined">Joined</div>
                <div className="tm-th tm-col-actions" />
              </div>
              {members.map((m) => (
                <div className="tm-tr" key={m.user_id}>
                  <div className="tm-td tm-col-member">
                    <Avatar name={m.name} email={m.email} />
                    <div className="tm-member-id">
                      <div className="tm-member-name">{m.name || m.email}{m.is_me && <span className="tm-you">You</span>}</div>
                      <div className="tm-member-email">{m.email}</div>
                    </div>
                  </div>
                  <div className="tm-td tm-col-access">
                    {isOwner && !m.is_owner ? (
                      <div className="tm-select-wrap">
                        <select className="tm-select" value={m.role} disabled={busyUser === m.user_id}
                                onChange={(e) => changeRole(m.user_id, e.target.value)}>
                          {(data.assignable_roles || []).map((rk) => (
                            <option key={rk} value={rk}>{roleMeta[rk]?.label || rk}</option>
                          ))}
                        </select>
                        <svg className="ic tm-select-chev" aria-hidden="true"><use href="#i-chev-down" /></svg>
                      </div>
                    ) : (
                      <RoleBadge role={m.role} meta={roleMeta} />
                    )}
                    {/* seat type */}
                    {data.can_manage_members && !m.is_owner ? (
                      <div className="tm-select-wrap" style={{ marginTop: 6 }}>
                        <select className="tm-select" value={m.seat_type || 'chat'} disabled={seatBusy === m.user_id}
                                onChange={(e) => changeSeat(m.user_id, e.target.value)}>
                          {(data.seat_types || [{ key: 'chat', label: 'Max seat' }, { key: 'power', label: 'Power seat' }]).map((s) => (
                            <option key={s.key} value={s.key}>{s.label}</option>
                          ))}
                        </select>
                        <svg className="ic tm-select-chev" aria-hidden="true"><use href="#i-chev-down" /></svg>
                      </div>
                    ) : (
                      <span style={{ display: 'inline-block', marginTop: 6, fontSize: 12, color: (m.seat_type === 'power' ? 'var(--ink-3)' : 'var(--accent)'), border: '1px solid var(--hairline-strong, var(--hairline))', borderRadius: 5, padding: '2px 8px' }}>
                        {seatLabel(m.seat_type)}
                      </span>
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
                        <svg className="ic" aria-hidden="true"><use href="#i-trash" /></svg>
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
            {memberCount === 1 && (data.invitations || []).length === 0 && (
              <div className="tm-empty">You’re the only one here yet. Invite teammates by email above.</div>
            )}
          </div>
        </>
      )}

      {/* Roles & permissions */}
      {tab === 'roles' && (
        <>
          <div className="tm-section-eyebrow">The five roles</div>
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
  );
}

function groupPermissions(perms) {
  const order = ['Administration', 'Work', 'Data'];
  const by = {};
  (perms || []).forEach((p) => { (by[p.group] = by[p.group] || []).push(p); });
  return order.filter((g) => by[g]).map((g) => ({ group: g, items: by[g] }))
    .concat(Object.keys(by).filter((g) => !order.includes(g)).map((g) => ({ group: g, items: by[g] })));
}
