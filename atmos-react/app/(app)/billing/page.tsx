"use client";
/* ============================================================================
   Billing — one calm, sectioned full-width page (NO subnav). Faithful port of
   app/js/views/billing.js: a HERO plan card (gradient head + included-specs
   strip), usage & capacity, an estimated-invoice box, and payment/details.
   Static markup = real atmosphor classes; every popup/toggle = atmos-ui / real
   .seg controls. Data comes from lib/data/billing.
   ============================================================================ */
import React, { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import {
  Modal, Button, Input, Field, Label, Avatar, useToast,
} from "@/components/atmos-ui";
import AppIcon from "@/components/Icon";
import {
  getBillingAccount, getTiers, getSeatTypes,
  type Tier, type SeatType, type SeatKind, type Seat,
  type BillingAccount, type SignalLimit, type StorageLimit, type Invoice,
} from "@/lib/data/billing";

/* -------- icon() parity helper -------------------------------------------------
   The reference uses icon('clock'|'bolt'|'upload'|'mail'|…). The shared Icon.tsx
   is missing a few of those glyphs and must not be edited, so the exact SVG paths
   from app/js/icons.js are inlined here for the ones it lacks; everything else
   defers to the shared component. Same 24-viewBox / 1.6-stroke wrapper. */
const LOCAL_PATHS: Record<string, ReactNode> = {
  clock: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>,
  bolt: <path d="M13 3 5 13h6l-1 8 8-10h-6z" />,
  upload: <><path d="M12 16V5M8 9l4-4 4 4" /><path d="M5 19h14" /></>,
  mail: <><rect x="3.5" y="5.5" width="17" height="13" rx="2" /><path d="M4 7l8 6 8-6" /></>,
};
function Ic({ name, size = 16, style }: { name: string; size?: number; style?: CSSProperties }) {
  if (LOCAL_PATHS[name]) {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
        strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" style={{ flex: "none", ...style }} aria-hidden>
        {LOCAL_PATHS[name]}
      </svg>
    );
  }
  return <AppIcon name={name} size={size} style={style} />;
}

/* -------- money helpers (ported verbatim) ---------------------------------- */
const money = (n: number) => "$" + Math.round(n).toLocaleString("en-US");

/* ============================================================================ */
export default function BillingPage() {
  const toast = useToast();
  const [tiers, setTiers] = useState<Tier[] | null>(null);
  const [seatTypes, setSeatTypes] = useState<SeatType[] | null>(null);
  const [acct, setAcct] = useState<BillingAccount | null>(null);

  /* mutable session state (mirrors the reference module vars) */
  const [current, setCurrent] = useState("growth");
  const [scheduled, setScheduled] = useState<{ key: string; date: string } | null>(null);
  const [period, setPeriod] = useState<"monthly" | "annual">("monthly");
  const [limits, setLimits] = useState<{ signals: SignalLimit; storage: StorageLimit }>(
    { signals: { payg: true, cap: null }, storage: { mode: "payg", alert: null } });
  const [seats, setSeats] = useState<Seat[]>([]);
  const [usage, setUsage] = useState({ seats: 6, signals: 108, storage: 462 });
  const [topup, setTopup] = useState({ signals: 0, storage: 0 });
  const [topupCost, setTopupCost] = useState({ signals: 0, storage: 0 });
  const [view, setView] = useState<"main" | "invoices">("main");

  /* open-modal switch */
  type ModalKind = "compare" | "signals" | "storage" | "seats" | "payment" | "details" | null;
  const [modal, setModal] = useState<ModalKind>(null);

  useEffect(() => {
    let live = true;
    Promise.all([getTiers(), getSeatTypes(), getBillingAccount()]).then(([t, st, a]) => {
      if (!live) return;
      setTiers(t); setSeatTypes(st); setAcct(a);
      setCurrent(a.current); setScheduled(a.scheduled); setLimits(a.limits);
      setSeats(a.seats); setUsage(a.usage);
    });
    return () => { live = false; };
  }, []);

  if (!tiers || !seatTypes || !acct) return <div className="view__pad bill bill--center" />;

  const BY: Record<string, Tier> = Object.fromEntries(tiers.map((t) => [t.key, t]));
  const SEAT_RATE: Record<SeatKind, number> = { member: seatTypes[0].rate, max: seatTypes[1].rate };
  const SEAT_NAME: Record<SeatKind, string> = { member: seatTypes[0].name, max: seatTypes[1].name };
  const RENEW = acct.renew, RENEW_SHORT = acct.renewShort;
  const t = BY[current];
  const annual = period === "annual";

  /* -- derived money -- */
  const periodFactor = annual ? 0.85 : 1;
  const inclOf = (res: "signals" | "storage") => (BY[current] as any)[res] + topup[res];
  const seatCost = () => seats.reduce((s, p) => s + SEAT_RATE[p.type], 0);
  const seatCounts = () => seats.reduce((c, p) => { c[p.type]++; return c; }, { member: 0, max: 0 } as Record<SeatKind, number>);
  const nextTierKey = () => { const i = tiers.findIndex((x) => x.key === current); return tiers[Math.min(tiers.length - 1, i + 1)].key; };

  function estimate() {
    const pf = periodFactor;
    const platform = t.price * pf;
    const inclS = inclOf("signals"), Ls = limits.signals;
    const ceil = Ls.payg ? (Ls.cap != null ? Math.min(usage.signals, Ls.cap) : usage.signals) : inclS;
    const sigOverM = Math.max(0, ceil - inclS);
    const sigOver = sigOverM * t.sigOver;
    const stoOverG = Math.max(0, usage.storage - inclOf("storage"));
    const stoOver = t.stoOver != null ? stoOverG * t.stoOver : 0;
    const seatsCost = seatCost();
    const topupSto = topupCost.storage;
    const subtotal = platform + seatsCost + sigOver + stoOver + topupSto;
    const vat = subtotal * 0.21;
    return { platform, seats: seatsCost, sigOverM, sigOver, stoOverG, stoOver, topupSto, subtotal, vat, total: subtotal + vat };
  }

  const invoiceTotal = () => acct.invoices.reduce((s, i) => s + Number(i.amount.replace(/[^0-9.]/g, "")), 0);

  /* -- proration copy (ported) -- */
  const afterCutoff = () => acct.today.day > 10;
  const proHint = (rate: number) =>
    afterCutoff()
      ? "pay " + money(rate) + " now — free on your " + RENEW_SHORT + " bill"
      : money(rate) + "/mo, prorated for this month";

  /* -- change plan: upgrade now, downgrade at next renewal -- */
  function changePlan(k: string) {
    if (k === current) return;
    if (BY[k].price > BY[current].price) {
      setScheduled(null); setCurrent(k);
      toast("Upgraded to " + BY[k].name + " — effective immediately", { kind: "success" });
    } else {
      setScheduled({ key: k, date: RENEW });
      toast("Downgrade to " + BY[k].name + " scheduled for " + RENEW, { kind: "accent" });
    }
  }

  if (view === "invoices")
    return <InvoicesView acct={acct} money={money} invoiceTotal={invoiceTotal()} onBack={() => setView("main")} toast={toast} />;

  const e = estimate();
  const specs: [string, string | number][] = [
    ["Seats", t.seats == null ? "Unlimited" : t.seats],
    ["Signals", t.signals + "M"],
    ["Storage", t.storage + " GB"],
    ["SLA", t.sla],
  ];
  const eff = t.price * periodFactor;
  const save = t.price * 12 * 0.15;
  const counts = seatCounts();

  return (
    <div className="view__pad bill bill--center">
      <div className="phead">
        <div className="phead__title">
          <div className="eyebrow">ACCOUNT</div>
          <h1>Billing</h1>
          <div className="phead__sub">
            <span className="status"><span className="dot dot--success" />Account in good standing</span>
            <span className="faint">·</span>
            <span className="mono faint">{t.name} plan · billed in USD</span>
          </div>
        </div>
        <button className="btn btn--ghost" onClick={() => setView("invoices")}><Ic name="file" size={13} />Invoices</button>
      </div>

      <div className="bill__stack">
        {/* ---------- PLAN (hero card) ---------- */}
        <div className="bill__plan bill__box bill__box--flush">
          <div className="bill__plan-head">
            <div className="bill__plan-id">
              <div className="row gap2">
                <span className="eyebrow">CURRENT PLAN</span>
                {t.popular && <span className="bill__pop">Popular</span>}
              </div>
              <div className="row gap2" style={{ alignItems: "center", marginTop: 9 }}>
                <span className="bill__tier">{t.name}</span>
                <span className="status bill__active"><span className="dot dot--success" />Active</span>
              </div>
              <span className="bill__tagline">{t.blurb}</span>
            </div>
            <div className="bill__plan-price">
              <div className="bill__price"><span className="bill__price-v">{money(eff)}</span><span className="bill__price-u">/ mo</span></div>
              <span className="mono faint" style={{ fontSize: "var(--t-2xs)" }}>{annual ? "billed annually" : "billed monthly · USD"}</span>
            </div>
          </div>
          <div className="bill__specs">
            {specs.map((s) => (
              <div className="bill__spec" key={s[0]}>
                <span className="bill__spec-l">{s[0]}</span>
                <span className="bill__spec-v num">{s[1]}</span>
              </div>
            ))}
          </div>
          {scheduled && (
            <div className="bill__sched">
              <Ic name="clock" size={13} />
              <span>Scheduled — changes to <b>{BY[scheduled.key].name}</b> on {scheduled.date}</span>
              <span className="grow" />
              <button className="btn btn--sm btn--ghost" onClick={() => { setScheduled(null); toast("Scheduled change cancelled", { kind: "success" }); }}>Cancel change</button>
            </div>
          )}
          <div className="bill__plan-foot">
            <div className="seg seg--box bill__period">
              <button className={"seg__item " + (!annual ? "seg__item--active" : "")} onClick={() => setPeriod("monthly")}>Monthly</button>
              <button className={"seg__item " + (annual ? "seg__item--active" : "")} onClick={() => setPeriod("annual")}>Annual <span className="bill__save">−15%</span></button>
            </div>
            <span className="bill__renew mono faint">{annual ? "Save " + money(save) + "/yr" : "Renews " + RENEW}</span>
            <span className="grow" />
            <button className="btn btn--sm btn--ghost" onClick={() => setModal("compare")}>Compare plans</button>
            <button className="btn btn--sm btn--primary" onClick={() => setModal("compare")}>Change plan</button>
          </div>
        </div>

        {/* ---------- USAGE & CAPACITY ---------- */}
        <div className="bill__box">
          <div className="bill__box-head">
            <span className="eyebrow">USAGE &amp; CAPACITY</span>
            <span className="grow" />
            <span className="mono faint" style={{ fontSize: "var(--t-xs)" }}>Signals reset {RENEW_SHORT} · storage is cumulative</span>
          </div>
          <div className="bill__caps">
            <SignalCap incl={inclOf("signals")} rate={t.sigOver} used={usage.signals} limit={limits.signals} renewShort={RENEW_SHORT} onAction={() => setModal("signals")} />
            <Cap
              label="Storage" used={usage.storage} incl={inclOf("storage")} added={topup.storage} unit="GB"
              rate={t.stoOver} rateUnit="GB" action={t.stoOver != null ? "Add storage" : "Raise limit"}
              act="addsto" period="alltime" storageLimit={limits.storage} renewShort={RENEW_SHORT} onAction={() => setModal("storage")}
            />
            <Cap
              label="Seats" used={seats.length} incl={t.seats} unit="" rate={null} action="Manage seats"
              act="seats" period="monthly" renewShort={RENEW_SHORT} onAction={() => setModal("seats")}
              sub={counts.member + " Members · " + counts.max + " Max users · " + money(seatCost()) + "/mo"}
            />
          </div>
        </div>

        {/* ---------- ESTIMATED NEXT INVOICE ---------- */}
        <div className="bill__box bill__est">
          <span className="eyebrow">ESTIMATED NEXT INVOICE</span>
          <div className="bill__lines">
            <div className="bill__line-grp">Upcoming month · in advance</div>
            <div className="bill__line"><span>Platform · {t.name}{annual ? " · annual" : ""}</span><span className="num">{money(e.platform)}</span></div>
            <div className="bill__line"><span>Team seats · {counts.member} Member + {counts.max} Max</span><span className="num">{money(e.seats)}</span></div>
            {(e.sigOver > 0 || e.stoOver > 0 || e.topupSto > 0) && <div className="bill__line-grp">Last month’s usage · in arrears</div>}
            {e.sigOver > 0 && <div className="bill__line bill__line--over"><span>Signal overage · {e.sigOverM}M × ${t.sigOver}</span><span className="num">+{money(e.sigOver)}</span></div>}
            {e.stoOver > 0 && <div className="bill__line bill__line--over"><span>Storage overage · {e.stoOverG}GB × ${t.stoOver}</span><span className="num">+{money(e.stoOver)}</span></div>}
            {e.topupSto > 0 && <div className="bill__line"><span>Storage packs · one-off</span><span className="num">+{money(e.topupSto)}</span></div>}
            <div className="bill__line bill__line--muted"><span>VAT (21%)</span><span className="num">{money(e.vat)}</span></div>
          </div>
          <div className="bill__total">
            <div className="col gap1">
              <span className="bill__total-l">Total due {RENEW_SHORT}</span>
              <span className="mono faint" style={{ fontSize: "var(--t-2xs)" }}>{annual ? "next annual cycle" : "billed on the 1st · estimate"}</span>
            </div>
            <span className="num bill__total-v">{money(e.total)}</span>
          </div>
          <p className="bill__note">On the <b>1st</b> you’re charged platform + seats for the upcoming month, plus last month’s signal &amp; storage overage.</p>
        </div>

        {/* ---------- PAYMENT + BILLING DETAILS ---------- */}
        <div className="bill__box">
          <div className="row between"><span className="eyebrow">PAYMENT METHOD</span><button className="btn btn--sm btn--ghost" onClick={() => setModal("payment")}>Update</button></div>
          <div className="bill__pay">
            <span className="bill__card-mark">{acct.payment.brand}</span>
            <div className="col gap1">
              <span className="strong" style={{ fontSize: "var(--t-sm)" }}>Visa ···· {acct.payment.last4}</span>
              <span className="mono faint" style={{ fontSize: "var(--t-xs)" }}>Expires {acct.payment.expiry}</span>
            </div>
          </div>
          <div className="bill__hr" />
          <div className="row between"><span className="eyebrow">BILLING DETAILS</span><button className="btn btn--sm btn--ghost" onClick={() => setModal("details")}>Edit</button></div>
          <div className="bill__details">
            {acct.details.map((r) => (
              <div className="bill__detail-row" key={r.label}>
                <span className="bill__detail-l">{r.label}</span>
                <span className="bill__detail-v">{r.value}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* ---------------------------------------------------------------- modals -- */}
      <ComparePlans
        open={modal === "compare"} onClose={() => setModal(null)} tiers={tiers} BY={BY} current={current}
        scheduled={scheduled} annual={annual} renew={RENEW} renewShort={RENEW_SHORT} money={money}
        onPick={(k) => { setModal(null); changePlan(k); }}
      />
      <SignalOverage
        open={modal === "signals"} onClose={() => setModal(null)} incl={inclOf("signals")} rate={t.sigOver}
        used={usage.signals} limit={limits.signals} renewShort={RENEW_SHORT} money={money}
        nextName={current === "enterprise" ? "a custom plan" : BY[nextTierKey()].name} nextSignals={BY[nextTierKey()].signals}
        onSave={(next, label) => { setLimits((l) => ({ ...l, signals: next })); setModal(null); toast("Signals · " + label, { kind: "success" }); }}
      />
      <AddStorage
        open={modal === "storage"} onClose={() => setModal(null)} tier={t} incl={inclOf("storage")} used={usage.storage}
        packUsed={topup.storage > 0} money={money} renewShort={RENEW_SHORT}
        onContactSales={() => { setModal(null); toast("We’ll reach out about higher limits", { kind: "accent" }); }}
        onSave={(pack, sto, parts) => {
          if (pack) { setTopup((tp) => ({ ...tp, storage: tp.storage + 250 })); setTopupCost((tc) => ({ ...tc, storage: tc.storage + 250 * (t.stoOver as number) })); }
          setLimits((l) => ({ ...l, storage: sto })); setModal(null); toast("Storage · " + parts.join(" · "), { kind: "success" });
        }}
      />
      <ManageSeats
        open={modal === "seats"} onClose={() => setModal(null)} seats={seats} tier={t} SEAT_TYPES={seatTypes}
        SEAT_RATE={SEAT_RATE} SEAT_NAME={SEAT_NAME} money={money} nextTier={BY[nextTierKey()]} proHint={proHint} proExplain={{ today: acct.today, renewShort: RENEW_SHORT }}
        toast={toast}
        onUpgrade={() => setModal("compare")}
        onSave={(next) => { setSeats(next); setUsage((u) => ({ ...u, seats: next.length })); setModal(null); toast("Seats updated · " + money(next.reduce((s, p) => s + SEAT_RATE[p.type], 0)) + "/mo", { kind: "success" }); }}
      />
      <UpdatePayment open={modal === "payment"} onClose={() => setModal(null)} onSave={() => { setModal(null); toast("Payment method saved", { kind: "success" }); }} />
      <EditDetails open={modal === "details"} onClose={() => setModal(null)} details={acct.details} onSave={() => { setModal(null); toast("Billing details saved", { kind: "success" }); }} />
    </div>
  );
}

/* ============================================================================
   USAGE CAP CARDS
   ============================================================================ */
function SignalCap({ incl, rate, used, limit, renewShort, onAction }:
  { incl: number; rate: number; used: number; limit: SignalLimit; renewShort: string; onAction: () => void }) {
  const L = limit, reset = " · resets " + renewShort;
  const processed = L.payg ? (L.cap != null ? Math.min(used, L.cap) : used) : incl;
  const over = processed > incl;
  const pct = Math.min(100, incl ? (processed / incl) * 100 : 0);
  const state = over ? "over" : pct > 85 ? "warn" : "ok";
  const col = over ? "var(--danger)" : pct > 85 ? "var(--warn)" : "var(--text-strong)";
  const capNote = L.payg && L.cap != null ? " · cap " + L.cap + "M" : "";

  let foot: ReactNode;
  if (!L.payg) {
    foot = used > incl
      ? <span className="bill__cap-sub">reached allowance — new signals paused · pay-as-you-go off{reset}</span>
      : <><span>{Math.round(pct)}% used</span><span className="bill__cap-sub">stops at {incl}M when exceeded · pay-as-you-go off{reset}</span></>;
  } else if (over) {
    foot = <><span className="bill__over-tag">{processed - incl}M over · +{money((processed - incl) * rate)}</span><span className="bill__cap-sub">pay-as-you-go ${rate}/M{capNote}{reset}</span></>;
  } else {
    foot = <><span>{Math.round(pct)}% used</span><span className="bill__cap-sub">pay-as-you-go ${rate}/M when exceeded{capNote}{reset}</span></>;
  }
  return (
    <div className={"bill__cap bill__cap--" + state}>
      <div className="bill__cap-head">
        <span className="bill__cap-lead"><span className="bill__cap-label">Signals</span><span className="bill__cap-tag">monthly</span></span>
        <span className="num bill__cap-num" style={{ color: col }}>{processed} / {incl} M</span>
      </div>
      <div className={"usage-bar" + (over ? " usage-bar--over" : "")}><div className="usage-bar__fill" style={{ width: pct + "%", background: col }} /></div>
      <div className="bill__cap-foot">
        <span className="bill__cap-cap mono">{foot}</span>
        <button className="btn btn--sm btn--ghost" onClick={onAction}><Ic name="bolt" size={12} />Overage</button>
      </div>
    </div>
  );
}

function Cap({ label, used, incl, added, unit, rate, rateUnit, action, act, period, sub, storageLimit, renewShort, onAction }:
  {
    label: string; used: number; incl: number | null; added?: number; unit: string;
    rate: number | null; rateUnit?: string; action: string; act: "addsto" | "seats";
    period: "monthly" | "alltime"; sub?: string; storageLimit?: StorageLimit; renewShort: string; onAction: () => void;
  }) {
  const unlimited = incl == null;
  const pct = unlimited ? 6 : Math.min(100, (used / (incl as number)) * 100);
  const over = !unlimited && used > (incl as number);
  const state = over ? "over" : pct > 85 ? "warn" : "ok";
  const barCol = over ? "var(--danger)" : pct > 85 ? "var(--warn)" : "var(--text-strong)";
  const numCol = barCol;
  const right = unlimited ? used + " used" : used + " / " + incl + (unit ? " " + unit : " seats");
  const L = act === "addsto" ? storageLimit : null;
  const addedNote = added ? "+" + added + (unit ? " " + unit : "") + " added · " : "";
  const alertNote = L && L.alert != null ? " · alert " + L.alert + (unit ? " " + unit : "") : "";
  const periodTag = period === "alltime"
    ? <span className="bill__cap-tag bill__cap-tag--all">all-time</span>
    : period === "monthly" ? <span className="bill__cap-tag">monthly</span> : null;
  const resetNote = period === "monthly" ? " · resets " + renewShort : period === "alltime" ? " · never resets" : "";

  let cap: ReactNode;
  if (over) {
    const overAmt = used - (incl as number);
    const capNote = L && L.mode === "limit" ? " · cap " + L.cap + (unit ? " " + unit : "") : alertNote;
    cap = <><span className="bill__over-tag">{overAmt}{unit ? " " + unit : ""} over · +{money(overAmt * (rate as number))}</span><span className="bill__cap-sub">{addedNote}pay-as-you-go ${rate}/{rateUnit}{capNote}{resetNote}</span></>;
  } else if (rate != null) {
    const overTxt = L && L.mode === "limit"
      ? ((L.cap as number) > (incl as number)
        ? "pay-as-you-go $" + rate + "/" + rateUnit + " · capped at " + L.cap + (unit ? " " + unit : "")
        : "capped at " + L.cap + (unit ? " " + unit : "") + " · no overage")
      : "extra at $" + rate + "/" + rateUnit + alertNote + resetNote;
    cap = <><span>{Math.round(pct)}% used</span><span className="bill__cap-sub">{addedNote}{overTxt}</span></>;
  } else if (sub) {
    cap = <span>{sub}</span>;
  } else if (unlimited) {
    cap = <span>Unlimited on this plan</span>;
  } else {
    cap = <span>{Math.round(pct)}% of {incl} included</span>;
  }
  return (
    <div className={"bill__cap bill__cap--" + state}>
      <div className="bill__cap-head">
        <span className="bill__cap-lead"><span className="bill__cap-label">{label}</span>{periodTag}</span>
        <span className="num bill__cap-num" style={{ color: numCol }}>{right}</span>
      </div>
      <div className={"usage-bar" + (over ? " usage-bar--over" : "")}><div className="usage-bar__fill" style={{ width: pct + "%", background: barCol }} /></div>
      <div className="bill__cap-foot">
        <span className="bill__cap-cap mono">{cap}</span>
        <button className="btn btn--sm btn--ghost" onClick={onAction}><Ic name={act === "seats" ? "team" : "plus"} size={12} />{action}</button>
      </div>
    </div>
  );
}

/* ============================================================================
   INVOICES sub-view (#/billing/invoices)
   ============================================================================ */
function InvoicesView({ acct, money, invoiceTotal, onBack, toast }:
  { acct: BillingAccount; money: (n: number) => string; invoiceTotal: number; onBack: () => void; toast: ReturnType<typeof useToast> }) {
  return (
    <div className="view__pad view__pad--wide bill" style={{ paddingLeft: 0, paddingRight: 0 }}>
      <div className="phead" style={{ padding: "0 30px", alignItems: "flex-end" }}>
        <div className="phead__title">
          <button className="bill__back" onClick={onBack}><Ic name="chevLeft" size={13} />Billing</button>
          <h1>Invoices</h1>
          <div className="phead__sub">
            <span className="num">{acct.invoices.length}</span><span>invoices</span><span>·</span>
            <span className="num">{money(invoiceTotal)}</span><span>billed</span>
          </div>
        </div>
        <button className="btn" onClick={() => toast("Exported all invoices", { kind: "success" })}><Ic name="upload" size={14} />Export all</button>
      </div>
      <table className="tbl tbl--flush bill__inv">
        <thead><tr>
          <th>Invoice</th><th>Date</th><th>Description</th><th>Amount</th><th>Status</th><th className="td-right">Receipt</th>
        </tr></thead>
        <tbody>
          {acct.invoices.map((i: Invoice) => (
            <tr key={i.id}>
              <td><span className="mono" style={{ color: "var(--text-strong)" }}>{i.id}</span></td>
              <td className="mono faint" style={{ fontSize: "var(--t-xs)" }}>{i.date}</td>
              <td style={{ color: "var(--text-2)" }}>{i.desc}</td>
              <td className="num" style={{ color: "var(--text-strong)" }}>{i.amount}</td>
              <td><span className="status"><span className="dot dot--success" />{i.status}</span></td>
              <td className="td-right"><button className="btn btn--sm btn--ghost" onClick={() => toast("Opening " + i.id + ".pdf", { kind: "accent" })}><Ic name="upload" size={12} />PDF</button></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ============================================================================
   MODALS
   ============================================================================ */
function ComparePlans({ open, onClose, tiers, BY, current, scheduled, annual, renew, renewShort, money, onPick }:
  {
    open: boolean; onClose: () => void; tiers: Tier[]; BY: Record<string, Tier>; current: string;
    scheduled: { key: string; date: string } | null; annual: boolean; renew: string; renewShort: string;
    money: (n: number) => string; onPick: (k: string) => void;
  }) {
  const yes = <span className="bill__cmp-yes"><Ic name="check" size={13} /></span>;
  const no = <span className="bill__cmp-no">—</span>;
  const ROWS: [string, (t: Tier) => ReactNode][] = [
    ["Seats", (t) => (t.seats == null ? "Unlimited" : t.seats)],
    ["Signals included", (t) => <>{t.signals}M <span className="bill__cmp-u">/mo</span></>],
    ["Signal overage", (t) => <>${t.sigOver} <span className="bill__cmp-u">/M</span></>],
    ["Storage included", (t) => t.storage + " GB"],
    ["Storage overage", (t) => (t.stoOver != null ? <>${t.stoOver} <span className="bill__cmp-u">/GB</span></> : "Hard cap")],
    ["SSO / SCIM", (t) => (t.sso ? yes : no)],
    ["SLA", (t) => t.sla],
    ["Support", (t) => t.support],
    ["Dedicated CSM", (t) => (t.csm ? t.csm : no)],
    ["Annual prepay", () => "−15%"],
    ["Multi-year", (t) => (t.multiYr ? <>−20% <span className="bill__cmp-u">2yr</span></> : no)],
    ["Premium add-on", (t) => (t.addon ? <>12% <span className="bill__cmp-u">$300</span></> : no)],
  ];
  return (
    <Modal open={open} onClose={onClose} wide eyebrow="PLANS" title="Compare plans">
      <div className="bill__cmp">
        <table className="bill__cmp-tbl">
          <thead>
            <tr>
              <th className="bill__cmp-corner" />
              {tiers.map((t) => {
                const cur = t.key === current, eff = t.price * (annual ? 0.85 : 1);
                return (
                  <th key={t.key} className={"bill__cmp-th" + (cur ? " bill__cmp-th--cur" : "")}>
                    {t.popular ? <span className="bill__cmp-tag">Popular</span> : <span className="bill__cmp-tag bill__cmp-tag--ghost" />}
                    <span className="bill__cmp-name">{t.name}</span>
                    <span className="bill__cmp-price"><span className="num">{money(eff)}</span><span className="bill__cmp-u">/mo</span></span>
                    {cur ? <span className="bill__cmp-cur">Current plan</span>
                      : scheduled && scheduled.key === t.key
                        ? <span className="bill__cmp-cur" style={{ color: "var(--warn)" }}>From {renewShort}</span>
                        : <button className={"btn btn--sm " + (t.price > BY[current].price ? "btn--primary" : "")} onClick={() => onPick(t.key)}>{t.price > BY[current].price ? "Upgrade" : "Downgrade"}</button>}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {ROWS.map((r) => (
              <tr key={r[0]}>
                <th className="bill__cmp-row">{r[0]}</th>
                {tiers.map((t) => <td key={t.key} className={"bill__cmp-td" + (t.key === current ? " bill__cmp-td--cur" : "")}>{r[1](t)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="bill__note mono faint">Prices shown {annual ? "with annual prepay (−15%)" : "billed monthly"} · billed on the 1st. Upgrades apply immediately; downgrades take effect on your next renewal, {renew}.</p>
    </Modal>
  );
}

/* -- cap-hint copy (ported) -- */
function capHint(res: string, cap: string | number, incl: number, rate: number, unit: string) {
  const c = parseInt(String(cap).replace(/[^0-9]/g, ""), 10);
  if (isNaN(c)) return "No cap — overage keeps billing at $" + rate + " / " + unit + " at cycle close.";
  const over = Math.max(0, c - incl);
  return over > 0
    ? "Pauses new " + res + " at " + c + " " + unit + " — up to " + money(over * rate) + " overage, then nothing beyond."
    : "Pauses new " + res + " at " + c + " " + unit + " — inside your allowance, so no overage at all.";
}

function SignalOverage({ open, onClose, incl, rate, used, limit, renewShort, money, nextName, nextSignals, onSave }:
  {
    open: boolean; onClose: () => void; incl: number; rate: number; used: number; limit: SignalLimit;
    renewShort: string; money: (n: number) => string; nextName: string; nextSignals: number;
    onSave: (next: SignalLimit, label: string) => void;
  }) {
  const [payg, setPayg] = useState(limit.payg);
  const [cap, setCap] = useState(limit.cap != null ? String(limit.cap) : "");
  useEffect(() => { if (open) { setPayg(limit.payg); setCap(limit.cap != null ? String(limit.cap) : ""); } }, [open, limit]);
  const over = used > incl;
  const save = () => {
    const c = parseInt(cap.replace(/[^0-9]/g, ""), 10);
    const next: SignalLimit = payg ? { payg: true, cap: cap.trim() !== "" && !isNaN(c) ? c : null } : { payg: false, cap: null };
    const label = payg
      ? "pay-as-you-go" + (next.cap != null ? ", capped at " + next.cap + "M" : ", no cap")
      : "overage off — stops at " + incl + "M";
    onSave(next, label);
  };
  return (
    <Modal open={open} onClose={onClose} eyebrow="SIGNALS" title="Signal overage"
      footer={<><Button pill onClick={onClose}>Cancel</Button><Button variant="accent" pill onClick={save}>Save</Button></>}>
      <p className="bill__lead">
        You’ve used <b>{used}M</b> of your <b>{incl}M</b> monthly allowance{over ? <> — <b>{used - incl}M over</b>.</> : "."} The allowance <b>resets {renewShort}</b>.
      </p>
      <div className="col gap3">
        <label className="choice choice--radio">
          <input type="checkbox" checked={payg} onChange={(ev) => setPayg(ev.target.checked)} />
          <span className="choice__rb" />
          <span className="choice__b">
            <span className="choice__t">Pay-as-you-go overage <span className="bill__rate mono">${rate} / M</span></span>
            <span className="choice__d">Keep processing signals past the {incl}M allowance — billed at ${rate} / M at cycle close. Turn this off to stop at the allowance with no overage charges.</span>
          </span>
        </label>
        {payg && (
          <div className="bill__payg-cap col gap1">
            <label className="bill__ov-cap">
              <span className="label">Cap signals at</span>
              <input className="input bill__limval" value={cap} placeholder="No cap" inputMode="numeric" onChange={(ev) => setCap(ev.target.value)} />
              <span className="mono faint">M / cycle</span>
            </label>
            <span className="bill__ov-hint mono faint">{capHint("signals", cap, incl, rate, "M")}</span>
          </div>
        )}
      </div>
      <p className="bill__note mono faint">Need a lot more? Upgrade to {nextName} for {nextSignals}M included.</p>
    </Modal>
  );
}

function AddStorage({ open, onClose, tier, incl, used, packUsed, money, renewShort, onContactSales, onSave }:
  {
    open: boolean; onClose: () => void; tier: Tier; incl: number; used: number; packUsed: boolean;
    money: (n: number) => string; renewShort: string; onContactSales: () => void;
    onSave: (pack: boolean, sto: StorageLimit, parts: string[]) => void;
  }) {
  const rate = tier.stoOver;
  const [pack, setPack] = useState(false);
  const [cap, setCap] = useState("");
  useEffect(() => { if (open) { setPack(false); setCap(""); } }, [open]);

  if (tier.stoOver == null) {
    return (
      <Modal open={open} onClose={onClose} eyebrow="STORAGE" title="Raise storage limit"
        footer={<><Button pill onClick={onClose}>Cancel</Button><Button variant="accent" pill onClick={onContactSales}><Ic name="mail" size={14} />Contact sales</Button></>}>
        <p className="bill__lead">{tier.name} includes a hard cap of <b>{tier.storage} GB</b>. Higher limits are arranged with our team.</p>
      </Modal>
    );
  }

  const applyOverage = (): { limit: StorageLimit; label: string } => {
    const c = parseInt(cap.replace(/[^0-9]/g, ""), 10);
    if (cap.trim() !== "" && !isNaN(c)) return { limit: { mode: "limit", cap: c, alert: null }, label: "pay-as-you-go, capped at " + c + " GB" };
    return { limit: { mode: "payg", alert: null }, label: "pay-as-you-go, no cap" };
  };
  const save = () => {
    const parts: string[] = [];
    if (pack) parts.push("+250 GB pack");
    const ov = applyOverage();
    parts.push(ov.label);
    onSave(pack, ov.limit, parts);
  };
  return (
    <Modal open={open} onClose={onClose} eyebrow="STORAGE" title="Add storage"
      footer={<><Button pill onClick={onClose}>Cancel</Button><Button variant="accent" pill onClick={save}>Save</Button></>}>
      <p className="bill__lead">You’ve used <b>{used} GB</b> of {incl} GB included. Storage is <b>cumulative</b> — it never resets.</p>
      <div className="col gap2">
        {!packUsed && (
          <label className="choice choice--radio">
            <input type="radio" name="sto" checked={pack} onChange={() => setPack(true)}
              onClick={() => setPack((p) => !p)} />
            <span className="choice__rb" />
            <span className="choice__b">
              <span className="choice__t">Add 250 GB</span>
              <span className="choice__d">{money(250 * (rate as number))} one-time · permanent capacity</span>
            </span>
          </label>
        )}
        {/* overage options (folded-in pay-as-you-go + optional cap) */}
        <div className="bill__ov-head">When storage pass the included {incl} GB (all-time)</div>
        <div className="bill__ov-panel">
          <span className="bill__ov-title choice__t">Pay-as-you-go <span className="bill__rate mono">${rate} / GB</span></span>
          <p className="bill__ov-desc">
            Keep storing past the allowance — storage is <b>cumulative</b>, so you’re billed <b>${rate} / GB</b> for the extra GB every month until you free it up. Add an optional cap to stop there instead — we pause new storage at the cap, with no charges beyond it.
          </p>
          <label className="bill__ov-cap">
            <span className="label">Cap storage at</span>
            <input className="input bill__limval" value={cap} placeholder="No cap" inputMode="numeric" onChange={(ev) => setCap(ev.target.value)} />
            <span className="mono faint">GB total</span>
          </label>
          <span className="bill__ov-hint mono faint">{capHint("storage", cap, incl, rate as number, "GB")}</span>
        </div>
      </div>
    </Modal>
  );
}

function ManageSeats({ open, onClose, seats, tier, SEAT_TYPES, SEAT_RATE, SEAT_NAME, money, nextTier, proHint, proExplain, toast, onUpgrade, onSave }:
  {
    open: boolean; onClose: () => void; seats: Seat[]; tier: Tier; SEAT_TYPES: SeatType[];
    SEAT_RATE: Record<SeatKind, number>; SEAT_NAME: Record<SeatKind, string>; money: (n: number) => string;
    nextTier: Tier; proHint: (rate: number) => string; proExplain: { today: { day: number; label: string }; renewShort: string };
    toast: ReturnType<typeof useToast>; onUpgrade: () => void; onSave: (seats: Seat[]) => void;
  }) {
  const cap = tier.seats; /* null = unlimited */
  const [draft, setDraft] = useState<Seat[]>([]);
  const [q, setQ] = useState("");
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteType, setInviteType] = useState<SeatKind>("member");
  const emailRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (open) { setDraft(seats.map((p) => ({ ...p }))); setQ(""); setInviteOpen(false); setInviteEmail(""); setInviteType("member"); }
  }, [open, seats]);

  const total = draft.length;
  const cost = () => draft.reduce((s, p) => s + SEAT_RATE[p.type], 0);
  const atCap = () => cap != null && total >= cap;
  const unlimited = cap == null;
  const pct = unlimited ? 8 : Math.min(100, (total / (cap as number)) * 100);
  const over = !unlimited && total > (cap as number);
  const near = !unlimited && !over && pct >= 90;
  const barCol = over ? "var(--danger)" : near ? "var(--warn)" : "var(--text-strong)";
  const left = unlimited ? "∞" : Math.max(0, (cap as number) - total);
  const nameFromEmail = (em: string) => { const h = (em.split("@")[0] || "").replace(/[._-]+/g, " ").trim(); return h ? h.replace(/\b\w/g, (c) => c.toUpperCase()) : em; };

  const query = q.trim().toLowerCase();
  const shown = draft.filter((p) => !query || (p.name + " " + p.email).toLowerCase().includes(query));

  const sendInvite = () => {
    const email = inviteEmail.trim();
    if (!/.+@.+\..+/.test(email)) { toast("Enter a valid email address", { kind: "danger" }); return; }
    if (draft.some((p) => p.email.toLowerCase() === email.toLowerCase())) { toast("That person already has a seat", { kind: "accent" }); return; }
    const rate = SEAT_RATE[inviteType];
    const next = [...draft, { name: nameFromEmail(email), email, type: inviteType }];
    setDraft(next);
    if (cap != null && next.length > cap) toast("Added beyond your plan limit — extra seat, " + proHint(rate), { kind: "accent" });
    else toast(nameFromEmail(email).split(" ")[0] + " invited · " + proHint(rate), { kind: "success" });
    setInviteOpen(false); setInviteEmail(""); setInviteType("member");
  };

  return (
    <Modal open={open} onClose={onClose} eyebrow="SEATS" title="Manage seats"
      footer={<><Button pill onClick={onClose}>Cancel</Button><Button variant="accent" pill onClick={() => onSave(draft)}>Save changes</Button></>}>
      <p className="bill__lead">Each teammate holds one paid seat, billed monthly. Add a seat by inviting an email; remove a seat by revoking a person. Your plan allows up to <b>{cap == null ? "unlimited" : cap}</b> seats.</p>

      <div className="seat-cap">
        <div className="seat-cap__head">
          <span className="seat-cap__l">Seats in use</span>
          <span className="num seat-cap__n" style={over ? { color: "var(--danger)" } : near ? { color: "var(--warn)" } : undefined}>{total} / {unlimited ? "Unlimited" : cap}</span>
        </div>
        <div className={"usage-bar" + (over ? " usage-bar--over" : "")}><div className="usage-bar__fill" style={{ width: pct + "%", background: barCol }} /></div>
        <div className="seat-cap__foot mono">{unlimited ? "No seat limit on " + tier.name : over ? (total - (cap as number)) + " over your plan limit — billed as extra seats" : left + " of " + cap + " seats available on " + tier.name}</div>
      </div>

      {atCap() && (
        <div className="seat-banner">
          <span className="seat-banner__i"><Ic name="bolt" size={15} /></span>
          <div className="col gap1">
            <span className="seat-banner__t">You’ve reached the {cap}-seat limit on {tier.name}</span>
            <span className="seat-banner__d">Upgrade to {nextTier.name} for {nextTier.seats == null ? "unlimited" : nextTier.seats + " seats"}, or keep adding seats beyond your plan at the same per-user rate.</span>
          </div>
          <button className="btn btn--sm btn--primary" onClick={() => { onClose(); onUpgrade(); }}>Upgrade plan</button>
        </div>
      )}

      <div className="search seat-search"><Ic name="search" size={14} />
        <input className="input" placeholder="Search seats by name or email" value={q} onChange={(ev) => setQ(ev.target.value)} />
      </div>

      <div className="seat-list">
        {shown.map((p) => {
          const i = draft.indexOf(p);
          const over2 = !unlimited && i + 1 > (cap as number);
          return (
            <div className={"seat-person" + (over2 ? " seat-person--extra" : "")} key={p.email}>
              <Avatar name={p.name} size="sm" />
              <div className="seat-person__id">
                <span className="seat-person__name">{p.name}
                  {p.you && <span className="seat-person__you">You</span>}
                  {over2 && <span className="seat-person__extra">Extra seat</span>}
                </span>
                <span className="seat-person__email mono">{p.email}</span>
              </div>
              {p.you
                ? <span className={"seat-pill seat-pill--" + p.type + " seat-pill--locked"} title="Owners are always Max users">{SEAT_NAME[p.type]} · ${SEAT_RATE[p.type]}</span>
                : <button className={"seat-pill seat-pill--" + p.type} title="Switch seat type"
                    onClick={() => setDraft((d) => d.map((x, ix) => ix === i ? { ...x, type: x.type === "member" ? "max" : "member" } : x))}>{SEAT_NAME[p.type]} · ${SEAT_RATE[p.type]}</button>}
              {p.you
                ? <span className="seat-person__lock" title="Owner seat"><Ic name="settings" size={13} /></span>
                : <button className="seat-person__x" title="Revoke seat" onClick={() => setDraft((d) => d.filter((_, ix) => ix !== i))}><Ic name="x" size={14} /></button>}
            </div>
          );
        })}
        {query && shown.length === 0 && <div className="seat-empty">No seats match “{q.trim()}”.</div>}
      </div>

      {inviteOpen ? (
        <div className="seat-invite">
          <input ref={emailRef} className="input seat-invite__email" placeholder="name@company.com" value={inviteEmail} onChange={(ev) => setInviteEmail(ev.target.value)} />
          <div className="seg seg--box seat-invite__seg">
            {SEAT_TYPES.map((s) => (
              <button type="button" key={s.key} className={"seg__item " + (inviteType === s.key ? "seg__item--active" : "")} onClick={() => setInviteType(s.key)}>{s.name}</button>
            ))}
          </div>
          <button className="btn btn--sm btn--primary" onClick={sendInvite}>Send invite</button>
          <button className="btn btn--sm btn--ghost" onClick={() => { setInviteOpen(false); setInviteEmail(""); }}><Ic name="x" size={13} /></button>
        </div>
      ) : (
        <button className="seat-add" onClick={() => { setInviteOpen(true); setTimeout(() => emailRef.current?.focus(), 0); }}><Ic name="plus" size={14} />Invite teammate by email</button>
      )}

      <div className="seat-total"><span className="seat-total__l">Monthly seat cost</span><span className="num seat-total__v">{money(cost())}</span></div>

      <div className="seat-info">
        <div className="seat-info__h"><Ic name="clock" size={13} />How mid-cycle changes are billed</div>
        <p>Upgrades and new seats apply <b>immediately</b>. Pay <b>after the 10th</b> (like today, {proExplain.today.label}) and the prorated charge also covers next month — it won’t appear again on your {proExplain.renewShort} invoice. <b>On or before the 10th</b>, it’s billed for the current month only, then normal billing resumes on the 1st. Downgrades and revokes always take effect on the 1st.</p>
      </div>
    </Modal>
  );
}

function UpdatePayment({ open, onClose, onSave }: { open: boolean; onClose: () => void; onSave: () => void }) {
  return (
    <Modal open={open} onClose={onClose} eyebrow="PAYMENT" title="Update payment method"
      footer={<><Button pill onClick={onClose}>Cancel</Button><Button variant="accent" pill onClick={onSave}>Save card</Button></>}>
      <div className="col gap4">
        <Field><Label>Card number</Label><Input placeholder="1234 5678 9012 3456" /></Field>
        <div className="row gap3">
          <Field className="grow"><Label>Expiry</Label><Input placeholder="MM / YY" /></Field>
          <Field className="grow"><Label>CVC</Label><Input placeholder="123" /></Field>
        </div>
        <Field><Label>Name on card</Label><Input placeholder="Alberto Ruiz" /></Field>
      </div>
    </Modal>
  );
}

function EditDetails({ open, onClose, details, onSave }:
  { open: boolean; onClose: () => void; details: { label: string; value: string }[]; onSave: () => void }) {
  const map = Object.fromEntries(details.map((d) => [d.label, d.value]));
  return (
    <Modal open={open} onClose={onClose} eyebrow="BILLING" title="Billing details"
      footer={<><Button pill onClick={onClose}>Cancel</Button><Button variant="accent" pill onClick={onSave}>Save details</Button></>}>
      <div className="col gap4">
        <Field><Label>Company</Label><Input defaultValue={map["Billed to"]} /></Field>
        <Field><Label>Billing email</Label><Input defaultValue={map["Email"]} /></Field>
        <Field><Label>Tax ID</Label><Input defaultValue={map["Tax ID"]} /></Field>
        <Field><Label>Address</Label><Input defaultValue={map["Address"]} /></Field>
      </div>
    </Modal>
  );
}
