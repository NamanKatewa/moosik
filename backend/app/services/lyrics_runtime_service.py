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

TARGET_RUNTIME_VERSION = "1.0.0"
TARGET_MODEL_VERSION = "htdemucs+base-v1"

RUNTIME_DIR = DATA_DIR / "lyrics-sync-runtime"
BIN_DIR = RUNTIME_DIR / "bin"
VENV_DIR = RUNTIME_DIR / "venv"
MODELS_DIR = RUNTIME_DIR / "models"
MANIFEST_PATH = RUNTIME_DIR / "manifest.json"

_JOB_LOCK = threading.Lock()
_INSTALL_JOB: Dict[str, Any] = {
    "status": "idle",  # idle | installing | ready | error
    "stage": "",
    "percent": 0,
    "message": "",
    "error": None,
}


def _set_job(status: str, stage: str = "", percent: int = 0, message: str = "", error: Optional[str] = None) -> None:
    with _JOB_LOCK:
        _INSTALL_JOB.update(
            {
                "status": status,
                "stage": stage,
                "percent": max(0, min(100, int(percent))),
                "message": message,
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
    if sys.platform == "darwin":
        return False
    smi = shutil.which("nvidia-smi")
    if not smi:
        return False
    try:
        proc = subprocess.run([smi, "-L"], capture_output=True, text=True, timeout=5)
        return proc.returncode == 0 and "GPU" in (proc.stdout or "")
    except Exception:
        return False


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


def _run_step(cmd: List[str], env: Dict[str, str], label: str) -> None:
    kwargs: Dict[str, Any] = {
        "capture_output": True,
        "text": True,
        "env": env,
    }
    if sys.platform == "win32":
        kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    proc = subprocess.run(cmd, **kwargs)
    if proc.returncode != 0:
        err = (proc.stderr or proc.stdout or "").strip()
        tail = "\n".join(err.splitlines()[-8:])
        raise RuntimeError(f"{label} failed: {tail or f'exit code {proc.returncode}'}")


def _install_worker(mode: str) -> None:
    try:
        RUNTIME_DIR.mkdir(parents=True, exist_ok=True)
        env = get_runtime_env()

        _set_job("installing", "bootstrap", 10, "Downloading cross-platform Python manager...")
        uv_bin = _ensure_uv()

        _set_job("installing", "python", 25, "Setting up isolated Python 3.11 environment...")
        _run_step(
            [str(uv_bin), "venv", "--python", "3.11", "--clear", str(VENV_DIR)],
            env,
            "Python environment setup",
        )
        py_bin = get_venv_python()

        use_cuda = False
        if mode == "cuda":
            use_cuda = True
        elif mode == "auto":
            use_cuda = has_nvidia_gpu()

        accelerator = "cuda" if use_cuda else ("mps" if is_apple_silicon() else "cpu")

        _set_job(
            "installing",
            "torch",
            45,
            f"Downloading PyTorch ({'CUDA GPU' if use_cuda else 'CPU'})...",
        )
        torch_cmd = [str(uv_bin), "pip", "install", "--python", str(py_bin), "--upgrade"]
        if use_cuda:
            torch_cmd += ["--index-url", "https://download.pytorch.org/whl/cu126"]
        torch_cmd += ["torch", "torchaudio"]
        _run_step(torch_cmd, env, "PyTorch install")

        _set_job("installing", "packages", 70, "Installing Demucs, stable-ts, faster-whisper, and ffmpeg...")
        pkgs_cmd = [
            str(uv_bin),
            "pip",
            "install",
            "--python",
            str(py_bin),
            "--upgrade",
            "demucs",
            "stable-ts",
            "faster-whisper",
            "soundfile",
            "numpy",
            "imageio-ffmpeg",
        ]
        _run_step(pkgs_cmd, env, "Audio ML packages install")

        _set_job("installing", "models", 85, "Downloading Demucs & Whisper alignment models...")
        preload_code = (
            "from demucs.pretrained import get_model; get_model('htdemucs'); "
            "import torch, stable_whisper; "
            "stable_whisper.load_model('base', device='cpu') if torch.cuda.is_available() "
            "else stable_whisper.load_faster_whisper('base', device='cpu', compute_type='int8')"
        )
        _run_step([str(py_bin), "-c", preload_code], env, "Model preload")

        manifest = {
            "runtime_version": TARGET_RUNTIME_VERSION,
            "model_version": TARGET_MODEL_VERSION,
            "accelerator": accelerator,
            "python_path": str(py_bin),
            "installed_at": datetime.now(timezone.utc).isoformat(),
        }
        MANIFEST_PATH.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
        _set_job("ready", "done", 100, "Lyrics auto-sync runtime is ready.")
        logger.info(f"Installed lyrics sync runtime v{TARGET_RUNTIME_VERSION} ({accelerator})")
    except Exception as exc:
        logger.exception(f"Lyrics runtime installation failed: {exc}")
        _set_job("error", "error", 0, "Installation failed.", str(exc))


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
