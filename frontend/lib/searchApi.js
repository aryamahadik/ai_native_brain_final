// Global command-palette search — one workspace-scoped call to the unified /api/search
// endpoint, returning grouped entity hits {groups:[{entity,label,section,items:[{id,title,subtitle,deep_link}]}]}.
// The palette also folds in client-only sources (nav sections + the mock Reports list).

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || 'http://localhost:8000';

export async function searchAll(q, { limit = 6, signal } = {}) {
  const term = (q || '').trim();
  if (term.length < 2) return { groups: [] };
  try {
    const r = await fetch(
      `${API_BASE}/api/search?q=${encodeURIComponent(term)}&limit=${limit}`,
      { credentials: 'include', signal },
    );
    if (!r.ok) return { groups: [] };
    const d = await r.json();
    return { groups: (d && d.groups) || [] };
  } catch {
    return { groups: [] };
  }
}
