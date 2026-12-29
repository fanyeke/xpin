import type {TurboModule} from 'react-native';
import {TurboModuleRegistry} from 'react-native';

export type NativeStatusPayload = {
  state: string;
  pauseReason: string;
  todayRecordedMs: number;
  pendingUploads: number;
  uploadedCount: number;
  batteryPct: number;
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
};

export interface Spec extends TurboModule {
  getStatus(): Promise<NativeStatusPayload>;
  getPermissions(): Promise<NativePermissionsPayload>;
  requestMicPermission(): Promise<boolean>;
  requestNotificationPermission(): Promise<boolean>;
  openBatteryOptimizationSettings(): Promise<boolean>;
  getSettings(): Promise<NativeSettingsPayload>;
  saveSettings(serverUrl: string, token: string): Promise<void>;
  start(): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  stop(): Promise<void>;
  addListener(eventName: string): void;
  removeListeners(count: number): void;
}

export default TurboModuleRegistry.get<Spec>('XpinRecording');
