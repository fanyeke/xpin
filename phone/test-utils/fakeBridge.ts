import type {AudioState} from '../src/inbox/player';
import type {RecorderBridge} from '../src/recorder/native';
import type {
  PermissionStatus,
  RecorderSettings,
  RecorderStatus,
} from '../src/recorder/types';
import {INITIAL_STATUS} from '../src/recorder/types';

export function statusOf(over: Partial<RecorderStatus> = {}): RecorderStatus {
  return {...INITIAL_STATUS, ...over};
}

export function perms(over: Partial<PermissionStatus> = {}): PermissionStatus {
  return {
    microphone: true,
    notifications: true,
    batteryOptimizationIgnored: false,
    sdkInt: 34,
    ...over,
  };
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
  } = {},
): FakeBridge {
  let status = options.status ?? INITIAL_STATUS;
  let permissions = options.permissions ?? perms();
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
