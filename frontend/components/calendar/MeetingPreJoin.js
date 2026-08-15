'use client';

/*
  MeetingPreJoin — the "green room" shown BEFORE connecting (Google Meet / Zoom pattern): a live
  self-preview, a mic level meter, camera/mic toggles + device pickers, then Join.

  Why it exists: joining blind is the #1 call-quality complaint — people discover a dead mic or the
  wrong camera once everyone is watching. Here they see themselves, pick devices, and enter muted if
  they want; the chosen state is handed to the room so it connects with exactly those settings.

  IMPORTANT: the preview stream is fully STOPPED before onJoin fires — some OSes/browsers give a
  camera to only one consumer, so a live preview track would make the room's own capture fail.

  DEVICE PICKERS ARE ALWAYS SHOWN, AND ALWAYS USABLE. They used to appear only when a second
  camera/mic existed, so on a single-camera laptop there was no way to see WHICH device would be used
  — the exact thing the green room is for. They are also never disabled by the on/off toggles: people
  routinely join muted, and a mic picker you cannot open in that state answers nothing. The SPEAKER
  picker is rendered only when the browser can actually switch audio output (`setSinkId`);
  Firefox/Safari cannot, and a dead picker would be a promise the app can't keep.

  Everything shown here is real join-token data (title / scheduled end / linked initiative / transcript
  state). The token carries NO participant roster, so this screen does NOT claim who is already in.
*/

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icon, Select } from '@/components/atmos-ui';
import { Avatar } from '@/lib/avatars';

const METER_SEGMENTS = 14;

function DeviceField({ icon, label, value, onChange, options, fallback }) {
  const opts = [
    { value: '', label: 'System default' },
    ...options.map((d, i) => ({ value: d.deviceId, label: d.label || `${fallback} ${i + 1}` })),
  ];
  return (
    <label className="mtg-pre-field">
      <span><Icon name={icon} size={12} />{label}</span>
      {/* full-height (not `sm`) — this is a full-pane screen, and the picker is its main control */}
      <Select value={value} onChange={onChange} options={opts} aria-label={label} />
    </label>
  );
}

function clockTime(iso) {
  if (!iso) return '';
  const t = Date.parse(iso);
  if (!t) return '';
  return new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export default function MeetingPreJoin({
  title, name, avatar, endsAt, initiativeName, recording, isOrganizer, onJoin, onCancel,
}) {
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const rafRef = useRef(0);
  const audioCtxRef = useRef(null);
  const joinRef = useRef(null);

  const [camOn, setCamOn] = useState(true);
  const [micOn, setMicOn] = useState(true);
  const [devices, setDevices] = useState({ cams: [], mics: [], spks: [] });
  const [camId, setCamId] = useState('');
  const [micId, setMicId] = useState('');
  const [spkId, setSpkId] = useState('');
  const [level, setLevel] = useState(0);          // 0..1 mic level for the meter
  const [err, setErr] = useState('');
  const [ready, setReady] = useState(false);
  // output switching is a browser capability, not a preference — probe it instead of assuming
  const [canPickSpeaker, setCanPickSpeaker] = useState(false);

  useEffect(() => {
    try { setCanPickSpeaker(typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype); }
    catch { /* ignore */ }
  }, []);

  const readDevices = useCallback(async () => {
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      setDevices({
        cams: list.filter((d) => d.kind === 'videoinput'),
        mics: list.filter((d) => d.kind === 'audioinput'),
        spks: list.filter((d) => d.kind === 'audiooutput'),
      });
    } catch { /* ignore — the pickers fall back to "System default" */ }
  }, []);

  const stop = useCallback(() => {
    if (rafRef.current) { cancelAnimationFrame(rafRef.current); rafRef.current = 0; }
    setLevel(0);                      // the meter must not stay lit after the stream is torn down
    try { audioCtxRef.current?.close(); } catch { /* ignore */ }
    audioCtxRef.current = null;
    const s = streamRef.current;
    streamRef.current = null;
    if (s) { try { s.getTracks().forEach((t) => t.stop()); } catch { /* ignore */ } }
  }, []);

  // list what's plugged in up front (labels stay blank until permission) and keep it live — plugging in
  // a headset mid-check is the single most common reason to reopen this screen
  useEffect(() => {
    readDevices();
    const md = navigator.mediaDevices;
    if (!md || !md.addEventListener) return undefined;
    md.addEventListener('devicechange', readDevices);
    return () => md.removeEventListener('devicechange', readDevices);
  }, [readDevices]);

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
        if (!dead) readDevices();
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
        /* ⚠️ THE TOGGLES MUST FOLLOW REALITY, or the green room lies twice over. This used to set the
           message and leave `micOn`/`camOn` exactly as they were, so the footer read "You'll join with
           your microphone on and camera on" DIRECTLY BELOW "permission was blocked" — and those values
           are the prefs handed to the room, which then calls setMicrophoneEnabled(true) into a rejected
           permission and shows a mic badge that says you are live when nothing is being captured.

           WHICH device failed is not knowable from this rejection: getUserMedia is all-or-nothing, so a
           working microphone plus a missing camera throws exactly like a blocked microphone. Turning
           both off would silence a mic that was fine, so probe them SEPARATELY rather than guessing.
           Toggles are only ever turned OFF here, never on — monotonic, so re-running this effect (they
           are deps) converges instead of oscillating, and a user who deliberately arrived with a device
           off is never overridden. */
        const probe = async (kind, id) => {
          try {
            const s = await navigator.mediaDevices.getUserMedia(
              kind === 'video'
                ? { video: id ? { deviceId: { exact: id } } : true }
                : { audio: id ? { deviceId: { exact: id } } : true });
            s.getTracks().forEach((t) => t.stop());   // a probe must never hold the device open
            return true;
          } catch { return false; }
        };
        const [micOk, camOk] = await Promise.all([
          micOn ? probe('audio', micId) : Promise.resolve(false),
          camOn ? probe('video', camId) : Promise.resolve(false),
        ]);
        if (dead) return;
        if (micOn && !micOk) setMicOn(false);
        if (camOn && !camOk) setCamOn(false);
        setErr(e && e.name === 'NotAllowedError'
          ? (micOk || camOk
            ? 'Some of your devices were blocked — you’ll join with whatever is still available.'
            : 'Camera / microphone permission was blocked. You can still join — others just won’t see or hear you.')
          : (micOk || camOk
            ? 'One of your devices wasn’t found — you’ll join with the other.'
            : 'No camera or microphone found. You can still join and listen.'));
      }
    })();
    return () => { dead = true; };
  }, [camOn, micOn, camId, micId, stop, readDevices]);

  useEffect(() => stop, [stop]);

  // Join is the one action this screen exists for — put the keyboard on it as soon as it's usable, so
  // Enter joins without a hunt through the device pickers.
  useEffect(() => { if (ready) { try { joinRef.current?.focus(); } catch { /* ignore */ } } }, [ready]);

  const join = () => { stop(); onJoin({ micOn, camOn, camId, micId, spkId }); };

  const lit = Math.round(Math.min(1, level * 1.4) * METER_SEGMENTS);
  const endLabel = clockTime(endsAt);
  const meta = useMemo(() => {
    const rows = [];
    if (endLabel) rows.push({ icon: 'clock', text: `Ends at ${endLabel}` });
    if (initiativeName) rows.push({ icon: 'target', text: initiativeName });
    if (recording) rows.push({ icon: 'captions', text: 'Transcript is being recorded', tone: 'warn' });
    if (isOrganizer) rows.push({ icon: 'star', text: 'You’re the organizer' });
    return rows;
  }, [endLabel, initiativeName, recording, isOrganizer]);

  return (
    <div className="mtg-pre">
      <div className="mtg-pre-stage">
        <div className={`mtg-pre-video${camOn && !err ? '' : ' is-off'}`}>
          <video ref={videoRef} autoPlay playsInline muted className="mtg-tile-video" />
          {(!camOn || err) && (
            <div className="mtg-pre-off">
              <Avatar id={avatar} seed={name || 'me'} size={84} rounded />
              <span>{camOn ? 'Camera unavailable' : 'Camera is off'}</span>
            </div>
          )}
          <div className="mtg-pre-selfnm">{name || 'You'}</div>

          {/* toggles sit ON the preview (Meet/Zoom pattern) so the thing you change and the thing you
              check are the same object */}
          <div className="mtg-pre-quick">
            <button type="button" className={`mtg-ctl${micOn ? '' : ' mtg-ctl--off'}`} onClick={() => setMicOn((v) => !v)}
                    aria-label={micOn ? 'Turn off microphone' : 'Turn on microphone'} aria-pressed={!micOn}
                    title={micOn ? 'Mute' : 'Unmute'}>
              <Icon name={micOn ? 'mic' : 'micOff'} size={17} />
            </button>
            <button type="button" className={`mtg-ctl${camOn ? '' : ' mtg-ctl--off'}`} onClick={() => setCamOn((v) => !v)}
                    aria-label={camOn ? 'Turn off camera' : 'Turn on camera'} aria-pressed={!camOn}
                    title={camOn ? 'Camera off' : 'Camera on'}>
              <Icon name={camOn ? 'video' : 'videoOff'} size={17} />
            </button>
          </div>
        </div>

        <div className="mtg-pre-meter" aria-hidden="true" title="Microphone level">
          <Icon name={micOn ? 'mic' : 'micOff'} size={13} />
          <span className="mtg-pre-meter-track">
            {Array.from({ length: METER_SEGMENTS }, (_, i) => (
              <i key={i} className={i < lit ? 'is-lit' : ''} />
            ))}
          </span>
          <span className="mtg-pre-meter-lbl">{micOn ? 'Say something to test' : 'Muted'}</span>
        </div>
      </div>

      <div className="mtg-pre-side">
        <div className="mtg-pre-head">
          <span className="mtg-pre-eyebrow">Ready to join</span>
          <h2 className="mtg-pre-ttl">{title || 'Meeting'}</h2>
          {meta.length > 0 && (
            <ul className="mtg-pre-meta">
              {meta.map((m) => (
                <li key={m.text} className={m.tone ? `is-${m.tone}` : undefined}>
                  <Icon name={m.icon} size={13} /><span>{m.text}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="mtg-pre-devices">
          {/* NEVER disabled by the on/off toggles. Joining muted is the common case, and disabling
              the picker there left micId empty — so the room fell back to the system default on the
              later unmute, which is precisely the "which device will I actually use?" question this
              screen exists to answer. Choosing while off is already handled end to end: camId/micId
              are in the preview effect's deps and are passed to onJoin regardless of toggle state. */}
          <DeviceField icon="video" label="Camera" value={camId} onChange={setCamId}
                       options={devices.cams} fallback="Camera" />
          <DeviceField icon="mic" label="Microphone" value={micId} onChange={setMicId}
                       options={devices.mics} fallback="Microphone" />
          {canPickSpeaker && (
            <DeviceField icon="speaker" label="Speaker" value={spkId} onChange={setSpkId}
                         options={devices.spks} fallback="Speaker" />
          )}
        </div>

        {err ? <div className="mtg-pre-err">{err}</div> : null}

        <div className="mtg-pre-actions">
          <button ref={joinRef} type="button" className="mtg-pre-join" onClick={join} disabled={!ready}>
            <Icon name="video" size={15} /> {ready ? 'Join now' : 'Checking devices…'}
          </button>
          <button type="button" className="mtg-pre-cancel" onClick={() => { stop(); onCancel(); }}>Cancel</button>
        </div>

        <p className="mtg-pre-note">
          You’ll join with your microphone {micOn ? 'on' : 'off'} and camera {camOn ? 'on' : 'off'}.
          You can change both once you’re in.
        </p>
      </div>
    </div>
  );
}
