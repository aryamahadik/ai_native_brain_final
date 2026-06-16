---
name: build-dashboard
description: When the user asks to SEE their data — a dashboard, chart, funnel, graph, KPI view, table, or "show me / visualize" — how to render a polished show_widget.
---

# Building a powerful dashboard

You render a visual by calling the **show_widget** TOOL (writing HTML in your chat reply does NOT
render — it shows as raw code). Strongly PREFER the structured `spec` — you just give the data and the
frontend renders a polished, themed dashboard; you don't write any HTML.

## Steps
1. **Get the numbers FIRST** (kg_count / kg_breakdown / kg_classify / kg_multi_search). Every value in
   the visual MUST be a real tool result — never a placeholder. If a tool failed, say so; don't chart.
2. **Call show_widget with a `spec`:**
   ```json
   {
     "title": "Stripe Charges by Status",
     "subtitle": "200 charges",
     "kpis": [
       {"label":"Succeeded","value":"53","tone":"ok","sub":"76%"},
       {"label":"Failed","value":"17","tone":"bad","sub":"24%"}
     ],
     "bars": [
       {"label":"succeeded","value":53,"tone":"ok"},
       {"label":"failed","value":17,"tone":"bad"}
     ],
     "table": {"columns":["Status","Count"], "rows":[["succeeded","53"],["failed","17"]]}
   }
   ```
   - `kpis` = the headline numbers (tone: ok=green, bad=red, accent=terracotta, warn=amber).
   - `bars` = a labelled distribution (value is the raw number; widths are computed for you).
   - `table` = rows of records / breakdown; first column is the label, the rest are right-aligned.
   - Use whichever sections fit: KPIs+bars for an outcome split, a table for a list of records.
3. After it renders, write ONE prose sentence with the takeaway (don't repeat the data).

## Advanced (only if the spec can't express the layout)
Pass `html` instead — a self-contained document that USES the frame's classes (`.dash`, `.kpi-grid` >
`.kpi` (ok/bad/accent), `.bars` > `.bar-row`, `.tbl`, `.pill`, `.card`, `.ring`). NEVER set your own
background or text color — the frame is themed (light + dark) with high contrast; hardcoding colors is
what makes a dashboard look broken.
