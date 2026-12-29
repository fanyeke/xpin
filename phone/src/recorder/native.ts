import {INITIAL_STATUS} from './types';
import type {RecorderSettings, RecorderStatus, PermissionStatus} from './types';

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

export type NativeRecorderSpec = {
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
};

export interface RecorderBridge {
  getStatus(): Promise<RecorderStatus>;
  getPermissions(): Promise<PermissionStatus>;
  getSettings(): Promise<RecorderSettings>;
  saveSettings(serverUrl: string, token: string): Promise<void>;
  requestMicPermission(): Promise<boolean>;
  requestNotificationPermission(): Promise<boolean>;
  openBatteryOptimizationSettings(): Promise<boolean>;
  start(): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  stop(): Promise<void>;
  onStatus(listener: (status: RecorderStatus) => void): () => void;
}

export function mapStatusPayload(payload: NativeStatusPayload): RecorderStatus {
  return INITIAL_STATUS;
}

export function createBridge(spec: NativeRecorderSpec | null): RecorderBridge {
  return {
    getStatus: async () => INITIAL_STATUS,
    getPermissions: async () => ({
      microphone: false,
      notifications: false,
      batteryOptimizationIgnored: false,
      sdkInt: 0,
    }),
    getSettings: async () => ({serverUrl: '', token: '', deviceId: ''}),
    saveSettings: async () => {},
    requestMicPermission: async () => false,
    requestNotificationPermission: async () => false,
    openBatteryOptimizationSettings: async () => false,
    start: async () => {},
    pause: async () => {},
    resume: async () => {},
    stop: async () => {},
    onStatus: () => () => {},
  };
}

let cachedBridge: RecorderBridge | null = null;

export function getNativeBridge(): RecorderBridge {
  if (!cachedBridge) {
    cachedBridge = createBridge(null);
  }
  return cachedBridge;
}
