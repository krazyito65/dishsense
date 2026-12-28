"""Cross-platform idle, gaming process, and GPU load guard (Windows 11 + macOS M3)."""

from __future__ import annotations

import ctypes
import re
import shutil
import subprocess
import sys
from collections.abc import Callable
from dataclasses import dataclass
from typing import Literal

import psutil

from .config import WorkerConfig

WorkerGuardState = Literal["idle_ready", "paused_user_active", "paused_game_active"]


@dataclass(frozen=True)
class GpuStatus:
    utilization_percent: int
    memory_used_mib: int
    memory_free_mib: int


@dataclass(frozen=True)
class ReadinessDecision:
    can_run: bool
    state: WorkerGuardState
    reason: str
    idle_seconds: float
    running_games: tuple[str, ...] = ()
    gpu_status: GpuStatus | None = None


class _LastInputInfo(ctypes.Structure):
    _fields_ = [("cbSize", ctypes.c_uint), ("dwTime", ctypes.c_uint)]


def get_input_idle_seconds() -> float:
    """Return seconds elapsed since the last mouse or keyboard input."""
    if sys.platform == "win32":
        info = _LastInputInfo()
        info.cbSize = ctypes.sizeof(_LastInputInfo)
        windll = getattr(ctypes, "windll", None)
        if windll is None:
            return 0.0
        if windll.user32.GetLastInputInfo(ctypes.byref(info)) == 0:
            return 0.0
        tick_count_64 = windll.kernel32.GetTickCount64()
        # GetLastInputInfo.dwTime is a 32-bit tick counter; mask safely across wraparound.
        current_32 = int(tick_count_64) & 0xFFFFFFFF
        elapsed_ms = (current_32 - int(info.dwTime)) & 0xFFFFFFFF
        return max(0.0, elapsed_ms / 1000.0)

    if sys.platform == "darwin":
        try:
            proc = subprocess.run(
                ["ioreg", "-c", "IOHIDSystem"],
                capture_output=True,
                text=True,
                timeout=3,
                check=False,
            )
            match = re.search(r'"HIDIdleTime"\s*=\s*(\d+)', proc.stdout)
            if match:
                return int(match.group(1)) / 1_000_000_000.0
        except OSError, subprocess.SubprocessError:
            return 0.0
        return 0.0

    # Linux headless / CI fallback
    return 0.0


def detect_running_games(blocklist: tuple[str, ...]) -> list[str]:
    """Return blocklisted game process names currently running (case-insensitive)."""
    if not blocklist:
        return []
    targets = {name.lower() for name in blocklist}
    found: set[str] = set()
    for proc in psutil.process_iter(["name"]):
        try:
            proc_name = proc.info.get("name")
            if isinstance(proc_name, str) and proc_name.lower() in targets:
                found.add(proc_name)
        except psutil.NoSuchProcess, psutil.AccessDenied:
            continue
    return sorted(found)


def get_gpu_status() -> GpuStatus | None:
    """Query NVIDIA GPU utilization and free VRAM via nvidia-smi when available."""
    if sys.platform == "darwin" or shutil.which("nvidia-smi") is None:
        return None
    cmd = [
        "nvidia-smi",
        "--query-gpu=utilization.gpu,memory.used,memory.free",
        "--format=csv,noheader,nounits",
    ]
    try:
        if sys.platform == "win32":
            create_no_window = int(getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000))
            proc = subprocess.run(
                cmd,
                capture_output=True,
                text=True,
                timeout=5,
                check=False,
                creationflags=create_no_window,
            )
        else:
            proc = subprocess.run(
                cmd,
                capture_output=True,
                text=True,
                timeout=5,
                check=False,
            )
    except OSError, subprocess.SubprocessError:
        return None

    if proc.returncode != 0 or not proc.stdout.strip():
        return None

    first_line = proc.stdout.strip().splitlines()[0]
    parts = [part.strip() for part in first_line.split(",")]
    if len(parts) < 3:
        return None
    try:
        return GpuStatus(
            utilization_percent=int(float(parts[0])),
            memory_used_mib=int(float(parts[1])),
            memory_free_mib=int(float(parts[2])),
        )
    except ValueError:
        return None


def evaluate_worker_readiness(
    config: WorkerConfig,
    *,
    force_requested: bool = False,
    idle_fn: Callable[[], float] = get_input_idle_seconds,
    games_fn: Callable[[tuple[str, ...]], list[str]] = detect_running_games,
    gpu_fn: Callable[[], GpuStatus | None] = get_gpu_status,
) -> ReadinessDecision:
    """Decide whether the worker may load a local model right now.

    Notice: Active games and high GPU load block execution EVEN when `force_requested=True`
    (unless the operator explicitly passed `config.ignore_game_guard=True` locally).
    """
    idle_seconds = idle_fn() if config.idle_threshold_seconds > 0 else 0.0
    running_games = tuple(games_fn(config.game_process_blocklist))
    gpu_status = gpu_fn()

    if not config.ignore_game_guard:
        if running_games:
            return ReadinessDecision(
                can_run=False,
                state="paused_game_active",
                reason=f"Paused: active game detected ({', '.join(running_games)})",
                idle_seconds=idle_seconds,
                running_games=running_games,
                gpu_status=gpu_status,
            )
        if gpu_status is not None:
            if gpu_status.utilization_percent >= config.max_gpu_util_percent:
                return ReadinessDecision(
                    can_run=False,
                    state="paused_game_active",
                    reason=(
                        f"Paused: GPU busy ({gpu_status.utilization_percent}% >= "
                        f"{config.max_gpu_util_percent}%)"
                    ),
                    idle_seconds=idle_seconds,
                    running_games=running_games,
                    gpu_status=gpu_status,
                )
            if gpu_status.memory_free_mib < config.min_free_vram_mib:
                return ReadinessDecision(
                    can_run=False,
                    state="paused_game_active",
                    reason=(
                        f"Paused: low free VRAM ({gpu_status.memory_free_mib} MiB < "
                        f"{config.min_free_vram_mib} MiB)"
                    ),
                    idle_seconds=idle_seconds,
                    running_games=running_games,
                    gpu_status=gpu_status,
                )

    if not force_requested and idle_seconds < config.idle_threshold_seconds:
        remaining = int(config.idle_threshold_seconds - idle_seconds)
        return ReadinessDecision(
            can_run=False,
            state="paused_user_active",
            reason=f"Waiting for PC idle ({remaining}s remaining)",
            idle_seconds=idle_seconds,
            running_games=running_games,
            gpu_status=gpu_status,
        )

    if force_requested:
        reason = "Manual Process Now override (GPU idle verified)"
    elif config.idle_threshold_seconds <= 0:
        reason = "Always-on worker ready (idle guard disabled)"
    else:
        reason = f"PC idle ({int(idle_seconds)}s) and GPU free"
    return ReadinessDecision(
        can_run=True,
        state="idle_ready",
        reason=reason,
        idle_seconds=idle_seconds,
        running_games=running_games,
        gpu_status=gpu_status,
    )
