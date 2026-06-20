"""pages — user-authored Notion-like pages (block tree stored in ArcadeDB, per-workspace)."""
from .store import (  # noqa: F401
    BLOCK_TYPES,
    ensure_schema,
    create_page,
    list_pages,
    get_page,
    update_page_meta,
    save_blocks,
    delete_page,
    normalize_blocks,
)
