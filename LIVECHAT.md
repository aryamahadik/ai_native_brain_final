# Live Chat — Discord-style real-time team chat (built 2026-06-21)

A full Discord-clone **text** chat section (the host app's theme, not Discord's), per-workspace,
real-time over native WebSockets, encrypted at rest, with opt-in end-to-end encryption for DMs and
an optional Matrix/Tuwunel federation seam. Lives in the **Live chat** nav section.

## What's built (feature checklist)

**Channels (the workspace is the "server")**
- Default public **#general** auto-provisioned on first load (`store.bootstrap`).
- Collapsible **categories**; a collapsed category still surfaces channels with unread.
- **Admin-only** channel create / delete (role ∈ {owner, admin}); everyone participates.
- **Private channels** — visible only to selected members + admins (creator auto-added).
- Channel topic, slowmode (composer countdown), announcement type, name normalization.

**Messages**
- Discord markdown: `**bold**`, `*italic*`, `__underline__`, `~~strike~~`, `` `code` ``,
  ```code blocks```, `||spoiler||` (click to reveal), `> quote`, `# headings`, lists, auto-links,
  `<@mentions>`, `@everyone`/`@here`, `:emoji:` shortcodes (frontend `markdown.js`).
- Consecutive-author grouping (7-min window), day dividers, **NEW** unread divider.
- Hover toolbar + actions: quick-react, react, reply (jump-to + flash), **edit** (own), **delete**
  (own or admin), **pin** + pins popout, **forward**, copy.
- Optimistic send with nonce dedup; live delivery; reconnect backfill.

**Reactions / emoji / GIF / sticker**
- Reaction pills (count, "me" highlight, who-reacted tooltip, toggle).
- Emoji picker — 463 emoji, categories + search + **skin-tone** selector + frequently-used
  (`emojiData.js`, `ExpressionPicker.js`).
- **GIF** picker — Tenor (or Giphy) proxied through the server (`/api/livechat/gifs`).
  ⚠️ Set `TENOR_API_KEY` (or `GIPHY_API_KEY`) in `.env` to enable it — without a key the picker
  shows a "set TENOR_API_KEY" note. **This is the one external API you must supply.**
- **Sticker** picker — built-in emoji-glyph packs (`stickers.js`), zero external dependency.

**DMs & groups**
- 1:1 DM (`/api/livechat/dm`, idempotent room id from the user pair).
- **Group DM** + the **"forward a message to ≥2 people → creates a group"** flow
  (`ForwardModal` → `/api/livechat/groups` with `forward_message_id` seed).
- New-conversation modal: pick 1 → DM, pick 2+ → group.

**Presence / typing / unread / members**
- Live presence (online / idle / dnd / offline) with avatar-cutout dots, status picker.
- "X is typing…" (pluralized) over WS; per-channel/room unread + red mention badges; mark-read.
- Member list (right rail) grouped Online / Offline, owner 👑, click a member → DM.

**Search / attachments**
- App-side message search (content is encrypted at rest, so search decrypts server-side).
- File upload (`/api/livechat/upload` → disk + `lc_attachments`), inline image/video, file cards,
  image lightbox, spoiler attachments, link-unfurl (`/api/livechat/unfurl`, SSRF-guarded).

## Architecture

- **Backend package `livechat/`**
  - `store.py` — ArcadeDB data layer, 9 per-workspace document types (`lc_categories`,
    `lc_channels`, `lc_rooms`, `lc_messages`, `lc_reactions`, `lc_read`, `lc_attachments`,
    `lc_devices`, `lc_emojis`). Workspace-scoped via the `auth.context` contextvar; **no indexes**
    (scan+sort+limit; UPSERT = DELETE+INSERT; neutral `:p_*` SET params) per the project's ArcadeDB
    rules. `_seq()` microsecond order key.
  - `crypto.py` — transparent **AES-256-GCM at-rest** encryption of `lc_messages.content`
    (`lc1:` envelope). Key from `LIVECHAT_ENC_KEY` (prod) or a generated `.livechat_enc_key`
    (gitignored, stable across reloads). E2EE ciphertext (`e2e:`) passes through untouched.
  - `realtime.py` — in-process WebSocket connection manager: per-connection outbound queue +
    writer task, presence map, thread-safe `publish()` (sync REST handlers hop back onto the loop
    via `run_coroutine_threadsafe`). **Single uvicorn worker** (in-memory fan-out).
  - `api_routes.py` — all `/api/livechat/*` REST routes + the `/api/livechat/ws` WebSocket. The WS
    authenticates its own handshake from the `atmos_session` cookie (the ASGI gate skips websockets)
    and enforces an **Origin allowlist** (CSWSH defense) before `accept()`. Registered in
    `server.py` via `livechat.api_routes.register(app)`.
  - `matrix_adapter.py` — OPTIONAL Matrix/Tuwunel bridge (off unless `LIVECHAT_MATRIX=1`).
- **Frontend `components/livechat/`** — `LiveChatPage` (shell + socket + state), `Sidebars`
  (server + DM), `ChatArea` (header/list/pins/search/typing/composer), `MessageItem`, `Composer`
  (mentions/emoji/attach autocomplete), `ExpressionPicker`, `MemberList`, `modals` (create-channel /
  new-conversation / forward), `markdown.js`, `emojiData.js`, `stickers.js`, `util.js`,
  `livechat.css` (`lc-` prefix, host V7 tokens, dark + light). Clients: `lib/livechatApi.js` (REST),
  `lib/livechatSocket.js` (WS reconnect + heartbeat + outbox), `lib/e2ee.js` (Web Crypto DM E2EE).
  Wired in `app/page.js` as `activeSection==='livechat'`, keyed by workspace id.

## Security posture (SOC 2-aligned)

Default = **transport + at-rest + audit + RBAC + per-workspace isolation** (NOT blanket E2EE), the
right model for a self-hosted single-org app whose AI features read chat content:
1. **In transit** — TLS terminates at your reverse proxy; the WS uses WSS in prod + an Origin
   allowlist on the handshake.
2. **At rest** — every message body is AES-256-GCM encrypted in ArcadeDB (`livechat/crypto.py`); a
   stolen DB/backup is ciphertext. Set `LIVECHAT_ENC_KEY` in prod and back it up (losing it =
   unreadable history).
3. **RBAC** — channel admin actions gated on workspace role (owner/admin); private channels
   member-gated; data isolated per-workspace DB (the existing contextvar model).
4. **Audit** — channel create/delete (and more) recorded via `activity.record()` (the existing
   per-workspace audit trail).
5. **Opt-in true E2EE for 1:1 DMs** — `lib/e2ee.js` does ECDH P-256 + AES-GCM in the browser; the
   private key is a non-extractable `CryptoKey` in IndexedDB; the server stores only ciphertext
   (`e2e:`) and can't read those messages (search/AI naturally skip them). Device public keys live
   in `lc_devices` (`/api/livechat/devices`). Enable per DM room (`room.e2ee`).
6. **Standards-based E2EE / federation (optional)** — set `LIVECHAT_MATRIX=1` + a Tuwunel
   homeserver (see `livechat/matrix_adapter.py` header for the exact env + docker run). Bridged
   rooms get Olm/Megolm via `matrix-js-sdk` on the frontend.

## Config / env knobs

| env | default | meaning |
|---|---|---|
| `LIVECHAT_ENC_KEY` | generated file | base64url 32-byte at-rest key (set in prod) |
| `TENOR_API_KEY` / `GIPHY_API_KEY` | — | **enables the GIF picker** (the one API to supply) |
| `LIVECHAT_MAX_UPLOAD` | 25 MB | per-file upload cap |
| `LIVECHAT_WS_ORIGINS` | localhost set | extra allowed WebSocket origins (prod domain) |
| `LIVECHAT_MATRIX` + `MATRIX_*` | off | optional Matrix/Tuwunel E2EE bridge (see adapter header) |

## Verified

- **Backend integration test** (scratch DB, dropped after): 20/20 — bootstrap/#general, at-rest
  encryption round-trip, send/list, reaction aggregation, edit/pin/delete, private-channel
  visibility + RBAC, DM (idempotent), group + forward-seed, unread + mark-read, search.
- **Live UI E2E** (ephemeral test account + teammate, cleaned up): the Discord layout renders in the
  host dark theme; live send with markdown (bold/emoji/spoiler/code); WebSocket presence
  (online/offline); member list with owner crown; emoji picker (frequently-used + categories +
  skin tones); admin create of a **private** channel with member-gating; a **DM** send. 0 console
  errors.

## Known limits / future

- Single-process fan-out (right for one-company self-host); multi-process needs a Redis/NATS bus
  behind the `realtime.Manager` interface.
- Threads, forum channels, super-reactions, voice, multi-device E2EE key backup, and the full
  Matrix frontend SDK wiring are scoped as later phases (the data model + adapter already allow them).
- Group-DM E2EE (MLS) is future; native E2EE today covers 1:1 DMs.
