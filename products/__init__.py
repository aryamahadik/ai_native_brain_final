"""products — per-workspace Product entities (the container that owns a product's data).

Thin re-export of products.store so callers can `import products` and use
products.list_products(...) etc., matching the activity / memory package style.
"""
from .store import (  # noqa: F401
    ALL_INTEGRATIONS,
    ensure_schema,
    list_products,
    get_product,
    create_product,
    update_product,
    set_integration,
    set_workflows,
    default_workflows,
    delete_product,
)
