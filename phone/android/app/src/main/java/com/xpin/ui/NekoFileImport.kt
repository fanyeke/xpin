package com.xpin.ui

/** Local validation and bounded preview/citation helpers for the paperclip text import. */
object NekoFileImport {
    const val MAX_BYTES = 1_048_576
    const val PREVIEW_CHARS = 400
    const val CITATION_CHARS = 96
    const val MAX_NAME_CHARS = 120
    const val FILE_REF_PREFIX = "文件 · "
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

    /** Bounded file name for UI/state/save data; keeps an allowed extension when truncating. */
    fun boundedFileName(raw: String): String {
        val clean = raw.trim().ifEmpty { "未命名文件" }
        if (clean.length <= MAX_NAME_CHARS) return clean
        val extension = clean.substringAfterLast('.', "")
        if (extension.isNotEmpty() && allowed.matches("x.$extension")) {
            val keep = (MAX_NAME_CHARS - extension.length - 2).coerceAtLeast(1)
            return clean.take(keep) + "…." + extension
        }
        return clean.take(MAX_NAME_CHARS - 1) + "…"
    }

    fun boundedPreview(text: String): String = text.take(PREVIEW_CHARS)

    fun boundedCitation(text: String): String = text.take(CITATION_CHARS)

    fun fileReference(rawName: String): String = FILE_REF_PREFIX + boundedFileName(rawName)

    /**
     * A file excerpt is only authorized while it matches the visible reference shown in the
     * composer. Replacing or clearing the citation drops any stale attachment.
     */
    fun attachmentForReference(ref: String, attachment: Attachment?): Attachment? =
        attachment?.takeIf { ref == fileReference(it.name) }

    /** Late async reads must not apply after the dialog closed or a new session started. */
    fun isStaleImport(requestToken: Int, currentToken: Int, dialogOpen: Boolean): Boolean =
        !dialogOpen || requestToken != currentToken
}
