import {NativeEventEmitter} from 'react-native';
import NativeXpinRecording from './spec/NativeXpinRecording';
import type {
  NativeGapPayload,
  NativePairPayload,
  NativePermissionsPayload,
  NativeSettingsPayload,
  NativeStatusPayload,
  Spec,
} from './spec/NativeXpinRecording';
import {INITIAL_STATUS} from './types';
import type {
  GapEvent,
  GapReason,
  PairOutcome,
  PauseReason,
  PermissionStatus,
  RecorderSettings,
  RecorderState,
  RecorderStatus,
} from './types';

export type {NativeStatusPayload, NativePermissionsPayload, NativeSettingsPayload, Spec};

export const STATUS_EVENT = 'XpinRecorderStatus';

const RECORDER_STATES: RecorderState[] = ['idle', 'recording', 'paused', 'stopped'];
const PAUSE_REASONS: PauseReason[] = ['call', 'focus-loss', 'pause'];
const GAP_REASONS: GapReason[] = ['pause', 'call', 'focus-loss', 'app-killed', 'silent'];

export interface RecorderBridge {
  getStatus(): Promise<RecorderStatus>;
  getPermissions(): Promise<PermissionStatus>;
  getSettings(): Promise<RecorderSettings>;
  saveSettings(serverUrl: string, token: string): Promise<void>;
  pair(code: string): Promise<PairOutcome>;
  unpair(): Promise<void>;
  testConnection(serverUrl: string): Promise<PairOutcome>;
  setVadEnabled(enabled: boolean): Promise<void>;
  requestMicPermission(): Promise<boolean>;
  requestNotificationPermission(): Promise<boolean>;
  openBatteryOptimizationSettings(): Promise<boolean>;
  start(): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  stop(): Promise<void>;
  onStatus(listener: (status: RecorderStatus) => void): () => void;
}

function mapGap(payload: NativeGapPayload): GapEvent | null {
  if (!payload || typeof payload !== 'object') {
    return null;
  }
  const reason = GAP_REASONS.includes(payload.reason as GapReason)
    ? (payload.reason as GapReason)
    : null;
  if (!reason || !Number.isFinite(payload.startedAtMs) || !Number.isFinite(payload.endedAtMs)) {
    return null;
  }
  return {startedAtMs: payload.startedAtMs, endedAtMs: payload.endedAtMs, reason};
}

export function mapStatusPayload(payload: NativeStatusPayload): RecorderStatus {
  const state = RECORDER_STATES.includes(payload.state as RecorderState)
    ? (payload.state as RecorderState)
    : 'idle';
  const rawPauseReason = PAUSE_REASONS.includes(payload.pauseReason as PauseReason)
    ? (payload.pauseReason as PauseReason)
    : null;
  const batteryPct =
    typeof payload.batteryPct === 'number' &&
    payload.batteryPct >= 0 &&
    payload.batteryPct <= 100
      ? payload.batteryPct
      : null;
  const recentGaps = Array.isArray(payload.recentGaps)
    ? payload.recentGaps
        .map(mapGap)
        .filter((gap): gap is GapEvent => gap !== null)
        .slice(0, 5)
    : [];
  return {
    state,
    pauseReason: state === 'paused' ? rawPauseReason : null,
    todayRecordedMs:
      Number.isFinite(payload.todayRecordedMs) && payload.todayRecordedMs > 0
        ? payload.todayRecordedMs
        : 0,
    pendingUploads: Math.max(0, Math.floor(payload.pendingUploads || 0)),
    uploadedCount: Math.max(0, Math.floor(payload.uploadedCount || 0)),
    batteryPct,
    needsPairing: payload.needsPairing === true,
    recentGaps,
  };
}

function mapPermissions(payload: NativePermissionsPayload): PermissionStatus {
  return {
    microphone: payload.microphone === true,
    notifications: payload.notifications === true,
    batteryOptimizationIgnored: payload.batteryOptimizationIgnored === true,
    sdkInt: Number.isFinite(payload.sdkInt) ? payload.sdkInt : 0,
  };
}

function mapSettings(payload: NativeSettingsPayload): RecorderSettings {
  return {
    serverUrl: payload.serverUrl ?? '',
    token: payload.token ?? '',
    deviceId: payload.deviceId ?? '',
    vadEnabled: payload.vadEnabled !== false,
    cleanupAfterHours:
      Number.isFinite(payload.cleanupAfterHours) && payload.cleanupAfterHours > 0
        ? payload.cleanupAfterHours
        : 24,
    paired: payload.paired === true,
  };
}

function mapPairOutcome(payload: NativePairPayload): PairOutcome {
  return {
    ok: payload?.ok === true,
    serverVersion: payload?.serverVersion ?? '',
    message: payload?.message ?? '',
  };
}

function unavailableBridge(): RecorderBridge {
  const unavailable = async (): Promise<never> => {
    throw new Error('原生录音模块不可用');
  };
  return {
    getStatus: async () => INITIAL_STATUS,
    getPermissions: async () => ({
      microphone: false,
      notifications: false,
      batteryOptimizationIgnored: false,
      sdkInt: 0,
    }),
    getSettings: async () => ({
      serverUrl: '',
      token: '',
      deviceId: '',
      vadEnabled: true,
      cleanupAfterHours: 24,
      paired: false,
    }),
    saveSettings: unavailable,
    pair: unavailable,
    unpair: unavailable,
    testConnection: unavailable,
    setVadEnabled: unavailable,
    requestMicPermission: async () => false,
    requestNotificationPermission: async () => false,
    openBatteryOptimizationSettings: async () => false,
    start: unavailable,
    pause: unavailable,
    resume: unavailable,
    stop: unavailable,
    onStatus: () => () => {},
  };
}

export function createBridge(spec: Spec | null): RecorderBridge {
  if (!spec) {
    return unavailableBridge();
  }
  const emitter = new NativeEventEmitter(spec as never);
  return {
    getStatus: async () => mapStatusPayload(await spec.getStatus()),
    getPermissions: async () => mapPermissions(await spec.getPermissions()),
    getSettings: async () => mapSettings(await spec.getSettings()),
    saveSettings: (serverUrl, token) => spec.saveSettings(serverUrl, token),
    pair: async code => mapPairOutcome(await spec.pair(code)),
    unpair: () => spec.unpair(),
    testConnection: async serverUrl => mapPairOutcome(await spec.testConnection(serverUrl)),
    setVadEnabled: enabled => spec.setVadEnabled(enabled),
    requestMicPermission: () => spec.requestMicPermission(),
    requestNotificationPermission: () => spec.requestNotificationPermission(),
    openBatteryOptimizationSettings: () => spec.openBatteryOptimizationSettings(),
    start: () => spec.start(),
    pause: () => spec.pause(),
    resume: () => spec.resume(),
    stop: () => spec.stop(),
    onStatus: listener => {
      const subscription = emitter.addListener(STATUS_EVENT, (...args) => {
        listener(mapStatusPayload(args[0] as unknown as NativeStatusPayload));
      });
      return () => subscription.remove();
    },
  };
}

let cachedBridge: RecorderBridge | null = null;

export function getNativeBridge(): RecorderBridge {
  if (!cachedBridge) {
    cachedBridge = createBridge(NativeXpinRecording ?? null);
  }
  return cachedBridge;
}
