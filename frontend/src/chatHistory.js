import { useEffect, useRef, useState } from 'react'

const CHAT_PREFIX = 'jen.decodes:chat:'
const ACTIVE_KEY = 'jen.decodes:active-chat'
const SESSION_ID = /^[a-f0-9-]{36}$/i

function readMessages(value) {
  const chat = JSON.parse(value)
  if (!Array.isArray(chat?.messages) || !Number.isFinite(chat.updatedAt)) return null
  return chat
}

function loadHistory() {
  const chats = {}
  let activeId = crypto.randomUUID()
  try {
    const savedId = localStorage.getItem(ACTIVE_KEY)
    if (savedId && SESSION_ID.test(savedId)) activeId = savedId
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(CHAT_PREFIX)) continue
      const id = key.slice(CHAT_PREFIX.length)
      try {
        const chat = readMessages(localStorage.getItem(key))
        if (SESSION_ID.test(id) && chat?.messages.length) chats[id] = chat
      } catch {
        // A malformed entry should not hide the rest of the history.
      }
    }
    return { activeId, chats, error: '' }
  } catch {
    return { activeId, chats, error: 'Browser storage is unavailable. This chat might not be saved.' }
  }
}

export function useChatHistory() {
  const [initial] = useState(loadHistory)
  const [chats, setChats] = useState(initial.chats)
  const [activeId, setActiveId] = useState(initial.activeId)
  const [storageError, setStorageError] = useState(initial.error)
  const session = useRef(initial.activeId)
  const records = useRef(initial.chats)

  function updateRecord(id, chat) {
    const next = { ...records.current }
    if (chat?.messages.length) next[id] = chat
    else delete next[id]
    records.current = next
    setChats(next)
  }

  useEffect(() => {
    function sync(event) {
      if (!event.key?.startsWith(CHAT_PREFIX) || event.storageArea !== localStorage) return
      const id = event.key.slice(CHAT_PREFIX.length)
      if (!SESSION_ID.test(id)) return
      try {
        updateRecord(id, readMessages(event.newValue))
      } catch {
        // Ignore malformed updates from other tabs.
      }
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [])

  function persist(action) {
    try {
      action()
      setStorageError('')
    } catch {
      setStorageError('Browser storage is unavailable or full. Changes may be lost on reload.')
    }
  }

  function select(id) {
    session.current = id
    setActiveId(id)
    persist(() => localStorage.setItem(ACTIVE_KEY, id))
  }

  function addMessage(id, message) {
    let previous = records.current[id]?.messages ?? []
    try {
      const stored = readMessages(localStorage.getItem(CHAT_PREFIX + id))
      if (stored) {
        const known = new Set(stored.messages.map(({ id }) => id))
        previous = [...stored.messages, ...previous.filter(({ id }) => !known.has(id))]
      }
    } catch {
      // Keep the current transcript if persistent storage cannot be read.
    }
    if (previous.some(({ id }) => id === message.id)) return
    const chat = { messages: [...previous, message], updatedAt: Date.now() }
    updateRecord(id, chat)
    persist(() => {
      localStorage.setItem(CHAT_PREFIX + id, JSON.stringify(chat))
      localStorage.setItem(ACTIVE_KEY, session.current)
    })
  }

  function clear(id) {
    updateRecord(id, null)
    persist(() => localStorage.removeItem(CHAT_PREFIX + id))
  }

  return { chats, activeId, session, storageError, select, addMessage, clear }
}
