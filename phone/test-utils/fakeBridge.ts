import type {AudioState} from '../src/inbox/player';
import type {RecorderBridge} from '../src/recorder/native';
import type {
  DeviceProfile,
  KeepAliveStatus,
  PermissionStatus,
  RecorderSettings,
  RecorderStatus,
  SelfCheckSnapshot,
} from '../src/recorder/types';
import {
  INITIAL_DEVICE_PROFILE,
  INITIAL_KEEP_ALIVE,
  INITIAL_STATUS,
} from '../src/recorder/types';

export function statusOf(over: Partial<RecorderStatus> = {}): RecorderStatus {
  return {...INITIAL_STATUS, ...over};
}

export function perms(over: Partial<PermissionStatus> = {}): PermissionStatus {
  return {
    microphone: true,
    notifications: true,
    localNetwork: true,
    batteryOptimizationIgnored: false,
    sdkInt: 34,
    ...over,
  };
}

export function deviceOf(over: Partial<DeviceProfile> = {}): DeviceProfile {
  return {...INITIAL_DEVICE_PROFILE, ...over};
}

export function selfCheckOf(
  over: Partial<SelfCheckSnapshot> = {},
): SelfCheckSnapshot {
  return {
    hasResult: true,
    ts: new Date(2026, 11, 30, 7, 12, 0).getTime(),
    ok: true,
    passed: 5,
    total: 5,
    checks: [
      {name: 'service', passed: true},
      {name: 'notification', passed: true},
      {name: 'battery_optimization', passed: true},
      {name: 'recent_segment', passed: true},
      {name: 'battery', passed: true},
    ],
    ...over,
  };
}

export function keepAliveOf(over: Partial<KeepAliveStatus> = {}): KeepAliveStatus {
  return {...INITIAL_KEEP_ALIVE, ...over};
}

export type FakeBridge = jest.Mocked<RecorderBridge> & {
  emitStatus(status: RecorderStatus): void;
  setPermissions(next: PermissionStatus): void;
};

export function makeFakeBridge(
  options: {
    status?: RecorderStatus;
    permissions?: PermissionStatus;
    settings?: RecorderSettings;
    device?: DeviceProfile;
    keepAlive?: KeepAliveStatus;
    guideProgress?: Record<string, string[]>;
  } = {},
): FakeBridge {
  let status = options.status ?? INITIAL_STATUS;
  let permissions = options.permissions ?? perms();
  const device = options.device ?? deviceOf();
  const keepAlive = options.keepAlive ?? INITIAL_KEEP_ALIVE;
  const guideProgress = new Map<string, string[]>(
    Object.entries(options.guideProgress ?? {}),
  );
  let settings = options.settings ?? {
    serverUrl: '',
    token: '',
    deviceId: 'dev-1',
    vadEnabled: true,
    cleanupAfterHours: 24,
    paired: false,
    theme: '',
  };
  const listeners = new Set<(status: RecorderStatus) => void>();

  const bridge: FakeBridge = {
    getStatus: jest.fn(async () => status),
    getPermissions: jest.fn(async () => permissions),
    getSettings: jest.fn(async () => settings),
    saveSettings: jest.fn(async (serverUrl: string, token: string) => {
      settings = {...settings, serverUrl: serverUrl.trim(), token: token.trim()};
    }),
    pair: jest.fn(async (code: string) => ({
      ok: code === '123456',
      serverVersion: code === '123456' ? '0.1.3' : '',
      message:
        code === '123456' ? '已配对：电脑端 0.1.3' : '配对码不对或已过期，电脑端 /pair 页可重新生成',
    })),
    unpair: jest.fn(async () => {
      settings = {...settings, token: '', paired: false};
    }),
    testConnection: jest.fn(async (_serverUrl: string) => ({
      ok: true,
      serverVersion: '',
      message: '已连通，电脑端有这台手机的分段',
    })),
    setVadEnabled: jest.fn(async (enabled: boolean) => {
      settings = {...settings, vadEnabled: enabled};
    }),
    setTheme: jest.fn(async (theme: string) => {
      settings = {...settings, theme};
    }),
    playEvidence: jest.fn(async () => {}),
    stopAudio: jest.fn(async () => {}),
    onAudioState: jest.fn((_listener: (state: AudioState) => void) => () => {}),
    requestMicPermission: jest.fn(async () => {
      permissions = {...permissions, microphone: true};
      return true;
    }),
    requestNotificationPermission: jest.fn(async () => {
      permissions = {...permissions, notifications: true};
      return true;
    }),
    openBatteryOptimizationSettings: jest.fn(async () => true),
    start: jest.fn(async () => {}),
    pause: jest.fn(async () => {}),
    resume: jest.fn(async () => {}),
    stop: jest.fn(async () => {}),
    reconcileNow: jest.fn(async () => {}),
    getDeviceProfile: jest.fn(async () => device),
    getGuideProgress: jest.fn(async (brandId: string) => [
      ...(guideProgress.get(brandId) ?? []),
    ]),
    setGuideStepDone: jest.fn(
      async (brandId: string, stepId: string, done: boolean) => {
        const current = new Set(guideProgress.get(brandId) ?? []);
        if (done) {
          current.add(stepId);
        } else {
          current.delete(stepId);
        }
        guideProgress.set(brandId, [...current]);
      },
    ),
    openGuideStepIntent: jest.fn(async (_brandId: string, _stepId: string) => true),
    getKeepAliveStatus: jest.fn(async () => keepAlive),
    runSelfCheckNow: jest.fn(async () => keepAlive),
    onStatus: jest.fn((listener: (status: RecorderStatus) => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    }),
    emitStatus(next: RecorderStatus) {
      status = next;
      listeners.forEach(listener => listener(next));
    },
    setPermissions(next: PermissionStatus) {
      permissions = next;
    },
  };
  return bridge;
}
