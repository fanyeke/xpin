package com.xpin.recording

import com.xpin.R

/** The only brand visible in Android notifications: the English name and the double-cat mark. */
object NotificationBrand {
  const val NAME = "Neko Echo"

  fun smallIconRes(): Int = R.drawable.ic_neko_notification
}
