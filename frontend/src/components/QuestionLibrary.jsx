import { useState } from 'react'
import { Check, Copy, Search, X } from 'lucide-react'
import { questionGroups } from '../questions'

const totalQuestions = questionGroups.reduce((total, group) => total + group.questions.length, 0)

export default function QuestionLibrary({ dialogRef }) {
  const [search, setSearch] = useState('')
  const [copied, setCopied] = useState('')
  const [copyError, setCopyError] = useState('')
  const query = search.trim().toLowerCase()
  const matches = questionGroups.map(({ title, questions }) => ({
    title,
    questions: title.toLowerCase().includes(query)
      ? questions
      : questions.filter((question) => question.toLowerCase().includes(query)),
  })).filter(({ questions }) => questions.length)
  const matchCount = matches.reduce((total, group) => total + group.questions.length, 0)

  async function copy(question) {
    setCopyError('')
    try {
      await navigator.clipboard.writeText(question)
      setCopied(question)
    } catch {
      setCopied('')
      setCopyError('Clipboard access failed. Select the question text and copy it manually.')
    }
  }

  return (
    <dialog ref={dialogRef} className="question-library" aria-labelledby="question-library-title"
      onClose={() => { setCopied(''); setCopyError('') }}>
      <div className="question-library-shell">
        <header className="question-library-header">
          <div>
            <h2 id="question-library-title">Questions</h2>
            <p>Browse {totalQuestions} questions based on the PDFs. Copy one and paste it into chat.</p>
          </div>
          <button type="button" className="workspace-button question-close" aria-label="Close questions"
            onClick={() => dialogRef.current.close()}><X size={18} /></button>
          <label className="question-search">
            <Search size={17} aria-hidden="true" />
            <input type="search" aria-label="Search questions" placeholder="Search questions" value={search}
              onChange={(event) => setSearch(event.target.value)} />
          </label>
          {query && <p role="status" className="question-feedback">{matchCount} of {totalQuestions} questions</p>}
          {copyError && <p role="alert" className="question-feedback">{copyError}</p>}
        </header>
        <div className="question-results">
          {matches.map(({ title, questions }) => (
            <section key={title} className="question-group">
              <h3>{title}</h3>
              <ul>
                {questions.map((question) => (
                  <li key={question}>
                    <span>{question}</span>
                    <button type="button" className="workspace-button question-copy"
                      aria-label={copied === question ? `Copied: ${question}` : `Copy: ${question}`}
                      onClick={() => copy(question)}>
                      {copied === question ? <Check size={15} /> : <Copy size={15} />}
                      {copied === question ? 'Copied' : 'Copy'}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          {!matches.length && <p className="question-feedback">No matching questions. Try another topic.</p>}
        </div>
        <span className="sr-only" role="status">{copied ? 'Question copied to clipboard.' : ''}</span>
      </div>
    </dialog>
  )
}
