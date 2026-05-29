'use client';

import { useState, useRef, useEffect } from 'react';
import './Sidebar.css';
import { AtmosphorLogo } from './AtmosphorLogo';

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
        <div className="sidebar-brand">
          <AtmosphorLogo height={40} />
        </div>
        <button className="sidebar-new-btn" title="New chat" onClick={onNewChat}>
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
            <path d="M7 1v12M1 7h12" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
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
                      <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
                        <path d="M3 3.5h10a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H6l-3 2.5V11.5a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
                      </svg>
                    </span>
                    <span className="sidebar-conv-title">{conv.title}</span>
                    {showDelete && (
                      <button
                        className="sidebar-conv-delete"
                        title="Delete conversation"
                        onClick={(e) => { e.stopPropagation(); onDeleteConversation(conv.id); }}
                      >
                        <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
                          <path d="M2 2l8 8M10 2l-8 8" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                        </svg>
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
        <button className="sidebar-model-btn" onClick={() => setShowModelMenu((o) => !o)}>
          <span className="sidebar-model-indicator" />
          <span className="sidebar-model-info">
            <span className="sidebar-model-label">Model</span>
            <span className="sidebar-model-name">{selectedModel.name}</span>
          </span>
          <svg
            width="12" height="12" viewBox="0 0 12 12" fill="none"
            style={{ transform: showModelMenu ? 'rotate(180deg)' : 'none', transition: 'transform 200ms ease' }}
          >
            <path d="M2 4l4 4 4-4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>

        {showModelMenu && (
          <div className="sidebar-model-menu">
            {models.map((m) => {
              const active = m.id === model;
              return (
                <button
                  key={m.id}
                  className={`sidebar-model-option${active ? ' sidebar-model-option--active' : ''}`}
                  onClick={() => { onModelChange(m.id); setShowModelMenu(false); }}
                >
                  <span className={`sidebar-model-option-dot${active ? ' active' : ''}`} />
                  {m.name}
                  {active && (
                    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" style={{ marginLeft: 'auto' }}>
                      <path d="M2 6l3 3 5-5" stroke="var(--color-accent)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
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
