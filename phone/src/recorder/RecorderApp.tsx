import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {Alert} from 'react-native';
import {getNativeBridge} from './native';
import type {RecorderBridge} from './native';
import {HomeScreen} from './screens/HomeScreen';
import {PairingScreen} from './screens/PairingScreen';
import {PermissionsScreen} from './screens/PermissionsScreen';
import {SettingsScreen} from './screens/SettingsScreen';
import {INITIAL_STATUS} from './types';
import type {
  PairOutcome,
  PermissionStatus,
  RecorderSettings,
  RecorderStatus,
} from './types';

type Screen = 'home' | 'permissions' | 'settings' | 'pairing';

const PAIRING_CODE = /^[0-9]{6}$/;

export function RecorderApp({bridge}: {bridge?: RecorderBridge}) {
  const activeBridge = useMemo(() => bridge ?? getNativeBridge(), [bridge]);
  const [screen, setScreen] = useState<Screen>('home');
  const [status, setStatus] = useState<RecorderStatus>(INITIAL_STATUS);
  const [permissions, setPermissions] = useState<PermissionStatus | null>(null);
  const [settings, setSettings] = useState<RecorderSettings | null>(null);
  const [serverUrlDraft, setServerUrlDraft] = useState('');
  const [tokenDraft, setTokenDraft] = useState('');
  const [pairingCode, setPairingCode] = useState('');
  const [pairingOutcome, setPairingOutcome] = useState<PairOutcome | null>(null);
  const [pairingBusy, setPairingBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refreshStatus = useCallback(async () => {
    try {
      setStatus(await activeBridge.getStatus());
    } catch {
      // Keep the last known snapshot; the native layer emits updates when it recovers.
    }
  }, [activeBridge]);

  const refreshPermissions = useCallback(async () => {
    try {
      setPermissions(await activeBridge.getPermissions());
    } catch {
      setPermissions(null);
    }
  }, [activeBridge]);

  const refreshSettings = useCallback(async () => {
    try {
      const next = await activeBridge.getSettings();
      setSettings(next);
      setServerUrlDraft(next.serverUrl);
      setTokenDraft(next.token);
    } catch {
      setSettings(null);
    }
  }, [activeBridge]);

  useEffect(() => {
    refreshStatus();
    refreshPermissions();
    refreshSettings();
    const unsubscribe = activeBridge.onStatus(next => setStatus(next));
    return () => {
      unsubscribe();
    };
  }, [activeBridge, refreshStatus, refreshPermissions, refreshSettings]);

  const run = useCallback(
    async (label: string, action: () => Promise<void>) => {
      setError(null);
      try {
        await action();
      } catch (e) {
        setError(`${label}失败：${e instanceof Error ? e.message : String(e)}`);
      }
      await refreshStatus();
      await refreshPermissions();
    },
    [refreshStatus, refreshPermissions],
  );

  const handleStart = useCallback(() => {
    run('启动', () => activeBridge.start());
  }, [activeBridge, run]);
  const handlePause = useCallback(() => {
    run('暂停', () => activeBridge.pause());
  }, [activeBridge, run]);
  const handleResume = useCallback(() => {
    run('恢复', () => activeBridge.resume());
  }, [activeBridge, run]);
  const handleStop = useCallback(() => {
    Alert.alert('停止录音？', '停止后当前分段会结束并排队上传。', [
      {text: '取消', style: 'cancel'},
      {
        text: '停止',
        style: 'destructive',
        onPress: () => {
          run('停止', () => activeBridge.stop());
        },
      },
    ]);
  }, [activeBridge, run]);

  const requestPermission = useCallback(
    async (label: string, action: () => Promise<unknown>) => {
      setError(null);
      try {
        await action();
      } catch (e) {
        setError(`${label}失败：${e instanceof Error ? e.message : String(e)}`);
      }
      await refreshPermissions();
    },
    [refreshPermissions],
  );

  const handleRequestMic = useCallback(() => {
    requestPermission('请求麦克风权限', () => activeBridge.requestMicPermission());
  }, [activeBridge, requestPermission]);

  const handleRequestNotification = useCallback(() => {
    requestPermission('请求通知权限', () =>
      activeBridge.requestNotificationPermission(),
    );
  }, [activeBridge, requestPermission]);

  const handleOpenBatterySettings = useCallback(() => {
    requestPermission('打开电池优化设置', () =>
      activeBridge.openBatteryOptimizationSettings(),
    );
  }, [activeBridge, requestPermission]);

  const handleSaveSettings = useCallback(async () => {
    await activeBridge.saveSettings(serverUrlDraft, tokenDraft);
    await refreshSettings();
  }, [activeBridge, refreshSettings, serverUrlDraft, tokenDraft]);

  const handleUnpair = useCallback(async () => {
    await activeBridge.unpair();
    await refreshSettings();
    await refreshStatus();
  }, [activeBridge, refreshSettings, refreshStatus]);

  const handleVadToggle = useCallback(
    async (enabled: boolean) => {
      try {
        await activeBridge.setVadEnabled(enabled);
      } catch (e) {
        setError(`切换 VAD 失败：${e instanceof Error ? e.message : String(e)}`);
      }
      await refreshSettings();
    },
    [activeBridge, refreshSettings],
  );

  const handleTestConnection = useCallback(async () => {
    setPairingOutcome(null);
    setPairingBusy(true);
    try {
      await activeBridge.saveSettings(serverUrlDraft, tokenDraft);
      setPairingOutcome(await activeBridge.testConnection(serverUrlDraft));
    } catch (e) {
      setPairingOutcome({
        ok: false,
        serverVersion: '',
        message: `连通性测试失败：${e instanceof Error ? e.message : String(e)}`,
      });
    } finally {
      setPairingBusy(false);
    }
  }, [activeBridge, serverUrlDraft, tokenDraft]);

  const handlePair = useCallback(async () => {
    const code = pairingCode.trim();
    if (!PAIRING_CODE.test(code)) {
      setPairingOutcome({
        ok: false,
        serverVersion: '',
        message: '配对码是 6 位数字，看电脑端 /pair 页',
      });
      return;
    }
    setPairingOutcome(null);
    setPairingBusy(true);
    try {
      await activeBridge.saveSettings(serverUrlDraft, tokenDraft);
      const outcome = await activeBridge.pair(code);
      setPairingOutcome(outcome);
      if (outcome.ok) {
        setPairingCode('');
        await refreshSettings();
        await refreshStatus();
        setScreen('home');
      }
    } catch (e) {
      setPairingOutcome({
        ok: false,
        serverVersion: '',
        message: `配对失败：${e instanceof Error ? e.message : String(e)}`,
      });
    } finally {
      setPairingBusy(false);
    }
  }, [activeBridge, pairingCode, refreshSettings, refreshStatus, serverUrlDraft, tokenDraft]);

  if (screen === 'pairing') {
    return (
      <PairingScreen
        serverUrl={serverUrlDraft}
        code={pairingCode}
        busy={pairingBusy}
        outcome={pairingOutcome}
        onChangeServerUrl={setServerUrlDraft}
        onChangeCode={setPairingCode}
        onTest={handleTestConnection}
        onPair={handlePair}
        onBack={() => {
          setPairingOutcome(null);
          setScreen('home');
        }}
      />
    );
  }

  if (screen === 'permissions') {
    return (
      <PermissionsScreen
        permissions={permissions}
        onRefresh={() => {
          refreshPermissions();
        }}
        onRequestMic={handleRequestMic}
        onRequestNotification={handleRequestNotification}
        onOpenBatterySettings={handleOpenBatterySettings}
        onBack={() => setScreen('home')}
      />
    );
  }

  if (screen === 'settings') {
    return (
      <SettingsScreen
        settings={settings}
        serverUrl={serverUrlDraft}
        token={tokenDraft}
        onChangeServerUrl={setServerUrlDraft}
        onChangeToken={setTokenDraft}
        onSave={handleSaveSettings}
        onUnpair={handleUnpair}
        onToggleVad={handleVadToggle}
        onOpenPairing={() => {
          setPairingOutcome(null);
          setScreen('pairing');
        }}
        onBack={() => setScreen('home')}
      />
    );
  }

  return (
    <HomeScreen
      status={status}
      permissions={permissions}
      settings={settings}
      error={error}
      onStart={handleStart}
      onPause={handlePause}
      onResume={handleResume}
      onStop={handleStop}
      onOpenPermissions={() => setScreen('permissions')}
      onOpenSettings={() => setScreen('settings')}
      onOpenPairing={() => setScreen('pairing')}
    />
  );
}
