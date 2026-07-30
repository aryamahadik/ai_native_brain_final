"""pages — user-authored Notion-like pages (block tree stored in ArcadeDB, per-workspace)."""
from . import ai_table  # noqa: F401  — "Fill with AI" prompt build + strict response validation
from . import sheets  # noqa: F401  — the Univer workbook store behind the `spreadsheet` block
from .store import (  # noqa: F401
    BLOCK_TYPES,
    ensure_schema,
    create_page,
    ensure_transcript_folder,
    ensure_initiatives_folder,
    ensure_date_folder,
    list_pages,
    get_page,
    update_page_meta,
    save_blocks,
    delete_page,
    duplicate_page,
    normalize_blocks,
    list_comments,
    add_comment,
    update_comment,
    delete_comment,
    list_backlinks,
    list_revisions,
    get_revision,
    restore_revision,
)
