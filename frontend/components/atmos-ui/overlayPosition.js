// Zoom-aware anchored-overlay positioning — the exact math from app 3/js/ui.js
// (menu/datePicker/personCard). The overlay host carries the app's density
// `zoom`, so its own coordinate space is scaled by `z`; getBoundingClientRect()
// and the viewport are screen px, so we divide them by `z` to land correctly.
// Flips left/up near the viewport edges. Call AFTER the node is in the DOM (it
// reads offsetWidth/Height). `gap` = px below the anchor (screen px).
//
// Returns {left, top} in the overlay's own (unzoomed) px — assign to style.

export function positionAnchored(anchorRect, node, { z = 1, gap = 4, flipLeft = true } = {}) {
  const w = node.offsetWidth;
  const h = node.offsetHeight;
  const vw = window.innerWidth / z;
  const vh = window.innerHeight / z;

  let left = anchorRect.left / z;
  let top = (anchorRect.bottom + gap) / z;

  if (flipLeft && left + w > vw - 8) left = Math.max(8, anchorRect.right / z - w);
  if (top + h > vh - 8) top = Math.max(8, (anchorRect.top - gap) / z - h);

  return { left, top };
}

// Read the density zoom the way ui.js does (getComputedStyle .zoom), defaulting
// to 1. Prefer passing the known density from context; this is the DOM fallback.
export function readZoom(node) {
  if (!node || typeof getComputedStyle === 'undefined') return 1;
  const z = parseFloat(getComputedStyle(node).zoom);
  return z || 1;
}
