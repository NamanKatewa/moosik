import importlib.util
import json
import logging
import os
import platform
import shutil
import subprocess
import sys
import tarfile
import threading
import urllib.request
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

from ..config import DATA_DIR

logger = logging.getLogger("moosik.lyrics_runtime")

TARGET_RUNTIME_VERSION = "1.0.1"
TARGET_MODEL_VERSION = "htdemucs+base-v1"

RUNTIME_DIR = DATA_DIR / "lyrics-sync-runtime"
BIN_DIR = RUNTIME_DIR / "bin"
VENV_DIR = RUNTIME_DIR / "venv"
MODELS_DIR = RUNTIME_DIR / "models"
UV_CACHE_DIR = RUNTIME_DIR / "uv-cache"
MANIFEST_PATH = RUNTIME_DIR / "manifest.json"

_JOB_LOCK = threading.Lock()
_NVIDIA_GPU_CACHE: Optional[bool] = None
_INSTALL_JOB: Dict[str, Any] = {
    "status": "idle",  # idle | installing | ready | error
    "stage": "",
    "percent": 0,
    "message": "",
    "detail": "",
    "error": None,
}


def _set_job(
    status: str,
    stage: str = "",
    percent: int = 0,
    message: str = "",
    detail: str = "",
    error: Optional[str] = None,
) -> None:
    with _JOB_LOCK:
        _INSTALL_JOB.update(
            {
                "status": status,
                "stage": stage,
                "percent": max(0, min(100, int(percent))),
                "message": message,
                "detail": detail,
                "error": error,
            }
        )


def get_install_job() -> Dict[str, Any]:
    with _JOB_LOCK:
        return dict(_INSTALL_JOB)


def get_venv_python() -> Path:
    if sys.platform == "win32":
        return VENV_DIR / "Scripts" / "python.exe"
    return VENV_DIR / "bin" / "python"


def get_uv_binary() -> Path:
    name = "uv.exe" if sys.platform == "win32" else "uv"
    return BIN_DIR / name


def has_nvidia_gpu() -> bool:
    global _NVIDIA_GPU_CACHE
    if _NVIDIA_GPU_CACHE is not None:
        return _NVIDIA_GPU_CACHE
    if sys.platform == "darwin":
        _NVIDIA_GPU_CACHE = False
        return False
    smi = shutil.which("nvidia-smi")
    if not smi:
        _NVIDIA_GPU_CACHE = False
        return False
    try:
        kwargs: Dict[str, Any] = {"capture_output": True, "text": True, "timeout": 5}
        if sys.platform == "win32":
            kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        proc = subprocess.run([smi, "-L"], **kwargs)
        _NVIDIA_GPU_CACHE = proc.returncode == 0 and "GPU" in (proc.stdout or "")
    except Exception:
        _NVIDIA_GPU_CACHE = False
    return _NVIDIA_GPU_CACHE


def is_apple_silicon() -> bool:
    return sys.platform == "darwin" and platform.machine().lower() in ("arm64", "aarch64")


def in_process_ml_available() -> bool:
    return all(
        importlib.util.find_spec(mod) is not None
        for mod in ("torch", "demucs", "stable_whisper", "soundfile", "numpy")
    )


def read_manifest() -> Optional[Dict[str, Any]]:
    if not MANIFEST_PATH.exists():
        return None
    try:
        data = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else None
    except Exception:
        return None


def external_runtime_ready() -> bool:
    manifest = read_manifest()
    py = get_venv_python()
    return bool(manifest and py.exists())


def get_runtime_env() -> Dict[str, str]:
    env = os.environ.copy()
    MODELS_DIR.mkdir(parents=True, exist_ok=True)
    torch_dir = MODELS_DIR / "torch"
    hf_dir = MODELS_DIR / "hf"
    xdg_dir = MODELS_DIR / "xdg"
    torch_dir.mkdir(parents=True, exist_ok=True)
    hf_dir.mkdir(parents=True, exist_ok=True)
    xdg_dir.mkdir(parents=True, exist_ok=True)
    env["TORCH_HOME"] = str(torch_dir)
    env["HF_HOME"] = str(hf_dir)
    env["XDG_CACHE_HOME"] = str(xdg_dir)
    env["UV_CACHE_DIR"] = str(UV_CACHE_DIR)
    env["PYTHONUTF8"] = "1"
    return env


def get_runtime_status() -> Dict[str, Any]:
    manifest = read_manifest()
    ext_ready = external_runtime_ready()
    in_proc = in_process_ml_available()
    nvidia = has_nvidia_gpu()
    apple_m = is_apple_silicon()
    installed_version = (manifest or {}).get("runtime_version")
    installed_model_version = (manifest or {}).get("model_version")
    update_available = bool(
        ext_ready
        and (
            installed_version != TARGET_RUNTIME_VERSION
            or installed_model_version != TARGET_MODEL_VERSION
        )
    )
    accelerator = (manifest or {}).get("accelerator")
    if not accelerator:
        if nvidia:
            accelerator = "cuda"
        elif apple_m:
            accelerator = "mps"
        else:
            accelerator = "cpu"

    return {
        "installed": ext_ready or in_proc,
        "external_runtime_installed": ext_ready,
        "in_process_available": in_proc,
        "update_available": update_available,
        "installed_version": installed_version,
        "installed_model_version": installed_model_version,
        "target_version": TARGET_RUNTIME_VERSION,
        "target_model_version": TARGET_MODEL_VERSION,
        "has_nvidia_gpu": nvidia,
        "is_apple_silicon": apple_m,
        "accelerator": accelerator,
        "estimated_size_label": "~2.8 GB (NVIDIA GPU)" if nvidia else "~450 MB (CPU)",
        "runtime_dir": str(RUNTIME_DIR),
        "install_job": get_install_job(),
    }


def _uv_download_url() -> tuple[str, str]:
    arch = platform.machine().lower()
    if sys.platform == "win32":
        target = "x86_64-pc-windows-msvc" if arch in ("amd64", "x86_64", "x64") else "aarch64-pc-windows-msvc"
        ext = "zip"
    elif sys.platform == "darwin":
        target = "aarch64-apple-darwin" if arch in ("arm64", "aarch64") else "x86_64-apple-darwin"
        ext = "tar.gz"
    else:
        target = "aarch64-unknown-linux-gnu" if arch in ("arm64", "aarch64") else "x86_64-unknown-linux-gnu"
        ext = "tar.gz"
    return f"https://github.com/astral-sh/uv/releases/latest/download/uv-{target}.{ext}", ext


def _ensure_uv() -> Path:
    uv_bin = get_uv_binary()
    if uv_bin.exists():
        return uv_bin
    BIN_DIR.mkdir(parents=True, exist_ok=True)
    url, ext = _uv_download_url()
    archive_path = BIN_DIR / f"uv-download.{ext}"
    logger.info(f"Downloading uv bootstrapper from {url}")
    urllib.request.urlretrieve(url, archive_path)
    try:
        if ext == "zip":
            with zipfile.ZipFile(archive_path, "r") as zf:
                for member in zf.namelist():
                    if member.endswith("uv.exe") or member.endswith("/uv") or member == "uv":
                        with zf.open(member) as src, open(uv_bin, "wb") as dst:
                            shutil.copyfileobj(src, dst)
                        break
        else:
            with tarfile.open(archive_path, "r:gz") as tf:
                for member in tf.getmembers():
                    if member.isfile() and Path(member.name).name == "uv":
                        src = tf.extractfile(member)
                        if src is not None:
                            with src, open(uv_bin, "wb") as dst:
                                shutil.copyfileobj(src, dst)
                        break
        if sys.platform != "win32":
            os.chmod(uv_bin, 0o755)
    finally:
        if archive_path.exists():
            archive_path.unlink()
    if not uv_bin.exists():
        raise RuntimeError("Failed to extract uv binary.")
    return uv_bin


def _dir_size_mb(path: Path) -> float:
    if not path.exists():
        return 0.0
    total = 0
    try:
        for root, _dirs, files in os.walk(path):
            for name in files:
                try:
                    total += (Path(root) / name).stat().st_size
                except OSError:
                    pass
    except OSError:
        pass
    return total / (1024 * 1024)


def _format_elapsed(seconds: float) -> str:
    secs = max(0, int(seconds))
    mins, rem = divmod(secs, 60)
    return f"{mins}m {rem:02d}s" if mins else f"{rem}s"


def _run_step_with_progress(
    cmd: List[str],
    env: Dict[str, str],
    label: str,
    stage: str,
    message: str,
    start_pct: int,
    end_pct: int,
    watch_dir: Optional[Path] = None,
    expected_delta_mb: float = 0.0,
) -> None:
    import time

    started = time.monotonic()
    base_mb = _dir_size_mb(watch_dir) if watch_dir else 0.0
    kwargs: Dict[str, Any] = {
        "stdin": subprocess.DEVNULL,
        "stdout": subprocess.PIPE,
        "stderr": subprocess.STDOUT,
        "text": True,
        "bufsize": 1,
        "env": env,
    }
    if sys.platform == "win32":
        kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0)

    proc = subprocess.Popen(cmd, **kwargs)
    lines_tail: List[str] = []
    last_activity = ""
    line_lock = threading.Lock()

    def _reader() -> None:
        nonlocal last_activity
        if not proc.stdout:
            return
        for raw in proc.stdout:
            clean = raw.strip()
            if not clean:
                continue
            with line_lock:
                lines_tail.append(clean)
                if len(lines_tail) > 12:
                    lines_tail.pop(0)
                if any(k in clean for k in ("Downloading", "Resolved", "Prepared", "Installed", "Using", "Fetching")):
                    last_activity = clean[:80]

    reader_t = threading.Thread(target=_reader, daemon=True)
    reader_t.start()

    while proc.poll() is None:
        elapsed = time.monotonic() - started
        frac = min(0.95, elapsed / 60.0) * 0.4
        detail_parts: List[str] = []
        if watch_dir and expected_delta_mb > 0:
            delta_mb = max(0.0, _dir_size_mb(watch_dir) - base_mb)
            frac = min(0.96, delta_mb / expected_delta_mb)
            detail_parts.append(f"{delta_mb:.0f} MB / ~{expected_delta_mb:.0f} MB")
        with line_lock:
            act = last_activity
        if act:
            detail_parts.append(act)
        detail_parts.append(_format_elapsed(elapsed))
        pct = start_pct + int((end_pct - start_pct) * frac)
        _set_job("installing", stage, min(end_pct - 1, max(start_pct, pct)), message, " · ".join(detail_parts))
        time.sleep(1.0)

    reader_t.join(timeout=2.0)
    if proc.returncode != 0:
        with line_lock:
            tail = "\n".join(lines_tail[-8:])
        raise RuntimeError(f"{label} failed: {tail or f'exit code {proc.returncode}'}")


def _install_worker(mode: str) -> None:
    try:
        RUNTIME_DIR.mkdir(parents=True, exist_ok=True)
        env = get_runtime_env()

        _set_job("installing", "bootstrap", 5, "Downloading cross-platform Python manager...", "Fetching uv")
        uv_bin = _ensure_uv()

        py_bin = get_venv_python()
        if not py_bin.exists():
            _set_job("installing", "python", 15, "Setting up isolated Python 3.11 environment...", "Downloading Python 3.11")
            _run_step_with_progress(
                [str(uv_bin), "venv", "--python", "3.11", "--clear", str(VENV_DIR)],
                env,
                "Python environment setup",
                stage="python",
                message="Setting up isolated Python 3.11 environment...",
                start_pct=15,
                end_pct=30,
                watch_dir=VENV_DIR,
                expected_delta_mb=45.0,
            )

        use_cuda = False
        if mode == "cuda":
            use_cuda = True
        elif mode == "auto":
            use_cuda = has_nvidia_gpu()

        accelerator = "cuda" if use_cuda else ("mps" if is_apple_silicon() else "cpu")

        torch_cmd = [str(uv_bin), "pip", "install", "--python", str(py_bin), "--upgrade"]
        if use_cuda:
            torch_cmd += ["--index-url", "https://download.pytorch.org/whl/cu126"]
        torch_cmd += ["torch", "torchaudio"]
        _run_step_with_progress(
            torch_cmd,
            env,
            "PyTorch install",
            stage="torch",
            message=f"Downloading PyTorch ({'CUDA GPU' if use_cuda else 'CPU'})...",
            start_pct=30,
            end_pct=68,
            watch_dir=UV_CACHE_DIR,
            expected_delta_mb=3200.0 if use_cuda else 320.0,
        )

        pkgs_cmd = [
            str(uv_bin),
            "pip",
            "install",
            "--python",
            str(py_bin),
        ]
        if use_cuda:
            # Keep the cu126 PyTorch wheels instead of letting PyPI's newer CPU torch overwrite them.
            pkgs_cmd += [
                "--extra-index-url",
                "https://download.pytorch.org/whl/cu126",
                "--index-strategy",
                "unsafe-best-match",
            ]
        pkgs_cmd += [
            "demucs",
            "stable-ts",
            "faster-whisper",
            "soundfile",
            "numpy",
            "imageio-ffmpeg",
        ]
        _run_step_with_progress(
            pkgs_cmd,
            env,
            "Audio ML packages install",
            stage="packages",
            message="Installing Demucs, stable-ts, faster-whisper, and ffmpeg...",
            start_pct=68,
            end_pct=85,
            watch_dir=UV_CACHE_DIR,
            expected_delta_mb=180.0,
        )

        preload_code = (
            "import socket; socket.setdefaulttimeout(30); "
            "from demucs.pretrained import get_model; get_model('htdemucs'); "
            "import torch, stable_whisper; "
            "stable_whisper.load_model('base', device='cpu') if torch.cuda.is_available() "
            "else stable_whisper.load_faster_whisper('base', device='cpu', compute_type='int8')"
        )
        _run_step_with_progress(
            [str(py_bin), "-c", preload_code],
            env,
            "Model preload",
            stage="models",
            message="Downloading Demucs & Whisper alignment models...",
            start_pct=85,
            end_pct=99,
            watch_dir=MODELS_DIR,
            expected_delta_mb=220.0,
        )

        manifest = {
            "runtime_version": TARGET_RUNTIME_VERSION,
            "model_version": TARGET_MODEL_VERSION,
            "accelerator": accelerator,
            "python_path": str(py_bin),
            "installed_at": datetime.now(timezone.utc).isoformat(),
        }
        MANIFEST_PATH.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
        if UV_CACHE_DIR.exists():
            shutil.rmtree(UV_CACHE_DIR, ignore_errors=True)
        _set_job("ready", "done", 100, "Lyrics auto-sync runtime is ready.", "Completed")
        logger.info(f"Installed lyrics sync runtime v{TARGET_RUNTIME_VERSION} ({accelerator})")
    except Exception as exc:
        logger.exception(f"Lyrics runtime installation failed: {exc}")
        _set_job("error", "error", 0, "Installation failed.", "", str(exc))


def start_install_or_update(mode: str = "auto") -> Dict[str, Any]:
    with _JOB_LOCK:
        if _INSTALL_JOB["status"] == "installing":
            return dict(_INSTALL_JOB)
    _set_job("installing", "starting", 2, "Preparing lyrics auto-sync setup...")
    t = threading.Thread(target=_install_worker, args=(mode,), daemon=True, name="moosik-runtime-install")
    t.start()
    return get_install_job()


def uninstall_runtime() -> Dict[str, Any]:
    with _JOB_LOCK:
        if _INSTALL_JOB["status"] == "installing":
            raise RuntimeError("Cannot remove runtime while installation is in progress.")
    if RUNTIME_DIR.exists():
        shutil.rmtree(RUNTIME_DIR, ignore_errors=True)
    _set_job("idle", "", 0, "")
    return get_runtime_status()
