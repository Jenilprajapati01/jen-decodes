import os
from pathlib import Path

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent
load_dotenv(BASE_DIR / ".env")
DATA_DIR = BASE_DIR / "data"
# The supplied data folder stays in place. A backend/data folder takes precedence.
if not DATA_DIR.is_dir():
    DATA_DIR = BASE_DIR.parent / "data"
DB_DIR = BASE_DIR / "chroma_db"
GROQ_API_KEY = os.getenv("GROQ_API_KEY", "").strip()
GROQ_MODEL = os.getenv("GROQ_MODEL", "openai/gpt-oss-20b")
LIVEKIT_URL = os.getenv("LIVEKIT_URL", "ws://127.0.0.1:7880")
LIVEKIT_API_KEY = os.getenv("LIVEKIT_API_KEY", "devkey")
LIVEKIT_API_SECRET = os.getenv("LIVEKIT_API_SECRET", "secret")
VOICE_AGENT_NAME = "voice-rag"
PIPER_MODEL_PATH = BASE_DIR / os.getenv(
    "PIPER_MODEL_PATH", "models/en_US-lessac-medium.onnx"
)
BACKEND_URL = "http://127.0.0.1:8000"


def voice_model_available():
    return PIPER_MODEL_PATH.is_file() and PIPER_MODEL_PATH.with_suffix(".onnx.json").is_file()
