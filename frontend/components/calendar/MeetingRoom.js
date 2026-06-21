'use client';

/*
  MeetingRoom — the in-app video-call (livekit-client, no external tab). A premium, Google-Meet-grade room:
  participant grid + active-speaker, a right-docked LIVE CHAT panel, emoji REACTIONS, RAISE HAND, live
  CAPTIONS, and (organizer-only) a RECORD-TRANSCRIPT toggle with a consent pill for everyone.

  Chat / reactions / raise-hand / captions all ride the LiveKit DATA CHANNEL (canPublishData is granted on
  every token) — no backend round-trip for the live layer. When recording is on, each participant's browser
  transcribes its OWN speech (Web Speech API) → publishes a live caption AND POSTs it to the transcript
  buffer; on the last person leaving (and on organizer End-for-all / the LiveKit room_finished webhook) the
  server assembles + routes the transcript (→ a dated Pages page + the linked initiative). Idempotent.
*/

import { useEffect, useRef, useState, useCallback } from 'react';
import { Room, RoomEvent, Track } from 'livekit-client';
import { setRecording as apiSetRecording, postCaption, finalizeMeeting } from '@/lib/meetingsApi';
import { createTranscriber, speechSupported } from '@/lib/meetingTranscribe';
import { toast } from '@/lib/notify';
import './meeting.css';

const REACTION_EMOJI = ['👍', '❤️', '😂', '🎉', '👏', '😮', '🙌', '🔥'];
const CAP_TOPIC = 'caption', CHAT_TOPIC = 'chat', REACT_TOPIC = 'reaction', HAND_TOPIC = 'hand', REC_TOPIC = 'recording';

const I = {
  mic: <path d="M12 3a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3zM5 11a7 7 0 0 0 14 0M12 18v3" />,
  micOff: <><path d="M9 9V6a3 3 0 0 1 5.1-2.1M15 11.5V12a3 3 0 0 1-4.6 2.5M5 11a7 7 0 0 0 10.5 6.1M12 18v3" /><path d="M4 4l16 16" /></>,
  cam: <><rect x="3" y="6" width="13" height="12" rx="2" /><path d="m21 8-5 4 5 4V8z" /></>,
  camOff: <><path d="M16 16H5a2 2 0 0 1-2-2V8M8 6h8a2 2 0 0 1 2 2v3l3-3v8M4 4l16 16" /></>,
  share: <><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M8 20h8M12 16v4" /></>,
  shareOn: <><rect x="3" y="4" width="18" height="12" rx="2" /><path d="m9 11 3-3 3 3M12 8v5" /></>,
  leave: <path d="M16 17l5-5-5-5M21 12H9M13 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h7" />,
  chat: <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />,
  hand: <path d="M18 11V6a1.5 1.5 0 0 0-3 0M15 6V4.5a1.5 1.5 0 0 0-3 0V6m0 0V5a1.5 1.5 0 0 0-3 0v7m0 0-1.8-1.8a1.5 1.5 0 0 0-2.2 2L8 18a6 6 0 0 0 5 3h0a6 6 0 0 0 6-6v-4a1.5 1.5 0 0 0-3 0" />,
  smile: <><circle cx="12" cy="12" r="9" /><path d="M8 14a4 4 0 0 0 8 0M9 9h.01M15 9h.01" /></>,
  cc: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M9 10.5a2 2 0 1 0 0 3M16 10.5a2 2 0 1 0 0 3" /></>,
  rec: <circle cx="12" cy="12" r="6" />,
  send: <path d="M22 2 11 13M22 2l-7 20-4-9-9-4z" />,
  clip: <path d="M21 11.5 12.5 20a5 5 0 0 1-7-7l8.5-8.5a3.5 3.5 0 0 1 5 5L10 18a1.5 1.5 0 0 1-2-2l7.5-7.5" />,
};
function Ic({ k, size = 20 }) {
  return <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{I[k]}</svg>;
}

function Tile({ participant, track, isLocal, speaking, handUp }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (el && track) {
      try { track.attach(el); } catch { /* ignore */ }
      return () => { try { track.detach(el); } catch { /* ignore */ } };
    }
    return undefined;
  }, [track]);
  const name = participant?.name || participant?.identity || 'Guest';
  const micOn = participant ? participant.isMicrophoneEnabled : false;
  return (
    <div className={`mtg-tile${speaking ? ' speaking' : ''}`}>
      {track ? (
        <video ref={ref} autoPlay playsInline muted={isLocal} />
      ) : (
        <div className="mtg-tile-avatar">{(name[0] || '?').toUpperCase()}</div>
      )}
      {handUp && <span className="mtg-tile-hand" title={`${name} raised their hand`}>✋</span>}
      <div className="mtg-tile-bar">
        <span className="mtg-tile-name">{name}{isLocal ? ' (you)' : ''}</span>
        {!micOn && <span className="mtg-tile-muted"><Ic k="micOff" size={13} /></span>}
      </div>
    </div>
  );
}

function ChatPanel({ messages, draft, setDraft, onSend, onClose }) {
  const endRef = useRef(null);
  useEffect(() => { try { endRef.current?.scrollIntoView({ block: 'end' }); } catch { /* ignore */ } }, [messages.length]);
  return (
    <aside className="mtg-chat" aria-label="In-call messages">
      <header className="mtg-chat-head">
        <span>In-call messages</span>
        <button className="mtg-chat-x" onClick={onClose} aria-label="Close chat">✕</button>
      </header>
      <div className="mtg-chat-list">
        {messages.length === 0 && <div className="mtg-chat-empty">Messages can be seen by everyone in the call.</div>}
        {messages.map((m) => (
          <div key={m.id} className={`mtg-msg${m.self ? ' self' : ''}`}>
            <div className="mtg-msg-meta"><span className="mtg-msg-name">{m.self ? 'You' : m.name}</span><span className="mtg-msg-time">{m.time}</span></div>
            <div className="mtg-msg-text">{m.text}</div>
          </div>
        ))}
        <div ref={endRef} />
      </div>
      <form className="mtg-chat-compose" onSubmit={(e) => { e.preventDefault(); onSend(); }}>
        {/* file upload — PLACEHOLDER ONLY (not wired yet) */}
        <button type="button" className="mtg-chat-clip" disabled title="File sharing — coming soon" aria-label="Attach a file (coming soon)"><Ic k="clip" size={18} /></button>
        <input className="mtg-chat-input" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Send a message" maxLength={2000} />
        <button type="submit" className="mtg-chat-send" disabled={!draft.trim()} aria-label="Send"><Ic k="send" size={18} /></button>
      </form>
    </aside>
  );
}

export default function MeetingRoom({ join, eid, isOrganizer, onEndForAll, onClose }) {
  const roomRef = useRef(null);
  const [status, setStatus] = useState('connecting');     // connecting | connected | error | ended
  const [error, setError] = useState('');
  const [tiles, setTiles] = useState([]);
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(true);
  const [sharing, setSharing] = useState(false);
  const [speakers, setSpeakers] = useState(() => new Set());
  const audioRef = useRef(null);

  // live layer (over the data channel)
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState('');
  const [chatOpen, setChatOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const [hands, setHands] = useState(() => new Set());     // identities with a raised hand
  const [reactions, setReactions] = useState([]);          // transient floating {key, emoji, name}
  const [captions, setCaptions] = useState([]);            // recent {key, name, text}
  const [showCaptions, setShowCaptions] = useState(true);
  const [reactOpen, setReactOpen] = useState(false);
  const [recording, setRecording] = useState(!!join.recording);
  const recordedEverRef = useRef(!!join.recording);
  const transcriberRef = useRef(null);
  const canRecord = !!join.can_record;
  const myId = join.identity;
  const myName = join.name || 'You';

  // overtime nudge: when the scheduled end passes, show a dismissible "time's up" banner — the meeting
  // keeps going (productivity reminder only, matches the inbox nudge the scheduler sends).
  const endMs = useRef(join.ends_at ? Date.parse(join.ends_at) : 0).current;
  const [overtime, setOvertime] = useState(false);
  const [otDismissed, setOtDismissed] = useState(false);
  useEffect(() => {
    if (!endMs) return undefined;
    const check = () => setOvertime(Date.now() > endMs);
    check();
    const t = setInterval(check, 15000);
    return () => clearInterval(t);
  }, [endMs]);

  const enc = useRef(new TextEncoder());
  const dec = useRef(new TextDecoder());
  const publish = useCallback((topic, obj, reliable = true) => {
    const r = roomRef.current;
    if (!r || !r.localParticipant) return;
    try { r.localParticipant.publishData(enc.current.encode(JSON.stringify(obj)), { reliable, topic }); }
    catch { /* not connected yet */ }
  }, []);

  const pushReaction = useCallback((emoji, name) => {
    const key = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    setReactions((rs) => [...rs, { key, emoji, name }].slice(-12));
    setTimeout(() => setReactions((rs) => rs.filter((x) => x.key !== key)), 3600);
  }, []);
  const pushCaption = useCallback((name, text) => {
    const key = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    setCaptions((cs) => [...cs, { key, name, text }].slice(-4));
  }, []);

  const rebuild = useCallback((room) => {
    if (!room) return;
    const list = [];
    const add = (p, isLocal) => {
      let vid = null, screen = null;
      p.trackPublications.forEach((pub) => {
        if (!pub.track) return;
        if (pub.source === Track.Source.ScreenShare) screen = pub.track;
        else if (pub.source === Track.Source.Camera) vid = pub.track;
      });
      list.push({ id: p.identity + (isLocal ? ':l' : ''), participant: p, track: screen || vid, isLocal });
    };
    add(room.localParticipant, true);
    room.remoteParticipants.forEach((p) => add(p, false));
    setTiles(list);
    setMicOn(room.localParticipant.isMicrophoneEnabled);
    setCamOn(room.localParticipant.isCameraEnabled);
  }, []);

  // ── connect ────────────────────────────────────────────────────────────────
  useEffect(() => {
    let alive = true;
    const room = new Room({ adaptiveStream: true, dynacast: true });
    roomRef.current = room;
    setStatus('connecting'); setError('');

    const onUpdate = () => { if (alive) rebuild(room); };
    const onAudio = (track) => {
      if (track.kind === 'audio' && audioRef.current) { try { track.attach(audioRef.current); } catch { /* ignore */ } }
    };
    const onData = (payload, participant, _kind, topic) => {
      if (!alive) return;
      let msg;
      try { msg = JSON.parse(dec.current.decode(payload)); } catch { return; }
      const who = participant?.name || participant?.identity || 'Guest';
      const idn = participant?.identity || '';
      if (topic === CHAT_TOPIC && msg.text) {
        const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        setMessages((ms) => [...ms, { id: `${idn}_${Date.now()}`, name: who, text: String(msg.text).slice(0, 2000), time, self: false }]);
        setChatOpen((open) => { if (!open) setUnread((u) => u + 1); return open; });
      } else if (topic === REACT_TOPIC && msg.emoji) {
        pushReaction(String(msg.emoji).slice(0, 8), who);
      } else if (topic === HAND_TOPIC) {
        setHands((hs) => { const n = new Set(hs); if (msg.raised) n.add(idn); else n.delete(idn); return n; });
      } else if (topic === CAP_TOPIC && msg.text) {
        pushCaption(who, String(msg.text).slice(0, 400));
      } else if (topic === REC_TOPIC) {
        setRecording(!!msg.on);
        if (msg.on) recordedEverRef.current = true;
      }
    };

    room
      .on(RoomEvent.ParticipantConnected, onUpdate)
      .on(RoomEvent.ParticipantDisconnected, (p) => { setHands((hs) => { const n = new Set(hs); n.delete(p?.identity); return n; }); onUpdate(); })
      .on(RoomEvent.TrackSubscribed, (t) => { onAudio(t); onUpdate(); })
      .on(RoomEvent.TrackUnsubscribed, onUpdate)
      .on(RoomEvent.LocalTrackPublished, onUpdate)
      .on(RoomEvent.LocalTrackUnpublished, onUpdate)
      .on(RoomEvent.TrackMuted, onUpdate)
      .on(RoomEvent.TrackUnmuted, onUpdate)
      .on(RoomEvent.ActiveSpeakersChanged, (spk) => { if (alive) setSpeakers(new Set((spk || []).map((s) => s.identity))); })
      .on(RoomEvent.DataReceived, onData)
      .on(RoomEvent.Disconnected, () => { if (alive) setStatus((s) => (s === 'connected' ? 'ended' : s)); });

    (async () => {
      try {
        await room.connect(join.url, join.token);
        if (!alive) { try { room.disconnect(); } catch { /* ignore */ } return; }
        setStatus('connected');
        try { await room.localParticipant.setMicrophoneEnabled(true); } catch { /* denied */ }
        try { await room.localParticipant.setCameraEnabled(true); } catch { /* denied */ }
        if (alive) rebuild(room);
      } catch (e) {
        if (alive) { setError(e?.message || 'Could not connect to the meeting.'); setStatus('error'); }
        try { room.disconnect(); } catch { /* ignore */ }
      }
    })();

    return () => { alive = false; roomRef.current = null; try { room.disconnect(); } catch { /* ignore */ } };
  }, [join, rebuild, pushReaction, pushCaption]);

  // ── transcript capture: when recording is on + connected, transcribe MY OWN speech ──
  useEffect(() => {
    if (status !== 'connected' || !recording) return undefined;
    if (!speechSupported()) return undefined;
    const t = createTranscriber({
      onFinal: (text) => {
        publish(CAP_TOPIC, { name: myName, text }, false);   // live caption to everyone
        pushCaption(myName, text);                            // and to me (no self-echo on the channel)
        postCaption(eid, text).then((r) => {                  // persist to the transcript buffer
          if (r && r.ok === false && r.error === 'recording-off') setRecording(false);
        });
      },
    });
    if (!t) return undefined;
    transcriberRef.current = t;
    t.start();
    return () => { try { t.stop(); } catch { /* ignore */ } transcriberRef.current = null; };
  }, [status, recording, eid, myName, publish, pushCaption]);

  // ── controls ─────────────────────────────────────────────────────────────────
  const toggleMic = async () => { const r = roomRef.current; if (!r) return; const v = !micOn; setMicOn(v); try { await r.localParticipant.setMicrophoneEnabled(v); } catch { setMicOn(!v); } };
  const toggleCam = async () => { const r = roomRef.current; if (!r) return; const v = !camOn; setCamOn(v); try { await r.localParticipant.setCameraEnabled(v); } catch { setCamOn(!v); } };
  const toggleShare = async () => { const r = roomRef.current; if (!r) return; const v = !sharing; setSharing(v); try { await r.localParticipant.setScreenShareEnabled(v); } catch { setSharing(!v); } };

  const sendChat = () => {
    const text = draft.trim();
    if (!text) return;
    const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    setMessages((ms) => [...ms, { id: `me_${Date.now()}`, name: myName, text, time, self: true }]);
    publish(CHAT_TOPIC, { text }, true);
    setDraft('');
  };
  const toggleChat = () => { setChatOpen((o) => { if (!o) setUnread(0); return !o; }); };

  const handUp = hands.has(myId);
  const toggleHand = () => {
    const v = !handUp;
    setHands((hs) => { const n = new Set(hs); if (v) n.add(myId); else n.delete(myId); return n; });
    publish(HAND_TOPIC, { raised: v }, true);
  };

  const react = (emoji) => { pushReaction(emoji, myName); publish(REACT_TOPIC, { emoji }, false); setReactOpen(false); };

  const toggleRecording = async () => {
    if (!canRecord) return;
    const v = !recording;
    setRecording(v); if (v) recordedEverRef.current = true;
    publish(REC_TOPIC, { on: v }, true);
    try { await apiSetRecording(eid, v); }
    catch (e) { setRecording(!v); publish(REC_TOPIC, { on: !v }, true); toast(e?.message || 'Could not change recording', { type: 'error' }); }
  };

  // finalize the transcript when the LAST person leaves (organizer End-for-all + the LiveKit webhook also
  // trigger it server-side; this covers "everyone just leaves"). Idempotent server-side.
  const maybeFinalize = (beacon = false) => {
    try {
      const r = roomRef.current;
      const lastOut = !r || (r.remoteParticipants && r.remoteParticipants.size === 0);
      if (recordedEverRef.current && lastOut) finalizeMeeting(eid, { beacon });
    } catch { /* ignore */ }
  };
  const leave = () => { maybeFinalize(false); try { roomRef.current?.disconnect(); } catch { /* ignore */ } onClose && onClose(); };
  const endAll = async () => {
    try { await (onEndForAll && onEndForAll()); } catch { /* ignore */ }   // server /end also routes the transcript
    try { roomRef.current?.disconnect(); } catch { /* ignore */ }
    onClose && onClose();
  };

  // tab-close fallback for the last participant
  useEffect(() => {
    const onUnload = () => maybeFinalize(true);
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, [eid]);   // eslint-disable-line react-hooks/exhaustive-deps

  const handsCount = hands.size;

  return (
    <div className="mtg-overlay" role="dialog" aria-modal="true" aria-label="Meeting">
      <div className={`mtg-window${chatOpen ? ' chat-open' : ''}`}>
        <header className="mtg-head">
          <span className="mtg-title">{join.title || 'Meeting'}</span>
          {recording && <span className="mtg-recpill" title="This meeting is being transcribed"><span className="mtg-recdot" /> Recording</span>}
          <span className="mtg-count">{status === 'connected' ? `${tiles.length} in call` : ''}</span>
          <button className="mtg-x" onClick={leave} aria-label="Leave">✕</button>
        </header>

        <div className="mtg-body">
          <div className="mtg-stage">
            {status === 'connected' && overtime && !otDismissed && (
              <div className="mtg-overtime" role="status">
                <span>⏰ Scheduled time is up — wrap up or keep going.</span>
                <button className="mtg-overtime-x" onClick={() => setOtDismissed(true)} aria-label="Dismiss">✕</button>
              </div>
            )}
            {status === 'connecting' && <div className="mtg-state"><span className="mtg-spin" /> Connecting…</div>}
            {status === 'error' && (
              <div className="mtg-state mtg-state--err">
                <div>Couldn’t connect to the meeting.</div>
                <div className="mtg-state-sub">{error}</div>
                <button className="mtg-retrybtn" onClick={leave}>Close</button>
              </div>
            )}
            {status === 'ended' && (
              <div className="mtg-state">
                <div>The meeting has ended.</div>
                <button className="mtg-retrybtn" onClick={leave}>Close</button>
              </div>
            )}
            {status === 'connected' && (
              <div className={`mtg-grid n${Math.min(tiles.length, 9)}`}>
                {tiles.map((t) => (
                  <Tile key={t.id} participant={t.participant} track={t.track} isLocal={t.isLocal}
                        speaking={speakers.has(t.participant.identity)} handUp={hands.has(t.participant.identity)} />
                ))}
              </div>
            )}

            {/* floating reactions */}
            <div className="mtg-reactions" aria-hidden="true">
              {reactions.map((r) => (
                <span key={r.key} className="mtg-react-float">{r.emoji}<i className="mtg-react-name">{r.name}</i></span>
              ))}
            </div>

            {/* live captions */}
            {showCaptions && captions.length > 0 && status === 'connected' && (
              <div className="mtg-captions" aria-live="polite">
                {captions.map((c) => (
                  <div key={c.key} className="mtg-cap-line"><b>{c.name}:</b> {c.text}</div>
                ))}
              </div>
            )}
          </div>

          {chatOpen && status === 'connected' && (
            <ChatPanel messages={messages} draft={draft} setDraft={setDraft} onSend={sendChat} onClose={() => setChatOpen(false)} />
          )}
        </div>

        <footer className="mtg-bar">
          <button className={`mtg-ctrl${micOn ? '' : ' off'}`} onClick={toggleMic} disabled={status !== 'connected'} title={micOn ? 'Mute' : 'Unmute'}><Ic k={micOn ? 'mic' : 'micOff'} /></button>
          <button className={`mtg-ctrl${camOn ? '' : ' off'}`} onClick={toggleCam} disabled={status !== 'connected'} title={camOn ? 'Turn camera off' : 'Turn camera on'}><Ic k={camOn ? 'cam' : 'camOff'} /></button>
          <button className={`mtg-ctrl${sharing ? ' on' : ''}`} onClick={toggleShare} disabled={status !== 'connected'} title={sharing ? 'Stop sharing' : 'Share screen'}><Ic k={sharing ? 'shareOn' : 'share'} /></button>

          <span className="mtg-bar-div" />

          <div className="mtg-react-wrap">
            <button className={`mtg-ctrl${reactOpen ? ' on' : ''}`} onClick={() => setReactOpen((o) => !o)} disabled={status !== 'connected'} title="Reactions"><Ic k="smile" /></button>
            {reactOpen && (
              <div className="mtg-react-tray">
                {REACTION_EMOJI.map((e) => <button key={e} className="mtg-react-btn" onClick={() => react(e)}>{e}</button>)}
              </div>
            )}
          </div>
          <button className={`mtg-ctrl${handUp ? ' on' : ''}`} onClick={toggleHand} disabled={status !== 'connected'} title={handUp ? 'Lower hand' : 'Raise hand'}>
            <Ic k="hand" />{handsCount > 0 && <span className="mtg-ctrl-badge">{handsCount}</span>}
          </button>
          <button className={`mtg-ctrl${showCaptions ? ' on' : ''}`} onClick={() => setShowCaptions((s) => !s)} disabled={status !== 'connected'} title={showCaptions ? 'Hide captions' : 'Show captions'}><Ic k="cc" /></button>
          {canRecord && (
            <button className={`mtg-ctrl mtg-rec${recording ? ' rec-on' : ''}`} onClick={toggleRecording} disabled={status !== 'connected'} title={recording ? 'Stop recording the transcript' : 'Record the transcript'}><Ic k="rec" size={16} /></button>
          )}
          <button className={`mtg-ctrl${chatOpen ? ' on' : ''}`} onClick={toggleChat} disabled={status !== 'connected'} title="Chat">
            <Ic k="chat" />{unread > 0 && <span className="mtg-ctrl-badge">{unread > 9 ? '9+' : unread}</span>}
          </button>

          <span className="mtg-bar-sp" />
          {isOrganizer && status === 'connected' && <button className="mtg-end" onClick={endAll} title="End for everyone">End for all</button>}
          <button className="mtg-leave" onClick={leave}><Ic k="leave" size={18} /> Leave</button>
        </footer>
      </div>
      {/* hidden sink so remote audio is heard even with no video tile focused */}
      <audio ref={audioRef} autoPlay style={{ display: 'none' }} />
    </div>
  );
}
