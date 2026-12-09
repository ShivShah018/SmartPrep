import React from 'react';
import type { AuthUser, ConversationItem, DocumentItem } from '../types';

interface SidebarProps {
  activeTab: 'chat' | 'documents' | 'analysis';
  onSelectTab: (tab: 'chat' | 'documents' | 'analysis') => void;
  conversations: ConversationItem[];
  activeConversationId: string | null;
  onSelectConversation: (id: string) => void;
  onNewChat: () => void;
  onDeleteConversation: (id: string, e: React.MouseEvent) => void;
  documents: DocumentItem[];
  user: AuthUser;
  onLogout: () => void;
}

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
        <button
          className={`nav-item ${activeTab === 'chat' ? 'active' : ''}`}
          onClick={() => onSelectTab('chat')}
        >
          <span className="nav-icon">💬</span>
          <span className="nav-label">AI Study Assistant</span>
        </button>

        <button
          className={`nav-item ${activeTab === 'documents' ? 'active' : ''}`}
          onClick={() => onSelectTab('documents')}
        >
          <span className="nav-icon">📚</span>
          <span className="nav-label">Study Materials</span>
          {documents.length > 0 && (
            <span className="nav-badge">{documents.length}</span>
          )}
        </button>

        <button
          className={`nav-item ${activeTab === 'analysis' ? 'active' : ''}`}
          onClick={() => onSelectTab('analysis')}
        >
          <span className="nav-icon">📊</span>
          <span className="nav-label">Course Analysis</span>
        </button>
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
