# Superset + the ArcadeDB SQLAlchemy dialect.
#
# The stock image cannot talk to ArcadeDB at all: it ships psycopg2, and psycopg2/libpq is REJECTED
# by ArcadeDB's PostgresProtocolPlugin on every call including connect() (measured — see
# arcadedb_sqlalchemy/dbapi.py). This image adds pg8000 (which works) plus our `arcadedb://`
# dialect, which replaces the Postgres catalog introspection ArcadeDB does not implement.
FROM apache/superset:4.1.1

USER root

# The dialect package (pyproject sets package-dir = ".", so the whole folder IS the package).
# Build context is the REPO ROOT: docker build -f deploy/superset/Dockerfile .
COPY arcadedb_sqlalchemy /opt/arcadedb_sqlalchemy

RUN pip install --no-cache-dir \
      "pg8000>=1.30" \
      "psycopg2-binary" \
      "PyJWT>=2.4" \
      "flask-cors" \
 && pip install --no-cache-dir /opt/arcadedb_sqlalchemy \
 && python -c "import arcadedb_sqlalchemy, sqlalchemy; \
from sqlalchemy.dialects import registry; \
d = registry.load('arcadedb'); \
print('arcadedb dialect registered ->', d)"

USER superset
