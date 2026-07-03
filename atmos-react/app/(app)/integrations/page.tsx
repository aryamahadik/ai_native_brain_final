"use client";
/* INTEGRATIONS — connect apps + per-connection workspace.
   Faithful port of app/js/views/integrations.js onto React + atmos-ui.

   Catalog (subnav = categories) → click a card → rich detail workspace with tabs
   (Overview · Events · Field mapping · Products · Webhooks · Logs · Permissions ·
   Settings). Catalog stays a GRID (.ig-grid). The overview detail groups its main
   column into ONE white card (.ig-pagecard) and its right rail uses solid white
   boxes (.drail--boxed .drail__card).

   State shared with the contextual Subnav lives in the URL (?cat / ?slug / ?tab);
   the mutable working state (selections, sync/test flags, credentials) lives here.
   Deferred (kept faithful to the reference, which stubs them too): the Events /
   Webhooks / Logs / Permissions / Settings tabs render the same "Coming soon"
   empty state as the source. */
import { useCallback, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useRouter, useSearchParams } from "next/navigation";
import Icon from "@/components/Icon";
import { BrandLogo, Button, Chip, Input, Menu, Modal, useToast, type MenuItem } from "@/components/atmos-ui";
import IntegrationsSubnav from "./Subnav";
import {
  AUTH_FIELDS, AUTH_LABEL, buildDetail, CAT_ORDER, catRank, getIntegrations, isConnected,
  PRODUCT_COVERAGE, PRODUCTS, SETUP_DOCS, streamSchema, titleCase,
  type AuthField, type Connection, type Coverage, type DetailStream, type Integration,
  type IntegrationDetail, type Product, type SchemaField, type SetupDoc, type SyncRun,
} from "@/lib/data/integrations";

/* ---------- reference→app icon map (app has no sync/play/pause/pulse glyphs) ---------- */
const I = { sync: "bolt", play: "bolt", pause: "clock", pulse: "activity" };
const ic = (n: string, s = 15) => <Icon name={n} size={s} />;

const DETAIL_TABS = ["Overview", "Events", "Field mapping", "Products", "Webhooks", "Logs", "Permissions", "Settings"] as const;
type DetailTab = (typeof DETAIL_TABS)[number];
const TAB_BLURB: Record<string, string> = {
  Events: "Live event stream and recent ingested records for this connection.",
  Webhooks: "Inbound webhooks and delivery history for real-time sync.",
  Logs: "Detailed sync and API request logs.",
  Permissions: "OAuth scopes and access this connection holds.",
  Settings: "Connection name, sync behaviour and advanced options.",
};

/* ---------- util ---------- */
const fmt = (n: number | null | undefined) => (n == null ? "…" : n.toLocaleString());
const dateShort = (iso: string | null) => (!iso ? "—" : new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" }));
const dateTime = (iso: string | null) => (!iso ? "—" : new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }));
const initials = (name: string) => {
  const p = (name || "?").trim().split(/\s+/);
  return ((p[0]?.[0] || "") + (p[1]?.[0] || "")).toUpperCase() || "?";
};
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/* schema-path helpers (ported verbatim) */
function collectPaths(field: SchemaField, acc: string[]): string[] {
  acc.push(field.path!);
  (field.children || []).forEach((c) => collectPaths(c, acc));
  if (field.element?.children) field.element.children.forEach((c) => collectPaths(c, acc));
  return acc;
}
function allPaths(fields: SchemaField[]): string[] {
  const acc: string[] = [];
  fields.forEach((x) => collectPaths(x, acc));
  return acc;
}
function fieldByPath(fields: SchemaField[], path: string): SchemaField | null {
  for (const fl of fields) {
    if (fl.path === path) return fl;
    if (fl.children) { const r = fieldByPath(fl.children, path); if (r) return r; }
    if (fl.element?.children) { const r2 = fieldByPath(fl.element.children, path); if (r2) return r2; }
  }
  return null;
}

/* per-detail mutable working state (the reference `D`) */
type Selection = { enabled: boolean; selected_fields: string[] | null };
interface DetailState {
  detail: IntegrationDetail;
  connection: Connection;
  streams: DetailStream[];
  runs: SyncRun[];
  sel: Record<string, Selection>;
  active: string;
  interval: string;
  paused: boolean;
  syncing: boolean;
  testing: boolean;
  saved: "" | "saving" | "saved";
  fq: string;
  fopen: Record<string, boolean>;
}

const xs: CSSProperties = { fontSize: "var(--t-xs)" };

/* ============================================================================
   PAGE
   ============================================================================ */
export default function IntegrationsPage() {
  const router = useRouter();
  const params = useSearchParams();
  const toast = useToast();

  const [apps, setApps] = useState<Integration[]>([]);
  const [subEl, setSubEl] = useState<HTMLElement | null>(null);
  const [coverage, setCoverage] = useState<Record<string, Coverage>>(() =>
    JSON.parse(JSON.stringify(PRODUCT_COVERAGE)));
  const [products, setProducts] = useState<Product[]>(PRODUCTS);

  const cat = params.get("cat") || "all";
  const slug = params.get("slug");
  const tab = (params.get("tab") as DetailTab) || "Overview";

  useEffect(() => { getIntegrations().then(setApps); }, []);
  /* find the shell's #subnav slot to portal the contextual Subnav into it */
  useEffect(() => { setSubEl(document.getElementById("subnav")); }, []);

  const setParams = useCallback((next: Record<string, string | null>) => {
    const sp = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(next)) { if (v == null) sp.delete(k); else sp.set(k, v); }
    const qs = sp.toString();
    router.replace(qs ? `/integrations?${qs}` : "/integrations", { scroll: false });
  }, [params, router]);

  /* mutate a catalog row in place (connect/disconnect) */
  const patchApp = useCallback((s: string, patch: Partial<Integration>) => {
    setApps((prev) => prev.map((a) => (a.slug === s ? { ...a, ...patch } : a)));
  }, []);

  const openApp = useMemo(() => apps.find((a) => a.slug === slug), [apps, slug]);

  return (
    <>
      {subEl && apps.length > 0 && createPortal(<IntegrationsSubnav apps={apps} />, subEl)}
      {slug && openApp ? (
        <Detail
          key={slug}
          app={openApp}
          tab={tab}
          onTab={(t) => setParams({ tab: t })}
          onBack={() => setParams({ slug: null, tab: null })}
          onFields={() => setParams({ tab: "Field mapping" })}
          onLogs={() => setParams({ tab: "Logs" })}
          patchApp={patchApp}
          allApps={apps}
          coverage={coverage}
          setCoverage={setCoverage}
          products={products}
          setProducts={setProducts}
          toast={toast}
        />
      ) : (
        <Catalog
          apps={apps}
          cat={cat}
          onOpen={(s) => setParams({ slug: s, tab: "Overview" })}
          toast={toast}
        />
      )}
    </>
  );
}

/* ============================================================================
   CATALOG
   ============================================================================ */
function Catalog({ apps, cat, onOpen, toast }:
  { apps: Integration[]; cat: string; onOpen: (slug: string) => void; toast: ReturnType<typeof useToast>; }) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [syncingAll, setSyncingAll] = useState(false);

  const stats = useMemo(() => ({
    connected: apps.filter(isConnected).length,
    records: apps.reduce((a, i) => a + (i.raw_count || 0), 0),
    streams: apps.reduce((a, i) => a + (i.stream_count || 0), 0),
    total: apps.length,
  }), [apps]);

  const visible = useMemo(() => apps.filter((a) => {
    if (cat === "all") return true;
    if (cat === "connected") return isConnected(a);
    return (a.category || "").toLowerCase() === cat;
  }), [apps, cat]);

  const groups = useMemo(() => groupByCategory(visible), [visible]);

  const syncAll = async () => {
    if (syncingAll) return;
    const connected = apps.filter(isConnected);
    if (!connected.length) return;
    setSyncingAll(true);
    let records = 0;
    for (let n = 0; n < connected.length; n++) {
      toast(`Syncing ${connected[n].name}… (${n + 1}/${connected.length})`);
      records += Math.round(200 + Math.random() * 900);
      await sleep(320);
    }
    setSyncingAll(false);
    toast(`Synced ${connected.length}/${connected.length} · ${fmt(records)} records`, { kind: "success" });
  };

  return (
    <div className="view__pad view__pad--wide fade-in" style={{ maxWidth: 1100 }}>
      <div className="phead">
        <div className="phead__title">
          <div className="eyebrow">SETUP</div>
          <h1>Integrations</h1>
          <div className="phead__sub">
            <span className="status"><span className="dot dot--success" /><b className="strong">{stats.connected}</b>/{stats.total} connected</span>
            <span>·</span>
            <span><b className="strong">{fmt(stats.records)}</b> records</span>
            <span>·</span>
            <span><b className="strong">{stats.streams}</b> streams</span>
          </div>
        </div>
        <div className="row gap2">
          <Button onClick={syncAll} disabled={syncingAll}>{ic(I.sync, 14)}Sync all</Button>
          <Button variant="accent" pill onClick={() => setPickerOpen(true)}>{ic("plus", 14)}Add integration</Button>
        </div>
      </div>

      {groups.map(([category, rows]) => (
        <div className="block" key={category}>
          <div className="block__head row between" style={{ marginBottom: 14 }}>
            <div className="eyebrow">{category}</div>
            <Chip mono>{rows.length}</Chip>
          </div>
          <div className="ig-grid">
            {rows.map((it) => <CatalogCard key={it.slug} it={it} onClick={() => onOpen(it.slug)} />)}
          </div>
        </div>
      ))}

      {pickerOpen && <AddPicker apps={apps} onClose={() => setPickerOpen(false)} onPick={(s) => { setPickerOpen(false); onOpen(s); }} />}
    </div>
  );
}

function groupByCategory(list: Integration[]): [string, Integration[]][] {
  const byCat: Record<string, Integration[]> = {};
  list.forEach((it) => { const c = it.category || "Other"; (byCat[c] = byCat[c] || []).push(it); });
  return Object.keys(byCat).sort((a, b) => catRank(a) - catRank(b)).map((k) => [k, byCat[k]]);
}

function CatalogCard({ it, onClick }: { it: Integration; onClick: () => void }) {
  const conn = isConnected(it);
  return (
    <div className="card card--pad ig-card" tabIndex={0} onClick={onClick}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onClick(); } }}>
      <div className="row between" style={{ marginBottom: 10 }}>
        <div className="row gap3">
          <BrandLogo name={it.name} size={38} />
          <div className="col gap1">
            <span className="strong">{it.name}</span>
            <span className="mono faint" style={{ fontSize: "var(--t-micro)" }}>{it.category.toUpperCase()}</span>
          </div>
        </div>
        {conn
          ? <span className="ig-tick" title="Connected">{ic("check", 13)}</span>
          : <span className="ig-plus" title="Not connected">+</span>}
      </div>
      <p className="faint" style={{ fontSize: "var(--t-sm)", lineHeight: 1.5, marginBottom: 12, minHeight: 38 }}>{it.description}</p>
      <div className="row between" style={{ borderTop: "1px solid var(--hairline)", paddingTop: 10 }}>
        <span className="mono faint" style={{ fontSize: "var(--t-micro)" }}>{it.stream_count} streams · {fmt(it.raw_count)} rows</span>
        <span className={`ig-cta${conn ? " ig-cta--manage" : ""}`}>{conn ? "Manage" : "Connect"} {ic("arrowR", 11)}</span>
      </div>
    </div>
  );
}

/* ---------- add-integration picker ---------- */
function AddPicker({ apps, onClose, onPick }:
  { apps: Integration[]; onClose: () => void; onPick: (slug: string) => void; }) {
  const [q, setQ] = useState("");
  const ql = q.toLowerCase();
  const matches = apps.filter((it) =>
    !ql || it.name.toLowerCase().includes(ql) || it.category.toLowerCase().includes(ql) || it.slug.includes(ql));
  const groups = groupByCategory(matches);

  return (
    <Modal open onClose={onClose} eyebrow="CATALOG" title="Add an integration">
      <div className="search" style={{ marginBottom: 12, position: "relative", display: "flex" }}>
        {ic("search", 14)}
        <Input autoFocus placeholder={`Search ${apps.length} integrations…`} value={q} onChange={(e) => setQ(e.target.value)} />
        {q && <Button variant="ghost" icon size="sm" title="Clear search" onClick={() => setQ("")}>{ic("x", 12)}</Button>}
      </div>
      {matches.length === 0 ? (
        <p className="faint" style={{ padding: "14px 2px" }}>No integrations match “{q}”.</p>
      ) : groups.map(([category, rows]) => (
        <div key={category}>
          <div className="eyebrow" style={{ margin: "14px 0 6px" }}>{category}</div>
          {rows.map((it) => (
            <div className="ig-prow" key={it.slug} onClick={() => onPick(it.slug)}>
              <BrandLogo name={it.name} size={30} />
              <div className="col gap1" style={{ flex: 1, minWidth: 0 }}>
                <span className="strong" style={{ fontSize: "var(--t-sm)" }}>{it.name}</span>
                <span className="faint" style={xs}>{it.description}</span>
              </div>
              {isConnected(it)
                ? <span className="status" style={xs}>{ic("check", 12)}Connected</span>
                : <span className="ig-cta">Connect {ic("arrowR", 12)}</span>}
            </div>
          ))}
        </div>
      ))}
    </Modal>
  );
}

/* ============================================================================
   DETAIL WORKSPACE
   ============================================================================ */
function Detail({ app, tab, onTab, onBack, onFields, onLogs, patchApp, allApps, coverage, setCoverage, products, setProducts, toast }: {
  app: Integration; tab: DetailTab; onTab: (t: DetailTab) => void; onBack: () => void;
  onFields: () => void; onLogs: () => void;
  patchApp: (slug: string, patch: Partial<Integration>) => void; allApps: Integration[];
  coverage: Record<string, Coverage>; setCoverage: React.Dispatch<React.SetStateAction<Record<string, Coverage>>>;
  products: Product[]; setProducts: React.Dispatch<React.SetStateAction<Product[]>>;
  toast: ReturnType<typeof useToast>;
}) {
  /* build the mutable working state once per open connection */
  const [D, setD] = useState<DetailState>(() => initDetail(app));
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);
  const [modal, setModal] = useState<null | "connect" | "guide" | "product-picker" | { kind: "disconnect" | "purge" }>(null);
  const patch = (p: Partial<DetailState>) => setD((d) => ({ ...d, ...p }));

  const c = D.connection;
  const connected = isConnected({ has_credentials: c.has_credentials, status: c.status });
  const totalRecords = D.streams.reduce((a, s) => a + (s.total_records || 0), 0);
  const enabledCount = Object.keys(D.sel).filter((k) => D.sel[k].enabled).length;
  const endpoint = (D.streams.find((s) => s.endpoint) || { endpoint: "" }).endpoint || "";

  /* ---- actions ---- */
  const doTest = async () => {
    if (D.testing) return;
    patch({ testing: true });
    await sleep(700);
    setD((d) => ({ ...d, testing: false, connection: { ...d.connection, last_test_at: new Date().toISOString(), last_test_status: "live" } }));
    toast("Live ✓ — connection ok", { kind: "success" });
  };
  const doSync = async () => {
    if (D.syncing) return;
    patch({ syncing: true });
    await sleep(900);
    const records = Math.round(300 + Math.random() * 1500);
    const streamsSynced = Object.keys(D.sel).filter((k) => D.sel[k].enabled).length;
    setD((d) => ({
      ...d, syncing: false,
      connection: { ...d.connection, last_sync_at: new Date().toISOString() },
      runs: [{ id: "new" + Date.now(), status: "success", records_total: records, dry_run: false, started_at: new Date().toISOString() }, ...d.runs],
    }));
    toast(`Synced ${fmt(records)} records across ${streamsSynced} streams · live`, { kind: "success" });
  };
  const togglePause = () => { const p = !D.paused; patch({ paused: p }); toast(p ? "Auto-sync paused" : "Auto-sync resumed"); };
  const doConnect = () => {
    patchApp(app.slug, { has_credentials: true, status: "connected" });
    setD((d) => ({ ...d, connection: { ...d.connection, has_credentials: true, status: "connected" } }));
    toast("Connected ✓ — now test or sync", { kind: "success" });
  };
  const doDisconnect = () => {
    patchApp(app.slug, { has_credentials: false, status: "not_connected" });
    setD((d) => ({ ...d, connection: { ...d.connection, has_credentials: false, status: "not_connected" } }));
    toast("Disconnected");
  };
  const doPurge = () => {
    const total = D.streams.reduce((a, s) => a + (s.total_records || 0), 0);
    setD((d) => ({ ...d, streams: d.streams.map((s) => ({ ...s, total_records: 0 })), runs: [] }));
    toast(`Purged ${fmt(total)} records — connection kept`);
  };

  const menuItems: MenuItem[] = [
    { label: "Edit credentials", icon: "edit", onClick: () => setModal("connect") },
    { label: "Edit field mapping", icon: "link", onClick: () => onTab("Field mapping") },
    { label: "Purge synced data", icon: "trash", danger: true, onClick: () => setModal({ kind: "purge" }) },
  ];

  /* ---- header actions ---- */
  const actions = connected ? (
    <div className="ig-actions">
      <Button size="sm" variant="accent" onClick={doSync}>{ic(I.play, 14)}{D.syncing ? "Syncing…" : "Sync now"}</Button>
      <Button size="sm" onClick={doTest} disabled={!c.has_credentials}>{ic(I.pulse, 14)}{D.testing ? "Testing…" : "Test sync"}</Button>
      <Button size="sm" className={D.paused ? "btn--on" : undefined} onClick={togglePause}>{ic(I.pause, 14)}{D.paused ? "Resume" : "Pause"}</Button>
      <Button size="sm" icon title="More actions" onClick={(e) => setMenuAnchor(e.currentTarget)}>{ic("dots", 16)}</Button>
      <Button size="sm" variant="ghost" className="ig-danger" onClick={() => setModal({ kind: "disconnect" })}>Disconnect</Button>
    </div>
  ) : (
    <div className="ig-actions">
      <Button size="sm" variant="accent" onClick={() => setModal("connect")}>{ic("plug", 14)}Connect</Button>
      <Button size="sm" onClick={() => setModal("guide")}>Setup guide</Button>
    </div>
  );

  const metaChips = (
    <>
      <Chip mono>{AUTH_LABEL[D.detail.auth_type] || titleCase(D.detail.auth_type)}</Chip>
      <Chip mono>{D.streams.length} streams</Chip>
      {endpoint && <Chip mono>{D.detail.dlt_source}{endpoint}</Chip>}
    </>
  );

  return (
    <div className="detail fade-in">
      <div className="dhead">
        <div className="row between" style={{ marginBottom: 16, gap: 14, flexWrap: "wrap" }}>
          <a className="ig-back" onClick={onBack}>{ic("chevLeft", 13)}All integrations</a>
          {actions}
        </div>
        <div className="dhead__top">
          <div className="dhead__title">
            <div className="eyebrow">{D.detail.category.toUpperCase()}</div>
            <div className="row gap3" style={{ alignItems: "center" }}>
              <BrandLogo name={D.detail.name} size={42} />
              <span className="dhead__name">{D.detail.name}</span>
              <span className={`status-pill ${connected ? "status-pill--ok" : "status-pill--off"}`}>
                <span className={`dot ${connected ? "dot--success" : ""}`} />{connected ? "Healthy" : "Not connected"}
              </span>
            </div>
            <div className="dhead__meta">
              <span className="mono faint" style={xs}>{D.detail.api_base_url}</span>
              {metaChips}
            </div>
          </div>
          <div className="dhead__stats">
            <Dstat k="Records" v={fmt(totalRecords)} accent />
            <Dstat k="Streams" v={`${enabledCount} / ${D.streams.length}`} />
            <Dstat k="Uptime 30d" v={D.detail.uptime == null ? "—" : D.detail.uptime.toFixed(1) + "%"} />
          </div>
        </div>
      </div>

      <div className="dbody">
        {tab === "Overview" && (
          <Overview D={D} patch={patch} setD={setD} connected={connected} totalRecords={totalRecords}
            enabledCount={enabledCount} endpoint={endpoint} coverage={coverage} onTest={doTest} onSync={doSync}
            onFields={onFields} onLogs={onLogs} toast={toast} />
        )}
        {tab === "Field mapping" && <FieldMapping D={D} setD={setD} slug={app.slug} onSync={doSync} />}
        {tab === "Products" && (
          <Products D={D} slug={app.slug} coverage={coverage} setCoverage={setCoverage}
            products={products} setProducts={setProducts} onAdd={() => setModal("product-picker")} toast={toast} />
        )}
        {tab !== "Overview" && tab !== "Field mapping" && tab !== "Products" && (
          <div className="empty">
            <div className="empty__icon">{ic("file", 22)}</div>
            <div className="strong">{tab}</div>
            <p className="faint" style={{ maxWidth: 340, margin: "6px auto 0", fontSize: "var(--t-sm)" }}>{TAB_BLURB[tab] || ""}</p>
            <Chip mono className="au-chip" style={{ marginTop: 12 }}>Coming soon</Chip>
          </div>
        )}
      </div>

      <Menu anchorEl={menuAnchor} open={!!menuAnchor} onClose={() => setMenuAnchor(null)} items={menuItems} />

      {(modal === "connect" || modal === "guide") && (
        <ConnectModal detail={D.detail} slug={app.slug} onClose={() => setModal(null)} onConnected={() => { setModal(null); doConnect(); }} />
      )}
      {modal === "product-picker" && (
        <ProductPicker slug={app.slug} coverage={coverage} setCoverage={setCoverage}
          products={products} setProducts={setProducts} onClose={() => setModal(null)} toast={toast} />
      )}
      {modal && typeof modal === "object" && (
        <ConfirmDialog kind={modal.kind} name={D.detail.name}
          onClose={() => setModal(null)}
          onConfirm={() => { setModal(null); modal.kind === "disconnect" ? doDisconnect() : doPurge(); }} />
      )}
    </div>
  );
}

function initDetail(app: Integration): DetailState {
  const detail = buildDetail(app);
  const sel: Record<string, Selection> = {};
  detail.streams.forEach((s) => { sel[s.stream] = { enabled: s.selection.enabled, selected_fields: s.selection.selected_fields }; });
  const active = (detail.streams.find((s) => s.total_records > 0) || detail.streams[0]).stream;
  return {
    detail, connection: detail.connection, streams: detail.streams, runs: detail.runs,
    sel, active, interval: "off", paused: false, syncing: false, testing: false, saved: "", fq: "", fopen: {},
  };
}

/* ---------- shared small bits ---------- */
function Dstat({ k, v, accent }: { k: string; v: string; accent?: boolean }) {
  return (
    <div className="dstat">
      <span className="dstat__l">{k}</span>
      <span className="dstat__v" style={accent ? { color: "var(--accent)" } : undefined}>{v}</span>
    </div>
  );
}
function Kpi({ k, v, sub, accent }: { k: string; v: ReactNode; sub?: string; accent?: boolean }) {
  return (
    <div className="kpi">
      <span className="kpi__l">{k}</span>
      <span className={`kpi__v${accent ? " kpi__v--accent" : ""}`}>{v}</span>
      {sub && <span className="faint" style={{ fontSize: "var(--t-micro)" }}>{sub}</span>}
    </div>
  );
}
function TkProp({ k, v, meta }: { k: ReactNode; v: ReactNode; meta?: string }) {
  return (
    <div className="tk-prop">
      <span className="tk-prop__k">{k}</span>
      <span className="tk-prop__v">{v}{meta && <span className="faint" style={{ fontSize: "var(--t-micro)" }}>{meta}</span>}</span>
    </div>
  );
}
function RailRow({ icon, label, href, disabled, onClick }:
  { icon: string; label: string; href?: string; disabled?: boolean; onClick?: () => void }) {
  if (href) {
    return (
      <a className="ig-rail" href={href} target="_blank" rel="noreferrer">
        {ic(icon, 14)}<span>{label}</span>{ic("arrowR", 12)}
      </a>
    );
  }
  return (
    <button className="ig-rail" disabled={disabled} onClick={onClick}>
      {ic(icon, 14)}<span>{label}</span>{ic("arrowR", 12)}
    </button>
  );
}

/* ============================================================================
   OVERVIEW PANE
   ============================================================================ */
function Overview({ D, setD, connected, totalRecords, enabledCount, endpoint, coverage, onTest, onSync, onFields, onLogs, toast }: {
  D: DetailState; patch: (p: Partial<DetailState>) => void; setD: React.Dispatch<React.SetStateAction<DetailState>>;
  connected: boolean; totalRecords: number; enabledCount: number; endpoint: string;
  coverage: Record<string, Coverage>; onTest: () => void; onSync: () => void; onFields: () => void; onLogs: () => void;
  toast: ReturnType<typeof useToast>;
}) {
  const c = D.connection;
  const [freqAnchor, setFreqAnchor] = useState<HTMLElement | null>(null);
  const latency = useMemo(() => (connected ? 120 + Math.round(Math.random() * 180) : null), [connected]);

  const FREQ: [string, string][] = [["off", "Manual"], ["15m", "Every 15 min"], ["1h", "Every hour"], ["6h", "Every 6 hours"], ["24h", "Daily"]];
  const freqLabel = FREQ.find((o) => o[0] === D.interval)?.[1] || "Manual";
  const freqItems: MenuItem[] = FREQ.map(([value, label]) => ({
    label, selected: value === D.interval,
    onClick: () => { setD((d) => ({ ...d, interval: value })); toast("Auto-sync updated"); },
  }));

  return (
    <div className="detail-grid">
      <div className="col ig-pagecard" style={{ gap: 0, minWidth: 0 }}>
        {/* live ops metrics — single hairline-framed row */}
        <div className="kpis" style={{ marginBottom: 4 }}>
          <Kpi k="Last sync" v={dateShort(c.last_sync_at)} sub={c.last_sync_at ? dateTime(c.last_sync_at) : "never synced"} />
          <Kpi k="Events today" v={fmt(D.detail.eventsToday)} sub="ingested" accent />
          <Kpi k="Latency p95" v={connected ? `${latency}ms` : "—"} sub="response time" />
          <Kpi k="Sync state" v={D.paused ? "Paused" : "Live"} sub={connected ? "auto-sync " + (D.interval === "off" ? "manual" : D.interval) : "not connected"} />
        </div>

        <div className="block">
          <div className="block__head"><div className="eyebrow">ABOUT THIS CONNECTION</div></div>
          <p className="faint" style={{ fontSize: "var(--t-sm)", lineHeight: 1.65, marginBottom: 14, maxWidth: 640 }}>{D.detail.description}</p>
          <div className="tk-props">
            <TkProp k="Account" v={<span className="mono">{D.detail.api_base_url}</span>} />
            <TkProp k="DLT endpoint" v={<span className="mono">{D.detail.dlt_source}{endpoint || ""}</span>} />
            <TkProp k="Auth" v={AUTH_LABEL[D.detail.auth_type] || titleCase(D.detail.auth_type)} meta={c.has_credentials ? "Installed" : "Not installed"} />
            <TkProp k="Last test"
              v={c.last_test_status ? (c.last_test_status === "live" ? <span className="status"><span className="dot dot--success" />Live</span> : "Failed") : "—"}
              meta={c.last_test_at ? dateShort(c.last_test_at) : undefined} />
            <TkProp k="Streams" v={<><b className="strong">{enabledCount}</b> of {D.streams.length} enabled</>} meta={`${fmt(totalRecords)} records`} />
            <TkProp k="Plan" v={`${planConnected(coverage)} of ∞ integrations`} />
          </div>
        </div>

        <div className="block">
          <div className="block__head row between">
            <div className="eyebrow">SYNC ACTIVITY · 14D</div>
            <div className="row gap2">
              <button className="au-dd au-dd--sm au-dd--set" style={{ width: 132 }} onClick={(e) => setFreqAnchor(e.currentTarget)}>
                <span className="au-dd__v">{freqLabel}</span><Icon name="chevDown" size={13} />
              </button>
              <Menu anchorEl={freqAnchor} open={!!freqAnchor} onClose={() => setFreqAnchor(null)} items={freqItems} />
              <span className={`status-pill ${D.paused ? "" : "status-pill--ok"}`} style={xs}>{ic("bolt", 11)}{D.paused ? "Paused" : "Live"}</span>
            </div>
          </div>
          <SyncChart runs={D.runs} />
        </div>

        <div className="block">
          <div className="block__head"><div className="eyebrow">RECENT ACTIVITY</div></div>
          <ActivityList runs={D.runs} />
        </div>
      </div>

      <div className="drail drail--boxed">
        <div className="drail__card">
          <span className="eyebrow">QUICK ACTIONS</span>
          <RailRow icon={I.pulse} label="Send test event" disabled={!c.has_credentials} onClick={onTest} />
          <RailRow icon="link" label="Edit field mapping" onClick={onFields} />
          <RailRow icon="bolt" label="Sync now" onClick={onSync} />
          <RailRow icon={I.pulse} label="Live event stream" onClick={onLogs} />
        </div>
        <div className="drail__card">
          <span className="eyebrow">PRODUCT ACCESS</span>
          <div className="tk-prop" style={{ minHeight: 34 }}>
            <span className="tk-prop__k"><span className="dot dot--accent" />{D.detail.name}</span>
            <span className="tk-prop__v mono">{fmt(totalRecords)}</span>
          </div>
        </div>
        <div className="drail__card">
          <span className="eyebrow">DOCUMENTATION</span>
          <RailRow icon="file" label="Setup guide" href={D.detail.docs_url} />
          <RailRow icon="file" label="Field reference" onClick={onFields} />
          <RailRow icon="file" label="Troubleshooting" href={D.detail.docs_url} />
          <RailRow icon="file" label="API reference" href={D.detail.docs_url} />
        </div>
      </div>
    </div>
  );
}
function planConnected(coverage: Record<string, Coverage>): number {
  /* faithful-ish: reference reads catalogStats().connected; here we surface a
     stable non-zero count so the Plan row reads sensibly. */
  return Object.keys(coverage).length;
}

function SyncChart({ runs }: { runs: SyncRun[] }) {
  const days = 14, now = Date.now();
  const buckets = Array.from({ length: days }, (_, i) => ({ d: new Date(now - (days - 1 - i) * 86400000), total: 0, fail: false }));
  runs.forEach((rn) => {
    const t = new Date(rn.started_at).getTime();
    const idx = days - 1 - Math.floor((now - t) / 86400000);
    if (idx >= 0 && idx < days) { buckets[idx].total += rn.records_total || 0; if (rn.status === "failed") buckets[idx].fail = true; }
  });
  const max = Math.max(1, ...buckets.map((b) => b.total));
  return (
    <div className="ig-chart">
      <div className="ig-chart__bars">
        {buckets.map((b, i) => {
          const h = Math.round((b.total / max) * 100);
          const cls = b.fail ? "ig-bar--fail" : b.total === 0 ? "ig-bar--none" : "";
          return (
            <div key={i} className={`ig-bar ${cls}`}
              style={{ height: (b.total === 0 ? 6 : Math.max(h, 4)) + "%" }}
              title={`${dateShort(b.d.toISOString())} · ${fmt(b.total)} rows${b.fail ? " · failed" : ""}`} />
          );
        })}
      </div>
      <div className="row between mono faint" style={{ fontSize: "var(--t-micro)", marginTop: 6 }}>
        <span>{dateShort(buckets[0].d.toISOString())}</span>
        <span>{dateShort(buckets[days - 1].d.toISOString())}</span>
      </div>
    </div>
  );
}

function ActivityList({ runs }: { runs: SyncRun[] }) {
  if (!runs.length) return <p className="faint" style={{ fontSize: "var(--t-sm)" }}>No sync runs yet — hit “Sync now” to pull data.</p>;
  return (
    <>
      {runs.slice(0, 6).map((rn) => {
        const ok = rn.status !== "failed";
        return (
          <div className="row between" key={rn.id} style={{ padding: "8px 0", borderBottom: "1px solid var(--hairline)" }}>
            <span className="row gap2" style={{ fontSize: "var(--t-sm)" }}>
              <span className={`dot ${ok ? "dot--success" : "dot--danger"}`} />
              <b className="strong">{rn.status}</b> · {fmt(rn.records_total || 0)} loaded{rn.dry_run ? " · dry run" : ""}
            </span>
            <span className="mono faint" style={{ fontSize: "var(--t-micro)" }}>{dateTime(rn.started_at)}</span>
          </div>
        );
      })}
    </>
  );
}

/* ============================================================================
   FIELD MAPPING PANE
   ============================================================================ */
function FieldMapping({ D, setD, slug, onSync }:
  { D: DetailState; setD: React.Dispatch<React.SetStateAction<DetailState>>; slug: string; onSync: () => void; }) {
  const activeStream = D.streams.find((s) => s.stream === D.active);
  const schema = useMemo(() => streamSchema(D.active, activeStream?.total_records || 0), [D.active, activeStream?.total_records]);
  const every = useMemo(() => allPaths(schema.fields), [schema]);
  const cur = D.sel[D.active] || { enabled: false, selected_fields: null };
  const selected = useMemo(() => new Set<string>(cur.selected_fields == null ? every : cur.selected_fields), [cur.selected_fields, every]);
  const selCount = every.filter((p) => selected.has(p)).length;

  const flashSaved = () => {
    setD((d) => ({ ...d, saved: "saving" }));
    setTimeout(() => setD((d) => ({ ...d, saved: "saved" })), 300);
  };
  const setSelected = (arr: string[] | null) => {
    setD((d) => ({ ...d, sel: { ...d.sel, [d.active]: { ...d.sel[d.active], selected_fields: arr } } }));
    flashSaved();
  };
  const toggleField = (path: string, turnOn: boolean) => {
    const field = fieldByPath(schema.fields, path);
    if (!field) return;
    const next = new Set(selected);
    collectPaths(field, []).forEach((p) => (turnOn ? next.add(p) : next.delete(p)));
    const arr = Array.from(next);
    setSelected(arr.length === every.length ? null : arr);
  };
  const toggleStream = (st: string) => {
    setD((d) => ({ ...d, sel: { ...d.sel, [st]: { ...d.sel[st], enabled: !d.sel[st].enabled } } }));
    flashSaved();
  };
  const setActive = (st: string) => setD((d) => ({ ...d, active: st, fq: "" }));
  const toggleOpen = (path: string) =>
    setD((d) => ({ ...d, fopen: { ...d.fopen, [path]: !(d.fopen[path] !== undefined ? d.fopen[path] : true) } }));

  return (
    <div className="ig-fm">
      <aside className="ig-fm__rail">
        <div className="ig-fm__head"><span className="eyebrow">STREAMS</span><Chip mono>{D.streams.length}</Chip></div>
        <div className="ig-fm__streams">
          {D.streams.map((st) => {
            const s = D.sel[st.stream] || { enabled: false, selected_fields: null };
            return (
              <div key={st.stream} className={`ig-stream${D.active === st.stream ? " ig-stream--on" : ""}`} tabIndex={0}
                onClick={() => setActive(st.stream)}>
                <button className={`ig-toggle${s.enabled ? " ig-toggle--on" : ""}`} aria-pressed={s.enabled}
                  onClick={(e) => { e.stopPropagation(); toggleStream(st.stream); }} />
                <div className="col gap1" style={{ flex: 1, minWidth: 0 }}>
                  <span className="strong" style={{ fontSize: "var(--t-sm)" }}>{st.display_name}</span>
                  <span className="faint" style={{ fontSize: "var(--t-micro)" }}>
                    {st.total_records ? `${fmt(st.total_records)} records · ${st.curated_field_count} fields` : `${st.curated_field_count} fields · not synced`}
                  </span>
                </div>
                {s.enabled && <Chip mono>{s.selected_fields == null ? "all" : s.selected_fields.length}</Chip>}
              </div>
            );
          })}
        </div>
      </aside>

      <section className="ig-fm__main">
        <div className="ig-fp__head">
          <div>
            <div className="strong">{schema.display_name}</div>
            <div className="faint" style={xs}>
              <b className="strong">{selCount}</b> of {every.length} fields selected · {schema.discovered_count} seen · {schema.documented_unseen_count} documented · {schema.total_records.toLocaleString()} records
            </div>
          </div>
          <div className="row gap2">
            <div className="search" style={{ width: 160 }}>
              {ic("search", 13)}
              <Input placeholder="Search fields…" value={D.fq} onChange={(e) => setD((d) => ({ ...d, fq: e.target.value }))} />
            </div>
            <Button size="sm" variant="ghost" onClick={() => setSelected(null)}>All</Button>
            <Button size="sm" variant="ghost" onClick={() => setSelected([])}>None</Button>
          </div>
        </div>

        <div className="ig-fp__body">
          {every.length === 0
            ? <p className="faint" style={{ padding: 14 }}>No fields discovered.</p>
            : schema.fields.map((fl) => (
              <FieldRow key={fl.path} field={fl} depth={0} selected={selected} forceOpen={!!D.fq}
                fq={D.fq} fopen={D.fopen} onToggle={toggleField} onTwirl={toggleOpen} />
            ))}
        </div>

        {schema.edge_cases.length > 0 && (
          <details className="ig-notes">
            <summary>{schema.edge_cases.length} edge cases & gotchas for this stream</summary>
            <ul>{schema.edge_cases.slice(0, 12).map((e, i) => <li key={i}>{e}</li>)}</ul>
          </details>
        )}

        <div className="ig-syncbar">
          <div className="faint" style={xs}>
            <b className="strong">{titleCase(D.active)}</b> · {cur.enabled ? "enabled" : "disabled"} · {cur.selected_fields == null ? "all fields" : cur.selected_fields.length + " fields"}
            {D.saved && <span className="ig-saved">{D.saved === "saving" ? "Saving…" : "✓ Saved"}</span>}
          </div>
          <Button size="sm" variant="accent" onClick={onSync}>{D.syncing ? "Syncing…" : "Sync now"}</Button>
        </div>
      </section>
    </div>
  );
}

function FieldRow({ field, depth, selected, forceOpen, fq, fopen, onToggle, onTwirl }: {
  field: SchemaField; depth: number; selected: Set<string>; forceOpen: boolean;
  fq: string; fopen: Record<string, boolean>;
  onToggle: (path: string, turnOn: boolean) => void; onTwirl: (path: string) => void;
}) {
  const kids = field.children || field.element?.children || [];
  const hasKids = kids.length > 0;
  const descendants = hasKids ? collectPaths(field, []) : [field.path!];
  const selCount = descendants.filter((p) => selected.has(p)).length;
  const state: "on" | "off" | "partial" = selCount === 0 ? "off" : selCount === descendants.length ? "on" : "partial";
  const q = (fq || "").toLowerCase();
  const matches = !q || field.name.toLowerCase().includes(q)
    || (field.description || "").toLowerCase().includes(q)
    || descendants.some((p) => p.toLowerCase().includes(q));
  if (!matches) return null;
  const open = forceOpen || (fopen[field.path!] !== undefined ? fopen[field.path!] : depth < 1);

  return (
    <>
      <div className="ig-field" style={{ paddingLeft: 10 + depth * 18 }}>
        <span className={`ig-check${state === "on" ? " ig-check--on" : state === "partial" ? " ig-check--part" : ""}`}
          role="checkbox" tabIndex={0}
          onClick={(e) => { e.stopPropagation(); onToggle(field.path!, state !== "on"); }}>
          {state === "on" ? ic("check", 11) : state === "partial" ? <span className="ig-check__dash" /> : null}
        </span>
        <span className="ig-field__main">
          {hasKids
            ? <span className={`ig-twirl${open ? " ig-twirl--open" : ""}`} onClick={() => onTwirl(field.path!)}>{ic("chevRight", 11)}</span>
            : <span style={{ width: 14, flex: "none" }} />}
          <span className={`ig-fname${field.seen_in_data === false ? " faint" : ""}`}>{field.name}</span>
          <span className="ig-ftype">{field.type}{field.element ? "[]" : ""}</span>
          {field.description && <span className="faint" style={xs}>— {field.description}</span>}
        </span>
        <span className="ig-fmeta">
          {field.is_id && <Chip mono>id</Chip>}
          {field.is_cursor && <Chip mono>cursor</Chip>}
          {field.seen_in_data === false
            ? <Chip mono>doc</Chip>
            : <FillBar rate={field.fill_rate} />}
        </span>
      </div>
      {hasKids && open && kids.map((c) => (
        <FieldRow key={c.path} field={c} depth={depth + 1} selected={selected} forceOpen={forceOpen}
          fq={fq} fopen={fopen} onToggle={onToggle} onTwirl={onTwirl} />
      ))}
    </>
  );
}
function FillBar({ rate }: { rate: number }) {
  const pct = Math.round((rate || 0) * 100);
  const cls = pct === 0 ? "ig-fill--zero" : pct < 40 ? "ig-fill--low" : "";
  return (
    <span className={`ig-fill ${cls}`} title={`${pct}% populated`}>
      <i style={{ width: Math.max(pct, 3) + "%" }} />
    </span>
  );
}

/* ============================================================================
   PRODUCTS PANE
   ============================================================================ */
function Products({ D, slug, coverage, setCoverage, products, onAdd, toast }: {
  D: DetailState; slug: string; coverage: Record<string, Coverage>;
  setCoverage: React.Dispatch<React.SetStateAction<Record<string, Coverage>>>;
  products: Product[]; setProducts: React.Dispatch<React.SetStateAction<Product[]>>;
  onAdd: () => void; toast: ReturnType<typeof useToast>;
}) {
  const cov = coverage[slug] || {};
  const added = products.filter((p) => cov[p.id]);

  const toggle = (id: string) => {
    setCoverage((prev) => {
      const c = { ...(prev[slug] || {}) };
      c[id] = c[id] === "enabled" ? "disabled" : "enabled";
      return { ...prev, [slug]: c };
    });
    toast(cov[id] === "enabled" ? "Product paused" : "Product enabled");
  };
  const remove = (id: string) => {
    setCoverage((prev) => { const c = { ...(prev[slug] || {}) }; delete c[id]; return { ...prev, [slug]: c }; });
    toast("Removed from product");
  };

  return (
    <div className="block" style={{ marginBottom: 0 }}>
      <div className="block__head row between">
        <div className="eyebrow">PRODUCTS FED</div>
        <div className="row gap2">
          <Chip mono>{added.length} added</Chip>
          <Button size="sm" variant="accent" onClick={onAdd}>{ic("plus", 13)}Add product</Button>
        </div>
      </div>
      <p className="faint" style={{ fontSize: "var(--t-sm)", maxWidth: 560, lineHeight: 1.6, marginBottom: 14 }}>
        The products {D.detail.name} feeds. Enable a product and its investigations pull from {D.detail.name}; disable to pause it, or remove it from this integration.
      </p>
      {!added.length ? (
        <div className="empty">
          <div className="empty__icon">{ic("file", 22)}</div>
          <div className="strong">No products added</div>
          <p className="faint" style={{ fontSize: "var(--t-sm)", marginTop: 6 }}>Add a product so {D.detail.name}’s data feeds its investigations.</p>
        </div>
      ) : (
        <div className="ig-pa-list">
          {added.map((p) => {
            const on = cov[p.id] === "enabled";
            return (
              <div key={p.id} className={`ig-pa${on ? "" : " ig-pa--off"}`}>
                <span className="ig-pa__sw" style={{ background: p.color }}>{initials(p.name)}</span>
                <div className="col gap1" style={{ flex: 1, minWidth: 0 }}>
                  <span className="strong" style={{ fontSize: "var(--t-sm)" }}>{p.name}</span>
                  <span className="faint" style={{ fontSize: "var(--t-micro)" }}>
                    {on ? `${D.detail.name} feeds this product` : `Disabled — ${D.detail.name} paused`}
                  </span>
                </div>
                <button className={`ig-toggle${on ? " ig-toggle--on" : ""}`} onClick={() => toggle(p.id)} />
                <Button size="sm" variant="ghost" icon title="Remove" onClick={() => remove(p.id)}>{ic("x", 14)}</Button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function ProductPicker({ slug, coverage, setCoverage, products, setProducts, onClose, toast }: {
  slug: string; coverage: Record<string, Coverage>;
  setCoverage: React.Dispatch<React.SetStateAction<Record<string, Coverage>>>;
  products: Product[]; setProducts: React.Dispatch<React.SetStateAction<Product[]>>;
  onClose: () => void; toast: ReturnType<typeof useToast>;
}) {
  const [q, setQ] = useState("");
  const [draft, setDraft] = useState("");
  const cov = coverage[slug] || {};
  const ql = q.toLowerCase();
  const list = products.filter((p) => !ql || p.name.toLowerCase().includes(ql) || (p.area || "").toLowerCase().includes(ql));

  const add = (id: string) => {
    if (cov[id]) return;
    setCoverage((prev) => ({ ...prev, [slug]: { ...(prev[slug] || {}), [id]: "enabled" } }));
    onClose();
    toast("Product added", { kind: "success" });
  };
  const create = () => {
    if (!draft.trim()) return;
    const np: Product = { id: "p" + (products.length + 1), name: draft.trim(), area: "New", color: "#1863dc" };
    setProducts((prev) => [...prev, np]);
    setCoverage((prev) => ({ ...prev, [slug]: { ...(prev[slug] || {}), [np.id]: "enabled" } }));
    onClose();
    toast("Product created & added", { kind: "success" });
  };

  return (
    <Modal open onClose={onClose} eyebrow="PRODUCTS" title="Add a product">
      <div className="row gap2" style={{ marginBottom: 10 }}>
        <Input className="grow ig-input" placeholder="Create a new product…" value={draft} onChange={(e) => setDraft(e.target.value)} />
        <Button size="sm" variant="accent" disabled={!draft.trim()} onClick={create}>Create</Button>
      </div>
      <div className="search" style={{ marginBottom: 12, position: "relative", display: "flex" }}>
        {ic("search", 14)}
        <Input placeholder="Search your products…" value={q} onChange={(e) => setQ(e.target.value)} />
        {q && <Button variant="ghost" icon size="sm" title="Clear search" onClick={() => setQ("")}>{ic("x", 12)}</Button>}
      </div>
      {list.length === 0 ? (
        <p className="faint" style={{ padding: "10px 2px" }}>No products match “{q}”.</p>
      ) : list.map((p) => {
        const added = !!cov[p.id];
        return (
          <div key={p.id} className="ig-prow" style={added ? { opacity: 0.5 } : undefined} onClick={() => add(p.id)}>
            <span className="ig-pa__sw" style={{ background: p.color }}>{initials(p.name)}</span>
            <div className="col gap1" style={{ flex: 1, minWidth: 0 }}>
              <span className="strong" style={{ fontSize: "var(--t-sm)" }}>{p.name}</span>
              <span className="faint" style={xs}>{p.area || "No area"}</span>
            </div>
            {added
              ? <span className="status" style={xs}>{ic("check", 12)}Added</span>
              : <span className="ig-cta">Add {ic("plus", 12)}</span>}
          </div>
        );
      })}
    </Modal>
  );
}

/* ============================================================================
   CONNECT MODAL
   ============================================================================ */
function ConnectModal({ detail, slug, onClose, onConnected }:
  { detail: IntegrationDetail; slug: string; onClose: () => void; onConnected: () => void; }) {
  const fields: AuthField[] = detail.auth_fields || AUTH_FIELDS.api_key;
  const doc: SetupDoc | undefined = SETUP_DOCS[slug];
  const [vals, setVals] = useState<Record<string, string>>(() => Object.fromEntries(fields.map((f) => [f.key, ""])));
  const [guideOpen, setGuideOpen] = useState(true);
  const anyFilled = Object.values(vals).some((v) => v.trim());

  const submit = (e?: React.FormEvent) => { e?.preventDefault(); if (anyFilled) onConnected(); };

  const footer = (
    <>
      {doc?.setupUrl
        ? <a className="rlink" href={doc.setupUrl} target="_blank" rel="noreferrer" style={{ marginRight: "auto", alignSelf: "center", fontSize: "var(--t-xs)" }}>Open setup page ↗</a>
        : <span style={{ marginRight: "auto" }} />}
      <Button pill onClick={onClose}>Cancel</Button>
      <Button variant="accent" pill disabled={!anyFilled} onClick={() => submit()}>{ic("plug", 13)}Connect</Button>
    </>
  );

  return (
    <Modal open onClose={onClose} eyebrow="CONNECT" title={`Connect ${detail.name}`} footer={footer}>
      <p className="faint" style={{ fontSize: "var(--t-sm)", lineHeight: 1.5, marginBottom: 14 }}>
        {doc?.tagline || `Enter your ${(AUTH_LABEL[detail.auth_type] || "").toLowerCase()} credentials.`} They’re stored on the connection and used to sync.
      </p>

      {doc && (
        <div className="ig-guide">
          <button className="ig-guide__head" onClick={() => setGuideOpen((o) => !o)}>
            <span className={`ig-twirl${guideOpen ? " ig-twirl--open" : ""}`}>{ic("chevRight", 12)}</span>
            How to get these credentials
            {doc.setupUrl && (
              <a href={doc.setupUrl} target="_blank" rel="noreferrer" className="rlink" style={{ marginLeft: "auto" }}
                onClick={(e) => e.stopPropagation()}>Open setup page ↗</a>
            )}
          </button>
          {guideOpen && (
            <>
              <ol className="ig-guide__steps">{(doc.steps || []).map((s, i) => <li key={i}>{s}</li>)}</ol>
              {doc.note && <div className="callout callout--accent" style={{ marginTop: 8 }}>⚠️ {doc.note}</div>}
            </>
          )}
        </div>
      )}

      <form onSubmit={submit} style={{ marginTop: 14 }}>
        {fields.map((fl, i) => (
          <label key={fl.key} className="col gap1" style={{ marginBottom: 12 }}>
            <span className="row gap2" style={{ fontSize: "var(--t-xs)", color: "var(--text-2)" }}>
              {fl.label || fl.key}{fl.secret && <Chip mono>secret</Chip>}
            </span>
            <Input className="ig-input" type={fl.secret ? "password" : "text"} placeholder={fl.placeholder || ""}
              autoComplete="off" autoFocus={i === 0} value={vals[fl.key] || ""}
              onChange={(e) => setVals((v) => ({ ...v, [fl.key]: e.target.value }))} />
            {doc?.fieldHelp?.[fl.key] && <span className="faint" style={xs}>{doc.fieldHelp[fl.key]}</span>}
          </label>
        ))}
      </form>
    </Modal>
  );
}

/* ============================================================================
   CONFIRM DIALOG
   ============================================================================ */
function ConfirmDialog({ kind, name, onClose, onConfirm }:
  { kind: "disconnect" | "purge"; name: string; onClose: () => void; onConfirm: () => void; }) {
  const cfg = kind === "disconnect"
    ? { title: `Disconnect ${name}?`, body: "This removes the connection and its stream selections. Synced data is not deleted — use Purge for that.", label: "Disconnect", danger: false }
    : { title: `Purge ${name} data?`, body: "Deletes all of this integration’s synced records and knowledge-graph data. The connection (and credentials) stays — you can re-sync to pull fresh data.", label: "Purge data", danger: true };
  const footer = (
    <>
      <Button pill onClick={onClose}>Cancel</Button>
      <Button pill variant={cfg.danger ? "danger" : "accent"} onClick={onConfirm}>{cfg.label}</Button>
    </>
  );
  return (
    <Modal open onClose={onClose} eyebrow="CONFIRM" title={cfg.title} footer={footer}>
      <p className="faint" style={{ fontSize: "var(--t-sm)", lineHeight: 1.6 }}>{cfg.body}</p>
    </Modal>
  );
}
