"use client";
/* SETTINGS — premium account surface, ported from app/js/views/settings.js.
   Reference DOM reproduced with real atmosphor classes: a sticky account-summary
   rail (.set-id) + rich sectioned forms (.set-sec) + a quiet danger zone
   (.set-danger) + a save bar (.savebar) that appears only when a field changes.

   Interactive bits go through atmos-ui — Select (NEVER a native <select>), Switch,
   Segmented, Modal, useToast — and overlays are sharp-cornered by construction.

   The Appearance section drives the app LIVE via the store (useStore): the theme
   control flips `theme` through `toggleTheme`, the density control walks
   `densityLabel` to the picked value through `cycleDensity`. Those changes are
   persisted by the store itself (like the topbar), so they do NOT flip dirty.

   Active section = ?section= URL param, shared with settings/Subnav.tsx. */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Icon from "@/components/Icon";
import {
  Avatar, Button, Field, IconButton, Input, Label, Menu, Modal, Segmented, Select, Switch, useToast,
} from "@/components/atmos-ui";
import { useStore } from "@/lib/store";
import {
  getAccount, getApiKeys, getPanes, getSessions, getWorkflows, getWorkflowTemplates,
  DATA_REGIONS, DATE_FORMATS, LANGUAGES, TIMEZONES, WEEK_STARTS,
  STAGE_CAT_COLORS, WORKFLOW_TYPES,
  type Account, type ApiKey, type Pane, type PaneId, type Session,
  type StageCat, type Workflow, type WorkflowStage, type WorkflowTemplate, type WorkflowType,
} from "@/lib/data/settings";

/* the accent palette (settings.js AccentTheme.COLORS). There is no accent-theme
   port in the React store yet, so the grid highlights a local selection and
   toasts — see the summary note. Every other Appearance control is live. */
const ACCENT_COLORS: { name: string; hex: string; def?: boolean }[] = [
  { name: "Orange", hex: "#ff6300", def: true },
  { name: "Amber", hex: "#f59e0b" }, { name: "Gold", hex: "#d4a017" },
  { name: "Yellow", hex: "#eab308" }, { name: "Lime", hex: "#84cc16" },
  { name: "Green", hex: "#22a55a" }, { name: "Emerald", hex: "#10b981" },
  { name: "Teal", hex: "#14b8a6" }, { name: "Cyan", hex: "#06b6d4" },
  { name: "Sky", hex: "#0ea5e9" }, { name: "Blue", hex: "#2f74e0" },
  { name: "Indigo", hex: "#4f46e5" }, { name: "Violet", hex: "#7c3aed" },
  { name: "Purple", hex: "#9333ea" }, { name: "Magenta", hex: "#c026d3" },
  { name: "Pink", hex: "#ec4899" }, { name: "Rose", hex: "#f43f5e" },
  { name: "Red", hex: "#e23b2e" }, { name: "Crimson", hex: "#c0223a" },
  { name: "Maroon", hex: "#9b2c2c" }, { name: "Brown", hex: "#92592f" },
  { name: "Coral", hex: "#fb6f57" }, { name: "Salmon", hex: "#f4836b" },
  { name: "Olive", hex: "#7a801f" }, { name: "Forest", hex: "#1f7a44" },
  { name: "Mint", hex: "#3ec9a0" }, { name: "Turquoise", hex: "#1ab7b0" },
  { name: "Navy", hex: "#27428a" }, { name: "Slate", hex: "#5a6b85" },
  { name: "Steel", hex: "#5f7a9b" }, { name: "Plum", hex: "#7e417a" },
  { name: "Lavender", hex: "#9b87de" }, { name: "Fuchsia", hex: "#d220a8" },
  { name: "Charcoal", hex: "#3c3a37" },
];

const DENSITY_STEPS = ["Auto", "80%", "90%", "100%"] as const;

export default function SettingsPage() {
  const toast = useToast();
  const router = useRouter();
  const params = useSearchParams();
  const { theme, toggleTheme, densityLabel, cycleDensity, accent, setAccent } = useStore();

  const pane = (params.get("section") ?? "profile") as PaneId;

  /* data */
  const [account, setAccount] = useState<Account | null>(null);
  const [panes, setPanes] = useState<Pane[]>([]);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [keys, setKeys] = useState<ApiKey[]>([]);

  useEffect(() => {
    getAccount().then(setAccount);
    getPanes().then(setPanes);
    getSessions().then(setSessions);
    getApiKeys().then(setKeys);
  }, []);

  /* dirty state — the save bar appears only after a field changes */
  const [dirty, setDirty] = useState(false);
  const mark = useCallback(() => setDirty(true), []);
  useEffect(() => { setDirty(false); }, [pane]); // switching sections resets

  /* accent grid — driven by the store so the whole app recolors live */

  /* density target → walk cycleDensity() until densityLabel matches */
  const [densityTarget, setDensityTarget] = useState<string | null>(null);
  useEffect(() => {
    if (densityTarget == null) return;
    if (densityLabel === densityTarget) { setDensityTarget(null); return; }
    cycleDensity();
  }, [densityTarget, densityLabel, cycleDensity]);

  /* profile / workspace form values (Select reads from state — no native select) */
  const [tz, setTz] = useState(TIMEZONES[0]);
  const [lang, setLang] = useState(LANGUAGES[0]);
  const [dateFmt, setDateFmt] = useState(DATE_FORMATS[0]);
  const [weekStart, setWeekStart] = useState(WEEK_STARTS[0]);
  const [region, setRegion] = useState(DATA_REGIONS[0]);

  /* modals */
  const [newKeyOpen, setNewKeyOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  const activePane = useMemo(() => panes.find((p) => p.id === pane), [panes, pane]);
  const paneLabel = activePane?.label ?? "Settings";
  const paneDesc = activePane?.desc ?? "";

  const onField = (setter: (v: string) => void) => (v: string) => { setter(v); mark(); };
  const save = () => { setDirty(false); toast("Settings saved", { kind: "success" }); };
  const cancel = () => setDirty(false);

  return (
    <div className="view__pad set">
      <div className="phead set__head">
        <div className="phead__title">
          <div className="eyebrow">WORKSPACE SETTINGS</div>
          <h1>{paneLabel}</h1>
          <div className="phead__sub">{paneDesc}</div>
        </div>
      </div>

      <div className="set-grid">
        <aside className="set-aside">
          {account && <AccountCard account={account} onPlan={() => router.push("/billing")} />}
        </aside>

        <div className="set-main">
          {pane === "profile" && account && (
            <ProfilePane
              account={account}
              tz={tz} lang={lang} dateFmt={dateFmt} weekStart={weekStart}
              onName={mark} onRole={mark} onEmail={mark}
              onTz={onField(setTz)} onLang={onField(setLang)}
              onDateFmt={onField(setDateFmt)} onWeekStart={onField(setWeekStart)}
              onPhoto={() => toast("Choose a new profile photo")}
            />
          )}

          {pane === "appearance" && (
            <AppearancePane
              theme={theme}
              onTheme={(t) => { if (t !== theme) toggleTheme(); }}
              densityLabel={densityLabel}
              onDensity={setDensityTarget}
              accent={accent}
              onAccent={(hex) => { setAccent(hex); toast("Accent color updated", { kind: "accent" }); }}
            />
          )}

          {pane === "workspace" && (
            <WorkspacePane
              region={region} onRegion={onField(setRegion)}
              onName={mark} onUrl={mark}
              onToggle={mark}
              onDelete={() => setDeleteOpen(true)}
            />
          )}

          {pane === "workflows" && <WorkflowsPane />}

          {pane === "notifications" && <NotificationsPane onToggle={mark} />}

          {pane === "security" && (
            <SecurityPane
              sessions={sessions}
              onToggle={mark}
              onRevoke={(id) => { toast("Session revoked", { kind: "success" }); setSessions((s) => s.filter((x) => x.id !== id)); }}
              onSignoutAll={() => toast("Signed out of all other sessions", { kind: "success" })}
            />
          )}

          {pane === "api" && (
            <ApiPane
              keys={keys}
              onRevoke={(id) => { toast("API key revoked", { kind: "danger" }); setKeys((k) => k.filter((x) => x.id !== id)); }}
              onNew={() => setNewKeyOpen(true)}
            />
          )}
        </div>
      </div>

      {/* save bar — slides up only when dirty (transform, exactly like the reference) */}
      <div className="savebar" style={{ transform: `translate(-50%, ${dirty ? "0" : "160%"})` }}>
        <span className="savebar__dot" />
        <span className="savebar__t">Unsaved changes</span>
        <div className="row gap2">
          <Button pill onClick={cancel}>Cancel</Button>
          <Button variant="accent" pill onClick={save}>Save changes</Button>
        </div>
      </div>

      {/* create API key */}
      <NewKeyModal
        open={newKeyOpen}
        onClose={() => setNewKeyOpen(false)}
        onCreate={() => { setNewKeyOpen(false); toast("API key created", { kind: "success" }); }}
      />

      {/* delete workspace */}
      <DeleteWorkspaceModal
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        onConfirm={() => { setDeleteOpen(false); toast("Workspace deletion requested (prototype)", { kind: "danger" }); }}
      />
    </div>
  );
}

/* -------------------------------------------------- account summary rail ---- */
function AccountCard({ account, onPlan }: { account: Account; onPlan: () => void }) {
  return (
    <div className="set-id">
      <div className="set-id__top">
        <Avatar name={account.name} size="xl" />
        <div className="set-id__who">
          <span className="set-id__name">{account.name}</span>
          <span className="set-id__role">{account.role}</span>
          <span className="status set-id__on" style={{ fontSize: "var(--t-2xs)", marginTop: 5 }}>
            <span className="dot dot--success" />Online
          </span>
        </div>
      </div>
      <div className="set-id__rows">
        <MetaRow label="Email" value={account.email} mono />
        <MetaRow label="Workspace" value={account.workspace} />
        <button className="set-id__row set-id__row--link" onClick={onPlan}>
          <span className="set-id__l">Plan</span>
          <span className="set-id__v">
            <span className="set-id__plan">{account.plan}</span>
            <Icon name="chevRight" size={13} />
          </span>
        </button>
        <MetaRow label="Data region" value={account.region} mono />
        <MetaRow label="Member since" value={account.since} mono />
      </div>
      <div className="set-id__sec">
        <span className="set-id__chip"><span className="dot dot--success" />2FA on</span>
        <span className="set-id__chip set-id__chip--off">SSO off</span>
      </div>
    </div>
  );
}
function MetaRow({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="set-id__row">
      <span className="set-id__l">{label}</span>
      <span className={`set-id__v ${mono ? "mono" : ""}`}>{value}</span>
    </div>
  );
}

/* ------------------------------------------------------- section helpers ---- */
function Section({ title, desc, children }: { title: string; desc?: string; children: ReactNode }) {
  return (
    <div className="set-sec">
      <div className="set-sec__head">
        <h3>{title}</h3>
        {desc && <p className="set-sec__desc">{desc}</p>}
      </div>
      {children}
    </div>
  );
}

function ToggleRow({ label, desc, defaultOn, onToggle }:
  { label: string; desc: string; defaultOn: boolean; onToggle: () => void }) {
  const [on, setOn] = useState(defaultOn);
  return (
    <div className="set-row">
      <div className="col gap1">
        <span className="strong" style={{ fontSize: "var(--t-sm)" }}>{label}</span>
        <span className="faint" style={{ fontSize: "var(--t-xs)" }}>{desc}</span>
      </div>
      <Switch checked={on} onChange={(v) => { setOn(v); onToggle(); }} />
    </div>
  );
}

function TextField({ label, defaultValue, onDirty }:
  { label: string; defaultValue: string; onDirty: () => void }) {
  const [v, setV] = useState(defaultValue);
  return (
    <Field>
      <Label>{label}</Label>
      <Input value={v} onChange={(e) => { setV(e.target.value); onDirty(); }} />
    </Field>
  );
}

function SelectField({ label, value, options, onChange }:
  { label: string; value: string; options: string[]; onChange: (v: string) => void }) {
  return (
    <Field>
      <Label>{label}</Label>
      <Select value={value} onChange={onChange} options={options.map((o) => ({ value: o, label: o }))} />
    </Field>
  );
}

/* -------------------------------------------------------------- Profile ----- */
function ProfilePane({
  account, tz, lang, dateFmt, weekStart,
  onName, onRole, onEmail, onTz, onLang, onDateFmt, onWeekStart, onPhoto,
}: {
  account: Account; tz: string; lang: string; dateFmt: string; weekStart: string;
  onName: () => void; onRole: () => void; onEmail: () => void;
  onTz: (v: string) => void; onLang: (v: string) => void;
  onDateFmt: (v: string) => void; onWeekStart: (v: string) => void;
  onPhoto: () => void;
}) {
  return (
    <>
      <Section title="Identity" desc="How you appear across the workspace">
        <div className="set-photo">
          <Avatar name={account.name} size="xl" />
          <div className="col gap1">
            <Button size="sm" onClick={onPhoto}>Change photo</Button>
            <span className="faint" style={{ fontSize: "var(--t-2xs)" }}>JPG, PNG or GIF · up to 4 MB</span>
          </div>
        </div>
        <div className="set-2col">
          <TextField label="Full name" defaultValue={account.name} onDirty={onName} />
          <TextField label="Role" defaultValue={account.role} onDirty={onRole} />
        </div>
        <TextField label="Work email" defaultValue={account.email} onDirty={onEmail} />
      </Section>

      <Section title="Regional" desc="Localization for dates, times and language">
        <div className="set-2col">
          <SelectField label="Time zone" value={tz} options={TIMEZONES} onChange={onTz} />
          <SelectField label="Language" value={lang} options={LANGUAGES} onChange={onLang} />
        </div>
        <div className="set-2col">
          <SelectField label="Date format" value={dateFmt} options={DATE_FORMATS} onChange={onDateFmt} />
          <SelectField label="Start of week" value={weekStart} options={WEEK_STARTS} onChange={onWeekStart} />
        </div>
      </Section>
    </>
  );
}

/* ----------------------------------------------------------- Appearance ----- */
function AppearancePane({
  theme, onTheme, densityLabel, onDensity, accent, onAccent,
}: {
  theme: string; onTheme: (t: string) => void;
  densityLabel: string; onDensity: (v: string) => void;
  accent: string; onAccent: (hex: string) => void;
}) {
  return (
    <>
      <Section title="Theme" desc="Choose a light or dark surface for the whole product">
        <div className="seg seg--box set-seg">
          <Segmented
            value={theme}
            onChange={onTheme}
            items={[{ value: "light", label: "Light" }, { value: "dark", label: "Dark" }]}
          />
        </div>
      </Section>

      <Section
        title="Accent color"
        desc="One accent color across the product. Only the accent changes — every other surface, text and tone stays exactly the same."
      >
        <div className="cgrid">
          {ACCENT_COLORS.map((c) => {
            const on = c.hex.toLowerCase() === accent.toLowerCase();
            return (
              <button
                key={c.hex}
                type="button"
                className={`cswatch ${on ? "cswatch--on" : ""}`}
                title={c.name}
                aria-pressed={on}
                onClick={() => onAccent(c.hex)}
              >
                <span className="cswatch__dot" style={{ background: c.hex }}>
                  {on && <Icon name="check" size={12} />}
                </span>
                <span className="cswatch__name">
                  {c.name}{c.def && <span className="faint"> · default</span>}
                </span>
              </button>
            );
          })}
        </div>
      </Section>

      <Section title="Display density" desc="Scale the interface to fit your screen. Auto adapts to the window size.">
        <div className="seg seg--box set-seg">
          <Segmented
            value={densityLabel}
            onChange={onDensity}
            items={DENSITY_STEPS.map((d) => ({ value: d, label: d === "Auto" ? "Auto" : d }))}
          />
        </div>
      </Section>
    </>
  );
}

/* ----------------------------------------------------------- Workspace ------ */
function DangerZone({ title, desc, onDelete }:
  { title: string; desc: string; onDelete: () => void }) {
  return (
    <div className="set-danger">
      <div className="col gap1">
        <span className="set-danger__t">{title}</span>
        <span className="faint" style={{ fontSize: "var(--t-xs)" }}>{desc}</span>
      </div>
      <Button variant="danger" pill onClick={onDelete}>Delete</Button>
    </div>
  );
}
function WorkspacePane({
  region, onRegion, onName, onUrl, onToggle, onDelete,
}: {
  region: string; onRegion: (v: string) => void;
  onName: () => void; onUrl: () => void; onToggle: () => void; onDelete: () => void;
}) {
  return (
    <>
      <Section title="General" desc="How this workspace is identified across the product">
        <div className="set-2col">
          <TextField label="Workspace name" defaultValue="Acme Capital · Diligence" onDirty={onName} />
          <SelectField label="Data region" value={region} options={DATA_REGIONS} onChange={onRegion} />
        </div>
        <TextField label="Workspace URL" defaultValue="acme-diligence" onDirty={onUrl} />
      </Section>

      <Section title="Automation" desc="Control how much the agents do on their own">
        <ToggleRow label="Autopilot" desc="Agents act without manual approval" defaultOn onToggle={onToggle} />
        <ToggleRow label="Require citations" desc="Every claim must link to a source" defaultOn={false} onToggle={onToggle} />
        <ToggleRow label="Auto-archive stale initiatives" desc="Archive after 90 days of no activity" defaultOn={false} onToggle={onToggle} />
      </Section>

      <DangerZone
        title="Delete workspace"
        desc="Permanently remove this workspace and all of its data."
        onDelete={onDelete}
      />
    </>
  );
}

/* -------------------------------------------------------- Notifications ----- */
function NotificationsPane({ onToggle }: { onToggle: () => void }) {
  return (
    <>
      <Section title="Activity" desc="Real-time alerts as work happens">
        <ToggleRow label="Meeting captures" desc="Notify when a meeting produces signals" defaultOn onToggle={onToggle} />
        <ToggleRow label="Confidence thresholds" desc="Notify when an initiative becomes decision-ready" defaultOn onToggle={onToggle} />
        <ToggleRow label="Mentions" desc="Notify when someone @mentions you" defaultOn onToggle={onToggle} />
      </Section>
      <Section title="Summaries" desc="Periodic digests, delivered by email">
        <ToggleRow label="Weekly digest" desc="A Monday summary of pipeline movement" defaultOn={false} onToggle={onToggle} />
        <ToggleRow label="Monthly report" desc="A roll-up of decisions and outcomes" defaultOn onToggle={onToggle} />
      </Section>
    </>
  );
}

/* ------------------------------------------------------------- Security ----- */
function SecurityPane({
  sessions, onToggle, onRevoke, onSignoutAll,
}: {
  sessions: Session[]; onToggle: () => void;
  onRevoke: (id: string) => void; onSignoutAll: () => void;
}) {
  return (
    <>
      <Section title="Authentication" desc="Protect access to the workspace">
        <ToggleRow label="Two-factor authentication" desc="Require a second factor at sign-in" defaultOn onToggle={onToggle} />
        <ToggleRow label="SSO enforcement" desc="Require SSO for all members" defaultOn={false} onToggle={onToggle} />
        <ToggleRow label="Idle session timeout" desc="Sign out idle sessions after 8 hours" defaultOn onToggle={onToggle} />
      </Section>
      <Section title="Active sessions" desc="Devices currently signed in to your account">
        {sessions.map((s) => (
          <div className="set-row" key={s.id}>
            <div className="row gap3">
              <span className="set-dev"><Icon name={s.phone ? "card" : "grid"} size={15} /></span>
              <div className="col gap1">
                <span className="strong" style={{ fontSize: "var(--t-sm)" }}>{s.device}</span>
                <span className="mono faint" style={{ fontSize: "var(--t-2xs)" }}>{s.location} · {s.when}</span>
              </div>
            </div>
            {s.current
              ? <span className="set-cur-tag">This device</span>
              : <Button size="sm" variant="ghost" onClick={() => onRevoke(s.id)}>Revoke</Button>}
          </div>
        ))}
        <Button size="sm" variant="danger" style={{ marginTop: 14 }} onClick={onSignoutAll}>
          <Icon name="bolt" size={13} />Sign out everywhere
        </Button>
      </Section>
    </>
  );
}

/* ----------------------------------------------------------------- API ------ */
function ApiPane({ keys, onRevoke, onNew }:
  { keys: ApiKey[]; onRevoke: (id: string) => void; onNew: () => void }) {
  return (
    <Section title="API keys" desc="Programmatic access to your workspace">
      {keys.map((k) => (
        <div className="set-row" key={k.id}>
          <div className="row gap3">
            <span className="set-dev"><Icon name="bolt" size={15} /></span>
            <div className="col gap1">
              <span className="strong" style={{ fontSize: "var(--t-sm)" }}>
                {k.name}{" "}
                <span className="mono faint" style={{ fontWeight: 400 }}>{k.token}</span>
              </span>
              <span className="faint" style={{ fontSize: "var(--t-2xs)" }}>{k.meta}</span>
            </div>
          </div>
          <Button size="sm" variant="danger" onClick={() => onRevoke(k.id)}>Revoke</Button>
        </div>
      ))}
      <Button pill style={{ marginTop: 14 }} onClick={onNew}>
        <Icon name="plus" size={14} />Create key
      </Button>
    </Section>
  );
}

/* ----------------------------------------------------------- Workflows ------
   The typed stage-ladder editor, moved here from the product Settings page.
   Each workflow = a task TYPE (initiatives.js TYPE toggle) with an ordered set
   of STAGES (the ladder the Act board consumes). Static structure uses the real
   .wfm-* classes (act.css); every interactive control routes through atmos-ui
   (Menu, IconButton, Button). Reproduces the reference wfmBody() behavior:
   rename workflow, switch type, duplicate / delete workflow, and per-stage
   rename / reorder / recolor / remove + add-stage + add-workflow. */

let SEED = 5000;
const uid = (p: string) => `${p}${SEED++}`;

function WorkflowsPane() {
  const toast = useToast();
  const [flows, setFlows] = useState<Workflow[]>([]);
  const [templates, setTemplates] = useState<WorkflowTemplate[]>([]);

  useEffect(() => {
    getWorkflows().then(setFlows);
    getWorkflowTemplates().then(setTemplates);
  }, []);

  /* mutate helper — replace one workflow by id with a producer's result */
  const patch = (id: string, fn: (wf: Workflow) => Workflow) =>
    setFlows((fs) => fs.map((wf) => (wf.id === id ? fn(wf) : wf)));

  const rename = (id: string, name: string) =>
    patch(id, (wf) => ({ ...wf, name: name.trim() || wf.name }));

  const retype = (id: string, type: WorkflowType) => patch(id, (wf) => ({ ...wf, type }));

  const duplicate = (id: string) =>
    setFlows((fs) => {
      const wf = fs.find((x) => x.id === id);
      if (!wf) return fs;
      const copy: Workflow = {
        ...wf, id: uid("wf"), name: `${wf.name} copy`,
        stages: wf.stages.map((s) => ({ ...s, id: uid("s") })),
      };
      const i = fs.findIndex((x) => x.id === id);
      const next = fs.slice();
      next.splice(i + 1, 0, copy);
      return next;
    });

  const remove = (id: string) =>
    setFlows((fs) => {
      if (fs.length <= 1) { toast("Keep at least one workflow", { kind: "danger" }); return fs; }
      return fs.filter((x) => x.id !== id);
    });

  /* stage ops */
  const addStage = (id: string) =>
    patch(id, (wf) => ({ ...wf, stages: [...wf.stages, { id: uid("s"), name: "New stage", cat: "active" }] }));

  const renameStage = (id: string, sid: string, name: string) =>
    patch(id, (wf) => ({ ...wf, stages: wf.stages.map((s) => (s.id === sid ? { ...s, name: name.trim() || s.name } : s)) }));

  const recolorStage = (id: string, sid: string, cat: StageCat) =>
    patch(id, (wf) => ({ ...wf, stages: wf.stages.map((s) => (s.id === sid ? { ...s, cat } : s)) }));

  const moveStage = (id: string, sid: string, dir: -1 | 1) =>
    patch(id, (wf) => {
      const i = wf.stages.findIndex((s) => s.id === sid);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= wf.stages.length) return wf;
      const stages = wf.stages.slice();
      [stages[i], stages[j]] = [stages[j], stages[i]];
      return { ...wf, stages };
    });

  const removeStage = (id: string, sid: string) =>
    patch(id, (wf) => {
      if (wf.stages.length <= 2) { toast("A workflow needs at least 2 stages", { kind: "danger" }); return wf; }
      return { ...wf, stages: wf.stages.filter((s) => s.id !== sid) };
    });

  /* add workflow — blank, or a copy of a template */
  const addBlank = () =>
    setFlows((fs) => [...fs, {
      id: uid("wf"), name: "Custom workflow", type: "custom", icon: "node",
      desc: "A custom flow.",
      stages: [
        { id: uid("s"), name: "To Do", cat: "todo" },
        { id: uid("s"), name: "In Progress", cat: "active" },
        { id: uid("s"), name: "Done", cat: "done" },
      ],
    }]);

  const addTemplate = (tpl: WorkflowTemplate) => {
    setFlows((fs) => [...fs, {
      id: uid("wf"), name: tpl.name, type: tpl.type, icon: tpl.icon, desc: tpl.desc,
      stages: tpl.stages.map((s) => ({ ...s, id: uid("s") })),
    }]);
    toast(`${tpl.name} added`, { kind: "success" });
  };

  return (
    <Section
      title="Workflows"
      desc="Each workflow is a task type with an ordered ladder of stages. Every initiative’s Act board follows the ladder you set here — stages flow top to bottom."
    >
      <div className="wfm-list">
        {flows.map((wf) => (
          <WorkflowRow
            key={wf.id}
            wf={wf}
            onRename={(n) => rename(wf.id, n)}
            onRetype={(t) => retype(wf.id, t)}
            onDuplicate={() => duplicate(wf.id)}
            onDelete={() => remove(wf.id)}
            onAddStage={() => addStage(wf.id)}
            onRenameStage={(sid, n) => renameStage(wf.id, sid, n)}
            onRecolorStage={(sid, c) => recolorStage(wf.id, sid, c)}
            onMoveStage={(sid, d) => moveStage(wf.id, sid, d)}
            onRemoveStage={(sid) => removeStage(wf.id, sid)}
          />
        ))}
      </div>

      <div className="wfm-foot">
        <AddFromTemplate templates={templates} onPick={addTemplate} />
        <Button size="sm" onClick={addBlank}>
          <Icon name="plus" size={13} />New blank workflow
        </Button>
      </div>
    </Section>
  );
}

const CAT_LABEL: Record<StageCat, string> = { todo: "To do", active: "Active", done: "Done" };
const CAT_ORDER: StageCat[] = ["todo", "active", "done"];

function WorkflowRow({
  wf, onRename, onRetype, onDuplicate, onDelete,
  onAddStage, onRenameStage, onRecolorStage, onMoveStage, onRemoveStage,
}: {
  wf: Workflow;
  onRename: (name: string) => void;
  onRetype: (t: WorkflowType) => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onAddStage: () => void;
  onRenameStage: (sid: string, name: string) => void;
  onRecolorStage: (sid: string, cat: StageCat) => void;
  onMoveStage: (sid: string, dir: -1 | 1) => void;
  onRemoveStage: (sid: string) => void;
}) {
  return (
    <div className="wfm-row">
      <div className="wfm-row__h">
        <span className="wfm-ic"><Icon name={wf.icon} size={16} /></span>
        <input
          className="wfm-name"
          defaultValue={wf.name}
          key={wf.name}
          onBlur={(e) => onRename(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
        />
        <span className="wfm-type">
          {WORKFLOW_TYPES.map((t) => (
            <button
              key={t.value}
              className={wf.type === t.value ? "is-on" : ""}
              onClick={() => onRetype(t.value)}
            >
              {t.short}
            </button>
          ))}
        </span>
        <span className="wfm-row__acts">
          <IconButton size="sm" title="Duplicate" onClick={onDuplicate}><Icon name="copy" size={13} /></IconButton>
          <IconButton size="sm" title="Delete" onClick={onDelete}><Icon name="trash" size={13} /></IconButton>
        </span>
      </div>

      <div className="wfm-diagram">
        <div className="wfm-states">
          {wf.stages.map((s, i) => (
            <StageRow
              key={s.id}
              stage={s}
              first={i === 0}
              last={i === wf.stages.length - 1}
              next={i < wf.stages.length - 1 ? wf.stages[i + 1] : undefined}
              onRename={(n) => onRenameStage(s.id, n)}
              onRecolor={(c) => onRecolorStage(s.id, c)}
              onMove={(d) => onMoveStage(s.id, d)}
              onRemove={() => onRemoveStage(s.id)}
            />
          ))}
        </div>
        <button className="wfm-addstage" onClick={onAddStage}>
          <Icon name="plus" size={12} />Add stage
        </button>
      </div>
    </div>
  );
}

function StageRow({
  stage, first, last, next, onRename, onRecolor, onMove, onRemove,
}: {
  stage: WorkflowStage;
  first: boolean;
  last: boolean;
  next?: WorkflowStage;
  onRename: (name: string) => void;
  onRecolor: (cat: StageCat) => void;
  onMove: (dir: -1 | 1) => void;
  onRemove: () => void;
}) {
  const dotRef = useRef<HTMLButtonElement>(null);
  const [catOpen, setCatOpen] = useState(false);

  return (
    <div className="wfm-st">
      <button
        ref={dotRef}
        className="wfm-stage__dot"
        style={{ background: STAGE_CAT_COLORS[stage.cat] }}
        title={`${CAT_LABEL[stage.cat]} — click to change`}
        onClick={() => setCatOpen(true)}
      />
      <Menu
        anchorEl={dotRef.current}
        open={catOpen}
        onClose={() => setCatOpen(false)}
        items={CAT_ORDER.map((c) => ({
          label: CAT_LABEL[c], dot: STAGE_CAT_COLORS[c], selected: stage.cat === c,
          onClick: () => onRecolor(c),
        }))}
      />
      <input
        className="wfm-st__name"
        defaultValue={stage.name}
        key={stage.name}
        onBlur={(e) => onRename(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
      />
      <span className="wfm-st__arrows">
        {next && (
          <>
            <Icon name="arrowR" size={12} />
            <span className="wfm-tchip">{next.name}</span>
          </>
        )}
      </span>
      <button className="wfm-st__rm" title="Move up" disabled={first} onClick={() => onMove(-1)}
        style={first ? { opacity: 0.3, cursor: "default" } : undefined}>
        <Icon name="arrowUp" size={12} />
      </button>
      <button className="wfm-st__rm" title="Move down" disabled={last} onClick={() => onMove(1)}
        style={last ? { opacity: 0.3, cursor: "default" } : undefined}>
        <Icon name="arrowDn" size={12} />
      </button>
      <button className="wfm-st__rm" title="Remove stage" onClick={onRemove}>
        <Icon name="x" size={12} />
      </button>
    </div>
  );
}

function AddFromTemplate({ templates, onPick }:
  { templates: WorkflowTemplate[]; onPick: (t: WorkflowTemplate) => void }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const shortOf = (t: WorkflowType) => WORKFLOW_TYPES.find((x) => x.value === t)?.short ?? "Custom";
  return (
    <>
      <Button size="sm" onClick={(e) => setAnchor(e.currentTarget)}>
        <Icon name="plus" size={13} />Add from template<Icon name="chevDown" size={10} />
      </Button>
      <Menu
        anchorEl={anchor}
        open={!!anchor}
        onClose={() => setAnchor(null)}
        items={templates.map((t) => ({
          label: t.name,
          sub: t.official ? `${shortOf(t.type)} · Official` : shortOf(t.type),
          icon: t.icon,
          onClick: () => onPick(t),
        }))}
      />
    </>
  );
}

/* -------------------------------------------------------------- modals ------ */
function NewKeyModal({ open, onClose, onCreate }:
  { open: boolean; onClose: () => void; onCreate: () => void }) {
  const [name, setName] = useState("");
  const [env, setEnv] = useState("Live");
  useEffect(() => { if (open) { setName(""); setEnv("Live"); } }, [open]);
  return (
    <Modal
      open={open} onClose={onClose} eyebrow="API" title="Create API key"
      footer={
        <>
          <Button pill onClick={onClose}>Cancel</Button>
          <Button variant="accent" pill onClick={onCreate}>Create key</Button>
        </>
      }
    >
      <div className="col gap4">
        <Field>
          <Label>Name</Label>
          <Input placeholder="e.g. Production ingest" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field>
          <Label>Environment</Label>
          <Select
            value={env} onChange={setEnv}
            options={[{ value: "Live", label: "Live" }, { value: "Test", label: "Test" }]}
          />
        </Field>
        <p className="bill__note mono faint">The key is shown once at creation. Store it somewhere safe.</p>
      </div>
    </Modal>
  );
}

function DeleteWorkspaceModal({ open, onClose, onConfirm }:
  { open: boolean; onClose: () => void; onConfirm: () => void }) {
  const [confirm, setConfirm] = useState("");
  useEffect(() => { if (open) setConfirm(""); }, [open]);
  const ok = confirm.trim().toUpperCase() === "DELETE";
  return (
    <Modal
      open={open} onClose={onClose} eyebrow="DELETE WORKSPACE" title="Delete this workspace?"
      footer={
        <>
          <Button pill onClick={onClose}>Cancel</Button>
          <Button variant="danger" pill disabled={!ok} onClick={onConfirm}>Delete workspace</Button>
        </>
      }
    >
      <p className="faint" style={{ fontSize: "var(--t-sm)", lineHeight: 1.6 }}>
        This permanently removes the workspace and all of its data. This can&apos;t be undone. Type{" "}
        <b className="strong">DELETE</b> to confirm.
      </p>
      <div className="field" style={{ marginTop: 12 }}>
        <Input value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder="DELETE" autoComplete="off" autoFocus />
      </div>
    </Modal>
  );
}
