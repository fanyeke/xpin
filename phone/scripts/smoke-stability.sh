#!/usr/bin/env bash
# Emulator smoke test for the v0.1.2 stability work. Not run by CI.
#
# Covers: pairing (wrong code, right code, token stored encrypted), token required for uploads,
# VAD gating on emulator silence, offline queueing and upload after the network returns.
#
# Environment overrides: XPIN_MOCK_PORT (8790), XPIN_SMOKE_SEGMENT_MS (20000),
# XPIN_SMOKE_KEEP_EMULATOR (1 keeps the AVD), XPIN_MOCK_TOKEN (token the mock hands out).
set -uo pipefail

PHONE_DIR="$(cd "$(dirname "$0")/.." && pwd)"
export JAVA_HOME="${JAVA_HOME:-/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home}"
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"

PORT="${XPIN_MOCK_PORT:-8790}"
SEGMENT_MS="${XPIN_SMOKE_SEGMENT_MS:-20000}"
SEGMENT_SEC=$((SEGMENT_MS / 1000))
MOCK_DIR="/tmp/xpin-mock-stability"
MOCK_LOG="/tmp/xpin-mock-stability.log"
METRO_LOG="/tmp/xpin-metro-stability.log"
PAIR_SCREENSHOT="/tmp/xpin-pairing.png"
STATUS_SCREENSHOT="/tmp/xpin-stability.png"
UI_XML="/tmp/xpin-ui-stability.xml"
TOKEN="${XPIN_MOCK_TOKEN:-stability-token}"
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
  kill_pid_file /tmp/xpin-mock-stability.pid
  kill_pid_file /tmp/xpin-metro-stability.pid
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

# ui_tap_node <python expression returning bounds>: shared tap helper for text/class lookups.
ui_tap_python() {
  local coords
  coords=$(python3 - "$1" <<'PY'
import re, sys
needle = sys.argv[1]
xml = open('/tmp/xpin-ui-stability.xml').read()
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

ui_tap_text() {
  ui_dump || { bad "uiautomator dump failed before tapping '$1'"; return 1; }
  if ! ui_tap_python "$1"; then
    bad "ui element not found: $1"
    return 1
  fi
}

# The RN Switch renders as android.widget.Switch; tap the middle of the widget.
ui_tap_switch() {
  ui_dump || { bad "uiautomator dump failed before tapping the switch"; return 1; }
  if ! ui_tap_python 'class:Switch'; then
    bad "switch not found"
    return 1
  fi
}

ui_tap_edittext() {
  ui_dump || { bad "uiautomator dump failed before tapping EditText $1"; return 1; }
  local coords
  coords=$(python3 - "$1" <<'PY'
import re, sys
index = int(sys.argv[1])
xml = open('/tmp/xpin-ui-stability.xml').read()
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

type_into_edittext() {
  local index="$1" value="$2"
  ui_tap_edittext "$index" || return 1
  sleep 1
  adb shell input text "$value"
  sleep 1
  adb shell input keyevent 4
  sleep 1
}

notification_title_count() {
  adb shell dumpsys notification --noredact 2>/dev/null | grep -c "android.title=String ($1)"
}

notification_text() {
  adb shell dumpsys notification --noredact 2>/dev/null \
    | grep -E "android.text=String \(已录" | head -1 | sed -E 's/.*android.text=String \((.*)\).*/\1/'
}

pending_from_notification() {
  notification_text | sed -E 's/.*待上传 ([0-9]+) 段.*/\1/'
}

wait_for_notification_title() {
  local title="$1" tries="${2:-15}"
  for _ in $(seq 1 "$tries"); do
    [ "$(notification_title_count "$title")" -ge 1 ] && return 0
    sleep 1
  done
  return 1
}

mock_put_count() {
  grep -ac '"result":"PUT 200"' "$MOCK_LOG" 2>/dev/null || true
}

mock_put_401_count() {
  grep -ac '"result":"PUT 401"' "$MOCK_LOG" 2>/dev/null || true
}

app_prefs() {
  adb shell run-as com.xpin cat shared_prefs/xpin_recorder.xml 2>/dev/null | tr -d '\r'
}

wav_count() {
  adb shell run-as com.xpin ls files/segments 2>/dev/null | tr -d '\r' | grep -c '\.wav$' || true
}

new_pair_code() {
  curl -s -X POST "http://127.0.0.1:${PORT}/_xpin/new-code" | python3 -c 'import sys,json; print(json.load(sys.stdin)["code"])'
}

set_offline() {
  local want="$1"
  if [ "$want" = "1" ]; then
    adb shell cmd connectivity airplane-mode enable >/dev/null 2>&1
  else
    adb shell cmd connectivity airplane-mode disable >/dev/null 2>&1
  fi
  for _ in $(seq 1 20); do
    if adb shell "ping -c 1 -W 2 10.0.2.2" >/dev/null 2>&1; then
      [ "$want" = "0" ] && return 0
    else
      [ "$want" = "1" ] && return 0
    fi
    sleep 1
  done
  return 1
}

log "1/8 emulator"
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

log "2/8 build APK with ${SEGMENT_MS}ms segments"
(cd "$PHONE_DIR/android" && ./gradlew -q :app:assembleDebug -PxpinSegmentDurationMs="$SEGMENT_MS") \
  || bad "assembleDebug failed"
APK="$PHONE_DIR/android/app/build/outputs/apk/debug/app-debug.apk"
echo "apk=$(ls -lh "$APK" | awk '{print $5}')"

log "3/8 mock server (token enforced) + Metro"
adb shell am force-stop com.xpin >/dev/null 2>&1 || true
kill_pid_file /tmp/xpin-mock-stability.pid
kill_pid_file /tmp/xpin-metro-stability.pid
sleep 1
rm -rf "$MOCK_DIR" && mkdir -p "$MOCK_DIR"
(XPIN_MOCK_PORT="$PORT" XPIN_MOCK_DIR="$MOCK_DIR" XPIN_MOCK_TOKEN="$TOKEN" \
  nohup node "$PHONE_DIR/scripts/mock-server.mjs" > "$MOCK_LOG" 2>&1 & echo $! > /tmp/xpin-mock-stability.pid)
for _ in $(seq 1 20); do
  grep -aq "mock server listening" "$MOCK_LOG" && break
  sleep 0.5
done
grep -aq "mock server listening" "$MOCK_LOG" \
  && ok "mock: $(head -1 "$MOCK_LOG") $(sed -n 2p "$MOCK_LOG")" \
  || bad "mock server did not start: $(head -1 "$MOCK_LOG")"
(cd "$PHONE_DIR" && nohup npx react-native start --port 8081 --reset-cache > "$METRO_LOG" 2>&1 & echo $! > /tmp/xpin-metro-stability.pid)
for _ in $(seq 1 60); do
  [ "$(curl -s -m 1 http://127.0.0.1:8081/status 2>/dev/null)" = "packager-status:running" ] && break
  sleep 1
done
adb reverse tcp:8081 tcp:8081 >/dev/null
echo "metro=$(curl -s -m 1 http://127.0.0.1:8081/status)"

log "4/8 mock contract: wrong code 401, right code 200, PUT without token 401"
wrong_code=$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' \
  -d '{"code":"000000"}' "http://127.0.0.1:${PORT}/v1/pair")
[ "$wrong_code" = "401" ] && ok "错误配对码 → 401" || bad "错误配对码返回 $wrong_code"
probe_code=$(new_pair_code)
probe=$(curl -s -X POST -H 'content-type: application/json' -d "{\"code\":\"${probe_code}\"}" "http://127.0.0.1:${PORT}/v1/pair")
if echo "$probe" | grep -q "\"token\":\"${TOKEN}\""; then
  ok "正确配对码 → 200 且拿到 token（serverVersion=$(echo "$probe" | python3 -c 'import sys,json;print(json.load(sys.stdin)["serverVersion"])')）"
else
  bad "正确配对码没有拿到 token: $probe"
fi
printf 'probe' > /tmp/xpin-probe.wav
no_token=$(curl -s -o /dev/null -w '%{http_code}' -X PUT --data-binary @/tmp/xpin-probe.wav \
  "http://127.0.0.1:${PORT}/v1/segments/probe-segment")
[ "$no_token" = "401" ] && ok "PUT 不带 token → 401" || bad "PUT 不带 token 返回 $no_token"

log "5/8 install, permissions, pairing through the RN pairing screen"
adb install -r "$APK" 2>&1 | tail -1
adb shell pm clear com.xpin >/dev/null
adb shell pm grant com.xpin android.permission.RECORD_AUDIO
adb shell pm grant com.xpin android.permission.POST_NOTIFICATIONS
adb shell cmd deviceidle whitelist +com.xpin >/dev/null 2>&1 || true
adb shell am start -n com.xpin/.MainActivity >/dev/null
sleep 8
ui_tap_text 设置
sleep 2
ui_tap_text 配对
sleep 2
pair_code=$(new_pair_code)
type_into_edittext 0 "$SERVER_URL"
type_into_edittext 1 "$pair_code"
adb exec-out screencap -p > "$PAIR_SCREENSHOT"
echo "screenshot=$PAIR_SCREENSHOT"
pairs_before=$(grep -ac '"result":"PAIR 200"' "$MOCK_LOG" 2>/dev/null || true)
ui_tap_text 开始配对
for _ in $(seq 1 15); do
  [ "$(grep -ac '"result":"PAIR 200"' "$MOCK_LOG" 2>/dev/null || true)" -gt "$pairs_before" ] && break
  sleep 1
done
if [ "$(grep -ac '"result":"PAIR 200"' "$MOCK_LOG" 2>/dev/null || true)" -gt "$pairs_before" ]; then
  ok "手机用配对码 $pair_code 配对成功（mock 新增一条 PAIR 200）"
else
  bad "配对没有到达 mock: $(tail -3 "$MOCK_LOG")"
fi
sleep 2
if app_prefs | grep -q 'name="token">enc:'; then
  ok "token 以 Android Keystore 加密后的 enc: 形式落盘"
else
  bad "token 没有加密存储: $(app_prefs | grep 'name="token"')"
fi
if app_prefs | grep -q "${TOKEN}"; then
  bad "prefs 里出现了明文 token"
else
  ok "prefs 里没有明文 token"
fi

log "6/8 VAD on: 60 s of emulator silence must produce no segments"
ui_tap_text 返回 || true
sleep 2
ui_tap_text 开始
sleep 2
wait_for_notification_title 录音中 15 && ok "通知标题 录音中" || bad "通知标题不是 录音中"
puts_before=$(mock_put_count)
sleep 60
puts_after=$(mock_put_count)
wavs=$(wav_count)
echo "v0.1.1 基线：20 秒分段在 60 秒里会切出 3 段；v0.1.2 VAD 开：wav=$wavs put=$((puts_after - puts_before))"
if [ "$wavs" -eq 0 ] && [ "$puts_after" = "$puts_before" ]; then
  ok "静音 60 秒零分段（VAD 门控生效）"
else
  bad "静音下仍产生分段：wav=$wavs"
fi
echo "notification: $(notification_text)"

log "7/8 VAD off + offline: two segments wait in the queue"
ui_tap_text 停止
sleep 2
ui_tap_text 停止
sleep 3
ui_tap_text 设置
sleep 2
ui_tap_switch
sleep 2
ui_tap_text 返回
sleep 2
ui_tap_text 开始
sleep 2
wait_for_notification_title 录音中 15 || bad "第二次开始失败"
set_offline 1 && ok "已断网（airplane mode）" || bad "断网失败"
info "等待 $((SEGMENT_SEC * 2 + 20)) 秒让 2 段关闭并入队"
sleep $((SEGMENT_SEC * 2 + 20))
pending=$(pending_from_notification)
echo "notification: $(notification_text)"
if [ "${pending:-0}" -ge 2 ]; then
  ok "断网时队列里有 $pending 段待上传"
else
  bad "断网时待上传只有 ${pending:-?} 段"
fi
echo "mock PUT 401 while offline: $(mock_put_401_count)"

log "8/8 network back: everything uploaded within 2 minutes"
set_offline 0 && ok "已恢复网络" || bad "恢复网络失败"
puts_before=$(mock_put_count)
uploaded=0
for _ in $(seq 1 24); do
  pending=$(pending_from_notification)
  [ "${pending:-1}" = "0" ] && uploaded=1 && break
  sleep 5
done
puts_after=$(mock_put_count)
echo "notification: $(notification_text)"
if [ "$uploaded" = "1" ] && [ "$puts_after" -gt "$puts_before" ]; then
  ok "2 分钟内全部上传（PUT $puts_before → ${puts_after}）"
else
  bad "2 分钟内没有全部上传（待上传 ${pending:-?}，PUT $puts_before → ${puts_after}）"
fi
adb exec-out screencap -p > "$STATUS_SCREENSHOT"
echo "screenshot=$STATUS_SCREENSHOT"
ui_tap_text 停止
sleep 2
ui_tap_text 停止
sleep 3

log "summary"
echo "mock log (last 12 lines):"
tail -12 "$MOCK_LOG"
if [ "$fail" -eq 0 ]; then echo "SMOKE STABILITY: PASS"; else echo "SMOKE STABILITY: FAIL"; fi
exit "$fail"
