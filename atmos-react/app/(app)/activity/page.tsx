"use client";
/* ACTIVITY LOG — immutable, timestamped audit trail.
   Faithful port of app/js/views/activity.js: a FLAT full-width table on the canvas
   (per DESIGN-RULES: Activity is a flat table, no enclosing box), a page header,
   a metric strip, and a search box. Rows open an audit-event Drawer. The type
   filter is a subnav concern (see summary) — held in local state here until the
   shared AppShell subnav registry is wired.

   Static markup → real atmosphor classes (phead, tbl/tbl--card, mono, faint, role-pill…).
   Interactive → atmos-ui (Drawer, useToast). All inline color/spacing/type via var(--token). */
import { useEffect, useMemo, useState } from "react";
import Icon from "@/components/Icon";
import { Avatar, Drawer, useToast } from "@/components/atmos-ui";
import { memberName } from "@/lib/data";
import {
  ACTIVITY_KIND,
  getActivityLog,
  type ActivityGroup,
  type ActivityFilter,
  type ActivityRow,
} from "@/lib/data/activity";

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const actorName = (who: string) => (who === "system" ? "Atmos system" : memberName(who));

/* The Atmos brand mark used for system rows (ported from .brand__mark in app.css). */
function BrandMark({ size = 20, r = 5, dot = 8 }: { size?: number; r?: number; dot?: number }) {
  return (
    <span
      className="brand__mark"
      style={{ width: size, height: size, borderRadius: r }}
    >
      <i style={{ width: dot, height: dot }} />
    </span>
  );
}

export default function ActivityPage() {
  const toast = useToast();
  const [log, setLog] = useState<ActivityGroup[]>([]);
  const [filter] = useState<ActivityFilter>("all"); // driven by subnav once registered (see summary)
  const [q, setQ] = useState("");
  const [nonce, setNonce] = useState(0); // "refresh" re-pull
  const [detail, setDetail] = useState<ActivityRow | null>(null);

  useEffect(() => {
    // swap getActivityLog() body for fetch() to wire the backend
    let live = true;
    getActivityLog().then((d) => live && setLog(d));
    return () => {
      live = false;
    };
  }, [nonce]);

  const total = useMemo(
    () => log.reduce((n, g) => n + g.items.length, 0),
    [log]
  );
  const pCount = useMemo(() => {
    const people = new Set<string>();
    log.forEach((g) => g.items.forEach((i) => i.who !== "system" && people.add(i.who)));
    return people.size;
  }, [log]);
  const last =
    log[0] && log[0].items[0] ? `${log[0].day} · ${log[0].items[0].when}` : "—";

  const rows = useMemo<ActivityRow[]>(() => {
    const needle = q.trim().toLowerCase();
    const out: ActivityRow[] = [];
    log.forEach((g) =>
      g.items.forEach((i) => {
        let pass =
          filter === "all" ||
          i.kind === filter ||
          (filter === "system" && i.who === "system");
        if (pass && needle) {
          const hay = `${actorName(i.who)} ${i.verb} ${i.what} ${i.kind}`.toLowerCase();
          pass = hay.includes(needle);
        }
        if (pass) out.push({ day: g.day, ...i });
      })
    );
    return out;
  }, [log, filter, q]);

  return (
    <>
      <div
        className="view__pad view__pad--wide"
        style={{ paddingLeft: 0, paddingRight: 0 }}
      >
        {/* page header */}
        <div className="phead" style={{ padding: "0 30px" }}>
          <div className="phead__title">
            <div className="eyebrow">AUDIT</div>
            <h1>Activity log</h1>
            <div className="phead__sub">
              <span className="num">{rows.length}</span>
              <span>events</span>
              <span>·</span>
              <span>immutable · timestamped</span>
            </div>
          </div>
          <div className="row gap2">
            <button
              className="btn btn--icon btn--ghost"
              title="Refresh"
              onClick={() => {
                setNonce((n) => n + 1);
                toast("Activity refreshed", { kind: "success" });
              }}
            >
              <Icon name="refresh" size={15} />
            </button>
            <button className="btn" onClick={() => toast("Exported activity log")}>
              <Icon name="upload" size={14} />
              Export log
            </button>
          </div>
        </div>

        {/* metric strip + search */}
        <div style={{ padding: "0 30px" }}>
          <div className="row gap5" style={{ marginBottom: 12 }}>
            <div className="col gap1">
              <span className="metric__label">Events</span>
              <span className="metric__value" style={{ fontSize: 20 }}>
                {total}
              </span>
            </div>
            <div className="vline" style={{ height: 30 }} />
            <div className="col gap1">
              <span className="metric__label">People</span>
              <span className="metric__value" style={{ fontSize: 20 }}>
                {pCount}
              </span>
            </div>
            <div className="vline" style={{ height: 30 }} />
            <div className="col gap1">
              <span className="metric__label">Last activity</span>
              <span
                className="strong mono"
                style={{ fontSize: "var(--t-sm)" }}
              >
                {last}
              </span>
            </div>
          </div>

          <div
            className="search"
            style={{ width: 320, marginBottom: 12, position: "relative" }}
          >
            <Icon name="search" size={14} />
            <input
              className="input"
              placeholder="Search activity…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            {q && (
              <button
                className="btn btn--icon btn--ghost btn--sm"
                title="Clear search"
                onClick={() => setQ("")}
              >
                <Icon name="x" size={12} />
              </button>
            )}
          </div>
        </div>

        {/* empty state */}
        {rows.length === 0 && (
          <div
            className="empty"
            style={{
              padding: "32px 30px",
              color: "var(--text-3)",
              fontSize: "var(--t-sm)",
            }}
          >
            No activity matches “{q}”.
          </div>
        )}

        {/* flat full-width table on the canvas */}
        {rows.length > 0 && (
          <div style={{ padding: "0 30px" }}>
            <table className="tbl tbl--card">
              <thead>
                <tr>
                  <th style={{ width: 48 }} />
                  <th>Actor</th>
                  <th>Action</th>
                  <th>Type</th>
                  <th className="td-right">When</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((i, idx) => {
                  const k = ACTIVITY_KIND[i.kind];
                  return (
                    <tr
                      key={idx}
                      style={{ cursor: "pointer" }}
                      onClick={() => setDetail(i)}
                    >
                      <td>
                        <span
                          className="empty__icon"
                          style={{
                            width: 28,
                            height: 28,
                            borderStyle: "solid",
                            borderRadius: 0,
                            color: `var(--${k.tone})`,
                          }}
                        >
                          <Icon name={k.icon} size={13} />
                        </span>
                      </td>
                      <td style={{ width: 170 }}>
                        {i.who === "system" ? (
                          <span
                            className="status"
                            style={{ fontSize: "var(--t-sm)" }}
                          >
                            <BrandMark />
                            Atmos
                          </span>
                        ) : (
                          <span className="row gap2">
                            <Avatar name={memberName(i.who)} size="sm" />
                            <span
                              style={{
                                fontSize: "var(--t-sm)",
                                color: "var(--text)",
                              }}
                            >
                              {memberName(i.who)}
                            </span>
                          </span>
                        )}
                      </td>
                      <td>
                        <span
                          className="muted"
                          style={{ fontSize: "var(--t-sm)" }}
                        >
                          {i.verb}
                        </span>{" "}
                        <span
                          style={{ fontSize: "var(--t-sm)", color: "var(--text)" }}
                        >
                          {i.what}
                        </span>
                      </td>
                      <td>
                        <span className="role-pill">{i.kind}</span>
                      </td>
                      <td
                        className="td-right mono faint"
                        style={{
                          fontSize: "var(--t-xs)",
                          width: 130,
                          whiteSpace: "nowrap",
                        }}
                      >
                        {i.day} · {i.when}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* audit-event detail drawer (sharp corners via atmos-ui) */}
      <Drawer
        open={!!detail}
        onClose={() => setDetail(null)}
        eyebrow="AUDIT EVENT"
        title={detail ? `${cap(detail.verb)} · ${detail.kind}` : ""}
      >
        {detail && <EventDetail row={detail} />}
      </Drawer>
    </>
  );
}

/* Drawer body — mirrors openDetail() in the reference: hero line + labelled fields. */
function EventDetail({ row }: { row: ActivityRow }) {
  const k = ACTIVITY_KIND[row.kind];
  const field = (label: string, val: React.ReactNode) => (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 4,
        padding: "12px 0",
        borderBottom: "1px solid var(--hairline)",
      }}
    >
      <div className="eyebrow">{label}</div>
      <div style={{ fontSize: "var(--t-sm)", color: "var(--text)" }}>{val}</div>
    </div>
  );

  const actor =
    row.who === "system" ? (
      <span className="status">
        <BrandMark size={22} r={5} dot={9} />
        Atmos
      </span>
    ) : (
      <span className="row gap2">
        <Avatar name={memberName(row.who)} size="md" />
        <span style={{ color: "var(--text)" }}>{memberName(row.who)}</span>
      </span>
    );

  return (
    <>
      <div
        className="row gap2"
        style={{
          alignItems: "center",
          paddingBottom: 12,
          borderBottom: "1px solid var(--hairline)",
        }}
      >
        <span
          className="empty__icon"
          style={{
            width: 36,
            height: 36,
            borderStyle: "solid",
            borderRadius: 0,
            color: `var(--${k.tone})`,
          }}
        >
          <Icon name={k.icon} size={16} />
        </span>
        <div
          style={{
            fontSize: 15,
            letterSpacing: "-.01em",
            color: "var(--text-strong)",
          }}
        >
          {row.what}
        </div>
      </div>
      {field("Actor", actor)}
      {field(
        "Action",
        <>
          <span className="muted">{row.verb}</span> {row.what}
        </>
      )}
      {field("Type", <span className="role-pill">{row.kind}</span>)}
      {field(
        "When",
        <span className="mono">
          {row.day} · {row.when}
        </span>
      )}
      <div
        style={{
          paddingTop: 16,
          color: "var(--text-3)",
          fontSize: "var(--t-xs)",
        }}
      >
        This entry is immutable and permanently timestamped.
      </div>
    </>
  );
}
