# Working on jen.decodes

Use this guide when contributing as a student or with a coding assistant. Start with [README.md](README.md) for setup. Run commands from the repository root unless a command specifies a different directory.

## Find the code

| Change | Start here |
| --- | --- |
| React layout and chat controls | `frontend/src/App.jsx`, `frontend/src/components/`, `frontend/src/index.css` |
| Saved conversations | `frontend/src/chatHistory.js` |
| Suggested prompts | `frontend/src/questions.js` |
| API calls from React | `frontend/src/api.js` |
| HTTP routes and validation | `backend/main.py` |
| PDF extraction and indexing | `backend/ingest.py` |
| Retrieval, prompts, and citations | `backend/rag.py` |
| Conversation context | `backend/memory.py` |
| LiveKit worker and local speech | `backend/voice_agent.py`, `backend/tts.py` |
| About content and answers about the app | `backend/app_guide.json` |

## Make a change

1. Clone the course repository or your fork, then create a branch for the change.
2. Make the smallest change that solves the problem. Follow the existing React and Python patterns.
3. Test the path you changed. Use the checklist below to pick the relevant checks.
4. Inspect your Git diff, stage the relevant source files, and push your branch. In your submission, explain what changed and what you tested.

Text and voice use the same `/chat` endpoint and session ID. Keep retrieval and answer generation in the backend so both modes behave consistently. Preserve PDF filename and page citations and app-guide section citations. Answers must be supported by the indexed library.

The app guide is indexed content as well as UI copy. Update it when the behavior students see changes, then stop FastAPI, rerun `backend/ingest.py`, and restart FastAPI. The PDF directory and index are local. Use documents you’re allowed to process.

## Check your changes

```powershell
uv pip check --python .venv/Scripts/python.exe
.venv/Scripts/python.exe -m compileall -q backend
npm.cmd --prefix frontend run build
git diff --check
```

- **Frontend** — Verify the affected controls on desktop and mobile. If you change History, test New chat, switching back, reload, and clearing a single chat.
- **Retrieval** — Index a PDF and ask a focused question. Compare the citation with the actual PDF page. Ask an unrelated question and verify that the assistant redirects you to the library.
- **App guide** — Ask which frameworks the app uses. Look for a citation from the app guide. Confirm the same information appears in **About**.
- **Voice** — Check microphone permission, the transcript, playback, interruption, and End voice using the local server.
- **Git** — Inspect `git status --short` and `git diff --cached --name-only` before committing. Report when a live check could not run.

## Keep local files local

Use `backend/.env.example` to document settings and `backend/.env` for your own credentials. Stage the application source and lockfile. Keep API keys, personal PDFs, browser transcripts, downloaded models, generated Chroma files, virtual environments, and installed dependencies out of commits. Use the Groq Free plan and local LiveKit for class work.
