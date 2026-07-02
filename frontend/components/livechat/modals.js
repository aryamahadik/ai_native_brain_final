'use client';
// Live-chat modals — re-skinned onto atmos-ui (Path A: data/state/handlers UNCHANGED,
// only presentation swapped). Buttons → atmos Button; the private toggle → atmos Switch;
// the recipient chips → atmos Chip; the category picker → atmos Select (never native).
// The structural modal/scrim/field/memberpick classes are kept (page geometry).
import React, { useState } from 'react';
import { Avatar } from './util';
import renderMarkdown from './markdown';
import { emojiByName } from './emojiData';
import Icon from './icons';
import { Button, Switch, Chip, Select } from '@/components/atmos-ui';

function Scrim({ children, onClose }) {
  return (
    <div  onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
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
      <div  onMouseDown={(e) => e.stopPropagation()}>
        <div ><h3>Create channel</h3><p>Channels are where your team talks.</p></div>
        <div >
          <div ><label>Channel name</label>
            <div >
              <span  >{priv ? <Icon name="lock" size={17} /> : <Icon name="hash" size={17} />}</span>
              <input  autoFocus placeholder="new-channel" value={name} onChange={(e) => setName(e.target.value)} />
            </div>
          </div>
          <div ><label>Topic (optional)</label>
            <input  placeholder="What's this channel about?" value={topic} onChange={(e) => setTopic(e.target.value)} />
          </div>
          <div ><label>Photo URL (optional)</label>
            <input  placeholder="https://… shown on the channel row and details" value={photo} onChange={(e) => setPhoto(e.target.value)} />
          </div>
          {categories.length > 0 && (
            <div ><label>Category</label>
              <Select value={categoryId} onChange={setCategoryId} placeholder="No category"
                options={[{ value: '', label: 'No category' }].concat(categories.map((c) => ({ value: c.id, label: c.name })))} />
            </div>
          )}
          <div >
            <div><div ><Icon name="lock" size={13}  /> Private channel</div>
              <div >Only selected members and admins can see this channel.</div></div>
            <Switch checked={priv} onChange={setPriv} />
          </div>
          {priv && (
            <div ><label>Who can access</label>
              <div >
                {roster.filter((u) => u.id !== me).map((u) => (
                  <div  key={u.id} onClick={() => toggle(u.id)}>
                    <Avatar name={u.name} id={u.id} avatar={u.avatar} seed={u.email || u.name} size={28} />
                    <span >{u.name}</span>
                    <span >{members.has(u.id) ? <Icon name="check" size={13} /> : ''}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
        <div >
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="accent" pill disabled={!name.trim()} onClick={submit}>Create channel</Button>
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
      <div  onMouseDown={(e) => e.stopPropagation()}>
        <div ><h3>{ids.length >= 2 ? 'New group' : 'New message'}</h3>
          <p>{ids.length >= 2 ? `Start a group with ${ids.length} people` : 'Pick someone to message — add more to make a group.'}</p></div>
        <div >
          {ids.length > 0 && (
            <div >
              {ids.map((id) => { const u = roster.find((x) => x.id === id) || {}; return (
                <Chip key={id} onClose={() => toggle(id)}>{u.name}</Chip>); })}
            </div>
          )}
          {ids.length >= 2 && (
            <div ><label>Group name (optional)</label>
              <input  placeholder="e.g. Launch crew" value={name} onChange={(e) => setName(e.target.value)} /></div>
          )}
          <input  placeholder="Search members" value={q} onChange={(e) => setQ(e.target.value)}  />
          <div >
            {list.map((u) => (
              <div  key={u.id} onClick={() => toggle(u.id)}>
                <Avatar name={u.name} id={u.id} avatar={u.avatar} seed={u.email || u.name} size={30} />
                <span >{u.name}</span>
                <span >{picked.has(u.id) ? <Icon name="check" size={13} /> : ''}</span>
              </div>
            ))}
            {!list.length && <div >No other members in this workspace yet.</div>}
          </div>
        </div>
        <div >
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="accent" pill disabled={!ids.length} onClick={submit}>
            {ids.length >= 2 ? 'Create group' : 'Open DM'}
          </Button>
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
      <div  onMouseDown={(e) => e.stopPropagation()}>
        <div ><h3>Forward message</h3>
          <p>Forwarding to 2+ people creates a group chat.</p></div>
        <div >
          <div >
            {message?.gif ? <span><Icon name="file" size={13}  /> GIF</span>
              : message?.sticker ? <span><Icon name="smiley" size={13}  /> Sticker</span>
              : renderMarkdown(message?.content || '(no text)', { emojiByName })}
          </div>
          {channels.length > 0 && <div >Channels</div>}
          <div  >
            {channels.map((c) => (
              <div  key={c.id} onClick={() => tgC(c.id)}>
                <span  >{c.is_private ? <Icon name="lock" size={16} /> : <Icon name="hash" size={16} />}</span>
                <span >{c.name}</span>
                <span >{chans.has(c.id) ? <Icon name="check" size={13} /> : ''}</span>
              </div>
            ))}
          </div>
          <div >People</div>
          <div  >
            {roster.filter((u) => u.id !== me).map((u) => (
              <div  key={u.id} onClick={() => tgP(u.id)}>
                <Avatar name={u.name} id={u.id} avatar={u.avatar} seed={u.email || u.name} size={28} />
                <span >{u.name}</span>
                <span >{people.has(u.id) ? <Icon name="check" size={13} /> : ''}</span>
              </div>
            ))}
          </div>
        </div>
        <div >
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="accent" pill disabled={!total} onClick={submit}>
            Forward{total ? ` (${total})` : ''}{people.size >= 2 ? ' → group' : ''}
          </Button>
        </div>
      </div>
    </Scrim>
  );
}
