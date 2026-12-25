import asyncio

from livekit import rtc
from livekit.agents.utils.audio import AudioByteStream
from piper_tts import PiperVoice

from config import PIPER_MODEL_PATH


class PiperSpeech:
    OUTPUT_RATE = 24000

    def __init__(self):
        self.voice = PiperVoice.load(PIPER_MODEL_PATH, use_cuda=False)
        self.sample_rate = self.voice.config.sample_rate
        # A canceled await cannot halt an existing ONNX call. Serialize access
        # until the native call finishes, and discard any audio it returned.
        self.pending = None

    async def frames(self, text):
        if self.pending is not None and not self.pending.done():
            await asyncio.shield(self.pending)
        chunks = iter(self.voice.synthesize(text))
        resampler = rtc.AudioResampler(self.sample_rate, self.OUTPUT_RATE, num_channels=1)
        stream = AudioByteStream(
            sample_rate=self.sample_rate, num_channels=1,
            samples_per_channel=self.sample_rate // 50,
        )
        while True:
            self.pending = asyncio.create_task(asyncio.to_thread(next, chunks, None))
            chunk = await asyncio.shield(self.pending)
            if chunk is None:
                break
            for frame in stream.push(chunk.audio_int16_bytes):
                for resampled in resampler.push(frame):
                    yield resampled
        for frame in stream.flush():
            for resampled in resampler.push(frame):
                yield resampled
        for frame in resampler.flush():
            yield frame
