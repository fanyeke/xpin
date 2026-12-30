#!/usr/bin/env bash
# Emulator smoke test for the v0.1.5 phone inbox. Not run by CI.
#
# Covers: yesterday's inbox on the home screen, six cards in the deck with the card body actually
# drawn (WebView node + ink inside its bounds), a real left swipe writing not_useful, undo
# clearing the feedback over DELETE, the list view greying answered cards, cover art and card
# theme variables following a theme switch, and the evidence slice request.
#
# Environment overrides: XPIN_MOCK_PORT (8790), XPIN_MOCK_TOKEN (token the mock hands out),
# XPIN_SMOKE_KEEP_EMULATOR (1 keeps the AVD).
set -uo pipefail

PHONE_DIR="$(cd "$(dirname "$0")/.." && pwd)"
export JAVA_HOME="${JAVA_HOME:-/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home}"
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"

# Own port, picked fresh: another checkout on this Mac runs its own smoke at the same time and a
# fixed port means one of the two mocks dies with EADDRINUSE.
pick_port() {
  for candidate in $(seq 8791 8799); do
    if ! lsof -i ":${candidate}" >/dev/null 2>&1; then
      echo "${candidate}"
      return
    fi
  done
  echo 8799
}
PORT="${XPIN_MOCK_PORT:-$(pick_port)}"
# The app under test is a release build with the JS bundle baked in: dev builds load their bundle
# from a metro server on the device's localhost:8081, and `adb reverse` on that port is shared with
# every other checkout running a smoke at the same time (a parallel branch would feed its own JS).
METRO_PORT=""
TOKEN="${XPIN_MOCK_TOKEN:-inbox-token}"
MOCK_DIR="/tmp/xpin-mock-inbox"
MOCK_LOG="/tmp/xpin-mock-inbox.log"
METRO_LOG="/tmp/xpin-metro-inbox.log"
UI_XML="/tmp/xpin-ui-inbox.xml"
HOME_SHOT="/tmp/xpin-inbox-home.png"
DECK_SHOT="/tmp/xpin-inbox-deck.png"
DECK_FIXED_SHOT="/tmp/xpin-inbox-deck-fixed.png"
LIST_SHOT="/tmp/xpin-inbox-list.png"
THEME_SHOT="/tmp/xpin-inbox-theme.png"
THEME_BEFORE_SHOT="/tmp/xpin-inbox-theme-before.png"
SERVER_URL="http://10.0.2.2:${PORT}"
APK=""
fail=0

log() { printf '\n== %s\n' "$*"; }
ok() { printf 'PASS  %s\n' "$*"; }
bad() { printf 'FAIL  %s\n' "$*"; fail=1; }
info() { printf 'note  %s\n' "$*"; }

kill_pid_file() {
  [ -f "$1" ] && kill "$(cat "$1")" 2>/dev/null
  rm -f "$1"
}

cleanup() {
  log "cleanup"
  kill_pid_file /tmp/xpin-mock-inbox.pid
  kill_pid_file /tmp/xpin-metro-inbox.pid
  if [ "${XPIN_SMOKE_KEEP_EMULATOR:-0}" != "1" ]; then
    adb emu kill >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

ui_dump() {
  for _ in 1 2 3; do
    if adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1; then
      if adb exec-out cat /sdcard/ui.xml > "$UI_XML" 2>/dev/null && [ -s "$UI_XML" ]; then
        return 0
      fi
    fi
    sleep 1
  done
  return 1
}

# ui_lookup <text>: prints "x y" of the first node whose text matches exactly.
ui_lookup() {
  python3 - "$1" <<'PY2'
import re, sys
needle = sys.argv[1]
xml = open('/tmp/xpin-ui-inbox.xml').read()
for m in re.finditer(r'<node [^>]*>', xml):
    tag = m.group(0)
    text = re.search(r'text="([^"]*)"', tag)
    if text is None or text.group(1) != needle:
        continue
    bounds = re.search(r'bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', tag)
    if bounds is None:
        continue
    x1, y1, x2, y2 = map(int, bounds.groups())
    print((x1 + x2) // 2, (y1 + y2) // 2)
    sys.exit(0)
sys.exit(1)
PY2
}

# ui_tap <text>: taps the node with that text, scrolling the sheet once in each direction when the
# element is below or above the fold.
ui_tap() {
  local attempt=0
  while [ "$attempt" -lt 3 ]; do
    if ui_dump; then
      local coords
      if coords=$(ui_lookup "$1"); then
        echo "tap '$1' at $coords"
        adb shell input tap $coords
        return 0
      fi
    fi
    attempt=$((attempt + 1))
    if [ "$attempt" -eq 1 ]; then
      adb shell input swipe 540 1700 540 800 200
    else
      adb shell input swipe 540 800 540 1700 200
    fi
    sleep 1
  done
  bad "ui element not found: $1"
  return 1
}

ui_has_text() {
  ui_dump || return 1
  python3 - "$1" <<'PY'
import re, sys
needle = sys.argv[1]
xml = open('/tmp/xpin-ui-inbox.xml').read()
sys.exit(0 if needle in xml else 1)
PY
}

# ui_xml_has <text>: looks at the dump already on disk instead of taking a fresh one, for steps
# that have to act inside a short window.
ui_xml_has() {
  python3 -c 'import sys; sys.exit(0 if sys.argv[1] in open("/tmp/xpin-ui-inbox.xml", encoding="utf-8").read() else 1)' "$1"
}

# ui_webview_nodes: how many WebView nodes the dump on disk carries. The card body is the only
# WebView on screen, so 0 of them means the Agent's text never reached the view.
ui_webview_nodes() {
  python3 - <<'PY'
import re
xml = open('/tmp/xpin-ui-inbox.xml', encoding='utf-8').read()
nodes = re.findall(r'<node [^>]*>', xml)
print(sum(1 for tag in nodes if 'class="android.webkit.WebView"' in tag))
PY
}

# ui_webview_bounds: "x1 y1 x2 y2" of the first WebView node; fails when the dump has none.
ui_webview_bounds() {
  python3 - <<'PY'
import re, sys
xml = open('/tmp/xpin-ui-inbox.xml', encoding='utf-8').read()
for tag in re.findall(r'<node [^>]*>', xml):
    if 'class="android.webkit.WebView"' not in tag:
        continue
    match = re.search(r'bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', tag)
    if match is None:
        continue
    print(' '.join(match.groups()))
    sys.exit(0)
sys.exit(1)
PY
}

# ink_ratio <png> <x1> <y1> <x2> <y2>: share of sampled pixels in that rectangle that are clearly
# darker than the paper background, i.e. text the card actually drew.
ink_ratio() {
  python3 - "$@" <<'PY'
import sys
from PIL import Image
path = sys.argv[1]
left, top, right, bottom = map(int, sys.argv[2:6])
crop = Image.open(path).convert('RGB').crop((left, top, right, bottom))
pixels = crop.load()
width, height = crop.size
dark = total = 0
for y in range(0, height, 2):
    for x in range(0, width, 2):
        r, g, b = pixels[x, y]
        total += 1
        if (r * 299 + g * 587 + b * 114) / 1000 < 150:
            dark += 1
print(round(dark / max(total, 1), 4))
PY
}

# last_audio_slice: "<segmentId> <bytes>" of the last audio response the mock served, so the
# slice file on the phone can be checked against what the computer actually sent.
last_audio_slice() {
  python3 - "$MOCK_LOG" <<'PY'
import json, sys
found = None
for line in open(sys.argv[1], encoding='utf-8', errors='replace'):
    line = line.strip()
    if not line.startswith('{'):
        continue
    try:
        entry = json.loads(line)
    except ValueError:
        continue
    if str(entry.get('result', '')).startswith('AUDIO 20'):
        found = entry
if found is None:
    sys.exit(1)
print(found.get('segmentId', ''), found.get('bytes', 0))
PY
}

# assert_audio_slice <segmentId> <served-bytes>: the file handed to MediaPlayer has to be a WAV.
# The computer answers a Range request with bare PCM, so the phone writes the 44 byte RIFF header
# itself; without it MediaPlayer refuses to prepare (logcat: `audio playback failed`). The release
# package is not debuggable, so the private cache is read through the emulator's adb root.
assert_audio_slice() {
  local segment_id="$1" served="$2"
  local name file size magic
  adb root >/dev/null 2>&1 || true
  adb wait-for-device
  name=$(printf '%s' "$segment_id" | sed 's/[^A-Za-z0-9._-]/_/g' | cut -c1-64)
  file="/data/data/com.xpin/cache/xpin-audio/${name}.wav"
  size=$(adb shell "stat -c '%s' '$file' 2>/dev/null" | tr -d '\r')
  if [ -z "$size" ]; then
    bad "取不到切片文件 ${file}（adb root 读不到应用私有目录？）"
    return
  fi
  magic=$(adb exec-out "cat '$file'" 2>/dev/null | head -c 4 | LC_ALL=C tr -d '\0')
  if [ "$magic" = "RIFF" ]; then
    ok "切片文件 ${name}.wav 以 RIFF 开头"
  else
    bad "切片文件 ${name}.wav 不是 RIFF 开头（前 4 字节 $(adb exec-out "cat '$file'" 2>/dev/null | head -c 4 | xxd -p)）"
  fi
  if [ "$size" = "$((44 + served))" ]; then
    ok "切片长度 ${size} = 44 字节 RIFF 头 + 服务端给的 ${served} 字节 PCM"
  else
    bad "切片长度 ${size} ≠ 44 + ${served}（服务端这一片给了 ${served} 字节）"
  fi
}

# assert_no_audio_error: MediaPlayer must prepare and play the slice; a prepare failure surfaces
# as a warning on the XpinAudio tag.
assert_no_audio_error() {
  local hits
  hits=$(adb logcat -d -s XpinAudio 2>/dev/null | grep -iE "failed|error|exception" || true)
  if [ -z "$hits" ]; then
    ok "logcat -s XpinAudio 没有 prepare/播放错误"
  else
    bad "XpinAudio 里有播放错误：$(printf '%s' "$hits" | tr '\n' ' ' | cut -c1-240)"
  fi
}

# assert_card_body <label>: the top card must really draw its body (a WebView with a real height
# whose rectangle carries ink). A card whose body collapsed to 0 has no node, no height and paper
# where the text should be.
assert_card_body() {
  local label="$1"
  if ! ui_dump; then
    bad "$label: uiautomator dump 失败，读不到卡片正文"
    return
  fi
  local nodes bounds height ink
  nodes=$(ui_webview_nodes)
  if [ "$nodes" -lt 1 ]; then
    bad "$label: WebView 节点数 = ${nodes}（应为 ≥ 1），卡片正文没有渲染"
    return
  fi
  ok "$label: WebView 节点数 = ${nodes}（≥ 1）"
  if ! bounds=$(ui_webview_bounds); then
    bad "$label: WebView 节点没有 bounds"
    return
  fi
  adb exec-out screencap -p > "$DECK_FIXED_SHOT"
  height=$(echo "$bounds" | awk '{print $4 - $2}')
  if [ "$height" -ge 200 ]; then
    ok "$label: 正文 WebView 高 ${height}px（撑开，不是 0 高）"
  else
    bad "$label: 正文 WebView 只有 ${height}px 高，正文被压没了"
  fi
  ink=$(ink_ratio "$DECK_FIXED_SHOT" $bounds)
  if awk "BEGIN { exit !($ink >= 0.005) }"; then
    ok "$label: 正文框里的墨迹占比 ${ink}（≥ 0.005），截图里能看到字"
  else
    bad "$label: 正文框里的墨迹占比只有 ${ink}，卡片正文一片空白"
  fi
  echo "screenshot=$DECK_FIXED_SHOT"
}

ui_tap_edittext() {
  local index="$1" value="$2"
  ui_dump || return 1
  local coords
  coords=$(python3 - "$index" <<'PY'
import re, sys
index = int(sys.argv[1])
xml = open('/tmp/xpin-ui-inbox.xml').read()
boxes = []
for m in re.finditer(r'<node [^>]*>', xml):
    tag = m.group(0)
    if 'android.widget.EditText' not in tag:
        continue
    bounds = re.search(r'bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', tag)
    boxes.append(tuple(map(int, bounds.groups())))
if index >= len(boxes):
    sys.exit(1)
x1, y1, x2, y2 = boxes[index]
print((x1 + x2) // 2, (y1 + y2) // 2)
PY
) || { bad "EditText #$index not found"; return 1; }
  adb shell input tap $coords
  sleep 1
  adb shell input text "$value"
  sleep 1
  adb shell input keyevent 4
  sleep 1
}

# The AVD is shared with other checkouts, whose smoke runs end with `adb emu kill`; bring it back if
# it disappears mid-run so the remaining steps still mean something.
ensure_device() {
  if adb devices | tail -n +2 | grep -q 'emulator'; then
    return 0
  fi
  info "模拟器不在线，重新启动"
  "$ANDROID_HOME/emulator/emulator" -avd xpin-api36 \
    -no-audio -no-boot-anim -no-window -no-snapshot -gpu swiftshader_indirect \
    >> /tmp/xpin-emulator.log 2>&1 &
  adb wait-for-device
  for _ in $(seq 1 60); do
    [ "$(adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = "1" ] && break
    sleep 2
  done
  if ! adb shell pm list packages 2>/dev/null | grep -q com.xpin; then
    adb install -r "$APK" >/dev/null 2>&1
  fi
  adb shell am start -n com.xpin/.MainActivity >/dev/null 2>&1
  sleep 14
}

new_pair_code() {
  curl -s -X POST "http://127.0.0.1:${PORT}/_xpin/new-code" | python3 -c 'import sys,json; print(json.load(sys.stdin)["code"])'
}

feedback_count() {
  curl -s "http://127.0.0.1:${PORT}/__feedback" \
    | python3 -c 'import sys,json; print(len(json.load(sys.stdin)["feedback"]))'
}

# feedback_since <count-before>: one line per feedback the phone sent after that count, as
# `<kind> <cardId>`. `kind` is the verdict of a POST or `delete` for a DELETE clear. A heredoc
# cannot share stdin with the curl pipe, so the reader is passed with -c.
feedback_since() {
  curl -s "http://127.0.0.1:${PORT}/__feedback" | python3 -c '
import sys, json
entries = json.load(sys.stdin)["feedback"][int(sys.argv[1]):]
for entry in entries:
    kind = "delete" if entry.get("method") == "DELETE" else str(entry.get("feedback"))
    print(kind, entry["cardId"])
' "$1"
}

wait_for_feedback() {
  local before="$1" tries="${2:-12}"
  for _ in $(seq 1 "$tries"); do
    [ "$(feedback_count)" -gt "$before" ] && return 0
    sleep 1
  done
  return 1
}

log "1/10 emulator"
if ! adb devices | tail -n +2 | grep -q 'emulator'; then
  "$ANDROID_HOME/emulator/emulator" -avd xpin-api36 \
    -no-audio -no-boot-anim -no-window -no-snapshot -gpu swiftshader_indirect \
    > /tmp/xpin-emulator.log 2>&1 &
fi
adb wait-for-device
for _ in $(seq 1 60); do
  [ "$(adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = "1" ] && break
  sleep 2
done
echo "boot_completed=$(adb shell getprop sys.boot_completed | tr -d '\r')"

log "2/10 build APK (release, bundle baked in)"
(cd "$PHONE_DIR/android" && ./gradlew -q :app:assembleRelease) || bad "assembleRelease failed"
APK="$PHONE_DIR/android/app/build/outputs/apk/release/app-release.apk"
echo "apk=$(ls -lh "$APK" | awk '{print $5}')"
# The release build is what this smoke installs, and React Native's gradle plugin pins the
# `usesCleartextTraffic` placeholder to false for release. A release APK that blocks cleartext
# cannot reach the LAN computer at all (every request dies as UnknownServiceException), which read
# as "配对没有到达 mock" much further down. Fail here, on the merged manifest of the real artifact.
aapt2=$(ls -d "$ANDROID_HOME"/build-tools/*/aapt2 2>/dev/null | sort -V | tail -1)
cleartext=$("$aapt2" dump xmltree "$APK" --file AndroidManifest.xml 2>/dev/null \
  | grep -o 'usesCleartextTraffic([^)]*)=[a-z]*' | head -1)
case "$cleartext" in
  *true) ok "release 包允许明文 HTTP（${cleartext}）：能连电脑端的 LAN HTTP" ;;
  *) bad "release 包禁止明文 HTTP（${cleartext:-aapt2 读不出 manifest}）：配对和收件箱请求都会被系统拦掉" ;;
esac

log "3/10 mock server"
adb shell am force-stop com.xpin >/dev/null 2>&1 || true
kill_pid_file /tmp/xpin-mock-inbox.pid
kill_pid_file /tmp/xpin-metro-inbox.pid
sleep 1
rm -rf "$MOCK_DIR" && mkdir -p "$MOCK_DIR"
(XPIN_MOCK_PORT="$PORT" XPIN_MOCK_DIR="$MOCK_DIR" XPIN_MOCK_TOKEN="$TOKEN" \
  nohup node "$PHONE_DIR/scripts/mock-server.mjs" > "$MOCK_LOG" 2>&1 & echo $! > /tmp/xpin-mock-inbox.pid)
for _ in $(seq 1 20); do
  grep -aq "mock server listening" "$MOCK_LOG" && break
  sleep 0.5
done
grep -aq "mock server listening" "$MOCK_LOG" \
  && ok "mock: $(head -1 "$MOCK_LOG")" \
  || bad "mock server did not start: $(head -1 "$MOCK_LOG")"
metro_status="not used (release bundle)"

log "4/10 mock contract: 6 cards, themes, audio slice, async generate"
cards=$(curl -s -H "Authorization: Bearer ${TOKEN}" "http://127.0.0.1:${PORT}/v1/inbox/2026-12-29" \
  | python3 -c 'import sys,json; print(len(json.load(sys.stdin)["cards"]))')
[ "$cards" = "6" ] && ok "GET /v1/inbox/2026-12-29 → 6 张卡片" || bad "收件箱卡片数 $cards"
themes=$(curl -s "http://127.0.0.1:${PORT}/themes/themes.json" \
  | python3 -c 'import sys,json; print(",".join(t["id"] for t in json.load(sys.stdin)["themes"]))')
[ "$themes" = "hoshizora,shinkai,yukiyo" ] && ok "GET /themes/themes.json → $themes" || bad "主题清单 $themes"
cover_code=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:${PORT}/themes/hoshizora/cover.webp")
[ "$cover_code" = "200" ] && ok "封面 /themes/hoshizora/cover.webp → 200" || bad "封面返回 $cover_code"
slice=$(curl -s -o /dev/null -w '%{http_code} %{size_download}' \
  -H "Authorization: Bearer ${TOKEN}" -H 'Range: bytes=44-64043' \
  "http://127.0.0.1:${PORT}/v1/audio/seg-04")
[ "$slice" = "206 64000" ] && ok "音频切片 Range 44-64043 → $slice" || bad "音频切片 $slice"
generate_code=$(curl -s -o /dev/null -w '%{http_code}' -X POST \
  -H "Authorization: Bearer ${TOKEN}" "http://127.0.0.1:${PORT}/v1/inbox/2026-12-29/generate")
[ "$generate_code" = "202" ] && ok "POST /v1/inbox/{day}/generate → 202 异步" || bad "生成返回 $generate_code"

log "5/10 install, grant, pair through the pairing screen"
adb install -r "$APK" 2>&1 | tail -1
adb shell pm clear com.xpin >/dev/null
adb shell pm grant com.xpin android.permission.RECORD_AUDIO
adb shell pm grant com.xpin android.permission.POST_NOTIFICATIONS
adb shell am start -n com.xpin/.MainActivity >/dev/null
sleep 12
# Mock counts before the app starts talking, so later assertions cannot match the curl probes above.
inbox_before_app=$(grep -ac '"result":"INBOX 200"' "$MOCK_LOG" 2>/dev/null || true)
cover_before_app=$(grep -ac '"file":"hoshizora/cover.webp"' "$MOCK_LOG" 2>/dev/null || true)
audio_before_app=$(grep -ac '"result":"AUDIO 20[06]"' "$MOCK_LOG" 2>/dev/null || true)
if ui_has_text "录音"; then
  ok "App 起来了，首页可见"
else
  bad "App 没有显示首页（JS bundle 没加载？metro=${metro_status}）"
fi
ui_tap 设置
sleep 2
ui_tap 配对
sleep 2
pair_code=$(new_pair_code)
ui_tap_edittext 0 "$SERVER_URL"
ui_tap_edittext 1 "$pair_code"
pairs_before=$(grep -ac '"result":"PAIR 200"' "$MOCK_LOG" 2>/dev/null || true)
ui_tap 开始配对
for _ in $(seq 1 15); do
  [ "$(grep -ac '"result":"PAIR 200"' "$MOCK_LOG" 2>/dev/null || true)" -gt "$pairs_before" ] && break
  sleep 1
done
if [ "$(grep -ac '"result":"PAIR 200"' "$MOCK_LOG" 2>/dev/null || true)" -gt "$pairs_before" ]; then
  ok "配对成功（mock 新增一条 PAIR 200）"
else
  bad "配对没有到达 mock: $(tail -3 "$MOCK_LOG")"
fi
sleep 3

log "6/10 home shows yesterday's inbox"
ui_has_text "打开收件箱" && ok "首页出现“打开收件箱”" || bad "首页没有收件箱入口"
ui_has_text "昨天的复盘 · 6 张" && ok "首页显示“昨天的复盘 · 6 张 · 送到时间”" || bad "首页没有显示昨天的复盘 6 张"
if [ "$(grep -ac '"result":"INBOX 200"' "$MOCK_LOG" 2>/dev/null || true)" -gt "$inbox_before_app" ]; then
  ok "mock 收到 App 发来的 GET /v1/inbox/{day}"
else
  bad "mock 没收到 App 的收件箱请求"
fi
if [ "$(grep -ac '"file":"hoshizora/cover.webp"' "$MOCK_LOG" 2>/dev/null || true)" -gt "$cover_before_app" ]; then
  ok "首页拉了当前主题的封面"
else
  bad "没有拉取封面"
fi
adb exec-out screencap -p > "$HOME_SHOT"
echo "screenshot=$HOME_SHOT"

ensure_device
log "7/10 deck: six cards, card body, left swipe, undo inside its five second window"
ui_tap 打开收件箱
sleep 3
ui_has_text "还剩 6 张" && ok "堆叠显示还剩 6 张" || bad "收件箱页没有显示 6 张"
assert_card_body "卡片模式"
size=$(adb shell wm size | tr -d '\r' | sed -E 's/.* ([0-9]+)x([0-9]+).*/\1 \2/')
width=$(echo "$size" | awk '{print $1}')
height=$(echo "$size" | awk '{print $2}')
y=$((height * 52 / 100))
before=$(feedback_count)
adb shell input swipe $((width * 70 / 100)) "$y" $((width * 15 / 100)) "$y" 220
# The undo bar lives only five seconds (UNDO_WINDOW_MS), so one dump has to serve both the "已记下"
# assertion and the tap that follows it; a second dump after the screenshot misses the window.
if ui_dump && ui_xml_has "已记下"; then
  ok "底部出现“已记下 · 撤销”"
else
  bad "没有出现撤销条"
fi
if coords=$(ui_lookup 撤销); then
  echo "tap '撤销' at $coords"
  adb shell input tap $coords
else
  bad "撤销条上没有可点的“撤销”"
fi
log "8/10 what reached the mock: not_useful, then a DELETE clear"
if wait_for_feedback "$before" 12; then
  kinds=$(feedback_since "$before")
  echo "$kinds" | grep -q '^not_useful ' \
    && ok "左滑写入 not_useful（$(echo "$kinds" | grep '^not_useful ' | head -1)）" \
    || bad "左滑没有写入 not_useful：$(echo "$kinds" | tr '\n' ' ')"
  wait_for_feedback "$((before + 1))" 12 \
    && ok "撤销走 DELETE 清除反馈（$(feedback_since "$before" | grep '^delete ' | head -1)）" \
    || bad "撤销没有走 DELETE：$(feedback_since "$before" | tr '\n' ' ')"
else
  bad "左滑没有到达 mock"
fi
sleep 1
adb exec-out screencap -p > "$DECK_SHOT"
echo "screenshot=$DECK_SHOT"
ui_has_text "还剩 6 张" && ok "撤销后回到还剩 6 张" || bad "撤销后张数没回到 6"

ensure_device
log "9/10 list view greys answered cards"
before=$(feedback_count)
ui_tap 有用
wait_for_feedback "$before" 12 || bad "列表前的右滑没有到达 mock"
sleep 1
ui_tap 列表
sleep 2
ui_has_text "已记下 · 有用" && ok "列表里已反馈的卡片写着“已记下 · 有用”" || bad "列表没有标灰已反馈卡片"
ui_has_text "都看完了" && info "所有卡片已翻完（列表模式下也提示都看完了）"
adb exec-out screencap -p > "$LIST_SHOT"
echo "screenshot=$LIST_SHOT"

ensure_device
log "10/10 theme switch: cover art and card variables follow"
# Both screenshots have to be taken in the same card state, otherwise the md5 differs even
# without a theme switch: go into the inbox first with the old theme, then walk the same path
# again after picking the new one.
ui_tap 返回
sleep 2
ui_tap 打开收件箱
sleep 3
adb exec-out screencap -p > "$THEME_BEFORE_SHOT"
echo "screenshot=$THEME_BEFORE_SHOT"
ui_tap 返回
sleep 2
ui_tap 设置
sleep 2
ui_has_text "主题" && ok "设置页出现主题清单" || bad "设置页没有主题清单"
ui_tap 深海车站
sleep 2
ui_tap 返回
sleep 3
grep -aq '"file":"shinkai/cover.webp"' "$MOCK_LOG" && ok "切换后首页拉了 shinkai 的封面" || bad "没有拉取 shinkai 封面"
ui_tap 打开收件箱
sleep 3
adb exec-out screencap -p > "$THEME_SHOT"
echo "screenshot=$THEME_SHOT"
if [ "$(md5 -q "$THEME_BEFORE_SHOT")" != "$(md5 -q "$THEME_SHOT")" ]; then
  ok "同一状态下切主题后的收件箱截图不同（md5 $(md5 -q "$THEME_BEFORE_SHOT" | cut -c1-8) → $(md5 -q "$THEME_SHOT" | cut -c1-8)）"
else
  bad "同一状态下切主题后截图没有变化"
fi
before=$(feedback_count)
adb logcat -c
ui_tap 听原音 || true
sleep 3
if [ "$(grep -ac '"result":"AUDIO 20[06]"' "$MOCK_LOG" 2>/dev/null || true)" -gt "$audio_before_app" ]; then
  ok "听原音请求到 mock（带 Range）"
else
  bad "没有音频请求"
fi
assert_no_audio_error
if audio_slice=$(last_audio_slice); then
  assert_audio_slice $audio_slice
else
  bad "mock 日志里没有音频响应，取不到切片"
fi

log "summary"
echo "feedback sequence:"
curl -s "http://127.0.0.1:${PORT}/__feedback" \
  | python3 -c 'import sys,json; [print(" ", e["cardId"], e["feedback"]) for e in json.load(sys.stdin)["feedback"]]'
echo "mock log (last 12 lines):"
tail -12 "$MOCK_LOG"
if [ "$fail" -eq 0 ]; then echo "SMOKE INBOX: PASS"; else echo "SMOKE INBOX: FAIL"; fi
exit "$fail"
