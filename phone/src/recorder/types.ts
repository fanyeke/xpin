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
