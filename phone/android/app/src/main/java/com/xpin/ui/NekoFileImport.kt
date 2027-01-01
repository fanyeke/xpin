package com.xpin.ui

/** Local-only validation for the paperclip text import. No file is saved or sent anywhere. */
object NekoFileImport {
    const val MAX_BYTES = 1_048_576
    const val FORMAT_ERROR = "格式或大小不符合要求，请重新选择。"
    const val READ_ERROR = "无法读取，请重新选择。"
    const val TEXT_ERROR = "未读到有效文字，请换用 UTF-8 文本。"

    private val allowed = Regex(".*\\.(txt|md|srt|vtt)$", RegexOption.IGNORE_CASE)

    fun hasAllowedExtension(name: String): Boolean = allowed.matches(name)

    fun decodeUtf8(bytes: ByteArray): String? {
        if (bytes.size > MAX_BYTES) return null
        val text = bytes.toString(Charsets.UTF_8).trim()
        if (text.isEmpty() || text.contains('\u0000') || text.contains('\uFFFD')) return null
        return text
    }
}
