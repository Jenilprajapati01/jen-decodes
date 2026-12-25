import asyncio
import json
import logging
from contextlib import suppress
from datetime import timedelta
from uuid import uuid4

import aiohttp
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from groq import APIConnectionError, APIStatusError, AuthenticationError, RateLimitError
from livekit import api
from pydantic import BaseModel, Field

from config import (
    GROQ_API_KEY, LIVEKIT_API_KEY, LIVEKIT_API_SECRET, LIVEKIT_URL,
    VOICE_AGENT_NAME, voice_model_available,
)
from ingest import read_index
from memory import reset
from rag import ask_question

app = FastAPI(title="Voice RAG Assistant")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_methods=["GET", "POST"], allow_headers=["Content-Type"],
)
logger = logging.getLogger(__name__)


class SessionRequest(BaseModel):
    session_id: str = Field(min_length=1, max_length=80, pattern=r"^[A-Za-z0-9_-]+$")


class ChatRequest(SessionRequest):
    question: str = Field(min_length=1, max_length=2000)


def require_groq():
    if not GROQ_API_KEY:
        raise HTTPException(503, "Set GROQ_API_KEY in backend/.env and restart the backend.")


@app.get("/health")
def health():
    return {
        "status": "ok",
        "groq_configured": bool(GROQ_API_KEY),
        "voice_model_available": voice_model_available(),
    }


@app.get("/documents")
def documents():
    return {
        "documents": [
            {key: value for key, value in entry.items() if key not in {"document_id", "digest"}}
            for entry in read_index().values()
        ]
    }


@app.post("/chat")
async def chat(body: ChatRequest, request: Request):
    if not body.question.strip():
        raise HTTPException(422, "Enter a question.")
    require_groq()
    # A canceled voice turn closes its HTTP request. Cancel its RAG coroutine too.
    task = asyncio.create_task(ask_question(body.question, body.session_id))
    try:
        while not task.done():
            if await request.is_disconnected():
                raise HTTPException(499, "Request canceled.")
            await asyncio.wait({task}, timeout=0.15)
        return task.result()
    except RateLimitError as exc:
        raise HTTPException(429, "Groq's rate limit was reached. Try again in a moment.") from exc
    except AuthenticationError as exc:
        raise HTTPException(503, "Groq rejected the API key. Check backend/.env.") from exc
    except (APIStatusError, APIConnectionError) as exc:
        logger.warning("Groq request failed: %s", type(exc).__name__)
        raise HTTPException(502, "Groq could not answer. Check the model setting and connection.") from exc
    except (OSError, RuntimeError) as exc:
        logger.exception("RAG request failed")
        raise HTTPException(503, "The local document index is unavailable. Check the backend logs.") from exc
    finally:
        if not task.done():
            task.cancel()
            with suppress(asyncio.CancelledError):
                await task


@app.post("/session/reset")
async def reset_session(body: SessionRequest):
    await reset(body.session_id)
    return {"status": "ok"}


@app.post("/livekit/token")
async def voice_token(body: SessionRequest):
    require_groq()
    if not voice_model_available():
        raise HTTPException(503, "The Piper voice files are missing. See the README for setup.")
    # A fresh room per connection keeps dispatch and audio isolated on reconnect.
    room_name = f"rag-{body.session_id}-{uuid4().hex}"
    try:
        async with api.LiveKitAPI(
            LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET,
            timeout=aiohttp.ClientTimeout(total=5),
        ) as livekit:
            await livekit.agent_dispatch.create_dispatch(api.CreateAgentDispatchRequest(
                agent_name=VOICE_AGENT_NAME, room=room_name,
                metadata=json.dumps({"session_id": body.session_id}),
            ))
    except (aiohttp.ClientError, api.TwirpError, TimeoutError) as exc:
        raise HTTPException(503, "Could not reach the local LiveKit server. Check that it is running.") from exc
    token = (
        api.AccessToken(LIVEKIT_API_KEY, LIVEKIT_API_SECRET)
        .with_identity(f"user-{body.session_id}")
        .with_ttl(timedelta(minutes=5))
        .with_grants(api.VideoGrants(
            room_join=True, room=room_name, can_publish=True,
            can_subscribe=True, can_publish_data=False, can_publish_sources=["microphone"],
        ))
        .to_jwt()
    )
    return {"url": LIVEKIT_URL, "token": token}
