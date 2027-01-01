package com.xpin.recording

import com.xpin.R
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

class RecorderNoticeTest {
  private fun status(
    state: RecorderState = RecorderState.RECORDING,
    pauseReason: InterruptionBefore? = null,
    todayRecordedMs: Long = 0L,
    pendingUploads: Int = 0,
  ) = RecorderStatus(
    state = state,
    pauseReason = pauseReason,
    todayRecordedMs = todayRecordedMs,
    pendingUploads = pendingUploads,
    uploadedCount = 0,
    needsPairing = false,
    recentGaps = emptyList(),
  )

  @Test
  fun `the notification title is always the English Neko Echo brand`() {
    val states = listOf(
      status(),
      status(RecorderState.PAUSED, InterruptionBefore.CALL),
      status(RecorderState.PAUSED, InterruptionBefore.PAUSE),
      status(RecorderState.PAUSED, InterruptionBefore.PLAYBACK),
      status(RecorderState.STOPPED),
      status(RecorderState.IDLE),
    )
    states.forEach { assertEquals("Neko Echo", RecorderNotice.title(it)) }
    assertEquals("Neko Echo", NotificationBrand.NAME)
    assertEquals(R.drawable.ic_neko_notification, NotificationBrand.smallIconRes())
    assertFalse(RecorderNotice.title(status()).contains("xpin", ignoreCase = true))
  }

  @Test
  fun `the body names the recording state, what was recorded today and what is still queued`() {
    assertEquals(
      "录音中 · 已录 1:01:05 · 待上传 2 段",
      RecorderNotice.content(status(todayRecordedMs = 3_665_000L, pendingUploads = 2), null),
    )
    assertEquals(
      "来电暂停 · 已录 0:00:00 · 待上传 0 段",
      RecorderNotice.content(status(RecorderState.PAUSED, InterruptionBefore.CALL), null),
    )
    assertEquals(
      "已暂停 · 已录 0:00:00 · 待上传 0 段",
      RecorderNotice.content(status(RecorderState.PAUSED, InterruptionBefore.PAUSE), null),
    )
    assertEquals(
      "回听暂停 · 已录 0:00:00 · 待上传 0 段",
      RecorderNotice.content(status(RecorderState.PAUSED, InterruptionBefore.PLAYBACK), null),
    )
    assertEquals(
      "已停止 · 已录 0:00:00 · 待上传 0 段",
      RecorderNotice.content(status(RecorderState.STOPPED), null),
    )
    assertEquals(
      "未录音 · 已录 0:00:00 · 待上传 0 段",
      RecorderNotice.content(status(RecorderState.IDLE), null),
    )
  }

  @Test
  fun `while a stop is still flushing, the body says how many segments are on their way`() {
    // 停止 之后服务还在跑：通知必须说"正在上传"，不能让用户以为还停在待上传 N 段（issue #27 N1）。
    assertEquals(
      "已停止 · 正在上传最后 2 段",
      RecorderNotice.content(status(RecorderState.STOPPED, pendingUploads = 2), 2),
    )
    // Nothing left in the drain: back to the ordinary line.
    assertEquals(
      "已停止 · 已录 0:00:00 · 待上传 0 段",
      RecorderNotice.content(status(RecorderState.STOPPED), 0),
    )
  }
}
