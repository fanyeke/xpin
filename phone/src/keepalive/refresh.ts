/**
 * The 15 minute WorkManager self-check writes its result while the app is open, so the card on the
 * home screen has to re-read it. Heartbeats arrive about once a second; re-reading the native
 * snapshot at most this often keeps the card current without hammering the bridge.
 */
export const KEEP_ALIVE_REFRESH_MS = 30_000;

export function shouldRefreshKeepAlive(
  lastAtMs: number | null,
  nowMs: number,
): boolean {
  if (lastAtMs === null) {
    return true;
  }
  return nowMs - lastAtMs >= KEEP_ALIVE_REFRESH_MS;
}
