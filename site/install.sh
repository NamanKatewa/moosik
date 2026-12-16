#!/usr/bin/env bash
set -euo pipefail

REPO="NamanKatewa/moosik"
API_URL="https://api.github.com/repos/${REPO}/releases/latest"

echo "Fetching latest moosik release..."
RELEASE_JSON="$(curl -fsSL "$API_URL")"

OS="$(uname -s)"
ARCH="$(uname -m)"

case "$OS" in
  Darwin)
    if [ "$ARCH" = "arm64" ]; then
      ASSET_NAME="moosik-arm64.dmg"
    else
      ASSET_NAME="moosik-x64.dmg"
    fi
    DOWNLOAD_URL="$(echo "$RELEASE_JSON" | grep -oE "https://[^\"]+/${ASSET_NAME}" | head -n 1)"
    if [ -z "$DOWNLOAD_URL" ]; then
      echo "Could not find ${ASSET_NAME} in the latest release."
      exit 1
    fi

    TMP_DMG="$(mktemp /tmp/moosik-XXXXXX.dmg)"
    MOUNT_DIR="$(mktemp -d /tmp/moosik-mount-XXXXXX)"
    trap 'hdiutil detach "$MOUNT_DIR" -quiet 2>/dev/null || true; rm -rf "$TMP_DMG" "$MOUNT_DIR"' EXIT

    echo "Downloading ${ASSET_NAME}..."
    curl -fL --progress-bar "$DOWNLOAD_URL" -o "$TMP_DMG"

    echo "Mounting installer..."
    hdiutil attach "$TMP_DMG" -mountpoint "$MOUNT_DIR" -nobrowse -quiet

    echo "Installing to /Applications/moosik.app..."
    rm -rf "/Applications/moosik.app"
    cp -R "${MOUNT_DIR}/moosik.app" "/Applications/moosik.app"

    echo "Clearing macOS quarantine attribute..."
    xattr -cr "/Applications/moosik.app"

    echo "Done! Launch moosik from Applications or Spotlight."
    ;;
  Linux)
    DOWNLOAD_URL="$(echo "$RELEASE_JSON" | grep -oE 'https://[^"]+\.AppImage' | head -n 1)"
    if [ -z "$DOWNLOAD_URL" ]; then
      echo "Could not find an AppImage in the latest release."
      exit 1
    fi

    INSTALL_DIR="${HOME}/.local/bin"
    mkdir -p "$INSTALL_DIR"
    DEST="${INSTALL_DIR}/moosik"

    echo "Downloading moosik AppImage..."
    curl -fL --progress-bar "$DOWNLOAD_URL" -o "$DEST"
    chmod +x "$DEST"

    echo "Installed to ${DEST}"
    echo "Run 'moosik' (make sure ~/.local/bin is in your PATH)."
    ;;
  *)
    echo "Unsupported OS: ${OS}. Use install.ps1 on Windows."
    exit 1
    ;;
esac
