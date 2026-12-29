#!/usr/bin/env bash
# Fetches the Silero VAD v5 ONNX model (MIT) into the Android assets folder.
#
# The model is small enough to live in the repo, so this script is only needed when the asset is
# missing (fresh clone without it, or after a manual cleanup). It prints the SHA-256 so a
# re-download can be compared with the committed copy.
set -euo pipefail

URL="https://github.com/snakers4/silero-vad/raw/master/src/silero_vad/data/silero_vad.onnx"
REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEST_DIR="$REPO_ROOT/android/app/src/main/assets"
DEST="$DEST_DIR/silero_vad.onnx"

mkdir -p "$DEST_DIR"
echo "downloading $URL"
curl -fsSL --max-time 120 -o "$DEST.tmp" "$URL"
mv "$DEST.tmp" "$DEST"
echo "saved $DEST ($(wc -c < "$DEST" | tr -d ' ') bytes)"
shasum -a 256 "$DEST"
