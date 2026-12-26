# jen.decodes · Voice RAG Assistant

jen.decodes is an AI assistant for your PDFs. Ask by text or voice, get answers with page citations, and reopen previous conversations from **History**. The app runs on your computer and uses Groq for answer generation and speech transcription.

For the full setup, architecture diagrams, API reference, and verification checklist, see the [project documentation](docs/PROJECT.md).

## Project overview

**Problem.** Finding a specific answer across several long PDFs can take time, and an answer without a page reference is hard to check.

**Objective.** Build a document assistant that finds relevant passages, answers in plain English, and points readers to the pages it used. Text and voice share the same retrieval and conversation pipeline.

**What to demonstrate.** Index a PDF, ask a question about it, and open the cited page. Ask a follow-up by voice, then start a new chat and reopen the original transcript from **History**. Explain which parts run locally and which requests go to Groq.

## What you can try

- **Questions** contains 50 searchable prompts about language models, RAG, AI agents, and governance. These are based on the original project's PDF topics. Add PDFs on those subjects to try them with citations.
- **About** explains how the app works. You can also ask the assistant questions about itself, such as “What tech stack was used to build this app?”
- **History** saves transcripts in the current browser. **New chat** starts a separate conversation. **Clear conversation** removes the current saved transcript and its session memory.
- The assistant answers from your PDFs or the app guide. When the library does not cover a question, try a prompt from **Questions** or add a PDF on the topic.

## Quick start on Windows

These commands were prepared for **Windows x64, PowerShell, and CPU-only Python 3.11**. Install [Git for Windows](https://git-scm.com/install/windows), [Node.js 22.12 or newer](https://nodejs.org/en/download), and [uv](https://docs.astral.sh/uv/getting-started/installation/). Use your own [Groq API key](https://console.groq.com/keys) from a Free plan account. Internet access is needed for the initial downloads and for Groq requests.

### 1. Clone the repository and install dependencies

Replace `OWNER` with the GitHub account that hosts the project. If the repository has a different name, use its actual clone URL and folder name.

```powershell
git clone https://github.com/OWNER/jen-decodes.git
Set-Location jen-decodes

uv venv --python 3.11 .venv
uv pip install --python .venv/Scripts/python.exe -r backend/requirements.txt --index-strategy unsafe-best-match
npm.cmd --prefix frontend ci
```

### 2. Configure Groq and index your documents

```powershell
if (-not (Test-Path backend/.env)) { Copy-Item backend/.env.example backend/.env }
notepad backend/.env
```

Paste your own key after `GROQ_API_KEY=`, then save. The example file includes the default Groq model, localhost LiveKit settings, and the default Piper model path. Keep the key in `backend/.env`.

```powershell
New-Item -ItemType Directory -Force data | Out-Null
```

Copy the PDFs you want to use into `data/`, then run:

```powershell
.venv/Scripts/python.exe backend/ingest.py
```

The original PDFs are separate from the GitHub repository. An empty `data/` folder is enough to index the included app guide and ask about jen.decodes. The first ingestion downloads MiniLM, and large PDFs can take several minutes to index. After adding, changing, or removing PDFs, stop FastAPI, rerun ingestion, and restart FastAPI. If `backend/data/` exists, it takes precedence over `data/`.

### 3. Start text chat

Open two PowerShell windows in the project folder and keep them running.

**Window 1** runs FastAPI.

```powershell
.venv/Scripts/python.exe -m uvicorn main:app --app-dir backend --host 127.0.0.1 --port 8000
```

**Window 2** runs the React frontend.

```powershell
npm.cmd --prefix frontend run dev
```

Open [jen.decodes](http://127.0.0.1:5173/) and try asking “What technologies power jen.decodes?” The answer should cite the app guide. You can stop each service with **Ctrl+C** in its PowerShell window.

### 4. Add voice mode

Install the English Piper voice and download the tested Windows LiveKit server from the project folder.

```powershell
New-Item -ItemType Directory -Force backend/models, .tools/livekit | Out-Null
.venv/Scripts/python.exe -m piper_tts.download_voices --data-dir backend/models en_US-lessac-medium

curl.exe -fL https://github.com/livekit/livekit/releases/download/v1.14.1/livekit_1.14.1_windows_amd64.zip -o .tools/livekit/livekit.zip
Expand-Archive -LiteralPath .tools/livekit/livekit.zip -DestinationPath .tools/livekit -Force
```

The Piper download creates an `.onnx` model and its matching `.onnx.json` file. Keep them together. If you install another voice, update `PIPER_MODEL_PATH` in `backend/.env`. [Lessac voice model card](https://huggingface.co/rhasspy/piper-voices/blob/main/en/en_US/lessac/medium/MODEL_CARD)

**Window 3** runs LiveKit.

```powershell
.tools/livekit/livekit-server.exe --dev --node-ip 127.0.0.1 --logging.level info
```

**Window 4** runs the voice worker.

```powershell
.venv/Scripts/python.exe backend/voice_agent.py start --log-level INFO
```

Keep the frontend and FastAPI running. Open the app, choose **Start voice**, allow microphone access, and speak when it shows **Listening**. Speak during playback to interrupt. Use **End voice** to release the microphone. The LiveKit development credentials in the example are for localhost.

## How it works

```mermaid
flowchart LR
    Docs["PDFs and app guide"] --> Index["PyPDF, chunking, and MiniLM"]
    Index --> Chroma[("Local ChromaDB")]
    Text["Typed question"] --> API["FastAPI /chat"]
    Audio["Microphone"] --> STT["LiveKit, Silero and Groq Whisper"]
    STT --> API
    Chroma --> API
    API --> Groq["Groq answer generation"]
    Groq --> UI["Answer and citations in React"]
    Groq --> Voice["Piper speech for voice turns"]
```

| Part | Stack |
| --- | --- |
| Frontend | React, JavaScript, Vite, Tailwind CSS, Lucide |
| Backend | Python 3.11, FastAPI, Uvicorn, LangChain |
| Retrieval | PyPDF, MiniLM sentence embeddings, persistent ChromaDB |
| Answer generation | Groq, with `openai/gpt-oss-20b` as the default model |
| Voice | Self-hosted LiveKit, LiveKit Agents, Silero VAD, Groq Whisper Large V3 Turbo, local Piper TTS |

```text
backend/                 API, PDF ingestion, app guide, RAG, and voice worker
frontend/                React app and npm lockfile
data/                    Local PDF input folder you create
AGENTS.md                 Maintainer and student contribution guide
```

Selected PDF excerpts and questions go to Groq for chat. Voice audio goes to Groq for transcription. PDFs, embeddings, Piper synthesis, and the voice room are local. Browser transcripts survive a reload. The backend's last five exchanges for follow-up questions are kept in memory until FastAPI restarts.

## Verify your setup

Run these from the project folder with FastAPI running:

```powershell
Invoke-RestMethod http://127.0.0.1:8000/health
(Invoke-RestMethod http://127.0.0.1:8000/documents).documents
(Invoke-RestMethod http://127.0.0.1:8000/about).sections
npm.cmd --prefix frontend run build
```

Try one question about your PDF and check the cited page. For voice, ask the same question aloud and verify that both the transcript and the spoken answer arrive.

| Problem | What to check |
| --- | --- |
| The app asks for `GROQ_API_KEY` | Save your key in `backend/.env`. Restart FastAPI and the voice worker. |
| The document list is empty | Add a text-based PDF and rerun ingestion. Image-only scans need a text layer first. |
| Voice stays on Connecting | Verify that LiveKit and the worker are running, then check browser microphone permission. |
| The Piper model is missing | Check for both downloaded files in `backend/models/` and the path in `backend/.env`. |
| Groq returns a rate limit | Wait for the reported cooldown. Chat and transcription have separate limits. [Groq limits](https://console.groq.com/docs/rate-limits) |
| A port is already in use | Stop the extra service on port 5173, 8000, or 7880, then retry. |

## Share your work on GitHub

Students who only want to run the project can clone it. To submit changes under your own GitHub account, use **Fork** on GitHub and clone your fork. Work on a branch such as `student/my-improvement`.

```powershell
git switch -c student/my-improvement
git status --short
git add -- README.md AGENTS.md backend frontend
git diff --cached --stat
git commit -m "Describe your improvement"
git push -u origin student/my-improvement
```

Stage the files relevant to your changes. Include `frontend/package-lock.json` when npm dependencies change. Keep keys, PDF inputs, models, local tools, and the generated index out of the repository. Share course PDFs separately if you have permission to distribute them. [Fork a repository](https://docs.github.com/en/pull-requests/how-tos/work-with-forks/fork-a-repo)

### Publish an existing local copy for the first time

Create an empty repository on GitHub named `jen-decodes`. Leave the README, gitignore, and license initialization boxes unchecked because the local project already has commits. From the project folder, run the commands below with your actual GitHub username. Use the browser sign-in prompt from Git Credential Manager if asked.

```powershell
git status --short
git add -- .gitignore README.md AGENTS.md backend frontend
git diff --cached --name-only
git commit -m "Prepare jen.decodes for student use"
git remote add origin https://github.com/YOUR-USERNAME/jen-decodes.git
git remote -v
git push -u origin main
```

If the changes are already committed, skip the commit step. If `origin` already points to another repository, check its URL and use `git remote set-url origin <your-repository-url>` when you intend to replace it. Publishing shares the source code. Each student still runs their own local copy. [Publish local code to GitHub](https://docs.github.com/en/migrations/importing-source-code/using-the-command-line-to-import-source-code/adding-locally-hosted-code-to-github)
