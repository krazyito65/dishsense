"""On-demand local voice memo transcription using faster-whisper with immediate disposal."""

from __future__ import annotations

import gc
import importlib.util
from pathlib import Path


def has_onnxruntime() -> bool:
    """Return True when onnxruntime is installed (required by faster-whisper VAD filtering)."""
    return importlib.util.find_spec("onnxruntime") is not None


def transcribe_audio_file(
    audio_path: Path,
    *,
    model_size: str = "small.en",
    device: str = "cpu",
    compute_type: str = "int8",
) -> str:
    """Transcribe a short voice memo locally, then drop the model reference immediately.

    Defaults to CPU int8 to avoid competing for GPU VRAM with games or Ollama;
    callers on dedicated idle rigs may pass device='cuda', compute_type='float16'.
    """
    if not audio_path.is_file():
        raise FileNotFoundError(f"Audio memo not found: {audio_path}")

    from faster_whisper import WhisperModel

    use_vad = has_onnxruntime()
    model = WhisperModel(model_size, device=device, compute_type=compute_type)
    try:
        segments, _info = model.transcribe(str(audio_path), beam_size=3, vad_filter=use_vad)
        transcript = " ".join(seg.text.strip() for seg in segments if seg.text.strip())
        return transcript.strip()
    finally:
        del model
        gc.collect()
