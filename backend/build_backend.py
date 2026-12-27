import os
import shutil
import subprocess
import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent
DIST_DIR = BACKEND_DIR / "dist_bundle"
BUILD_DIR = BACKEND_DIR / "build_bundle"


def main():
    if DIST_DIR.exists():
        shutil.rmtree(DIST_DIR)
    if BUILD_DIR.exists():
        shutil.rmtree(BUILD_DIR)

    pyinstaller_cmd = [
        sys.executable,
        "-m",
        "PyInstaller",
        "--noconfirm",
        "--clean",
        "--onedir",
        "--name",
        "moosik-backend",
        "--distpath",
        str(DIST_DIR),
        "--workpath",
        str(BUILD_DIR),
        "--specpath",
        str(BUILD_DIR),
        "--paths",
        str(BACKEND_DIR),
        "--collect-data",
        "ytmusicapi",
        "--collect-data",
        "tzdata",
        "--collect-data",
        "yt_dlp_ejs",
        "--collect-all",
        "imageio_ffmpeg",
        "--hidden-import",
        "numpy",
        "--add-data",
        f"{BACKEND_DIR / 'app' / 'services' / 'lyrics_sync_worker.py'}{os.pathsep}app/services",
        "--hidden-import",
        "yt_dlp_ejs",
        "--collect-submodules",
        "yt_dlp",
        "--hidden-import",
        "uvicorn.logging",
        "--hidden-import",
        "uvicorn.loops.auto",
        "--hidden-import",
        "uvicorn.protocols.http.auto",
        "--hidden-import",
        "uvicorn.lifespan.on",
        str(BACKEND_DIR / "pyinstaller_entry.py"),
    ]

    if sys.platform == "win32":
        pyinstaller_cmd.insert(-1, "--noconsole")

    print("Running PyInstaller:", " ".join(pyinstaller_cmd))
    subprocess.run(pyinstaller_cmd, cwd=str(BACKEND_DIR), check=True)
    print(f"Backend bundle ready at: {DIST_DIR / 'moosik-backend'}")


if __name__ == "__main__":
    main()
