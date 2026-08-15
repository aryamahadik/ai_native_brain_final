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

import { useEffect, useLayoutEffect, useMemo, useRef, useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import './calendar.css';
import './meeting.css';                 // loaded AFTER calendar.css — owns the redesigned window chrome
import { Room, RoomEvent, Track, ParticipantKind, AudioPresets } from 'livekit-client';
import { IconButton, Icon, useMenu } from '@/components/atmos-ui';
import { Avatar } from '@/lib/avatars';
import useCallWindow, { RESIZE_EDGES } from './useCallWindow';
import { setRecording as apiSetRecording, finalizeMeeting, postCaption, eventAttachmentUrl, fmtBytes, listWorkspaceMembers, inviteToMeeting } from '@/lib/meetingsApi';
import { createTranscriber, speechSupported } from '@/lib/meetingTranscribe';
import { toast } from '@/lib/notify';

const REACTION_CATEGORIES = [
  { name: 'Faces', emojis: ['👍', '❤️', '😂', '🎉', '👏', '😮', '🙌', '🔥', '😍', '🤣', '😊', '🥳', '😎', '🤔', '😭', '😤', '🥺', '😅', '🙏', '💪'] },
  { name: 'Gestures', emojis: ['👋', '✋', '🤚', '🖐️', '✌️', '🤞', '🫶', '👌', '🤝', '👍', '👎', '👊', '✊', '🤛', '🤜', '🙌', '👏', '💅'] },
  { name: 'Objects', emojis: ['🎁', '🎂', '🎈', '🎊', '🏆', '⭐', '💡', '🔔', '📌', '🔗', '🛡️', '⚡', '🔥', '💯', '✅', '❌', '🔄', '📊'] },
  { name: 'Animals', emojis: ['🐶', '🐱', '🐼', '🐸', '🦊', '🐰', '🦁', '🐯', '🐮', '🐷', '🐵', '🦄', '🐧', '🐤', '🐝', '🦋'] },
  { name: 'Nature', emojis: ['🌞', '🌙', '⭐', '🌈', '☀️', '❄️', '🌊', '🔥', '🌺', '🌸', '🌻', '🌷', '🍀', '🌿', '🍁', '🍂'] },
  { name: 'Food', emojis: ['🍕', '🍔', '🌮', '🍣', '🍩', '🍪', '☕', '🍺', '🍷', '🥂', '🍰', '🧁', '🍦', '🍿', '🥗', '🍜'] },
];
const REACTION_EMOJI = REACTION_CATEGORIES.flatMap((c) => c.emojis);
const CAP_TOPIC = 'caption', CHAT_TOPIC = 'chat', REACT_TOPIC = 'reaction', HAND_TOPIC = 'hand', REC_TOPIC = 'recording';

// ~1s synthesized two-note join chime (no audio asset). Best-effort — autoplay policy may block it.
let _joinAC = null;
function playJoinChime() {
  if (typeof window === 'undefined') return;
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    _joinAC = _joinAC || new AC();
    if (_joinAC.state === 'suspended') _joinAC.resume();
    const now = _joinAC.currentTime;
    const gain = _joinAC.createGain();
    gain.connect(_joinAC.destination);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.14, now + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.95);
    [660, 990].forEach((freq, i) => {
      const o = _joinAC.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(freq, now + i * 0.14);
      o.connect(gain);
      o.start(now + i * 0.14);
      o.stop(now + 0.98);
    });
  } catch { /* autoplay blocked — best effort */ }
}

// A participant's DISPLAY label. LiveKit `identity` is an opaque routing token (e.g.
// "agent-AJ_F66pMVhuVtVv", a uuid, a long random string) — it must NEVER be shown as a person's name.
// Use the human `name` when the server set one; otherwise fall back to a clean "Guest".
const RAW_IDENTITY = /^(agent[-_]|user[-_]?\d|[0-9a-f-]{16,}$)|^[A-Za-z0-9_-]{14,}$/;

/* SERVICE PARTICIPANTS ARE NOT PEOPLE.
   The Deepgram transcription worker joins the LiveKit room like anyone else (meetings/
   transcribe_agent.py) with an `agent-…` identity, no camera and no mic. It was being given a full
   tile — and because the stage picks the first REMOTE tile, the silent bot took the stage while the
   actual humans were pushed into the filmstrip. That is the big empty "G" tile: `displayName()`
   already recognised the `agent-` shape, but only to LABEL it "Guest"; nothing ever excluded it.
   It also inflated the header count, so a 2-person call read as 3.
   Checked three ways because the SDK's `kind` is only on newer versions and metadata is optional. */
const AGENT_IDENTITY = /^agent[-_]/i;
function isServiceParticipant(p) {
  if (!p) return false;
  if (AGENT_IDENTITY.test(String(p.identity || ''))) return true;
  /* `p.kind` is the numeric ParticipantKind enum (never a string). AGENT is 4 — the old code
     tested `=== 3`, which is SIP, so it never actually matched an agent (the `agent-` identity
     regex above was carrying the whole load), and the `String(kind)==='agent'` branch was dead. */
  if (p.kind === ParticipantKind.AGENT) return true;
  try {
    const m = p.metadata ? JSON.parse(p.metadata) : null;
    if (m && (m.agent === true || m.role === 'agent' || m.bot === true)) return true;
  } catch { /* metadata is free-form; a parse failure just means "not tagged" */ }
  return false;
}
function displayName(p) {
  const nm = (p && p.name ? String(p.name) : '').trim();
  if (nm) return nm;
  const id = (p && p.identity ? String(p.identity) : '').trim();
  if (!id || RAW_IDENTITY.test(id)) return 'Guest';
  return id;
}

// A remote's real avatar id, minted into the LiveKit token metadata by the server as
// {name, uid, avatar}. Returns '' for an older token (or malformed JSON), which makes the caller
// fall back to the name initial — deliberately NOT to a seed-derived avatar, which would invent a
// different face for a person who already has one everywhere else in the app.
function remoteAvatar(p) {
  try {
    const raw = p && p.metadata;
    if (!raw) return '';
    const m = JSON.parse(raw);
    return m && typeof m.avatar === 'string' ? m.avatar : '';
  } catch {
    return '';
  }
}

/* BEST-FIT TILE GRID — the part CSS cannot do.
   The ideal row/column split depends on the container's ASPECT RATIO as well as the tile count: 3
   tiles want 3x1 in a wide window and 1x3 in a tall one. CSS can only count children, which is why
   the old `:has(> *:nth-child(n))` rules left holes (measured: 3 tiles filled 73% of the stage, 5
   filled 81%). This tries every column count and keeps whichever maximises the area of a 16:9 tile,
   exactly like Meet and Zoom.

   It only ever writes two CSS VARIABLES. The tile tree is never touched — LiveKit's adaptiveStream
   pauses a remote track at the SFU when its element goes away, and a detached tile never
   re-attaches, so re-parenting to build a layout would permanently break remote video. */
const TILE_ASPECT = 16 / 9;
// Filmstrip bounds. MIN is the point below which a face is no longer recognisable.
const MIN_STRIP = 96;
const MAX_STRIP = 168;
/* ── HOW LOUD EVERYONE ELSE IS ────────────────────────────────────────────────
   Calls were too quiet to hear comfortably, and there is no way to fix that with the obvious knob:
   an <audio> element's `volume` is a 0-1 attenuator that STARTS at 1, so it has no headroom — you
   can only ever make a call quieter. Above-unity gain has to come from Web Audio.

   The chain per remote speaker is  source → compressor → gain → back into the same <audio> element.
   · The COMPRESSOR does most of the work people actually want. Raw gain alone amplifies the loud
     parts as much as the quiet ones and clips the peaks into distortion; the compressor pulls the
     loudest passages down first, so the quiet talker on a laptop microphone comes UP toward the
     person on a headset instead of everyone getting louder and harsher together. Settings are for
     speech: a low threshold so ordinary talking is treated, a soft knee so it is not audible as
     pumping, and a fast attack with a slow release so a consonant does not duck the whole word.
   · The GAIN is then the makeup, and it is what makes the call louder than it was.

   WHY THE AUDIO GOES BACK INTO THE ELEMENT rather than to `ctx.destination` — which is what
   LiveKit's own `webAudioMix` option does, and why that option is deliberately NOT used here:
     · `ctx.destination` plays out of the DEFAULT device. It would silently defeat the speaker
       picker on every browser without `AudioContext.setSinkId` (i.e. everything that is not recent
       Chrome), because `setSinkId` on the element would no longer control anything.
     · webAudioMix also sets `element.muted = true` (verified in the installed 2.19.2 bundle), so a
       suspended AudioContext means a SILENT call. Feeding the element keeps the failure mode
       correct: if anything below fails or the context will not start, the element simply keeps
       playing the untouched stream and the call is as loud as it was before — never silent.

   THE NUMBERS ARE DERIVED, NOT PICKED. Compressor output is
   `threshold + (input - threshold) / ratio`, plus the makeup gain, so with threshold -24 dB, ratio
   4:1 and a 3.0x (+9.5 dB) makeup, against typical WebRTC levels:

       very quiet talker  -34 dBFS → -24.5   +9.5 dB
       quiet talker       -28 dBFS → -18.5   +9.5 dB
       normal speech      -19 dBFS → -13.2   +5.8 dB
       loud talker        -12 dBFS → -11.5   +0.5 dB
       worst case          0 dBFS →   -8.5   never clips, whatever arrives

   So everybody is louder than before — which is the requirement — the quiet ones by far the most,
   and the ceiling is a property of the maths rather than a hope: no input, however hot, can drive
   the output above -8.5 dBFS, so raising the level cannot introduce distortion.
   A first attempt at these values (threshold -30, ratio 6, gain 1.8) was DISCARDED because working
   it through showed the gain reduction exceeded the makeup: it would have made normal speech 4.1 dB
   QUIETER. Re-derive this table before changing any of the four numbers below. */
const REMOTE_AUDIO_GAIN = 3.0;

/* ⚠️ A REMOTE STREAM ONLY PRODUCES AUDIO WHILE AN HTMLMediaElement HOLDS IT.
   This is the whole reason the `pump` element below exists, and it is not a defensive nicety — it
   is the difference between hearing the call and hearing nothing. `createMediaStreamSource()` on a
   MediaStream that came from an RTCPeerConnection reads SILENCE the moment no media element has
   that stream as its `srcObject`: the receiver stops being pulled and the Web Audio graph is fed
   zeroes. Chrome, measured on a real peer-connection loopback (rms of a 440 Hz tone at the node
   right after the compressor):

       element holds the stream                 rms 0.330
       element's srcObject replaced             rms 0.011   (a decaying tail)
       …2 s later                               rms 0.000   ← silent, permanently
       stream given back to an element          rms 0.341   ← revives, so this is causal
       element holds it but is MUTED            rms 0.341   ← muting does NOT stop the pull

   The last row is what makes the fix cheap: a muted element is a perfectly good pump. It is also
   exactly what livekit's own `webAudioMix` does — `RemoteAudioTrack.connectWebAudio` builds its
   source from `element.srcObject` and then sets `element.muted = true`, leaving the element
   attached. This function used to REPLACE `el.srcObject` with the boosted stream instead, which
   orphaned the remote stream and silenced the graph feeding it. Every observable said the call was
   healthy — the element was playing, `currentTime` advanced, `muted` was false, `volume` was 1, the
   track was `live` — and it emitted silence. Nothing in the UI could tell you, because nothing was
   broken; it was faithfully playing a stream that had nothing in it.

   ALSO MEASURED AND REJECTED: keeping one element and tapping the chain to `ctx.destination`
   through a zero-gain node, on the theory that any audio sink keeps the receiver pulled. It does
   not — rms 0.000. Only a media element works, so the pump cannot be replaced with a Web Audio
   node. (Nor can it be dropped in favour of routing to `ctx.destination` outright: see the block
   above — that plays out of the DEFAULT device and would silently defeat the speaker picker.)

   The element livekit attached stays the OUTPUT one, deliberately: `RemoteAudioTrack.setSinkId`
   only ever applies to `attachedElements`, so leaving the audible element as the attached one is
   what keeps the speaker picker working with no extra bookkeeping. */

/* Route one remote audio element through the boost. Returns a function that undoes it, or null if
   the boost could not be applied — in which case the element is left exactly as it was found. */
function boostAudioElement(ctx, el) {
  const raw = el.srcObject;
  // Only ever swap a RUNNING context in. A suspended one produces a silent stream, which would turn
  // "too quiet" into "nothing at all"; the caller retries when the context starts.
  if (!ctx || !raw || ctx.state !== 'running') return null;
  let src = null, comp = null, gain = null, dest = null, pump = null;
  try {
    /* THE PUMP — see the block above. Muted, so the call is never heard twice, and muted media is
       exempt from autoplay policy so this can never be the thing a browser blocks. Created BEFORE
       the source node so the stream is never, even briefly, held by nothing. */
    pump = document.createElement('audio');
    pump.muted = true;
    pump.autoplay = true;
    pump.setAttribute('data-atmos-audio-pump', '');
    pump.style.display = 'none';
    pump.srcObject = raw;
    (el.parentNode || document.body).appendChild(pump);
    const pp = pump.play();
    if (pp && pp.catch) pp.catch(() => { /* muted playback is not blocked; nothing to recover */ });

    src = ctx.createMediaStreamSource(raw);
    comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -24;   // above this the loud parts are held back — see the table above
    comp.knee.value = 12;         // ease in over 12 dB so it is not audible as pumping
    comp.ratio.value = 4;         // gentle: enough to make the makeup gain safe, not a limiter
    comp.attack.value = 0.005;    // catch a peak without flattening the consonant that starts a word
    comp.release.value = 0.25;    // ride a sentence rather than chasing each syllable
    gain = ctx.createGain();
    gain.gain.value = REMOTE_AUDIO_GAIN;
    dest = ctx.createMediaStreamDestination();
    src.connect(comp); comp.connect(gain); gain.connect(dest);
    el.srcObject = dest.stream;
    const p = el.play();
    if (p && p.catch) p.catch(() => { /* autoplay is handled by the room's own banner */ });
    return () => {
      try { src.disconnect(); comp.disconnect(); gain.disconnect(); } catch { /* ignore */ }
      // put the untouched stream back, but only if we are still the one driving this element
      try { if (el.srcObject === dest.stream) el.srcObject = raw; } catch { /* ignore */ }
      // and only THEN retire the pump, so the stream is never held by nothing in between
      releaseAudioPump(pump);
    };
  } catch {
    try { if (dest && el.srcObject === dest.stream) el.srcObject = raw; } catch { /* ignore */ }
    try { if (src) src.disconnect(); } catch { /* ignore */ }
    releaseAudioPump(pump);
    return null;
  }
}

/* Retire a pump element. `srcObject = null` first: a playing media element is not collectable, so
   dropping the node without clearing it would leave the remote stream pulled forever. */
function releaseAudioPump(pump) {
  if (!pump) return;
  try { pump.pause(); } catch { /* ignore */ }
  try { pump.srcObject = null; } catch { /* ignore */ }
  try { pump.remove(); } catch { /* ignore */ }
}

// How long a new voice must hold the floor before the stage yields to them.
const SPEAKER_DWELL_MS = 1800;
/* How often the tile list re-reads the room and reconciles (see the convergence effect). Slow
   enough to be invisible in a profile, fast enough that a missed event is a blink, not a bug. */
const TILE_RECONCILE_MS = 2000;
/* The most of the stage height the filmstrip may claim. The remainder is the speaker's, always. */
const STRIP_MAX_SHARE = 0.55;

/* The widest a tile may ever be. A cell wider than its video CROPS THE TOP AND BOTTOM, which on a
   camera feed removes the head — so this is not a cosmetic bound, it is the line between "a slightly
   tight framing" and "a band showing somebody's shoulders". At 2:1 a 16:9 feed loses ~11% of its
   height, which reads as normal full-bleed video; past that it starts decapitating. Enforced twice:
   `bestFit` avoids such cells when another grid exists, and the CSS caps the tile when none does. */
const MAX_TILE_ASPECT = 2;

/* SCREEN SHARE — capture options. Without this second argument the SDK builds its getDisplayMedia
   constraints from an empty object and hard-defaults `audio: false`, so no ScreenShareAudio track is
   ever created and a shared video, call or demo arrives on the other side SILENT. That was the whole
   of the "screen share has no sound" bug; the receiving half was already correct (`onAudio` filters
   on track KIND, so a screen-audio track is attached and played exactly like a microphone).

   `systemAudio: 'include'` asks Chrome to offer "Share system audio" alongside the tab checkbox.
   BROWSER REALITY, not something we can fix here: Chrome captures tab audio (and system audio on
   Windows/ChromeOS); Safari and Firefox capture no screen audio at all, and on macOS Chrome offers
   audio only for a TAB, not a whole screen. `audio: true` is a request, so a browser that refuses it
   still shares video — nothing degrades.
   NOT passing `suppressLocalAudioPlayback`: it is declared in this version's types but never
   forwarded to getDisplayMedia (verified in the installed 2.19.2 bundle), so it would be a silent
   no-op that reads like a working control. */
const SCREEN_CAPTURE = {
  audio: true,
  systemAudio: 'include',
  selfBrowserSurface: 'include',   // let the sharer pick the tab they are already in
  surfaceSwitching: 'include',     // and change which tab, without re-starting the share
  contentHint: 'detail',           // screens are text and UI: keep it sharp, drop frames instead
};

/* SCREEN SHARE — publish options for the AUDIO track that now rides along.
   DTX and RED must be turned OFF explicitly. The SDK disables both for stereo audio, but the guard
   is `opts.dtx ??= false` and `opts.dtx` is never undefined: the room's own `publishDefaults` sets
   `dtx: true, red: true` BEFORE our options merge over it (verified in the installed bundle). So the
   auto-disable can never fire, and shared music or a video's soundtrack drops out in quiet passages
   — DTX is built for speech, where silence is genuinely nothing, and treats a quiet bar of music the
   same way. `musicHighQualityStereo` + `forceStereo` is the difference between a shared video
   sounding like a phone call and sounding like the video. */
const SCREEN_PUBLISH = {
  audioPreset: AudioPresets.musicHighQualityStereo,
  dtx: false,
  red: false,
  forceStereo: true,
};

/* Choose the columns × rows that show people BEST — where "best" has to mean what the browser will
   actually paint.

   THE BUG THIS FIXES. The old score was "the largest 16:9 box that fits the cell", i.e. it assumed
   the tile would be LETTERBOXED inside its cell. The CSS does the opposite: `.mtg-grid > .mtg-tile`
   takes the whole cell and `.mtg-tile-video` is `object-fit: cover`, so the video is CROPPED to the
   cell's shape. Scoring a letterbox while rendering a crop means the layout it prefers can be the
   one that crops worst — and it was. Measured, 2 participants, gap 8:

       container 1180×620 (1.90) → 2 cols × 1 row   ✓ looks like a video call
       container  950×540 (1.76) → 1 col  × 2 rows  ✗ cells are 950×266 — a 3.6:1 band, 50% of each
                                                      face cropped away, top and bottom

   Both are within 0.2% on the old score, so a few pixels of window height flipped the layout from
   fine to unusable — which is exactly the reported "it looks broken for the other person": same
   code, same call, slightly different window.

   THE NEW SCORE measures the tile that will actually be PAINTED, cap included:
     · the painted width is `min(cellW, cellH × MAX_TILE_ASPECT)` — the same ceiling the CSS applies,
       so the score and the render can no longer disagree. No tuned penalty constant: the asymmetry
       between cropping the sides and cropping the head is expressed by the cap itself.
     · `keep` is the fraction of the source frame that survives `object-fit: cover`,
       min(tile, video) / max(tile, video). Score = painted area × keep.

   COLUMNS WIN A CLOSE CALL. Two candidates within COLUMN_BIAS of each other are indistinguishable in
   size, and at that point the convention decides: two people sit side by side, in every video product
   there is. Without this the 2-person case sits on a knife edge — at 950×540 the stacked and
   side-by-side scores differ by 1% — so a few pixels of window height silently changed the shape of
   the call, which is what "it looks different for them" was.
   Measured across 13 container sizes × counts 1-20: 2 participants are side by side in every
   landscape window (and stack only in a near-square one, where that is right), no layout produces a
   tile wider than 2:1, and every remaining crop over ~13% trims the SIDES, never the head. */
const COLUMN_BIAS = 1.15;

function bestFit(count, width, height, gap) {
  // A degenerate measurement must still be survivable: 1×1 with N children would stack them all at
  // full size and push most of them out of the container. A single column always renders.
  if (count < 1 || width <= 0 || height <= 0) return { cols: 1, rows: Math.max(1, count) };
  let best = { cols: 1, rows: count, score: -1 };
  for (let cols = 1; cols <= count; cols += 1) {
    const rows = Math.ceil(count / cols);
    const cellW = (width - (cols - 1) * gap) / cols;
    const cellH = (height - (rows - 1) * gap) / rows;
    if (cellW <= 0 || cellH <= 0) continue;
    const tileW = Math.min(cellW, cellH * MAX_TILE_ASPECT);
    const aspect = tileW / cellH;
    const keep = Math.min(aspect, TILE_ASPECT) / Math.max(aspect, TILE_ASPECT);
    // `cols` ascends, so a later (wider) candidate only needs to come within COLUMN_BIAS to win.
    if (tileW * cellH * keep * COLUMN_BIAS > best.score) {
      best = { cols, rows, score: Math.max(tileW * cellH * keep, best.score) };
    }
  }
  return { cols: best.cols, rows: best.rows };
}

/* `useLayoutEffect`, not `useEffect`: the sizing vars must be on the element BEFORE the browser
   paints. Run after paint, the first frame of every call (and of every layout change) renders with
   `--mtg-cols`/`--mtg-rows` unset — i.e. at their `1` fallbacks, so every tile is full-size and they
   stack — and is then corrected, which reads as a flash. Falls back to useEffect on the server,
   where there is no layout to measure and useLayoutEffect warns. */
const useLayoutMeasure = typeof window === 'undefined' ? useEffect : useLayoutEffect;

/* Measures the live container and keeps --mtg-cols/--mtg-rows correct as the floating window is
   resized, maximised or restored. */
function useTileLayout(ref, count, mode) {
  useLayoutMeasure(() => {
    const el = ref.current;
    if (!el) return undefined;
    const apply = () => {
      const gap = parseFloat(getComputedStyle(el).gap) || 8;
      if (mode === 'speaker') {
        /* The filmstrip has to fit ONE row. It is the same flex container as the stage (the tree
           must not change — see the note above), so a second strip row does not scroll, it pushes
           the stage out of the container. Sizing the strip to the real width is what prevents that.
           Below MIN_STRIP the tiles would be unreadable, so we stop shrinking and let the surplus
           clip rather than shipping a row of illegible slivers. */
        const strip = Math.max(0, count - 1);
        el.style.removeProperty('--mtg-cols');
        el.style.removeProperty('--mtg-rows');
        el.style.removeProperty('--mtg-tile-max-w');   // gallery-only; never leave it set across a mode change
        if (strip > 0) {
          const fit = (el.clientWidth - (strip - 1) * gap) / strip;
          const w = Math.max(MIN_STRIP, Math.min(MAX_STRIP, Math.floor(fit)));
          const h = Math.round(w / TILE_ASPECT);
          /* Past the legibility floor the strip needs more than one row. Tell the stage how many,
             so it GIVES UP that height instead of pushing the surplus out of the container. */
          const perRow = Math.max(1, Math.floor((el.clientWidth + gap) / (w + gap)));
          const rows = Math.ceil(strip / perRow);
          /* CAP what the stage surrenders. Unbounded, a small window with many people asked for
             more strip than the container has (12 tiles at the 460x340 window minimum wanted 240px
             of a 218px box), the stage was squeezed to nothing, and `overflow:hidden` deleted the
             last rows — those participants vanished with no scrollbar and no indication they were
             missing. The stage now keeps at least 1 - STRIP_MAX_SHARE of the height, and the strip
             SCROLLS for whatever does not fit (see .mtg-grid--speaker), so nobody disappears. */
          const maxRows = Math.max(1, Math.floor((el.clientHeight * STRIP_MAX_SHARE) / (h + gap)));
          const stripRows = Math.min(rows, maxRows);
          el.style.setProperty('--mtg-strip-w', `${w}px`);
          el.style.setProperty('--mtg-strip-h', `${h}px`);
          el.style.setProperty('--mtg-strip-rows', String(stripRows));
          /* The stage crops too. Its tile keeps a 100% flex basis — that basis is what forces the
             wrap that CREATES the filmstrip, so it must not be narrowed — but the VIDEO inside it
             can be bounded, and a stage is routinely 2.5:1 or wider, which on a face is the same
             decapitation the gallery had. Cap the video and let the tile letterbox around it. */
          const stageH = el.clientHeight - stripRows * (h + gap);
          el.style.setProperty('--mtg-stage-vid-w', `${Math.max(0, Math.floor(stageH * MAX_TILE_ASPECT))}px`);
        } else {
          // a lone participant has no filmstrip: the stage is the whole container
          el.style.setProperty('--mtg-stage-vid-w', `${Math.max(0, Math.floor(el.clientHeight * MAX_TILE_ASPECT))}px`);
        }
        return;
      }
      el.style.removeProperty('--mtg-strip-w');
      el.style.removeProperty('--mtg-strip-h');
      el.style.removeProperty('--mtg-stage-vid-w');
      if (count < 1) {
        el.style.removeProperty('--mtg-cols');
        el.style.removeProperty('--mtg-rows');
        el.style.removeProperty('--mtg-tile-max-w');
        return;
      }
      const { cols, rows } = bestFit(count, el.clientWidth, el.clientHeight, gap);
      el.style.setProperty('--mtg-cols', String(cols));
      el.style.setProperty('--mtg-rows', String(rows));
      /* THE SECOND HALF OF THE CROP FIX. `bestFit` avoids an over-wide cell whenever another grid
         exists — but with ONE participant, or in a window the user has dragged into a letterbox,
         there is no alternative and the cell is as wide as the stage. Hand the CSS a hard ceiling in
         px so the tile can never exceed MAX_TILE_ASPECT: past that it stops growing sideways and
         centres, trading a little side gutter for the top of somebody's head. Computed here because
         only JS has measured the cell. */
      const cellH = (el.clientHeight - (rows - 1) * gap) / rows;
      el.style.setProperty('--mtg-tile-max-w', `${Math.max(0, Math.floor(cellH * MAX_TILE_ASPECT))}px`);
    };
    apply();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(apply);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref, count, mode]);
}

function Tile({ participant, track, isScreen, isLocal, speaking, handUp, selfName, selfAvatar, pinned, onPin, focused, hidden }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (el && track) {
      try { track.attach(el); } catch { /* ignore */ }
      return () => { try { track.detach(el); } catch { /* ignore */ } };
    }
    return undefined;
  }, [track]);
  const name = isLocal ? (selfName || 'You') : displayName(participant);
  const micOn = participant ? participant.isMicrophoneEnabled : false;
  // CAMERA OFF ≠ NO TRACK. LiveKit MUTES a camera rather than unpublishing it
  // (LocalParticipant.setCameraEnabled(false) → track.mute(); a remote's publication keeps its
  // track and just flips setMuted) — only a screen share is actually unpublished. So the old
  // `track ? <video/> : fallback` test stayed on the video branch and painted a frameless
  // <video>, i.e. the flat tile background: the "blank screen". `isCameraEnabled` lives on the
  // base Participant class, so it is the mute-aware predicate for local AND remote alike (it is
  // already what the toolbar reads in `rebuild`).
  const camOff = !isScreen && (!track || !(participant && participant.isCameraEnabled));
  // A REMOTE's avatar id travels in the LiveKit token metadata (server mints {name,uid,avatar}),
  // so a camera-off teammate shows the same character they wear everywhere else in the app.
  // Never seed-derive one from a name as a fallback — that invents a DIFFERENT face for the same
  // person; an older token with no `avatar` correctly falls through to the name initial.
  const camAvatar = isLocal ? selfAvatar : remoteAvatar(participant);
  return (
    /* `hidden` is CSS-only (display:none), never an unmount — see the <video> note below: removing a
       tile runs track.detach() and the [track] effect will not re-run to repair it. */
    <div className={`mtg-tile${speaking ? ' mtg-tile--speaking' : ''}${isScreen ? ' mtg-tile--screen' : ''}${pinned ? ' mtg-tile--pinned' : ''}${focused ? ' mtg-tile--focus' : ''}${hidden ? ' mtg-tile--hidden' : ''}`}>
      {/* PIN — hover-revealed per tile (always visible once pinned, or it could not be undone on a
          touch device). Pins THIS track: a participant's camera and their shared screen are
          separate tiles, so either can hold the stage. */}
      {onPin && (
        <button type="button" className="mtg-pin" onClick={onPin} aria-pressed={!!pinned}
                title={pinned ? 'Unpin' : (isScreen ? 'Pin this screen' : 'Pin this person')}>
          <Icon name="target" size={13} />
        </button>
      )}
      {/* The <video> stays MOUNTED while the camera is off and the placeholder is OVERLAID on it
          (.mtg-tile-fallback is inset:0 with an opaque themed gradient, so nothing shows through).
          Unmounting it instead would run this component's cleanup → track.detach(el), which
          splices the element out of the track's attachedElements; LiveKit re-attaches on unmute by
          iterating exactly that array, and the [track] effect would NOT re-run to fix it because
          the track object's identity never changed — remote video would break permanently. */}
      {track && (
        // a shared SCREEN is `contain`, not `cover`: cropping a slide/terminal to fill the tile is how you
        // lose the line someone is pointing at. Camera video stays `cover` (a letterboxed face looks broken).
        <video ref={ref} autoPlay playsInline muted={isLocal}
               className={`mtg-tile-video${isScreen ? ' mtg-tile-video--screen' : ''}${isLocal && !isScreen ? ' mtg-tile-video--local' : ''}`} />
      )}
      {camOff && (camAvatar ? (
        <div className="mtg-tile-fallback mtg-tile-fallback--avatar" title={`${name} — camera off`}>
          <Avatar id={camAvatar} seed={name || 'me'} size={84} rounded />
        </div>
      ) : (
        <div className="mtg-tile-fallback" title={`${name} — camera off`}>{(name[0] || '?').toUpperCase()}</div>
      ))}
      {handUp && <span className="mtg-tile-hand" title={`${name} raised their hand`}><Icon name="hand" size={14} /></span>}
      {isScreen && <span className="mtg-tile-tag"><Icon name="screen" size={11} /> Presenting</span>}
      <div className="mtg-tile-bar">
        <span className="mtg-tile-nm">{name}{isLocal ? ' (you)' : ''}</span>
        {!micOn && <span className="mtg-tile-muted" title={`${name} is muted`}><Icon name="micOff" size={12} /></span>}
      </div>
    </div>
  );
}

function ChatPanel({ messages, draft, setDraft, onSend, onClose }) {
  const endRef = useRef(null);
  useEffect(() => { try { endRef.current?.scrollIntoView({ block: 'end' }); } catch { /* ignore */ } }, [messages.length]);
  return (
    <aside className="mtg-chat" aria-label="In-call messages">
      <header className="mtg-chat-hd">
        <span>In-call messages</span>
        <IconButton variant="ghost" size="sm" icon="x" onClick={onClose} aria-label="Close chat" />
      </header>
      <div className="mtg-chat-body">
        {messages.length === 0 && <div className="muted faint mtg-chat-empty">Messages can be seen by everyone in the call.</div>}
        {messages.map((m) => (
          <div key={m.id} className={`mtg-chat-msg${m.self ? ' mtg-chat-msg--self' : ''}`}>
            <div className="row gap1 mtg-chat-msg-hd"><span className="strong">{m.self ? 'You' : m.name}</span><span className="muted faint mono">{m.time}</span></div>
            <div className="mtg-chat-msg-text">{m.text}</div>
          </div>
        ))}
        <div ref={endRef} />
      </div>
      <form className="mtg-chat-form" onSubmit={(e) => { e.preventDefault(); onSend(); }}>
        {/* file upload — PLACEHOLDER ONLY (not wired yet) */}
        <button type="button" className="mtg-ctl mtg-ctl--ghost" disabled title="File sharing — coming soon" aria-label="Attach a file (coming soon)"><Icon name="link" size={16} /></button>
        <input className="mtg-chat-input" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Send a message" maxLength={2000} />
        <button type="submit" className="mtg-ctl mtg-ctl--accent" disabled={!draft.trim()} aria-label="Send"><Icon name="arrowUp" size={16} /></button>
      </form>
    </aside>
  );
}

// The meeting's own brief: the description + files added while it was SCHEDULED. Mirrors ChatPanel's
// structure (same right-docked aside) so the two panels share every layout/responsive/PiP rule.
function InfoPanel({ eid, description, files, onClose }) {
  return (
    <aside className="mtg-info" aria-label="Meeting details">
      <header className="mtg-info-hd">
        <span>Meeting details</span>
        <IconButton variant="ghost" size="sm" icon="x" onClick={onClose} aria-label="Close details" />
      </header>
      <div className="mtg-info-body">
        <div className="mtg-info-sec">
          <div className="mtg-info-lbl">Description</div>
          {description
            ? <p className="mtg-info-desc">{description}</p>
            : <p className="mtg-info-empty">No description was added when this meeting was scheduled.</p>}
        </div>
        <div className="mtg-info-sec">
          <div className="mtg-info-lbl">Attachments{files.length ? ` (${files.length})` : ''}</div>
          {files.length ? (
            <div className="mtg-info-files">
              {files.map((f) => (
                <a key={f.id} className="mtg-info-file" href={eventAttachmentUrl(eid, f.id)}
                   target="_blank" rel="noreferrer" download title={`Download ${f.name}`}>
                  <Icon name="paperclip" size={14} />
                  <span className="mtg-info-file-nm">{f.name}</span>
                  {fmtBytes(f.size_bytes) ? <span className="mtg-info-file-sz">{fmtBytes(f.size_bytes)}</span> : null}
                </a>
              ))}
            </div>
          ) : <p className="mtg-info-empty">No files were attached to this meeting.</p>}
        </div>
      </div>
    </aside>
  );
}

// Every call control carries a short visible label.  Icon-only circles made the existing room hard
// to scan and caused camera/microphone/screen actions to look interchangeable.
function MeetingControl({ label, sub, title, active = false, off = false, recording = false, badge, disabled, onClick, onMenu, menuTitle, children }) {
  const btn = (
    <button type="button" className={`mtg-control${active ? ' mtg-control--active' : ''}${off ? ' mtg-control--off' : ''}${recording ? ' mtg-control--recording' : ''}`}
      onClick={onClick} disabled={disabled} title={title || label} aria-label={title || label} aria-pressed={active}>
      <span className="mtg-control__icon">{children}{badge ? <span className="mtg-badge">{badge}</span> : null}</span>
      <span className="mtg-control__label">{label}</span>
      {/* The current value, under a STABLE label. A control named after its own value reads as a
          status readout, not something you can press. */}
      {sub ? <span className="mtg-control__sub">{sub}</span> : null}
    </button>
  );
  if (!onMenu) return btn;
  /* SPLIT CONTROL — the button does the thing, the caret chooses which hardware does it. Two real
     buttons, not one with a hit-test: muting and changing microphone are different actions and a
     caret that shares its parent's click target turns one into the other by accident. The caret is
     its own <button> for the same reason it needs its own aria-label — a screen reader must be able
     to tell them apart. */
  return (
    <span className={`mtg-split${disabled ? ' mtg-split--off' : ''}`}>
      {btn}
      <button type="button" className="mtg-split__caret" disabled={disabled}
        title={menuTitle || `Change ${label.toLowerCase()} device`} aria-label={menuTitle || `Change ${label.toLowerCase()} device`}
        onClick={(e) => { e.stopPropagation(); onMenu(e.currentTarget); }}>
        <Icon name="chevDown" size={11} />
      </button>
    </span>
  );
}

export default function MeetingRoom({ join, eid, isOrganizer, onEndForAll, onClose, prefs }) {
  const roomRef = useRef(null);
  const [status, setStatus] = useState('connecting');     // connecting | connected | error | ended
  const [error, setError] = useState('');
  const [tiles, setTiles] = useState([]);
  // seed from the green room's choices (MeetingPreJoin) so we connect exactly as the user set up
  const [micOn, setMicOn] = useState(prefs ? prefs.micOn !== false : true);
  const [camOn, setCamOn] = useState(prefs ? prefs.camOn !== false : true);
  /* DEVICES — the hardware the call is actually using, changeable mid-call.
     Until now the green room's picks were applied once at connect and then frozen: plug in a headset
     after joining, or realise the wrong microphone is live, and the only way out was to leave and
     rejoin. Seeded from `prefs` so the first paint shows the truth rather than "System default"
     against a device the user explicitly chose. `''` means system default, matching the green room. */
  /* Reached from inside the connect effect's event handlers, through a ref for the same reason
     `finalizeRef` exists: the effect must never list it as a dependency, or a re-render would tear
     down and rebuild the whole LiveKit room. */
  const refreshDevicesRef = useRef(() => {});
  const [devices, setDevices] = useState({ audioinput: [], videoinput: [], audiooutput: [] });
  const [activeDev, setActiveDev] = useState({
    audioinput: prefs?.micId || '', videoinput: prefs?.camId || '', audiooutput: prefs?.spkId || '',
  });
  // mirrored so `switchDevice` can read the previous value without an impure state updater
  const activeDevRef = useRef(activeDev);
  useEffect(() => { activeDevRef.current = activeDev; }, [activeDev]);
  const switchSeqRef = useRef({});          // per-kind attempt counter — see switchDevice
  const [sharing, setSharing] = useState(false);
  const [audioBlocked, setAudioBlocked] = useState(false);   // the browser refused to autoplay audio
  // the loudness graph's AudioContext, so the "Enable sound" banner can start it as well as LiveKit's
  const boostCtxRef = useRef(null);
  const [screenRecording, setScreenRecording] = useState(false);
  /* LAYOUT + PIN (Zoom-style).
     `layout` 'auto' follows the room: a shared screen takes the stage, otherwise everyone is equal.
     'grid' and 'speaker' are the explicit overrides. `pinned` is a TILE id (see rebuild: stable
     `<identity>:cam` / `<identity>:screen`), so you can pin either someone's camera or their
     screen — they are distinct tiles. A pin implies speaker view; it is the strongest signal. */
  const openMenu = useMenu();          // layout picker — portaled (floating window: see useCallWindow)
  const [layout, setLayout] = useState('auto');
  const [pinned, setPinned] = useState(null);
  /* "Hide self view" (Meet) / "Hide Self View" (Zoom) — a purely LOCAL preference: it changes what
     THIS person sees and publishes nothing, so it can never affect anyone else's window. */
  const [hideSelf, setHideSelf] = useState(false);
  /* LiveKit emits active speakers LOUDEST FIRST. This was a Set, which discarded that order,
     so the stage picked whichever talker happened to sit earliest in the tile array rather
     than the loudest. Keep the array; membership tests use indexOf. */
  const [speakers, setSpeakers] = useState(() => []);
  const gridRef = useRef(null);
  const audioRef = useRef(null);
  const screenRecorderRef = useRef(null);
  const screenCaptureChunksRef = useRef([]);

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
  const [reactAnchor, setReactAnchor] = useState(null);   // trigger rect — the popover is portaled, so it needs coords
  const [reactSearch, setReactSearch] = useState('');
  const [reactCat, setReactCat] = useState('');
  const overlayRef = useRef(null);                        // the body-level, unzoomed overlay root — the popovers' host UNLESS fullscreen is active (see popHost)
  const reactPopRef = useRef(null);
  /* ── ADD PEOPLE (drop-up) ────────────────────────────────────────────────────────────────────
     A searchable multi-select of workspace members, opened from the control bar. The roster is
     fetched on FIRST open rather than on mount: most calls never use this, and a meeting window
     should not spend a request on it before anyone asks. */
  const [addOpen, setAddOpen] = useState(false);
  const [addAnchor, setAddAnchor] = useState(null);       // trigger rect — same reason as reactAnchor
  const [addQuery, setAddQuery] = useState('');
  const [addPicked, setAddPicked] = useState(() => new Set());
  const [people, setPeople] = useState([]);
  const [peopleLoading, setPeopleLoading] = useState(false);
  const [adding, setAdding] = useState(false);
  const addPopRef = useRef(null);
  const [recording, setRecording] = useState(!!join.recording);
  const recordedEverRef = useRef(!!join.recording);
  const transcriberRef = useRef(null);
  const canRecord = !!join.can_record;
  // does THIS client own transcript capture, or does the server-side Deepgram agent? (see the speech
  // effect below). Older servers don't send the flag — default to true so the fallback still works.
  const browserCaptions = join.browser_captions !== false;
  const myId = join.identity;
  const myName = join.name || 'You';
  // Refs the long-lived room-event handlers read WITHOUT being in their dependency array (the connect
  // effect binds once and would otherwise close over the first render's state). Kept in sync below.
  const handUpRef = useRef(false);
  const chatOpenRef = useRef(false);
  // A full LiveKit reconnect tears down and re-adds every remote participant; surface it so the UI
  // shows "Reconnecting…" instead of an empty room, and so the pin can be preserved across it.
  const [reconnecting, setReconnecting] = useState(false);

  // what was written when the meeting was SCHEDULED — the agenda + any attached files. Surfaced in-call
  // behind the "Details" control so people don't have to leave the room to find them.
  const [infoOpen, setInfoOpen] = useState(false);
  const meetingDesc = (join.description || '').trim();
  const meetingFiles = Array.isArray(join.attachments) ? join.attachments : [];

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

  // Every reaction schedules its own auto-expiry; track the ids so a Leave/unmount within 3.6s of a
  // reaction doesn't fire setReactions against an unmounted tree (React's "state update on unmounted
  // component" warning). Cleared in a dedicated unmount effect below.
  const reactionTimersRef = useRef([]);
  const pushReaction = useCallback((emoji, name) => {
    const key = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    setReactions((rs) => [...rs, { key, emoji, name }].slice(-12));
    const id = setTimeout(() => {
      setReactions((rs) => rs.filter((x) => x.key !== key));
      reactionTimersRef.current = reactionTimersRef.current.filter((t) => t !== id);
    }, 3600);
    reactionTimersRef.current.push(id);
  }, []);
  useEffect(() => () => { reactionTimersRef.current.forEach(clearTimeout); reactionTimersRef.current = []; }, []);
  const pushCaption = useCallback((name, text) => {
    const key = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    setCaptions((cs) => [...cs, { key, name, text }].slice(-5));
  }, []);
  const [interimCaption, setInterimCaption] = useState('');

  /* The last tile list we published to React, so `rebuild` can tell a real change from a no-op.
     This is what makes the reconcile loop below free: without it, re-deriving every couple of
     seconds would hand React a brand-new array each time and re-render the whole grid forever. */
  const tilesRef = useRef([]);

  const rebuild = useCallback((room) => {
    if (!room) return;
    const list = [];
    /* ONE TILE PER TRACK, not per participant.
       This used to push a single tile with `track: screen || vid`, so a participant who started
       sharing had their CAMERA DISCARDED — their face vanished for everyone, including their own
       self-view, for the whole share. That is also why "my video doesn't come back": there was no
       camera tile to come back to, only a screen tile that was replaced. Zoom shows the shared
       screen AND the presenter, and you cannot pin "someone's camera" or "someone's screen"
       separately unless they are separate tiles in the first place. So a sharing participant now
       yields two: `<identity>:screen` and `<identity>:cam`. The ids are stable, which is what the
       pin is keyed on. */
    const add = (p, isLocal) => {
      let vid = null, screen = null;
      p.trackPublications.forEach((pub) => {
        if (!pub.track) return;
        if (pub.source === Track.Source.ScreenShare) {
          /* THE BLACK-FRAME GUARD. A <video> whose track stops delivering frames does not go blank —
             it holds the last frame it received, and the last frame of a screen share is usually
             black. So a screen tile that outlives its share is a full-stage black rectangle, still
             labelled "Presenting", that `firstScreen` keeps promoting and nothing clears.

             The two sides need DIFFERENT tests, because the SDK behaves differently on each:
               · LOCAL — `isScreenShareEnabled` flips the instant sharing stops, and `LocalTrack.stop()`
                 really does stop the MediaStreamTrack, so `readyState === 'ended'` is a genuine
                 second signal here. (The local participant also unpublishes in a clean order —
                 delete, then emit, then clear — which is why the SHARER's own window always looked
                 right while everyone else's did not.)
               · REMOTE — neither of those applies. `RemoteTrack.stop()` deliberately does NOT stop
                 the MediaStreamTrack (verified in livekit-client 2.19.2: it calls `disable()` so the
                 transceiver can be re-used), so `readyState` stays 'live' forever and that check is
                 dead weight on this side. `isSubscribed` is no better: it is literally
                 `this.track !== undefined`, so it can only ever be true once we are past the
                 `if (!pub.track)` line above. `isMuted` is the one remaining signal with content —
                 it catches a sender that MUTES its screen track rather than unpublishing it.
             The timing half of this — a rebuild that runs while the SDK is mid-teardown and every
             field still reads "live" — is handled at the TrackUnsubscribed listener, not here. */
          const mst = pub.track.mediaStreamTrack;
          const active = isLocal
            ? (p.isScreenShareEnabled && !(mst && mst.readyState === 'ended'))
            : !pub.isMuted;
          if (active) screen = pub.track;
        } else if (pub.source === Track.Source.Camera) {
          vid = pub.track;
        }
      });
      const suffix = isLocal ? ':l' : '';
      /* SNAPSHOT the mute flags onto the tile. `Tile` reads `participant.isMicrophoneEnabled` and
         `isCameraEnabled` while rendering, but those live on the participant OBJECT, which LiveKit
         mutates in place — so the change-detection below, which compares old tiles against new,
         would see two identical entries and skip the re-render. The mic badge and the camera-off
         avatar would then be frozen at whatever they were when something else last forced a render.
         Capturing the values at build time is what makes the comparison able to see them move. */
      const flags = { micEnabled: !!p.isMicrophoneEnabled, camEnabled: !!p.isCameraEnabled };
      if (screen) {
        list.push({ id: `${p.identity}${suffix}:screen`, participant: p, track: screen,
                    isScreen: true, isLocal, ...flags });
      }
      // The camera tile is emitted even with no track: LiveKit MUTES a camera rather than
      // unpublishing it, and the Tile already paints the avatar placeholder in that case.
      list.push({ id: `${p.identity}${suffix}:cam`, participant: p, track: vid,
                  isScreen: false, isLocal, ...flags });
    };
    room.remoteParticipants.forEach((p) => { if (!isServiceParticipant(p)) add(p, false); });
    /* Self LAST. Two things depend on it: the gallery reads left-to-right with you at the end (as
       Meet does), and the minimised PiP falls back to `:first-child` when nothing is focused, so a
       remote participant gets the PiP rather than your own camera. It is also why the hideable
       self-view tile can never BE `:first-child` while another person is in the room. */
    add(room.localParticipant, true);
    /* Publish only a list that actually differs. Compared by IDENTITY of the LiveKit track object,
       not by its underlying MediaStreamTrack — switching microphone or camera mid-call replaces the
       MediaStreamTrack inside the SAME LiveKit track, and treating that as a change would re-render
       the grid and re-run Tile's attach effect for no reason. */
    const prev = tilesRef.current;
    const same = prev.length === list.length && list.every((t, i) => {
      const q = prev[i];
      return q && q.id === t.id && q.track === t.track && q.isScreen === t.isScreen && q.isLocal === t.isLocal
        && q.micEnabled === t.micEnabled && q.camEnabled === t.camEnabled;
    });
    if (!same) { tilesRef.current = list; setTiles(list); }
    setMicOn(room.localParticipant.isMicrophoneEnabled);
    setCamOn(room.localParticipant.isCameraEnabled);
    setSharing(!!room.localParticipant.isScreenShareEnabled);
  }, []);

  // ── connect ────────────────────────────────────────────────────────────────
  useEffect(() => {
    let alive = true;
    const room = new Room({ adaptiveStream: true, dynacast: true });
    roomRef.current = room;
    setStatus('connecting'); setError('');

    const onUpdate = () => { if (alive) rebuild(room); };
    /* The <audio> nodes WE appended, keyed by the LiveKit track object. We have to keep our own list:
       by the time RoomEvent.TrackUnsubscribed reaches us, `RemoteTrackPublication.setTrack(undefined)`
       has ALREADY called `prevTrack.detach()`, and detach with no argument empties
       `attachedElements` before the event is emitted — the same emit-before-clear ordering that
       produced the black screen-share stage. So `detach()` returns an EMPTY array here and can never
       be the list of nodes to remove; a hidden node was surviving every subscribe cycle. Scoped to
       this effect, which is exactly one room connection. */
    const audioEls = new Map();
    /* The boost graph, one entry per track (see boostAudioElement + REMOTE_AUDIO_GAIN). ONE
       AudioContext for the whole room — browsers cap how many a page may hold, so a new one per
       track would exhaust them in a large call. Created lazily: joining a meeting is a click, so by
       the time any audio arrives the context starts `running` and needs no unlocking. */
    let audioCtx = null;
    /* The node our <audio> children (and their pumps) were appended into, remembered at append time.
       Teardown cannot re-derive it: React has usually nulled `audioRef.current` by then. */
    let audioHost = null;
    const boosts = new Map();
    const ensureCtx = () => {
      if (audioCtx) return audioCtx;
      const AC = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
      if (!AC) return null;                       // no Web Audio: the call plays untouched
      try {
        audioCtx = new AC();
        boostCtxRef.current = audioCtx;         // so the "Enable sound" banner can start it too
        /* THE STATE OF THIS CONTEXT DECIDES WHETHER ANYONE CAN HEAR THE CALL, so follow it both
           ways. A suspended context feeds the elements a SILENT stream — and a browser can suspend
           one at any moment, not only at the start: backgrounding the tab on a phone is the common
           case. So on anything other than `running`, put every element back on its own untouched
           stream (quieter, but audible), and re-apply the boost when it comes back. */
        audioCtx.onstatechange = () => {
          if (!alive || !audioCtx) return;
          if (audioCtx.state === 'running') boostAll();
          else if (audioCtx.state === 'suspended') { unboostAll(); audioCtx.resume().catch(() => {}); }
          else unboostAll();                    // 'closed', or anything a future browser adds
        };
        if (audioCtx.state !== 'running') audioCtx.resume().catch(() => { /* the banner offers this */ });
      } catch { audioCtx = null; }
      return audioCtx;
    };
    const boostOne = (track, el) => {
      if (boosts.has(track)) return;
      const undo = boostAudioElement(ensureCtx(), el);
      if (undo) boosts.set(track, undo);
    };
    const boostAll = () => { audioEls.forEach((el, track) => boostOne(track, el)); };
    /* Drop every boost and hand the elements back their own streams. This is the SAFE state: the
       call is as loud as it was before any of this existed, and it is what a suspended or closed
       context must fall back to rather than playing silence. */
    const unboostAll = () => {
      boosts.forEach((undo) => { try { undo(); } catch { /* ignore */ } });
      boosts.clear();
    };
    // one <audio> element PER remote audio track — attaching several tracks to a single element makes
    // livekit's attachToElement evict the previous one (only the last participant would be audible)
    const onAudio = (track) => {
      if (track.kind !== 'audio') return;
      try {
        // If teardown has begun (alive=false, or React already nulled audioRef during unmount), do
        // NOT append — a post-unmount TrackSubscribed would otherwise fall back to document.body and
        // leave a live <audio autoplay> node with nothing left to remove it.
        if (!alive || !audioRef.current) return;
        const el = track.attach();          // livekit creates a dedicated element
        el.autoplay = true;
        el.style.display = 'none';
        const host = audioRef.current.parentNode || document.body;
        audioHost = host;                   // remembered so teardown can sweep the pumps it hosts
        host.appendChild(el);
        audioEls.set(track, el);
        boostOne(track, el);
      } catch { /* ignore */ }
    };
    /* Remove OUR node on unsubscribe. `track.detach()` is kept as belt-and-braces — it no-ops on an
       already-empty list, and a RemoteAudioTrack's detach also disconnects its Web Audio graph — but
       the removal that actually happens is the one keyed off `audioEls`. Screen sharing made this
       matter: its audio track is created and torn down on every start/stop, so the orphans that used
       to accumulate once per participant now accumulated once per share. */
    const offAudio = (track) => {
      if (track.kind !== 'audio') return;
      // tear the boost down FIRST — it restores the element's own stream, which detach then clears
      const undo = boosts.get(track);
      if (undo) { boosts.delete(track); try { undo(); } catch { /* ignore */ } }
      try { track.detach().forEach((el) => el.remove()); } catch { /* ignore */ }
      const el = audioEls.get(track);
      if (el) { audioEls.delete(track); try { el.remove(); } catch { /* ignore */ } }
    };
    const onData = (payload, participant, _kind, topic) => {
      if (!alive) return;
      let msg;
      try { msg = JSON.parse(dec.current.decode(payload)); } catch { return; }
      const who = displayName(participant);
      const idn = participant?.identity || '';
      if (topic === CHAT_TOPIC && msg.text) {
        const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        setMessages((ms) => [...ms, { id: `${idn}_${Date.now()}`, name: who, text: String(msg.text).slice(0, 2000), time, self: false }]);
        // Read the OPEN state from a ref, not by calling setChatOpen with a side-effecting updater — an
        // impure updater double-fires under React StrictMode (dev) and over-counts unread.
        if (!chatOpenRef.current) setUnread((u) => u + 1);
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

    // A new participant missed any hand-raise / recording state broadcast before they joined (LiveKit
    // data messages only reach peers connected at send time). Replay MY current state to them so a
    // late joiner sees my raised hand — mirrors how `recording` is seeded from the join payload.
    const onParticipantJoin = () => {
      if (!alive) return;
      if (handUpRef.current) publish(HAND_TOPIC, { raised: true }, true);
      onUpdate();
    };
    room
      .on(RoomEvent.ParticipantConnected, onParticipantJoin)
      .on(RoomEvent.ParticipantDisconnected, (p) => { if (alive) setHands((hs) => { const n = new Set(hs); n.delete(p?.identity); return n; }); onUpdate(); })
      .on(RoomEvent.TrackSubscribed, (t) => { onAudio(t); onUpdate(); })
      /* THE BLACK STAGE, exactly. LiveKit emits Unsubscribed from INSIDE
         `RemoteTrackPublication.setTrack(undefined)` — after `prevTrack.detach()` has already set
         `srcObject = null` on our <video>, but BEFORE `this.track = undefined` on the next line, and
         before `RemoteParticipant.trackPublications.delete(sid)` after that. EventEmitter is
         synchronous, so `rebuild` ran in that window and every field it reads still said the share
         was live: the publication was present, `pub.track` was set, and `isSubscribed` is literally
         `this.track !== undefined`. It re-added a screen tile whose video had just been emptied — a
         full-stage black rectangle, still captioned "Presenting", that nothing cleared until some
         unrelated event (anyone toggling a mic) happened to rebuild again.
         So rebuild TWICE: once now, because most transitions are fine, and once on the microtask
         queue, by which point that synchronous mutation has finished and the publication is gone.
         `queueMicrotask`, not a timer — it runs before the browser paints, so there is no flash. */
      .on(RoomEvent.TrackUnsubscribed, (t) => { offAudio(t); onUpdate(); queueMicrotask(onUpdate); })
      // A failed subscribe leaves a camera tile that is pixel-identical to a mute and never repaints;
      // rebuild so it tracks the SDK's retry/state instead of freezing until an unrelated event.
      .on(RoomEvent.TrackSubscriptionFailed, onUpdate)
      .on(RoomEvent.LocalTrackPublished, onUpdate)
      .on(RoomEvent.LocalTrackUnpublished, onUpdate)
      /* A REMOTE publish/unpublish. These were missing, and the unpublish is the one that matters:
         LiveKit only fires TrackUnsubscribed when the track was actually subscribed at the time, so
         an unpublish that arrives on a publication we had already lost the subscription to (a paused
         adaptive stream, a failed or dropped subscribe, a reconnect) removed the publication and
         told this component nothing. */
      .on(RoomEvent.TrackPublished, onUpdate)
      .on(RoomEvent.TrackUnpublished, onUpdate)
      .on(RoomEvent.TrackMuted, onUpdate)
      .on(RoomEvent.TrackUnmuted, onUpdate)
      /* The SFU pausing or resuming a stream changes whether a tile has pixels, which is exactly the
         difference between "a screen share" and "a black rectangle". */
      .on(RoomEvent.TrackStreamStateChanged, onUpdate)
      .on(RoomEvent.ActiveSpeakersChanged, (spk) => { if (alive) setSpeakers((spk || []).map((s) => s.identity)); })
      /* Hardware appearing or disappearing mid-call — plugging in a headset is the single most
         common reason somebody wants the picker at all, and LiveKit itself may re-select a device
         in response, so re-read both the list AND which device is now live. */
      /* AUTOPLAY BLOCKED. A browser will refuse to play audio that was never unlocked by a user
         gesture, and LiveKit's own retry — muting the element and playing it again — only applies
         when the stream also carries video, so an audio-only element just fails and stays silent.
         The room can recover, but only from inside a real click, so surface one. This matters more
         now that a screen share brings its own audio track: an unlucky call would be silent with
         nothing on screen to say so. `playing` is the event's own boolean, so LiveKit recovering by
         itself clears the prompt too. */
      .on(RoomEvent.AudioPlaybackStatusChanged, () => {
        if (!alive) return;
        /* `canPlaybackAudio` also goes false for a reason that is NOT a blocked autoplay: on connect
           LiveKit races an AudioContext resume against a 200ms timer and reports false if the resume
           loses, which a busy main thread can easily cause. Alone in a room, or before anyone has
           published audio, that would show a "your browser blocked the audio" banner about audio
           that does not exist — and there would be nothing for the button to unblock. Only claim it
           when there is remote audio that ought to be playing. */
        const hasRemoteAudio = Array.from(room.remoteParticipants.values())
          .some((p) => Array.from(p.audioTrackPublications.values()).some((pub) => pub.track));
        setAudioBlocked(!room.canPlaybackAudio && hasRemoteAudio);
      })
      .on(RoomEvent.MediaDevicesChanged, () => { if (alive) refreshDevicesRef.current(); })
      .on(RoomEvent.ActiveDeviceChanged, (kind, deviceId) => {
        if (alive && kind) setActiveDev((d) => ({ ...d, [kind]: deviceId || '' }));
      })
      .on(RoomEvent.DataReceived, onData)
      // A FULL reconnect unwinds every remote participant (they briefly leave the tile list) then
      // rejoins with the SAME identities. Surface the interim state and let the pin survive it (the
      // pin-cleanup effect is guarded on `reconnecting`).
      .on(RoomEvent.Reconnecting, () => { if (alive) setReconnecting(true); })
      .on(RoomEvent.Reconnected, () => { if (alive) { setReconnecting(false); onUpdate(); if (handUpRef.current) publish(HAND_TOPIC, { raised: true }, true); } })
      .on(RoomEvent.Disconnected, () => { if (alive) setStatus((s) => (s === 'connected' ? 'ended' : s)); });

    (async () => {
      try {
        await room.connect(join.url, join.token);
        if (!alive) { try { room.disconnect(); } catch { /* ignore */ } return; }
        setStatus('connected');
        playJoinChime();
        // honor the green room's mic/cam choice (and its device pick) instead of force-enabling both
        const wantMic = prefs ? prefs.micOn !== false : true;
        const wantCam = prefs ? prefs.camOn !== false : true;
        try { await room.localParticipant.setMicrophoneEnabled(wantMic, prefs?.micId ? { deviceId: prefs.micId } : undefined); } catch { /* denied */ }
        if (!alive) return;
        try { await room.localParticipant.setCameraEnabled(wantCam, prefs?.camId ? { deviceId: prefs.camId } : undefined); } catch { /* denied */ }
        if (!alive) return;
        // the green room's SPEAKER pick (only offered where setSinkId exists — see MeetingPreJoin)
        if (prefs?.spkId) { try { await room.switchActiveDevice('audiooutput', prefs.spkId); } catch { /* output switching refused */ } }
        if (alive) rebuild(room);
      } catch (e) {
        if (alive) { setError(e?.message || 'Could not connect to the meeting.'); setStatus('error'); }
        try { room.disconnect(); } catch { /* ignore */ }
      }
    })();

    // An unmount that isn't the Leave button (route change, host teardown, React remount) still ends the
    // meeting for this client — so run the same finalize trigger here. Read the room's occupancy BEFORE
    // nulling the ref, and go through finalizeRef so this effect never re-runs on a re-render.
    return () => {
      alive = false;
      /* Take the audio nodes out of the document ourselves. A disconnect does not necessarily emit a
         per-track unsubscribe, and clearing the Map alone would strand the elements — they are
         portalled to <body>, so nothing else would ever remove them. */
      unboostAll();
      audioEls.forEach((el) => { try { el.remove(); } catch { /* ignore */ } });
      audioEls.clear();
      /* Net for a pump that escaped its `undo` (an exception between appending it and the closure
         being stored). A pump is MUTED, so a stranded one is inaudible — it would never be noticed,
         and it would hold a remote stream pulled for the life of the page. Scoped to the node we
         appended into, so a second room's pumps are never touched. */
      if (audioHost) {
        try { audioHost.querySelectorAll('[data-atmos-audio-pump]').forEach(releaseAudioPump); } catch { /* ignore */ }
        audioHost = null;
      }
      /* Close the context. A browser allows only a handful per page, so leaving one behind on every
         meeting would eventually stop new calls being boosted at all. */
      if (audioCtx) { try { audioCtx.onstatechange = null; audioCtx.close(); } catch { /* ignore */ } audioCtx = null; }
      boostCtxRef.current = null;
      try { finalizeRef.current(true); } catch { /* ignore */ }
      roomRef.current = null;
      try { room.disconnect(); } catch { /* ignore */ }
    };
  }, [join, rebuild, pushReaction, pushCaption]);

  // ── speech capture: transcribe MY OWN speech for live captions and/or the transcript ──
  //
  // This used to require `recording`, so the Captions button did nothing on its own: it only toggled
  // the VISIBILITY of a caption list that nothing was ever filling. Unless somebody had also started
  // transcript recording, turning captions on showed an empty screen — "the captions are not working".
  //
  // Captions and recording are independent: speech recognition runs when EITHER is on. Enabling
  // captions alone does NOT start a transcript — a finalized line is only PERSISTED while `recording`
  // is on, so turning captions on can never silently record the meeting.
  //
  // The persisted transcript's primary producer is the server-side Deepgram agent
  // (meetings/transcribe_agent.py → /api/meetings/agent-caption). This browser POST is the FALLBACK: it
  // is what makes the transcript exist at all when that worker isn't deployed (previously nothing ever
  // called postCaption, so the buffer stayed empty and "nothing was saved" no matter what the toggle
  // did). The server tells us which producer owns this meeting via join.browser_captions, so the two
  // never both write — that would buffer every utterance twice.
  useEffect(() => {
    if (status !== 'connected' || (!recording && !showCaptions)) return undefined;
    if (!speechSupported()) return undefined;
    const t = createTranscriber({
      onFinal: (text) => {
        publish(CAP_TOPIC, { name: myName, text }, false);
        pushCaption(myName, text);
        if (recording && browserCaptions) postCaption(eid, text);
        setInterimCaption('');
      },
      onInterim: (text) => {
        setInterimCaption(text);
      },
    });
    if (!t) return undefined;
    transcriberRef.current = t;
    t.start();
    return () => { try { t.stop(); } catch { /* ignore */ } transcriberRef.current = null; };
  }, [status, recording, showCaptions, browserCaptions, eid, myName, publish, pushCaption]);

  /* CONVERGENCE — the tile list re-derives itself on a timer, not only on events.
     Every fix above makes a specific transition observable, but this is a distributed real-time
     system: a client cannot guarantee it saw every event, and the failure mode when it misses one is
     the worst kind — a full-screen black rectangle that says "Presenting" and never goes away, with
     no control that clears it and nothing to do but leave the call. So the truth is re-read from the
     room a few times a minute and reconciled. It costs nothing: `rebuild` compares against the last
     published list and only calls setTiles when something genuinely differs, so a steady call does
     zero React work. This is a NET, not the fix — the events above are what make it instant. */
  useEffect(() => {
    if (status !== 'connected') return undefined;
    const t = setInterval(() => { const r = roomRef.current; if (r) rebuild(r); }, TILE_RECONCILE_MS);
    return () => clearInterval(t);
  }, [status, rebuild]);

  /* A pin must not outlive its tile — a pinned participant leaving, or stopping their share, would
     otherwise leave the stage empty with no way back except un-pinning something invisible.
     EXCEPT during a full reconnect: LiveKit briefly removes every remote participant then re-adds
     them with the SAME tile ids, so clearing the pin here would drop it spuriously. Skip while
     reconnecting; when it finishes, the same-id tile reappears and the still-set pin re-resolves. */
  useEffect(() => {
    if (reconnecting) return;
    if (pinned && !tiles.some((t) => t.id === pinned)) setPinned(null);
  }, [tiles, pinned, reconnecting]);

  /* SELF-VIEW — hidden by CSS, never removed from the tree (unmounting detaches the track and the
     [track] effect will not re-run to repair it). Only my CAMERA tile is hideable: my shared SCREEN
     is a presentation and stays. Refused when I am the only person in the room, because hiding the
     one tile there is leaves an empty stage and no obvious way back. */
  const selfCamId = tiles.find((t) => t.isLocal && !t.isScreen)?.id || null;
  const canHideSelf = !!selfCamId && tiles.filter((t) => !t.isScreen).length > 1;
  const hiddenId = hideSelf && canHideSelf ? selfCamId : null;
  /* Everything that decides the LAYOUT counts only what is on screen, or the grid reserves a cell
     for the hidden tile and leaves a hole where the self-view used to be. */
  const shownTiles = hiddenId ? tiles.filter((t) => t.id !== hiddenId) : tiles;

  const firstScreen = shownTiles.find((t) => t.isScreen) || null;
  /* The loudest CURRENT speaker, in LiveKit's own ranking. */
  const loudestId = speakers.find((id) => shownTiles.some((t) => !t.isScreen && t.participant?.identity === id));
  /* DWELL — the stage must not chase every syllable.
     Without hysteresis the focus changes on every ActiveSpeakersChanged, so two people in a normal
     back-and-forth make the stage flip several times a sentence, and a cough promotes a stranger.
     Meet and Zoom both hold the current speaker briefly before yielding. We keep the last speaker
     when nobody is talking, and require a new one to hold the floor for SPEAKER_DWELL_MS. */
  const [stageSpeaker, setStageSpeaker] = useState(null);
  const dwellRef = useRef({ id: null, since: 0 });
  useEffect(() => {
    if (!loudestId) return undefined;               // silence keeps whoever had the stage
    if (loudestId === stageSpeaker) { dwellRef.current = { id: null, since: 0 }; return undefined; }
    if (dwellRef.current.id !== loudestId) dwellRef.current = { id: loudestId, since: Date.now() };
    const wait = Math.max(0, SPEAKER_DWELL_MS - (Date.now() - dwellRef.current.since));
    const t = setTimeout(() => {
      if (dwellRef.current.id === loudestId) setStageSpeaker(loudestId);
    }, wait);
    return () => clearTimeout(t);
  }, [loudestId, stageSpeaker]);

  const speakerTile = shownTiles.find((t) => !t.isScreen && t.participant?.identity === stageSpeaker) || null;
  const pinnedTile = (pinned && shownTiles.find((t) => t.id === pinned)) || null;
  /* What the stage shows, in order.
     1. A PINNED SCREEN. With two people presenting, `firstScreen` is whichever share started first,
        so pinning the OTHER one did nothing at all while the pin button showed as pressed — you
        could not choose between two shares. A pin on a screen is an explicit "show me this one".
     2. ANY SHARED SCREEN OUTRANKS A PIN ON A PERSON. Pinning a face while someone presents used to
        demote the presentation to a 96px filmstrip thumbnail — the one thing in the call nobody can
        afford to lose. That pin is honoured again as soon as the share ends.
     3. Then the pin, then the active speaker. */
  const pinnedScreen = pinnedTile && pinnedTile.isScreen ? pinnedTile : null;
  const focusTile = pinnedScreen
    || firstScreen
    || pinnedTile
    || (layout === 'grid' ? null : (speakerTile || shownTiles.find((t) => !t.isLocal) || null));
  /* A presentation ALWAYS takes the stage, even in Grid — Meet and Zoom both do this, because a
     grid of equal tiles turns a shared screen into an unreadable postage stamp with no indication
     that anyone is presenting at all. */
  const stageMode = firstScreen ? 'speaker'
    : pinned ? 'speaker'
    : layout === 'auto' ? (shownTiles.length > 2 ? 'speaker' : 'grid')
    : layout;
  const showSpeaker = stageMode === 'speaker' && !!focusTile && shownTiles.length > 1;
  /* PEOPLE, not tiles. A participant who shares their screen yields TWO tiles (`:screen` + `:cam`),
     so the header read "3" for two people the moment one of them presented. Service participants
     are already excluded upstream. */
  const peopleCount = new Set(tiles.filter((t) => !t.isScreen)
    .map((t) => t.participant?.identity).filter(Boolean)).size;
  const presenting = firstScreen ? displayName(firstScreen.participant) : '';
  // Gallery only: speaker mode derives its own sizes from the filmstrip variables.
  useTileLayout(gridRef, shownTiles.length, showSpeaker ? 'speaker' : 'gallery');
  const togglePin = useCallback((id) => setPinned((cur) => (cur === id ? null : id)), []);

  // ── controls ─────────────────────────────────────────────────────────────────
  const toggleMic = async () => { const r = roomRef.current; if (!r) return; const v = !micOn; setMicOn(v); try { await r.localParticipant.setMicrophoneEnabled(v); } catch { setMicOn(!v); } };
  const toggleCam = async () => { const r = roomRef.current; if (!r) return; const v = !camOn; setCamOn(v); try { await r.localParticipant.setCameraEnabled(v); } catch { setCamOn(!v); } };

  /* Read the device lists.
     PER KIND, deliberately — `Room.getLocalDevices()` with no kind cannot tell whether a list is
     complete, so it takes the safe branch and calls getUserMedia for BOTH audio and video, which
     turns the camera on just because somebody opened the speaker picker. Asking per kind also lets
     the SDK do the one thing hand-rolled `enumerateDevices()` cannot: a browser reports EMPTY LABELS
     until permission is granted, and `getLocalDevices(kind, true)` acquires it, re-enumerates and
     stops its temporary track — the difference between "Microphone 1 / Microphone 2" and real names. */
  const refreshDevices = useCallback(async () => {
    const kinds = ['audioinput', 'videoinput', 'audiooutput'];
    const lists = await Promise.all(kinds.map((k) => Room.getLocalDevices(k, true).catch(() => [])));
    setDevices(Object.fromEntries(kinds.map((k, i) => [k, lists[i] || []])));
    /* Re-read what is LIVE, not what we last asked for — LiveKit re-selects a device by itself when
       hardware disappears. But `getActiveDevice` is not always an ANSWER: LiveKit seeds its map with
       the literal string 'default' for all three kinds and only replaces it once a track is actually
       published for that kind. So somebody who joined with their camera off, having chosen a
       specific camera in the green room, would have that choice overwritten by the placeholder and
       the picker would tick the wrong row. Adopt it only when it names a device we enumerated, and
       never let the placeholder overwrite a real pick we already hold. */
    const r = roomRef.current;
    if (r) {
      setActiveDev((d) => {
        const next = { ...d };
        kinds.forEach((k, i) => {
          const id = r.getActiveDevice(k);
          if (!id) return;
          if (!(lists[i] || []).some((dev) => dev.deviceId === id)) return;
          if (id === 'default' && next[k]) return;
          next[k] = id;
        });
        return next;
      });
    }
  }, []);
  useEffect(() => { refreshDevicesRef.current = refreshDevices; }, [refreshDevices]);
  // read the hardware once the call is up, so the first time the picker opens it is already correct
  useEffect(() => { if (status === 'connected') refreshDevices(); }, [status, refreshDevices]);

  /* Switch one device, and tell the truth about whether it worked.
     Both failure channels are real and neither can be ignored: `switchActiveDevice` RETURNS false
     when the constraint did not take, and THROWS for an audio output the browser cannot redirect
     (every Safari-based browser refuses setSinkId outright) or for a device that has been unplugged
     since the list was read — its `exact` argument defaults to true, so a missing device is an
     OverconstrainedError, not a silent fallback. The optimistic tick is rolled back in both cases,
     because a picker showing a checkmark against a device that is not live is worse than no picker. */
  const switchDevice = useCallback(async (kind, deviceId) => {
    const r = roomRef.current; if (!r) return;
    /* `prev` comes from a REF, not from inside a setState updater. Reading it there would make the
       updater impure, and React StrictMode invokes updaters twice in development — the second run
       would capture the value the first run just wrote, so `prev` would BE the new device and the
       rollback below would roll back to exactly what failed. */
    const prev = activeDevRef.current[kind] || '';
    /* ONLY THE NEWEST ATTEMPT MAY WRITE. Pick B, then pick C before B has resolved: if C succeeds
       first and B then fails, B's rollback would write the device from BEFORE B — undoing C, which
       is live. The picker would tick a device nobody is using. A per-kind sequence number makes a
       superseded attempt silent: it neither rolls back nor toasts. */
    const seq = (switchSeqRef.current[kind] = (switchSeqRef.current[kind] || 0) + 1);
    const current = () => switchSeqRef.current[kind] === seq;
    setActiveDev((d) => ({ ...d, [kind]: deviceId }));
    try {
      const ok = await r.switchActiveDevice(kind, deviceId);
      if (!current()) return;
      if (!ok) {
        setActiveDev((d) => ({ ...d, [kind]: prev }));
        toast('That device could not be used.', { type: 'error' });
        return;
      }
      /* Keep the id we ASKED for. `getActiveDevice` is not updated for a kind with no published
         track — switching microphone while muted is the ordinary case — so re-reading it here would
         snap the tick back to LiveKit's 'default' placeholder even though the switch succeeded. The
         ActiveDeviceChanged listener is what corrects this if LiveKit really does choose otherwise. */
      setActiveDev((d) => ({ ...d, [kind]: deviceId }));
    } catch (e) {
      if (!current()) return;
      setActiveDev((d) => ({ ...d, [kind]: prev }));
      toast(e?.message || 'Could not switch to that device.', { type: 'error' });
    }
  }, []);

  /* The picker itself. Microphone and speaker share one menu because they are one decision — "how do
     I hear and get heard" — which is how Meet presents it; the camera gets its own off the Camera
     control. Built with the app's portaled Menu, which already follows the window into native
     fullscreen (AtmosProvider re-parents the overlay host into the fullscreen element).
     NOT disabled while muted: LiveKit defers the restart to unmute and joining muted is the common
     case, so disabling the picker there would strand somebody on the wrong microphone — the same
     mistake the green room already documents and avoids. */
  const deviceItems = useCallback((kind, heading) => {
    const list = (devices[kind] || []).filter((d) => d.deviceId);
    if (!list.length) return [{ head: heading }, { label: `No ${heading.toLowerCase()} found`, disabled: true }];
    /* WHICH ROW IS TICKED. `getActiveDevice` is authoritative but only answers once LiveKit has
       actually selected something, and the green room may have passed us nothing at all. When we
       genuinely do not know, the live device is the one the browser would have picked: the entry
       literally called `default` where the browser publishes one (Chrome), otherwise the first. */
    const chosen = activeDev[kind]
      || (list.some((d) => d.deviceId === 'default') ? 'default' : list[0].deviceId);
    /* Every row carries a REAL deviceId. There is deliberately no synthetic "System default" row
       mapping to '': `switchActiveDevice` builds its constraint as `{ exact: deviceId }` (its
       `exact` argument defaults to true), so an empty id becomes `{ exact: '' }` and getUserMedia
       throws OverconstrainedError. The browser's own `default` entry is the system default, and it
       already labels itself as such ("Default - Studio Microphone"). */
    return [
      { head: heading },
      ...list.map((d, i) => ({
        label: d.label || (d.deviceId === 'default' ? `System default ${heading.toLowerCase()}` : `${heading} ${i + 1}`),
        selected: chosen === d.deviceId,
        onClick: () => switchDevice(kind, d.deviceId),
      })),
    ];
  }, [devices, activeDev, switchDevice]);

  const openAudioMenu = useCallback((anchorEl) => {
    refreshDevices();                       // the list is read at the moment of choice, not at join
    openMenu(anchorEl, [
      ...deviceItems('audioinput', 'Microphone'),
      { sep: true },
      ...deviceItems('audiooutput', 'Speaker'),
    ]);
  }, [openMenu, deviceItems, refreshDevices]);

  const openCameraMenu = useCallback((anchorEl) => {
    refreshDevices();
    openMenu(anchorEl, deviceItems('videoinput', 'Camera'));
  }, [openMenu, deviceItems, refreshDevices]);
  /* The layout menu uses the app's portaled Menu (atmos-ui) — the meeting window is a floating,
     resizable surface (useCallWindow), and a popup positioned inside it would inherit the same
     zoom/stacking traps documented for the rest of the app. */
  const openLayoutMenu = useCallback((anchorEl) => {
    const pick = (id) => { setLayout(id); setPinned(null); };
    openMenu(anchorEl, [
      { label: 'Auto', sub: 'Follow the room — a presentation or the speaker takes the stage',
        icon: 'fit', selected: !pinned && layout === 'auto',
        onClick: () => pick('auto') },
      { label: 'Grid', sub: 'Everyone the same size', icon: 'grid', selected: !pinned && layout === 'grid',
        onClick: () => pick('grid') },
      { label: 'Speaker', sub: 'One large tile + a filmstrip', icon: 'expand', selected: !pinned && layout === 'speaker',
        onClick: () => pick('speaker') },
      /* The separator belongs to the group below it, so it is only emitted when that group has
         something in it — otherwise the menu ends on a divider with nothing after it. */
      ...(canHideSelf || pinned ? [{ sep: true }] : []),
      /* Self-view is offered only when there is someone else to look at — hiding your own tile in
         an empty room leaves a blank stage. */
      ...(canHideSelf ? [{
        label: hideSelf ? 'Show self view' : 'Hide self view',
        sub: hideSelf ? 'Put your own tile back' : 'Everyone still sees you',
        icon: 'eye', selected: hideSelf,
        onClick: () => {
          /* Drop a pin on your own tile as you hide it. The pin control lives ON the tile, so a
             pinned-and-hidden self-view is a state you cannot get out of. */
          if (!hideSelf && pinned === selfCamId) setPinned(null);
          setHideSelf((v) => !v);
        },
      }] : []),
      ...(pinned ? [{ label: 'Unpin', icon: 'x', onClick: () => setPinned(null) }] : []),
    ]);
  }, [openMenu, layout, pinned, canHideSelf, hideSelf, selfCamId]);

  const toggleShare = async () => {
    const r = roomRef.current; if (!r) return;
    const v = !sharing;
    try {
      await r.localParticipant.setScreenShareEnabled(v, SCREEN_CAPTURE, SCREEN_PUBLISH);
      setSharing(v);
      /* Rebuild NOW, off the resolved promise, instead of waiting for the LocalTrackUnpublished
         event. On stop, the publication is already gone here, so the stale screen tile is dropped
         immediately and the stage reverts to faces the same frame — no dependence on event timing
         (the browser-native "Stop sharing" path is covered by the ended-track guard in `add`). */
      rebuild(r);
    } catch (e) {
      // The browser owns display-capture permission; do not leave the UI claiming the share started.
      setSharing(!!r.localParticipant.isScreenShareEnabled);
      rebuild(r);
      toast(e?.message || 'Screen sharing was not granted by your browser.', { type: 'error' });
    }
  };

  // This captures the sender's actual LiveKit screen-share MediaStream. It intentionally remains a
  // local download: server/cloud recording needs LiveKit Egress plus a configured storage destination;
  // silently uploading screen pixels would be a privacy regression. The UI makes this scope explicit.
  const stopScreenCapture = useCallback(() => {
    const recorder = screenRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') recorder.stop();
    else setScreenRecording(false);
  }, []);
  const toggleScreenCapture = () => {
    if (screenRecording) { stopScreenCapture(); return; }
    if (typeof MediaRecorder === 'undefined') {
      toast('Screen recording is not supported by this browser.', { type: 'error' }); return;
    }
    const r = roomRef.current;
    /* BOTH tracks. This used to collect the screen VIDEO only while asking MediaRecorder for
       `codecs=vp9,opus` — so the file it produced advertised an audio codec and carried no audio.
       Now that the share publishes its audio (SCREEN_CAPTURE above), the recording gets it too. */
    let screenTrack = null, screenAudio = null;
    r?.localParticipant?.trackPublications?.forEach((publication) => {
      if (!publication.track) return;
      if (publication.source === Track.Source.ScreenShare) screenTrack = publication.track.mediaStreamTrack || null;
      else if (publication.source === Track.Source.ScreenShareAudio) screenAudio = publication.track.mediaStreamTrack || null;
    });
    if (!screenTrack) {
      toast('Start screen sharing before recording your screen.', { type: 'info' }); return;
    }
    try {
      const stream = new MediaStream(screenAudio ? [screenTrack, screenAudio] : [screenTrack]);
      const mime = MediaRecorder.isTypeSupported?.('video/webm;codecs=vp9,opus') ? 'video/webm;codecs=vp9,opus' : '';
      const recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
      screenCaptureChunksRef.current = [];
      recorder.ondataavailable = (event) => { if (event.data?.size) screenCaptureChunksRef.current.push(event.data); };
      recorder.onstop = () => {
        const chunks = screenCaptureChunksRef.current;
        screenCaptureChunksRef.current = [];
        screenRecorderRef.current = null;
        setScreenRecording(false);
        if (!chunks.length) return;
        const blob = new Blob(chunks, { type: recorder.mimeType || 'video/webm' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = `atmos-screen-${new Date().toISOString().replace(/[:.]/g, '-')}.webm`;
        document.body.appendChild(anchor); anchor.click(); anchor.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        toast('Screen capture saved locally.', { type: 'success' });
      };
      screenRecorderRef.current = recorder;
      recorder.start(1000);
      setScreenRecording(true);
    } catch (e) {
      toast(e?.message || 'Could not start screen recording.', { type: 'error' });
    }
  };
  useEffect(() => { if (!sharing && screenRecording) stopScreenCapture(); }, [sharing, screenRecording, stopScreenCapture]);
  useEffect(() => () => stopScreenCapture(), [stopScreenCapture]);

  const sendChat = () => {
    const text = draft.trim();
    if (!text) return;
    const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    setMessages((ms) => [...ms, { id: `me_${Date.now()}`, name: myName, text, time, self: true }]);
    publish(CHAT_TOPIC, { text }, true);
    setDraft('');
  };
  useEffect(() => { chatOpenRef.current = chatOpen; }, [chatOpen]);
  /* Opening Chat closes Info — mirroring the Details handler, which already closes Chat. Without this
     the two panels' state desynced: opening Chat over Info hid the InfoPanel (render gate is
     `infoOpen && !chatOpen`) but left the Details button lit with `active={infoOpen}`, and closing
     Chat then re-revealed Info unexpectedly. */
  const toggleChat = () => { setChatOpen((o) => { if (!o) { setUnread(0); setInfoOpen(false); } return !o; }); };

  const handUp = hands.has(myId);
  useEffect(() => { handUpRef.current = handUp; }, [handUp]);
  /* ── ADD PEOPLE ──────────────────────────────────────────────────────────────────────────────
     Who can still be added = every workspace member who is not already an identity in this room.
     Filtering on the LIVE tiles rather than on the event's guest list is deliberate: an ad-hoc
     meeting has no guest list at all, and someone who joined an open meeting is present without
     being a guest. */
  const loadPeople = useCallback(async () => {
    if (people.length || peopleLoading) return;
    setPeopleLoading(true);
    try { setPeople(await listWorkspaceMembers()); }
    catch { toast('Could not load the workspace members', { type: 'error' }); }
    setPeopleLoading(false);
  }, [people.length, peopleLoading]);

  const hereIds = useMemo(() => {
    // A tile carries its LiveKit `participant`, not a flat identity — and one participant can own two
    // tiles (camera + screen share), which a Set collapses. `myId` is `join.identity`, i.e. the uid.
    const s = new Set([myId]);
    for (const t of (tiles || [])) {
      const id = t && t.participant && t.participant.identity;
      if (id) s.add(String(id));
    }
    return s;
  }, [tiles, myId]);

  const addCandidates = useMemo(() => {
    const q = addQuery.trim().toLowerCase();
    return (people || [])
      .filter((p) => p && p.id && !hereIds.has(p.id))
      .filter((p) => !q || `${p.name || ''} ${p.email || ''}`.toLowerCase().includes(q))
      .slice(0, 60);
  }, [people, hereIds, addQuery]);

  const addPeople = async () => {
    const ids = [...addPicked];
    if (!ids.length || adding) return;
    setAdding(true);
    try {
      /* `keep` = who is in the room RIGHT NOW. A quick meeting has no guests, which the join gate
         reads as "open to this workspace" — so the instant it gains its first guest it stops being
         open and everyone already here would be refused on their next join. Sending them keeps
         them on the list in the same write. */
      await inviteToMeeting(eid, ids, [...hereIds]);
      const names = ids.map((id) => (people.find((p) => p.id === id) || {}).name).filter(Boolean);
      toast(names.length === 1 ? `${names[0]} was invited — they'll get a notification to join`
                               : `${ids.length} people were invited to join`, { type: 'success' });
      setAddPicked(new Set());
      setAddOpen(false);
    } catch (e) {
      toast(e.message || 'Could not add people to the meeting', { type: 'error' });
    }
    setAdding(false);
  };

  // Dismiss the add-people drop-up on an outside click or Escape, exactly like the reactions popover.
  useEffect(() => {
    if (!addOpen) return undefined;
    const onDown = (e) => {
      if (addPopRef.current && addPopRef.current.contains(e.target)) return;
      if (e.target.closest && e.target.closest('.mtg-ctl')) return;      // the toggle itself
      setAddOpen(false);
    };
    const onKey = (e) => { if (e.key === 'Escape') setAddOpen(false); };
    document.addEventListener('mousedown', onDown, true);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown, true);
      document.removeEventListener('keydown', onKey);
    };
  }, [addOpen]);

  const closeReact = useCallback(() => { setReactOpen(false); setReactAnchor(null); }, []);
  /* Dismiss the reactions popover on an outside click or Escape — it had neither, so it could only be
     closed by picking an emoji or toggling the button again. Listeners live only while it's open. */
  useEffect(() => {
    if (!reactOpen) return undefined;
    const onDown = (e) => {
      if (reactPopRef.current && reactPopRef.current.contains(e.target)) return;   // inside the popover
      if (e.target.closest && e.target.closest('.mtg-react-wrap')) return;         // the toggle button itself
      closeReact();
    };
    const onKey = (e) => { if (e.key === 'Escape') closeReact(); };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('pointerdown', onDown, true); document.removeEventListener('keydown', onKey); };
  }, [reactOpen, closeReact]);
  const toggleHand = () => {
    const v = !handUp;
    setHands((hs) => { const n = new Set(hs); if (v) n.add(myId); else n.delete(myId); return n; });
    publish(HAND_TOPIC, { raised: v }, true);
  };

  const react = (emoji) => { pushReaction(emoji, myName); publish(REACT_TOPIC, { emoji }, false); closeReact(); };

  const toggleRecording = async () => {
    if (!canRecord) return;
    const v = !recording;
    setRecording(v); if (v) recordedEverRef.current = true;
    publish(REC_TOPIC, { on: v }, true);
    try { await apiSetRecording(eid, v); }
    catch (e) { setRecording(!v); publish(REC_TOPIC, { on: !v }, true); toast(e?.message || 'Could not change recording', { type: 'error' }); }
  };

  // Finalize the transcript on EVERY leave — this is the path that covers "everyone just left" (the
  // organizer's End-for-all and the LiveKit webhook are the other two, and neither is guaranteed to run).
  //
  // It used to be double-gated on `recordedEverRef` AND "I see no remote participants", which is exactly
  // how a captured transcript went missing: a participant who joined after recording was toggled off had
  // recordedEverRef false and never called it, and two people closing at the same moment each still saw
  // the other so NEITHER did. Both gates are now the server's job — it refuses to route when nothing was
  // captured, and it re-checks the real room occupancy with LiveKit before closing the meeting. `last` is
  // only a hint. Idempotent server-side, so the extra calls cost nothing.
  const maybeFinalize = useCallback((beacon = false) => {
    try {
      const r = roomRef.current;
      const lastOut = !r || !r.remoteParticipants || r.remoteParticipants.size === 0;
      finalizeMeeting(eid, { beacon, last: lastOut });
    } catch { /* ignore */ }
  }, [eid]);
  // the connect effect must not re-run when this identity changes, so it reaches it through a ref
  const finalizeRef = useRef(maybeFinalize);
  finalizeRef.current = maybeFinalize;
  const leave = () => { stopScreenCapture(); maybeFinalize(false); try { roomRef.current?.disconnect(); } catch { /* ignore */ } onClose && onClose(); };
  const endAll = async () => {
    stopScreenCapture();
    try { await (onEndForAll && onEndForAll()); } catch { /* ignore */ }   // server /end also routes the transcript
    try { roomRef.current?.disconnect(); } catch { /* ignore */ }
    onClose && onClose();
  };

  // tab-close fallback for the last participant. pagehide is added because beforeunload is unreliable on
  // mobile Safari / bfcache — pagehide fires on the actual unload/navigation there. (Not visibilitychange:
  // that also fires on a plain tab-switch and would finalize mid-meeting.)
  useEffect(() => {
    const onUnload = () => maybeFinalize(true);
    window.addEventListener('beforeunload', onUnload);
    window.addEventListener('pagehide', onUnload);
    return () => { window.removeEventListener('beforeunload', onUnload); window.removeEventListener('pagehide', onUnload); };
  }, [eid]);   // eslint-disable-line react-hooks/exhaustive-deps

  const win = useCallWindow();
  const handsCount = hands.size;
  const minimized = win.mode === 'min';
  const expanded = win.mode === 'max' || win.isFull;

  /* WHERE THE POPOVERS MOUNT — and why it cannot be a constant.
     Both drop-ups portal out of the control row (it clips its overflow, and the room carries a
     transform), and their natural home is the `.mtg-overlay` root. But NATIVE FULLSCREEN is
     requested on `.mtg-room`, which is that root's CHILD — and a fullscreen element renders only
     ITSELF AND ITS DESCENDANTS. Everything else in the document, including its own parent, is
     hidden. So in fullscreen the panel was still being created and still had a real position; it
     simply was not on screen, which reads exactly like a dead button.
     Mounting into the fullscreen element instead keeps the popover inside the rendered subtree, and
     because that element is itself a descendant of `.mtg-overlay`, every `.mtg-overlay .mtg-…` rule
     and the `.atmos-ui` design tokens still apply. `position: fixed` also still resolves against the
     viewport, which the fullscreen element covers, so the anchor maths is unchanged. */
  const popHost = (win.isFull && typeof document !== 'undefined' && document.fullscreenElement)
    || overlayRef.current;

  /* A popover's position is frozen from the trigger's rect at open time, and entering or leaving
     fullscreen moves every control on screen — so an open panel would hang at coordinates that no
     longer mean anything. Close them on the transition rather than trying to re-anchor mid-flight. */
  useEffect(() => {
    setAddOpen(false);
    setReactOpen(false);
    setReactAnchor(null);
  }, [win.isFull, win.mode]);

  // PORTALED TO <body> (outside `.app{zoom}`) so drag/resize pointer math is exact — see useCallWindow.
  // `.atmos-ui` re-establishes the design tokens outside the app subtree.
  return createPortal(
    <div
      ref={overlayRef}
      className={`atmos-ui mtg-overlay${minimized ? ' mtg-overlay--min' : ''}${expanded ? ' mtg-overlay--max' : ''}`}
      role="dialog" aria-modal={expanded ? 'true' : 'false'} aria-label="Meeting"
    >
      <div className="mtg-room" ref={win.rootRef} style={minimized ? win.pipStyle : win.frameStyle}>
        <header className="mtg-hd" onPointerDown={minimized ? win.startPipMove : win.startMove}>
          <span className="mtg-hd-dotgrip" aria-hidden="true"><Icon name="dots" size={14} /></span>
          <span className="mtg-hd-title">{join.title || 'Meeting'}</span>
          {recording && <span className="mtg-rec-pill" title="This meeting is being transcribed"><span className="dot dot--danger" /> Transcript recording</span>}
          {sharing && <span className="mtg-share-pill"><Icon name="screen" size={13} /> Screen sharing</span>}
          {status === 'connected' && (
            <span className="mtg-hd-count" title={`${peopleCount} ${peopleCount === 1 ? 'person' : 'people'} in this call`}>
              <Icon name="users" size={13} />{peopleCount}
            </span>
          )}
          <span className="grow" />
          <div className="mtg-win" onPointerDown={(e) => e.stopPropagation()}>
            {minimized ? (
              <button type="button" className="mtg-winbtn" onClick={win.restore} title="Expand" aria-label="Expand the call">
                <span className="mtg-gl mtg-gl--max" />
              </button>
            ) : (
              <>
                <button type="button" className="mtg-winbtn" onClick={win.minimize} title="Minimize" aria-label="Minimize the call">
                  <span className="mtg-gl mtg-gl--min" />
                </button>
                <button type="button" className="mtg-winbtn" onClick={win.toggleMax}
                        title={win.mode === 'max' ? 'Restore' : 'Maximize'} aria-label={win.mode === 'max' ? 'Restore the call window' : 'Maximize the call window'}>
                  <span className={`mtg-gl ${win.mode === 'max' ? 'mtg-gl--restore' : 'mtg-gl--max'}`} />
                </button>
                <button type="button" className="mtg-winbtn" onClick={win.toggleFullscreen}
                        title={win.isFull ? 'Exit full screen' : 'Full screen'} aria-label={win.isFull ? 'Exit full screen' : 'Enter full screen'}>
                  <Icon name={win.isFull ? 'shrink' : 'expand'} size={14} />
                </button>
              </>
            )}
            <button type="button" className="mtg-winbtn mtg-winbtn--x" onClick={leave} title="Leave" aria-label="Leave the meeting">
              <Icon name="x" size={14} />
            </button>
          </div>
        </header>

        <div className="mtg-body">
          <div className="mtg-stage">
            {/* A full LiveKit reconnect empties the room for a moment; say so instead of showing an
                empty stage. Takes precedence over the overtime nudge. */}
            {reconnecting && (
              <div className="mtg-banner" role="status">
                <span>Reconnecting…</span>
              </div>
            )}
            {/* The browser blocked audio playback. This is only recoverable from inside a real
                click, so the banner IS the fix, not a warning about one. Ranked above the overtime
                nudge: being unable to hear the call beats being reminded it has overrun. */}
            {status === 'connected' && !reconnecting && audioBlocked && (
              <div className="mtg-banner" role="alert">
                <span>Your browser blocked the meeting audio.</span>
                <button type="button" className="mtg-banner-act" onClick={async () => {
                  const r = roomRef.current; if (!r) return;
                  /* Start BOTH — LiveKit's own playback and the loudness graph are separate
                     AudioContexts and a click is the only thing that may start either — but the
                     resume is FIRE-AND-FORGET and must never be awaited.
                     `startAudio()` below is the only path in the app that calls play() on the audio
                     elements, and LiveKit evaluates `elements.map(e => e.play())` as an argument to
                     Promise.all, i.e. synchronously, before its first await — so those play() calls
                     are scoped to THIS click. Awaiting anything first pushes them into a later task,
                     where Safari can refuse them as autoplay. Worse, a resume on a suspended context
                     can hang indefinitely (the spec parks the promise with no timeout; LiveKit races
                     this very call against a 200 ms sleep for that reason, and the comment on
                     AudioPlaybackStatusChanged above records that the race is routinely lost) — so an
                     awaited resume can leave the one recovery button doing nothing at all.
                     Nothing is lost by not waiting: ensureCtx's onstatechange re-applies the boost
                     when the context reaches 'running', and if it never starts the elements keep
                     playing their untouched streams — quieter, never silent. */
                  try { boostCtxRef.current?.resume().catch(() => {}); } catch { /* ignore */ }
                  try { await r.startAudio(); setAudioBlocked(!r.canPlaybackAudio); }
                  catch { toast('Your browser would not let the audio start.', { type: 'error' }); }
                }}>Enable sound</button>
              </div>
            )}
            {status === 'connected' && !reconnecting && !audioBlocked && overtime && !otDismissed && (
              <div className="mtg-banner" role="status">
                <span>⏰ Scheduled time is up — wrap up or keep going.</span>
                <button type="button" className="mtg-banner-x" onClick={() => setOtDismissed(true)} aria-label="Dismiss"><Icon name="x" size={13} /></button>
              </div>
            )}
            {status === 'connecting' && (
              <div className="mtg-state">
                <span className="mtg-spin" aria-hidden="true" />
                <div className="mtg-state-ttl">Connecting…</div>
                <div className="mtg-state-sub">Setting up your audio and video</div>
              </div>
            )}
            {status === 'error' && (
              <div className="mtg-state mtg-state--error">
                <div className="mtg-state-ttl">Couldn’t connect to the meeting</div>
                {error ? <div className="mtg-state-sub">{error}</div> : null}
                <button type="button" className="btn btn--ghost btn--sm" onClick={leave}>Close</button>
              </div>
            )}
            {status === 'ended' && (
              <div className="mtg-state">
                <div className="mtg-state-ttl">The meeting has ended</div>
                <div className="mtg-state-sub">Everyone has left the call.</div>
                <button type="button" className="btn btn--ghost btn--sm" onClick={leave}>Close</button>
              </div>
            )}
            {status === 'connected' && (
              /* ONE container, ALWAYS the same children in the SAME order — speaker view is a CSS
                 mode, not a different tree. Two reasons it must be:
                 · `adaptiveStream: true` (the Room options): LiveKit pauses a remote track at the
                   SFU when its attached elements go away, and this file already documents that
                   unmounting a tile runs `track.detach(el)` while the `[track]` effect will NOT
                   re-run to fix it (the track object's identity never changed) — remote video
                   breaks permanently. Swapping between a grid tree and a speaker tree would do
                   exactly that on every layout change and every pin.
                 · the MINIMISED window (meeting.css) picks ONE child of `.mtg-grid` — the focused
                   tile, or the first child when nothing is focused. A different wrapper in speaker
                   mode would leave the minimised call showing nothing.
                 So the focused tile is marked with a class and CSS gives it the stage. */
              <div ref={gridRef} className={`mtg-grid${showSpeaker ? ' mtg-grid--speaker' : ''}`}>
                {tiles.map((t) => (
                  <Tile key={t.id} participant={t.participant} track={t.track} isScreen={t.isScreen} isLocal={t.isLocal}
                        selfName={myName} selfAvatar={join.avatar}
                        speaking={speakers.includes(t.participant.identity)} handUp={hands.has(t.participant.identity)}
                        pinned={pinned === t.id} onPin={() => togglePin(t.id)}
                        hidden={t.id === hiddenId}
                        focused={showSpeaker && focusTile && t.id === focusTile.id} />
                ))}
              </div>
            )}

            {/* floating reactions */}
            <div className="mtg-reactions" aria-hidden="true">
              {reactions.map((r) => (
                <span key={r.key} className="mtg-reaction">{r.emoji}<i className="mtg-reaction-nm">{r.name}</i></span>
              ))}
            </div>

            {/* LIVE CAPTIONS — subtitle-style, pinned to the bottom of the call stage (so they sit
                directly above the control bar, never over it) and centred like film subtitles.
                Only the last few lines are kept on screen: subtitles are for reading the moment,
                and a growing stack would creep up over people's faces. */}
            {showCaptions && status === 'connected' && (
              <div className="mtg-captions" aria-live="polite">
                {captions.slice(-3).map((c) => (
                  <div key={c.key} className="mtg-caption-line"><b>{c.name}:</b> {c.text}</div>
                ))}
                {interimCaption ? (
                  <div className="mtg-caption-line mtg-caption-line--interim"><b>{myName}:</b> {interimCaption}</div>
                ) : null}
                {/* An empty caption box is indistinguishable from a broken one, so say which it is:
                    listening, or genuinely unsupported by this browser. */}
                {!captions.length && !interimCaption && (
                  <div className="mtg-caption-line mtg-caption-line--idle">
                    {speechSupported()
                      ? 'Captions on — listening…'
                      : 'Captions aren’t supported in this browser'}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* chat and details are both flex children of .mtg-body — only ever one at a time */}
          {chatOpen && status === 'connected' && (
            <ChatPanel messages={messages} draft={draft} setDraft={setDraft} onSend={sendChat} onClose={() => setChatOpen(false)} />
          )}
          {infoOpen && !chatOpen && status === 'connected' && (
            <InfoPanel eid={eid} description={meetingDesc} files={meetingFiles} onClose={() => setInfoOpen(false)} />
          )}
        </div>

        <footer className="mtg-ctlbar">
          <div className="mtg-ctlactions mtg-ctlactions--left">
            {/* the AI mark — this control is the AI transcript. NOTE: it asked for `sparkles`, which
                is NOT in the icon set (it has `spark` and `ai`), so it silently rendered the `dots`
                fallback — an unrelated "…" glyph on the meeting's most prominent AI action. */}
            {canRecord && <MeetingControl label="Transcript" title={recording ? 'Stop recording the transcript' : 'Record the meeting transcript'} recording={recording} onClick={toggleRecording} disabled={status !== 'connected'}><Icon name="ai" size={17} /></MeetingControl>}
          </div>

          <div className="mtg-ctlgroup" aria-label="Meeting controls">
            {/* The caret picks the hardware: microphone AND speaker together, because "how do I hear
                and get heard" is one decision. Deliberately NOT disabled while muted — LiveKit defers
                the switch to unmute, and joining muted is the common case. */}
            <MeetingControl label={micOn ? 'Mute' : 'Unmute'} off={!micOn} onClick={toggleMic} disabled={status !== 'connected'}
              onMenu={openAudioMenu} menuTitle="Choose microphone and speaker"><Icon name={micOn ? 'mic' : 'micOff'} size={17} /></MeetingControl>
            <MeetingControl label="Camera" title={camOn ? 'Turn camera off' : 'Turn camera on'} off={!camOn} onClick={toggleCam} disabled={status !== 'connected'}
              onMenu={openCameraMenu} menuTitle="Choose camera"><Icon name={camOn ? 'video' : 'videoOff'} size={17} /></MeetingControl>
            <MeetingControl label="Share" title={sharing ? 'Stop sharing your screen' : 'Share your screen'} active={sharing} onClick={toggleShare} disabled={status !== 'connected'}><Icon name="screen" size={17} /></MeetingControl>
            <MeetingControl label="Capture" title={screenRecording ? 'Stop recording your screen' : 'Record your shared screen locally as a WebM file'} recording={screenRecording} onClick={toggleScreenCapture} disabled={status !== 'connected' || (!sharing && !screenRecording)}><Icon name="capture" size={17} /></MeetingControl>
            {/* LAYOUT — Auto follows the room (a shared screen takes the stage, otherwise everyone
                is equal), Grid and Speaker are explicit. Pinning a tile overrides all three, so the
                label reports the pin rather than pretending the picker still governs. */}
            {/* LABELLED "Layout", NOT its current value.
                It used to render the VALUE ("Auto" / "Grid" / "Speaker" / "Pinned"), so someone
                looking for a way to change their view scanned the bar, saw a button called
                "Speaker", and read it as a mode indicator rather than a control — which is exactly
                the reported "participants can't see the layout button". Every participant has
                always had this control; nobody could find it. The current mode now rides along as a
                sub-label, which is what Meet does. */}
            <MeetingControl
              label="Layout"
              sub={pinned ? 'Pinned' : layout === 'grid' ? 'Grid' : layout === 'speaker' ? 'Speaker' : 'Auto'}
              title="Change how you see everyone — this only affects your own view"
              active={!!pinned || layout !== 'auto'}
              disabled={status !== 'connected'}
              onClick={(e) => openLayoutMenu(e.currentTarget)}
            ><Icon name="grid" size={17} /></MeetingControl>
            <div className="mtg-react-wrap">
              <MeetingControl label="React" active={reactOpen}
                onClick={(e) => {
                  if (reactOpen) { closeReact(); return; }
                  /* Capture the trigger rect: the popover is PORTALED out of this scrolling control
                     row (which clips overflow), so it positions itself from these coords instead of
                     `position:absolute` relative to a clipped ancestor. */
                  const btn = e.currentTarget.closest('.mtg-react-wrap') || e.currentTarget;
                  setReactAnchor(btn.getBoundingClientRect());
                  setReactOpen(true);
                }}
                disabled={status !== 'connected'}><Icon name="star" size={17} /></MeetingControl>
            </div>
            {/* PORTALED to the meeting overlay root (a body-level, UN-zoomed node — see useCallWindow),
                so it escapes .mtg-ctlgroup's overflow clip AND .mtg-room's transform while keeping the
                .mtg-overlay CSS scope. Positioned fixed from the trigger rect; pointer-events:auto in
                case the base overlay layer is passthrough. */}
            {reactOpen && reactAnchor && popHost && createPortal(
              <div ref={reactPopRef} className="cal-pop mtg-react-pop mtg-react-pop--portal"
                style={{
                  position: 'fixed',
                  left: reactAnchor.left + reactAnchor.width / 2,
                  bottom: window.innerHeight - reactAnchor.top + 8,
                  transform: 'translateX(-50%)',
                  pointerEvents: 'auto',
                  zIndex: 50,
                }}
                onClick={(e) => e.stopPropagation()}>
                <div className="mtg-react-search">
                  <input className="mtg-react-input" placeholder="Search emoji…" value={reactSearch} onChange={(e) => setReactSearch(e.target.value)} autoFocus />
                </div>
                {reactSearch.trim() ? (
                  <div className="mtg-react-grid">
                    {REACTION_EMOJI.filter((e) => e.includes(reactSearch.trim())).map((e) => (
                      <button type="button" key={e} className="mtg-react-opt" onClick={() => react(e)}>{e}</button>
                    ))}
                    {REACTION_EMOJI.filter((e) => e.includes(reactSearch.trim())).length === 0 && <div className="mtg-react-empty">No emojis match</div>}
                  </div>
                ) : (
                  <>
                    <div className="mtg-react-cats">
                      {REACTION_CATEGORIES.map((cat) => (
                        <button type="button" key={cat.name} className={`mtg-react-cat${reactCat === cat.name ? ' active' : ''}`}
                          onClick={() => setReactCat(reactCat === cat.name ? '' : cat.name)}>{cat.name}</button>
                      ))}
                    </div>
                    <div className="mtg-react-grid">
                      {(reactCat ? REACTION_CATEGORIES.find((c) => c.name === reactCat).emojis : REACTION_EMOJI.slice(0, 28)).map((e) => (
                        <button type="button" key={e} className="mtg-react-opt" onClick={() => react(e)}>{e}</button>
                      ))}
                    </div>
                  </>
                )}
              </div>,
              popHost,
            )}
            <MeetingControl label="Hand" title={handUp ? 'Lower your hand' : 'Raise your hand'} active={handUp} badge={handsCount || null} onClick={toggleHand} disabled={status !== 'connected'}><Icon name="hand" size={17} /></MeetingControl>
            <MeetingControl label="Captions" title={showCaptions ? 'Turn captions off' : 'Turn captions on'} active={showCaptions} onClick={() => setShowCaptions((s) => !s)} disabled={status !== 'connected'}><Icon name="captions" size={17} /></MeetingControl>
            <MeetingControl label="Chat" badge={unread > 0 ? (unread > 9 ? '9+' : unread) : null} active={chatOpen} onClick={toggleChat} disabled={status !== 'connected'}><Icon name="mail" size={16} /></MeetingControl>
            {/* the agenda + files from the invite, without leaving the call. Opening it closes chat —
                both dock into the same slot beside the stage. */}
            <MeetingControl label="Details" title="What this meeting is about — description and attached files"
              badge={meetingFiles.length || null} active={infoOpen}
              onClick={() => setInfoOpen((o) => { if (!o) setChatOpen(false); return !o; })}
              disabled={status !== 'connected'}><Icon name="info" size={17} /></MeetingControl>
            {/* ADD PEOPLE — pull someone into the call that is happening right now. Same portal +
                anchor-rect pattern as the reaction picker above: the control row clips its overflow
                and the room carries a transform, so a plain absolutely-positioned drop-up would be
                cut off. */}
            <MeetingControl label="Add" title="Add people to this meeting" active={addOpen}
              onClick={(e) => {
                if (addOpen) { setAddOpen(false); return; }
                setAddAnchor(e.currentTarget.getBoundingClientRect());
                setAddOpen(true);
                loadPeople();
              }}
              disabled={status !== 'connected'}><Icon name="users" size={17} /></MeetingControl>
          </div>
          {addOpen && addAnchor && popHost && createPortal(
            <div ref={addPopRef} className="cal-pop mtg-add-pop"
              style={{
                position: 'fixed',
                left: Math.min(Math.max(12, addAnchor.left + addAnchor.width / 2), window.innerWidth - 160),
                bottom: window.innerHeight - addAnchor.top + 8,
                transform: 'translateX(-50%)',
                pointerEvents: 'auto',
                zIndex: 50,
              }}
              onClick={(e) => e.stopPropagation()}>
              <div className="mtg-add-hd">Add people</div>
              <div className="mtg-add-search">
                <Icon name="search" size={13} />
                <input className="mtg-add-input" placeholder="Search people…" autoFocus
                  value={addQuery} onChange={(e) => setAddQuery(e.target.value)} />
              </div>
              <div className="mtg-add-list">
                {peopleLoading ? <div className="mtg-add-empty">Loading…</div> : null}
                {!peopleLoading && addCandidates.length === 0
                  ? <div className="mtg-add-empty">{addQuery.trim() ? 'Nobody matches' : 'Everyone is already here'}</div>
                  : null}
                {addCandidates.map((p) => {
                  const on = addPicked.has(p.id);
                  return (
                    <button type="button" key={p.id}
                      className={`mtg-add-row${on ? ' is-on' : ''}`} aria-pressed={on}
                      onClick={() => setAddPicked((prev) => {
                        const next = new Set(prev);
                        if (next.has(p.id)) next.delete(p.id); else next.add(p.id);
                        return next;
                      })}>
                      <span className={`mtg-add-box${on ? ' is-on' : ''}`} aria-hidden="true">{on ? '✓' : ''}</span>
                      <Avatar id={p.avatar} seed={p.email || p.name || p.id} size={22} rounded />
                      <span className="mtg-add-nm">{p.name}</span>
                      {p.email ? <span className="mtg-add-em">{p.email}</span> : null}
                    </button>
                  );
                })}
              </div>
              <div className="mtg-add-foot">
                <span className="mtg-add-count">{addPicked.size ? `${addPicked.size} selected` : ''}</span>
                <button type="button" className="btn btn--sm mtg-add-go"
                  disabled={!addPicked.size || adding} onClick={addPeople}>
                  {adding ? 'Adding…' : 'Add to call'}
                </button>
              </div>
            </div>,
            popHost,
          )}

          <div className="mtg-ctlactions">
            {isOrganizer && status === 'connected' && (
              <button type="button" className="btn btn--sm mtg-act mtg-act--end" onClick={endAll} title="End the meeting for everyone">End for all</button>
            )}
            <button type="button" className="btn btn--sm mtg-act mtg-act--leave" onClick={leave} title="Leave the meeting">
              <Icon name="callEnd" size={15} /> Leave
            </button>
          </div>
        </footer>
        {/* 8 resize handles — only while the window is floating (not maximized / fullscreen / PiP) */}
        {!minimized && !expanded && RESIZE_EDGES.map((edge) => (
          <span key={edge} className={`mtg-rz mtg-rz--${edge}`} onPointerDown={win.startResize(edge)} aria-hidden="true" />
        ))}
      </div>
      {/* hidden sink so remote audio is heard even with no video tile focused */}
      <audio ref={audioRef} autoPlay style={{ display: 'none' }} />
    </div>,
    document.body
  );
}
