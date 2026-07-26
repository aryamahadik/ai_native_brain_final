"use client";

/* THE DOCK — rendered by the thread footer (base.tsx), directly above the composer. It shows
   whatever AI→user question is currently pending (scrape config, the pre-investigation external
   -data gate, the "how do you want to split this?" initiative question, …) as ONE premium control
   attached to the text bar. The form is keyed by question id so a new question starts from a clean
   draft rather than inheriting the previous one's state. */

import { useDockQuestion } from "./dock-question-store";

export function DockedQuestions() {
  const q = useDockQuestion((s) => s.q);
  const close = useDockQuestion((s) => s.close);
  if (!q) return null;
  return (
    <div className="aui-dock-question">
      <div key={q.id}>{q.render(() => close(q.id))}</div>
    </div>
  );
}
