/**
 * The app asks the recorder service for a maintenance run — upload what is queued, then reconcile
 * today and yesterday with the computer — whenever it comes back to the foreground while paired
 * (issue #27 N2). Coming back from the launcher can happen several times within a minute, so the
 * ask is throttled; the home screen's "立即核对" is the unthrottled entry.
 */
export const RECONCILE_INTERVAL_MS = 60_000;

export function shouldRequestReconcile(
  lastAtMs: number | null,
  nowMs: number,
): boolean {
  if (lastAtMs === null) {
    return true;
  }
  return nowMs - lastAtMs >= RECONCILE_INTERVAL_MS;
}
