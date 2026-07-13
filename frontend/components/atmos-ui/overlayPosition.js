// Zoom-aware anchored-overlay positioning — the exact math from app 3/js/ui.js
// (menu/datePicker/personCard). The overlay host carries the app's density
// `zoom`, so its own coordinate space is scaled by `z`; getBoundingClientRect()
// and the viewport are screen px, so we divide them by `z` to land correctly.
// Flips left/up near the viewport edges. Call AFTER the node is in the DOM (it
// reads offsetWidth/Height). `gap` = px below the anchor (screen px).
//
// Returns {left, top} in the overlay's own (unzoomed) px — assign to style.

export function positionAnchored(anchorRect, node, { z = 1, gap = 4, flipLeft = true } = {}) {
  const zoom = Number.isFinite(Number(z)) && Number(z) > 0 ? Number(z) : 1;
  const w = node.offsetWidth;
  const h = node.offsetHeight;
  const vv = window.visualViewport;
  const vw = (vv?.width || window.innerWidth) / zoom;
  const vh = (vv?.height || window.innerHeight) / zoom;
  const margin = 8;

  let left = anchorRect.left / zoom;
  let top = (anchorRect.bottom + gap) / zoom;

  if (flipLeft && left + w > vw - margin) left = anchorRect.right / zoom - w;
  if (top + h > vh - margin) top = anchorRect.top / zoom - gap - h;

  // Always clamp BOTH directions after flipping. The old one-sided clamp let a large or zoomed menu
  // escape far left/right, and menus taller than the available canvas could still be pushed below it.
  left = Math.max(margin, Math.min(left, Math.max(margin, vw - w - margin)));
  top = Math.max(margin, Math.min(top, Math.max(margin, vh - h - margin)));

  return { left, top };
}

// Read the density zoom the way ui.js does (getComputedStyle .zoom), defaulting
// to 1. Prefer passing the known density from context; this is the DOM fallback.
export function readZoom(node) {
  if (!node || typeof getComputedStyle === 'undefined') return 1;
  const z = parseFloat(getComputedStyle(node).zoom);
  return z || 1;
}
