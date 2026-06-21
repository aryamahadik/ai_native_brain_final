'use client';

/*
  MeetingRoom — the in-app video-call popup, powered by livekit-client (no external tab). A full-screen
  modal with a participant grid + a control bar (mic · camera · screen-share · leave; organizer also gets
  End-for-all). Handles every state: connecting, connected, device-permission errors, a participant
  joining/leaving, mute/unmute, active-speaker highlight, and disconnect. Cleans the room up on close.
*/

import { useEffect, useRef, useState, useCallback } from 'react';
import { Room, RoomEvent, Track } from 'livekit-client';
import './meeting.css';

const I = {
  mic: <path d="M12 3a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3zM5 11a7 7 0 0 0 14 0M12 18v3" />,
  micOff: <><path d="M9 9V6a3 3 0 0 1 5.1-2.1M15 11.5V12a3 3 0 0 1-4.6 2.5M5 11a7 7 0 0 0 10.5 6.1M12 18v3" /><path d="M4 4l16 16" /></>,
  cam: <><rect x="3" y="6" width="13" height="12" rx="2" /><path d="m21 8-5 4 5 4V8z" /></>,
  camOff: <><path d="M16 16H5a2 2 0 0 1-2-2V8M8 6h8a2 2 0 0 1 2 2v3l3-3v8M4 4l16 16" /></>,
  share: <><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M8 20h8M12 16v4" /></>,
  shareOn: <><rect x="3" y="4" width="18" height="12" rx="2" /><path d="m9 11 3-3 3 3M12 8v5" /></>,
  leave: <path d="M16 17l5-5-5-5M21 12H9M13 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h7" />,
};
function Ic({ k, size = 20, fill = false }) {
  return <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{I[k]}</svg>;
}

function Tile({ participant, track, isLocal, speaking }) {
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
      <div className="mtg-tile-bar">
        <span className="mtg-tile-name">{name}{isLocal ? ' (you)' : ''}</span>
        {!micOn && <span className="mtg-tile-muted"><Ic k="micOff" size={13} /></span>}
      </div>
    </div>
  );
}

export default function MeetingRoom({ join, isOrganizer, onEndForAll, onClose }) {
  const roomRef = useRef(null);                            // the LIVE room — a fresh one per mount
  const [status, setStatus] = useState('connecting');     // connecting | connected | error | ended
  const [error, setError] = useState('');
  const [tiles, setTiles] = useState([]);
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(true);
  const [sharing, setSharing] = useState(false);
  const [speakers, setSpeakers] = useState(() => new Set());
  const audioRef = useRef(null);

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

  useEffect(() => {
    let alive = true;
    // ALWAYS a fresh Room per mount — never reuse a disconnected one. React StrictMode double-mounts in
    // dev (mount → cleanup-disconnect → mount), and reconnecting a closed Room throws "PC manager is
    // closed". A brand-new instance each run sidesteps that entirely.
    const room = new Room({ adaptiveStream: true, dynacast: true });
    roomRef.current = room;
    setStatus('connecting'); setError('');
    const onUpdate = () => { if (alive) rebuild(room); };
    const onAudio = (track) => {
      // attach remote audio to a hidden sink so people are heard
      if (track.kind === 'audio' && audioRef.current) { try { track.attach(audioRef.current); } catch { /* ignore */ } }
    };
    room
      .on(RoomEvent.ParticipantConnected, onUpdate)
      .on(RoomEvent.ParticipantDisconnected, onUpdate)
      .on(RoomEvent.TrackSubscribed, (t) => { onAudio(t); onUpdate(); })
      .on(RoomEvent.TrackUnsubscribed, onUpdate)
      .on(RoomEvent.LocalTrackPublished, onUpdate)
      .on(RoomEvent.LocalTrackUnpublished, onUpdate)
      .on(RoomEvent.TrackMuted, onUpdate)
      .on(RoomEvent.TrackUnmuted, onUpdate)
      .on(RoomEvent.ActiveSpeakersChanged, (spk) => { if (alive) setSpeakers(new Set((spk || []).map((s) => s.identity))); })
      .on(RoomEvent.Disconnected, () => { if (alive) setStatus((s) => (s === 'connected' ? 'ended' : s)); });

    (async () => {
      try {
        await room.connect(join.url, join.token);
        if (!alive) { try { room.disconnect(); } catch { /* ignore */ } return; }  // unmounted mid-connect
        setStatus('connected');
        // best-effort enable mic+cam; a denied permission just leaves them off (no crash)
        try { await room.localParticipant.setMicrophoneEnabled(true); } catch { /* denied */ }
        try { await room.localParticipant.setCameraEnabled(true); } catch { /* denied */ }
        if (alive) rebuild(room);
      } catch (e) {
        if (alive) { setError(e?.message || 'Could not connect to the meeting.'); setStatus('error'); }
        try { room.disconnect(); } catch { /* ignore */ }
      }
    })();
    return () => { alive = false; roomRef.current = null; try { room.disconnect(); } catch { /* ignore */ } };
  }, [join, rebuild]);

  const toggleMic = async () => { const r = roomRef.current; if (!r) return; const v = !micOn; setMicOn(v); try { await r.localParticipant.setMicrophoneEnabled(v); } catch { setMicOn(!v); } };
  const toggleCam = async () => { const r = roomRef.current; if (!r) return; const v = !camOn; setCamOn(v); try { await r.localParticipant.setCameraEnabled(v); } catch { setCamOn(!v); } };
  const toggleShare = async () => { const r = roomRef.current; if (!r) return; const v = !sharing; setSharing(v); try { await r.localParticipant.setScreenShareEnabled(v); } catch { setSharing(!v); } };
  const leave = () => { try { roomRef.current?.disconnect(); } catch { /* ignore */ } onClose && onClose(); };
  const endAll = async () => { try { await (onEndForAll && onEndForAll()); } catch { /* ignore */ } try { roomRef.current?.disconnect(); } catch { /* ignore */ } onClose && onClose(); };

  return (
    <div className="mtg-overlay" role="dialog" aria-modal="true" aria-label="Meeting">
      <div className="mtg-window">
        <header className="mtg-head">
          <span className="mtg-title">{join.title || 'Meeting'}</span>
          <span className="mtg-count">{status === 'connected' ? `${tiles.length} in call` : ''}</span>
          <button className="mtg-x" onClick={leave} aria-label="Leave">✕</button>
        </header>

        <div className="mtg-body">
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
          {(status === 'connected') && (
            <div className={`mtg-grid n${Math.min(tiles.length, 9)}`}>
              {tiles.map((t) => (
                <Tile key={t.id} participant={t.participant} track={t.track} isLocal={t.isLocal} speaking={speakers.has(t.participant.identity)} />
              ))}
            </div>
          )}
        </div>

        <footer className="mtg-bar">
          <button className={`mtg-ctrl${micOn ? '' : ' off'}`} onClick={toggleMic} disabled={status !== 'connected'} title={micOn ? 'Mute' : 'Unmute'}><Ic k={micOn ? 'mic' : 'micOff'} /></button>
          <button className={`mtg-ctrl${camOn ? '' : ' off'}`} onClick={toggleCam} disabled={status !== 'connected'} title={camOn ? 'Turn camera off' : 'Turn camera on'}><Ic k={camOn ? 'cam' : 'camOff'} /></button>
          <button className={`mtg-ctrl${sharing ? ' on' : ''}`} onClick={toggleShare} disabled={status !== 'connected'} title={sharing ? 'Stop sharing' : 'Share screen'}><Ic k={sharing ? 'shareOn' : 'share'} /></button>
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
