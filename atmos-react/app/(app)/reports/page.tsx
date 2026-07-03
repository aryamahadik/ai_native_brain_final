"use client";
/* REPORTS — downloadable cited-synthesis reports, as a flat list of rows.
   Faithful port of app/js/views/reports.js. */
import { useEffect, useMemo, useRef, useState } from "react";
import Icon from "@/components/Icon";
import {
  Avatar, Button, Field, FileBadge, Input, Label, Menu, Modal, Select, Textarea,
  useFileViewer, useToast, type MenuItem,
} from "@/components/atmos-ui";
import { getMembers, type Member } from "@/lib/data";
import { getReports, REPORT_CATS, type Report, type ReportCat } from "@/lib/data/reports";

/* Local glyphs for icons not yet in the shared Icon.tsx set, ported verbatim from
   app/js/icons.js so they match the reference exactly. Shared Icon.tsx is left
   untouched per the migration rules. */
function Glyph({ name, size = 16 }: { name: "refresh" | "upload" | "dots"; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" style={{ flex: "none" }} aria-hidden>
      {name === "refresh" && (<><path d="M20 11a8 8 0 1 0-.7 4" /><path d="M20 4v5h-5" /></>)}
      {name === "upload" && (<><path d="M12 16V5M8 9l4-4 4 4" /><path d="M5 19h14" /></>)}
      {name === "dots" && (<>
        <circle cx="5" cy="12" r="1.4" fill="currentColor" stroke="none" />
        <circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none" />
        <circle cx="19" cy="12" r="1.4" fill="currentColor" stroke="none" />
      </>)}
    </svg>
  );
}

/* fresh evidence shifts confidence — drift toward the stronger end, round to 1dp. */
const drift = (c: number) => Math.min(9.8, Math.round((c + (9 - c) * 0.35) * 10) / 10);
const confCls = (c: number) => (c >= 7 ? "ini-conf__n--ready" : c < 5 ? "ini-conf__n--low" : "");

export default function ReportsPage() {
  const toast = useToast();
  const openFile = useFileViewer();
  const [reports, setReports] = useState<Report[]>([]);
  const [members, setMembers] = useState<Record<string, Member>>({});
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const [newOpen, setNewOpen] = useState(false);

  const [menuFor, setMenuFor] = useState<string | null>(null);
  const menuAnchor = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    getReports().then(setReports);
    getMembers().then((ms) => setMembers(Object.fromEntries(ms.map((m) => [m.id, m]))));
  }, []);

  const memberName = (id: string) => members[id]?.name ?? id;
  const memberList = useMemo(() => Object.values(members), [members]);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return reports.filter((r) => {
      if (needle && `${r.title} ${r.cat} ${memberName(r.by)}`.toLowerCase().indexOf(needle) < 0) return false;
      return true;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reports, q, members]);

  /* Re-synthesise a single report against the latest underlying data. */
  function regenerate(id: string) {
    const r = reports.find((x) => x.id === id);
    if (!r || busy.has(id)) return;
    setBusy((s) => new Set(s).add(id));
    toast(`Regenerating “${r.title}” against latest data…`);
    setTimeout(() => {
      const conf = drift(r.conf);
      setReports((rs) => rs.map((x) => (x.id === id ? { ...x, when: "Just now", conf } : x)));
      setFresh((s) => new Set(s).add(id));
      setBusy((s) => { const n = new Set(s); n.delete(id); return n; });
      toast(`“${r.title}” regenerated · confidence ${conf.toFixed(1)}/10`, { kind: "accent" });
    }, 1300);
  }

  function download(r: Report) {
    toast(`Downloading ${r.title}.pdf`, { kind: "accent" });
  }

  /* The reference opens U.fileViewer({name, kind, size, by}); wire to the shared
     FileViewer overlay so the cited PDF actually previews. */
  function openReport(r: Report) {
    openFile({ name: `${r.title}.pdf`, ext: r.kind, size: r.size, by: memberName(r.by) });
  }

  function deleteReport(id: string) {
    const r = reports.find((x) => x.id === id);
    setReports((rs) => rs.filter((x) => x.id !== id));
    if (r) toast(`Deleted “${r.title}”`, { kind: "danger" });
  }

  /* Synthesise a brand-new report from the modal and prepend it to the list. */
  function addReport(title: string, cat: ReportCat, by: string) {
    const id = "r" + (Date.now() % 100000);
    const rec: Report = { id, title, conf: 6.5, by, when: "Just now", size: "—", kind: "pdf", cat };
    setReports((rs) => [rec, ...rs]);
    setFresh((s) => new Set(s).add(id));
    setNewOpen(false);
    toast(`Synthesising “${title}”…`, { kind: "accent" });
  }

  const rowMenu = (id: string): MenuItem[] => [
    { label: "Open", icon: "eye", onClick: () => { const r = reports.find((x) => x.id === id); if (r) openReport(r); } },
    { label: "Download PDF", icon: "upload", onClick: () => { const r = reports.find((x) => x.id === id); if (r) download(r); } },
    { label: "Regenerate from latest", icon: "refresh", onClick: () => regenerate(id) },
    { sep: true, label: "" },
    { label: "Delete", icon: "trash", danger: true, onClick: () => deleteReport(id) },
  ];

  return (
    <div className="view__pad view__pad--wide">
      <div className="phead">
        <div className="phead__title">
          <div className="eyebrow">SYNTHESIS</div>
          <h1>Reports</h1>
          <div className="phead__sub">
            <span className="num">{reports.length}</span>
            <span>reports</span>
            <span>·</span>
            <span>cited &amp; downloadable</span>
          </div>
        </div>
        <button className="btn btn--accent btn--pill" data-new onClick={() => setNewOpen(true)}>
          <Icon name="spark" size={14} />New report
        </button>
      </div>

      <div className="search" style={{ width: 300, marginBottom: 12 }}>
        <Icon name="search" size={14} />
        <input
          className="input"
          placeholder="Search reports…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </div>

      {rows.length === 0 ? (
        <div className="empty" style={{ padding: 32, textAlign: "center", color: "var(--text-3)", fontSize: "var(--t-sm)" }}>
          No reports match “{q}”.
        </div>
      ) : (
        <table className="tbl tbl--card">
          <thead>
            <tr>
              <th>Report</th>
              <th>Confidence</th>
              <th>Author</th>
              <th>Generated</th>
              <th className="td-right">Size</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} style={{ cursor: "pointer" }} onClick={() => openReport(r)}>
                <td>
                  <div className="row gap3">
                    <FileBadge ext={r.kind} size={30} />
                    <div className="col">
                      <span className="strong" style={{ fontSize: "var(--t-sm)" }}>{r.title}</span>
                      <span className="mono faint" style={{ fontSize: "var(--t-micro)" }}>
                        {r.cat.toUpperCase()} · {r.kind.toUpperCase()}
                      </span>
                    </div>
                  </div>
                </td>
                <td>
                  <span className="ini-conf">
                    <span className={`ini-conf__n ${confCls(r.conf)}`}>{r.conf.toFixed(1)}</span>
                    <span className="faint mono" style={{ fontSize: 9 }}>R/10</span>
                  </span>
                </td>
                <td>
                  <span className="row gap2">
                    <Avatar name={memberName(r.by)} size="sm" />
                    <span style={{ fontSize: "var(--t-xs)", color: "var(--text-2)" }}>
                      {memberName(r.by).split(" ")[0]}
                    </span>
                  </span>
                </td>
                <td className="mono faint" style={{ fontSize: "var(--t-xs)" }}>
                  {r.when}
                  {fresh.has(r.id) && (
                    <> <span className="chip chip--mono chip--accent" style={{ fontSize: 9, padding: "1px 5px" }}>UPDATED</span></>
                  )}
                </td>
                <td className="td-right td-num muted">{r.size}</td>
                <td className="td-right">
                  <div className="row gap1" style={{ justifyContent: "flex-end" }}>
                    <button
                      className="btn btn--icon btn--ghost btn--sm"
                      disabled={busy.has(r.id)}
                      title={busy.has(r.id) ? "Regenerating…" : "Regenerate from latest data"}
                      onClick={(e) => { e.stopPropagation(); regenerate(r.id); }}
                    >
                      {busy.has(r.id) ? (
                        <span className="spin" style={{ display: "inline-flex" }}><Glyph name="refresh" size={13} /></span>
                      ) : (
                        <Glyph name="refresh" size={13} />
                      )}
                    </button>
                    <button className="btn btn--sm" onClick={(e) => { e.stopPropagation(); download(r); }}>
                      <Glyph name="upload" size={13} />Download
                    </button>
                    <button
                      className="btn btn--icon btn--ghost btn--sm"
                      ref={menuFor === r.id ? menuAnchor : undefined}
                      onClick={(e) => { e.stopPropagation(); menuAnchor.current = e.currentTarget; setMenuFor(r.id); }}
                    >
                      <Glyph name="dots" size={15} />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <Menu
        anchorEl={menuAnchor.current}
        open={menuFor !== null}
        onClose={() => setMenuFor(null)}
        items={menuFor ? rowMenu(menuFor) : []}
      />

      <NewReportModal
        open={newOpen}
        members={memberList}
        onClose={() => setNewOpen(false)}
        onCreate={addReport}
      />
    </div>
  );
}

/* NEW REPORT — the reference calls w.openNewReport(); here a real create modal
   (name, topic, author) synthesises a fresh cited report into the list. */
function NewReportModal({
  open, members, onClose, onCreate,
}: {
  open: boolean; members: Member[]; onClose: () => void;
  onCreate: (title: string, cat: ReportCat, by: string) => void;
}) {
  const [title, setTitle] = useState("");
  const [cat, setCat] = useState<ReportCat>("reliability");
  const [by, setBy] = useState("al");

  useEffect(() => {
    if (open) { setTitle(""); setCat("reliability"); setBy(members[0]?.id ?? "al"); }
  }, [open, members]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      eyebrow="SYNTHESIS"
      title="New report"
      footer={
        <>
          <Button pill onClick={onClose}>Cancel</Button>
          <Button
            variant="accent" pill
            onClick={() => onCreate(title.trim() || "Untitled report", cat, by)}
          >
            <Icon name="spark" size={14} />Synthesise report
          </Button>
        </>
      }
    >
      <div className="col gap4">
        <Field>
          <Label>Report title</Label>
          <Input placeholder="e.g. Q4 checkout reliability review" value={title} onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <div className="row gap3">
          <Field className="grow">
            <Label>Topic</Label>
            <Select
              value={cat} onChange={(v) => setCat(v as ReportCat)}
              options={REPORT_CATS.map((c) => ({ value: c.value, label: c.label }))}
            />
          </Field>
          <Field className="grow">
            <Label>Author</Label>
            <Select
              value={by} onChange={setBy} placeholder="Author"
              options={members.map((m) => ({ value: m.id, label: m.name, avatar: m.name, sub: m.role }))}
            />
          </Field>
        </div>
      </div>
    </Modal>
  );
}
