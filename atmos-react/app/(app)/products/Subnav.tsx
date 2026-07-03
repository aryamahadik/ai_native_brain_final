"use client";
/* PRODUCTS SUBNAV — the contextual left rail = FILTERS (health / owner), ported
   from `w.SUBNAV.products` in app/js/views/products.js. Real `.subnav__*` /
   `.subitem` classes (subnavShell + subItem reproduced as JSX). Filter state is
   the URL: ?health=… & owner=… — SHARED with products/page.tsx via
   useSearchParams so the grid and this rail stay in lockstep.

   NOT wired into AppShell here (its SUBNAV registry is intentionally left for a
   later shell change — see the summary). To mount it, register in
   components/shell/AppShell.tsx: SUBNAV.products = <ProductsSubnav/>. */
import { useCallback } from "react";
import { useRouter, useSearchParams, usePathname } from "next/navigation";
import Icon from "@/components/Icon";
import { Avatar } from "@/components/atmos-ui";
import { getProductInfos, type ProductInfo } from "@/lib/data/products";
import { memberName } from "@/lib/data";
import { useEffect, useState } from "react";

export default function ProductsSubnav() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [products, setProducts] = useState<ProductInfo[]>([]);

  useEffect(() => { getProductInfos().then(setProducts); }, []);

  const health = params.get("health") ?? "all";
  const owner = params.get("owner") ?? "all";

  /* Writing a filter routes to the grid (clearing any open detail) and keeps
     the other filter intact — mirrors PT.sel = null on filter change. */
  const setParam = useCallback(
    (key: "health" | "owner", value: string) => {
      const next = new URLSearchParams(params.toString());
      if (value === "all" || (key === "owner" && owner === value)) next.delete(key);
      else next.set(key, value);
      const qs = next.toString();
      router.push(`/products${qs ? `?${qs}` : ""}`);
    },
    [params, owner, router],
  );

  const healthy = products.filter((p) => p.health === "healthy").length;
  const risk = products.length - healthy;
  const owners = products.reduce<string[]>(
    (s, p) => (s.includes(p.ownerId) ? s : s.concat(p.ownerId)),
    [],
  );
  const onGrid = pathname === "/products";

  const Item = ({
    icon, avatar, label, badge, active, onClick,
  }: {
    icon?: string; avatar?: string; label: string; badge: number; active: boolean; onClick: () => void;
  }) => (
    <div
      className={`subitem ${active ? "subitem--active" : ""}`}
      role="button"
      tabIndex={0}
      onClick={onClick}
    >
      <span className="subitem__icon">
        {avatar ? <Avatar name={avatar} size="sm" /> : icon ? <Icon name={icon} size={16} /> : null}
      </span>
      <span className="subitem__main"><span className="subitem__t">{label}</span></span>
      <span className="subitem__badge">{badge}</span>
    </div>
  );

  return (
    <>
      <div className="subnav__head">
        <div className="subnav__title">
          <span className="subnav__sub">CATALOG</span>
          <span className="subnav__t">Products</span>
        </div>
        <button
          className="btn btn--icon btn--ghost btn--sm"
          title="New product"
          onClick={() => router.push("/products?new=1")}
        >
          <Icon name="plus" size={15} />
        </button>
      </div>
      <div className="subnav__body">
        <div className="subnav__group">Health</div>
        <Item icon="grid" label="All products" badge={products.length}
          active={onGrid && health === "all"} onClick={() => setParam("health", "all")} />
        <Item icon="check" label="Healthy" badge={healthy}
          active={onGrid && health === "healthy"} onClick={() => setParam("health", "healthy")} />
        <Item icon="flag" label="At risk" badge={risk}
          active={onGrid && health === "at risk"} onClick={() => setParam("health", "at risk")} />

        <div className="subnav__group">Owners</div>
        {owners.map((o) => (
          <Item
            key={o}
            avatar={memberName(o)}
            label={memberName(o)}
            badge={products.filter((p) => p.ownerId === o).length}
            active={onGrid && owner === o}
            onClick={() => setParam("owner", o)}
          />
        ))}
      </div>
    </>
  );
}
