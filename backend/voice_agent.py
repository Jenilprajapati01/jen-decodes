import asyncio
import json
import logging
from contextlib import suppress
from math import ceil, isfinite
from threading import Lock
from time import monotonic
from uuid import uuid4

import httpx
from livekit.agents import (
    APIConnectOptions, APIStatusError, Agent, AgentServer, AgentSession,
    SessionConnectOptions, cli, room_io, stt,
)
from livekit.plugins import groq, silero
from openai import AsyncOpenAI

from config import (
    BACKEND_URL, GROQ_API_KEY, LIVEKIT_API_KEY, LIVEKIT_API_SECRET, LIVEKIT_URL,
    VOICE_AGENT_NAME, voice_model_available,
)
from tts import PiperSpeech

logger = logging.getLogger(__name__)
server = AgentServer(
    ws_url=LIVEKIT_URL, api_key=LIVEKIT_API_KEY, api_secret=LIVEKIT_API_SECRET,
    num_idle_processes=0, host="127.0.0.1",
    # In local development, indexing should not keep an idle worker from joining.
    load_fnc=lambda worker: min(len(worker.active_jobs) / 4, 1.0),
    load_threshold=1.0,
)


class VoiceTranscription(groq.STT):
    # LiveKit runs Windows room jobs on separate threads in the same worker.
    _lock = Lock()
    _retry_at = 0.0

    def __init__(self, emit):
        self.emit_status = emit
        self.whisper_client = AsyncOpenAI(
            base_url="https://api.groq.com/openai/v1",
            api_key=GROQ_API_KEY,
            max_retries=0,
            http_client=httpx.AsyncClient(event_hooks={"response": [self._observe_response]}),
        )
        super().__init__(model="whisper-large-v3-turbo", language="en", client=self.whisper_client,
                         api_key=GROQ_API_KEY)

    @classmethod
    async def _observe_response(cls, response):
        # The LiveKit plugin's translated error does not carry response headers.
        if response.status_code != 429:
            return
        try:
            delay = float(response.headers.get("retry-after", "0"))
        except ValueError:
            return
        if isfinite(delay) and delay > 0:
            with cls._lock:
                cls._retry_at = max(cls._retry_at, monotonic() + delay)

    def _limited_turn(self):
        with self._lock:
            seconds = ceil(self._retry_at - monotonic())
        message = "Groq's transcription rate limit was reached."
        if seconds > 0:
            count, unit = (seconds, "second") if seconds < 60 else (ceil(seconds / 60), "minute")
            message += f" Try again in {count} {unit}{'s' if count != 1 else ''}."
        else:
            message += " Try again in a moment."
        self.emit_status(type="error", message=message)
        # Keep the room open and discard the untranscribed turn.
        return stt.SpeechEvent(type=stt.SpeechEventType.FINAL_TRANSCRIPT, alternatives=[])

    async def _recognize_impl(self, buffer, *, language, conn_options):
        with self._lock:
            cooling_down = monotonic() < self._retry_at
        if cooling_down:
            return self._limited_turn()
        try:
            return await super()._recognize_impl(
                buffer, language=language, conn_options=conn_options,
            )
        except APIStatusError as exc:
            if exc.status_code == 429:
                return self._limited_turn()
            raise

    async def aclose(self):
        await super().aclose()
        await self.whisper_client.close()


class VoiceAgent(Agent):
    def __init__(self, session_id, client, speech, emit):
        super().__init__(instructions="Read the document assistant's answer aloud.")
        self.session_id = session_id
        self.client = client
        self.speech = speech
        self.emit = emit
        self.reply_task = None

    def cancel_reply(self):
        if self.reply_task is not None and not self.reply_task.done():
            self.reply_task.cancel()

    async def on_user_turn_completed(self, turn_ctx, new_message):
        transcript = (new_message.text_content or "").strip()
        if not transcript:
            return
        self.cancel_reply()
        turn_id = uuid4().hex
        self.emit(type="transcript", id=f"{turn_id}-user", text=transcript)
        self.emit(type="state", state="Thinking")
        self.reply_task = asyncio.create_task(self.reply(transcript, turn_id))

    async def reply(self, transcript, turn_id):
        try:
            response = await self.client.post(
                "/chat", json={"question": transcript, "session_id": self.session_id}
            )
            result = response.json()
            if response.is_error:
                detail = result.get("detail")
                self.emit(type="error", message=detail if isinstance(detail, str)
                          else "The backend could not process this voice question.")
                return
            answer = result["answer"]
            self.emit(type="answer", id=f"{turn_id}-assistant",
                      text=answer, sources=result["sources"])
            handle = self.session.say(
                answer, audio=self.speak(answer), allow_interruptions=True,
                add_to_chat_ctx=False,
            )
            try:
                await handle
            except asyncio.CancelledError:
                handle.interrupt()
                raise
            self.emit(type="state", state="Listening")
        except (httpx.HTTPError, ValueError, KeyError):
            logger.exception("Voice request failed")
            self.emit(type="error", message="Could not reach the local chat backend. Check that it is running.")

    async def speak(self, answer):
        try:
            async for frame in self.speech.frames(answer):
                yield frame
        except Exception:
            logger.exception("Piper could not synthesize voice output")
            self.emit(type="error", message="Piper could not play the answer. Check the voice model files.")


@server.rtc_session(agent_name=VOICE_AGENT_NAME)
async def entrypoint(ctx):
    session_id = json.loads(ctx.job.metadata)["session_id"]
    identity = f"user-{session_id}"
    events = asyncio.Queue()

    def emit(**event):
        events.put_nowait(event)

    async def publish():
        while True:
            event = await events.get()
            await ctx.room.local_participant.publish_data(
                json.dumps(event).encode("utf-8"), reliable=True, topic="voice-rag",
                destination_identities=[identity],
            )

    async def report_start_error(message):
        await ctx.room.local_participant.publish_data(
            json.dumps({"type": "error", "message": message}).encode(),
            reliable=True, topic="voice-rag", destination_identities=[identity],
        )
        ctx.shutdown("Voice setup failed")

    await ctx.connect()
    try:
        await asyncio.wait_for(ctx.wait_for_participant(identity=identity), timeout=30)
    except TimeoutError:
        ctx.shutdown("No user joined")
        return
    try:
        speech = await asyncio.to_thread(PiperSpeech)
        detector = await asyncio.to_thread(silero.VAD.load)
    except Exception:
        logger.exception("Could not load local voice models")
        await report_start_error("Could not load the Piper or Silero voice model.")
        return

    if not any(participant.identity == identity for participant in ctx.room.remote_participants.values()):
        ctx.shutdown("User left during voice setup")
        return
    publisher = asyncio.create_task(publish())
    client = httpx.AsyncClient(base_url=BACKEND_URL, timeout=60.0)
    agent = VoiceAgent(session_id, client, speech, emit)
    stt_client = VoiceTranscription(emit)
    session = AgentSession(
        stt=stt_client, vad=detector,
        conn_options=SessionConnectOptions(stt_conn_options=APIConnectOptions(max_retry=0)),
        turn_handling={
            "turn_detection": "vad",
            "interruption": {"mode": "vad", "min_duration": 0.25, "resume_false_interruption": False},
            "preemptive_generation": {"enabled": False},
        },
    )

    @ctx.room.on("participant_disconnected")
    def participant_left(participant):
        if participant.identity == identity:
            agent.cancel_reply()
            ctx.shutdown("User left")

    @session.on("agent_state_changed")
    def agent_state(event):
        if event.new_state == "speaking":
            emit(type="state", state="Speaking")

    @session.on("user_state_changed")
    def user_state(event):
        if event.new_state == "speaking":
            agent.cancel_reply()
            emit(type="state", state="Listening")

    @session.on("error")
    def session_error(event):
        error = getattr(event.error, "error", event.error)
        code = getattr(error, "status_code", None)
        if code == 429:
            message = "Groq's transcription rate limit was reached. Try again in a moment."
        elif code == 401:
            message = "Groq rejected the voice worker's API key. Check backend/.env."
        else:
            message = "Voice transcription failed. Check your connection and the worker logs."
        emit(type="error", message=message)

    async def cleanup():
        agent.cancel_reply()
        if agent.reply_task is not None:
            with suppress(asyncio.CancelledError):
                await agent.reply_task
        publisher.cancel()
        with suppress(asyncio.CancelledError):
            await publisher
        await client.aclose()
        await stt_client.aclose()

    ctx.add_shutdown_callback(cleanup)
    await session.start(
        agent=agent, room=ctx.room,
        room_options=room_io.RoomOptions(
            participant_identity=identity, text_input=False, text_output=False,
            audio_output=room_io.AudioOutputOptions(sample_rate=speech.OUTPUT_RATE),
        ),
    )
    emit(type="state", state="Listening")


if __name__ == "__main__":
    if not GROQ_API_KEY:
        raise SystemExit("Set GROQ_API_KEY in backend/.env before starting the voice worker.")
    if not voice_model_available():
        raise SystemExit("Install the Piper voice model as described in the README.")
    cli.run_app(server)
