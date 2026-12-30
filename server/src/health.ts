/**
 * Health events the phone reports (docs/dev/health.md): its own self-check result, a kill it
 * survived, a boot, or a stretch of time it knows it did not record.
 */

export const HEALTH_TYPES = ['selfcheck', 'killed', 'booted', 'gap'] as const;
export type HealthType = (typeof HEALTH_TYPES)[number];

/** A stretch of time the phone knows it did not record, in milliseconds since the epoch. */
export type HealthGap = { startedAtMs: number; endedAtMs: number; reason: string };

export type HealthEvent = {
  /** When the phone observed or reported the event, in milliseconds since the epoch. */
  ts: number;
  deviceId: string;
  type: HealthType;
  ok: boolean;
  /** Named checks and their outcome; a false value is a failing check the admin page names. */
  checks: Record<string, boolean>;
  gap?: HealthGap;
};

/** A body the server will not store; `detail` names the field so the phone can fix its sender. */
export class HealthBodyError extends Error {
  detail: string;

  constructor(detail: string) {
    super(detail);
    this.detail = detail;
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function parseGap(raw: unknown): HealthGap {
  if (!isPlainObject(raw)) throw new HealthBodyError('gap must be an object');
  const { startedAtMs, endedAtMs, reason } = raw;
  if (!isNonNegativeInteger(startedAtMs)) throw new HealthBodyError('gap.startedAtMs must be milliseconds since the epoch');
  if (!isNonNegativeInteger(endedAtMs)) throw new HealthBodyError('gap.endedAtMs must be milliseconds since the epoch');
  if (endedAtMs < startedAtMs) throw new HealthBodyError('gap.endedAtMs must not be earlier than gap.startedAtMs');
  if (typeof reason !== 'string' || reason.trim() === '') throw new HealthBodyError('gap.reason must be a non-empty string');
  return { startedAtMs, endedAtMs, reason: reason.trim() };
}

/**
 * Validates one reported event. Every field is checked rather than defaulted: a phone that sends
 * the wrong shape must be told, not silently recorded as an ok self-check.
 */
export function parseHealthEvent(raw: unknown): HealthEvent {
  if (!isPlainObject(raw)) throw new HealthBodyError('body must be a JSON object');
  const { ts, deviceId, type, ok, checks, gap } = raw;

  if (!isNonNegativeInteger(ts)) throw new HealthBodyError('ts must be an integer (milliseconds since the epoch)');
  if (typeof deviceId !== 'string' || deviceId.trim() === '') throw new HealthBodyError('deviceId must be a non-empty string');
  if (typeof type !== 'string' || !HEALTH_TYPES.includes(type as HealthType)) {
    throw new HealthBodyError(`type must be one of ${HEALTH_TYPES.join(', ')}`);
  }
  if (typeof ok !== 'boolean') throw new HealthBodyError('ok must be a boolean');
  if (!isPlainObject(checks)) throw new HealthBodyError('checks must be an object of booleans');

  const parsedChecks: Record<string, boolean> = {};
  for (const [name, value] of Object.entries(checks)) {
    if (name.trim() === '') throw new HealthBodyError('checks must not hold an empty name');
    if (typeof value !== 'boolean') throw new HealthBodyError(`checks.${name} must be a boolean`);
    parsedChecks[name] = value;
  }

  const event: HealthEvent = {
    ts,
    deviceId: deviceId.trim(),
    type: type as HealthType,
    ok,
    checks: parsedChecks,
  };
  // A null gap is the phone saying "no gap", not a malformed body.
  if (gap !== undefined && gap !== null) event.gap = parseGap(gap);
  return event;
}

/** The event types whose gap explains a hole in the day and belongs in the `gaps` table. */
export function hasReportedGap(event: HealthEvent): event is HealthEvent & { gap: HealthGap } {
  return event.gap !== undefined && (event.type === 'killed' || event.type === 'gap');
}

/** The checks that came back false, in the order the phone sent them. */
export function failingChecks(checks: Record<string, boolean>): string[] {
  return Object.entries(checks)
    .filter(([, passed]) => !passed)
    .map(([name]) => name);
}
