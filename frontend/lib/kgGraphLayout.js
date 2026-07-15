// Force settings shared by every full KG canvas.
//
// THE BUG THIS FIXES ("the validation graph is all squeezed up"): the roomy preset below used to be gated
// SOLELY on `expanded` — i.e. on whether the graph contained web_scrape nodes. A workspace KG with 3,600
// real nodes and ZERO scraped ones therefore got the COMPACT preset (charge -42, linkDistance 28,
// collisionPadding 2) — settings whose own comment says they were "tuned for integration-only graphs",
// meaning TENS of nodes. At thousands of nodes those numbers pack every cluster into a hexagonal blob:
// collision resolves the overlap, but the springs are so short that neighbours sit ~10px apart and the
// whole graph reads as coloured noise.
//
// The driver of readability is SIZE, not provenance. A force layout settles into an area that grows
// roughly linearly with node count, so the LINEAR dimension must grow ~sqrt(n) — and repulsion, spring
// length and collision padding all have to grow with it or the graph collapses inward. So: keep the two
// base profiles (they encode real, separate tuning), then scale BOTH by graph size.

const TOPIC_EDGES = new Set(['HAS_TOPIC', 'SUBTOPIC_OF', 'ENTITY_TOPIC', 'TOPIC_AFFINITY']);

const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

// Past this node count a painted frame gets expensive enough to feel like lag on a laptop, so part of the
// settle runs headless and links go straight. Chosen from the measured curve, not guessed: at ~900 nodes
// physics is ~8ms/tick and paint is still comfortable; by ~4.8k it is ~35-39ms/tick plus thousands of
// image draws.
const HEAVY_NODES = 900;

// HARD CAP ON THE FREEZE. force-graph runs warmupTicks as a SYNCHRONOUS blocking loop
// (`for (i < warmupTicks) forceLayout.tick()`), so every warmup tick is frozen-tab time — there is no
// worker and no yielding. Measured ~35ms/tick on the real 4.8k-node graph, so 40 ticks ≈ 1.4s.
// Why 40 is the right number, measured not guessed: by tick 40 the layout is ALREADY at 37.0px of its
// 39.4px final separation (94%) — it LOOKS settled the instant it appears — and the last ~2px rides on
// the painted cooldown, which is now cheap because LOD draws overview nodes as single dots.
// This exists because an UNCAPPED warmup (153 ticks) froze the tab for ~5.4s, which is worse lag than
// the animation it was meant to remove. Physics has to run somewhere: headless = freeze, painted =
// animation. This is the balance point — a short "loading" beat, then a brief cheap settle.
const WARMUP_MAX_TICKS = 40;

// Base profiles. `compact` = a small integration-only graph; `expanded` = a scrape batch that adds many
// evidence links at once and needs looser springs so sources don't pin onto shared entities.
const COMPACT = {
  charge: -42,
  chargeDistance: 420,
  linkStrength: 0.35,
  // affinity > membership > structural: contextual links stay visibly looser so they read as
  // neighbourhoods rather than a tight, false cluster.
  linkDist: { affinity: 68, topic: 42, other: 28 },
  collisionPadding: 2,
  collisionIterations: 2,
  cooldownTicks: 120,
  alphaDecay: 0.022,
};

const EXPANDED = {
  charge: -165,
  chargeDistance: 760,
  linkStrength: 0.22,
  linkDist: { affinity: 108, topic: 78, other: 58 },
  collisionPadding: 9,
  collisionIterations: 3,
  cooldownTicks: 220,
  alphaDecay: 0.015,
};

/**
 * @param {Array} nodes  graph nodes (may carry `integration`, `degree`)
 * @param {Array} links  graph links (may carry `edge_type`)
 * @returns force config consumed by DataGraphView / KgLogoGraph
 */
export function kgGraphLayout(nodes = [], links = []) {
  const nodeCount = Math.max(nodes.length, 1);
  const scrapedSignals = nodes.filter((n) => n?.integration === 'web_scrape').length;
  const linksPerNode = links.length / nodeCount;
  const expanded = scrapedSignals >= 5 || (scrapedSignals > 0 && linksPerNode >= 2);
  const base = expanded ? EXPANDED : COMPACT;

  // SIZE SCALE — the fix. sqrt because a layout's area grows ~linearly with node count, so its width
  // grows ~sqrt(n). 60 nodes → 1.0 (small graphs behave EXACTLY as before) · 600 → 3.2 · 3,600 → 6.0
  // (capped). The cap keeps a huge graph from flying apart and bounds the physics cost per tick.
  const spread = clamp(Math.sqrt(nodeCount / 60), 1, 6);

  // A DENSE graph (many edges per node) needs extra room on top of raw size: every edge is a spring
  // pulling inward, so link-heavy graphs collapse hardest. Mild, and bounded.
  const density = clamp(1 + (linksPerNode - 2) * 0.06, 1, 1.35);
  const room = spread * density;

  // Above this the canvas cost per painted frame (thousands of logo nodes + links) is what the user
  // feels as lag, so the settle stops being animated and the link curve is dropped. Below it, nothing
  // changes: those graphs are cheap and their settle animation is part of the feel.
  const heavy = nodeCount > HEAVY_NODES;
  // TICK BUDGET — deliberately tight, because on a heavy graph EVERY tick is loader time. Measured
  // convergence on the real 4.8k-node graph:
  //   30 → 35.4px · 45 → 36.8px · 60 → 37.8px · 90 → 38.2px · 120 → 38.9px · 450 → 40.4px
  // Against a 39-40px asymptote (and an 11.6px BEFORE), 45 ticks already delivers 92% of the achievable
  // separation and 45→60 buys 1px nobody can see for ~25% more wait. 45 is the knee.
  // A big graph does NOT need more ticks than a small one — it needs stronger FORCES (above).
  const totalTicks = heavy ? 45 : base.cooldownTicks;
  // Legacy headless/painted split, for a consumer that still lets ForceGraph drive its own simulation.
  // A pre-solving caller (DataGraphView) ignores this and uses `layoutTicks`.
  const warmup = heavy ? Math.min(WARMUP_MAX_TICKS, Math.round(totalTicks * 0.5)) : 0;

  return {
    // Repulsion has to rise with size or the springs win and everything implodes. Grows sub-linearly
    // in `room` so a big graph spreads without the jitter an over-charged layout produces.
    chargeStrength: base.charge * (0.55 + 0.45 * room),
    // distanceMax CAPS how far repulsion reaches — a perf guard that, left at 420 on a huge graph, lets
    // distant clusters ignore each other and overlap. It must grow with the layout's own extent.
    chargeDistance: base.chargeDistance * (1 + 0.55 * (spread - 1)),
    // Softer springs on bigger graphs: strong links + thousands of nodes = one knot. Floored so the
    // graph keeps its shape and doesn't dissolve into an unconnected cloud.
    linkStrength: clamp(base.linkStrength * (1 - 0.11 * (spread - 1)), 0.08, base.linkStrength),
    // Longer springs are what actually opens the clusters up and makes each node's logo legible.
    linkDistance: (edge) => {
      const t = edge?.edge_type;
      const d = t === 'TOPIC_AFFINITY' ? base.linkDist.affinity
        : (TOPIC_EDGES.has(t) ? base.linkDist.topic : base.linkDist.other);
      return d * (1 + 0.62 * (room - 1));
    },
    // Guarantees clear air around every node instead of the hexagonal packing seen at padding=2.
    collisionPadding: base.collisionPadding + 2.6 * (room - 1),
    // Relaxation passes. MEASURED: on the real 4,851-node graph, 3 iterations cost 4.9s of physics vs 3.5s
    // for 2 (-29%) and bought only +0.4px of separation (39.3 vs 38.9px). Not worth it on a big graph —
    // where the settle cost is felt most. Small graphs keep their base value (physics there is free).
    collisionIterations: base.collisionIterations,
    // Straight links on a big graph. `linkCurvature` makes EVERY link a bezier, recomputed per link per
    // FRAME — with 17k links that is a large share of the paint cost, and it is paid again on every pan
    // and zoom, not just while settling. The curve is a nicety at 50 nodes and invisible at 5,000.
    linkCurvature: nodeCount > HEAVY_NODES ? 0 : 0.14,
    // How many ticks the CALLER should solve before rendering. DataGraphView runs these itself, chunked
    // with yields, behind a progress loader — then pins the nodes and renders the finished layout once
    // (warmupTicks=0 / cooldownTicks=0), so there is NO settle animation at all. ForceGraph's own
    // `warmupTicks` cannot be used for this: it is a synchronous blocking loop that freezes the tab, so
    // React can't paint the loader during it.
    layoutTicks: totalTicks,
    // Legacy split — kept for any consumer still letting ForceGraph drive its own simulation
    // (KgLogoGraph). A pre-solving caller ignores both and passes 0/0.
    warmupTicks: warmup,
    cooldownTicks: totalTicks - warmup,
    // Slower alpha decay so a big layout expands smoothly into place rather than freezing mid-collapse.
    alphaDecay: clamp(base.alphaDecay / (1 + 0.42 * (spread - 1)), 0.006, base.alphaDecay),
  };
}
