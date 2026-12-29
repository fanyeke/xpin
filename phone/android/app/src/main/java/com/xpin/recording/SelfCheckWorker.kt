package com.xpin.recording

import android.content.Context
import android.util.Log
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import java.util.concurrent.TimeUnit

/**
 * The 15 minute self-check of module 3.6. WorkManager is the floor, not the guarantee: job quotas
 * and Doze can delay it (docs/05 section 5.1), so the check also runs when the app opens and from
 * the "立即自查" button.
 */
class SelfCheckWorker(
  appContext: Context,
  params: WorkerParameters,
) : Worker(appContext, params) {
  override fun doWork(): Result {
    return try {
      KeepAliveCenter(applicationContext).runSelfCheck()
      Result.success()
    } catch (e: Exception) {
      // The next period retries anyway; failing the work would only add backoff noise.
      Log.w(TAG, "self-check work failed", e)
      Result.success()
    }
  }

  companion object {
    const val TAG = "XpinSelfCheck"
    const val UNIQUE_NAME = "xpin-self-check"
    const val PERIOD_MINUTES = 15L

    /** Safe to call repeatedly: `KEEP` leaves an already scheduled request alone. */
    fun schedule(context: Context) {
      try {
        val request = PeriodicWorkRequestBuilder<SelfCheckWorker>(
          PERIOD_MINUTES,
          TimeUnit.MINUTES,
        ).build()
        WorkManager.getInstance(context.applicationContext)
          .enqueueUniquePeriodicWork(UNIQUE_NAME, ExistingPeriodicWorkPolicy.KEEP, request)
      } catch (e: Exception) {
        Log.w(TAG, "scheduling the self-check failed", e)
      }
    }
  }
}
