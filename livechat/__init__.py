"""livechat — Discord-style real-time team chat, per-workspace, on ArcadeDB + WebSockets.

The workspace is the "server" (guild): admin-created public or private channels organized in
categories (a new workspace starts with none), plus 1:1 DMs and group DMs. Live delivery is a native
in-process WebSocket fan-out (livechat.realtime); message bodies are encrypted AT REST
(livechat.crypto); 1:1 DMs can opt into true END-TO-END encryption (the server stores only
client ciphertext). An optional Matrix/Tuwunel adapter (livechat.matrix_adapter) federates rooms
for standards-based E2EE when configured. See LIVECHAT.md.
"""
from . import crypto, realtime, store
from .store import (
    ensure_schema, bootstrap, roster,
    list_categories, create_category, update_category, delete_category,
    list_channels, get_channel, can_view_channel, create_channel, update_channel, delete_channel,
    get_or_create_dm, create_group, list_rooms, get_room, is_room_member, update_room,
    add_room_members, remove_room_member,
    hide_conversation, hidden_keys, clear_hidden, cleared_map, cleared_seq_for,
    create_message, list_messages, get_message, edit_message, delete_message,
    set_pin, list_pins, thread_summary, search_messages,
    add_reaction, remove_reaction,
    set_read, get_read_map, unread_counts,
    create_attachment, get_attachment,
    register_device, get_devices,
    list_emojis, create_emoji,
    active_user, active_workspace_id,
)

__all__ = ["crypto", "realtime", "store"]
