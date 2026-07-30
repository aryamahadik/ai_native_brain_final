"""bi — a NATIVE business-intelligence engine over the active workspace's live graph.

  bi/schema.py  what is chartable here: tables, fields, dimension vs measure — including the JSON
                payload fields that hold the actual business data
  bi/query.py   chart definition -> ArcadeDB SQL -> rows. Identifiers come from the schema, values
                are bound parameters, so a request cannot inject SQL
  bi/store.py   saved charts + dashboards, IN the workspace's own database (that is the isolation)
  bi/routes.py  /api/bi/*, all require_user gated

No external BI service and no data copy: every chart is a live query against the workspace's own
database.
"""
from . import query, routes, schema, store  # noqa: F401
