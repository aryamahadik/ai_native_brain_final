// Shared panel-motion constants.
//
// WHY THIS FILE EXISTS — every side panel in the app enters with a CSS animation that has
// `both`/`forwards` fill. A FILLING animation's declarations live in the animation cascade
// origin, which outranks normal author declarations *including the style attribute*. So a
// panel can never be closed with an inline transform or a `transition` — the enter animation
// pins it. The only thing that works is ANOTHER animation on a MORE SPECIFIC selector, which
// means the element has to stay mounted long enough to play it. Hence: flag → animate → unmount.
// (This is also why @starting-style / transition-behavior:allow-discrete are NOT used here —
// they need an element that survives in the DOM and only flips `display`, whereas every panel
// here is React-unmounted by a parent, and they are transition-based so they would lose to the
// enter animation anyway.)
//
// The idiom is the one already proven by components/NotifyHost.js: set a `leaving` flag, let the
// exit animation play, then remove the node.

// Keep in sync with `var(--d2)` (.2s), declared in app/styles/atmosphor.css — the 20ms of slack
// means a node is never yanked out mid-frame.
export const EXIT_MS = 220;

// Motion is decoration; never make it a barrier. Callers skip the hold entirely when the user
// has asked for reduced motion, so the panel unmounts immediately instead of pausing for an
// animation the CSS has already disabled.
export function reducedMotion() {
  try {
    return typeof window !== 'undefined'
      && !!window.matchMedia
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}
