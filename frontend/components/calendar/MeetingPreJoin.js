'use client';

/*
  MeetingPreJoin — the "green room" shown BEFORE connecting (Google Meet / Zoom pattern): a live
  self-preview, a mic level meter, camera/mic toggles + device pickers, then Join.

  Why it exists: joining blind is the #1 call-quality complaint — people discover a dead mic or the
  wrong camera once everyone is watching. Here they see themselves, pick devices, and enter muted if
  they want; the chosen state is handed to the room so it connects with exactly those settings.

  IMPORTANT: the preview stream is fully STOPPED before onJoin fires — some OSes/browsers give a
  camera to only one consumer, so a live preview track would make the room's own capture fail.
*/

import { useCallback, useEffect, useRef, useState } from 'react';
import { Icon } from '@/components/atmos-ui';
import { Avatar } from '@/lib/avatars';

export default function MeetingPreJoin({ title, name, avatar, onJoin, onCancel }) {
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const rafRef = useRef(0);
  const audioCtxRef = useRef(null);

  const [camOn, setCamOn] = useState(true);
  const [micOn, setMicOn] = useState(true);
  const [devices, setDevices] = useState({ cams: [], mics: [] });
  const [camId, setCamId] = useState('');
  const [micId, setMicId] = useState('');
  const [level, setLevel] = useState(0);          // 0..1 mic level for the meter
  const [err, setErr] = useState('');
  const [ready, setReady] = useState(false);

  const stop = useCallback(() => {
    if (rafRef.current) { cancelAnimationFrame(rafRef.current); rafRef.current = 0; }
    setLevel(0);                      // the meter must not stay lit after the stream is torn down
    try { audioCtxRef.current?.close(); } catch { /* ignore */ }
    audioCtxRef.current = null;
    const s = streamRef.current;
    streamRef.current = null;
    if (s) { try { s.getTracks().forEach((t) => t.stop()); } catch { /* ignore */ } }
  }, []);

  // (re)open the preview whenever the chosen device or the on/off toggles change
  useEffect(() => {
    let dead = false;
    (async () => {
      stop();
      if (!camOn && !micOn) { setReady(true); return; }
      try {
        const s = await navigator.mediaDevices.getUserMedia({
          video: camOn ? (camId ? { deviceId: { exact: camId } } : true) : false,
          audio: micOn ? (micId ? { deviceId: { exact: micId } } : true) : false,
        });
        if (dead) { s.getTracks().forEach((t) => t.stop()); return; }
        streamRef.current = s;
        setErr('');
        setReady(true);
        if (videoRef.current && camOn) { videoRef.current.srcObject = s; try { await videoRef.current.play(); } catch { /* autoplay guard */ } }
        // enumerate only AFTER permission so the labels are populated
        try {
          const list = await navigator.mediaDevices.enumerateDevices();
          if (!dead) {
            setDevices({
              cams: list.filter((d) => d.kind === 'videoinput'),
              mics: list.filter((d) => d.kind === 'audioinput'),
            });
          }
        } catch { /* ignore */ }
        // live mic meter
        if (!dead && micOn && s.getAudioTracks().length) {
          try {
            const Ctx = window.AudioContext || window.webkitAudioContext;
            const ctx = new Ctx();
            audioCtxRef.current = ctx;
            const src = ctx.createMediaStreamSource(s);
            const an = ctx.createAnalyser();
            an.fftSize = 512;
            src.connect(an);
            const buf = new Uint8Array(an.frequencyBinCount);
            const tick = () => {
              an.getByteTimeDomainData(buf);
              let peak = 0;
              for (let i = 0; i < buf.length; i++) peak = Math.max(peak, Math.abs(buf[i] - 128) / 128);
              setLevel((p) => p * 0.7 + peak * 0.3);          // smooth
              rafRef.current = requestAnimationFrame(tick);
            };
            tick();
          } catch { /* meter is optional */ }
        }
      } catch (e) {
        if (dead) return;
        setReady(true);
        setErr(e && e.name === 'NotAllowedError'
          ? 'Camera / microphone permission was blocked. You can still join — others just won’t see or hear you.'
          : 'No camera or microphone found. You can still join and listen.');
      }
    })();
    return () => { dead = true; };
  }, [camOn, micOn, camId, micId, stop]);

  useEffect(() => stop, [stop]);

  const join = () => { stop(); onJoin({ micOn, camOn, camId, micId }); };

  return (
    <div className="mtg-pre">
      <div className="mtg-pre-stage">
        <div className={`mtg-pre-video${camOn && !err ? '' : ' is-off'}`}>
          <video ref={videoRef} autoPlay playsInline muted className="mtg-tile-video" />
          {(!camOn || err) && (
            <div className="mtg-pre-off">
              <Avatar id={avatar} seed={name || 'me'} size={92} rounded />
              <span>{camOn ? 'Camera unavailable' : 'Camera is off'}</span>
            </div>
          )}
          <div className="mtg-pre-selfnm">{name || 'You'}</div>
        </div>

        <div className="mtg-pre-quick">
          <button type="button" className={`mtg-ctl${micOn ? '' : ' mtg-ctl--off'}`} onClick={() => setMicOn((v) => !v)}
                  aria-label={micOn ? 'Turn off microphone' : 'Turn on microphone'} title={micOn ? 'Mute' : 'Unmute'}>
            <Icon name="mic" size={18} />
          </button>
          <button type="button" className={`mtg-ctl${camOn ? '' : ' mtg-ctl--off'}`} onClick={() => setCamOn((v) => !v)}
                  aria-label={camOn ? 'Turn off camera' : 'Turn on camera'} title={camOn ? 'Camera off' : 'Camera on'}>
            <Icon name="video" size={18} />
          </button>
        </div>
      </div>

      <div className="mtg-pre-side">
        <div className="mtg-pre-ttl">{title || 'Meeting'}</div>
        <p className="mtg-pre-sub">Check your camera and mic, then join.</p>

        <div className="mtg-pre-meter" aria-hidden="true">
          <Icon name="mic" size={13} />
          <span className="mtg-pre-meter-track"><i style={{ width: `${Math.min(100, Math.round(level * 140))}%` }} /></span>
        </div>

        {devices.cams.length > 1 && (
          <label className="mtg-pre-field">
            <span>Camera</span>
            <select value={camId} onChange={(e) => setCamId(e.target.value)}>
              <option value="">Default</option>
              {devices.cams.map((d, i) => <option key={d.deviceId || i} value={d.deviceId}>{d.label || `Camera ${i + 1}`}</option>)}
            </select>
          </label>
        )}
        {devices.mics.length > 1 && (
          <label className="mtg-pre-field">
            <span>Microphone</span>
            <select value={micId} onChange={(e) => setMicId(e.target.value)}>
              <option value="">Default</option>
              {devices.mics.map((d, i) => <option key={d.deviceId || i} value={d.deviceId}>{d.label || `Mic ${i + 1}`}</option>)}
            </select>
          </label>
        )}

        {err ? <div className="mtg-pre-err">{err}</div> : null}

        <div className="mtg-pre-actions">
          <button type="button" className="mtg-pre-join" onClick={join} disabled={!ready}>
            <Icon name="video" size={16} /> Join now
          </button>
          <button type="button" className="mtg-pre-cancel" onClick={() => { stop(); onCancel(); }}>Cancel</button>
        </div>
      </div>
    </div>
  );
}
