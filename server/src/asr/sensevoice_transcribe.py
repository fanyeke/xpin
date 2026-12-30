#!/usr/bin/env python3
"""Transcribe one 16 kHz mono WAV with sherpa-onnx SenseVoice + Silero VAD.

SenseVoice has no word level timestamps, so speech is cut into VAD segments first and each segment
is recognised on its own; the segment bounds become the timestamps (docs/04 §6.2b).

Prints one JSON object on stdout:
    {"lines": [{"startMs": 40, "endMs": 1540, "text": "..."}]}
Errors go to stderr with a non-zero exit code, so a crash is never mistaken for silence. A file in
which VAD finds no speech yields `{"lines": []}`: SenseVoice hallucinates a word ("我") when handed
a whole stretch of silence, so there is no whole-file fallback recognition.
"""

import argparse
import json
import sys
import wave

import numpy as np


SAMPLE_RATE = 16000
# 512 samples is the Silero VAD frame size at 16 kHz.
VAD_FRAME = 512


def fail(message: str, code: int = 2) -> None:
    print(f"sensevoice_transcribe: {message}", file=sys.stderr)
    sys.exit(code)


def read_wav(path: str) -> np.ndarray:
    try:
        with wave.open(path, "rb") as handle:
            channels = handle.getnchannels()
            width = handle.getsampwidth()
            rate = handle.getframerate()
            frames = handle.readframes(handle.getnframes())
    except (OSError, wave.Error) as error:
        fail(f"cannot read {path}: {error}")
    if rate != SAMPLE_RATE or channels != 1 or width != 2:
        fail(f"{path} must be 16 kHz mono 16-bit PCM, got {rate} Hz / {channels} ch / {width * 8} bit")
    return np.frombuffer(frames, dtype=np.int16).astype(np.float32) / 32768.0


def build_recognizer(model_dir: str, language: str, threads: int):
    import sherpa_onnx

    model = f"{model_dir}/model.int8.onnx"
    tokens = f"{model_dir}/tokens.txt"
    return sherpa_onnx.OfflineRecognizer.from_sense_voice(
        model=model,
        tokens=tokens,
        num_threads=threads,
        language=language,
        # Inverse text normalisation turns spoken numerals into digits, matching whisper's output.
        use_itn=True,
    )


def vade(samples: np.ndarray, vad_model: str, threads: int):
    """Yields (start, samples) pairs for every stretch of speech Silero VAD finds."""
    import sherpa_onnx

    config = sherpa_onnx.VadModelConfig()
    config.silero_vad.model = vad_model
    config.silero_vad.threshold = 0.25
    config.silero_vad.min_silence_duration = 0.25
    config.silero_vad.min_speech_duration = 0.25
    # Long stretches are split so one recognition call stays short and never runs out of memory.
    config.silero_vad.max_speech_duration = 15.0
    config.sample_rate = SAMPLE_RATE
    config.num_threads = threads

    vad = sherpa_onnx.VoiceActivityDetector(config, buffer_size_in_seconds=60)
    for start in range(0, len(samples), VAD_FRAME):
        vad.accept_waveform(samples[start : start + VAD_FRAME])
        while not vad.empty():
            segment = vad.front
            yield segment.start, np.asarray(segment.samples, dtype=np.float32)
            vad.pop()
    vad.flush()
    while not vad.empty():
        segment = vad.front
        yield segment.start, np.asarray(segment.samples, dtype=np.float32)
        vad.pop()


def recognise(recognizer, samples: np.ndarray) -> str:
    stream = recognizer.create_stream()
    stream.accept_waveform(SAMPLE_RATE, samples)
    recognizer.decode_stream(stream)
    return stream.result.text.strip()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model-dir", required=True, help="directory holding model.int8.onnx and tokens.txt")
    parser.add_argument("--vad-model", required=True, help="silero_vad.onnx")
    parser.add_argument("--wav", required=True, help="16 kHz mono 16-bit PCM wav")
    parser.add_argument("--language", default="zh", help="auto, zh, en, ja, ko, yue")
    parser.add_argument("--threads", type=int, default=4)
    args = parser.parse_args()

    try:
        import sherpa_onnx  # noqa: F401
    except ImportError as error:
        fail(f"sherpa-onnx is not installed in this interpreter ({error})")

    samples = read_wav(args.wav)
    recognizer = build_recognizer(args.model_dir, args.language, args.threads)

    lines = []
    for start, segment in vade(samples, args.vad_model, args.threads):
        text = recognise(recognizer, segment)
        if text:
            lines.append(
                {
                    "startMs": round(start * 1000 / SAMPLE_RATE),
                    "endMs": round((start + len(segment)) * 1000 / SAMPLE_RATE),
                    "text": text,
                }
            )

    # No whole-file fallback: over a silent file the recogniser invents a word ("我"), which would
    # land in the timeline and in the review cards as if the owner had said it. Silero VAD is the
    # speech gate; if it finds nothing, the answer is an empty transcript, and the segment is still
    # marked transcribed (empty is empty).
    print(json.dumps({"lines": lines}, ensure_ascii=False))


if __name__ == "__main__":
    main()
