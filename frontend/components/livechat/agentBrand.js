'use client';
import React from 'react';

/**
 * @Vernais's visual identity in Wire — ONE place, so it is impossible for two surfaces to disagree.
 *
 * WHY A MODULE-LEVEL ID AND NOT A PROP THREADED THROUGH EVERYTHING
 * The agent's user id is per-deployment (it is a real `atmos_auth` row), so it cannot be a hardcoded
 * constant. It arrives once in the livechat bootstrap payload; `setAgentId` records it here and the
 * shared `Avatar` in util.js consults `isAgentId`. That means EVERY existing `<Avatar id={user.id} …>`
 * call site — message rows, member list, mention autocomplete, mention chips, quoted replies, DM
 * sidebar, typing indicator, the compose modals — renders the brand mark with no per-site change and
 * no possibility of one being missed.
 *
 * THE MARK
 * `/vernais-avatar.png` is generated from the 780×987 master in `Atmosphor and vernais logos/`. The
 * master is edge-to-edge and NOT square, and its ink centroid sits 49px left / 62px above the
 * bounding-box centre (the arcs are open on the right), so dropping it straight into a round avatar
 * renders it small and visibly off-balance. The served asset is pre-squared with padding and centred
 * on the ink centroid, so it needs no object-position fudging here.
 *
 * A CIRCLE, DELIBERATELY. Wire's house style is a 28% squircle for people. The agent is round so it
 * reads as not-a-person at a glance — the thing every platform's own agent guidance asks for: a user
 * should never have to wonder whether they are talking to a human.
 */

const MARK = '/vernais-avatar.png';

let AGENT_ID = '';
let AGENT_NAME = 'Vernais';

export function setAgent(desc) {
  if (!desc) return;
  if (desc.id) AGENT_ID = String(desc.id);
  if (desc.name) AGENT_NAME = String(desc.name);
}

export function agentId() { return AGENT_ID; }
export function agentName() { return AGENT_NAME; }

/** True for the agent's user id. Falsy id → false, so an undefined author can never match. */
export function isAgentId(id) {
  return !!id && !!AGENT_ID && String(id) === AGENT_ID;
}

/**
 * The circular brand avatar.
 *
 * NO `userId` IS EVER PASSED THROUGH. A presence dot on a bot is wrong twice over: the agent has no
 * live presence, and `/api/presence` returns nothing for it, so StatusDot would paint a permanent grey
 * "offline" ring on every single agent message.
 *
 * The fallback if the asset 404s is a dark plate with a serif V — quiet, obviously not a person, and
 * strictly better than the human-cartoon fallback in lib/avatars, which would invent a random face.
 */
export function AgentAvatar({ size = 34, title }) {
  const [broken, setBroken] = React.useState(false);
  return (
    /* IT CARRIES THE `avatar` CLASS, and that is not cosmetic — it is the alignment fix.
       Live chat's layout nudges people into place through that class: `.lc__msg .avatar` adds
       `margin-top: 2px` to every avatar in a message row, and the stacked face groups
       (`.lc__faces`, `.lc-compose__faces`) give theirs an overlap ring. Without the class the agent
       sat TWO PIXELS HIGHER than every human in the list, on its own baseline, in the one surface
       people look at most. Being the same element the CSS was written for is what keeps it aligned —
       including against rules nobody has written yet — rather than matching a magic number here.
       The inline `border: none` mirrors what the human avatar in util.js does to the same class. */
    <span
      className="avatar lc-agent-av"
      title={title || AGENT_NAME}
      aria-label={title || AGENT_NAME}
      role="img"
      style={{
        width: size, height: size, flex: 'none', display: 'inline-flex',
        alignItems: 'center', justifyContent: 'center', borderRadius: '50%',
        background: '#1a1a1e', border: 'none', overflow: 'hidden', lineHeight: 0, verticalAlign: 'middle',
      }}
    >
      {broken ? (
        <span style={{
          fontFamily: 'var(--font-display, Georgia, serif)', color: '#fff',
          fontSize: Math.max(9, Math.round(size * 0.44)), lineHeight: 1, fontWeight: 500,
        }}>V</span>
      ) : (
        <img
          src={MARK} alt="" width={size} height={size} onError={() => setBroken(true)}
          style={{ width: size, height: size, display: 'block', borderRadius: '50%' }}
        />
      )}
    </span>
  );
}

/** The "AI" chip shown beside the agent's name, so authorship is never ambiguous. */
export function AgentChip() {
  return (
    <span className="lc-agent-chip" aria-label="AI agent">AI</span>
  );
}
