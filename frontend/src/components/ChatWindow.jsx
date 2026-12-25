import { useEffect, useRef } from 'react'
import { AudioLines, FileText, Mic } from 'lucide-react'

export default function ChatWindow({ messages, busy, voiceState }) {
  const end = useRef(null)
  const waiting = busy || voiceState === 'Thinking'
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' })
  }, [messages, waiting])

  if (!messages.length && !waiting) {
    return (
      <div className="welcome">
        <span className="welcome-icon"><AudioLines size={30} /></span>
        <h1>Ask your documents</h1>
        <p>Type a question or start a voice conversation. Answers include references to the pages used.</p>
      </div>
    )
  }

  return (
    <div className="chat-scroll" role="log" aria-label="Conversation" aria-live="polite">
      <div className="chat-column">
        {messages.map(({ id, role, text, sources, voice }) => (
          <article key={id} className={`message ${role}`} aria-label={role === 'user' ? 'You' : 'Assistant'}>
            {role === 'assistant' && <span className="assistant-icon"><AudioLines size={17} /></span>}
            <div className="message-content">
              {role === 'user' && voice && <div className="voice-label"><Mic size={12} /> Voice transcript</div>}
              <p>{text}</p>
              {!!sources?.length && (
                <ul className="sources" aria-label="Sources">
                  {sources.map(({ filename, page }) => (
                    <li key={`${filename}:${page}`}><FileText size={13} /> {filename} · p. {page}</li>
                  ))}
                </ul>
              )}
            </div>
          </article>
        ))}
        {waiting && <p className="waiting" role="status">Looking through your documents…</p>}
        <div ref={end} />
      </div>
    </div>
  )
}
