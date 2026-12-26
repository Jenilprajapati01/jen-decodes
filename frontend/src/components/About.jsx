import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { getAbout } from '../api'

export default function About({ dialogRef }) {
  const [guide, setGuide] = useState({ loading: true })

  useEffect(() => {
    const controller = new AbortController()
    getAbout(controller.signal)
      .then(({ sections }) => setGuide({ sections }))
      .catch((error) => {
        if (!controller.signal.aborted) setGuide({ error: error.message })
      })
    return () => controller.abort()
  }, [])

  return (
    <dialog ref={dialogRef} className="question-library" aria-labelledby="about-title">
      <div className="question-library-shell">
        <header className="question-library-header">
          <h2 id="about-title">About jen.decodes</h2>
          <button type="button" className="workspace-button question-close" aria-label="Close about"
            onClick={() => dialogRef.current.close()}><X size={18} /></button>
        </header>
        <div className="question-results about-content">
          {guide.loading && <p role="status">Loading the app guide…</p>}
          {guide.error && <p role="alert">{guide.error}</p>}
          {guide.sections?.map(({ title, body }) => (
            <section key={title}>
              <h3>{title}</h3>
              <p>{body}</p>
            </section>
          ))}
        </div>
      </div>
    </dialog>
  )
}
