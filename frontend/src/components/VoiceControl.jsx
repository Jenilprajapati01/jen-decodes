import { Mic, Square, Volume2 } from 'lucide-react'

export default function VoiceControl({ state, active, blocked, start, stop, enableAudio, audioBlocked }) {
  const speaking = state === 'Speaking'
  return (
    <div className="voice-controls">
      {active ? (
        <button type="button" className="voice-button voice-end" onClick={stop}>
          <Square size={14} /> End voice
        </button>
      ) : (
        <button type="button" className="voice-button" onClick={start} disabled={blocked}>
          <Mic size={16} /> Start voice
        </button>
      )}
      <span className={`voice-state ${active ? 'active' : ''}`} role="status">
        {speaking ? <span className="voice-activity" aria-hidden="true"><i /><i /><i /></span>
          : <span className="voice-dot" aria-hidden="true" />}
        {state}
      </span>
      {active && audioBlocked && (
        <button type="button" className="icon-button" onClick={enableAudio} title="Enable audio" aria-label="Enable audio">
          <Volume2 size={19} />
        </button>
      )}
    </div>
  )
}
