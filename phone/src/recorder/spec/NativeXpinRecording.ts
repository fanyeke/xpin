import type {TurboModule} from 'react-native';
import {TurboModuleRegistry} from 'react-native';

export type NativeGapPayload = {
  startedAtMs: number;
  endedAtMs: number;
  reason: string;
};

export type NativeStatusPayload = {
  state: string;
  pauseReason: string;
  todayRecordedMs: number;
  pendingUploads: number;
  uploadedCount: number;
  batteryPct: number;
  needsPairing: boolean;
  recentGaps: Array<NativeGapPayload>;
};

export type NativePermissionsPayload = {
  microphone: boolean;
  notifications: boolean;
  batteryOptimizationIgnored: boolean;
  sdkInt: number;
};

export type NativeSettingsPayload = {
  serverUrl: string;
  token: string;
  deviceId: string;
  vadEnabled: boolean;
  cleanupAfterHours: number;
  paired: boolean;
  theme: string;
};

export type NativePairPayload = {
  ok: boolean;
  serverVersion: string;
  message: string;
};

export interface Spec extends TurboModule {
  getStatus(): Promise<NativeStatusPayload>;
  getPermissions(): Promise<NativePermissionsPayload>;
  requestMicPermission(): Promise<boolean>;
  requestNotificationPermission(): Promise<boolean>;
  openBatteryOptimizationSettings(): Promise<boolean>;
  getSettings(): Promise<NativeSettingsPayload>;
  saveSettings(serverUrl: string, token: string): Promise<void>;
  pair(code: string): Promise<NativePairPayload>;
  unpair(): Promise<void>;
  testConnection(serverUrl: string): Promise<NativePairPayload>;
  setVadEnabled(enabled: boolean): Promise<void>;
  setTheme(theme: string): Promise<void>;
  playEvidence(
    serverUrl: string,
    token: string,
    segmentId: string,
    offsetMs: number,
    durationMs: number,
  ): Promise<void>;
  stopAudio(): Promise<void>;
  start(): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  stop(): Promise<void>;
  addListener(eventName: string): void;
  removeListeners(count: number): void;
}

export default TurboModuleRegistry.get<Spec>('XpinRecording');
