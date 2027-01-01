package com.xpin.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ChatAutoFollowTest {
    @Test
    fun nearBottomUsesRemainingDistanceAnd46DpThreshold() {
        assertTrue(ChatAutoFollow.isNearBottom(1000, 20, 19, 1046, 46f))
        assertFalse(ChatAutoFollow.isNearBottom(1000, 20, 19, 1047, 46f))
        assertFalse(ChatAutoFollow.isNearBottom(1000, 20, 19, 1500, 46f))
        // Short content that does not fill the viewport is already at the end.
        assertTrue(ChatAutoFollow.isNearBottom(1000, 4, 3, 300, 46f))
        // The last visible item must actually be the final item.
        assertFalse(ChatAutoFollow.isNearBottom(1000, 20, 18, 990, 46f))
        assertTrue(ChatAutoFollow.isNearBottom(1000, 0, null, 0, 46f))
        assertEquals(500, ChatAutoFollow.distancePastViewportEnd(1000, 1500))
        assertEquals(46, ChatAutoFollow.distancePastViewportEnd(1000, 1046))
        assertEquals(0, ChatAutoFollow.distancePastViewportEnd(1000, 300))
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
