import type { Conversation } from '../api/client';

interface ChatSidebarProps {
  conversations: Conversation[];
  activeId: number | null;
  isOpen: boolean;
  onClose: () => void;
  onSelect: (id: number) => void;
  onNewChat: () => void;
  onDelete: (id: number) => void;
}

export function ChatSidebar({
  conversations,
  activeId,
  isOpen,
  onClose,
  onSelect,
  onNewChat,
  onDelete,
}: ChatSidebarProps) {
  return (
    <>
      <div
        className={`drawer-backdrop ${isOpen ? 'open' : ''}`}
        onClick={onClose}
        aria-hidden="true"
      />
      <aside className={`sidebar ${isOpen ? 'open' : ''}`} aria-label="Chats">
        <div className="sidebar-header">
          <span className="sidebar-brand">🚑 Ambulance Lot</span>
          <button type="button" className="new-chat-btn" onClick={onNewChat}>
            <span>+ New</span>
          </button>
        </div>

        <div className="sidebar-list">
          {conversations.length === 0 ? (
            <div className="sidebar-empty">No chats yet. Tap + New to start!</div>
          ) : (
            conversations.map((conv) => (
              <div
                key={conv.id}
                className={`conversation-item ${conv.id === activeId ? 'active' : ''}`}
                onClick={() => onSelect(conv.id)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelect(conv.id);
                  }
                }}
              >
                <div className="conv-avatar" aria-hidden="true">
                  🚑
                </div>
                <div className="conv-meta">
                  <div className="conversation-title">{conv.title}</div>
                  {conv.last_message && (
                    <div className="conversation-preview">{conv.last_message}</div>
                  )}
                </div>
                <button
                  type="button"
                  className="delete-conv-btn"
                  aria-label={`Delete ${conv.title}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onDelete(conv.id);
                  }}
                >
                  ✕
                </button>
              </div>
            ))
          )}
        </div>
      </aside>
    </>
  );
}
