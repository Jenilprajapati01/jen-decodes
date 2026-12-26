import { MessageSquare, X } from 'lucide-react'

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

export default function ChatHistory({ dialogRef, chats, activeId, onSelect, blocked }) {
  const entries = Object.entries(chats).sort(([, a], [, b]) => b.updatedAt - a.updatedAt)

  return (
    <dialog ref={dialogRef} className="question-library" aria-labelledby="chat-history-title">
      <div className="question-library-shell">
        <header className="question-library-header">
          <div>
            <h2 id="chat-history-title">Chat history</h2>
            <p>Saved in this browser.</p>
          </div>
          <button type="button" className="workspace-button question-close" aria-label="Close chat history"
            onClick={() => dialogRef.current.close()}><X size={18} /></button>
        </header>
        <div className="question-results history-results">
          {!entries.length && <p className="question-feedback">Your conversations will appear here after you send a message.</p>}
          <ul>
            {entries.map(([id, chat]) => {
              const title = (chat.messages.find((message) => message.role === 'user')?.text || 'Conversation')
                .replace(/\s+/g, ' ').trim()
              const current = id === activeId
              return (
                <li key={id}>
                  <button type="button" className="history-entry" aria-current={current ? 'true' : undefined}
                    disabled={blocked} onClick={() => {
                      onSelect(id)
                      dialogRef.current.close()
                    }}>
                    <MessageSquare size={17} aria-hidden="true" />
                    <span className="history-entry-label">
                      <strong>{title}</strong>
                      <small>{dateFormat.format(chat.updatedAt)}</small>
                    </span>
                    {current && <span className="history-current">Current</span>}
                  </button>
                </li>
              )
            })}
          </ul>
        </div>
      </div>
    </dialog>
  )
}
