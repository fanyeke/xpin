/**
 * The post-reboot prompt, word for word the same as `BootPrompt.kt` on the Android side. Android
 * 14+ forbids starting the microphone foreground service from `BOOT_COMPLETED`, so after a reboot
 * the phone can only ask. A jest contract test keeps both literals in sync.
 */
export const BOOT_PROMPT_TITLE = '需要你点一下开始';
export const BOOT_PROMPT_TEXT = '开机后系统不允许自动开始录音，打开 xpin 点“开始”就能继续。';
