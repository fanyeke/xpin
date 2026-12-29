import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {Alert} from 'react-native';
import {getNativeBridge} from './native';
import type {RecorderBridge} from './native';
import {HomeScreen} from './screens/HomeScreen';
import {PermissionsScreen} from './screens/PermissionsScreen';
import {SettingsScreen} from './screens/SettingsScreen';
import {INITIAL_STATUS} from './types';
import type {PermissionStatus, RecorderSettings, RecorderStatus} from './types';

type Screen = 'home' | 'permissions' | 'settings';

export function RecorderApp({bridge}: {bridge?: RecorderBridge}) {
  const activeBridge = useMemo(() => bridge ?? getNativeBridge(), [bridge]);
  const [screen, setScreen] = useState<Screen>('home');
  const [status, setStatus] = useState<RecorderStatus>(INITIAL_STATUS);
  const [permissions, setPermissions] = useState<PermissionStatus | null>(null);
  const [settings, setSettings] = useState<RecorderSettings | null>(null);
  const [serverUrlDraft, setServerUrlDraft] = useState('');
  const [tokenDraft, setTokenDraft] = useState('');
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
    />
  );
}
