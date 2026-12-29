export type RecorderState = 'idle' | 'recording' | 'paused' | 'stopped';

export type PauseReason = 'call' | 'focus-loss' | 'pause';

export type RecorderStatus = {
  state: RecorderState;
  pauseReason: PauseReason | null;
  todayRecordedMs: number;
  pendingUploads: number;
  uploadedCount: number;
  batteryPct: number | null;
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
};

export const INITIAL_STATUS: RecorderStatus = {
  state: 'idle',
  pauseReason: null,
  todayRecordedMs: 0,
  pendingUploads: 0,
  uploadedCount: 0,
  batteryPct: null,
};
