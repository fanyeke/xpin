export type RecorderState = 'idle' | 'recording' | 'paused' | 'stopped';

export type PauseReason = 'call' | 'focus-loss' | 'pause';

export type GapReason = 'pause' | 'call' | 'focus-loss' | 'app-killed' | 'silent';

export type GapEvent = {
  startedAtMs: number;
  endedAtMs: number;
  reason: GapReason;
};

export type RecorderStatus = {
  state: RecorderState;
  pauseReason: PauseReason | null;
  todayRecordedMs: number;
  pendingUploads: number;
  uploadedCount: number;
  batteryPct: number | null;
  needsPairing: boolean;
  recentGaps: GapEvent[];
};

export type PermissionStatus = {
  microphone: boolean;
  notifications: boolean;
  /** Android 17+ only: LAN access to the home computer needs this permission. */
  localNetwork: boolean;
  batteryOptimizationIgnored: boolean;
  sdkInt: number;
};

export type RecorderSettings = {
  serverUrl: string;
  token: string;
  deviceId: string;
  vadEnabled: boolean;
  cleanupAfterHours: number;
  paired: boolean;
  /** Theme pack id picked on the settings screen; empty means the pack list default. */
  theme: string;
};

export type PairOutcome = {
  ok: boolean;
  serverVersion: string;
  message: string;
};

export const INITIAL_STATUS: RecorderStatus = {
  state: 'idle',
  pauseReason: null,
  todayRecordedMs: 0,
  pendingUploads: 0,
  uploadedCount: 0,
  batteryPct: null,
  needsPairing: false,
  recentGaps: [],
};

export type DeviceProfile = {
  manufacturer: string;
  brand: string;
  model: string;
  sdkInt: number;
  /** The brand entry the keep-alive guide renders; empty when the guide data is unreadable. */
  brandId: string;
  brandName: string;
  osNames: string[];
};

export type SelfCheckCheck = {
  name: string;
  passed: boolean;
};

export type SelfCheckSnapshot = {
  hasResult: boolean;
  ts: number;
  ok: boolean;
  passed: number;
  total: number;
  checks: SelfCheckCheck[];
};

export type HealthEventType = 'selfcheck' | 'killed' | 'booted' | 'gap';

export type HealthEventView = {
  ts: number;
  type: HealthEventType;
  ok: boolean;
};

export type KeepAliveStatus = {
  selfCheck: SelfCheckSnapshot;
  events: HealthEventView[];
  pendingReports: number;
};

export const INITIAL_DEVICE_PROFILE: DeviceProfile = {
  manufacturer: '',
  brand: '',
  model: '',
  sdkInt: 0,
  brandId: '',
  brandName: '',
  osNames: [],
};

export const INITIAL_SELF_CHECK: SelfCheckSnapshot = {
  hasResult: false,
  ts: 0,
  ok: false,
  passed: 0,
  total: 0,
  checks: [],
};

export const INITIAL_KEEP_ALIVE: KeepAliveStatus = {
  selfCheck: INITIAL_SELF_CHECK,
  events: [],
  pendingReports: 0,
};
