package com.xpin.ui

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ChatAutoFollowTest {
    @Test
    fun nearBottomUsesLastVisibleItemAnd46DpThreshold() {
        assertTrue(ChatAutoFollow.isNearBottom(1000, 20, 19, 990, 46f))
        assertTrue(ChatAutoFollow.isNearBottom(1000, 20, 19, 954, 46f))
        assertFalse(ChatAutoFollow.isNearBottom(1000, 20, 19, 953, 46f))
        assertFalse(ChatAutoFollow.isNearBottom(1000, 20, 18, 990, 46f))
        assertTrue(ChatAutoFollow.isNearBottom(1000, 0, null, 0, 46f))
    }

    @Test
    fun streamingFollowsWhenNearBottomOrAfterOwnSend() {
        assertTrue(ChatAutoFollow.shouldFollow(isInitial = true, ownSend = false, followTail = false, userScrolling = false))
        assertTrue(ChatAutoFollow.shouldFollow(isInitial = false, ownSend = true, followTail = false, userScrolling = false))
        assertTrue(ChatAutoFollow.shouldFollow(isInitial = false, ownSend = false, followTail = true, userScrolling = false))
    }

    @Test
    fun streamingDoesNotYankWhileReadingHistoryOrDragging() {
        assertFalse(ChatAutoFollow.shouldFollow(isInitial = false, ownSend = false, followTail = false, userScrolling = false))
        assertFalse(ChatAutoFollow.shouldFollow(isInitial = false, ownSend = false, followTail = true, userScrolling = true))
        assertFalse(ChatAutoFollow.shouldFollow(isInitial = false, ownSend = false, followTail = false, userScrolling = true))
    }

    @Test
    fun returningToBottomRestoresFollowingForNextStreamChunk() {
        val returnedNearBottom = ChatAutoFollow.isNearBottom(800, 12, 11, 780, 46f)
        assertTrue(returnedNearBottom)
        val followTail = returnedNearBottom
        assertTrue(ChatAutoFollow.shouldFollow(isInitial = false, ownSend = false, followTail = followTail, userScrolling = false))
    }
}
