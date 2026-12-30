import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Alert, AppState} from 'react-native';
import {createInboxClient, yesterdayKey} from '../inbox/api';
import type {InboxClient} from '../inbox/api';
import {InboxScreen} from '../inbox/InboxScreen';
import {createNativePlayer, unavailablePlayer} from '../inbox/player';
import type {ThemeIndex, ThemeManifest} from '../inbox/themeVars';
import {getNativeBridge} from './native';
import type {RecorderBridge} from './native';
import {shouldRequestReconcile} from './reconcile';
import {GuideScreen} from '../keepalive/screens/GuideScreen';
import {guideFor} from '../keepalive/guide';
import {shouldRefreshKeepAlive} from '../keepalive/refresh';
import {HomeScreen} from './screens/HomeScreen';
import {PairingScreen} from './screens/PairingScreen';
import {PermissionsScreen} from './screens/PermissionsScreen';
import {SettingsScreen} from './screens/SettingsScreen';
import {ThemeProvider, tokensFor} from '../ui/theme';
import {INITIAL_KEEP_ALIVE, INITIAL_STATUS} from './types';
import type {
  DeviceProfile,
  KeepAliveStatus,
  PairOutcome,
  PermissionStatus,
  RecorderSettings,
  RecorderStatus,
} from './types';

type Screen = 'home' | 'permissions' | 'settings' | 'pairing' | 'inbox' | 'keepalive';

const PAIRING_CODE = /^[0-9]{6}$/;

type Props = {
  bridge?: RecorderBridge;
  /** Tests inject a fake inbox client; the app builds the real one from the pairing settings. */
  inboxClientFactory?: (serverUrl: string, token: string) => InboxClient;
};

export function RecorderApp({bridge, inboxClientFactory}: Props) {
  const activeBridge = useMemo(() => bridge ?? getNativeBridge(), [bridge]);
  const [screen, setScreen] = useState<Screen>('home');
  const [themes, setThemes] = useState<ThemeIndex | null>(null);
  const [themeId, setThemeId] = useState('');
  const [status, setStatus] = useState<RecorderStatus>(INITIAL_STATUS);
  const [permissions, setPermissions] = useState<PermissionStatus | null>(null);
  const [settings, setSettings] = useState<RecorderSettings | null>(null);
  const [serverUrlDraft, setServerUrlDraft] = useState('');
  const [tokenDraft, setTokenDraft] = useState('');
  const [pairingCode, setPairingCode] = useState('');
  const [pairingOutcome, setPairingOutcome] = useState<PairOutcome | null>(null);
  const [pairingBusy, setPairingBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [device, setDevice] = useState<DeviceProfile | null>(null);
  const [guideDone, setGuideDone] = useState<string[]>([]);
  const [keepAlive, setKeepAlive] = useState<KeepAliveStatus>(INITIAL_KEEP_ALIVE);

  const inboxClient = useMemo(() => {
    if (!settings || settings.serverUrl.trim() === '') return null;
    if (inboxClientFactory !== undefined) {
      return inboxClientFactory(settings.serverUrl, settings.token);
    }
    return createInboxClient({serverUrl: settings.serverUrl, token: settings.token});
  }, [inboxClientFactory, settings]);

  const player = useMemo(
    () =>
      createNativePlayer(
        activeBridge,
        settings?.serverUrl ?? '',
        settings?.token ?? '',
      ),
    [activeBridge, settings?.serverUrl, settings?.token],
  );

  const theme = useMemo<ThemeManifest | null>(() => {
    if (themes === null) return null;
    return themes.themes.find(entry => entry.id === themeId) ?? themes.themes[0] ?? null;
  }, [themes, themeId]);

  const coverUri = useMemo(() => {
    if (inboxClient === null || theme === null) return null;
    return inboxClient.coverUrl(theme);
  }, [inboxClient, theme]);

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

  const [previewBrandId, setPreviewBrandId] = useState<string | null>(null);
  const detectedBrandId = device?.brandId ?? '';
  // 机型识别不到时可以手动选一个品牌预览，选中后步骤与进度都跟着那个品牌。
  const brand = useMemo(
    () => guideFor(previewBrandId ?? detectedBrandId),
    [previewBrandId, detectedBrandId],
  );

  const refreshDevice = useCallback(async () => {
    try {
      const profile = await activeBridge.getDeviceProfile();
      setDevice(profile);
      const guide = guideFor(profile.brandId);
      setGuideDone(guide ? await activeBridge.getGuideProgress(guide.id) : []);
    } catch {
      setDevice(null);
    }
  }, [activeBridge]);

  const lastKeepAliveAtRef = useRef<number | null>(null);
  const lastReconcileAtRef = useRef<number | null>(null);
  const paired = settings?.paired === true;

  /**
   * Asks the recorder service for a maintenance run: upload the queue and reconcile today and
   * yesterday with the computer, without capturing audio (issue #27 N2). Coming back to the
   * foreground is throttled; the home screen's "立即核对" is the unthrottled entry.
   */
  const requestReconcile = useCallback(
    async (force: boolean): Promise<void> => {
      if (!paired) {
        return;
      }
      const now = Date.now();
      if (!force && !shouldRequestReconcile(lastReconcileAtRef.current, now)) {
        return;
      }
      lastReconcileAtRef.current = now;
      try {
        await activeBridge.reconcileNow();
      } catch (e) {
        // A background app or a stale token: the throttle window is not used up, so the next
        // foreground tries again. The unthrottled button reports the failure instead.
        lastReconcileAtRef.current = null;
        if (force) {
          throw e;
        }
      }
    },
    [activeBridge, paired],
  );

  const handleReconcile = useCallback(async () => {
    setError(null);
    try {
      await requestReconcile(true);
    } catch (e) {
      setError(`立即核对失败：${e instanceof Error ? e.message : String(e)}`);
    }
    await refreshStatus();
  }, [requestReconcile, refreshStatus]);

  const refreshKeepAlive = useCallback(
    async (force = false) => {
      const now = Date.now();
      if (!force && !shouldRefreshKeepAlive(lastKeepAliveAtRef.current, now)) {
        return;
      }
      lastKeepAliveAtRef.current = now;
      try {
        setKeepAlive(await activeBridge.getKeepAliveStatus());
      } catch {
        // Keep the last snapshot and let the next event try again.
        lastKeepAliveAtRef.current = null;
      }
    },
    [activeBridge],
  );

  useEffect(() => {
    if (inboxClient === null) {
      setThemes(null);
      return;
    }
    let cancelled = false;
    inboxClient
      .fetchThemes()
      .then(index => {
        if (!cancelled) setThemes(index);
      })
      .catch(() => {
        // The pack list is a nicety: without it the cards fall back to the built-in tokens.
        if (!cancelled) setThemes(null);
      });
    return () => {
      cancelled = true;
    };
  }, [inboxClient]);

  useEffect(() => {
    if (themes === null) return;
    const stored = settings?.theme ?? '';
    const usable = (id: string): boolean => themes.themes.some(entry => entry.id === id);
    if (usable(themeId)) return;
    setThemeId(usable(stored) ? stored : themes.default);
  }, [themes, settings?.theme, themeId]);

  const handleSelectTheme = useCallback(
    async (next: string) => {
      setThemeId(next);
      try {
        await activeBridge.setTheme(next);
      } catch (e) {
        setError(`切换主题失败：${e instanceof Error ? e.message : String(e)}`);
      }
    },
    [activeBridge],
  );

  const handleNeedsPairing = useCallback(() => {
    setError('电脑端拒绝了 token，需要重新配对');
    setStatus(previous => ({...previous, needsPairing: true}));
    setScreen('home');
  }, []);

  useEffect(() => {
    refreshStatus();
    refreshPermissions();
    refreshSettings();
    refreshDevice();
    refreshKeepAlive(true);
    // A background self-check rewrote the snapshot: re-read it on every heartbeat and whenever the
    // app comes back to the foreground, throttled so the bridge is not hit once a second.
    const unsubscribe = activeBridge.onStatus(next => {
      setStatus(next);
      refreshKeepAlive();
    });
    const appStateSubscription = AppState.addEventListener('change', state => {
      if (state === 'active') {
        refreshKeepAlive();
        requestReconcile(false);
      }
    });
    return () => {
      unsubscribe();
      appStateSubscription.remove();
    };
  }, [
    activeBridge,
    refreshStatus,
    refreshPermissions,
    refreshSettings,
    refreshDevice,
    refreshKeepAlive,
    requestReconcile,
  ]);

  // Opening the app while paired is the other half of "back to the foreground": a cold start
  // emits no AppState change, and a deleted day has to be cleaned up without waiting for one.
  useEffect(() => {
    if (paired) {
      requestReconcile(false);
    }
  }, [paired, requestReconcile]);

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

  const handleSelectGuideBrand = useCallback(
    async (brandId: string) => {
      setPreviewBrandId(brandId);
      try {
        setGuideDone(await activeBridge.getGuideProgress(brandId));
      } catch {
        setGuideDone([]);
      }
    },
    [activeBridge],
  );

  const handleToggleGuideStep = useCallback(
    async (stepId: string, done: boolean) => {
      if (!brand) {
        return;
      }
      try {
        await activeBridge.setGuideStepDone(brand.id, stepId, done);
        setGuideDone(await activeBridge.getGuideProgress(brand.id));
      } catch (e) {
        setError(`记录保活步骤失败：${e instanceof Error ? e.message : String(e)}`);
      }
    },
    [activeBridge, brand],
  );

  const handleOpenGuideStep = useCallback(
    async (stepId: string) => {
      if (!brand) {
        return;
      }
      try {
        await activeBridge.openGuideStepIntent(brand.id, stepId);
      } catch (e) {
        setError(`打开设置失败：${e instanceof Error ? e.message : String(e)}`);
      }
    },
    [activeBridge, brand],
  );

  const handleRunSelfCheck = useCallback(async () => {
    setError(null);
    try {
      setKeepAlive(await activeBridge.runSelfCheckNow());
    } catch (e) {
      setError(`自查失败：${e instanceof Error ? e.message : String(e)}`);
    }
    await refreshStatus();
    await refreshPermissions();
  }, [activeBridge, refreshStatus, refreshPermissions]);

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

  if (screen === 'keepalive') {
    return (
      <ThemeProvider theme={tokensFor(theme)}>
        <GuideScreen
          coverUri={coverUri}
          device={device}
          brand={brand}
          previewBrandId={previewBrandId}
          doneSteps={guideDone}
          onSelectBrand={handleSelectGuideBrand}
          onToggleStep={handleToggleGuideStep}
          onOpenStep={handleOpenGuideStep}
          onBack={() => setScreen('home')}
        />
      </ThemeProvider>

    );
  }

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

  if (screen === 'inbox') {
    return (
      <InboxScreen
        client={inboxClient}
        day={yesterdayKey(new Date())}
        theme={theme}
        player={settings === null ? unavailablePlayer() : player}
        onBack={() => setScreen('home')}
        onUnauthorized={handleNeedsPairing}
      />
    );
  }

  if (screen === 'permissions') {
    return (
      <ThemeProvider theme={tokensFor(theme)}>
        <PermissionsScreen
          coverUri={coverUri}
          permissions={permissions}
          onRefresh={() => {
            refreshPermissions();
          }}
          onRequestMic={handleRequestMic}
          onRequestNotification={handleRequestNotification}
          onOpenBatterySettings={handleOpenBatterySettings}
          onOpenGuide={() => setScreen('keepalive')}
          onBack={() => setScreen('home')}
        />
      </ThemeProvider>

    );
  }

  if (screen === 'settings') {
    return (
      <ThemeProvider theme={tokensFor(theme)}>
        <SettingsScreen
          coverUri={coverUri}
          settings={settings}
          serverUrl={serverUrlDraft}
          token={tokenDraft}
          onChangeServerUrl={setServerUrlDraft}
          onChangeToken={setTokenDraft}
          onSave={handleSaveSettings}
          onUnpair={handleUnpair}
          onToggleVad={handleVadToggle}
          themes={themes?.themes ?? []}
          themeId={themeId}
          onSelectTheme={handleSelectTheme}
          onOpenPairing={() => {
            setPairingOutcome(null);
            setScreen('pairing');
          }}
          onBack={() => setScreen('home')}
        />
      </ThemeProvider>

    );
  }

  return (
    <HomeScreen
      status={status}
      permissions={permissions}
      settings={settings}
      error={error}
      coverUri={coverUri}
      inboxClient={inboxClient}
      yesterday={yesterdayKey(new Date())}
      theme={theme}
      keepAlive={keepAlive}
      onRunSelfCheck={handleRunSelfCheck}
      onReconcile={handleReconcile}
      onOpenGuide={() => setScreen('keepalive')}
      onStart={handleStart}
      onPause={handlePause}
      onResume={handleResume}
      onStop={handleStop}
      onOpenInbox={() => setScreen('inbox')}
      onNeedsPairing={handleNeedsPairing}
      onOpenPermissions={() => setScreen('permissions')}
      onOpenSettings={() => setScreen('settings')}
      onOpenPairing={() => setScreen('pairing')}
    />
  );
}
