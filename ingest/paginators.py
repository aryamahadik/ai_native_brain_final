"""Reusable paginators for the rest_api/custom sources.

dlt ships standard paginators (re-exported here for convenience). The genuinely non-standard
ones the research flagged — GraphQL Relay (linear), POST-body cursor (intercom/datadog-logs/
teams-chat), and the gdrive two-token `changes` cursor — are subclasses of dlt's `BasePaginator`
and live in the source module that needs them (each source agent implements its own against the
dlt paginator API it researches). This module is the shared home + a base import point.
"""
from dlt.sources.helpers.rest_client.paginators import (  # noqa: F401  (re-exported)
    BasePaginator,
    HeaderLinkPaginator,
    JSONResponseCursorPaginator,
    JSONResponsePaginator,
    OffsetPaginator,
    PageNumberPaginator,
    SinglePagePaginator,
)


def first_present(d, *keys, default=None):
    """Small helper for digging a next-cursor out of a response body by candidate keys."""
    for k in keys:
        if isinstance(d, dict) and d.get(k) not in (None, ""):
            return d[k]
    return default
