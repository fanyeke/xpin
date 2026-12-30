package com.xpin.recording

/**
 * Copy for the notification posted on `BOOT_COMPLETED`. Android 14+ forbids starting a microphone
 * foreground service from a boot broadcast, so after a reboot the phone can only ask the user to
 * tap start (docs/05 section 1). The React Native side shows the same words
 * (`phone/src/keepalive/copy.ts`); a jest contract test keeps the two literals in sync.
 */
object BootPrompt {
  const val TITLE = "需要你点一下开始"
  const val TEXT = "开机后系统不允许自动开始录音，打开 xpin 点“开始”就能继续。"
}
