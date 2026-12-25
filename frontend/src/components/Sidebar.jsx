import { AudioLines, FileText, Plus, Trash2, X } from 'lucide-react'

export default function Sidebar({ documents, loadError, loading, open, close, reset, resetting }) {
  return (
    <aside className={`sidebar ${open ? 'sidebar-open' : ''}`} aria-label="Workspace">
      <div className="brand">
        <span className="brand-icon"><AudioLines size={19} /></span>
        <span>Voice RAG Assistant</span>
        <button type="button" className="icon-button mobile-close" aria-label="Close sidebar" onClick={close}>
          <X size={19} />
        </button>
      </div>
      <button type="button" className="new-chat" onClick={() => reset(true)} disabled={resetting}>
        <Plus size={18} /> New chat
      </button>
      <section className="documents" aria-label="PDF documents">
        <h2>Documents</h2>
        {loading && <p className="sidebar-note">Loading documents…</p>}
        {loadError && <p className="sidebar-note" role="status">{loadError}</p>}
        {!loading && !loadError && !documents.length && <p className="sidebar-note">No PDFs indexed yet.</p>}
        <ul>
          {documents.map((doc) => (
            <li key={doc.filename}>
              <FileText size={17} aria-hidden="true" />
              <span>
                <strong>{doc.filename}</strong>
                <small>{doc.status === 'indexed' ? `${doc.pages} text pages` : doc.status}</small>
              </span>
            </li>
          ))}
        </ul>
      </section>
      <button type="button" className="clear-chat" onClick={() => reset(false)} disabled={resetting}>
        <Trash2 size={16} /> Clear conversation
      </button>
    </aside>
  )
}
