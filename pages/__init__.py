"""pages — user-authored Notion-like pages (block tree stored in ArcadeDB, per-workspace)."""
from .store import (  # noqa: F401
    BLOCK_TYPES,
    ensure_schema,
    create_page,
    ensure_transcript_folder,
    ensure_initiatives_folder,
    list_pages,
    get_page,
    update_page_meta,
    save_blocks,
    delete_page,
    normalize_blocks,
    list_comments,
    add_comment,
    update_comment,
    delete_comment,
    list_backlinks,
)
