import React from 'react';
import type { AppTab, AuthUser, ConversationItem, DocumentItem } from '../types';

interface SidebarProps {
  activeTab: AppTab;
  onSelectTab: (tab: AppTab) => void;
  conversations: ConversationItem[];
  activeConversationId: string | null;
  onSelectConversation: (id: string) => void;
  onNewChat: () => void;
  onDeleteConversation: (id: string, e: React.MouseEvent) => void;
  documents: DocumentItem[];
  user: AuthUser;
  onLogout: () => void;
}

const NAV_GROUPS: Array<{ label: string; items: Array<{ tab: AppTab; icon: string; title: string; badge?: boolean }> }> = [
  {
    label: 'Intelligence',
    items: [
      { tab: 'documents', icon: '📚', title: 'Study Materials', badge: true },
      { tab: 'analysis', icon: '📊', title: 'Course Analysis' },
      { tab: 'analytics', icon: '📈', title: 'Performance Analytics' },
    ],
  },
  {
    label: 'Learn',
    items: [
      { tab: 'chat', icon: '💬', title: 'AI Study Assistant' },
      { tab: 'teach', icon: '🧑‍🏫', title: 'Teach Me' },
      { tab: 'notes', icon: '📝', title: 'AI Notes' },
    ],
  },
  {
    label: 'Practice & Plan',
    items: [
      { tab: 'practice', icon: '✍️', title: 'Quizzes & Mocks' },
      { tab: 'flashcards', icon: '🗂️', title: 'Flashcards' },
      { tab: 'planner', icon: '🗓️', title: 'Study Planner' },
    ],
  },
];

export default function Sidebar({
  activeTab,
  onSelectTab,
  conversations,
  activeConversationId,
  onSelectConversation,
  onNewChat,
  onDeleteConversation,
  documents,
  user,
  onLogout,
}: SidebarProps) {
  return (
    <aside className="sidebar">
      <div className="sidebar-brand">
        <div className="brand-logo">🎓</div>
        <div className="brand-text">
          <h2>SmartPrep</h2>
          <span>AI Study Assistant</span>
        </div>
      </div>

      <button className="new-chat-btn" onClick={onNewChat}>
        <span className="plus-icon">+</span> New Chat
      </button>

      <nav className="sidebar-nav">
        {NAV_GROUPS.map((group) => (
          <div key={group.label} style={{ marginBottom: '6px' }}>
            <div style={{ fontSize: '10.5px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--text-muted)', padding: '6px 10px 2px' }}>
              {group.label}
            </div>
            {group.items.map((item) => (
              <button
                key={item.tab}
                className={`nav-item ${activeTab === item.tab ? 'active' : ''}`}
                onClick={() => onSelectTab(item.tab)}
              >
                <span className="nav-icon">{item.icon}</span>
                <span className="nav-label">{item.title}</span>
                {item.badge && documents.length > 0 && (
                  <span className="nav-badge">{documents.length}</span>
                )}
              </button>
            ))}
          </div>
        ))}
      </nav>

      {activeTab === 'chat' && (
        <div className="conversation-history">
          <div className="history-header">Recent Chats</div>
          {conversations.length === 0 ? (
            <div className="history-empty">No conversations yet</div>
          ) : (
            <div className="history-list">
              {conversations.map((c) => (
                <div
                  key={c.id}
                  className={`history-item ${activeConversationId === c.id ? 'active' : ''}`}
                  onClick={() => onSelectConversation(c.id)}
                >
                  <span className="chat-icon">🗨️</span>
                  <span className="chat-title" title={c.title}>
                    {c.title}
                  </span>
                  <button
                    className="delete-chat-btn"
                    title="Delete Chat"
                    onClick={(e) => onDeleteConversation(c.id, e)}
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="sidebar-footer">
        <div className="sidebar-account">
          <div style={{ minWidth: 0 }}>
            <strong title={user.name || user.email}>{user.name || user.email}</strong>
            <span title={user.email}>{user.email}</span>
          </div>
          <button type="button" className="logout-btn" onClick={onLogout}>
            Sign out
          </button>
        </div>
        <div className="system-status">
          <span className="status-dot"></span>
          <span>{documents.length > 0 ? 'Study workspace ready' : 'Ready to add materials'}</span>
        </div>
      </div>
    </aside>
  );
}
