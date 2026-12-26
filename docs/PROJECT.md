# jen.decodes project documentation

jen.decodes is a local document assistant for course work. It finds evidence in searchable PDFs and a built-in guide, answers typed or spoken questions, and cites PDF pages or guide sections. Text and voice share the same retrieval pipeline and conversation ID.

## Setup and operation

Use Windows x64, PowerShell, Git, uv, Python 3.11, Node.js 22.12 or newer, npm, and a browser with microphone support. Use your own Groq Free plan key. Internet access is used for package and model downloads, answer generation, and speech transcription. See the [README](../README.md) for installation and account links.

Clone the repository or your fork if needed. Run commands from the repository root.

```powershell
uv venv --python 3.11 .venv
uv pip install --python .venv/Scripts/python.exe -r backend/requirements.txt --index-strategy unsafe-best-match
npm.cmd --prefix frontend ci
if (-not (Test-Path backend/.env)) { Copy-Item backend/.env.example backend/.env }
notepad backend/.env
```

Enter your key in `backend/.env`. Existing process environment variables take precedence. Restart FastAPI and the voice worker after changing settings.

| Setting | Default | Purpose |
| --- | --- | --- |
| `GROQ_API_KEY` | Empty | Required for generation and transcription |
| `GROQ_MODEL` | `openai/gpt-oss-20b` | Answer model |
| `LIVEKIT_URL` | `ws://127.0.0.1:7880` | Room server |
| `LIVEKIT_API_KEY` | `devkey` | Local development key |
| `LIVEKIT_API_SECRET` | `secret` | Local development signing secret |
| `PIPER_MODEL_PATH` | `models/en_US-lessac-medium.onnx` | Path relative to `backend/`. Keep the matching `.onnx.json` alongside it. |

### Index the library and start text chat

Create `data/` and copy in PDFs you have permission to process. If `backend/data/` exists, it takes precedence. An empty input folder is sufficient to index the built-in app guide. The first run can download the MiniLM embedding model.

```powershell
New-Item -ItemType Directory -Force data | Out-Null
.venv/Scripts/python.exe backend/ingest.py
```

Run FastAPI and Vite in separate PowerShell windows.

```powershell
.venv/Scripts/python.exe -m uvicorn main:app --app-dir backend --host 127.0.0.1 --port 8000
```

```powershell
npm.cmd --prefix frontend run dev
```

Open [jen.decodes](http://127.0.0.1:5173/). Ask “What technologies power jen.decodes?” to check the guide. Whenever PDF files or the guide change, stop FastAPI, rerun ingestion, restart FastAPI, and reload the browser. Stop foreground services with **Ctrl+C** in their own windows.

### Start voice mode

Install Piper model files and LiveKit once. The worker also loads Silero when initializing a room.

```powershell
New-Item -ItemType Directory -Force backend/models, .tools/livekit | Out-Null
.venv/Scripts/python.exe -m piper_tts.download_voices --data-dir backend/models en_US-lessac-medium
curl.exe -fL https://github.com/livekit/livekit/releases/download/v1.14.1/livekit_1.14.1_windows_amd64.zip -o .tools/livekit/livekit.zip
Expand-Archive -LiteralPath .tools/livekit/livekit.zip -DestinationPath .tools/livekit -Force
```

Keep Vite and FastAPI running. Start each voice service in a separate window.

```powershell
.tools/livekit/livekit-server.exe --dev --node-ip 127.0.0.1 --logging.level info
```

```powershell
.venv/Scripts/python.exe backend/voice_agent.py start --log-level INFO
```

Look for `registered worker` in the logs. In the browser, choose **Start voice**, allow the microphone, and speak after **Listening** appears. Choose **End voice** before shutting down.

## Using the app

| Control | Behavior |
| --- | --- |
| Question field | Enter up to 2,000 characters. **Enter** submits and **Shift+Enter** inserts a line break. |
| Welcome prompts | Submit one of the suggested questions directly. They appear in the empty state when a PDF is indexed. |
| **Questions** | Search the prompt library by question or topic. Copy a prompt and paste it into chat. |
| **Documents** | View detected PDFs, their text-page counts, and indexing statuses. Add documents through the local input directory. |
| **About** | Read the built-in guide used for questions about the app. |
| **History** | Open a saved conversation. Entries show the first question and are sorted by last update. |
| **New chat** | Create a fresh session ID and end any active voice connection. Previous chats stay in History. |
| **Clear conversation** | Stop voice, cancel pending text for the current chat, and reset its server memory. The browser removes the transcript after the reset succeeds. |
| **Start voice** | Connect, publish microphone audio, and show transcribed questions and answers in the active chat. |
| **Enable audio** | Unlock playback when the browser blocks autoplay. |
| **End voice** | Stop the microphone, detach playback audio, and leave the room. |

Citations appear below the answer. For PDF citations, open the original file in a separate PDF reader at the indicated 1-based page position. Printed page numbers can differ. For app citations, find the named section in **About**. A question outside the available evidence can return a prompt to try the library.

## Architecture

```mermaid
flowchart LR
    subgraph Local["Local machine"]
        Inputs["PDFs and app guide"] --> Ingest["Python ingestion"]
        Ingest --> DB["Chroma and manifest"]
        UI["React browser app"] -->|"HTTP"| API["FastAPI"]
        UI <-->|"WebRTC and room events"| LK["LiveKit"]
        LK <--> Worker["Voice worker"]
        Worker -->|"Shared chat endpoint"| API
        API --> DB
        API --> Guide["App guide JSON"]
        API --> Memory["Recent turns in RAM"]
        UI --> Storage["Browser localStorage"]
        Worker --> Piper["Local Piper speech"]
    end
    API -->|"Question, excerpts, optional context"| GroqChat["Groq chat"]
    Worker -->|"Speech audio"| Whisper["Groq Whisper"]
```

| Service | Address or role |
| --- | --- |
| React and Vite | `127.0.0.1:5173`. Tailwind and CSS style the UI, Lucide supplies icons, and LiveKit Client handles browser audio. |
| FastAPI and Uvicorn | `127.0.0.1:8000`. Handles chat, document metadata, guide content, resets, and dispatch. |
| LiveKit server | `127.0.0.1:7880` for signaling and control. The local development configuration also uses TCP 7881 and UDP 7882 for media. |
| LiveKit Agents worker | Registers as `voice-rag`. Runs Silero voice detection, Groq transcription, shared chat calls, and Piper playback. |

Both the browser and worker call `http://127.0.0.1:8000`. FastAPI accepts browser origins `http://localhost:5173` and `http://127.0.0.1:5173`, with GET and POST and the content-type header. Keep these addresses in sync if changing the ports.

## Document indexing

```mermaid
flowchart TD
    A["Scan input folder and app guide"] --> B["Hash inputs and read prior manifest"]
    B --> C{"Existing indexed content?"}
    C -->|Yes| D["Reuse manifest entry or vectors"]
    C -->|No| E["Extract pages or guide sections"]
    E --> F["Split text into overlapping chunks"]
    F --> G["Embed and persist missing chunks"]
    D --> H["Replace manifest"]
    G --> H
    H --> I["Remove inactive vectors"]
```

1. Ingestion scans the selected folder for top-level PDF files and includes `backend/app_guide.json`. The document ID incorporates the index version, source filename, and content digest. Unchanged files and identical content can reuse previous work.
2. PyPDF extracts text page by page. Blank pages are skipped, and extraction exceptions contribute to the unreadable count. Image-only scans need a searchable text layer first. Each PDF chunk carries its filename, 1-based page, and document ID. Guide chunks carry a section title instead of a page.
3. The LangChain splitter uses 800-character chunks with a configured 120-character overlap. CPU-based `sentence-transformers/all-MiniLM-L6-v2` creates normalized embeddings. Chroma persists them in the cosine-distance `pdf_documents` collection. Ingestion adds missing deterministic chunk IDs in batches of up to 128.
4. Ingestion replaces `backend/chroma_db/documents.json` through a temporary file and removes stale vectors. The manifest records file identity, digest, status, text-page or section count, chunk count, and unreadable pages. Statuses are `indexed`, `unreadable`, and `no extractable text`.

Treat `backend/chroma_db/` as derived data. For a clean rebuild, stop FastAPI, preserve the existing index under a backup name, then rerun ingestion from the original files. Review index versioning and digest reuse if embedding or chunking behavior changes.

## Text chat, retrieval, and memory

```mermaid
sequenceDiagram
    participant Browser
    participant API as FastAPI
    participant Index as Chroma
    participant Groq
    Browser->>API: POST /chat with question and session ID
    API->>API: Validate and acquire session lock
    API->>Index: Search active PDF or guide vectors
    Index-->>API: Ranked excerpts and metadata
    alt Excerpts available
        API->>Groq: Numbered excerpts, question, optional recent turns
        Groq-->>API: JSON answer and evidence IDs
        API->>API: Validate IDs and map citations
    else No excerpts
        API->>API: Use library fallback
    end
    API-->>Browser: Answer and sources
    Browser->>Browser: Save and display result
```

- App-related wording selects the guide when indexed. Other questions search indexed PDFs, with the guide used if the PDF library has no indexed entries.
- Retrieval requests up to 16 similarity matches, prioritizes chunks of at least 220 characters within that set, and supplies up to four excerpts to Groq.
- A follow-up heuristic detects references such as “that” or “tell me more.” It can add up to two recent questions to the vector query and send up to five truncated exchanges with the generation request.
- The prompt tells Groq to treat excerpts as evidence and return JSON containing an answer and integer evidence IDs. The backend validates IDs, builds citations from index metadata, and removes duplicate sources. Check important claims against the cited text because evidence-ID validation is structural.
- Empty retrieval and invalid or unsupported model results return the library fallback. Model calls have a 25-second timeout and no automatic retries. The API checks for client disconnects and cancels pending answer coroutines.
- A per-session lock serializes backend turns and resets. Server memory holds up to five exchanges per session until reset or restart. Browser history survives a server restart. Reopening a transcript does not repopulate backend memory.

## Voice pipeline

```mermaid
sequenceDiagram
    participant Browser
    participant API as FastAPI
    participant LK as LiveKit
    participant Worker
    participant Whisper as Groq Whisper
    Browser->>API: POST /livekit/token with session ID
    API->>LK: Dispatch voice-rag into a fresh room
    API-->>Browser: Room URL and join token
    Browser->>LK: Join and publish microphone audio
    LK->>Worker: Deliver microphone track
    Worker->>Worker: Detect speech turn with Silero
    Worker->>Whisper: Send speech for transcription
    Whisper-->>Worker: Final English transcript
    Worker-->>Browser: Transcript and Thinking via LiveKit
    Worker->>API: POST /chat with transcript and same session ID
    API-->>Worker: Answer and sources
    Worker-->>Browser: Answer and citations via LiveKit
    Worker->>Worker: Synthesize and resample with Piper
    Worker-->>Browser: Stream reply audio via LiveKit
```

The browser enables echo cancellation, noise suppression, and automatic gain control. The worker loads Silero and Piper before signaling **Listening**. The browser allows roughly 35 seconds after room connection for worker readiness. Transcription uses `whisper-large-v3-turbo` in English. Piper synthesizes locally on CPU and sends mono audio resampled to 24 kHz. The transcript shows citations while playback reads the answer text.

The interface moves through **Connecting**, **Listening**, **Thinking**, and **Speaking**. New speech can cancel a pending answer or interrupt playback. Changing chats or ending voice releases the mic and disconnects the room. Participant departure triggers per-room worker cleanup. Chat generation and transcription have separate rate-limit cooldowns.

## HTTP and voice events

FastAPI publishes [interactive API docs](http://127.0.0.1:8000/docs) and its [OpenAPI schema](http://127.0.0.1:8000/openapi.json) when running.

| Endpoint | JSON body | Success result |
| --- | --- | --- |
| `GET /health` | None | `status`, `groq_configured`, `voice_model_available`. Flags check key presence and Piper file presence. |
| `GET /documents` | None | `documents` array with `filename`, `status`, `pages`, `chunks`, and `unreadable_pages`. Guide excluded. |
| `GET /about` | None | `sections` from the built-in guide |
| `POST /chat` | `session_id`, `question` | `answer` and `sources`. Each source contains `filename` and `page` or `section`. A fallback has an empty source list. |
| `POST /session/reset` | `session_id` | `{"status":"ok"}` after clearing server-side session memory |
| `POST /livekit/token` | `session_id` | `url` and `token`. The five-minute token grants access to a single room, microphone publishing, and subscription. |

Session IDs accept 1–80 ASCII letters, digits, underscores, and hyphens. Questions accept 1–2,000 characters and must contain non-whitespace text. POST requests require JSON. The frontend generates UUIDs. Example with a configured Groq key and running API:

```powershell
$body = @{ session_id = 'docs-demo'; question = 'What technologies power jen.decodes?' } | ConvertTo-Json
Invoke-RestMethod http://127.0.0.1:8000/chat -Method Post -ContentType 'application/json' -Body $body
```

| HTTP status | Meaning |
| --- | --- |
| `422` | Schema validation or blank question |
| `429` | Groq chat rate limited. A known cooldown adds a `Retry-After` header. |
| `499` | Chat request canceled after a client disconnect |
| `502` | Chat provider or connection error |
| `503` | Missing or rejected key, unavailable index, missing voice files, or failed LiveKit dispatch |

The worker sends reliable JSON events on the `voice-rag` topic, addressed to the expected participant. The browser accepts events from an agent in the current room.

| Event type | Payload |
| --- | --- |
| `state` | `state`, one of `Listening`, `Thinking`, or `Speaking` |
| `transcript` | `id`, `text` |
| `answer` | `id`, `text`, `sources` in chat response format |
| `error` | `message` |

## Data and privacy

| Data | Storage or destination |
| --- | --- |
| Original PDFs and local index | Local filesystem. Selected text excerpts travel to Groq for generation. |
| Questions and recent context | Questions and optional selected follow-up context travel to Groq. Recent exchanges are held in FastAPI memory. |
| Saved transcripts | Browser localStorage with `jen.decodes:chat:<session-id>` records and a `jen.decodes:active-chat` key. Bound to the browser profile and origin. |
| Audio | The microphone publishes to the local LiveKit room. Captured speech goes to Groq for transcription. Piper-generated speech plays back through LiveKit. |
| Credentials | Server-side environment or `backend/.env`. The browser receives a scoped room token. |

Clearing browser site data removes history for that origin. Clearing a conversation in the app also resets that session's backend memory. Use a consistent hostname and port to find the same history. This setup targets localhost with development credentials. The application has no login or session ownership checks.

## Source map and contribution

| Source | Responsibility |
| --- | --- |
| [frontend/index.html](../frontend/index.html), [main.jsx](../frontend/src/main.jsx), [index.css](../frontend/src/index.css) | Entry point, React mounting, and styling |
| [App.jsx](../frontend/src/App.jsx), [components](../frontend/src/components/) | UI state, dialogs, chat, and browser voice controls |
| [chatHistory.js](../frontend/src/chatHistory.js), [questions.js](../frontend/src/questions.js), [api.js](../frontend/src/api.js) | Browser persistence, suggested prompts, and HTTP client |
| [package.json](../frontend/package.json), [package-lock.json](../frontend/package-lock.json), [vite.config.js](../frontend/vite.config.js) | Frontend dependencies, scripts, and build and server configuration |
| [main.py](../backend/main.py), [config.py](../backend/config.py), [.env.example](../backend/.env.example) | HTTP routes, validation, and application settings |
| [ingest.py](../backend/ingest.py), [app_guide.json](../backend/app_guide.json) | Indexing pipeline and built-in content |
| [rag.py](../backend/rag.py), [memory.py](../backend/memory.py) | Retrieval, prompts, evidence validation, and recent turns |
| [voice_agent.py](../backend/voice_agent.py), [tts.py](../backend/tts.py) | Worker, STT, interruption, and Piper synthesis |
| [requirements.txt](../backend/requirements.txt) | Pinned backend packages and CPU PyTorch index |

Create a branch and follow [AGENTS.md](../AGENTS.md). Keep retrieval and answer generation shared across both modes. Preserve PDF and guide citations. Update and reindex the app guide when user-visible behavior changes. Inspect the diff and staged files before submitting and record what you tested. Keep credentials, private PDFs, transcripts, generated indexes, models, local tools, environments, and installed packages out of commits. The [README](../README.md) includes fork and submission steps.

## Verification and troubleshooting

```powershell
uv pip check --python .venv/Scripts/python.exe
.venv/Scripts/python.exe -m compileall -q backend
npm.cmd --prefix frontend run build
git diff --check
Invoke-RestMethod http://127.0.0.1:8000/health
(Invoke-RestMethod http://127.0.0.1:8000/documents).documents
(Invoke-RestMethod http://127.0.0.1:8000/about).sections
```

| Test | Expected result |
| --- | --- |
| PDF grounding | Index a text PDF, ask a focused question, and compare the answer with the cited page. Ask an unrelated question to check the fallback. |
| Guide grounding | Ask about the stack, verify the guide citation, and find the same section in **About**. |
| Chat history | Create two chats, switch between them, reload, and clear one. Verify the other still appears. |
| Voice | Check microphone permission, transcript, citations, playback, interruption, and **End voice**. |
| UI | Check desktop and narrow layouts, keyboard interactions, dialogs, and error messages. |
| Index changes | Add or replace a PDF, restart around ingestion, and refresh the library. |

| Symptom | Check |
| --- | --- |
| Browser cannot reach API | Check FastAPI logs, `/health`, the local port, and browser origin. |
| Wrong or missing documents | Verify the selected input directory, indexing output, and browser refresh after restart. |
| PDF has no extractable text | Confirm text can be selected in a PDF reader. Run OCR first if the pages are scans. |
| Groq rejects the request | Verify the key, model, and network. Restart both Python services after editing settings. |
| Rate limited | Wait for the reported cooldown. Chat and transcription limits are separate. |
| Voice stays on Connecting | Check LiveKit, worker registration, consistent settings, and model-loading logs. |
| Microphone unavailable | Open the app on localhost, allow microphone access, and select an input device. |
| Transcript appears but playback is silent | Use **Enable audio**, check the output device, and confirm both Piper files are available. |
| History missing after changing URL | Reopen the same origin and browser profile. Check for unavailable or full local storage. |
| Port already in use | Identify the service bound to 5173, 8000, or 7880 before restarting. |

For a course demo, show the indexed library, verify a text answer at its cited page, ask a related follow-up aloud, then start a new chat and reopen the previous conversation.
