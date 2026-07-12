// Force settings shared by every full KG canvas. Scraped-source batches add many
// evidence links at once; the old compact settings were tuned for integration-only
// graphs and collapsed those batches into one unreadable knot.

const TOPIC_EDGES = new Set(['HAS_TOPIC', 'SUBTOPIC_OF', 'ENTITY_TOPIC', 'TOPIC_AFFINITY']);

export function kgGraphLayout(nodes = [], links = []) {
  const nodeCount = Math.max(nodes.length, 1);
  const scrapedSignals = nodes.filter((n) => n?.integration === 'web_scrape').length;
  const linksPerNode = links.length / nodeCount;
  // A handful of scraped records should look like the normal graph. Once a scrape
  // brings a real cluster, leave enough room for each source mark and its edges.
  const expanded = scrapedSignals >= 5 || (scrapedSignals > 0 && linksPerNode >= 2);

  if (!expanded) {
    return {
      chargeStrength: -42,
      chargeDistance: 420,
      linkStrength: 0.35,
      // Keep contextual affinity links visibly looser even in compact graphs;
      // otherwise they pull unrelated long-tail records into an unreadable knot.
      linkDistance: (edge) => edge?.edge_type === 'TOPIC_AFFINITY'
        ? 68
        : (TOPIC_EDGES.has(edge?.edge_type) ? 42 : 28),
      collisionPadding: 2,
      collisionIterations: 2,
      cooldownTicks: 120,
      alphaDecay: 0.022,
    };
  }

  return {
    chargeStrength: -165,
    chargeDistance: 760,
    // Softer springs let collision + repulsion give each scraped source a distinct
    // position instead of pinning all records onto the same shared entities.
    linkStrength: 0.22,
    // Affinity links are deliberately longer than verified membership. The canvas
    // shows them as contextual neighbourhoods rather than a tight, false cluster.
    linkDistance: (edge) => edge?.edge_type === 'TOPIC_AFFINITY'
      ? 108
      : (TOPIC_EDGES.has(edge?.edge_type) ? 78 : 58),
    collisionPadding: 9,
    collisionIterations: 3,
    cooldownTicks: 220,
    alphaDecay: 0.015,
  };
}
