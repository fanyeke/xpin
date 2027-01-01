package com.xpin.ui

/**
 * Pure rules for chat tail following, matching the approved source: follow near the bottom
 * (46px threshold) or after the user's own send, never yank while reading history.
 */
object ChatAutoFollow {
    const val THRESHOLD_DP = 46

    fun distancePastViewportEnd(viewportEndOffset: Int, lastVisibleEndOffset: Int): Int =
        (lastVisibleEndOffset - viewportEndOffset).coerceAtLeast(0)

    fun isNearBottom(
        viewportEndOffset: Int,
        totalItemsCount: Int,
        lastVisibleIndex: Int?,
        lastVisibleEndOffset: Int,
        thresholdPx: Float,
    ): Boolean {
        if (totalItemsCount <= 0) return true
        if (lastVisibleIndex == null) return true
        if (lastVisibleIndex < totalItemsCount - 1) return false
        val remaining = lastVisibleEndOffset - viewportEndOffset
        return remaining <= thresholdPx
    }

    fun shouldFollow(
        isInitial: Boolean,
        ownSend: Boolean,
        followTail: Boolean,
        userScrolling: Boolean,
    ): Boolean = isInitial || ownSend || (followTail && !userScrolling)
}
