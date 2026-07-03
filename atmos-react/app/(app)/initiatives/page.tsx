"use client";
/* INITIATIVES — the flagship workspace, list view.
   Faithful port of the list half of app/js/views/initiatives.js: a flat .ini-tbl
   table (default) + Kanban + graph-empty, a filter bar of custom Select dropdowns
   (never native <select>), active-filter chips, and a "New initiative" modal.
   The contextual rail is a separate <Subnav/> — see summary for its path. */
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Icon from "@/components/Icon";
import {
  Avatar, AvatarStack, Button, Chip, Field, Input, Label, Menu, Modal,
  Select, Switch, Textarea, useToast, type MenuItem,
} from "@/components/atmos-ui";
import { STAGES, STAGE_DOT, getMembers, getProducts, memberName, type Member, type Product } from "@/lib/data";
import { getInitiativeRows, iniCode, type IniRow, type Impact, type IniType } from "@/lib/data/initiatives";

type View = "table" | "kanban" | "graph";

/* ---------------------------------------------------------------- helpers --- */
const confCls = (c: number) => (c >= 0.7 ? "ini-conf__n--ready" : c < 0.5 ? "ini-conf__n--low" : "");

/* deterministic product token color (mirrors UI.avColor) */
const AV_COLORS = ["#d0673f", "#3f7fd0", "#2f9e63", "#9a5cb8", "#c1435a", "#cf8f2b", "#0e9488", "#7c5cff"];
const avColor = (name: string) => { let n = 0; for (let i = 0; i < (name || "?").length; i++) n += name.charCodeAt(i); return AV_COLORS[n % AV_COLORS.length]; };

/* impact rendered as 3 signal bars — magnitude at a glance */
function ImpactGlyph({ level }: { level: Impact }) {
  const on = level === "High" ? 3 : level === "Medium" ? 2 : 1;
  return (
    <span className={`ms__bars ms__bars--${level.toLowerCase()}`}>
      {[1, 2, 3].map((i) => <i key={i} className={i <= on ? "on" : undefined} />)}
    </span>
  );
}

function MetaLine({ it }: { it: IniRow }) {
  return (
    <>
      <span>{it.type}</span><span>·</span><span>{it.category}</span><span>·</span><span>{it.product}</span>
    </>
  );
}

function Team({ it }: { it: IniRow }) {
  return (
    <AvatarStack>
      <Avatar name={memberName(it.owner)} size="sm" />
      {it.assignee && <Avatar name={memberName(it.assignee)} size="sm" />}
    </AvatarStack>
  );
}

/* ---------------------------------------------------------------- Page ------ */
export default function InitiativesPage() {
  const router = useRouter();
  const params = useSearchParams();
  const toast = useToast();
  const [rows, setRows] = useState<IniRow[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [products, setProducts] = useState<Product[]>([]);

  const [view, setView] = useState<View>("table");
  const [q, setQ] = useState("");
  const [product, setProduct] = useState("");
  const [stage, setStage] = useState("");
  const [owner, setOwner] = useState("");
  const [type, setType] = useState("");
  const [hasVal, setHasVal] = useState(false);
  const [archived, setArchived] = useState(false);

  const [rowMenu, setRowMenu] = useState<{ el: HTMLElement; id: string } | null>(null);
  const [modalOpen, setModalOpen] = useState(false);

  useEffect(() => {
    getInitiativeRows().then(setRows);
    getMembers().then(setMembers);
    getProducts().then(setProducts);
  }, []);

  /* honour the contextual <Subnav/> presets shared via the URL (?view=&stage=). */
  useEffect(() => {
    const v = params.get("view");
    setOwner(v === "mine" ? "al" : "");
    setHasVal(false);
    setArchived(v === "archived");
    setStage(params.get("stage") || "");
  }, [params]);

  const all = rows;
  const active = all.filter((i) => !i.archived);
  const staleN = active.filter((i) => i.stale).length;
  const archN = all.filter((i) => i.archived).length;

  const filtered = useMemo(() => rows.filter((it) => {
    if (!archived && it.archived) return false;
    if (archived && !it.archived) return false;
    if (q && it.name.toLowerCase().indexOf(q.toLowerCase()) < 0) return false;
    if (product && it.product !== product) return false;
    if (stage && it.stage !== stage) return false;
    if (owner && it.owner !== owner) return false;
    if (type && it.type !== type) return false;
    if (hasVal && it.conf < 0.5) return false;
    return true;
  }), [rows, archived, q, product, stage, owner, type, hasVal]);

  const clearAll = () => { setQ(""); setProduct(""); setStage(""); setOwner(""); setType(""); setHasVal(false); };
  const open = (id: string) => router.push(`/initiatives/${id}`);

  /* active-filter chips */
  const chips: [string, string, () => void][] = [];
  if (product) chips.push(["product", product.toUpperCase(), () => setProduct("")]);
  if (stage) chips.push(["stage", stage.toUpperCase(), () => setStage("")]);
  if (type) chips.push(["type", type.toUpperCase(), () => setType("")]);
  if (owner) chips.push(["owner", memberName(owner).toUpperCase(), () => setOwner("")]);
  if (hasVal) chips.push(["hasVal", "HAS VALIDATION", () => setHasVal(false)]);

  const rowMenuItems: MenuItem[] = rowMenu ? (() => {
    const it = rows.find((r) => r.id === rowMenu.id)!;
    return [
      { label: "Open", icon: "eye", onClick: () => open(rowMenu.id) },
      { label: "Open source investigation", icon: "spark", onClick: () => { router.push("/chat"); toast("Opening the source investigation in Chat", { kind: "accent" }); } },
      { label: "Advance phase", icon: "arrowR", onClick: () => toast("Advanced phase") },
      { label: "Reassign", icon: "team", onClick: () => toast("Reassign " + it.name) },
      { label: "", sep: true },
      { label: it.archived ? "Restore" : "Archive", icon: "archive", onClick: () => toast((it.archived ? "Restored" : "Archived") + " · " + it.name) },
      { label: "Delete", icon: "trash", danger: true, onClick: () => toast("Deleted " + it.name) },
    ];
  })() : [];

  return (
    <div className="view__pad view__pad--wide fade-in" style={{ paddingBottom: 0 }}>
      <div className="phead">
        <div className="phead__title">
          <div className="eyebrow">PRODUCT OPERATIONS</div>
          <h1>Initiatives</h1>
          <div className="phead__sub">
            <span className="num">{active.length}</span><span>active</span>
            {staleN > 0 && <><span>·</span><span className="dot dot--warn" /><span>{staleN} stale</span></>}
            <span>·</span><span>{archN} archived</span>
          </div>
        </div>
        <div className="row gap2">
          <div className="seg seg--box">
            {(["table", "kanban", "graph"] as View[]).map((v) => (
              <button key={v} className={`seg__item ${view === v ? "seg__item--active" : ""}`} onClick={() => setView(v)}>
                {v[0].toUpperCase() + v.slice(1)}
              </button>
            ))}
          </div>
          <Button onClick={() => toast("Exported " + filtered.length + " initiatives to CSV")}><Icon name="upload" size={14} />Export</Button>
          <Button variant="accent" pill onClick={() => setModalOpen(true)}><Icon name="plus" size={14} />New initiative</Button>
        </div>
      </div>

      <div className="filterbar">
        <div className="search grow" style={{ maxWidth: 280 }}>
          <Icon name="search" size={14} />
          <input className="input" placeholder="Search initiatives…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <Select value={product} onChange={setProduct} placeholder="All products"
          options={[{ value: "", label: "All products" }, ...products.map((p) => ({ value: p.name, label: p.name }))]} />
        <Select value={stage} onChange={setStage} placeholder="All stages"
          options={[{ value: "", label: "All stages" }, ...STAGES.map((s) => ({ value: s, label: s }))]} />
        <Select value={owner} onChange={setOwner} placeholder="All owners"
          options={[{ value: "", label: "All owners" }, ...members.map((m) => ({ value: m.id, label: m.name, avatar: m.name, sub: m.role }))]} />
        <Select value={type} onChange={setType} placeholder="All types"
          options={[{ value: "", label: "All types" }, { value: "Problem", label: "Problem", dot: "var(--danger)" }, { value: "Opportunity", label: "Opportunity", dot: "var(--success)" }]} />
        <div className="row gap2" style={{ marginLeft: 4 }}>
          <Switch checked={hasVal} onChange={setHasVal} />
          <span className="faint" style={{ fontSize: "var(--t-xs)" }}>Has validation</span>
        </div>
        <Button size="sm" variant="ghost" style={{ marginLeft: "auto" }} onClick={() => setArchived(!archived)}>
          <Icon name="archive" size={14} />{archived ? "Active" : `Archived (${archN})`}
        </Button>
      </div>

      <div className="activefilters">
        {chips.map(([k, label, rm]) => (
          <Chip key={k} accent mono onRemove={rm}>{label}</Chip>
        ))}
        {chips.length > 0 && <Button size="sm" variant="ghost" onClick={clearAll}>Clear all</Button>}
      </div>

      <div>
        {filtered.length === 0 ? (
          <div className="empty">
            <div className="empty__icon"><Icon name="star" size={22} /></div>
            <h3 style={{ fontSize: 16 }}>Nothing matches these filters</h3>
            <p>Adjust or clear the filters to see initiatives.</p>
            <Button pill onClick={clearAll}>Clear filters</Button>
          </div>
        ) : view === "table" ? (
          <table className="ini-tbl">
            <thead>
              <tr>
                <th style={{ width: "34%" }}>Initiative</th><th>Phase</th>
                <th className="td-right">Signals</th><th>Confidence</th><th>Team</th><th>Updated</th><th />
              </tr>
            </thead>
            <tbody>
              {filtered.map((it) => (
                <tr key={it.id} onClick={(e) => { if ((e.target as HTMLElement).closest("[data-rowmenu]")) return; open(it.id); }}>
                  <td>
                    <div className="ini-name">
                      <span className="ini-name__t">{it.name}</span>
                      <span className="ini-name__m">
                        <span className="ent-code">{iniCode(it.id)}</span>
                        {it.type === "Problem" ? <span className="dot dot--danger" /> : <span className="dot dot--info" />}
                        <MetaLine it={it} />
                        {it.stale && <span className="dot dot--warn" title="Stale" />}
                      </span>
                    </div>
                  </td>
                  <td>
                    <div className="col gap1">
                      <Ladder idx={it.stageIdx} />
                      <span className="label" style={{ letterSpacing: ".08em" }}>{it.stage}</span>
                    </div>
                  </td>
                  <td className="td-right td-num muted">{it.signals}</td>
                  <td>
                    <div className="ini-conf">
                      <span className={`ini-conf__n ${confCls(it.conf)}`}>{it.conf.toFixed(2)}</span>
                      <span className="bar ini-conf__bar"><span className="bar__fill" style={{ width: `${it.conf * 100}%` }} /></span>
                    </div>
                  </td>
                  <td><Team it={it} /></td>
                  <td className="mono faint" style={{ fontSize: "var(--t-xs)" }}>{it.updated}{it.updated === "now" ? "" : " ago"}</td>
                  <td className="td-right">
                    <button className="btn btn--icon btn--ghost btn--sm rowmenu" data-rowmenu
                      onClick={(e) => { e.stopPropagation(); setRowMenu({ el: e.currentTarget, id: it.id }); }}>
                      <Icon name="dots" size={15} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : view === "kanban" ? (
          <div className="kanban">
            {STAGES.map((st) => {
              const items = filtered.filter((i) => i.stage === st);
              return (
                <div key={st} className="kcol">
                  <div className="kcol__head">
                    <span className="kcol__dot" style={{ background: STAGE_DOT[st] }} />
                    <span className="kcol__name">{st}</span>
                    <span className="kcol__n">{items.length}</span>
                  </div>
                  {items.map((it) => (
                    <div key={it.id} className="kcard" onClick={() => open(it.id)}>
                      <div className="row between gap2">
                        <span className="ini-name__m">
                          {it.type === "Problem" ? <span className="dot dot--danger" /> : <span className="dot dot--info" />}{it.type}
                        </span>
                        <span className={`ini-conf__n ${confCls(it.conf)}`} style={{ fontSize: 13 }}>{it.conf.toFixed(2)}</span>
                      </div>
                      <div className="kcard__t">{it.name}</div>
                      <div className="kcard__foot">
                        <span className="ini-name__m"><span className="ent-code">{iniCode(it.id)}</span> · {it.product}</span>
                        <Team it={it} />
                      </div>
                    </div>
                  ))}
                  <Button size="sm" variant="ghost" style={{ justifyContent: "flex-start", width: "100%", color: "var(--text-3)" }} onClick={() => setModalOpen(true)}>
                    <Icon name="plus" size={14} />Add
                  </Button>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="empty" style={{ padding: "80px 24px" }}>
            <div className="empty__icon"><Icon name="node" size={22} /></div>
            <h3 style={{ fontSize: 16 }}>Initiative graph</h3>
            <p style={{ maxWidth: 420 }}>Relationships across initiatives, signals and entities render here. Open an initiative and visit <b className="strong">Validate</b> to see the live signal graph.</p>
            <Button pill onClick={() => setView("table")}>Back to table</Button>
          </div>
        )}
      </div>

      <Menu anchorEl={rowMenu?.el ?? null} open={!!rowMenu} onClose={() => setRowMenu(null)} items={rowMenuItems} />
      <NewInitiativeModal open={modalOpen} onClose={() => setModalOpen(false)} members={members} products={products}
        onCreate={(name) => { setModalOpen(false); toast("Created · " + name, { kind: "success" }); }} />
    </div>
  );
}

/* -------- Ladder (5-segment stage ladder, current highlighted) -------- */
function Ladder({ idx }: { idx: number }) {
  return (
    <span className="au-ladder">
      {Array.from({ length: 5 }, (_, i) => (
        <span key={i} className={`au-ladder__seg${i < idx ? " is-done" : ""}${i === idx ? " is-done is-current" : ""}`} />
      ))}
    </span>
  );
}

/* -------- New initiative modal — every picker is a Select (never native) -------- */
function NewInitiativeModal({ open, onClose, members, products, onCreate }:
  { open: boolean; onClose: () => void; members: Member[]; products: Product[]; onCreate: (name: string) => void; }) {
  const [name, setName] = useState("");
  const [type, setType] = useState<IniType>("Problem");
  const [product, setProduct] = useState(products[0]?.name ?? "");
  const [impact, setImpact] = useState<Impact>("High");
  const [ownerId, setOwnerId] = useState(members[0]?.id ?? "al");
  const [problem, setProblem] = useState("");
  const nameRef = useRef(name); nameRef.current = name;

  useEffect(() => { if (open) { setName(""); setType("Problem"); setProduct(products[0]?.name ?? ""); setImpact("High"); setOwnerId(members[0]?.id ?? "al"); setProblem(""); } }, [open, products, members]);

  return (
    <Modal open={open} onClose={onClose} eyebrow="NEW INITIATIVE" title="Frame the problem"
      footer={
        <>
          <Button pill onClick={onClose}>Cancel</Button>
          <Button variant="accent" pill onClick={() => onCreate(name.trim() || "Untitled initiative")}>
            <Icon name="plus" size={14} />Create initiative
          </Button>
        </>
      }>
      <div className="col gap4">
        <Field><Label>Name</Label><Input placeholder="e.g. Checkout abandons on slow networks" value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <div className="row gap3">
          <Field className="grow"><Label>Type</Label>
            <Select value={type} onChange={(v) => setType(v as IniType)}
              options={[{ value: "Problem", label: "Problem", dot: "var(--danger)" }, { value: "Opportunity", label: "Opportunity", dot: "var(--success)" }]} />
          </Field>
          <Field className="grow"><Label>Product</Label>
            <Select value={product} onChange={setProduct} options={products.map((p) => ({ value: p.name, label: p.name }))} />
          </Field>
        </div>
        <div className="row gap3">
          <Field className="grow"><Label>Impact</Label>
            <Select value={impact} onChange={(v) => setImpact(v as Impact)}
              options={[{ value: "High", label: "High", dot: "var(--danger)" }, { value: "Medium", label: "Medium", dot: "var(--warn)" }, { value: "Low", label: "Low", dot: "var(--text-3)" }]} />
          </Field>
          <Field className="grow"><Label>Owner</Label>
            <Select value={ownerId} onChange={setOwnerId} options={members.map((m) => ({ value: m.id, label: m.name, avatar: m.name, sub: m.role }))} />
          </Field>
        </div>
        <Field><Label>Working problem statement</Label>
          <Textarea rows={3} placeholder="What signal made you open this? The AI will refine it in Identify." value={problem} onChange={(e) => setProblem(e.target.value)} />
        </Field>
        <div className="card card--frame" style={{ padding: "11px 13px" }}>
          <div className="row gap2">
            <span className="thinking"><i /><i /><i /></span>
            <span className="faint" style={{ fontSize: "var(--t-xs)" }}>On submit, Identify will cluster related signals and draft an AI problem statement.</span>
          </div>
        </div>
      </div>
    </Modal>
  );
}
