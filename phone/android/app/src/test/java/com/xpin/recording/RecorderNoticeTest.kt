package com.xpin.recording

import org.junit.Assert.assertEquals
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
  fun `the title names the recording state`() {
    assertEquals("录音中", RecorderNotice.title(status()))
    assertEquals("来电暂停", RecorderNotice.title(status(RecorderState.PAUSED, InterruptionBefore.CALL)))
    assertEquals("已暂停", RecorderNotice.title(status(RecorderState.PAUSED, InterruptionBefore.PAUSE)))
    assertEquals("已停止", RecorderNotice.title(status(RecorderState.STOPPED)))
    assertEquals("未录音", RecorderNotice.title(status(RecorderState.IDLE)))
  }

  @Test
  fun `the body shows what was recorded today and what is still queued`() {
    assertEquals(
      "已录 1:01:05 · 待上传 2 段",
      RecorderNotice.content(status(todayRecordedMs = 3_665_000L, pendingUploads = 2), null),
    )
  }

  @Test
  fun `while a stop is still flushing, the body says how many segments are on their way`() {
    // 停止 之后服务还在跑：通知必须说"正在上传"，不能让用户以为还停在待上传 N 段（issue #27 N1）。
    assertEquals(
      "正在上传最后 2 段",
      RecorderNotice.content(status(RecorderState.STOPPED, pendingUploads = 2), 2),
    )
    // Nothing left in the drain: back to the ordinary line.
    assertEquals(
      "已录 0:00:00 · 待上传 0 段",
      RecorderNotice.content(status(RecorderState.STOPPED), 0),
    )
  }
}
