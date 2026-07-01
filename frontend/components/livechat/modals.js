'use client';
import React, { useState } from 'react';
import { Avatar } from './util';
import renderMarkdown from './markdown';
import { emojiByName } from './emojiData';
import Dropdown from '@/components/ui/Dropdown';

function Scrim({ children, onClose }) {
  return (
    <div className="lc-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      {children}
    </div>
  );
}

export function CreateChannelModal({ roster = [], categories = [], me, onCreate, onClose }) {
  const [name, setName] = useState('');
  const [topic, setTopic] = useState('');
  const [photo, setPhoto] = useState('');
  const [priv, setPriv] = useState(false);
  const [categoryId, setCategoryId] = useState(categories[0] ? categories[0].id : '');
  const [members, setMembers] = useState(new Set());
  const toggle = (id) => setMembers((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const submit = () => {
    if (!name.trim()) return;
    onCreate({ name: name.trim(), topic: topic.trim(), photo: photo.trim(), is_private: priv, category_id: categoryId,
      member_ids: priv ? Array.from(members) : [] });
  };
  return (
    <Scrim onClose={onClose}>
      <div className="lc-modal" onMouseDown={(e) => e.stopPropagation()}>
        <div className="lc-modal-head"><h3>Create channel</h3><p>Channels are where your team talks.</p></div>
        <div className="lc-modal-body">
          <div className="lc-field"><label>Channel name</label>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 20, color: 'var(--lc-muted)' }}>{priv ? '🔒' : '#'}</span>
              <input className="lc-input" autoFocus placeholder="new-channel" value={name} onChange={(e) => setName(e.target.value)} />
            </div>
          </div>
          <div className="lc-field"><label>Topic (optional)</label>
            <input className="lc-input" placeholder="What's this channel about?" value={topic} onChange={(e) => setTopic(e.target.value)} />
          </div>
          <div className="lc-field"><label>Photo URL (optional)</label>
            <input className="lc-input" placeholder="https://… shown on the channel row and details" value={photo} onChange={(e) => setPhoto(e.target.value)} />
          </div>
          {categories.length > 0 && (
            <div className="lc-field"><label>Category</label>
              <Dropdown value={categoryId} onChange={setCategoryId}
                options={[{ value: '', label: 'No category' }].concat(categories.map((c) => ({ value: c.id, label: c.name })))} />
            </div>
          )}
          <div className="lc-toggle-row">
            <div><div style={{ fontWeight: 600, color: 'var(--ink)' }}>🔒 Private channel</div>
              <div style={{ fontSize: 12, color: 'var(--lc-muted)' }}>Only selected members and admins can see this channel.</div></div>
            <button className={`lc-toggle ${priv ? 'lc-on' : ''}`} onClick={() => setPriv((p) => !p)} />
          </div>
          {priv && (
            <div className="lc-field"><label>Who can access</label>
              <div className="lc-memberpick">
                {roster.filter((u) => u.id !== me).map((u) => (
                  <div className="lc-mp-row" key={u.id} onClick={() => toggle(u.id)}>
                    <Avatar name={u.name} id={u.id} avatar={u.avatar} seed={u.email || u.name} size={28} />
                    <span className="lc-mp-name">{u.name}</span>
                    <span className={`lc-mp-check ${members.has(u.id) ? 'lc-on' : ''}`}>{members.has(u.id) ? '✓' : ''}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
        <div className="lc-modal-foot">
          <button className="lc-btn lc-btn--ghost" onClick={onClose}>Cancel</button>
          <button className="lc-btn lc-btn--primary" disabled={!name.trim()} onClick={submit}>Create channel</button>
        </div>
      </div>
    </Scrim>
  );
}

export function NewConversationModal({ roster = [], me, onClose, onOpenDM, onCreateGroup }) {
  const [picked, setPicked] = useState(new Set());
  const [q, setQ] = useState('');
  const [name, setName] = useState('');
  const list = roster.filter((u) => u.id !== me && (!q || (u.name || '').toLowerCase().includes(q.toLowerCase())));
  const toggle = (id) => setPicked((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const ids = Array.from(picked);
  const submit = () => {
    if (ids.length === 0) return;
    if (ids.length === 1) onOpenDM(ids[0]);
    else onCreateGroup(ids, name.trim());
  };
  return (
    <Scrim onClose={onClose}>
      <div className="lc-modal" onMouseDown={(e) => e.stopPropagation()}>
        <div className="lc-modal-head"><h3>{ids.length >= 2 ? 'New group' : 'New message'}</h3>
          <p>{ids.length >= 2 ? `Start a group with ${ids.length} people` : 'Pick someone to message — add more to make a group.'}</p></div>
        <div className="lc-modal-body">
          {ids.length > 0 && (
            <div className="lc-chips">
              {ids.map((id) => { const u = roster.find((x) => x.id === id) || {}; return (
                <span className="lc-chip" key={id}>{u.name}<button onClick={() => toggle(id)}>✕</button></span>); })}
            </div>
          )}
          {ids.length >= 2 && (
            <div className="lc-field"><label>Group name (optional)</label>
              <input className="lc-input" placeholder="e.g. Launch crew" value={name} onChange={(e) => setName(e.target.value)} /></div>
          )}
          <input className="lc-input" placeholder="Search members" value={q} onChange={(e) => setQ(e.target.value)} style={{ marginBottom: 8 }} />
          <div className="lc-memberpick">
            {list.map((u) => (
              <div className="lc-mp-row" key={u.id} onClick={() => toggle(u.id)}>
                <Avatar name={u.name} id={u.id} avatar={u.avatar} seed={u.email || u.name} size={30} />
                <span className="lc-mp-name">{u.name}</span>
                <span className={`lc-mp-check ${picked.has(u.id) ? 'lc-on' : ''}`}>{picked.has(u.id) ? '✓' : ''}</span>
              </div>
            ))}
            {!list.length && <div className="lc-picker-note">No other members in this workspace yet.</div>}
          </div>
        </div>
        <div className="lc-modal-foot">
          <button className="lc-btn lc-btn--ghost" onClick={onClose}>Cancel</button>
          <button className="lc-btn lc-btn--primary" disabled={!ids.length} onClick={submit}>
            {ids.length >= 2 ? 'Create group' : 'Open DM'}
          </button>
        </div>
      </div>
    </Scrim>
  );
}

export function ForwardModal({ message, roster = [], channels = [], me, onClose, onForward }) {
  const [people, setPeople] = useState(new Set());
  const [chans, setChans] = useState(new Set());
  const tg = (set, setter) => (id) => setter((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const tgP = tg(people, setPeople);
  const tgC = tg(chans, setChans);
  const total = people.size + chans.size;
  const submit = () => { if (!total) return; onForward({ people: Array.from(people), channels: Array.from(chans) }, message); };
  return (
    <Scrim onClose={onClose}>
      <div className="lc-modal" onMouseDown={(e) => e.stopPropagation()}>
        <div className="lc-modal-head"><h3>Forward message</h3>
          <p>Forwarding to 2+ people creates a group chat.</p></div>
        <div className="lc-modal-body">
          <div style={{ background: 'var(--lc-sidebar)', border: '1px solid var(--lc-line)', borderRadius: 8, padding: '8px 12px', marginBottom: 12, fontSize: 14, color: 'var(--ink-2)', maxHeight: 90, overflow: 'hidden' }}>
            {message?.gif ? '🖼️ GIF' : message?.sticker ? '🏷️ Sticker' : renderMarkdown(message?.content || '(no text)', { emojiByName })}
          </div>
          {channels.length > 0 && <div className="lc-emoji-section-label">Channels</div>}
          <div className="lc-memberpick" style={{ maxHeight: 140 }}>
            {channels.map((c) => (
              <div className="lc-mp-row" key={c.id} onClick={() => tgC(c.id)}>
                <span style={{ width: 30, textAlign: 'center', fontSize: 18, color: 'var(--lc-muted)' }}>{c.is_private ? '🔒' : '#'}</span>
                <span className="lc-mp-name">{c.name}</span>
                <span className={`lc-mp-check ${chans.has(c.id) ? 'lc-on' : ''}`}>{chans.has(c.id) ? '✓' : ''}</span>
              </div>
            ))}
          </div>
          <div className="lc-emoji-section-label">People</div>
          <div className="lc-memberpick" style={{ maxHeight: 160 }}>
            {roster.filter((u) => u.id !== me).map((u) => (
              <div className="lc-mp-row" key={u.id} onClick={() => tgP(u.id)}>
                <Avatar name={u.name} id={u.id} avatar={u.avatar} seed={u.email || u.name} size={28} />
                <span className="lc-mp-name">{u.name}</span>
                <span className={`lc-mp-check ${people.has(u.id) ? 'lc-on' : ''}`}>{people.has(u.id) ? '✓' : ''}</span>
              </div>
            ))}
          </div>
        </div>
        <div className="lc-modal-foot">
          <button className="lc-btn lc-btn--ghost" onClick={onClose}>Cancel</button>
          <button className="lc-btn lc-btn--primary" disabled={!total} onClick={submit}>
            Forward{total ? ` (${total})` : ''}{people.size >= 2 ? ' → group' : ''}
          </button>
        </div>
      </div>
    </Scrim>
  );
}
