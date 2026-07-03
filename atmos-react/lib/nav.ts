/** Sidebar navigation — ported verbatim from app/js/shell.js NAV. */
export type NavItem = { id: string; label: string; icon: string; badge?: number };
export type NavGroup = { title: string; items: NavItem[] };

export const NAV: NavGroup[] = [
  { title: "Pinned", items: [
    { id: "chat", label: "Chat", icon: "spark" },
    { id: "dashboard", label: "Dashboard", icon: "home" },
    { id: "inbox", label: "Inbox", icon: "inbox", badge: 3 },
  ]},
  { title: "Work", items: [
    { id: "products", label: "Products", icon: "grid" },
    { id: "initiatives", label: "Initiatives", icon: "star" },
    { id: "tasks", label: "My tasks", icon: "check" },
    { id: "launches", label: "Launches", icon: "rocket" },
    { id: "livechat", label: "Live chat", icon: "users" },
    { id: "pages", label: "Pages", icon: "file" },
    { id: "calendar", label: "Calendar", icon: "calendar" },
  ]},
  { title: "Knowledge", items: [
    { id: "data", label: "Data", icon: "db" },
    { id: "reports", label: "Reports", icon: "chart" },
  ]},
  { title: "Setup", items: [
    { id: "team", label: "Team", icon: "team" },
    { id: "activity", label: "Activity log", icon: "activity" },
    { id: "integrations", label: "Integrations", icon: "plug" },
    { id: "billing", label: "Billing", icon: "card" },
    { id: "settings", label: "Settings", icon: "settings" },
    { id: "help", label: "Help & docs", icon: "help" },
  ]},
];

export function navLabel(id: string): string {
  for (const g of NAV) for (const it of g.items) if (it.id === id) return it.label;
  return id.charAt(0).toUpperCase() + id.slice(1);
}

/** first path segment → section id (mirrors shell.js route()). */
export function sectionFromPath(path: string): string {
  const seg = (path || "/").replace(/^\/+/, "").split("/")[0];
  return seg || "initiatives";
}
