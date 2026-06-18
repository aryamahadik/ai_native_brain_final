'use client';

import { useState, useEffect, useCallback } from 'react';
import './team.css';
import teamApi from '@/lib/teamApi';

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

  const load = useCallback(async () => {
    setError('');
    try { setData(await teamApi.get()); }
    catch (e) { setError(e.message || 'Could not load the team.'); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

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
        {data.invite_code && (
          <div className="tm-invite-wrap">
            <button className="tm-btn tm-btn--primary" onClick={() => setInviteOpen((o) => !o)}>
              <svg className="ic" aria-hidden="true"><use href="#i-link" /></svg> Invite people
            </button>
            {inviteOpen && (
              <div className="tm-invite-pop">
                <div className="tm-invite-label">Share this invite code</div>
                <div className="tm-invite-row">
                  <code className="tm-invite-code">{data.invite_code}</code>
                  <button className="tm-btn tm-btn--ghost" onClick={copyInvite}>{copied ? 'Copied' : 'Copy'}</button>
                </div>
                <div className="tm-invite-hint">People who join with it are added as <b>Engineer</b> — you can change their role anytime.</div>
              </div>
            )}
          </div>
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
        <div className="tm-card">
          <div className="tm-table">
            <div className="tm-tr tm-tr--head">
              <div className="tm-th tm-col-member">Member</div>
              <div className="tm-th tm-col-access">Access</div>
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
          {memberCount === 1 && (
            <div className="tm-empty">You’re the only one here yet. Share your invite code to bring the team in.</div>
          )}
        </div>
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
