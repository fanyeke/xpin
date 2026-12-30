#!/usr/bin/env bash
# Emulator smoke test for the v0.1.9 keep-alive work (issue #11). NOT run by CI.
#
# Covers: brand detection on the emulator (Google/Generic -> the fallback Pixel guide), the guide
# screen, the "预览其他机型" selector rendering the vivo / OPPO / 小米 guides (issue #27), "立即自查"
# writing a selfcheck result and POSTing it to /v1/health, and an app killed with `am force-stop`
# being reported as a type=killed health event with reason=app-killed on the next start.
#
# Environment overrides: XPIN_MOCK_PORT (8791), XPIN_SMOKE_EMU_PORT (5558),
# XPIN_SMOKE_KEEP_EMULATOR (1 keeps the AVD), XPIN_MOCK_TOKEN (token the mock hands out).
set -uo pipefail

PHONE_DIR="$(cd "$(dirname "$0")/.." && pwd)"
export JAVA_HOME="${JAVA_HOME:-/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home}"
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"

# 8791 by default: the v0.1.5 inbox line (PR #21) runs its own mock on 8790 at the same time.
PORT="${XPIN_MOCK_PORT:-8791}"
EMU_PORT="${XPIN_SMOKE_EMU_PORT:-5558}"
export ANDROID_SERIAL="emulator-${EMU_PORT}"
MOCK_DIR="/tmp/xpin-mock-keepalive"
MOCK_LOG="/tmp/xpin-mock-keepalive.log"
METRO_LOG="/tmp/xpin-metro-keepalive.log"
GUIDE_SCREENSHOT="/tmp/xpin-keepalive.png"
STATUS_SCREENSHOT="/tmp/xpin-keepalive-status.png"
KILLED_SCREENSHOT="/tmp/xpin-keepalive-killed.png"
UI_XML="/tmp/xpin-ui-keepalive.xml"
TOKEN="${XPIN_MOCK_TOKEN:-keepalive-token}"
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
  kill_pid_file /tmp/xpin-mock-keepalive.pid
  kill_pid_file /tmp/xpin-metro-keepalive.pid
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
xml = open('/tmp/xpin-ui-keepalive.xml').read()
pick = None
for m in re.finditer(r'<node [^>]*>', xml):
    tag = m.group(0)
    def attr(name):
        mm = re.search(rf'{name}="([^"]*)"', tag)
        return mm.group(1) if mm else ''
    text, cls, bounds = attr('text'), attr('class'), attr('bounds')
    if needle.startswith('class:'):
        if cls.endswith(needle.split(':', 1)[1]):
            pick = bounds
            break
    elif text == needle:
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

# Fabric's text tree lags, so every tap retries until the label shows up.
ui_tap_text() {
  local label="$1" tries="${2:-8}"
  for _ in $(seq 1 "$tries"); do
    if ui_dump && ui_tap_python "$label"; then
      return 0
    fi
    sleep 1
  done
  bad "ui element not found: $label"
  return 1
}

# Scrolling to find a label on long screens (the guide is a ScrollView; uiautomator only sees
# what is on screen right now).
ui_find_text() {
  local label="$1" tries="${2:-6}"
  for _ in $(seq 1 "$tries"); do
    if ui_has_text "$label"; then
      return 0
    fi
    adb shell input swipe 540 1700 540 700 300
    sleep 1
  done
  return 1
}

# Tap something that may be below the fold: scroll back to the top, search downwards, then tap.
ui_tap_scroll() {
  local label="$1"
  ui_scroll_top
  if ui_find_text "$label" 8; then
    ui_tap_python "$label"
    return $?
  fi
  bad "ui element not found (even after scrolling): $label"
  return 1
}

ui_scroll_top() {
  for _ in 1 2 3; do
    adb shell input swipe 540 700 540 1900 200
    sleep 1
  done
}

ui_has_text() {
  ui_dump || return 1
  python3 - "$1" <<'PY'
import re, sys
needle = sys.argv[1]
xml = open('/tmp/xpin-ui-keepalive.xml').read()
sys.exit(0 if needle in xml else 1)
PY
}

# Metro's first bundle after --reset-cache is slower than a fixed sleep, so wait for a label.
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

dump_react_errors() {
  adb logcat -d -s ReactNativeJS:* AndroidRuntime:E 2>/dev/null | tail -15
}

ui_tap_edittext() {
  ui_dump || { bad "uiautomator dump failed before EditText $1"; return 1; }
  local coords
  coords=$(python3 - "$1" <<'PY'
import re, sys
index = int(sys.argv[1])
xml = open('/tmp/xpin-ui-keepalive.xml').read()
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
  echo "tap EditText #$1 at $coords"
  adb shell input tap $coords
}

# Focus a field, wipe whatever is in it (the emulator IME can double-type into a controlled
# TextInput), then type the value.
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
  hide_keyboard
}

# BACK only while the IME is up: with no keyboard showing it would leave the screen instead.
hide_keyboard() {
  for _ in 1 2 3; do
    if adb shell dumpsys input_method 2>/dev/null | grep -q "mInputShown=true"; then
      adb shell input keyevent 4
      sleep 1
    else
      return 0
    fi
  done
  return 0
}

short_texts() {
  edittext_values
}

edittext_values() {
  ui_dump || return 0
  python3 - <<'PY'
import re
xml = open('/tmp/xpin-ui-keepalive.xml', encoding='utf-8', errors='replace').read()
print([text for text in re.findall(r'text="([^"]*)"', xml) if text])
PY
}

new_pair_code() {
  curl -s -X POST "http://127.0.0.1:${PORT}/_xpin/new-code" | python3 -c 'import sys,json; print(json.load(sys.stdin)["code"])'
}

app_prefs() {
  adb shell run-as com.xpin cat shared_prefs/xpin_recorder.xml 2>/dev/null | tr -d '\r'
}

mock_count() {
  local pattern="$1"
  grep -ac "$pattern" "$MOCK_LOG" 2>/dev/null || true
}

health_events() {
  curl -s "http://127.0.0.1:${PORT}/__health" | python3 -c 'import sys,json; print(json.load(sys.stdin)["count"])'
}

health_event_field() {
  local index="$1" field="$2"
  curl -s "http://127.0.0.1:${PORT}/__health" \
    | python3 -c "import sys,json; e=json.load(sys.stdin)['events']; print(e[int(sys.argv[1])].get(sys.argv[2],''))" "$index" "$field"
}

wait_for_health() {
  local pattern="$1" tries="${2:-20}"
  for _ in $(seq 1 "$tries"); do
    if curl -s "http://127.0.0.1:${PORT}/__health" | grep -q "$pattern"; then
      return 0
    fi
    sleep 1
  done
  return 1
}

log "1/8 emulator"
if ! adb devices | grep -q "^emulator-${EMU_PORT}"; then
  # -port so a parallel writer's emulator on 5554 cannot become the adb target.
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
echo "manufacturer=$(adb shell getprop ro.product.manufacturer | tr -d '\r') brand=$(adb shell getprop ro.product.brand | tr -d '\r')"

log "2/8 build APK"
(cd "$PHONE_DIR/android" && ./gradlew -q :app:assembleDebug) || bad "assembleDebug failed"
APK="$PHONE_DIR/android/app/build/outputs/apk/debug/app-debug.apk"
echo "apk=$(ls -lh "$APK" | awk '{print $5}')"

log "3/8 mock server (token enforced) + Metro"
adb shell am force-stop com.xpin >/dev/null 2>&1 || true
kill_pid_file /tmp/xpin-mock-keepalive.pid
kill_pid_file /tmp/xpin-metro-keepalive.pid
sleep 1
rm -rf "$MOCK_DIR" && mkdir -p "$MOCK_DIR"
(XPIN_MOCK_PORT="$PORT" XPIN_MOCK_DIR="$MOCK_DIR" XPIN_MOCK_TOKEN="$TOKEN" \
  nohup node "$PHONE_DIR/scripts/mock-server.mjs" > "$MOCK_LOG" 2>&1 & echo $! > /tmp/xpin-mock-keepalive.pid)
for _ in $(seq 1 20); do
  grep -aq "mock server listening" "$MOCK_LOG" && break
  sleep 0.5
done
grep -aq "mock server listening" "$MOCK_LOG" \
  && ok "mock: $(head -1 "$MOCK_LOG")" \
  || bad "mock server did not start: $(head -1 "$MOCK_LOG")"
(cd "$PHONE_DIR" && nohup npx react-native start --port 8081 --reset-cache > "$METRO_LOG" 2>&1 & echo $! > /tmp/xpin-metro-keepalive.pid)
for _ in $(seq 1 60); do
  [ "$(curl -s -m 1 http://127.0.0.1:8081/status 2>/dev/null)" = "packager-status:running" ] && break
  sleep 1
done
adb reverse tcp:8081 tcp:8081 >/dev/null
echo "metro=$(curl -s -m 1 http://127.0.0.1:8081/status)"

log "4/8 install, permissions, pairing"
adb install -r "$APK" 2>&1 | tail -1
adb shell pm clear com.xpin >/dev/null
adb shell pm grant com.xpin android.permission.RECORD_AUDIO
adb shell pm grant com.xpin android.permission.POST_NOTIFICATIONS
adb shell cmd deviceidle whitelist +com.xpin >/dev/null 2>&1 || true
adb shell am start -n com.xpin/.MainActivity >/dev/null
# The gate label has to sit above the fold: "设置" and "保活引导" are pushed below it by the
# self-check card, so uiautomator never sees them before a scroll and waiting on them can only
# time out. "录音" is at the top, and a cold Metro bundle after --reset-cache takes minutes.
if wait_for_text 录音 300; then
  ok "首页已渲染"
else
  bad "首页没有渲染出来"
  dump_react_errors
fi
ui_tap_scroll 设置
sleep 2
ui_tap_scroll 配对
sleep 2
pair_code=$(new_pair_code)
type_into_edittext 0 "$SERVER_URL"
type_into_edittext 1 "$pair_code"
echo "pairing form: $(edittext_values)"
pairs_before=$(mock_count '"result":"PAIR 200"')
ui_tap_scroll 开始配对
for _ in $(seq 1 15); do
  [ "$(mock_count '"result":"PAIR 200"')" -gt "$pairs_before" ] && break
  sleep 1
done
if [ "$(mock_count '"result":"PAIR 200"')" -gt "$pairs_before" ]; then
  ok "配对成功，健康上报带得上 token"
else
  bad "配对没有到达 mock: $(tail -3 "$MOCK_LOG")"
  echo "pairing screen after attempt: $(edittext_values)"
fi
sleep 2

log "5/8 brand detection and the guide screen"
ui_tap_scroll 保活引导
sleep 2
ui_dump || bad "uiautomator dump failed on the guide screen"
ui_scroll_top
for label in 自启动 电池 后台锁定 去应用详情; do
  if ui_find_text "$label"; then
    ok "引导页出现「${label}」"
  else
    bad "引导页缺少「${label}」"
  fi
  ui_scroll_top
done
adb exec-out screencap -p > "$GUIDE_SCREENSHOT"
echo "screenshot=$GUIDE_SCREENSHOT"

# 机型兼容实证（#27）：模拟器只认得出 Google，非 Pixel 品牌靠引导页的「预览其他机型」选出来。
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
    bad "机型选择器里找不到 ${label}"
  fi
done
ui_scroll_top

log "6/8 立即自查 → selfcheck 写入本地并 POST /v1/health"
ui_tap_text 返回
sleep 2
ui_tap_scroll 立即自查
sleep 3
echo "home after self-check: $(short_texts)"
if wait_for_health '"type":"selfcheck"' 20; then
  ok "mock 收到 selfcheck 事件：$(curl -s "http://127.0.0.1:${PORT}/__health" | head -c 300)"
else
  bad "mock 没收到 selfcheck 事件：$(tail -5 "$MOCK_LOG")"
fi
if app_prefs | grep -q 'name="selfcheck_latest">1'; then
  ok "selfcheck_latest 已落盘：$(app_prefs | grep -o 'name="selfcheck_latest">[^<]*')"
else
  bad "本地没有 selfcheck_latest：$(app_prefs | grep selfcheck | head -2)"
  dump_react_errors
fi
sleep 2
adb exec-out screencap -p > "$STATUS_SCREENSHOT"
echo "screenshot=$STATUS_SCREENSHOT"
if ui_has_text "上次自查"; then
  ok "状态页显示自查摘要"
else
  info "uiautomator 文本树未刷新，摘要以截图和 prefs 为准"
fi

log "7/8 force-stop while recording → killed 事件"
ui_tap_scroll 开始
sleep 5
echo "prefs before kill: $(app_prefs | grep -o 'name="session_open">[^<]*')"
adb shell am force-stop com.xpin
sleep 2
adb shell am start -n com.xpin/.MainActivity >/dev/null
if wait_for_text 开始 90; then
  ok "杀进程后重新打开，首页恢复"
else
  bad "杀进程后首页没有渲染出来"
  dump_react_errors
fi
ui_tap_scroll 开始
if wait_for_health '"type":"killed"' 25; then
  ok "mock 收到 killed 事件"
else
  bad "mock 没收到 killed 事件：$(tail -5 "$MOCK_LOG")"
fi
echo "last event: $(curl -s "http://127.0.0.1:${PORT}/__health" | python3 -c 'import sys,json;print(json.dumps(json.load(sys.stdin)["events"][-1],ensure_ascii=False))')"
reason=$(curl -s "http://127.0.0.1:${PORT}/__health" | python3 -c 'import sys,json;print(json.load(sys.stdin)["events"][-1].get("gap",""))')
if echo "$reason" | grep -q 'app-killed'; then
  ok "killed 事件带 gap=app-killed"
else
  bad "killed 事件没有 app-killed 缺口: $reason"
fi
if app_prefs | grep -q 'app-killed'; then
  ok "GapLog 记下了 app-killed 缺口"
else
  bad "GapLog 里没有 app-killed: $(app_prefs | grep gap_log | head -1)"
fi
adb exec-out screencap -p > "$KILLED_SCREENSHOT"
echo "screenshot=$KILLED_SCREENSHOT"

log "8/8 stop recording"
ui_tap_scroll 停止
sleep 2
ui_tap_scroll 停止
sleep 3

log "summary"
echo "mock health log:"
grep -a 'HEALTH' "$MOCK_LOG" | tail -8
echo "health events:"
curl -s "http://127.0.0.1:${PORT}/__health"
echo
if [ "$fail" -eq 0 ]; then echo "SMOKE KEEPALIVE: PASS"; else echo "SMOKE KEEPALIVE: FAIL"; fi
exit "$fail"
