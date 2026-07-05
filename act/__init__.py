"""act — the ACT phase of an initiative (Jira-like execution + a self-computing Gantt + the auto-bug loop).

Initiative → Task → Sub-bug (recursive); three rigid flows (Tech/Non-tech/Design); the chosen SOLUTION from
Decide is turned into scheduled work. Per-workspace (auth.context contextvar). NO ArcadeDB indexes.

Mount with:  from act import api_routes as _act_routes; _act_routes.register(app)
"""
from . import store, flows, scheduler, availability, calendar_sync, gantt_v7, engine, people, drafting, autostate, workflow_resolve, api_routes  # noqa: F401

__all__ = ["store", "flows", "scheduler", "availability", "calendar_sync", "gantt_v7", "engine", "people", "drafting", "autostate", "workflow_resolve", "api_routes"]
