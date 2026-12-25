import asyncio
import json
import logging
from contextlib import suppress
from uuid import uuid4

import httpx
from livekit.agents import Agent, AgentServer, AgentSession, cli, room_io
from livekit.plugins import groq, silero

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
    stt_client = groq.STT(model="whisper-large-v3-turbo", language="en", api_key=GROQ_API_KEY)
    session = AgentSession(
        stt=stt_client, vad=detector,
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
