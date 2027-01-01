#!/usr/bin/env bash
# 本地门禁只覆盖文档和保留模块。SKIP_ANDROID=1 仅用于局部检查。
set -euo pipefail
cd "$(dirname "$0")/.."

printf '\n== 文档入口和相对链接\n'
node .agents/scripts/verify-docs.mjs --root .

printf '\n== 电脑转写模块\n'
(
  cd server
  npm run typecheck
  npm run lint --if-present
  npm test
)

if [[ ${SKIP_ANDROID:-0} == 1 ]]; then
  printf '\nCI: PARTIAL (SKIP_ANDROID=1)\n'
  exit 0
fi

printf '\n== Android 原生模块\n'
if [[ -z ${JAVA_HOME:-} && -x /usr/libexec/java_home ]]; then
  JAVA_HOME="$(/usr/libexec/java_home -v 17 2>/dev/null || true)"
  if [[ -z $JAVA_HOME && -d /opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home ]]; then
    JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home
  fi
  export JAVA_HOME
fi
export ANDROID_HOME="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Library/Android/sdk}}"
if [[ ! -d $ANDROID_HOME ]]; then
  printf '请设置 ANDROID_HOME，指向有效的 Android SDK。\n' >&2
  exit 1
fi
cmp compat/oem-guides.json phone/android/app/src/main/assets/oem-guides.json
(cd phone/android && ./gradlew testDebugUnitTest)
printf '\nCI: PASS (文档、转写和 Android 原生模块)\n'
