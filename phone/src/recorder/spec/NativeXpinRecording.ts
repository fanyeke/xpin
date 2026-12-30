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
  localNetwork: boolean;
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

export type NativeDeviceProfilePayload = {
  manufacturer: string;
  brand: string;
  model: string;
  sdkInt: number;
  brandId: string;
  brandName: string;
  osNames: Array<string>;
};

export type NativeCheckPayload = {
  name: string;
  passed: boolean;
};

export type NativeSelfCheckPayload = {
  hasResult: boolean;
  ts: number;
  ok: boolean;
  passed: number;
  total: number;
  checks: Array<NativeCheckPayload>;
};

export type NativeHealthEventPayload = {
  ts: number;
  type: string;
  ok: boolean;
};

export type NativeKeepAlivePayload = {
  selfCheck: NativeSelfCheckPayload;
  events: Array<NativeHealthEventPayload>;
  pendingReports: number;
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
  reconcileNow(): Promise<void>;
  getDeviceProfile(): Promise<NativeDeviceProfilePayload>;
  getGuideProgress(brandId: string): Promise<Array<string>>;
  setGuideStepDone(brandId: string, stepId: string, done: boolean): Promise<void>;
  openGuideStepIntent(brandId: string, stepId: string): Promise<boolean>;
  getKeepAliveStatus(): Promise<NativeKeepAlivePayload>;
  runSelfCheckNow(): Promise<NativeKeepAlivePayload>;
  addListener(eventName: string): void;
  removeListeners(count: number): void;
}

export default TurboModuleRegistry.get<Spec>('XpinRecording');
