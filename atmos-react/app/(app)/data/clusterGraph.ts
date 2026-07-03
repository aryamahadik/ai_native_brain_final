/* In-page "Validation graph" viz (the graph MODE of the Data table, ported from
   data.js gClusters/gLayout/nodesGraph/scrapesGraph). Both Nodes and Scrapes draw
   their filtered rows as a clustered graph: grouped by a key (source / scope), a
   hub per group, spokes to the hub, and a backbone linking hubs to the biggest hub.

   The reference ran a 320-iteration force simulation for placement. To keep this
   deterministic and dependency-free we lay the clusters out on concentric rings
   (hubs on an inner ring, their members fanned around each hub) — the SAME nodes,
   edges, glyphs, colours and legend, with a stable static layout. See the page for
   the "remaining: live force physics" note. */

export interface ClusterItem {
  id: string;
  label: string;
  /** grouping key (source for nodes, scope for scrapes) */
  group: string;
  /** placement/size weight (connections for nodes, records for scrapes) */
  weight: number;
  /** ring colour token */
  ring: string;
  /** brand-logo seed (source name / site host) */
  brand: string;
  /** hover title */
  title: string;
  radius: number;
}
export interface PlacedItem extends ClusterItem { x: number; y: number; }
export interface ClusterLink { s: PlacedItem; t: PlacedItem; rel: "shared" | "backbone"; }

export const GRAPH_W = 1000;
export const GRAPH_H = 540;

/** Cluster + place items; returns positioned nodes and links (spokes + backbone). */
export function buildClusterGraph(items: ClusterItem[]): { nodes: PlacedItem[]; links: ClusterLink[] } {
  const cx = GRAPH_W / 2, cy = GRAPH_H / 2;

  // group, then pick the heaviest member of each group as its hub
  const groups: Record<string, ClusterItem[]> = {};
  items.forEach((n) => { (groups[n.group || "·"] ||= []).push(n); });
  const groupKeys = Object.keys(groups);

  // hub ordering: heaviest hub first (it anchors the backbone), like the reference
  const hubs = groupKeys
    .map((k) => groups[k].reduce((a, b) => (b.weight > a.weight ? b : a), groups[k][0]))
    .sort((a, b) => b.weight - a.weight);

  const placed = new Map<string, PlacedItem>();
  const hubR = Math.min(GRAPH_W, GRAPH_H) * 0.26;

  hubs.forEach((hub, gi) => {
    const members = groups[hub.group];
    // hub position on the inner ring
    const ha = gi === 0 ? 0 : (gi / Math.max(1, hubs.length - 1)) * Math.PI * 2;
    const hx = gi === 0 ? cx : cx + Math.cos(ha) * hubR;
    const hy = gi === 0 ? cy : cy + Math.sin(ha) * hubR;
    placed.set(hub.id, { ...hub, x: hx, y: hy });

    // fan the group's non-hub members around the hub
    const others = members.filter((m) => m.id !== hub.id);
    const spread = Math.min(GRAPH_W, GRAPH_H) * 0.15;
    others.forEach((m, i) => {
      const a = ha + (i - (others.length - 1) / 2) * 0.7 + Math.PI / 2;
      let x = hx + Math.cos(a) * spread;
      let y = hy + Math.sin(a) * spread;
      x = Math.max(70, Math.min(GRAPH_W - 70, x));
      y = Math.max(40, Math.min(GRAPH_H - 40, y));
      placed.set(m.id, { ...m, x, y });
    });
  });

  const links: ClusterLink[] = [];
  // spokes: each member → its hub
  groupKeys.forEach((k) => {
    const hub = groups[k].reduce((a, b) => (b.weight > a.weight ? b : a), groups[k][0]);
    const ph = placed.get(hub.id)!;
    groups[k].forEach((n) => { if (n.id !== hub.id) links.push({ s: placed.get(n.id)!, t: ph, rel: "shared" }); });
  });
  // backbone: every hub → the biggest hub
  const root = placed.get(hubs[0].id)!;
  for (let h = 1; h < hubs.length; h++) links.push({ s: placed.get(hubs[h].id)!, t: root, rel: "backbone" });

  return { nodes: Array.from(placed.values()), links };
}
