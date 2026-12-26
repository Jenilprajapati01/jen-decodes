import { useEffect, useRef, useState } from 'react'
import { AudioLines, BookOpen, ChevronDown, FileText, History, Info, List, Plus, Trash2 } from 'lucide-react'
import { createLocalAudioTrack, Room, RoomEvent, Track } from 'livekit-client'
import { ask, getVoiceToken, listDocuments, resetSession } from './api'
import About from './components/About'
import ChatHistory from './components/ChatHistory'
import ChatWindow from './components/ChatWindow'
import MessageInput from './components/MessageInput'
import QuestionLibrary from './components/QuestionLibrary'
import VoiceControl from './components/VoiceControl'
import { useChatHistory } from './chatHistory'

function releaseVoice(run) {
  if (!run) return
  run.controller.abort()
  clearTimeout(run.timer)
  run.microphone?.stop()
  for (const track of run.audioTracks) {
    track.detach().forEach((element) => element.remove())
  }
  void run.room.disconnect().catch(() => {})
}

function voiceError(error) {
  if (['NotAllowedError', 'PermissionDeniedError', 'SecurityError'].includes(error.name)) {
    return 'Microphone permission was denied. Allow access in the browser and try again.'
  }
  if (['NotFoundError', 'NotReadableError', 'DevicesNotFoundError'].includes(error.name)) {
    return 'No usable microphone was found. Check your input device and try again.'
  }
  return error.message || 'Could not connect to voice. Check that LiveKit is running.'
}

export default function App() {
  const { chats, activeId, session, storageError, select, addMessage, clear } = useChatHistory()
  const messages = chats[activeId]?.messages ?? []
  const [documents, setDocuments] = useState([])
  const [documentStatus, setDocumentStatus] = useState({ loading: true })
  const [pending, setPending] = useState([])
  const busy = pending.includes(activeId)
  const [resetting, setResetting] = useState(false)
  const [revision, setRevision] = useState(0)
  const [error, setError] = useState('')
  const [voiceIssue, setVoiceIssue] = useState('')
  const [voice, setVoice] = useState({ state: 'Disconnected', active: false })
  const [audioBlocked, setAudioBlocked] = useState(false)
  const textRequests = useRef(new Map())
  const resetRequest = useRef(null)
  const live = useRef(null)
  const questionDialog = useRef(null)
  const aboutDialog = useRef(null)
  const historyDialog = useRef(null)

  useEffect(() => {
    const controller = new AbortController()
    listDocuments(controller.signal)
      .then((data) => {
        setDocuments(data.documents)
        setDocumentStatus({ loading: false })
      })
      .catch((failure) => {
        if (!controller.signal.aborted) setDocumentStatus({ loading: false, error: failure.message })
      })
    return () => {
      controller.abort()
      for (const request of textRequests.current.values()) request.abort()
      resetRequest.current?.abort()
      const run = live.current
      live.current = null
      releaseVoice(run)
    }
  }, [])

  function finishText(id, controller) {
    if (textRequests.current.get(id) !== controller) return
    textRequests.current.delete(id)
    setPending((previous) => previous.filter((pendingId) => pendingId !== id))
  }

  function send(question) {
    const id = session.current
    if (textRequests.current.has(id) || resetRequest.current) return false
    const controller = new AbortController()
    textRequests.current.set(id, controller)
    setError('')
    setPending((previous) => [...previous, id])
    addMessage(id, { id: crypto.randomUUID(), role: 'user', text: question })

    ask(question, id, controller.signal)
      .then(({ answer, sources }) => {
        if (textRequests.current.get(id) === controller) {
          addMessage(id, { id: crypto.randomUUID(), role: 'assistant', text: answer, sources })
        }
      })
      .catch((failure) => {
        if (!controller.signal.aborted && session.current === id) setError(failure.message)
      })
      .finally(() => finishText(id, controller))
    return true
  }

  function stopVoice(issue = '') {
    const run = live.current
    live.current = null
    releaseVoice(run)
    setVoice({ state: issue ? 'Error' : 'Disconnected', active: false })
    setAudioBlocked(false)
    setVoiceIssue(issue)
  }

  function openChat(id) {
    if (resetRequest.current || session.current === id) return
    stopVoice()
    setError('')
    select(id)
    setRevision((previous) => previous + 1)
  }

  async function clearChat() {
    if (resetRequest.current) return
    const id = session.current
    const controller = new AbortController()
    resetRequest.current = controller
    const request = textRequests.current.get(id)
    if (request) {
      request.abort()
      finishText(id, request)
    }
    stopVoice()
    setResetting(true)
    setError('')
    try {
      await resetSession(id, controller.signal)
      clear(id)
      setRevision((previous) => previous + 1)
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure.message)
    } finally {
      if (resetRequest.current === controller) resetRequest.current = null
      setResetting(false)
    }
  }

  async function startVoice() {
    if (live.current || resetRequest.current) return
    if (!navigator.mediaDevices?.getUserMedia) {
      stopVoice('Microphone access requires a supported browser on localhost.')
      return
    }
    const room = new Room()
    const run = { room, controller: new AbortController(), audioTracks: new Set(), chatId: session.current }
    live.current = run
    setVoiceIssue('')
    setVoice({ state: 'Connecting', active: true })
    const current = () => live.current === run

    room.on(RoomEvent.DataReceived, (bytes, participant, _kind, topic) => {
      if (!current() || topic !== 'voice-rag' || !participant?.isAgent) return
      let event
      try {
        event = JSON.parse(new TextDecoder().decode(bytes))
      } catch {
        return
      }
      if (event.type === 'error') {
        if (!run.ready) {
          stopVoice(event.message)
          return
        }
        setVoice({ state: 'Error', active: true })
        setVoiceIssue(event.message)
      }
      if (event.type === 'state') {
        run.ready = true
        clearTimeout(run.timer)
        setVoice({ state: event.state, active: true })
        if (event.state === 'Thinking') setVoiceIssue('')
      }
      if (event.type === 'transcript' || event.type === 'answer') {
        addMessage(run.chatId, {
          id: event.id, role: event.type === 'transcript' ? 'user' : 'assistant',
          text: event.text, sources: event.sources, voice: true,
        })
      }
    })
    room.on(RoomEvent.TrackSubscribed, (track) => {
      if (current() && track.kind === Track.Kind.Audio) {
        run.audioTracks.add(track)
        const audio = track.attach()
        audio.hidden = true
        document.body.append(audio)
      }
    })
    room.on(RoomEvent.TrackUnsubscribed, (track) => {
      track.detach().forEach((element) => element.remove())
      run.audioTracks.delete(track)
    })
    room.on(RoomEvent.AudioPlaybackStatusChanged, () => {
      if (current()) setAudioBlocked(!room.canPlaybackAudio)
    })
    room.on(RoomEvent.Disconnected, () => {
      if (current()) stopVoice('Voice disconnected. Check LiveKit and start voice again.')
    })
    room.on(RoomEvent.Reconnecting, () => {
      if (current()) setVoice({ state: 'Connecting', active: true })
    })
    room.on(RoomEvent.Reconnected, () => {
      if (current() && run.ready) setVoice({ state: 'Listening', active: true })
    })
    void room.startAudio().catch(() => {
      if (current()) setAudioBlocked(true)
    })

    try {
      const { url, token } = await getVoiceToken(run.chatId, run.controller.signal)
      if (!current()) return
      await room.connect(url, token, { maxRetries: 0, websocketTimeout: 8000, peerConnectionTimeout: 8000 })
      if (!current()) return
      if (!run.ready) {
        run.timer = setTimeout(() => {
          if (current() && !run.ready) stopVoice('The voice worker did not join. Check that it is running.')
        }, 35000)
      }
      const microphone = await createLocalAudioTrack({
        echoCancellation: true, noiseSuppression: true, autoGainControl: true,
      })
      if (!current()) {
        microphone.stop()
        return
      }
      run.microphone = microphone
      await room.localParticipant.publishTrack(microphone, { source: Track.Source.Microphone })
    } catch (failure) {
      if (current()) stopVoice(voiceError(failure))
    }
  }

  return (
    <div className="workspace">
      <main className={`main-panel${!messages.length && !busy && voice.state !== 'Thinking' ? ' is-empty' : ''}`}>
        <header className="topbar">
          <div className="topbar-brand">
            <span className="topbar-title"><AudioLines size={20} aria-hidden="true" /> jen.decodes</span>
            <button type="button" className="workspace-button" aria-haspopup="dialog"
              onClick={() => historyDialog.current.showModal()}><History size={16} aria-hidden="true" /> History</button>
            <button type="button" className="workspace-button" aria-haspopup="dialog"
              onClick={() => aboutDialog.current.showModal()}><Info size={16} aria-hidden="true" /> About</button>
          </div>
          <div className="workspace-actions">
            <button type="button" className="workspace-button questions-action" aria-haspopup="dialog"
              onClick={() => questionDialog.current.showModal()}><List size={16} aria-hidden="true" /> Questions</button>
            <details className="library" onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false
            }} onKeyDown={(event) => {
              if (event.key === 'Escape' && event.currentTarget.open) {
                event.currentTarget.open = false
                event.currentTarget.querySelector('summary').focus()
              }
            }}>
              <summary className="workspace-button">
                <BookOpen size={16} aria-hidden="true" /> Documents
                {documents.length > 0 && <span className="library-count">{documents.length}</span>}
                <ChevronDown size={14} className="library-chevron" aria-hidden="true" />
              </summary>
              <div className="library-panel">
                <h2>Document library</h2>
                {documentStatus.loading && <p>Loading documents…</p>}
                {documentStatus.error && <p role="status">{documentStatus.error}</p>}
                {!documentStatus.loading && !documentStatus.error && !documents.length && <p>No PDFs indexed yet.</p>}
                <ul>
                  {documents.map((doc) => (
                    <li key={doc.filename}>
                      <FileText size={17} aria-hidden="true" />
                      <span><strong>{doc.filename}</strong>
                        <small>{doc.status === 'indexed' ? `${doc.pages} text pages` : doc.status}</small>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            </details>
            <button type="button" className="workspace-button clear-action" aria-label="Clear conversation"
              title="Clear conversation" onClick={clearChat} disabled={resetting}><Trash2 size={16} /></button>
            <button type="button" className="workspace-button new-action"
              onClick={() => openChat(crypto.randomUUID())} disabled={resetting}><Plus size={16} /> New chat</button>
          </div>
        </header>
        <QuestionLibrary dialogRef={questionDialog} />
        <About dialogRef={aboutDialog} />
        <ChatHistory dialogRef={historyDialog} chats={chats} activeId={activeId} onSelect={openChat} blocked={resetting} />
        <ChatWindow messages={messages} busy={busy} voiceState={voice.state}
          onPrompt={send} promptsEnabled={!resetting && documents.some((doc) => doc.status === 'indexed')} />
        <div className="input-area">
          {error && <p className="error-message" role="alert">{error}</p>}
          {storageError && <p className="error-message" role="status">{storageError}</p>}
          {voiceIssue && <p className="error-message" role="alert">{voiceIssue}</p>}
          <MessageInput blocked={busy || resetting} onSend={send} revision={revision} voice={
            <VoiceControl state={voice.state} active={voice.active} start={startVoice}
              stop={() => stopVoice()} blocked={resetting} audioBlocked={audioBlocked}
              enableAudio={() => live.current?.room.startAudio().catch(() => setAudioBlocked(true))} />
          } />
        </div>
      </main>
    </div>
  )
}
