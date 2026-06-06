'use client';

import { useState, useRef, useEffect } from 'react';
import './Sidebar.css';

function groupConversations(convs) {
  const now = Date.now();
  const day = 86400000;
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const groups = [
    { label: 'Today', items: [] },
    { label: 'This week', items: [] },
    { label: 'Earlier', items: [] },
  ];
  convs.forEach((c) => {
    if (c.createdAt >= startOfToday.getTime()) groups[0].items.push(c);
    else if (now - c.createdAt < 7 * day) groups[1].items.push(c);
    else groups[2].items.push(c);
  });
  return groups.filter((g) => g.items.length > 0);
}

export default function Sidebar({
  conversations = [],
  currentConvId,
  onNewChat,
  onSelectConversation,
  onDeleteConversation,
  collapsed,
  model,
  onModelChange,
  models = [],
}) {
  const [showModelMenu, setShowModelMenu] = useState(false);
  const [hoveredId, setHoveredId] = useState(null);
  const modelMenuRef = useRef(null);

  useEffect(() => {
    if (!showModelMenu) return undefined;
    const onDown = (e) => {
      if (modelMenuRef.current && !modelMenuRef.current.contains(e.target)) setShowModelMenu(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [showModelMenu]);

  const selectedModel = models.find((m) => m.id === model) || models[0] || { name: 'Model' };
  const groups = groupConversations(conversations);

  return (
    <aside className={`sidebar${collapsed ? ' sidebar--collapsed' : ''}`}>
      <div className="sidebar-header">
        <div className="sidebar-title">Chats</div>
        <button className="sidebar-new-btn" title="New chat" aria-label="New chat" onClick={onNewChat}>
          <svg className="ic" aria-hidden="true"><use href="#i-plus" /></svg>
        </button>
      </div>

      <div className="sidebar-conversations">
        {conversations.length === 0 ? (
          <div className="sidebar-empty">
            <p>No conversations yet.</p>
            <p>Start chatting!</p>
          </div>
        ) : (
          groups.map((group) => (
            <div className="sidebar-group" key={group.label}>
              <div className="sidebar-group-label">{group.label}</div>
              {group.items.map((conv, i) => {
                const active = conv.id === currentConvId;
                const showDelete = active || hoveredId === conv.id;
                return (
                  <div
                    key={conv.id}
                    className={`sidebar-conv-item${active ? ' sidebar-conv-item--active' : ''}`}
                    style={{ animationDelay: `${i * 30}ms` }}
                    onClick={() => onSelectConversation(conv.id)}
                    onMouseEnter={() => setHoveredId(conv.id)}
                    onMouseLeave={() => setHoveredId(null)}
                  >
                    <span className="sidebar-conv-icon">
                      <svg className="ic" aria-hidden="true"><use href="#i-message" /></svg>
                    </span>
                    <span className="sidebar-conv-title">{conv.title}</span>
                    {showDelete && (
                      <button
                        className="sidebar-conv-delete"
                        title="Delete conversation"
                        aria-label="Delete conversation"
                        onClick={(e) => { e.stopPropagation(); onDeleteConversation(conv.id); }}
                      >
                        <svg className="ic" aria-hidden="true"><use href="#i-trash" /></svg>
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          ))
        )}
      </div>

      <div className="sidebar-footer" ref={modelMenuRef}>
        <button
          className="sidebar-model-btn"
          aria-haspopup="listbox"
          aria-expanded={showModelMenu}
          onClick={() => setShowModelMenu((o) => !o)}
        >
          <span className="sidebar-model-indicator" />
          <span className="sidebar-model-info">
            <span className="sidebar-model-label">Model</span>
            <span className="sidebar-model-name">{selectedModel.name}</span>
          </span>
          <svg className={`sidebar-model-caret ic${showModelMenu ? ' is-open' : ''}`} aria-hidden="true">
            <use href="#i-chev-down" />
          </svg>
        </button>

        {showModelMenu && (
          <div className="sidebar-model-menu" role="listbox">
            {models.map((m) => {
              const active = m.id === model;
              return (
                <button
                  key={m.id}
                  role="option"
                  aria-selected={active}
                  className={`sidebar-model-option${active ? ' sidebar-model-option--active' : ''}`}
                  onClick={() => { onModelChange(m.id); setShowModelMenu(false); }}
                >
                  <span className={`sidebar-model-option-dot${active ? ' active' : ''}`} />
                  <span className="sidebar-model-option-name">{m.name}</span>
                  {active && (
                    <svg className="sidebar-model-option-check ic" aria-hidden="true">
                      <use href="#i-check" />
                    </svg>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </aside>
  );
}
