"use client";
/* TEAM — members, roles & permissions. Ported from app/js/views/team.js.
   Reference DOM reproduced with real atmosphor classes (flat table, no enclosing
   box per DESIGN-RULES). Interactive bits go through atmos-ui (Select, Menu,
   Modal, toast) — never a native <select>, overlays are sharp-cornered. */
import { useEffect, useMemo, useRef, useState } from "react";
import Icon from "@/components/Icon";
import {
  Avatar, Button, Field, Input, Label, Menu, Modal, Select,
  useToast, type MenuItem,
} from "@/components/atmos-ui";
import { getMembers, type Member } from "@/lib/data";
import {
  getInvites, getPlan, INVITE_ROLES, PERMISSIONS,
  type Invite, type PlanSummary,
} from "@/lib/data/team";

/* The filter key mirrors team.js `TT.filter`; in the reference the subnav sets it.
   Until a shared Team subnav is wired into the shell, it lives as page state
   (default "all"). See the summary note on the missing subnav registration. */
type FilterKey = "all" | "admin" | "pending" | string;

export default function TeamPage() {
  const toast = useToast();

  const [members, setMembers] = useState<Member[]>([]);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [plan, setPlan] = useState<PlanSummary | null>(null);

  const [filter] = useState<FilterKey>("all");
  const [q, setQ] = useState("");

  /* invite modal + its non-native pickers */
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteRole, setInviteRole] = useState<string>("PM");
  const [invitePerm, setInvitePerm] = useState<string>("Member");

  /* per-row action menu (dots) */
  const rowBtns = useRef<Record<string, HTMLButtonElement | null>>({});
  const [menuFor, setMenuFor] = useState<string | null>(null);

  useEffect(() => {
    getMembers().then(setMembers);
    getInvites().then(setInvites);
    getPlan().then(setPlan);
  }, []);

  const admins = useMemo(
    () => members.filter((m) => m.perm === "Owner" || m.perm === "Admin").length,
    [members],
  );

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return members.filter((m) => {
      if (filter === "admin") {
        if (m.perm !== "Owner" && m.perm !== "Admin") return false;
      } else if (filter !== "all" && filter !== "pending" && m.role.toLowerCase() !== filter) {
        return false;
      }
      if (needle) {
        const hay = `${m.name} ${m.email} ${m.role} ${m.perm}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
  }, [members, filter, q]);

  const openInvite = () => { setInviteRole("PM"); setInvitePerm("Member"); setInviteOpen(true); };

  const rowMenuItems = (m: Member): MenuItem[] => [
    { label: "Change role", icon: "team", onClick: () => toast(`Change role for ${m.name.split(" ")[0]}`) },
    { label: "Change permission", icon: "settings", onClick: () => toast(`Change permission for ${m.name.split(" ")[0]}`) },
    { sep: true, label: "" },
    {
      label: "Remove from workspace", icon: "file", danger: true,
      onClick: () => toast(`Removed ${m.name}`),
    },
  ];

  const pad2 = (n: number) => String(n).padStart(2, "0");

  return (
    <div className="view__pad view__pad--wide">
      <div className="phead">
        <div className="phead__title">
          <div className="eyebrow">WORKSPACE</div>
          <h1>Team</h1>
        </div>
        <Button variant="accent" pill onClick={openInvite}>
          <Icon name="plus" size={14} />Invite member
        </Button>
      </div>

      <div className="kpis" style={{ marginBottom: 18 }}>
        <div className="kpi">
          <span className="kpi__l">Members</span>
          <span className="kpi__v">{pad2(members.length)}</span>
        </div>
        <div className="kpi">
          <span className="kpi__l">Admins</span>
          <span className="kpi__v">{pad2(admins)}</span>
        </div>
        <div className="kpi">
          <span className="kpi__l">Pending invites</span>
          <span className="kpi__v">{pad2(invites.length)}</span>
        </div>
        <div className="kpi">
          <span className="kpi__l">Seats used</span>
          <span className="kpi__v">
            {plan?.seatsUsed ?? 0}{" "}
            <span style={{ fontSize: 14, color: "var(--text-3)" }}>/ {plan?.seats ?? 0}</span>
          </span>
        </div>
      </div>

      {plan && (
        <div className="card card--pad row between" style={{ marginBottom: 16, alignItems: "center" }}>
          <div className="col gap1">
            <span className="eyebrow">PLAN</span>
            <span className="strong" style={{ fontSize: "var(--t-subtitle)" }}>
              {plan.name} · {plan.seats} seats
            </span>
            <span className="faint" style={{ fontSize: "var(--t-xs)" }}>{plan.note}</span>
          </div>
          <div className="col gap2" style={{ alignItems: "flex-end" }}>
            <div className="row gap1">
              {Array.from({ length: plan.seats }, (_, i) => (
                <span key={i} style={{
                  width: 16, height: 6, borderRadius: 3, display: "inline-block",
                  background: i < plan.seatsUsed ? "var(--accent)" : "var(--fill-2)",
                }} />
              ))}
            </div>
            <span className="faint mono" style={{ fontSize: "var(--t-xs)" }}>
              {plan.seatsUsed} of {plan.seats} seats used
            </span>
          </div>
        </div>
      )}

      {filter === "pending" ? (
        <PendingTable invites={invites} onResend={() => toast("Invite resent")} onRevoke={() => toast("Invite revoked")} />
      ) : (
        <>
          <div className="search" style={{ width: 280, marginBottom: 12 }}>
            <Icon name="search" size={14} />
            <input
              className="input" placeholder="Search members…"
              value={q} onChange={(e) => setQ(e.target.value)}
            />
          </div>

          {shown.length === 0 ? (
            <div className="empty" style={{ padding: 32, textAlign: "center", color: "var(--text-3)", fontSize: "var(--t-sm)" }}>
              No members match “{q}”.
            </div>
          ) : (
            <table className="tbl tbl--card">
              <thead>
                <tr>
                  <th>Member</th><th>Role</th><th>Permission</th>
                  <th>Status</th><th>Last active</th><th></th>
                </tr>
              </thead>
              <tbody>
                {shown.map((m) => (
                  <tr key={m.id}>
                    <td>
                      <div className="row gap3 person-row" data-person={m.id} style={{ cursor: "pointer" }}>
                        <Avatar name={m.name} />
                        <div className="col">
                          <span className="strong" style={{ fontSize: "var(--t-sm)" }}>{m.name}</span>
                          <span className="mono faint" style={{ fontSize: "var(--t-micro)" }}>{m.email}</span>
                        </div>
                      </div>
                    </td>
                    <td><span className="role-pill">{m.role}</span></td>
                    <td><span style={{ fontSize: "var(--t-sm)", color: "var(--text-2)" }}>{m.perm}</span></td>
                    <td>
                      <span className="status" style={{ fontSize: "var(--t-xs)" }}>
                        <span className={`pres pres--${m.pres}`} />{m.pres}
                      </span>
                    </td>
                    <td className="mono faint" style={{ fontSize: "var(--t-xs)" }}>
                      {m.last}{m.last === "now" ? "" : " ago"}
                    </td>
                    <td className="td-right">
                      <button
                        ref={(el) => { rowBtns.current[m.id] = el; }}
                        className="btn btn--icon btn--ghost btn--sm"
                        onClick={() => setMenuFor((cur) => (cur === m.id ? null : m.id))}
                      >
                        <Icon name="dots" size={15} />
                      </button>
                      <Menu
                        anchorEl={rowBtns.current[m.id] ?? null}
                        open={menuFor === m.id}
                        onClose={() => setMenuFor(null)}
                        items={rowMenuItems(m)}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}

      <Modal
        open={inviteOpen} onClose={() => setInviteOpen(false)}
        eyebrow="INVITE" title="Add a teammate"
        footer={
          <>
            <Button pill onClick={() => setInviteOpen(false)}>Cancel</Button>
            <Button variant="accent" pill onClick={() => { setInviteOpen(false); toast("Invite sent", { kind: "success" }); }}>
              Send invite
            </Button>
          </>
        }
      >
        <div className="col gap4">
          <Field>
            <Label>Work email</Label>
            <Input placeholder="name@acme.co" />
          </Field>
          <div className="row gap3">
            <Field className="grow">
              <Label>Role</Label>
              <Select
                value={inviteRole} onChange={setInviteRole} placeholder="Role"
                options={INVITE_ROLES.map((r) => ({ value: r, label: r }))}
              />
            </Field>
            <Field className="grow">
              <Label>Permission</Label>
              <Select
                value={invitePerm} onChange={setInvitePerm} placeholder="Permission"
                options={PERMISSIONS.map((p) => ({ value: p, label: p }))}
              />
            </Field>
          </div>
        </div>
      </Modal>
    </div>
  );
}

/* Pending-invites view (team.js pendingTable) — a flat `.tbl` (no --card variant
   in the reference here). Shown when the subnav filter is "pending". */
function PendingTable({ invites, onResend, onRevoke }:
  { invites: Invite[]; onResend: () => void; onRevoke: () => void }) {
  return (
    <table className="tbl">
      <thead>
        <tr><th>Email</th><th>Invited as</th><th>Sent</th><th></th></tr>
      </thead>
      <tbody>
        {invites.map((p) => (
          <tr key={p.email}>
            <td className="mono" style={{ fontSize: "var(--t-sm)", color: "var(--text-2)" }}>{p.email}</td>
            <td><span className="role-pill">{p.role}</span></td>
            <td className="mono faint" style={{ fontSize: "var(--t-xs)" }}>{p.when} ago</td>
            <td className="td-right">
              <Button size="sm" onClick={onResend}>Resend</Button>{" "}
              <Button size="sm" variant="ghost" onClick={onRevoke}>Revoke</Button>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
