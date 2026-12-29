"""Environment-driven configuration for the DishSense worker."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

DEFAULT_GAME_BLOCKLIST: tuple[str, ...] = (
    "Wow.exe",
    "WowClassic.exe",
    "WowB.exe",
    "ffxiv_dx11.exe",
)


def _parse_bool(raw: str | None, default: bool) -> bool:
    if raw is None or raw.strip() == "":
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


def _parse_env_file(env_path: Path) -> None:
    """Minimal .env loader (no external dependency needed; never overwrites real env vars)."""
    if not env_path.is_file():
        return
    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        key = key.strip()
        value = value.strip().strip('"').strip("'")
        if key and key not in os.environ:
            os.environ[key] = value


@dataclass(frozen=True)
class WorkerConfig:
    ollama_base_url: str = "http://127.0.0.1:11434"
    ollama_model: str = "gemma3:12b"
    ollama_vision_model: str | None = None
    whisper_model: str = "small.en"
    idle_threshold_seconds: int = 600
    game_process_blocklist: tuple[str, ...] = field(default_factory=lambda: DEFAULT_GAME_BLOCKLIST)
    max_gpu_util_percent: int = 15
    min_free_vram_mib: int = 9500
    poll_interval_seconds: int = 30
    firebase_credentials_path: str = "./secrets/service-account.json"
    firebase_storage_bucket: str = ""
    usda_api_key: str | None = None
    delete_audio_after_transcribe: bool = True
    cache_db_path: str = "./cache/nutrition_cache.sqlite"
    usda_local_db_path: str = "./cache/usda.db"
    tavily_api_key: str | None = None
    brave_search_api_key: str | None = None
    searxng_base_url: str | None = None
    llm_provider: str = "ollama"
    gemini_api_key: str | None = None
    gemini_model: str = "gemini-helium"
    gemini_thinking_level: str = "low"
    gemini_enable_google_search: bool = False
    ignore_game_guard: bool = False
    ignore_cloud_mode: bool = False

    @property
    def effective_vision_model(self) -> str:
        return self.ollama_vision_model or self.ollama_model

    @property
    def web_search_provider(self) -> str | None:
        if self.tavily_api_key:
            return "tavily"
        if self.brave_search_api_key:
            return "brave"
        if self.searxng_base_url:
            return "searxng"
        return None

    @classmethod
    def from_env(cls, env_file: Path | None = None) -> WorkerConfig:
        if env_file is not None:
            _parse_env_file(env_file)
        else:
            _parse_env_file(Path(".env"))

        raw_blocklist = os.getenv("GAME_PROCESS_BLOCKLIST")
        if raw_blocklist is None:
            blocklist = DEFAULT_GAME_BLOCKLIST
        else:
            blocklist = tuple(item.strip() for item in raw_blocklist.split(",") if item.strip())

        usda_raw = os.getenv("USDA_API_KEY", "").strip()
        vision_raw = os.getenv("OLLAMA_VISION_MODEL", "").strip()
        tavily_raw = os.getenv("TAVILY_API_KEY", "").strip()
        brave_raw = os.getenv("BRAVE_SEARCH_API_KEY", "").strip()
        searxng_raw = os.getenv("SEARXNG_BASE_URL", "").strip().rstrip("/")
        llm_provider_raw = os.getenv("LLM_PROVIDER", "ollama").strip().lower() or "ollama"
        gemini_key_raw = os.getenv("GEMINI_API_KEY", "").strip()
        gemini_model_raw = os.getenv("GEMINI_MODEL", "gemini-helium").strip() or "gemini-helium"
        gemini_thinking_raw = os.getenv("GEMINI_THINKING_LEVEL", "low").strip().lower() or "low"
        return cls(
            ollama_base_url=os.getenv("OLLAMA_BASE_URL", "http://127.0.0.1:11434").rstrip("/"),
            ollama_model=os.getenv("OLLAMA_MODEL", "gemma3:12b").strip() or "gemma3:12b",
            ollama_vision_model=vision_raw or None,
            whisper_model=os.getenv("WHISPER_MODEL", "small.en").strip() or "small.en",
            idle_threshold_seconds=int(os.getenv("IDLE_THRESHOLD_SECONDS", "600")),
            game_process_blocklist=blocklist,
            max_gpu_util_percent=int(os.getenv("MAX_GPU_UTIL_PERCENT", "15")),
            min_free_vram_mib=int(os.getenv("MIN_FREE_VRAM_MIB", "9500")),
            poll_interval_seconds=int(os.getenv("POLL_INTERVAL_SECONDS", "30")),
            firebase_credentials_path=os.getenv(
                "FIREBASE_CREDENTIALS_PATH", "./secrets/service-account.json"
            ),
            firebase_storage_bucket=os.getenv("FIREBASE_STORAGE_BUCKET", "").strip(),
            usda_api_key=usda_raw or None,
            delete_audio_after_transcribe=_parse_bool(
                os.getenv("DELETE_AUDIO_AFTER_TRANSCRIBE"), True
            ),
            cache_db_path=os.getenv("CACHE_DB_PATH", "./cache/nutrition_cache.sqlite"),
            usda_local_db_path=os.getenv("USDA_LOCAL_DB_PATH", "./cache/usda.db").strip()
            or "./cache/usda.db",
            tavily_api_key=tavily_raw or None,
            brave_search_api_key=brave_raw or None,
            searxng_base_url=searxng_raw or None,
            llm_provider=llm_provider_raw,
            gemini_api_key=gemini_key_raw or None,
            gemini_model=gemini_model_raw,
            gemini_thinking_level=gemini_thinking_raw,
            gemini_enable_google_search=_parse_bool(
                os.getenv("GEMINI_ENABLE_GOOGLE_SEARCH"), False
            ),
        )
