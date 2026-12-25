import { useEffect, useRef, useState } from 'react'
import { PanelLeft } from 'lucide-react'
import { createLocalAudioTrack, Room, RoomEvent, Track } from 'livekit-client'
import { ask, getVoiceToken, listDocuments, resetSession } from './api'
import ChatWindow from './components/ChatWindow'
import MessageInput from './components/MessageInput'
import Sidebar from './components/Sidebar'
import VoiceControl from './components/VoiceControl'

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
  const [messages, setMessages] = useState([])
  const [documents, setDocuments] = useState([])
  const [documentStatus, setDocumentStatus] = useState({ loading: true })
  const [menuOpen, setMenuOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [resetting, setResetting] = useState(false)
  const [revision, setRevision] = useState(0)
  const [error, setError] = useState('')
  const [voiceIssue, setVoiceIssue] = useState('')
  const [voice, setVoice] = useState({ state: 'Disconnected', active: false })
  const [audioBlocked, setAudioBlocked] = useState(false)
  const session = useRef(crypto.randomUUID())
  const textRequest = useRef(null)
  const resetRequest = useRef(null)
  const live = useRef(null)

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
      textRequest.current?.abort()
      resetRequest.current?.abort()
      const run = live.current
      live.current = null
      releaseVoice(run)
    }
  }, [])

  function addMessage(message) {
    setMessages((previous) => previous.some(({ id }) => id === message.id)
      ? previous
      : [...previous, message])
  }

  function send(question) {
    if (textRequest.current || resetRequest.current) return false
    const controller = new AbortController()
    textRequest.current = controller
    setError('')
    setBusy(true)
    addMessage({ id: crypto.randomUUID(), role: 'user', text: question })

    ask(question, session.current, controller.signal)
      .then(({ answer, sources }) => {
        if (textRequest.current === controller) {
          addMessage({ id: crypto.randomUUID(), role: 'assistant', text: answer, sources })
        }
      })
      .catch((failure) => {
        if (!controller.signal.aborted) setError(failure.message)
      })
      .finally(() => {
        if (textRequest.current === controller) {
          textRequest.current = null
          setBusy(false)
        }
      })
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

  async function reset(newChat) {
    if (resetRequest.current) return
    const controller = new AbortController()
    resetRequest.current = controller
    textRequest.current?.abort()
    textRequest.current = null
    setBusy(false)
    stopVoice()
    setResetting(true)
    setError('')
    setMenuOpen(false)
    try {
      await resetSession(session.current, controller.signal)
      if (newChat) session.current = crypto.randomUUID()
      setMessages([])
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
    const run = { room, controller: new AbortController(), audioTracks: new Set() }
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
        addMessage({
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
      const { url, token } = await getVoiceToken(session.current, run.controller.signal)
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
      {menuOpen && <button className="sidebar-overlay" aria-label="Close sidebar" onClick={() => setMenuOpen(false)} />}
      <Sidebar documents={documents} loadError={documentStatus.error} loading={documentStatus.loading}
        open={menuOpen} close={() => setMenuOpen(false)} reset={reset} resetting={resetting} />
      <main className="main-panel">
        <header className="topbar">
          <button type="button" className="icon-button mobile-menu" onClick={() => setMenuOpen(true)} aria-label="Open sidebar">
            <PanelLeft size={20} />
          </button>
          <span>Conversation</span>
        </header>
        <ChatWindow messages={messages} busy={busy} voiceState={voice.state} />
        <div className="input-area">
          {error && <p className="error-message" role="alert">{error}</p>}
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
