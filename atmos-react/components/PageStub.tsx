"use client";
import { usePathname } from "next/navigation";
import { navLabel } from "@/lib/nav";
import { Eyebrow } from "@/components/atmos-ui";

/* Placeholder for a not-yet-converted screen. Every route renders one of these so
   the app runs today. Convert a screen by replacing its page.tsx per docs/CONVERSION-GUIDE.md
   (reproduce `source` using atmos-ui components + real atmosphor classes). */
export default function PageStub({ section, source, detail, bare }:
  { section: string; source: string; detail?: boolean; bare?: boolean }) {
  const path = usePathname();
  const title = navLabel(section);

  const body = (
    <div className="view__pad">
      <div className="phead" style={{ marginBottom: "var(--s5)" }}>
        <Eyebrow>{section.toUpperCase()}{detail ? " · DETAIL" : ""}</Eyebrow>
        <h1 style={{ marginTop: 6 }}>{title}</h1>
      </div>
      <div style={{
        border: "1px dashed var(--frame)", borderRadius: "var(--r)", padding: "var(--s6)",
        color: "var(--text-2)", background: "var(--bg-elev)", maxWidth: 620,
      }}>
        <div style={{ fontFamily: "var(--mono)", fontSize: "var(--t-2xs)", textTransform: "uppercase", letterSpacing: ".08em", color: "var(--text-3)", marginBottom: 8 }}>
          Not converted yet
        </div>
        <p style={{ margin: 0, lineHeight: 1.6 }}>
          This screen is a placeholder. Convert it by reproducing{" "}
          <code style={{ fontFamily: "var(--mono)", color: "var(--text-strong)" }}>{source}</code>{" "}
          into this <code style={{ fontFamily: "var(--mono)", color: "var(--text-strong)" }}>page.tsx</code>,
          composing <b>atmos-ui</b> components + real atmosphor classes and wiring{" "}
          <code style={{ fontFamily: "var(--mono)", color: "var(--text-strong)" }}>lib/data.ts</code>.
          See <b>docs/CONVERSION-GUIDE.md</b>.
        </p>
        <p style={{ margin: "10px 0 0", fontFamily: "var(--mono)", fontSize: "var(--t-xs)", color: "var(--text-3)" }}>
          route: {path}
        </p>
      </div>
    </div>
  );

  if (bare) {
    return <div style={{ minHeight: "100vh", display: "grid", placeItems: "center", background: "var(--ground)" }}>{body}</div>;
  }
  return body;
}
