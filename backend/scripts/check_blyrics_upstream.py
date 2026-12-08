"""Check upstream Better Lyrics & Kawarp versions against local moosik pins."""

import json
import re
import sys
from pathlib import Path
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[2]
LYRICS_SERVICE = ROOT / "backend" / "app" / "services" / "lyrics_service.py"
FRONTEND_PKG = ROOT / "frontend" / "package.json"


def _fetch_json(url: str) -> dict:
    req = Request(url, headers={"User-Agent": "moosik-upstream-check"})
    with urlopen(req, timeout=10) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _read_pinned_blyrics_tag() -> str:
    text = LYRICS_SERVICE.read_text(encoding="utf-8")
    m = re.search(r'BLYRICS_UPSTREAM_TAG\s*=\s*"([^"]+)"', text)
    return m.group(1) if m else "unknown"


def _read_pinned_kawarp_ver() -> str:
    pkg = json.loads(FRONTEND_PKG.read_text(encoding="utf-8"))
    return pkg.get("dependencies", {}).get("@kawarp/react", "not installed")


def main() -> int:
    pinned_blyrics = _read_pinned_blyrics_tag()
    pinned_kawarp = _read_pinned_kawarp_ver()

    blyrics_pkg = _fetch_json(
        "https://raw.githubusercontent.com/better-lyrics/better-lyrics/master/package.json"
    )
    kawarp_pkg = _fetch_json("https://registry.npmjs.org/@kawarp/react/latest")

    latest_blyrics = str(blyrics_pkg.get("version", "unknown"))
    latest_kawarp = str(kawarp_pkg.get("version", "unknown"))

    print(f"better-lyrics (lyrics/parser): local={pinned_blyrics}  upstream-master={latest_blyrics}")
    if pinned_blyrics.lstrip("v") != latest_blyrics.lstrip("v"):
        print("  Action needed for Python backend:")
        print("  1. Inspect upstream https://github.com/better-lyrics/better-lyrics/commits/master")
        print("  2. Check src/core/constants.ts, src/modules/lyrics/providers/, and src/modules/lyrics/translation.ts")
        print("  3. Port endpoint/parser updates to backend/app/services/lyrics_service.py")
        print(f"  4. Bump BLYRICS_UPSTREAM_TAG to \"v{latest_blyrics}\" and run backend tests")
    else:
        print("  Up to date.")

    print(f"@kawarp/react (WebGL backdrop): local={pinned_kawarp}  npm-latest={latest_kawarp}")
    if latest_kawarp not in pinned_kawarp:
        print("  Action needed for frontend:")
        print("  -> Run `npm run blyrics:update` inside frontend/ to pull the latest WebGL shader.")
    else:
        print("  Up to date.")

    return 0


if __name__ == "__main__":
    sys.exit(main())
