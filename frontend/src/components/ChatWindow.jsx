import { useEffect, useRef } from 'react'
import { ArrowUpRight, AudioLines, BookOpen, FileText, Mic, Quote } from 'lucide-react'

const prompts = [
  { title: 'Find the main themes', question: 'What are the main themes in these documents?', icon: BookOpen },
  { title: 'Explain agentic AI', question: 'What is agentic AI, and how do the documents define it?', icon: Quote },
]

export default function ChatWindow({ messages, busy, voiceState, onPrompt, promptsEnabled }) {
  const end = useRef(null)
  const waiting = busy || voiceState === 'Thinking'
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' })
  }, [messages, waiting])

  if (!messages.length && !waiting) {
    return (
      <section className="welcome" aria-labelledby="welcome-title">
        <div className="welcome-content">
          <h1 id="welcome-title">jen.decodes</h1>
          <p>Your AI buddy, day or night. Ask about your PDFs by text or voice.</p>
          {promptsEnabled && (
            <div className="prompt-list" aria-label="Suggested questions">
              {prompts.map(({ title, question, icon: Icon }) => (
                <button type="button" className="prompt" key={title} onClick={() => onPrompt(question)}>
                  <Icon size={17} aria-hidden="true" /> <span>{title}</span>
                  <ArrowUpRight size={15} className="prompt-arrow" aria-hidden="true" />
                </button>
              ))}
            </div>
          )}
        </div>
      </section>
    )
  }

  return (
    <div className="chat-scroll" role="log" aria-label="Conversation" aria-live="polite">
      <div className="chat-column">
        {messages.map(({ id, role, text, sources, voice }) => (
          <article key={id} className={`message ${role}`} aria-label={role === 'user' ? 'You' : 'Assistant'}>
            {role === 'assistant' && <span className="assistant-icon"><AudioLines size={17} /></span>}
            <div className={`message-content${role === 'assistant' && id === messages.at(-1)?.id ? ' fresh-answer' : ''}`}>
              {role === 'user' && voice && <div className="voice-label"><Mic size={12} /> Voice transcript</div>}
              <p className="answer-text">{text}</p>
              {!!sources?.length && <div className="source-list">
                <span>Sources</span>
                <ul className="sources" aria-label="Sources">
                  {sources.map(({ filename, page, section }) => (
                    <li key={`${filename}:${section ?? page}`}><FileText size={13} /> {filename} · {section ?? `p. ${page}`}</li>
                  ))}
                </ul>
              </div>}
            </div>
          </article>
        ))}
        {waiting && <p className="waiting" role="status">Looking through your documents…</p>}
        <div ref={end} />
      </div>
    </div>
  )
}
