import { useEffect, useRef, useState } from 'react'
import { ArrowUp } from 'lucide-react'

export default function MessageInput({ onSend, blocked, voice, revision }) {
  const [text, setText] = useState('')
  const field = useRef(null)

  useEffect(() => {
    setText('')
  }, [revision])

  function submit(event) {
    event.preventDefault()
    if (text.trim() && onSend(text.trim())) {
      setText('')
      field.current.focus()
    }
  }

  return (
    <form className="composer" onSubmit={submit}>
      <textarea
        ref={field}
        aria-label="Question"
        placeholder="Ask a question about your PDFs…"
        rows={2}
        maxLength={2000}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault()
            event.currentTarget.form.requestSubmit()
          }
        }}
      />
      <div className="composer-actions">
        {voice}
        <button className="send-button" type="submit" aria-label="Send question" disabled={blocked || !text.trim()}>
          <ArrowUp size={20} />
        </button>
      </div>
    </form>
  )
}
