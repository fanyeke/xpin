package com.xpin.recording

/**
 * `ACCESS_LOCAL_NETWORK` exists from Android 17 (API 37). On those phones the LAN path to the home
 * computer is blocked until the user grants it, so the permission flow and the self-check both ask
 * about it; below 37 there is nothing to grant and both read as allowed.
 */
object LocalNetwork {
  const val PERMISSION = "android.permission.ACCESS_LOCAL_NETWORK"
  const val MIN_SDK = 37

  fun required(sdkInt: Int): Boolean = sdkInt >= MIN_SDK

  /** Below [MIN_SDK] the system cannot block local network access, so the check is trivially true. */
  fun granted(sdkInt: Int, check: (String) -> Boolean): Boolean =
    !required(sdkInt) || check(PERMISSION)
}
