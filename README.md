# Voice RAG Assistant

Ask questions about local PDFs by typing or using your microphone. The app retrieves PDF excerpts with MiniLM and Chroma, sends them to Groq for a grounded answer, and displays filename and page citations. In voice mode, Silero detects turns, Groq Whisper transcribes them, and Piper reads the answer. Both modes share the last five exchanges in the running backend.

## 1. Set up the backend and index the PDFs

Use Windows PowerShell from the project root. Install [uv](https://docs.astral.sh/uv/getting-started/installation/) and Node.js 22.12 or newer (an LTS release is recommended). uv installs Python 3.11 if needed.

```powershell
uv venv --python 3.11 .venv
uv pip install -r backend/requirements.txt --index-strategy unsafe-best-match
if (-not (Test-Path backend/.env)) { Copy-Item backend/.env.example backend/.env }
notepad backend/.env
```

In `backend/.env`, set `GROQ_API_KEY` to a key from a Groq Free plan account. `GROQ_MODEL` defaults to `openai/gpt-oss-20b`. If you select another model, use one available on your plan that supports JSON mode. Keep the development LiveKit credentials on localhost. [Groq Free plan limits](https://console.groq.com/docs/rate-limits)

Keep the supplied PDFs in `data/`. If you create `backend/data/`, it takes precedence. The first indexing run downloads MiniLM and may take several minutes on CPU for large PDFs.

```powershell
.venv/Scripts/python backend/ingest.py
```

After changing the PDFs, stop FastAPI, rerun ingestion, then restart FastAPI. Identical copies share stored chunks. Updated and deleted PDFs are removed from retrieval. The document list reports unreadable files or PDFs without extractable text. Page numbers are one-based PDF pages.

## 2. Set up voice

Download the local Piper English voice. Keep the generated `.onnx` and `.onnx.json` files together under `backend/models/`. If you use a different Piper voice, update `PIPER_MODEL_PATH` in `backend/.env`. [Lessac voice and dataset terms](https://huggingface.co/rhasspy/piper-voices/blob/main/en/en_US/lessac/medium/MODEL_CARD)

```powershell
New-Item -ItemType Directory -Force backend/models | Out-Null
.venv/Scripts/python -m piper_tts.download_voices --data-dir backend/models en_US-lessac-medium
```

Download and unzip the [LiveKit 1.14.1 Windows x64 release](https://github.com/livekit/livekit/releases/download/v1.14.1/livekit_1.14.1_windows_amd64.zip) and put the directory containing `livekit-server.exe` on PATH. In the first PowerShell window, run:

```powershell
livekit-server.exe --dev --node-ip 127.0.0.1 --logging.level info
```

In a second PowerShell window at the project root, start FastAPI:

```powershell
.venv/Scripts/python -m uvicorn main:app --app-dir backend --host 127.0.0.1 --port 8000
```

In a third window at the project root, start the voice worker:

```powershell
.venv/Scripts/python backend/voice_agent.py start --log-level INFO
```

For text-only use, start FastAPI and the frontend. LiveKit and the voice worker are needed for voice.

## 3. Run the frontend

In a fourth PowerShell window at the project root:

```powershell
npm.cmd --prefix frontend ci
npm.cmd --prefix frontend run dev
```

Open [http://127.0.0.1:5173](http://127.0.0.1:5173/). Select **Start voice**, allow microphone access, and speak when the status is **Listening**. Speak during playback to interrupt. Select **End voice** to stop playback and release the microphone. To check a production build, run `npm.cmd --prefix frontend run build`.

### Troubleshooting

- Check [the backend health endpoint](http://127.0.0.1:8000/health) for Groq and Piper setup. Restart FastAPI and the worker after editing `backend/.env`.
- If the document list is empty, run ingestion and check the reported PDF statuses.
- If voice stays on **Connecting**, check that the local LiveKit server and voice worker are running. If Windows denies microphone access, enable it in the browser site settings and Windows privacy settings.
- Groq Free plan accounts have request and audio quotas. Wait for the quota window to reset if transcription or chat is rate-limited.
