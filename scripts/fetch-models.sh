#!/usr/bin/env bash
# 下载 SenseVoice int8 模型与 Silero VAD 到 ~/.cache/xpin/models/（模型不进仓库）。
#
# 用法：bash scripts/fetch-models.sh
#       XPIN_MODELS_DIR=/somewhere/models bash scripts/fetch-models.sh
#
# 落地目录：
#   <dir>/sense-voice/{model.int8.onnx,tokens.txt}   sherpa-onnx 的 SenseVoice int8（2025-09-09）
#   <dir>/silero_vad.onnx                            sherpa-onnx 自带 VAD 切段用
# 已存在的文件不重新下载；下载失败直接退出，不会留半截文件当模型用。
set -euo pipefail

MODELS_DIR="${XPIN_MODELS_DIR:-$HOME/.cache/xpin/models}"
RELEASE_URL="https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models"
# 模型在 release 里的包名与解压后的目录名，解压后统一改名为 sense-voice。
SENSE_VOICE_ARCHIVE="sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2025-09-09.tar.bz2"
SENSE_VOICE_PACKAGE="${SENSE_VOICE_ARCHIVE%.tar.bz2}"
SENSE_VOICE_DIR="$MODELS_DIR/sense-voice"
VAD_PATH="$MODELS_DIR/silero_vad.onnx"

mkdir -p "$MODELS_DIR"

download() {
  local url="$1" dest="$2"
  echo "下载 $url"
  if ! curl -fSL --retry 3 --connect-timeout 20 -o "$dest" "$url"; then
    echo "下载失败：$url" >&2
    rm -f "$dest"
    exit 1
  fi
}

if [ -f "$SENSE_VOICE_DIR/model.int8.onnx" ] && [ -f "$SENSE_VOICE_DIR/tokens.txt" ]; then
  echo "已存在，跳过：${SENSE_VOICE_DIR}"
else
  scratch="$(mktemp -d "${TMPDIR:-/tmp}/xpin-models.XXXXXX")"
  trap 'rm -rf "$scratch"' EXIT
  download "$RELEASE_URL/$SENSE_VOICE_ARCHIVE" "$scratch/$SENSE_VOICE_ARCHIVE"
  tar -xjf "$scratch/$SENSE_VOICE_ARCHIVE" -C "$scratch"
  rm -rf "$SENSE_VOICE_DIR"
  mv "$scratch/$SENSE_VOICE_PACKAGE" "$SENSE_VOICE_DIR"
  echo "已解压：${SENSE_VOICE_DIR}"
fi

if [ -f "$VAD_PATH" ]; then
  echo "已存在，跳过：${VAD_PATH}"
else
  download "$RELEASE_URL/silero_vad.onnx" "$VAD_PATH"
fi

echo
echo "模型目录：${MODELS_DIR}"
du -sh "${SENSE_VOICE_DIR}" "${VAD_PATH}" 2>/dev/null || true
echo "下一步：ASR_SENSEVOICE_MODEL 默认就是 ${SENSE_VOICE_DIR}，ASR_SENSEVOICE_VAD 默认就是 ${VAD_PATH}。"
echo "Python 侧依赖：cd server && uv venv --python 3.14 .venv && uv pip install --python .venv/bin/python sherpa-onnx numpy"
