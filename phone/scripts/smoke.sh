#!/usr/bin/env bash
# Emulator smoke test for the v0.1.1 phone recorder. Not run by CI.
#
# It boots the `xpin-api36` AVD when needed, builds a debug APK with 20 s segments
# (-PxpinSegmentDurationMs), starts a local mock receiver, installs the app, drives the UI through
# uiautomator, asserts notification/segment/upload behaviour and finally stops everything.
#
# Status assertions use the system notification text (`dumpsys notification --noredact`) because
# uiautomator's accessibility tree can lag behind Fabric text updates on this emulator; the
# screenshot path printed at the end is the visual proof of the status page values.
#
# Environment overrides:
#   XPIN_MOCK_PORT (8790), XPIN_SMOKE_SEGMENT_MS (20000), XPIN_SMOKE_KEEP_EMULATOR (1 keeps AVD)
set -uo pipefail

PHONE_DIR="$(cd "$(dirname "$0")/.." && pwd)"
export JAVA_HOME="${JAVA_HOME:-/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home}"
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"

PORT="${XPIN_MOCK_PORT:-8790}"
SEGMENT_MS="${XPIN_SMOKE_SEGMENT_MS:-20000}"
SEGMENT_SEC=$((SEGMENT_MS / 1000))
MOCK_DIR="/tmp/xpin-mock"
MOCK_LOG="/tmp/xpin-mock.log"
METRO_LOG="/tmp/xpin-metro.log"
SCREENSHOT="/tmp/xpin-recorder.png"
UI_XML="/tmp/xpin-ui.xml"
TOKEN="smoke-token"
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
  kill_pid_file /tmp/xpin-mock.pid
  kill_pid_file /tmp/xpin-metro.pid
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

# ui_tap_text <text>: tap the clickable node whose text matches, else any node containing it.
ui_tap_text() {
  ui_dump || { bad "uiautomator dump failed before tapping '$1'"; return 1; }
  local coords
  coords=$(python3 - "$1" <<'PY'
import re, sys
pattern = sys.argv[1]
xml = open('/tmp/xpin-ui.xml').read()
nodes = []
for m in re.finditer(r'<node [^>]*>', xml):
    tag = m.group(0)
    def attr(name):
        mm = re.search(rf'{name}="([^"]*)"', tag)
        return mm.group(1) if mm else ''
    nodes.append((attr('text') or attr('content-desc'), attr('clickable'), attr('bounds')))
pick = None
for text, click, bounds in nodes:
    if text == pattern and click == 'true':
        pick = bounds
        break
if pick is None:
    for text, click, bounds in nodes:
        if pattern in text and click == 'true':
            pick = bounds
            break
if pick is None:
    for text, click, bounds in nodes:
        if pattern in text:
            pick = bounds
            break
if pick is None:
    sys.exit(1)
x1, y1, x2, y2 = map(int, re.findall(r'\d+', pick))
print((x1 + x2) // 2, (y1 + y2) // 2)
PY
) || { bad "ui element not found: $1"; return 1; }
  echo "tap '$1' at $coords"
  adb shell input tap $coords
}

# ui_tap_edittext <index>: tap the nth EditText on screen (0 = server url, 1 = token).
ui_tap_edittext() {
  ui_dump || { bad "uiautomator dump failed before tapping EditText $1"; return 1; }
  local coords
  coords=$(python3 - "$1" <<'PY'
import re, sys
index = int(sys.argv[1])
xml = open('/tmp/xpin-ui.xml').read()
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

ui_status_text() {
  ui_dump || return 1
  python3 - <<'PY'
import re
xml = open('/tmp/xpin-ui.xml').read()
for m in re.finditer(r'<node [^>]*>', xml):
    tag = m.group(0)
    text = re.search(r'text="([^"]*)"', tag)
    text = text.group(1) if text else ''
    if text in ('未录音', '录音中', '已暂停', '来电暂停', '已停止'):
        print(text)
        break
PY
}

notification_title_count() {
  adb shell dumpsys notification --noredact 2>/dev/null \
    | grep -c "android.title=String ($1)"
}

app_notification_records() {
  adb shell dumpsys notification --noredact 2>/dev/null | grep -c "pkg=com.xpin"
}

foreground_service_count() {
  adb shell dumpsys activity services com.xpin 2>/dev/null | grep -c "isForeground=true"
}

notification_text() {
  adb shell dumpsys notification --noredact 2>/dev/null \
    | grep -E "android.text=String \(已录" | head -1 | sed -E 's/.*android.text=String \((.*)\).*/\1/'
}

wait_for_notification_title() {
  local title="$1" tries="${2:-15}"
  for _ in $(seq 1 "$tries"); do
    if [ "$(notification_title_count "$title")" -ge 1 ]; then
      return 0
    fi
    sleep 1
  done
  return 1
}

mock_put_count() {
  grep -ac '"result":"PUT 200"' "$MOCK_LOG" 2>/dev/null || true
}

last_put() {
  grep -a '"result":"PUT 200"' "$MOCK_LOG" | tail -1
}

segment_file_count() {
  adb shell run-as com.xpin ls files/segments 2>/dev/null | tr -d '\r' | grep -c '\.wav$' || true
}

app_prefs() {
  adb shell run-as com.xpin cat shared_prefs/xpin_recorder.xml 2>/dev/null | tr -d '\r'
}

log "1/9 emulator"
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
echo "boot_completed=$(adb shell getprop sys.boot_completed | tr -d '\r') sdk=$(adb shell getprop ro.build.version.sdk | tr -d '\r')"

log "2/9 build smoke APK with ${SEGMENT_MS}ms segments"
(cd "$PHONE_DIR/android" && ./gradlew -q :app:assembleDebug -PxpinSegmentDurationMs="$SEGMENT_MS") \
  || bad "assembleDebug failed"
APK="$PHONE_DIR/android/app/build/outputs/apk/debug/app-debug.apk"
echo "apk=$(ls -lh "$APK" | awk '{print $5}') $APK"

log "3/9 mock server + Metro"
adb shell am force-stop com.xpin >/dev/null 2>&1 || true
kill_pid_file /tmp/xpin-mock.pid
kill_pid_file /tmp/xpin-metro.pid
sleep 1
rm -rf "$MOCK_DIR" && mkdir -p "$MOCK_DIR"
(XPIN_MOCK_PERMISSIVE=1 nohup node "$PHONE_DIR/scripts/mock-server.mjs" > "$MOCK_LOG" 2>&1 & echo $! > /tmp/xpin-mock.pid)
for _ in $(seq 1 20); do
  grep -aq "mock server listening" "$MOCK_LOG" && break
  sleep 0.5
done
if grep -aq "mock server listening" "$MOCK_LOG"; then
  ok "mock: $(head -1 "$MOCK_LOG")"
else
  bad "mock server did not start: $(head -1 "$MOCK_LOG")"
fi
(cd "$PHONE_DIR" && nohup npx react-native start --port 8081 --reset-cache > "$METRO_LOG" 2>&1 & echo $! > /tmp/xpin-metro.pid)
for _ in $(seq 1 60); do
  [ "$(curl -s -m 1 http://127.0.0.1:8081/status 2>/dev/null)" = "packager-status:running" ] && break
  sleep 1
done
adb reverse tcp:8081 tcp:8081 >/dev/null
echo "metro=$(curl -s -m 1 http://127.0.0.1:8081/status)"

log "4/9 install + permissions"
adb install -r "$APK" 2>&1 | tail -1
adb shell pm clear com.xpin >/dev/null
adb shell pm grant com.xpin android.permission.RECORD_AUDIO
adb shell pm grant com.xpin android.permission.POST_NOTIFICATIONS
adb shell cmd deviceidle whitelist +com.xpin >/dev/null 2>&1 || true
adb shell am start -n com.xpin/.MainActivity >/dev/null
sleep 8
echo "initial status label: $(ui_status_text)"

log "5/9 settings: server + token through the RN settings screen"
ui_tap_text 设置
sleep 2
ui_tap_edittext 0
sleep 1
adb shell input text "$SERVER_URL"
sleep 1
ui_tap_edittext 1
sleep 1
adb shell input text "$TOKEN"
sleep 1
adb shell input keyevent 4 # close the soft keyboard
sleep 1
ui_tap_text 保存
sleep 2
for _ in $(seq 1 10); do
  app_prefs | grep -q ">${SERVER_URL}<" && break
  sleep 1
done
if app_prefs | grep -q ">${SERVER_URL}<"; then
  ok "settings saved: server_url=$SERVER_URL token=$(app_prefs | grep -c '>smoke-token<') 项"
else
  bad "settings were not persisted"
fi
ui_tap_text 返回
sleep 2

log "6/9 start recording, wait $((SEGMENT_SEC * 3 + 15))s for segments to close and upload"
ui_tap_text 开始
sleep 2
wait_for_notification_title 录音中 15 && ok "通知标题 录音中" || bad "通知标题不是 录音中"
info "状态页文案（uiautomator）: $(ui_status_text)"
adb shell dumpsys notification --noredact | grep -a "pkg=com.xpin" -A 30 \
  | grep -E "android.title=String|android.text=String|\[0\] \"停止\"" | head -4
sleep $((SEGMENT_SEC * 3 + 15))
puts=$(mock_put_count)
if [ "$puts" -ge 2 ]; then ok "mock 收到 $puts 次 PUT 200"; else bad "mock PUT 次数不足: $puts"; fi
echo "--- segments on device ---"
adb shell run-as com.xpin ls -l files/segments | tr -d '\r' | sed 's/^/  /'
echo "--- last PUT received by mock ---"
last_put | cut -c1-400
echo "--- notification text ---"
notification_text
if last_put | grep -q '"x-xpin-format":"wav"' \
  && last_put | grep -q '"x-xpin-sample-rate":"16000"' \
  && last_put | grep -q '"x-xpin-trigger":"continuous"' \
  && last_put | grep -q '"content-type":"audio/wav"' \
  && last_put | grep -q '"authorization":"Bearer <redacted>"' \
  && last_put | grep -q '"x-xpin-device-id"' \
  && last_put | grep -q '"x-xpin-started-at"' \
  && last_put | grep -q '"x-xpin-duration-ms"' \
  && last_put | grep -q '"x-xpin-interruption-before"'; then
  ok "上传头齐全（wav / 16000 / continuous / 音频类型 / Bearer / device / started-at / duration / interruption）"
else
  bad "上传头缺字段"
fi
adb exec-out screencap -p > "$SCREENSHOT"
echo "screenshot=$SCREENSHOT"

log "7/9 incoming call: auto pause (来电暂停) then auto resume with interruption-before=call"
adb emu gsm call 555 >/dev/null
if wait_for_notification_title 来电暂停 12; then ok "来电时通知标题 来电暂停"; else bad "来电未暂停（通知标题不是 来电暂停）"; fi
adb exec-out screencap -p > /tmp/xpin-recorder-call.png
info "来电暂停截图: /tmp/xpin-recorder-call.png"
sleep 2
adb emu gsm cancel 555 >/dev/null
if wait_for_notification_title 录音中 20; then ok "挂断后自动恢复 录音中"; else bad "挂断后未自动恢复"; fi
sleep $((SEGMENT_SEC + 8))
call_line=$(last_put)
if echo "$call_line" | grep -q '"x-xpin-interruption-before":"call"'; then
  ok "恢复后的分段带 interruption-before=call"
else
  bad "没有看到 interruption-before=call 的分段: $(echo "$call_line" | cut -c1-200)"
fi
echo "$call_line" | python3 -c "import sys,json; d=json.loads(sys.stdin.read()); h=d['headers']; print('call segment:', d['segmentId'], d['bytes'], 'gap='+h.get('x-xpin-prev-gap-ms','-'), 'interrupt='+h.get('x-xpin-interruption-before','-'))"

log "8/9 pause: notification 已暂停 and no new segments for 21s"
ui_tap_text 暂停
sleep 2
if wait_for_notification_title 已暂停 10; then ok "暂停后通知标题 已暂停"; else bad "暂停后通知标题不是 已暂停"; fi
for _ in $(seq 1 15); do
  notification_text | grep -q '待上传 0 段' && break
  sleep 1
done
puts_before=$(mock_put_count)
files_before=$(segment_file_count)
echo "before_pause_wait puts=$puts_before wav_files=$files_before"
sleep 21
puts_after=$(mock_put_count)
files_after=$(segment_file_count)
echo "after_pause_wait  puts=$puts_after wav_files=$files_after"
if [ "$puts_before" = "$puts_after" ] && [ "$files_before" = "$files_after" ]; then
  ok "暂停 21 秒内没有新分段、没有新上传"
else
  bad "暂停期间仍有新分段或上传"
fi
ui_tap_text 恢复
sleep 2
wait_for_notification_title 录音中 10 && ok "恢复后通知标题 录音中" || bad "恢复后通知标题不是 录音中"
sleep $((SEGMENT_SEC + 8))
resume_line=$(last_put)
if echo "$resume_line" | grep -q '"x-xpin-interruption-before":"pause"'; then
  ok "恢复后的分段带 interruption-before=pause"
else
  bad "没有看到 interruption-before=pause 的分段"
fi
echo "$resume_line" | python3 -c "import sys,json; d=json.loads(sys.stdin.read()); h=d['headers']; print('pause segment:', d['segmentId'], d['bytes'], 'gap='+h.get('x-xpin-prev-gap-ms','-'), 'interrupt='+h.get('x-xpin-interruption-before','-'))"

log "9/9 stop (second confirmation), notification removed, screenshot"
ui_tap_text 停止
sleep 2
ui_tap_text 停止 # confirm button inside the alert
sleep 3
if [ "$(app_notification_records)" -eq 0 ]; then ok "停止后通知已移除"; else bad "停止后仍有 com.xpin 通知"; fi
if [ "$(foreground_service_count)" -eq 0 ]; then ok "停止后前台服务已结束"; else bad "停止后前台服务仍在运行"; fi
info "状态页文案（uiautomator，可能滞后）: $(ui_status_text)"
adb exec-out screencap -p > "$SCREENSHOT"
echo "screenshot=$SCREENSHOT"

log "summary"
echo "mock PUT 200 count: $(mock_put_count)"
echo "segments on device:"
adb shell run-as com.xpin ls files/segments | tr -d '\r' | sed 's/^/  /'
echo "--- mock server log (headers redacted) ---"
cat "$MOCK_LOG"
if [ "$fail" -eq 0 ]; then echo "SMOKE: PASS"; else echo "SMOKE: FAIL"; fi
exit "$fail"
