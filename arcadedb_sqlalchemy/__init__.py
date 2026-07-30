"""arcadedb-sqlalchemy — a SQLAlchemy dialect for ArcadeDB over its PostgreSQL wire protocol.

    create_engine("arcadedb://root:password@localhost:5432/mydb")

Registered under BOTH `arcadedb` and `arcadedb+arcadedb` so a URL written either way resolves, and
registered at import time as well as through the packaging entry point — Superset imports its
`superset_config.py` before some plugin scanning, and belt-and-braces registration means the URL
works no matter which happens first.
"""
from sqlalchemy.dialects import registry as _registry

from .dialect import ArcadeDBDialect  # noqa: F401

__version__ = "0.1.0"


def register() -> None:
    _registry.register("arcadedb", "arcadedb_sqlalchemy.dialect", "ArcadeDBDialect")
    _registry.register("arcadedb.arcadedb", "arcadedb_sqlalchemy.dialect", "ArcadeDBDialect")


register()
