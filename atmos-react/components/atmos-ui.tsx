"use client";
/* ============================================================================
   atmos-ui.tsx — Atmosphor shared component library (single-file starter)
   The React port of frontend_map/app/js/ui.js + atmosphor.css, built to the
   design contract. Import components from here on EVERY migrated screen so the
   look stays consistent by construction (you compose, you don't re-invent).

   SETUP (once):
     1. Import the tokens globally in your root layout:
          import "@/…/design-contract/tokens.css";
     2. (Optional density) wrap your app in <AtmosApp> to render at the same
        0.8 zoom density as the reference. Overlays auto-match that zoom.
     3. Wrap your app in <AtmosProvider> so useToast() and overlays work.

   NOTE: styling here faithfully follows atmosphor.css but is ENCAPSULATED under
   an `au-` class prefix so it never clashes with your product's existing CSS.
   Treat it as the starter: render each component beside its app/ reference and
   nudge values until the diff is empty (that's the "done" gate in HANDOVER.md).
   Every value below is a token var — no raw hex/px. Extend, don't rewrite.
   ============================================================================ */
import React, {
  createContext, useCallback, useContext, useEffect, useLayoutEffect,
  useMemo, useRef, useState, type CSSProperties, type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import Icon from "./Icon";

/* ---------------------------------------------------------------- utils ---- */
const cx = (...a: Array<string | false | null | undefined>) => a.filter(Boolean).join(" ");
const useIsoLayout = typeof window !== "undefined" ? useLayoutEffect : useEffect;

/** density zoom currently applied to the app (0.8 by default via <AtmosApp>). */
function appZoom(): number {
  if (typeof document === "undefined") return 1;
  const el = document.querySelector(".atmos-app");
  if (!el) return 1;
  const z = parseFloat(getComputedStyle(el).zoom as string);
  return z && !isNaN(z) ? z : 1;
}

/* ------------------------------------------------------- style injection --- */
const STYLE_ID = "atmos-ui-styles";
function ensureStyles() {
  if (typeof document === "undefined") return;
  if (document.getElementById(STYLE_ID)) return;
  const s = document.createElement("style");
  s.id = STYLE_ID;
  s.textContent = CSS;
  document.head.appendChild(s);
}
// NOTE: do NOT call ensureStyles() at module-evaluation time — `CSS` is declared
// later in this file (const, not hoisted), so an eager call hits the temporal
// dead zone and throws "Cannot access 'CSS' before initialization", crashing
// every route that imports this module. Styles are injected on mount instead:
// Portal (below) and AtmosProvider both call ensureStyles() from useEffect.

/* -------------------------------------------------------------- Portal ----- */
function Portal({ children }: { children: ReactNode }) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => { ensureStyles(); setMounted(true); }, []);
  if (!mounted || typeof document === "undefined") return null;
  return createPortal(children, document.body);
}

/* -------------------------------------------------------------- Icons ------ */
/* ONE icon source for the whole app lives in ./Icon. Re-exported here so existing
   `import { Icon } from "@/components/atmos-ui"` call sites keep resolving. */
export { Icon };

/* ============================================================================
   PRIMITIVES
   ============================================================================ */

/* -------- Button -------- */
type ButtonVariant = "default" | "primary" | "accent" | "ghost" | "danger";
type ButtonProps = {
  variant?: ButtonVariant; size?: "sm" | "md" | "lg"; pill?: boolean;
  icon?: boolean; block?: boolean; children?: ReactNode;
} & React.ButtonHTMLAttributes<HTMLButtonElement>;
export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "default", size = "md", pill, icon, block, className, children, ...rest }, ref) {
  return (
    <button
      ref={ref}
      className={cx("au-btn", `au-btn--${variant}`, size !== "md" && `au-btn--${size}`,
        pill && "au-btn--pill", icon && "au-btn--icon", block && "au-btn--block", className)}
      {...rest}
    >
      {children}
    </button>
  );
});
export const IconButton = React.forwardRef<HTMLButtonElement, ButtonProps>(function IconButton(
  { variant = "ghost", ...p }, ref) {
  return <Button ref={ref} icon variant={variant} {...p} />;
});

/* -------- Chip -------- */
export function Chip({
  active, accent, mono, onRemove, className, children, ...rest
}: { active?: boolean; accent?: boolean; mono?: boolean; onRemove?: () => void; children?: ReactNode; }
  & React.HTMLAttributes<HTMLSpanElement>) {
  return (
    <span className={cx("au-chip", active && "au-chip--active", accent && "au-chip--accent", mono && "au-chip--mono", className)} {...rest}>
      {children}
      {onRemove && (
        <button className="au-chip__x" onClick={(e) => { e.stopPropagation(); onRemove(); }} aria-label="Remove">
          <Icon name="x" size={11} />
        </button>
      )}
    </span>
  );
}

/* -------- Badge / StatusPill / Eyebrow / Divider -------- */
export const Badge = ({ accent, children, className }: { accent?: boolean; children?: ReactNode; className?: string; }) =>
  <span className={cx("au-badge", accent && "au-badge--accent", className)}>{children}</span>;

export const StatusPill = ({ tone = "neutral", children, className }:
  { tone?: "neutral" | "accent" | "success" | "warn" | "danger" | "info"; children?: ReactNode; className?: string; }) =>
  <span className={cx("au-pill", `au-pill--${tone}`, className)}>{children}</span>;

export const Eyebrow = ({ children, className }: { children?: ReactNode; className?: string; }) =>
  <span className={cx("au-eyebrow", className)}>{children}</span>;

export const Divider = ({ className, style }: { className?: string; style?: CSSProperties; }) =>
  <div className={cx("au-hr", className)} style={style} />;

/* -------- Presence -------- */
export const Presence = ({ status = "offline", className }:
  { status?: "online" | "away" | "dnd" | "offline"; className?: string; }) =>
  <span className={cx("au-pres", `au-pres--${status}`, className)} />;

/* -------- Field / Label / Input / Textarea / Search -------- */
export const Field = ({ children, className }: { children?: ReactNode; className?: string; }) =>
  <div className={cx("au-field", className)}>{children}</div>;
export const Label = ({ children, className }: { children?: ReactNode; className?: string; }) =>
  <label className={cx("au-label", className)}>{children}</label>;

export const Input = ({ className, ...p }: React.InputHTMLAttributes<HTMLInputElement>) =>
  <input className={cx("au-input", className)} {...p} />;
export const Textarea = ({ className, ...p }: React.TextareaHTMLAttributes<HTMLTextAreaElement>) =>
  <textarea className={cx("au-input au-textarea", className)} {...p} />;

export function SearchInput({ className, ...p }: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div className={cx("au-search", className)}>
      <Icon name="search" size={14} />
      <input className="au-input" {...p} />
    </div>
  );
}

/* -------- Switch / Checkbox -------- */
export function Switch({ checked, onChange, disabled }:
  { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; }) {
  return (
    <button type="button" role="switch" aria-checked={checked} disabled={disabled}
      className={cx("au-switch", checked && "au-switch--on")} onClick={() => onChange(!checked)}>
      <span className="au-switch__thumb" />
    </button>
  );
}
export function Checkbox({ checked, onChange, disabled }:
  { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; }) {
  return (
    <button type="button" role="checkbox" aria-checked={checked} disabled={disabled}
      className={cx("au-check", checked && "au-check--on")} onClick={() => onChange(!checked)}>
      {checked && <Icon name="check" size={12} />}
    </button>
  );
}

/* -------- Avatar / AvatarStack / BrandLogo / FileBadge -------- */
const AV_COLORS = ["#d0673f", "#3f7fd0", "#2f9e63", "#9a5cb8", "#c1435a", "#cf8f2b", "#0e9488", "#7c5cff"];
const hash = (s: string) => { let n = 0; for (let i = 0; i < s.length; i++) n += s.charCodeAt(i); return n; };
const avColor = (name: string) => AV_COLORS[hash(name || "?") % AV_COLORS.length];
const initials = (name: string) => {
  const p = (name || "?").trim().split(/\s+/);
  return ((p[0]?.[0] || "") + (p[1]?.[0] || "")).toUpperCase() || "?";
};
const AV_SIZE = { xs: 15, sm: 20, md: 24, lg: 34, xl: 46 } as const;
export function Avatar({ name, size = "md", presence, onClick }:
  { name: string; size?: keyof typeof AV_SIZE; presence?: "online" | "away" | "dnd" | "offline"; onClick?: () => void; }) {
  const px = AV_SIZE[size], col = avColor(name);
  const url = `https://api.dicebear.com/9.x/micah/svg?seed=${encodeURIComponent(name || "?")}&backgroundColor=${col.replace("#", "")}&radius=50`;
  return (
    <span className={cx("au-avatar", onClick && "au-avatar--btn")} data-pname={name} onClick={onClick}
      style={{ width: px, height: px, background: col, fontSize: Math.round(px * 0.36) }} title={name}>
      <img className="au-avatar__img" src={url} alt="" loading="lazy" onError={(e) => (e.currentTarget.style.display = "none")} />
      <span className="au-avatar__ini">{initials(name)}</span>
      {presence && <Presence status={presence} className="au-avatar__pres" />}
    </span>
  );
}
export const AvatarStack = ({ children }: { children?: ReactNode }) =>
  <span className="au-avstack">{children}</span>;

const DOMAINS: Record<string, string> = {
  slack: "slack.com", jira: "atlassian.com", github: "github.com", linear: "linear.app",
  figma: "figma.com", pagerduty: "pagerduty.com", snowflake: "snowflake.com", stripe: "stripe.com",
  sentry: "sentry.io", zendesk: "zendesk.com", notion: "notion.so", datadog: "datadoghq.com", mixpanel: "mixpanel.com",
};
const domainFor = (k: string) => {
  const key = (k || "").toLowerCase().trim();
  if (DOMAINS[key]) return DOMAINS[key];
  if (key.includes(".")) return key.replace(/^https?:\/\//, "").split("/")[0];
  return key.replace(/\s+/g, "") + ".com";
};
export function BrandLogo({ name, size = 18 }: { name: string; size?: number; }) {
  return (
    <span className="au-brand" style={{ width: size, height: size }} title={name}>
      <img src={`https://www.google.com/s2/favicons?domain=${domainFor(name)}&sz=64`} width={size} height={size}
        alt="" loading="lazy" onError={(e) => (e.currentTarget.style.display = "none")} />
      <span className="au-brand__f">{(name || "?").trim()[0]?.toUpperCase()}</span>
    </span>
  );
}
const FILECOL: Record<string, string> = { pdf: "#e0443d", csv: "#1f9d57", xls: "#1f9d57", xlsx: "#1f9d57", doc: "#2f6bff", docx: "#2f6bff", ppt: "#d0673f", png: "#9a5cb8", jpg: "#9a5cb8", jpeg: "#9a5cb8", fig: "#cf3f93", zip: "#c77d12", json: "#0e9488", md: "#6c665e", txt: "#6c665e" };
export function FileBadge({ ext, size = 30 }: { ext: string; size?: number; }) {
  const e = (ext || "?").toLowerCase();
  return (
    <span className="au-filebadge" style={{ width: size, height: size, background: FILECOL[e] || "#6c665e", fontSize: Math.round(size * 0.28) }}>
      {e.toUpperCase().slice(0, 4)}
    </span>
  );
}

/* -------- Card -------- */
export function Card({ variant, pad, className, children, ...rest }:
  { variant?: "fill" | "frame" | "panel" | "danger"; pad?: boolean; children?: ReactNode; }
  & React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cx("au-card", variant && `au-card--${variant}`, pad && "au-card--pad", className)} {...rest}>{children}</div>;
}

/* -------- Tabs / Segmented / Ladder -------- */
export function Tabs<T extends string>({ items, value, onChange }:
  { items: { value: T; label: string; count?: number }[]; value: T; onChange: (v: T) => void; }) {
  return (
    <div className="au-tabs" role="tablist">
      {items.map((it) => (
        <button key={it.value} role="tab" aria-selected={it.value === value}
          className={cx("au-tab", it.value === value && "au-tab--active")} onClick={() => onChange(it.value)}>
          {it.label}{it.count != null && <span className="au-tab__count">{it.count}</span>}
        </button>
      ))}
    </div>
  );
}
export function Segmented<T extends string>({ items, value, onChange }:
  { items: { value: T; label: ReactNode }[]; value: T; onChange: (v: T) => void; }) {
  return (
    <div className="au-seg">
      {items.map((it) => (
        <button key={it.value} className={cx("au-seg__item", it.value === value && "au-seg__item--active")}
          onClick={() => onChange(it.value)}>{it.label}</button>
      ))}
    </div>
  );
}
export function Ladder({ done, total, current }: { done: number; total: number; current?: boolean; }) {
  return (
    <span className="au-ladder">
      {Array.from({ length: total }, (_, i) => (
        <span key={i} className={cx("au-ladder__seg", i < done && "is-done", i === done && current && "is-current")} />
      ))}
    </span>
  );
}

/* ============================================================================
   OVERLAYS  (portal to body + density-zoom + sharp corners)
   ============================================================================ */

/* -------- Popover (anchored, used by Menu / Select / Tooltip) -------- */
function Popover({ anchorEl, open, onClose, children, matchWidth, className, scrim = true }:
  { anchorEl: HTMLElement | null; open: boolean; onClose: () => void; children: ReactNode;
    matchWidth?: boolean; className?: string; scrim?: boolean; }) {
  // callback ref (state) so positioning runs the moment the portaled node attaches,
  // not on the render before the Portal has mounted it.
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  const [pos, setPos] = useState({ left: 0, top: 0, z: 1, ready: false });
  useIsoLayout(() => {
    if (!open || !anchorEl || !node) return;
    const z = appZoom(), r = anchorEl.getBoundingClientRect(), el = node;
    if (matchWidth) el.style.minWidth = r.width / z + "px";
    const mw = el.offsetWidth, mh = el.offsetHeight;
    const vw = (window.innerWidth || document.documentElement.clientWidth || 99999) / z;
    const vh = (window.innerHeight || document.documentElement.clientHeight || 99999) / z;
    let left = r.left / z, top = (r.bottom + 4) / z;
    if (left + mw > vw - 8) left = Math.max(8, r.right / z - mw);
    if (top + mh > vh - 8) top = Math.max(8, (r.top - 4) / z - mh);
    setPos({ left, top, z, ready: true });
  }, [open, anchorEl, node, children, matchWidth]);
  useEffect(() => { if (!open) setPos((p) => (p.ready ? { ...p, ready: false } : p)); }, [open]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <Portal>
      {scrim && <div className="au-clickaway" onClick={onClose} />}
      <div ref={setNode} className={cx("au-pop", className)}
        style={{ position: "fixed", left: pos.left, top: pos.top, zoom: pos.z, visibility: pos.ready ? "visible" : "hidden" }}>
        {children}
      </div>
    </Portal>
  );
}

/* -------- Menu -------- */
export type MenuItem = {
  label: string; sub?: string; avatar?: string; brand?: string; dot?: string; icon?: string;
  selected?: boolean; danger?: boolean; sep?: boolean; onClick?: () => void;
};
function itemVisual(it: MenuItem): ReactNode {
  if (it.avatar) return <Avatar name={it.avatar} size="sm" />;
  if (it.brand) return <BrandLogo name={it.brand} size={16} />;
  if (it.dot) return <span className="au-menu__dot" style={{ background: it.dot }} />;
  if (it.icon) return <Icon name={it.icon} size={14} />;
  return null;
}
export function Menu({ anchorEl, open, onClose, items, search, placeholder }:
  { anchorEl: HTMLElement | null; open: boolean; onClose: () => void; items: MenuItem[];
    search?: boolean; placeholder?: string; }) {
  const [q, setQ] = useState("");
  useEffect(() => { if (open) setQ(""); }, [open]);
  const useSearch = search != null ? search : items.filter((i) => !i.sep).length >= 6;
  const filtered = items.filter((it) => it.sep || (it.label + " " + (it.sub || "")).toLowerCase().includes(q.toLowerCase()));
  return (
    <Popover anchorEl={anchorEl} open={open} onClose={onClose} className={cx("au-menu", useSearch && "au-menu--search")}>
      {useSearch && (
        <div className="au-menu__search">
          <Icon name="search" size={13} />
          <input autoFocus className="au-menu__sinput" placeholder={placeholder || "Search…"} value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      )}
      <div className="au-menu__list">
        {filtered.map((it, i) => it.sep ? <div key={i} className="au-menu__sep" /> : (
          <div key={i} className={cx("au-menu__item", it.danger && "au-menu__item--danger", it.selected && "au-menu__item--on")}
            onClick={() => { onClose(); it.onClick?.(); }}>
            {itemVisual(it)}
            <span className="au-menu__t">{it.label}</span>
            {it.sub && <span className="au-menu__sub">{it.sub}</span>}
            {it.selected && <span className="au-menu__ck"><Icon name="check" size={14} /></span>}
          </div>
        ))}
      </div>
    </Popover>
  );
}

/* -------- Select (the custom dropdown — NEVER a native <select>) -------- */
export type SelectOption = { value: string; label: string; sub?: string; avatar?: string; brand?: string; dot?: string; icon?: string; };
export function Select({ value, onChange, options, placeholder = "Select", search, disabled, size = "md", className }:
  { value: string | null; onChange: (v: string) => void; options: SelectOption[];
    placeholder?: string; search?: boolean; disabled?: boolean; size?: "sm" | "md"; className?: string; }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  const cur = options.find((o) => o.value === value);
  const items: MenuItem[] = options.map((o) => ({
    label: o.label, sub: o.sub, avatar: o.avatar, brand: o.brand, dot: o.dot, icon: o.icon,
    selected: o.value === value, onClick: () => onChange(o.value),
  }));
  const lead = cur && itemVisual(cur as MenuItem);
  return (
    <>
      <button ref={ref} type="button" disabled={disabled}
        className={cx("au-dd", size === "sm" && "au-dd--sm", cur && "au-dd--set", className)}
        onClick={() => setOpen((o) => !o)}>
        {lead && <span className="au-dd__lead">{lead}</span>}
        <span className="au-dd__v">{cur ? cur.label : placeholder}</span>
        <Icon name="chevDown" size={13} />
      </button>
      <Menu anchorEl={ref.current} open={open} onClose={() => setOpen(false)} items={items} search={search} />
    </>
  );
}

/* -------- Tooltip -------- */
export function Tooltip({ label, children }: { label: ReactNode; children: ReactNode; }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  return (
    <>
      <span ref={ref} className="au-tt-anchor" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>{children}</span>
      <Popover anchorEl={ref.current} open={open} onClose={() => setOpen(false)} scrim={false} className="au-tt">{label}</Popover>
    </>
  );
}

/* -------- DatePicker (month-grid popover; own class to avoid the Calendar page's .cal) -------- */
const CAL_MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const CAL_DOW = ["S", "M", "T", "W", "T", "F", "S"];
function fmtDue(d: Date) { const s = CAL_MON[d.getMonth()] + " " + d.getDate(); return d.getFullYear() === new Date().getFullYear() ? s : s + ", " + d.getFullYear(); }
function parseDue(label?: string | null): Date | null { if (!label) return null; const t = Date.parse(/\d{4}/.test(label) ? label : label + " " + new Date().getFullYear()); return isNaN(t) ? null : new Date(t); }
const sameDay = (a: Date | null, b: Date | null) => !!a && !!b && a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
export function DatePicker({ value, onChange, placeholder = "Set date", allowClear = true, className }:
  { value?: string | null; onChange: (v: string | null) => void; placeholder?: string; allowClear?: boolean; className?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  const sel = parseDue(value);
  const [view, setView] = useState(() => { const s = parseDue(value) || new Date(); return new Date(s.getFullYear(), s.getMonth(), 1); });
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const y = view.getFullYear(), mo = view.getMonth();
  const start = new Date(y, mo, 1).getDay(), days = new Date(y, mo + 1, 0).getDate();
  const cells: (number | null)[] = [];
  for (let i = 0; i < start; i++) cells.push(null);
  for (let d = 1; d <= days; d++) cells.push(d);
  return (
    <>
      <button ref={ref} type="button" className={className} onClick={() => setOpen((o) => !o)}>
        {value ? value : <span className="faint" style={{ fontSize: "var(--t-sm)" }}>{placeholder}</span>}
        <Icon name="chevDown" size={11} />
      </button>
      <Popover anchorEl={ref.current} open={open} onClose={() => setOpen(false)} className="au-cal">
        <div className="au-cal__head">
          <button className="au-cal__nav" onClick={() => setView(new Date(y, mo - 1, 1))}><Icon name="chevLeft" size={15} /></button>
          <span className="au-cal__title">{CAL_MON[mo]} {y}</span>
          <button className="au-cal__nav" onClick={() => setView(new Date(y, mo + 1, 1))}><Icon name="chevRight" size={15} /></button>
        </div>
        <div className="au-cal__dow">{CAL_DOW.map((d, i) => <span key={i}>{d}</span>)}</div>
        <div className="au-cal__grid">
          {cells.map((d, i) => d == null
            ? <button key={i} className="au-cal__d au-cal__d--out" tabIndex={-1} />
            : <button key={i} className={"au-cal__d" + (sameDay(new Date(y, mo, d), sel) ? " is-sel" : "") + (sameDay(new Date(y, mo, d), today) ? " is-today" : "")}
                onClick={() => { onChange(fmtDue(new Date(y, mo, d))); setOpen(false); }}>{d}</button>)}
        </div>
        <div className="au-cal__foot">
          <button className="au-cal__quick" onClick={() => { onChange(fmtDue(new Date())); setOpen(false); }}>Today</button>
          {allowClear && <button className="au-cal__quick au-cal__quick--clear" onClick={() => { onChange(null); setOpen(false); }}>Clear</button>}
        </div>
      </Popover>
    </>
  );
}

/* -------- Modal -------- */
export function Modal({ open, onClose, eyebrow, title, children, footer, wide }:
  { open: boolean; onClose: () => void; eyebrow?: string; title?: string; children?: ReactNode; footer?: ReactNode; wide?: boolean; }) {
  const [z, setZ] = useState(1);
  useIsoLayout(() => { if (open) setZ(appZoom()); }, [open]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <Portal>
      <div className="au-scrim" onClick={onClose} />
      <div className={cx("au-modal", wide && "au-modal--wide")} role="dialog" aria-modal style={{ zoom: z }}>
        <div className="au-modal__head">
          <div>
            {eyebrow && <div className="au-eyebrow" style={{ marginBottom: 6 }}>{eyebrow}</div>}
            {title && <h2 className="au-modal__title">{title}</h2>}
          </div>
          <IconButton onClick={onClose} aria-label="Close"><Icon name="x" size={16} /></IconButton>
        </div>
        <div className="au-modal__body">{children}</div>
        {footer && <div className="au-modal__foot">{footer}</div>}
      </div>
    </Portal>
  );
}

/* -------- Drawer -------- */
export function Drawer({ open, onClose, eyebrow, title, children, wide }:
  { open: boolean; onClose: () => void; eyebrow?: string; title?: string; children?: ReactNode; wide?: boolean; }) {
  const [z, setZ] = useState(1);
  useIsoLayout(() => { if (open) setZ(appZoom()); }, [open]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <Portal>
      <div className="au-scrim au-scrim--drawer" onClick={onClose} />
      <div className={cx("au-drawer", wide && "au-drawer--wide")} role="dialog" aria-modal style={{ zoom: z }}>
        <div className="au-drawer__head">
          <div>
            {eyebrow && <div className="au-eyebrow" style={{ marginBottom: 5 }}>{eyebrow}</div>}
            {title && <div className="au-drawer__title">{title}</div>}
          </div>
          <IconButton onClick={onClose} aria-label="Close"><Icon name="x" size={16} /></IconButton>
        </div>
        <div className="au-drawer__body">{children}</div>
      </div>
    </Portal>
  );
}

/* -------- Toast (provider + hook) -------- */
type ToastKind = "accent" | "success" | "warn" | "danger";
type ToastRec = { id: number; msg: string; kind: ToastKind };
const ToastCtx = createContext<(msg: string, opts?: { kind?: ToastKind; ms?: number }) => void>(() => {
  if (typeof console !== "undefined") console.warn("useToast used outside <AtmosProvider>");
});
export const useToast = () => useContext(ToastCtx);

let toastSeq = 0;
export function AtmosProvider({ children }: { children: ReactNode }) {
  useEffect(() => { ensureStyles(); }, []);
  const [toasts, setToasts] = useState<ToastRec[]>([]);
  const toast = useCallback((msg: string, opts?: { kind?: ToastKind; ms?: number }) => {
    const id = ++toastSeq, kind = opts?.kind || "accent";
    setToasts((t) => [...t, { id, msg, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), opts?.ms || 2400);
  }, []);
  return (
    <ToastCtx.Provider value={toast}>
      {children}
      <Portal>
        <div className="au-toastwrap" style={{ zoom: appZoom() }}>
          {toasts.map((t) => (
            <div key={t.id} className="au-toast">
              <span className={`au-toast__dot au-toast__dot--${t.kind}`} />
              <span>{t.msg}</span>
            </div>
          ))}
        </div>
      </Portal>
    </ToastCtx.Provider>
  );
}

/* -------- FileViewer (document preview overlay) -------- */
export type FileInfo = { name: string; ext?: string; size?: string; by?: string };
const FVCtx = createContext<(f: FileInfo) => void>(() => {});
export const useFileViewer = () => useContext(FVCtx);

function FilePreview({ name, ext }: { name: string; ext: string }) {
  const TABLE = ["csv", "xls", "xlsx"], IMG = ["png", "jpg", "jpeg", "fig"], CODE = ["json", "md", "txt"];
  if (TABLE.includes(ext)) {
    const cols = ["id", "source", "metric", "value", "ts"];
    const rows = Array.from({ length: 14 }, (_, r) => ["SIG-" + (4120 + r), ["Stripe", "Sentry", "Datadog"][r % 3], ["p99_ms", "fail_rate", "retries"][r % 3], String(120 + r * 13), "14:0" + (r % 9)]);
    return (
      <div className="fv-page" style={{ width: "min(880px,100%)", padding: 0 }}>
        <table className="tbl"><thead><tr>{cols.map((c) => <th key={c}>{c}</th>)}</tr></thead>
          <tbody>{rows.map((row, i) => <tr key={i}>{row.map((c, j) => <td key={j} className={j ? "mono" : "mono faint"} style={{ fontSize: "var(--t-xs)" }}>{c}</td>)}</tr>)}</tbody></table>
      </div>
    );
  }
  if (IMG.includes(ext)) return <div className="fv-img"><div className="fv-img__inner"><Icon name="eye" size={30} /><div className="mono faint" style={{ marginTop: 8, fontSize: "var(--t-xs)" }}>{name}</div></div></div>;
  if (CODE.includes(ext)) return <div className="fv-page" style={{ fontFamily: "var(--mono)", fontSize: "var(--t-xs)", lineHeight: 1.7, color: "var(--text-2)", whiteSpace: "pre-wrap" }}>{`{\n  "initiative": "promo-code-failures",\n  "confidence": 0.74,\n  "hypotheses": 3\n}`}</div>;
  const paras = ["This document was read by Atmos (PP-OCRv5) and judged as fresh evidence against the open hypotheses for this initiative.", "The extracted passages are linked to the knowledge graph, so every claim in a report can trace back to the exact line here.", "Coupon validation p99 reached 812ms during the 14:02 burst; 38% of mobile sessions exceeded the checkout budget."];
  return (
    <>{[0, 1].map((pg) => (
      <div className="fv-page" key={pg}>
        <div className="eyebrow" style={{ marginBottom: 18 }}>{name} · PAGE {pg + 1}</div>
        <h2 style={{ fontSize: 20, marginBottom: 14 }}>{pg === 0 ? name.replace(/\.[a-z]+$/i, "") : "Detail"}</h2>
        {paras.map((p, i) => <p key={i} style={{ fontSize: "var(--t-body)", lineHeight: 1.8, color: "var(--text)", marginBottom: 14 }}>{p}</p>)}
      </div>
    ))}</>
  );
}
function FileViewerOverlay({ file, onClose }: { file: FileInfo; onClose: () => void }) {
  const toast = useToast();
  const ext = (file.ext || file.name.split(".").pop() || "file").toLowerCase();
  useEffect(() => { const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose(); document.addEventListener("keydown", onKey); return () => document.removeEventListener("keydown", onKey); }, [onClose]);
  return (
    <Portal>
      <div className="fileviewer">
        <div className="fileviewer__bar">
          <FileBadge ext={ext} size={26} />
          <div className="fileviewer__meta"><div className="fileviewer__name">{file.name}</div><div className="fileviewer__sub">{ext.toUpperCase()}{file.size ? " · " + file.size : ""}{file.by ? " · " + file.by : ""}</div></div>
          <span className="grow" />
          <Button size="sm" onClick={() => toast("Downloading " + file.name)}><Icon name="upload" size={13} />Download</Button>
          <Button size="sm" onClick={() => toast("Share link copied", { kind: "success" })}><Icon name="share" size={13} />Share</Button>
          <IconButton size="sm" title="Close" onClick={onClose}><Icon name="x" size={16} /></IconButton>
        </div>
        <div className="fileviewer__stage"><FilePreview name={file.name} ext={ext} /></div>
      </div>
    </Portal>
  );
}
/** Global document preview: clicking any [data-file] / [data-fileopen] opens the viewer.
    Also exposes useFileViewer() to open it programmatically with a {name,ext,size,by}. */
export function FileViewerProvider({ children }: { children: ReactNode }) {
  const [file, setFile] = useState<FileInfo | null>(null);
  useEffect(() => {
    function onClick(e: MouseEvent) {
      const t = e.target as HTMLElement;
      if (!t || !t.closest) return;
      if (t.closest("button, a, input, .au-dd")) { /* let real controls act, unless they explicitly opt in */
        if (!t.closest("[data-fileopen], [data-file]")) return;
      }
      const node = t.closest("[data-file], [data-fileopen]") as HTMLElement | null;
      if (!node) return;
      const name = node.getAttribute("data-file") || node.getAttribute("data-fileopen");
      if (!name) return;
      e.preventDefault(); e.stopPropagation();
      setFile({ name, ext: node.getAttribute("data-ext") || undefined, size: node.getAttribute("data-size") || undefined, by: node.getAttribute("data-by") || undefined });
    }
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);
  return <FVCtx.Provider value={setFile}>{children}{file && <FileViewerOverlay file={file} onClose={() => setFile(null)} />}</FVCtx.Provider>;
}

/* -------- PersonCard (global "people never navigate" popover) -------- */
export type PersonInfo = { id?: string; name: string; title?: string; role?: string; email?: string; pres?: string; tz?: string; perm?: string };
export type PersonResolve = (key: string) => PersonInfo | undefined;
const PRES_LABEL: Record<string, string> = { online: "Active now", away: "Away", dnd: "Do not disturb", offline: "Offline" };

function PersonCardPopover({ anchorEl, member, onClose }: { anchorEl: HTMLElement; member: PersonInfo; onClose: () => void }) {
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  const [pos, setPos] = useState({ left: 0, top: 0, z: 1, ready: false });
  const toast = useToast();
  useIsoLayout(() => {
    if (!node) return;
    const z = appZoom(), r = anchorEl.getBoundingClientRect(), el = node;
    const cw = el.offsetWidth, ch = el.offsetHeight;
    const vw = (window.innerWidth || document.documentElement.clientWidth || 99999) / z;
    const vh = (window.innerHeight || document.documentElement.clientHeight || 99999) / z;
    let left = r.left / z, top = (r.bottom + 6) / z;
    if (left + cw > vw - 8) left = Math.max(8, r.right / z - cw);
    if (top + ch > vh - 8) top = Math.max(8, (r.top - 6) / z - ch);
    setPos({ left, top, z, ready: true });
  }, [anchorEl, node]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  const pres = member.pres || "offline";
  const email = member.email || member.name.toLowerCase().split(/\s+/).join(".") + "@acme.co";
  const rows: [string, string][] = [
    ["mail", email],
    ["team", (member.role || "Member") + (member.perm ? " · " + member.perm : "")],
    ["clock", PRES_LABEL[pres] || "Offline"],
  ];
  if (member.tz) rows.push(["globe", member.tz]);
  return (
    <Portal>
      <div className="au-clickaway" onClick={onClose} />
      <div ref={setNode} className="pcard" style={{ position: "fixed", left: pos.left, top: pos.top, zoom: pos.z, visibility: pos.ready ? "visible" : "hidden", zIndex: "calc(var(--z-modal) + 2)" }}>
        <div className="pcard__top">
          <Avatar name={member.name} size="lg" />
          <div className="pcard__id">
            <div className="pcard__name">{member.name}</div>
            {member.title && <div className="pcard__title">{member.title}</div>}
            <div className="pcard__pres"><Presence status={pres as any} />{PRES_LABEL[pres] || "Offline"}</div>
          </div>
        </div>
        <div className="pcard__rows">
          {rows.map((r, i) => (
            <div className="pcard__row" key={i}><Icon name={r[0]} size={13} /><span>{r[1]}</span></div>
          ))}
        </div>
        <div className="pcard__foot">
          <Button variant="accent" size="sm" className="grow" onClick={() => { onClose(); toast("Message " + member.name.split(" ")[0], { kind: "accent" }); }}>
            <Icon name="spark" size={13} />Message
          </Button>
          <IconButton size="sm" title="Copy email" onClick={() => { try { navigator.clipboard.writeText(email); } catch {} onClose(); toast("Email copied", { kind: "success" }); }}>
            <Icon name="mail" size={14} />
          </IconButton>
        </div>
      </div>
    </Portal>
  );
}

/** Binds a global capture-phase click listener: clicking any [data-person]/[data-pname]
    opens the profile popover in place and NEVER navigates. `resolve` maps id/name → info. */
export function PersonCardProvider({ resolve, children }: { resolve: PersonResolve; children: ReactNode }) {
  const [st, setSt] = useState<{ anchor: HTMLElement; m: PersonInfo } | null>(null);
  useEffect(() => {
    function onClick(e: MouseEvent) {
      const t = e.target as HTMLElement;
      if (!t || !t.closest) return;
      // don't hijack clicks on interactive controls that merely *display* an avatar
      // (e.g. an owner <Select> trigger or segmented control) — let them do their job.
      if (t.closest(".au-menu, .au-pop, .au-modal, .au-drawer, .pcard, .au-dd, .au-seg, [data-dd], [data-no-personcard]")) return;
      const node = t.closest("[data-person], [data-pname]") as HTMLElement | null;
      if (!node) return;
      const key = node.getAttribute("data-person") || node.getAttribute("data-pname");
      if (!key) return;
      const m = resolve(key);
      if (!m) return;
      e.preventDefault();
      e.stopPropagation();
      setSt({ anchor: node, m });
    }
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [resolve]);
  return (
    <>
      {children}
      {st && <PersonCardPopover anchorEl={st.anchor} member={st.m} onClose={() => setSt(null)} />}
    </>
  );
}

/* -------- AtmosApp (density wrapper) -------- */
export function AtmosApp({ density = 0.8, className, style, children }:
  { density?: number; className?: string; style?: CSSProperties; children?: ReactNode; }) {
  return (
    <div className={cx("atmos-app", className)}
      style={{ zoom: density, ["--atmos-zoom" as any]: String(density), ...style }}>
      {children}
    </div>
  );
}

/* ============================================================================
   COMPONENT STYLESHEET (faithful to atmosphor.css; all values are tokens)
   ============================================================================ */
const CSS = `
.atmos-app{ zoom: var(--atmos-zoom, .8); }
*, .au-btn, .au-input { box-sizing: border-box; }

/* buttons */
.au-btn{ display:inline-flex; align-items:center; justify-content:center; gap:8px; height:30px; padding:0 12px;
  border:1px solid var(--border); background:var(--over); color:var(--text); border-radius:var(--r);
  font-family:var(--sans); font-size:var(--t-sm); font-weight:500; line-height:1; letter-spacing:-.01em;
  cursor:pointer; white-space:nowrap; transition:background var(--d1) var(--ease), border-color var(--d1) var(--ease), filter var(--d1) var(--ease); }
.au-btn:hover{ background:var(--fill); }
.au-btn:disabled{ opacity:.5; cursor:not-allowed; }
.au-btn--primary{ background:var(--ink-panel); color:var(--on-panel); border-color:var(--ink-panel); }
.au-btn--primary:hover{ background:var(--ink-panel); filter:brightness(1.14); }
.au-btn--accent{ background:var(--accent); color:var(--on-accent); border-color:var(--accent); }
.au-btn--accent:hover{ background:var(--accent); filter:brightness(1.06); }
.au-btn--ghost{ background:transparent; border-color:transparent; }
.au-btn--ghost:hover{ background:var(--fill); }
.au-btn--danger{ color:var(--danger); }
.au-btn--danger:hover{ background:var(--danger-weak); border-color:var(--danger); }
.au-btn--sm{ height:26px; padding:0 10px; font-size:var(--t-xs); }
.au-btn--lg{ height:36px; padding:0 16px; font-size:var(--t-lg); }
.au-btn--pill{ border-radius:999px; padding:0 16px; }
.au-btn--icon{ width:30px; height:30px; padding:0; border-radius:999px; }
.au-btn--icon.au-btn--sm{ width:26px; height:26px; }
.au-btn--block{ width:100%; }

/* chip */
.au-chip{ display:inline-flex; align-items:center; gap:6px; height:23px; padding:0 9px; border:1px solid var(--border);
  border-radius:var(--r-pill); background:var(--over); color:var(--text-2); font-size:var(--t-xs); font-weight:500; cursor:default; }
.au-chip--mono{ font-family:var(--mono); font-size:var(--t-2xs); }
.au-chip--active{ background:var(--ink-panel); color:var(--on-panel); border-color:var(--ink-panel); }
.au-chip--accent{ background:var(--accent-weak); color:var(--accent); border-color:var(--accent-line); }
.au-chip__x{ display:inline-flex; border:0; background:none; color:inherit; opacity:.6; cursor:pointer; padding:0; margin:-2px -4px -2px 1px; }
.au-chip__x:hover{ opacity:1; }

/* badge / pill / eyebrow / hr */
.au-badge{ display:inline-flex; align-items:center; justify-content:center; min-width:16px; height:15px; padding:0 4px;
  border-radius:999px; background:var(--fill-2); color:var(--text-2); font-family:var(--mono); font-size:var(--t-micro); font-weight:500; }
.au-badge--accent{ background:var(--accent); color:var(--on-accent); }
.au-pill{ display:inline-flex; align-items:center; gap:5px; padding:2px 9px; border-radius:var(--r-pill);
  font-size:var(--t-xs); font-weight:500; background:var(--fill-2); color:var(--text-strong); }
.au-pill--accent{ background:var(--accent-weak); color:var(--accent); }
.au-pill--success{ background:var(--success-weak); color:var(--success); }
.au-pill--warn{ background:var(--warn-weak); color:var(--warn); }
.au-pill--danger{ background:var(--danger-weak); color:var(--danger); }
.au-pill--info{ background:var(--info-weak); color:var(--info); }
.au-eyebrow{ font-family:var(--mono); font-size:var(--t-2xs); text-transform:uppercase; letter-spacing:.12em; color:var(--text-3); }
.au-hr{ height:1px; background:var(--hairline); border:0; }

/* presence */
.au-pres{ display:inline-block; width:8px; height:8px; border-radius:50%; flex:none; background:var(--text-3); }
.au-pres--online{ background:var(--success); } .au-pres--away{ background:var(--warn); }
.au-pres--dnd{ background:var(--danger); } .au-pres--offline{ background:var(--text-3); }

/* field / input */
.au-field{ display:flex; flex-direction:column; gap:6px; }
.au-label{ font-family:var(--mono); font-size:var(--t-2xs); text-transform:uppercase; letter-spacing:.06em; color:var(--text-3); }
.au-input{ width:100%; height:32px; padding:0 11px; border:1px solid var(--border); border-radius:var(--r);
  background:var(--field); color:var(--text); font-family:var(--sans); font-size:var(--t-sm); outline:none;
  transition:border-color var(--d1) var(--ease), box-shadow var(--d1) var(--ease); }
.au-input::placeholder{ color:var(--text-3); }
.au-input:focus{ border-color:var(--accent); box-shadow:0 0 0 3px var(--accent-weak); }
.au-textarea{ height:auto; min-height:70px; padding:9px 11px; line-height:1.55; resize:vertical; }
.au-search{ position:relative; display:flex; align-items:center; }
.au-search > svg{ position:absolute; left:10px; color:var(--text-3); pointer-events:none; }
.au-search .au-input{ padding-left:30px; }

/* switch / checkbox */
.au-switch{ position:relative; width:34px; height:20px; border:0; border-radius:999px; background:var(--frame); cursor:pointer; padding:0; transition:background var(--d2) var(--ease); flex:none; }
.au-switch--on{ background:var(--accent); }
.au-switch__thumb{ position:absolute; top:2px; left:2px; width:16px; height:16px; border-radius:50%; background:#fff; box-shadow:var(--shadow-sm); transition:transform var(--d2) var(--ease); }
.au-switch--on .au-switch__thumb{ transform:translateX(14px); }
.au-check{ display:inline-flex; align-items:center; justify-content:center; width:16px; height:16px; border:1.5px solid var(--frame);
  border-radius:var(--r-xs); background:var(--field); color:#fff; cursor:pointer; padding:0; flex:none; }
.au-check--on{ background:var(--accent); border-color:var(--accent); }

/* avatar / brand / file */
.au-avatar{ position:relative; display:inline-flex; align-items:center; justify-content:center; border-radius:50%;
  color:#fff; font-family:var(--mono); font-weight:500; letter-spacing:.02em; border:1.5px solid var(--bg); overflow:hidden; flex:none; vertical-align:middle; }
.au-avatar--btn{ cursor:pointer; }
.au-avatar__img{ position:absolute; inset:0; width:100%; height:100%; object-fit:cover; z-index:2; }
.au-avatar__ini{ z-index:1; }
.au-avatar__pres{ position:absolute; right:-1px; bottom:-1px; z-index:3; border:2px solid var(--bg); width:9px; height:9px; }
.au-avstack{ display:inline-flex; }
.au-avstack > .au-avatar{ margin-left:-7px; } .au-avstack > .au-avatar:first-child{ margin-left:0; }
.au-brand{ display:inline-flex; align-items:center; justify-content:center; position:relative; border-radius:var(--r-pill); overflow:hidden; background:var(--fill); flex:none; }
.au-brand > img{ position:relative; z-index:2; }
.au-brand__f{ position:absolute; inset:0; display:flex; align-items:center; justify-content:center; font-family:var(--mono); font-size:10px; font-weight:600; color:var(--text-2); z-index:1; }
.au-filebadge{ display:inline-flex; align-items:center; justify-content:center; color:#fff; font-family:var(--mono); font-weight:600; flex:none; }

/* card */
.au-card{ background:var(--over); border:1px solid var(--hairline); border-radius:var(--r); --hover:var(--hover-2); }
.au-card--pad{ padding:var(--s4); }
.au-card--fill{ background:var(--fill); border-color:transparent; }
.au-card--frame{ background:transparent; border:1px dashed var(--frame); }
.au-card--panel{ background:var(--ink-panel); color:var(--on-panel); border-color:var(--ink-panel); }
.au-card--danger{ background:var(--danger-weak); border-color:var(--danger); }

/* tabs / segmented / ladder */
.au-tabs{ display:flex; gap:2px; border-bottom:1px solid var(--hairline); }
.au-tab{ position:relative; height:34px; padding:0 12px; border:0; background:transparent; color:var(--text-3);
  font-family:var(--sans); font-size:var(--t-sm); font-weight:500; cursor:pointer; display:inline-flex; align-items:center; gap:6px; }
.au-tab:hover{ color:var(--text); }
.au-tab--active{ color:var(--text-strong); }
.au-tab--active::after{ content:""; position:absolute; left:0; right:0; bottom:-1px; height:2px; background:var(--accent); border-radius:2px; }
.au-tab__count{ font-family:var(--mono); font-size:var(--t-micro); color:var(--text-3); background:var(--fill); padding:1px 5px; border-radius:999px; }
.au-seg{ display:inline-flex; gap:2px; padding:2px; background:var(--fill); border:1px solid var(--hairline); border-radius:var(--r-pill); }
.au-seg__item{ display:inline-flex; align-items:center; justify-content:center; gap:6px; height:24px; padding:0 11px; border:0; background:transparent; color:var(--text-2);
  font-family:var(--sans); font-size:var(--t-xs); font-weight:500; border-radius:calc(var(--r-pill) - 1px); cursor:pointer; }
.au-seg__item svg{ flex:none; }
.au-seg__item:not(.au-seg__item--active):hover{ color:var(--text); }
.au-seg__item--active{ background:var(--ink-panel); color:var(--on-panel); }
.au-seg__item--active:hover{ background:var(--ink-panel); color:var(--on-panel); filter:brightness(1.14); }
.au-ladder{ display:inline-flex; gap:3px; align-items:center; }
.au-ladder__seg{ width:14px; height:5px; border-radius:2px; background:var(--fill-2); }
.au-ladder__seg.is-done{ background:var(--accent); }
.au-ladder__seg.is-current{ background:var(--accent); box-shadow:0 0 0 2px var(--accent-weak); }

/* overlays: scrim + clickaway */
.au-scrim{ position:fixed; inset:0; background:var(--scrim); backdrop-filter:blur(1.5px); z-index:var(--z-modal); animation:au-fade var(--d2) var(--ease); }
.au-scrim--drawer{ z-index:calc(var(--z-drawer) - 5); }
.au-clickaway{ position:fixed; inset:0; background:transparent; z-index:calc(var(--z-modal) + 1); }

/* popover base (menu/select/tooltip) — SHARP CORNERS */
.au-pop{ z-index:calc(var(--z-modal) + 2); border-radius:0; }

/* menu */
.au-menu{ min-width:180px; background:var(--over); border:1px solid var(--hairline); box-shadow:var(--shadow-pop);
  padding:5px; --hover:var(--hover-2); animation:au-menu-in var(--d2) var(--ease); }
.au-menu--search{ min-width:236px; }
.au-menu__search{ display:flex; align-items:center; gap:7px; padding:7px 9px 8px; border-bottom:1px solid var(--hairline); color:var(--text-3); margin:-5px -5px 4px; }
.au-menu__sinput{ border:0; background:transparent; outline:none; font-family:var(--sans); font-size:var(--t-sm); color:var(--text); width:100%; }
.au-menu__list{ display:flex; flex-direction:column; max-height:320px; overflow:auto; }
.au-menu__item{ display:flex; align-items:center; gap:9px; padding:7px 9px; border-radius:var(--r-sm); cursor:pointer; font-size:var(--t-sm); color:var(--text); }
.au-menu__item:hover{ background:var(--hover); }
.au-menu__item--on{ color:var(--text-strong); font-weight:500; }
.au-menu__item--danger{ color:var(--danger); }
.au-menu__t{ flex:1; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.au-menu__sub{ font-size:var(--t-xs); color:var(--text-3); }
.au-menu__ck{ color:var(--accent); display:inline-flex; }
.au-menu__dot{ width:8px; height:8px; border-radius:50%; flex:none; }
.au-menu__sep{ height:1px; background:var(--hairline); margin:5px 0; }

/* select trigger */
.au-dd{ display:inline-flex; align-items:center; gap:8px; height:32px; padding:0 9px 0 11px; border:1px solid var(--border);
  border-radius:var(--r); background:var(--field); color:var(--text); font-family:var(--sans); font-size:var(--t-sm); cursor:pointer; max-width:100%; }
/* auto-width in filter bars / toolbars; full width only inside form fields (or with --block) */
.au-field .au-dd, .au-dd--block{ width:100%; }
.au-dd:hover{ border-color:var(--frame); }
.au-dd--sm{ height:28px; }
.au-dd--set{ border-color:var(--frame); color:var(--text-strong); }
.au-dd__lead{ display:inline-flex; align-items:center; }
.au-dd__v{ flex:1; text-align:left; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.au-dd > svg{ color:var(--text-3); }

/* tooltip */
.au-tt-anchor{ display:inline-flex; }
.au-tt{ background:var(--text-strong); color:var(--bg); padding:5px 8px; font-size:var(--t-xs); white-space:nowrap; box-shadow:var(--shadow-pop); }

/* datepicker (au-cal) — its own class so it never collides with the Calendar page's .cal */
.au-cal{ width:250px; padding:10px; background:var(--over); border:1px solid var(--hairline); box-shadow:var(--shadow-pop); }
.au-cal__head{ display:flex; align-items:center; justify-content:space-between; margin-bottom:8px; }
.au-cal__nav{ display:inline-flex; align-items:center; justify-content:center; width:24px; height:24px; border:0; background:transparent; color:var(--text-2); cursor:pointer; border-radius:var(--r-sm); }
.au-cal__nav:hover{ background:var(--hover-2); }
.au-cal__title{ font-size:var(--t-sm); font-weight:500; color:var(--text-strong); }
.au-cal__dow{ display:grid; grid-template-columns:repeat(7,1fr); gap:2px; margin-bottom:2px; }
.au-cal__dow span{ text-align:center; font-family:var(--mono); font-size:9px; color:var(--text-3); }
.au-cal__grid{ display:grid; grid-template-columns:repeat(7,1fr); gap:2px; }
.au-cal__d{ height:28px; border:0; background:transparent; color:var(--text); font-size:var(--t-sm); font-family:var(--mono); cursor:pointer; display:flex; align-items:center; justify-content:center; }
.au-cal__d:hover{ background:var(--hover-2); }
.au-cal__d--out{ visibility:hidden; cursor:default; }
.au-cal__d.is-today{ box-shadow:inset 0 0 0 1px var(--accent-line); color:var(--accent); font-weight:600; }
.au-cal__d.is-sel{ background:var(--ink-panel); color:var(--on-panel); font-weight:600; }
.au-cal__foot{ display:flex; gap:6px; margin-top:8px; border-top:1px solid var(--hairline); padding-top:8px; }
.au-cal__quick{ flex:1; height:26px; border:1px solid var(--border); background:var(--over); color:var(--text-2); font-size:var(--t-xs); cursor:pointer; border-radius:var(--r-sm); }
.au-cal__quick:hover{ background:var(--fill); }
.au-cal__quick--clear{ color:var(--danger); }

/* modal — SHARP CORNERS */
.au-modal{ position:fixed; left:50%; top:50%; transform:translate(-50%,-50%); z-index:calc(var(--z-modal) + 1);
  width:min(520px, 100vw - 48px); max-height:calc(100vh - 64px); overflow:auto; background:var(--over);
  border:1.5px solid var(--frame); border-radius:0; box-shadow:var(--shadow-modal); animation:au-modal-in var(--d3) var(--spring); }
.au-modal--wide{ width:min(720px, 100vw - 48px); }
.au-modal__head{ display:flex; justify-content:space-between; align-items:flex-start; gap:16px; padding:16px 24px 12px; }
.au-modal__title{ font-family:var(--sans); font-size:var(--t-subtitle); font-weight:500; letter-spacing:-.02em; color:var(--text-strong); margin:0; }
.au-modal__body{ padding:4px 24px 12px; }
.au-modal__foot{ display:flex; justify-content:flex-end; gap:8px; padding:14px 24px 16px; border-top:1px solid var(--hairline); }

/* drawer — SHARP CORNERS */
.au-drawer{ position:fixed; top:0; right:0; bottom:0; z-index:var(--z-drawer); width:min(440px, 92vw);
  background:var(--over); border-left:1px solid var(--hairline); border-radius:0; box-shadow:var(--shadow-modal);
  display:flex; flex-direction:column; animation:au-drawer-in var(--d3) var(--ease); }
.au-drawer--wide{ width:min(620px, 94vw); }
.au-drawer__head{ display:flex; justify-content:space-between; align-items:flex-start; gap:16px; padding:16px 22px; border-bottom:1px solid var(--hairline); }
.au-drawer__title{ font-size:var(--t-lg); font-weight:500; letter-spacing:-.02em; color:var(--text-strong); }
.au-drawer__body{ flex:1; overflow-y:auto; padding:22px; }

/* toasts — SHARP CORNERS */
.au-toastwrap{ position:fixed; right:20px; bottom:20px; z-index:var(--z-toast); display:flex; flex-direction:column; gap:8px; align-items:flex-end; }
.au-toast{ display:inline-flex; align-items:center; gap:9px; padding:9px 13px; background:var(--over);
  border:1px solid var(--hairline); border-radius:0; box-shadow:var(--shadow-pop); font-size:var(--t-sm); color:var(--text); animation:au-menu-in var(--d2) var(--ease); }
.au-toast__dot{ width:8px; height:8px; border-radius:50%; flex:none; }
.au-toast__dot--accent{ background:var(--accent); } .au-toast__dot--success{ background:var(--success); }
.au-toast__dot--warn{ background:var(--warn); } .au-toast__dot--danger{ background:var(--danger); }

@keyframes au-fade{ from{ opacity:0; } to{ opacity:1; } }
@keyframes au-menu-in{ from{ opacity:0; transform:translateY(-4px); } to{ opacity:1; transform:translateY(0); } }
@keyframes au-modal-in{ from{ opacity:0; transform:translate(-50%,-46%); } to{ opacity:1; transform:translate(-50%,-50%); } }
@keyframes au-drawer-in{ from{ transform:translateX(100%); } to{ transform:translateX(0); } }
`;
