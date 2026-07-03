"use client";
/* PRODUCTS — portfolio as a TILE GRID (.ptile-grid / .ptile): a static
   motion-graphic art region on top (.ptile__art — placeholder block, MG engine
   NOT ported) + metadata below. Ported from app/js/views/products.js `grid()`.
   Tiles stay SEPARATE cards (never merged into a list — DESIGN-RULES §grids).
   Filters (health / owner) live in the URL and are shared with the Subnav
   (app/(app)/products/Subnav.tsx). Clicking a tile → /products/[id]. New-product
   flow uses the atmos-ui Modal + Select (never a native <select>). */
import { useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Icon from "@/components/Icon";
import { Avatar, Button, Field, Input, Label, Modal, Select, Textarea, useToast } from "@/components/atmos-ui";
import { getMembers, memberName, type Member } from "@/lib/data";
import {
  getProductInfos, getProductStats, fmtSig, HEALTH_OPTIONS,
  type ProductInfo, type ProductStats, type Health,
} from "@/lib/data/products";

export default function ProductsPage() {
  const router = useRouter();
  const params = useSearchParams();
  const toast = useToast();

  const [products, setProducts] = useState<ProductInfo[]>([]);
  const [stats, setStats] = useState<Record<string, ProductStats>>({});
  const [members, setMembers] = useState<Member[]>([]);

  useEffect(() => {
    getProductInfos().then((ps) => {
      setProducts(ps);
      Promise.all(ps.map((p) => getProductStats(p.name).then((s) => [p.id, s] as const))).then(
        (pairs) => setStats(Object.fromEntries(pairs)),
      );
    });
    getMembers().then(setMembers);
  }, []);

  const health = params.get("health") ?? "all";
  const owner = params.get("owner") ?? "all";

  const shown = useMemo(
    () =>
      products.filter((p) => {
        if (health !== "all" && p.health !== health) return false;
        if (owner !== "all" && p.ownerId !== owner) return false;
        return true;
      }),
    [products, health, owner],
  );

  const activeInits = useMemo(
    () => Object.values(stats).reduce((a, s) => a + s.initiatives, 0),
    [stats],
  );

  /* New-product modal — opened via the subnav's ?new=1 or the header button. */
  const [modalOpen, setModalOpen] = useState(false);
  useEffect(() => { if (params.get("new") === "1") setModalOpen(true); }, [params]);

  return (
    <div className="view__pad view__pad--wide">
      <div className="phead">
        <div className="phead__title">
          <div className="eyebrow">CATALOG</div>
          <h1>Products</h1>
          <div className="phead__sub">
            <span className="num">{products.length}</span>
            <span>products</span>
            <span>·</span>
            <span>{activeInits} active initiatives</span>
          </div>
        </div>
        <Button variant="accent" pill onClick={() => setModalOpen(true)}>
          <Icon name="plus" size={14} />New product
        </Button>
      </div>

      {shown.length ? (
        <div className="ptile-grid">
          {shown.map((p) => {
            const st = stats[p.id];
            return (
              <div
                key={p.id}
                className="ptile"
                role="button"
                tabIndex={0}
                onClick={() => router.push(`/products/${p.id}`)}
                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") router.push(`/products/${p.id}`); }}
              >
                {/* MG art region → static placeholder block (same class, no engine) */}
                <div className="ptile__art" data-mg={p.art} />
                <div className="ptile__body">
                  <div className="ptile__top">
                    <div className="col gap1" style={{ minWidth: 0 }}>
                      <span className="ptile__name">{p.name}</span>
                      <span className="ptile__tag">
                        <span className="ent-code">{p.code}</span> · {p.tagline}
                      </span>
                    </div>
                    <span className="status none" style={{ fontSize: "var(--t-xs)", flex: "none" }}>
                      <span className={`dot dot--${p.health === "healthy" ? "success" : "warn"}`} />
                      {p.health}
                    </span>
                  </div>
                  <div className="ptile__foot">
                    <span className="row gap2">
                      <Avatar name={memberName(p.ownerId)} size="sm" />
                      <span className="faint" style={{ fontSize: "var(--t-xs)" }}>
                        {memberName(p.ownerId).split(" ")[0]}
                      </span>
                    </span>
                    <span className="ptile__stats">
                      <b className="strong">{st?.initiatives ?? 0}</b> init ·{" "}
                      <b className="strong">{fmtSig(st?.signals ?? 0)}</b> sig ·{" "}
                      <b className="strong">{(st?.avgConfidence ?? 0).toFixed(2)}</b>
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="empty" style={{ padding: "60px 0", textAlign: "center" }}>
          <div className="faint">No products match this filter.</div>
        </div>
      )}

      <NewProductModal
        open={modalOpen}
        members={members}
        onClose={() => { setModalOpen(false); if (params.get("new")) router.replace("/products"); }}
        onAdd={(name) => {
          setModalOpen(false);
          if (params.get("new")) router.replace("/products");
          toast(`Added product · ${name}`, { kind: "success" });
        }}
      />
    </div>
  );
}

/* NEW PRODUCT — modal with name, non-native owner/health pickers + description
   (products.js newProductModal). Add is optimistic-toast only (no persistence
   layer client-side); wire to a POST /products getter when the backend lands. */
function NewProductModal({
  open, members, onClose, onAdd,
}: {
  open: boolean; members: Member[]; onClose: () => void; onAdd: (name: string) => void;
}) {
  const [name, setName] = useState("");
  const [desc, setDesc] = useState("");
  const [owner, setOwner] = useState("al");
  const [health, setHealth] = useState<Health>("healthy");

  useEffect(() => {
    if (open) { setName(""); setDesc(""); setOwner("al"); setHealth("healthy"); }
  }, [open]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      eyebrow="NEW PRODUCT"
      title="Add a product"
      footer={
        <>
          <Button pill onClick={onClose}>Cancel</Button>
          <Button variant="accent" pill onClick={() => onAdd(name.trim() || "New product")}>
            <Icon name="plus" size={14} />Add product
          </Button>
        </>
      }
    >
      <div className="col gap4">
        <Field>
          <Label>Product name</Label>
          <Input placeholder="e.g. Subscriptions" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <div className="row gap3">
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
        <Field>
          <Label>Description</Label>
          <Textarea rows={2} placeholder="What this product covers" value={desc} onChange={(e) => setDesc(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}
