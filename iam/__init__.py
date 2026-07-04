"""iam — central role-based access control decisions for the platform.

`iam.core` holds pure decision predicates (platform super-admin god-mode > workspace owner > workspace-role
permission > resource reporter/owner). Callers read the request's auth context, build the actor dict, and call
these; the HTTP 403s live in the callers. See iam/core.py for the precedence table.
"""

from . import core  # noqa: F401
