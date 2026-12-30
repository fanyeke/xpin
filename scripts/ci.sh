#!/usr/bin/env bash
# 本机 CI：GitHub Actions 额度已用尽，所有检查在这台 Mac 上跑。
# 用法：bash scripts/ci.sh            全部
#       SKIP_ANDROID=1 bash scripts/ci.sh   跳过安卓单测（没有 SDK 时）
set -uo pipefail
cd "$(dirname "$0")/.."
fail=0
step() { printf '\n== %s\n' "$*"; }

step "docs: verify-docs"
node .agents/scripts/verify-docs.mjs --root . || fail=1

if [ -f server/package.json ]; then
  step "server: typecheck"
  (cd server && npm run typecheck) || fail=1
  step "server: lint"
  (cd server && npm run lint --if-present) || fail=1
  step "server: test"
  (cd server && npm test) || fail=1
else
  step "server: 未找到 server/package.json，跳过"
fi

if [ -f phone/package.json ]; then
  step "phone: jest"
  (cd phone && npx jest --ci --silent) || fail=1
else
  step "phone: 未找到 phone/package.json，跳过"
fi

if [ -f phone/android/gradlew ] && [ "${SKIP_ANDROID:-0}" != "1" ]; then
  step "android: testDebugUnitTest"
  # 这台 Mac 没把 JDK 注册到 /Library/Java/JavaVirtualMachines，所以 java_home 找不到它；
  # 依次退化到 Homebrew 的 openjdk@17。没有 JDK 或 SDK 时判失败，不静默跳过。
  if [ -z "${JAVA_HOME:-}" ]; then
    JAVA_HOME="$(/usr/libexec/java_home -v 17 2>/dev/null || true)"
    if [ -z "$JAVA_HOME" ] && [ -d /opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home ]; then
      JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home
    fi
    export JAVA_HOME
  fi
  [ -n "${ANDROID_HOME:-}" ] || ANDROID_HOME="$HOME/Library/Android/sdk"
  export ANDROID_HOME
  if [ -z "${JAVA_HOME:-}" ] || [ ! -d "${ANDROID_HOME:-}" ]; then
    echo "android: 缺少 JDK 17 或 Android SDK，安装步骤见 docs/dev/android-env.md"
    fail=1
  else
    (cd phone/android && ./gradlew --offline -q testDebugUnitTest 2>/dev/null || ./gradlew -q testDebugUnitTest) || fail=1
  fi
elif [ "${SKIP_ANDROID:-0}" = "1" ]; then
  step "android: SKIP_ANDROID=1，跳过"
fi

if [ "$fail" -ne 0 ]; then
  echo "CI: FAIL"
  exit 1
fi
echo "CI: PASS"
