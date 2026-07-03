"use client";
/* PRODUCT DETAIL — ported from app/js/views/products.js `detail()`.
   Two tabs: Overview (hero + KPIs + initiatives table) and Settings (a feature
   nav → General / Signal sources / Members / Danger). All static surfaces use
   real atmosphor classes; interactive bits (pickers, delete modal, toasts) go
   through atmos-ui. The id comes from the route via useParams.

   WORKFLOWS MOVED: typed workflows used to live in this product-settings nav.
   They now live in the MAIN Settings section (Settings → Workflows) as a real
   stage-ladder editor. General shows a one-line pointer that links there. */
import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Icon from "@/components/Icon";
import {
  Avatar, BrandLogo, Button, Field, Input, Label, Ladder, Modal, Select, Textarea, useToast,
} from "@/components/atmos-ui";
import { getMembers, memberName, type Member } from "@/lib/data";
import {
  getProductInfo, getProductInitiatives, getProductStats, getProductMembers,
  getSignalSources, fmtSig, HEALTH_OPTIONS,
  type ProductInfo, type ProductInitiative, type ProductStats, type SignalSource, type Health,
} from "@/lib/data/products";

type Tab = "overview" | "settings";
/* Workflows moved to the MAIN Settings section — see Settings → Workflows.
   This product-settings nav keeps General / Sources / Members / Danger. */
type SetPane = "general" | "sources" | "members" | "danger";

export default function ProductDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();

  const [product, setProduct] = useState<ProductInfo | null>(null);
  const [tab, setTab] = useState<Tab>("overview");
  const [setPane, setSetPane] = useState<SetPane>("general");
  const [prodMembers, setProdMembers] = useState<Member[]>([]);

  useEffect(() => {
    getProductInfo(id).then((p) => setProduct(p ?? null));
  }, [id]);

  useEffect(() => {
    if (product) getProductMembers(product).then(setProdMembers);
  }, [product]);

  if (!product) {
    return (
      <div className="view__pad view__pad--wide">
        <div className="empty" style={{ padding: "60px 0", textAlign: "center" }}>
          <div className="faint">Product not found.</div>
        </div>
      </div>
    );
  }

  return (
    <div className="view__pad view__pad--wide">
      <button
        className="btn btn--sm btn--ghost"
        style={{ marginBottom: 14, paddingLeft: 6 }}
        onClick={() => router.push("/products")}
      >
        <Icon name="chevLeft" size={14} />All products
      </button>

      <div className="phead">
        <div className="phead__title">
          <div className="eyebrow">PRODUCT · {product.code}</div>
          <h1>{product.name}</h1>
          <div className="phead__sub">
            <span className="status">
              <span className={`dot dot--${product.health === "healthy" ? "success" : "warn"}`} />
              {product.health}
            </span>
            <span>·</span>
            <span className="row gap2">
              <Avatar name={memberName(product.ownerId)} size="sm" />
              owner {memberName(product.ownerId)}
            </span>
          </div>
          {product.description && (
            <p className="faint" style={{ fontSize: "var(--t-sm)", marginTop: 8, maxWidth: 560 }}>
              {product.description}
            </p>
          )}
        </div>
        <div className="row gap2">
          <Button variant="accent" pill onClick={() => router.push("/initiatives")}>
            <Icon name="plus" size={14} />New initiative
          </Button>
        </div>
      </div>

      <div className="tabs ptabs">
        <button
          className={`tab${tab === "overview" ? " tab--active" : ""}`}
          onClick={() => setTab("overview")}
        >
          Overview
        </button>
        <button
          className={`tab${tab === "settings" ? " tab--active" : ""}`}
          onClick={() => setTab("settings")}
        >
          <Icon name="settings" size={13} />Settings
        </button>
      </div>

      <div>
        {tab === "overview" ? (
          <Overview product={product} />
        ) : (
          <Settings
            product={product}
            members={prodMembers}
            pane={setPane}
            onPane={setSetPane}
            onSaved={(p) => setProduct(p)}
          />
        )}
      </div>
    </div>
  );
}

/* ------------------------------- OVERVIEW -------------------------------- */
function Overview({ product }: { product: ProductInfo }) {
  const router = useRouter();
  const [inits, setInits] = useState<ProductInitiative[]>([]);
  const [stats, setStats] = useState<ProductStats | null>(null);

  useEffect(() => {
    getProductInitiatives(product.name).then(setInits);
    getProductStats(product.name).then(setStats);
  }, [product.name]);

  const pad2 = (n: number) => String(n).padStart(2, "0");

  return (
    <>
      <div className="pdetail-hero">
        <div className="ptile__art ptile__art--banner" data-mg={product.art} />
      </div>

      <div className="kpis" style={{ margin: "18px 0" }}>
        <div className="kpi">
          <span className="kpi__l">Active initiatives</span>
          <span className="kpi__v">{pad2(stats?.initiatives ?? 0)}</span>
        </div>
        <div className="kpi">
          <span className="kpi__l">Captured signals</span>
          <span className="kpi__v kpi__v--accent">{fmtSig(stats?.signals ?? 0)}</span>
        </div>
        <div className="kpi">
          <span className="kpi__l">Avg confidence</span>
          <span className="kpi__v">{(stats?.avgConfidence ?? 0).toFixed(2)}</span>
        </div>
        <div className="kpi">
          <span className="kpi__l">Decision-ready</span>
          <span className="kpi__v">{pad2(stats?.ready ?? 0)}</span>
        </div>
      </div>

      <div className="block">
        <div className="block__head">
          <h3 style={{ fontSize: "var(--t-subtitle)" }}>Initiatives</h3>
          <span className="tab__count">{inits.length}</span>
        </div>
        {inits.length ? (
          <div className="ini-box">
            <table className="ini-tbl">
              <tbody>
                {inits.map((it) => (
                  <tr key={it.id} style={{ cursor: "pointer" }} onClick={() => router.push(`/initiatives/${it.id}`)}>
                    <td>
                      <div className="ini-name">
                        <span className="ini-name__t">{it.name}</span>
                        <span className="ini-name__m">
                          <span className={`dot dot--${it.type === "Problem" ? "danger" : "info"}`} />
                          {it.type} · {it.stage}
                        </span>
                      </div>
                    </td>
                    <td style={{ width: 110 }}>
                      <Ladder done={it.stageIdx} total={5} current />
                    </td>
                    <td className="td-right" style={{ width: 84 }}>
                      <span
                        className={`ini-conf__n ${it.confidence >= 0.7 ? "ini-conf__n--ready" : it.confidence < 0.5 ? "ini-conf__n--low" : ""}`}
                      >
                        {it.confidence.toFixed(2)}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="empty" style={{ padding: 32 }}>
            <p>No active initiatives for this product yet.</p>
          </div>
        )}
      </div>
    </>
  );
}

/* ------------------------------- SETTINGS -------------------------------- */
function Settings({
  product, members, pane, onPane, onSaved,
}: {
  product: ProductInfo; members: Member[]; pane: SetPane;
  onPane: (p: SetPane) => void; onSaved: (p: ProductInfo) => void;
}) {
  const FEATURES: { key: SetPane; icon: string; label: string; badge?: number; danger?: boolean }[] = [
    { key: "general", icon: "settings", label: "General" },
    { key: "sources", icon: "plug", label: "Signal sources" },
    { key: "members", icon: "team", label: "Members", badge: members.length },
    { key: "danger", icon: "flag", label: "Danger zone", danger: true },
  ];

  return (
    <div className="psettings">
      <nav className="pset-nav">
        <div className="pset-nav__group">Product settings</div>
        {FEATURES.map((f) => (
          <button
            key={f.key}
            className={`pset-item${pane === f.key ? " pset-item--active" : ""}${f.danger ? " pset-item--danger" : ""}`}
            onClick={() => onPane(f.key)}
          >
            <Icon name={f.icon} size={16} />
            <span className="pset-item__t">{f.label}</span>
            {f.badge != null && <span className="pset-item__badge">{f.badge}</span>}
          </button>
        ))}
      </nav>
      <div className="pset-main">
        {pane === "general" && <SetGeneral product={product} onSaved={onSaved} />}
        {pane === "sources" && <SetSources />}
        {pane === "members" && <SetMembers members={members} ownerId={product.ownerId} />}
        {pane === "danger" && <SetDanger product={product} />}
      </div>
    </div>
  );
}

function SetHead({ title, desc }: { title: string; desc?: string }) {
  return (
    <div className="pset-head">
      <h2>{title}</h2>
      {desc && (
        <p className="faint" style={{ fontSize: "var(--t-sm)", marginTop: 4, maxWidth: 580, lineHeight: 1.5 }}>
          {desc}
        </p>
      )}
    </div>
  );
}

function SetGeneral({ product, onSaved }: { product: ProductInfo; onSaved: (p: ProductInfo) => void }) {
  const toast = useToast();
  const router = useRouter();
  const [members, setMembers] = useState<Member[]>([]);
  const [name, setName] = useState(product.name);
  const [owner, setOwner] = useState(product.ownerId);
  const [health, setHealth] = useState<Health>(product.health);
  const [desc, setDesc] = useState(product.description ?? "");

  useEffect(() => { getMembers().then(setMembers); }, []);
  useEffect(() => {
    setName(product.name); setOwner(product.ownerId); setHealth(product.health);
    setDesc(product.description ?? "");
  }, [product]);

  const save = () => {
    const next: ProductInfo = { ...product, name: name.trim() || product.name, ownerId: owner, health, description: desc.trim() || undefined };
    onSaved(next);
    toast(`Saved · ${next.name}`, { kind: "success" });
  };

  return (
    <>
      <SetHead title="General" desc="Identity and ownership for this product. Renaming it updates every linked initiative." />
      <div className="set-sec">
        <div className="set-sec__head">
          <h3 style={{ fontSize: "var(--t-subtitle)" }}>Details</h3>
        </div>
        <Field>
          <Label>Product name</Label>
          <Input value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <div className="row gap3" style={{ marginTop: 12 }}>
          <Field className="grow">
            <Label>Owner</Label>
            <Select
              value={owner} onChange={setOwner} placeholder="Owner"
              options={members.map((m) => ({ value: m.id, label: m.name, avatar: m.name, sub: m.role }))}
            />
          </Field>
          <Field className="grow">
            <Label>Health</Label>
            <Select
              value={health} onChange={(v) => setHealth(v as Health)}
              options={HEALTH_OPTIONS.map((h) => ({ value: h.value, label: h.label, dot: h.dot }))}
            />
          </Field>
        </div>
        <div className="field" style={{ marginTop: 12 }}>
          <Label>Description</Label>
          <Textarea rows={3} placeholder="What this product covers" value={desc} onChange={(e) => setDesc(e.target.value)} />
        </div>
        <div className="row between" style={{ marginTop: 16, alignItems: "center" }}>
          <span className="faint mono" style={{ fontSize: "var(--t-xs)" }}>{product.code}</span>
          <Button variant="accent" pill onClick={save}>
            <Icon name="check" size={14} />Save changes
          </Button>
        </div>
      </div>

      {/* Workflows moved out of product settings into the MAIN Settings section. */}
      <div className="set-row" style={{ marginTop: 14 }}>
        <div className="row gap3" style={{ minWidth: 0 }}>
          <span className="pset-item__badge" style={{ flex: "none" }}><Icon name="layers" size={14} /></span>
          <span className="faint" style={{ fontSize: "var(--t-sm)" }}>
            Typed workflows now live in Settings → Workflows.
          </span>
        </div>
        <Button size="sm" onClick={() => router.push("/settings?section=workflows")}>
          Open Workflows<Icon name="arrowR" size={13} />
        </Button>
      </div>
    </>
  );
}

function SetSources() {
  const router = useRouter();
  const [sources, setSources] = useState<SignalSource[]>([]);
  useEffect(() => { getSignalSources().then(setSources); }, []);

  return (
    <>
      <SetHead
        title="Signal sources"
        desc="Connected systems feeding signals into this product. Weights reflect each source’s share of captured signal."
      />
      <div className="set-sec">
        <div className="set-sec__head">
          <h3 style={{ fontSize: "var(--t-subtitle)" }}>Connected</h3>
        </div>
        {sources.map((s, i) => (
          <div className="set-row" key={s.name}>
            <div className="row gap3" style={{ minWidth: 0 }}>
              <span style={{ flex: "none" }}><BrandLogo name={s.name} size={20} /></span>
              <div className="col gap1" style={{ minWidth: 0 }}>
                <span className="strong" style={{ fontSize: "var(--t-sm)" }}>{s.name}</span>
                <span className="faint" style={{ fontSize: "var(--t-xs)" }}>{s.note}</span>
              </div>
            </div>
            <div className="row gap3" style={{ alignItems: "center", flex: "none" }}>
              <div className="bar" style={{ width: 120 }}>
                <div
                  className="bar__fill"
                  style={{ width: `${s.weight}%`, background: i === 0 ? "var(--accent)" : "var(--text-3)" }}
                />
              </div>
              <span className="mono faint" style={{ fontSize: "var(--t-xs)", width: 34, textAlign: "right" }}>
                {s.weight}%
              </span>
            </div>
          </div>
        ))}
        <div style={{ marginTop: 14 }}>
          <Button pill onClick={() => router.push("/integrations")}>
            <Icon name="plus" size={14} />Connect source
          </Button>
        </div>
      </div>
    </>
  );
}

function SetMembers({ members, ownerId }: { members: Member[]; ownerId: string }) {
  const router = useRouter();
  return (
    <>
      <SetHead title="Members" desc="People with access to this product, drawn from its owner and initiative leads." />
      <div className="set-sec">
        <div className="set-sec__head">
          <h3 style={{ fontSize: "var(--t-subtitle)" }}>Team</h3>
        </div>
        {members.map((m) => (
          <div className="set-row" key={m.id}>
            <div className="row gap3" style={{ minWidth: 0 }}>
              <Avatar name={m.name} size="sm" />
              <div className="col gap1" style={{ minWidth: 0 }}>
                <span className="strong" style={{ fontSize: "var(--t-sm)" }}>{m.name}</span>
                <span className="faint" style={{ fontSize: "var(--t-xs)" }}>{m.title || m.role}</span>
              </div>
            </div>
            <span className="chip">{m.id === ownerId ? "Owner" : m.perm || "Member"}</span>
          </div>
        ))}
        <div style={{ marginTop: 14 }}>
          <Button pill onClick={() => router.push("/team")}>
            <Icon name="plus" size={14} />Add member
          </Button>
        </div>
      </div>
    </>
  );
}

function SetDanger({ product }: { product: ProductInfo }) {
  const router = useRouter();
  const toast = useToast();
  const [confirm, setConfirm] = useState(false);

  return (
    <>
      <SetHead title="Danger zone" desc="Irreversible actions for this product." />
      <div className="card card--danger card--pad">
        <div className="row between" style={{ alignItems: "center", gap: 16 }}>
          <div className="col gap1" style={{ minWidth: 0 }}>
            <span className="strong" style={{ color: "var(--danger)" }}>Delete product</span>
            <span className="faint" style={{ fontSize: "var(--t-xs)" }}>
              Removes {product.name} from the catalog. Linked initiatives are unlinked. This can’t be undone.
            </span>
          </div>
          <Button variant="danger" pill style={{ flex: "none" }} onClick={() => setConfirm(true)}>
            <Icon name="trash" size={14} />Delete product
          </Button>
        </div>
      </div>

      <Modal
        open={confirm}
        onClose={() => setConfirm(false)}
        eyebrow="DELETE PRODUCT"
        title={`Delete ${product.name}?`}
        footer={
          <>
            <Button pill onClick={() => setConfirm(false)}>Cancel</Button>
            <Button
              variant="danger" pill
              onClick={() => {
                setConfirm(false);
                toast(`Deleted product · ${product.name}`, { kind: "danger" });
                router.push("/products");
              }}
            >
              <Icon name="trash" size={14} />Delete product
            </Button>
          </>
        }
      >
        <p className="faint" style={{ fontSize: "var(--t-sm)" }}>
          This removes the product from the catalog. Its active initiatives will be unlinked from a product.
          This can’t be undone.
        </p>
      </Modal>
    </>
  );
}
