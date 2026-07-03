"use client";
/* ============================================================================
   MY TASKS — contextual subnav (ported from tasks.js w.SUBNAV.tasks).
   A "by initiative" filter rail: "All initiatives" (star) + one row per
   initiative, each showing its colored dot and a task-count badge. Selecting a
   row sets the `ini` search param, which the Tasks page reads to filter — the
   subnav and the page share state through the URL (useSearchParams).

   NOTE: this is NOT wired into the shared AppShell yet (AppShell must not be
   edited per the task). To activate it, register in AppShell's SUBNAV map:
       import TasksSubnav from "@/app/(app)/tasks/Subnav";
       const SUBNAV = { tasks: <TasksSubnav /> };
   ============================================================================ */
import { useMemo } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import Icon from "@/components/Icon";
import { memberName } from "@/lib/data";
import { ME, INIS, INI_ORDER, type IniKey, getMyTasks } from "@/lib/data/tasks";

/* getMyTasks() is async in the data seam, but the mock is synchronous; the counts
   here just need the pool size, so resolve it once at module load. If you swap the
   getter for fetch(), lift this into a `useEffect`/`use()` on the client. */
let POOL: Awaited<ReturnType<typeof getMyTasks>> = [];
getMyTasks().then((p) => (POOL = p));

export default function TasksSubnav() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const active = params.get("ini") || "";

  const counts = useMemo(() => {
    const by: Record<string, number> = {};
    INI_ORDER.forEach((k) => (by[k] = POOL.filter((t) => t.ini === k).length));
    return { total: POOL.length, by };
  }, []);

  const select = (k: string) => {
    const next = new URLSearchParams(params.toString());
    if (k) next.set("ini", k);
    else next.delete("ini");
    router.replace(`${pathname}?${next.toString()}`);
  };

  const item = (k: string, label: string, n: number, on: boolean) => (
    <div
      key={k || "all"}
      className={`subitem ${on ? "subitem--active" : ""}`}
      data-tini={k}
      onClick={() => select(k)}
      style={{ cursor: "pointer" }}
    >
      <span className="subitem__icon">
        {k ? (
          <span
            className="spill__dot"
            style={{ display: "block", width: 9, height: 9, background: INIS[k as IniKey].color }}
          />
        ) : (
          <Icon name="star" size={16} />
        )}
      </span>
      <span className="subitem__main">
        <span className="subitem__t">{label}</span>
      </span>
      <span className="subitem__badge">{n}</span>
    </div>
  );

  const first = memberName(ME).split(" ")[0];

  return (
    <>
      <div className="subnav__head">
        <div className="subnav__title">
          <span className="subnav__sub">MINE</span>
          <span className="subnav__t">{first}’s tasks</span>
        </div>
      </div>
      <div className="subnav__body">
        <div className="subnav__group">By initiative</div>
        {item("", "All initiatives", counts.total, active === "")}
        {INI_ORDER.map((k) =>
          item(k, `${INIS[k].code} · ${INIS[k].name}`, counts.by[k], active === k)
        )}
      </div>
    </>
  );
}
