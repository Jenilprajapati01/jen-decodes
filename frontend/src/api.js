const API_URL = 'http://127.0.0.1:8000'

async function request(path, body, signal) {
  let response
  try {
    response = await fetch(API_URL + path, {
      ...(body && {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
      signal,
    })
  } catch (error) {
    if (error.name === 'AbortError') throw error
    throw new Error('Could not reach the local backend. Check that it is running.')
  }
  const data = await response.json()
  if (!response.ok) {
    throw new Error(typeof data.detail === 'string' ? data.detail : 'The request could not be completed.')
  }
  return data
}

export const listDocuments = (signal) => request('/documents', null, signal)
export const getAbout = (signal) => request('/about', null, signal)
export const ask = (question, sessionId, signal) =>
  request('/chat', { question, session_id: sessionId }, signal)
export const resetSession = (sessionId, signal) =>
  request('/session/reset', { session_id: sessionId }, signal)
export const getVoiceToken = (sessionId, signal) =>
  request('/livekit/token', { session_id: sessionId }, signal)
