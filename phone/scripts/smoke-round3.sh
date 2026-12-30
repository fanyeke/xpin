#!/usr/bin/env bash
# Emulator smoke test for issue #27 (third round): N3 list height, N1 tail upload on stop,
# N2 reconcile after the computer deleted the day, and the guide's brand preview screenshots.
# NOT run by CI.
#
# Environment overrides: XPIN_MOCK_PORT (8791), XPIN_SMOKE_EMU_PORT (5558),
# XPIN_SMOKE_KEEP_EMULATOR (1 keeps the AVD), XPIN_MOCK_TOKEN, XPIN_SMOKE_SEGMENT_MS (20000),
# XPIN_SMOKE_RECORD_SECONDS (50).
set -uo pipefail

PHONE_DIR="$(cd "$(dirname "$0")/.." && pwd)"
export JAVA_HOME="${JAVA_HOME:-/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home}"
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"

PORT="${XPIN_MOCK_PORT:-8791}"
EMU_PORT="${XPIN_SMOKE_EMU_PORT:-5558}"
SEGMENT_MS="${XPIN_SMOKE_SEGMENT_MS:-20000}"
RECORD_SECONDS="${XPIN_SMOKE_RECORD_SECONDS:-50}"
export ANDROID_SERIAL="emulator-${EMU_PORT}"
MOCK_DIR="/tmp/xpin-mock-round3"
MOCK_LOG="/tmp/xpin-mock-round3.log"
METRO_LOG="/tmp/xpin-metro-round3.log"
UI_XML="/tmp/xpin-ui-round3.xml"
QUEUE_DB="/tmp/xpin-round3-queue.db"
LIST_SHOT="/tmp/xpin-round3-list.png"
TOKEN="${XPIN_MOCK_TOKEN:-round3-token}"
SERVER_URL="http://10.0.2.2:${PORT}"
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
  kill_pid_file /tmp/xpin-mock-round3.pid
  kill_pid_file /tmp/xpin-metro-round3.pid
  if [ "${XPIN_SMOKE_KEEP_EMULATOR:-0}" != "1" ]; then
    adb emu kill >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

ui_dump() {
  for _ in 1 2 3 4 5; do
    if adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1; then
      if adb exec-out cat /sdcard/ui.xml > "$UI_XML" 2>/dev/null && [ -s "$UI_XML" ]; then
        return 0
      fi
    fi
    sleep 2
  done
  return 1
}

ui_tap_python() {
  local coords
  coords=$(python3 - "$1" <<'PY'
import re, sys
needle = sys.argv[1]
xml = open('/tmp/xpin-ui-round3.xml').read()
pick = None
for m in re.finditer(r'<node [^>]*>', xml):
    tag = m.group(0)
    def attr(name):
        mm = re.search(rf'{name}="([^"]*)"', tag)
        return mm.group(1) if mm else ''
    text, cls, bounds = attr('text'), attr('class'), attr('bounds')
    if text == needle:
        pick = bounds
        break
if pick is None:
    sys.exit(1)
x1, y1, x2, y2 = map(int, re.findall(r'\d+', pick))
print((x1 + x2) // 2, (y1 + y2) // 2)
PY
) || return 1
  echo "tap '$1' at $coords"
  adb shell input tap $coords
}

ui_has_text() {
  ui_dump || return 1
  python3 - "$1" <<'PY'
import sys
sys.exit(0 if sys.argv[1] in open('/tmp/xpin-ui-round3.xml').read() else 1)
PY
}

wait_for_text() {
  local label="$1" tries="${2:-60}"
  for _ in $(seq 1 "$tries"); do
    if ui_has_text "$label"; then
      return 0
    fi
    sleep 1
  done
  return 1
}

ui_scroll_top() {
  for _ in 1 2 3; do
    adb shell input swipe 540 700 540 1900 200
    sleep 1
  done
}

ui_scroll_down() {
  adb shell input swipe 540 1700 540 700 300
  sleep 1
}

# Tap a label that may be below the fold: go to the top, then search downwards. Fabric's text tree
# lags behind the screen, so the whole sweep is repeated a few times before giving up.
ui_tap_scroll() {
  local label="$1"
  for _ in 1 2 3; do
    ui_scroll_top
    for _ in $(seq 1 6); do
      # Every attempt needs a fresh dump: the text tree is what ui_tap_python reads, and a stale
      # one from before the scroll can never contain a button that was below the fold.
      if ui_dump && ui_tap_python "$label"; then
        return 0
      fi
      ui_scroll_down
    done
    sleep 2
  done
  bad "ui element not found (even after scrolling): $label"
  return 1
}

# Optional label (a back button that only some screens have): no FAIL when it is absent.
ui_tap_soft() {
  local label="$1"
  ui_scroll_top
  for _ in $(seq 1 4); do
    if ui_tap_python "$label"; then
      return 0
    fi
    ui_scroll_down
  done
  return 0
}

ui_tap_edittext() {
  ui_dump || { bad "uiautomator dump failed before EditText $1"; return 1; }
  local coords
  coords=$(python3 - "$1" <<'PY'
import re, sys
index = int(sys.argv[1])
xml = open('/tmp/xpin-ui-round3.xml').read()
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
) || { bad "EditText #$1 not found"; return 1; }
  adb shell input tap $coords
}

type_into_edittext() {
  local index="$1" value="$2"
  local dels
  ui_tap_edittext "$index" || return 1
  sleep 1
  dels=$(printf '67 %.0s' $(seq 1 40))
  adb shell input keyevent 123 $dels
  sleep 1
  adb shell input text "$value"
  sleep 1
  adb shell input keyevent 4
  sleep 1
}

ui_tap_switch() {
  ui_dump || return 1
  local coords
  coords=$(python3 - <<'PY'
import re, sys
xml = open('/tmp/xpin-ui-round3.xml').read()
for m in re.finditer(r'<node [^>]*>', xml):
    tag = m.group(0)
    if 'android.widget.Switch' in tag:
        bounds = re.search(r'bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', tag)
        x1, y1, x2, y2 = map(int, bounds.groups())
        print((x1 + x2) // 2, (y1 + y2) // 2)
        sys.exit(0)
sys.exit(1)
PY
) || { bad "switch not found"; return 1; }
  adb shell input tap $coords
}

mock_count() {
  grep -ac "$1" "$MOCK_LOG" 2>/dev/null || true
}

new_pair_code() {
  curl -s -X POST "http://127.0.0.1:${PORT}/_xpin/new-code" | python3 -c 'import sys,json; print(json.load(sys.stdin)["code"])'
}

wav_count() {
  adb shell run-as com.xpin ls files/segments 2>/dev/null | tr -d '\r' | grep -c '\.wav$' || true
}

# Pull queue.db and count the rows by status: authoritative for "no pending left".
queue_status() {
  local want="$1"
  adb exec-out run-as com.xpin cat files/queue.db > "$QUEUE_DB" 2>/dev/null || return 1
  python3 - "$QUEUE_DB" "$want" <<'PY'
import sqlite3, sys
db, want = sys.argv[1], sys.argv[2]
try:
    rows = sqlite3.connect(db).execute('SELECT status, COUNT(*) FROM segments GROUP BY status').fetchall()
except Exception as error:
    print('ERR', error)
    sys.exit(1)
counts = {status: count for status, count in rows}
print(counts.get(want, 0))
PY
}

log "1/9 emulator"
if ! adb devices | grep -q "^emulator-${EMU_PORT}"; then
  "$ANDROID_HOME/emulator/emulator" -avd xpin-api36 -port "$EMU_PORT" \
    -no-audio -no-boot-anim -no-window -no-snapshot -gpu swiftshader_indirect \
    > /tmp/xpin-emulator.log 2>&1 &
fi
adb wait-for-device
for _ in $(seq 1 60); do
  [ "$(adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = "1" ] && break
  sleep 2
done
echo "boot_completed=$(adb shell getprop sys.boot_completed | tr -d '\r')"

log "2/9 build APK with ${SEGMENT_MS}ms segments"
(cd "$PHONE_DIR/android" && ./gradlew -q :app:assembleDebug -PxpinSegmentDurationMs="$SEGMENT_MS") \
  || bad "assembleDebug failed"
APK="$PHONE_DIR/android/app/build/outputs/apk/debug/app-debug.apk"
echo "apk=$(ls -lh "$APK" | awk '{print $5}')"

log "3/9 mock server + Metro"
adb shell am force-stop com.xpin >/dev/null 2>&1 || true
kill_pid_file /tmp/xpin-mock-round3.pid
kill_pid_file /tmp/xpin-metro-round3.pid
sleep 1
rm -rf "$MOCK_DIR" && mkdir -p "$MOCK_DIR"
(XPIN_MOCK_PORT="$PORT" XPIN_MOCK_DIR="$MOCK_DIR" XPIN_MOCK_TOKEN="$TOKEN" \
  nohup node "$PHONE_DIR/scripts/mock-server.mjs" > "$MOCK_LOG" 2>&1 & echo $! > /tmp/xpin-mock-round3.pid)
for _ in $(seq 1 20); do
  grep -aq "mock server listening" "$MOCK_LOG" && break
  sleep 0.5
done
grep -aq "mock server listening" "$MOCK_LOG" \
  && ok "mock: $(head -1 "$MOCK_LOG")" \
  || bad "mock server did not start: $(head -1 "$MOCK_LOG")"
(cd "$PHONE_DIR" && nohup npx react-native start --port 8081 --reset-cache > "$METRO_LOG" 2>&1 & echo $! > /tmp/xpin-metro-round3.pid)
for _ in $(seq 1 60); do
  [ "$(curl -s -m 1 http://127.0.0.1:8081/status 2>/dev/null)" = "packager-status:running" ] && break
  sleep 1
done
adb reverse tcp:8081 tcp:8081 >/dev/null
echo "metro=$(curl -s -m 1 http://127.0.0.1:8081/status)"

log "4/9 install, permissions, pairing"
adb install -r "$APK" 2>&1 | tail -1
adb shell pm clear com.xpin >/dev/null
adb shell pm grant com.xpin android.permission.RECORD_AUDIO
adb shell pm grant com.xpin android.permission.POST_NOTIFICATIONS
adb shell cmd deviceidle whitelist +com.xpin >/dev/null 2>&1 || true
adb shell am start -n com.xpin/.MainActivity >/dev/null
if wait_for_text 录音 300; then
  ok "首页已渲染"
else
  bad "首页没有渲染出来"
  adb logcat -d -s ReactNativeJS:* AndroidRuntime:E 2>/dev/null | tail -10
fi
# Fabric's text tree lags the first frame after a cold start; give it time, and retry the hop into
# Settings until the pairing entry is really on screen.
sleep 15
for _ in 1 2 3; do
  ui_tap_scroll 设置
  if wait_for_text 配对 20; then break; fi
  sleep 3
done
ui_tap_scroll 配对
sleep 2
pair_code=$(new_pair_code)
type_into_edittext 0 "$SERVER_URL"
type_into_edittext 1 "$pair_code"
pairs_before=$(mock_count '"result":"PAIR 200"')
ui_tap_scroll 开始配对
for _ in $(seq 1 15); do
  [ "$(mock_count '"result":"PAIR 200"')" -gt "$pairs_before" ] && break
  sleep 1
done
if [ "$(mock_count '"result":"PAIR 200"')" -gt "$pairs_before" ]; then
  ok "配对成功"
else
  bad "配对没有到达 mock: $(tail -3 "$MOCK_LOG")"
fi
sleep 2

log "5/9 N3 列表模式卡片高度：正文像素高度 vs WebView 高度"
ui_tap_soft 返回
sleep 2
ui_tap_scroll 打开收件箱
sleep 3
ui_tap_scroll 列表
sleep 3
adb exec-out screencap -p > "$LIST_SHOT"
if ui_dump; then
  read -r wx wy ww wh < <(python3 - <<'PY'
import re
xml = open('/tmp/xpin-ui-round3.xml').read()
boxes = []
for m in re.finditer(r'<node [^>]*>', xml):
    tag = m.group(0)
    if 'android.webkit.WebView' in tag:
        b = re.search(r'bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', tag)
        if b:
            x1, y1, x2, y2 = map(int, b.groups())
            boxes.append((y1, x1, y1, x2 - x1, y2 - y1))
boxes.sort()
if len(boxes) < 2:
    print('0 0 0 0')
else:
    _, x, y, w, h = boxes[1]
    print(x, y, w, h)
PY
)
  echo "webviews=$(python3 -c "
import re
xml=open('/tmp/xpin-ui-round3.xml').read()
print(sum(1 for m in re.finditer(r'<node [^>]*>', xml) if 'android.webkit.WebView' in m.group(0)))
") card2=$wx,$wy ${ww}x${wh}"
  if [ "${ww:-0}" -gt 0 ] && [ "${wh:-0}" -gt 0 ]; then
    ink=$(node "$PHONE_DIR/scripts/png-ink-height.mjs" "$LIST_SHOT" "$wx" "$wy" "$ww" "$wh")
    echo "ink=$ink"
    if python3 - "$ink" <<'PY'
import json, sys
data = json.loads(sys.argv[1])
body = data['height']
ink = data['inkHeight']
if ink <= 0:
    print('no ink found in the card body')
    sys.exit(1)
diff = abs(body - ink) / ink
print(f'body={body} ink={ink} diff={diff:.2%}')
sys.exit(0 if diff < 0.20 else 1)
PY
    then
      ok "列表卡正文与卡片高度相差 < 20%"
    else
      bad "列表卡被撑高：$ink"
    fi
  else
    bad "列表模式没有找到 WebView"
  fi
else
  bad "uiautomator dump failed on the feed"
fi
ui_tap_soft 返回
sleep 2

log "6/9 N1 开录 ${RECORD_SECONDS}s → 停止 → 30 秒内传完尾段"
ui_tap_scroll 设置
sleep 2
ui_tap_switch || true
sleep 2
ui_tap_soft 返回
sleep 2
ui_tap_scroll 开始
sleep 3
info "录 ${RECORD_SECONDS} 秒"
sleep "$RECORD_SECONDS"
puts_before_stop=$(mock_count '"result":"PUT 200"')
ui_tap_scroll 停止
sleep 2
ui_tap_scroll 停止
sleep 2
drained=0
for _ in $(seq 1 30); do
  pending=$(queue_status pending 2>/dev/null || echo "?")
  puts_now=$(mock_count '"result":"PUT 200"')
  if [ "$pending" = "0" ] && [ "$puts_now" -gt "$puts_before_stop" ]; then
    drained=1
    break
  fi
  sleep 1
done
puts_after_stop=$(mock_count '"result":"PUT 200"')
echo "queue=$(queue_status done 2>/dev/null) done, pending=${pending:-?}, PUT $puts_before_stop → $puts_after_stop"
if [ "$drained" = "1" ]; then
  ok "停止后队列清空（pending=0，PUT 增加 $((${puts_after_stop:-0} - ${puts_before_stop:-0})) 次）"
else
  bad "停止 30 秒后仍有 pending=${pending:-?}（PUT ${puts_before_stop} → ${puts_after_stop}）"
fi
if ui_has_text "待上传 0 段"; then
  ok "首页显示待上传 0 段"
else
  info "首页文本树没刷到「待上传 0 段」，以 queue.db 为准"
fi
wavs_before_n2=$(wav_count)
echo "wavs before N2: $wavs_before_n2"

log "7/9 N2 电脑端删掉今天 → 退桌面再回 App → 3 分钟内本地 WAV 清空且无新 PUT"
today=$(adb shell date +%F | tr -d '\r')
deleted_at=$(( $(date +%s) * 1000 + 120000 ))
curl -s -X POST -H 'content-type: application/json' \
  -d "{\"day\":\"${today}\",\"deletedAt\":${deleted_at}}" \
  "http://127.0.0.1:${PORT}/_xpin/day-deleted" >/dev/null
puts_before_n2=$(mock_count '"result":"PUT 200"')
echo "day=$today deletedAt=$deleted_at"
adb shell input keyevent 3
sleep 4
adb shell am start -n com.xpin/.MainActivity >/dev/null
cleaned=0
for _ in $(seq 1 36); do
  sleep 5
  if [ "$(wav_count)" = "0" ]; then
    cleaned=1
    break
  fi
done
wavs_after_n2=$(wav_count)
puts_after_n2=$(mock_count '"result":"PUT 200"')
echo "wavs $wavs_before_n2 → $wavs_after_n2, PUT $puts_before_n2 → $puts_after_n2"
if [ "$cleaned" = "1" ]; then
  ok "回前台后本地 WAV 被核对清空"
else
  bad "3 分钟内本地 WAV 没有清空（还有 ${wavs_after_n2} 个）: $(tail -5 "$MOCK_LOG")"
fi
if [ "$puts_after_n2" = "$puts_before_n2" ]; then
  ok "没有把删掉的天重新上传"
else
  bad "删掉的天又被传了 $((${puts_after_n2:-0} - ${puts_before_n2:-0})) 次"
fi
if adb shell dumpsys activity services com.xpin 2>/dev/null | grep -q "RecorderService"; then
  bad "维护模式跑完没有停掉服务"
else
  ok "维护模式跑完自己停了"
fi

log "8/9 引导页机型预览截图（vivo / OPPO / 小米）"
ui_tap_scroll 保活引导
sleep 3
ui_scroll_top
ui_tap_scroll 预览其他机型
sleep 2
for entry in "vivo:/tmp/xpin-guide-vivo.png" "OPPO:/tmp/xpin-guide-oppo.png" "小米:/tmp/xpin-guide-xiaomi.png"; do
  label="${entry%%:*}"
  shot="${entry##*:}"
  ui_scroll_top
  if ui_tap_scroll "$label"; then
    sleep 2
    ui_scroll_top
    adb exec-out screencap -p > "$shot"
    if ui_has_text "当前识别"; then
      ok "引导页切到 ${label}，截图 $shot"
    else
      bad "引导页切到 ${label} 后没看到「当前识别」"
    fi
  else
    bad "选择器里找不到 ${label}"
  fi
done

log "9/9 summary"
echo "mock tail:"
tail -6 "$MOCK_LOG"
if [ "$fail" -eq 0 ]; then echo "SMOKE ROUND3: PASS"; else echo "SMOKE ROUND3: FAIL"; fi
exit "$fail"
