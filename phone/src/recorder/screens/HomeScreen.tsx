import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {SelfCheckCard} from '../../keepalive/SelfCheckCard';
import {Card, Notice, PillButton, Screen} from '../components';
import {controlEnabled} from '../controls';
import {InboxEntry} from '../../inbox/InboxEntry';
import type {InboxClient} from '../../inbox/api';
import type {ThemeManifest} from '../../inbox/themeVars';
import {formatDuration, gapReasonLabel, statusLabel} from '../format';
import {colors, fonts, radii, spacing} from '../theme';
import type {
  KeepAliveStatus,
  PermissionStatus,
  RecorderSettings,
  RecorderStatus,
} from '../types';

type Props = {
  status: RecorderStatus;
  permissions: PermissionStatus | null;
  settings: RecorderSettings | null;
  error: string | null;
  /** Cover art of the current theme pack, `null` when no pack is loaded yet. */
  coverUri: string | null;
  /** Yesterday's inbox the home entry previews; `null` when no computer address is set. */
  inboxClient: InboxClient | null;
  yesterday: string;
  theme: ThemeManifest | null;
  keepAlive: KeepAliveStatus;
  onRunSelfCheck: () => void;
  /** Uploads the queue and reconciles today and yesterday with the computer right now (#27 N2). */
  onReconcile: () => void;
  onStart: () => void;
  onPause: () => void;
  onResume: () => void;
  onStop: () => void;
  onOpenPermissions: () => void;
  onOpenSettings: () => void;
  onOpenPairing: () => void;
  onOpenInbox: () => void;
  onNeedsPairing: () => void;
  onOpenGuide: () => void;
};

export function HomeScreen({
  status,
  permissions,
  settings,
  error,
  coverUri,
  inboxClient,
  yesterday,
  theme,
  keepAlive,
  onRunSelfCheck,
  onReconcile,
  onStart,
  onPause,
  onResume,
  onStop,
  onOpenPermissions,
  onOpenSettings,
  onOpenPairing,
  onOpenInbox,
  onNeedsPairing,
  onOpenGuide,
}: Props) {
  const enabled = controlEnabled(status, permissions?.microphone === true);
  const dotStyle =
    status.state === 'recording'
      ? styles.dotRecording
      : status.state === 'paused'
        ? styles.dotPaused
        : styles.dotIdle;
  const gaps = status.recentGaps.slice(0, 5);

  return (
    <Screen title="录音" caption="前台服务常驻通知，分段自动上传" coverUri={coverUri}>
      <Card>
        <View style={styles.ticketRow}>
          <View style={styles.ticketRail} />
          <View style={[styles.dot, dotStyle]} />
          <View style={styles.ticketText}>
            <Text style={styles.ticketTitle}>{statusLabel(status)}</Text>
            <Text style={styles.ticketNumbers}>
              {`已录 ${formatDuration(status.todayRecordedMs)} · 待上传 ${status.pendingUploads} 段`}
            </Text>
          </View>
        </View>
        <View style={styles.metaRow}>
          <Text style={styles.metaText}>{`已上传 ${status.uploadedCount} 段`}</Text>
          <Text style={styles.metaText}>
            {status.batteryPct === null ? '电量 —' : `电量 ${status.batteryPct}%`}
          </Text>
        </View>
      </Card>

      <InboxEntry
        client={inboxClient}
        day={yesterday}
        theme={theme}
        onOpen={onOpenInbox}
        onUnauthorized={onNeedsPairing}
      />

      {status.needsPairing ? (
        <Notice>
          <Text testID="needs-pairing">
            电脑端拒绝了 token，需要重新配对；上传已暂停
          </Text>
        </Notice>
      ) : null}
      {status.needsPairing ? (
        <PillButton
          testID="nav-pairing"
          label="重新配对"
          variant="primary"
          onPress={onOpenPairing}
        />
      ) : null}
      {settings && !settings.serverUrl ? (
        <Notice>未配置服务器地址，分段只保存在手机本地</Notice>
      ) : null}
      {permissions && !permissions.microphone ? (
        <Notice>需要麦克风权限才能开始录音</Notice>
      ) : null}
      {error ? (
        <Notice>
          <Text testID="control-error">{error}</Text>
        </Notice>
      ) : null}

      <SelfCheckCard keepAlive={keepAlive} onRunSelfCheck={onRunSelfCheck} />

      {gaps.length > 0 ? (
        <Card>
          <Text style={styles.gapTitle}>最近的缺口</Text>
          {gaps.map((gap, index) => (
            <Text
              key={`${gap.startedAtMs}-${index}`}
              testID={`gap-${index}`}
              style={styles.gapRow}>
              {`${gapReasonLabel(gap.reason)} · ${formatDuration(gap.endedAtMs - gap.startedAtMs)}`}
            </Text>
          ))}
        </Card>
      ) : null}

      <View style={styles.controls}>
        <PillButton
          testID="control-start"
          label="开始"
          variant="primary"
          enabled={enabled.start}
          onPress={onStart}
        />
        <PillButton
          testID="control-pause"
          label="暂停"
          enabled={enabled.pause}
          onPress={onPause}
        />
        <PillButton
          testID="control-resume"
          label="恢复"
          enabled={enabled.resume}
          onPress={onResume}
        />
        <PillButton
          testID="control-stop"
          label="停止"
          enabled={enabled.stop}
          onPress={onStop}
        />
      </View>

      <PillButton
        testID="nav-keepalive"
        label="保活引导"
        onPress={onOpenGuide}
      />

      {settings?.paired ? (
        <PillButton
          testID="control-reconcile"
          label="立即核对"
          variant="glass"
          onPress={onReconcile}
        />
      ) : null}

      <View style={styles.navRow}>
        <PillButton
          testID="nav-permissions"
          label="权限"
          variant="glass"
          onPress={onOpenPermissions}
          style={styles.navButton}
        />
        <PillButton
          testID="nav-settings"
          label="设置"
          variant="glass"
          onPress={onOpenSettings}
          style={styles.navButton}
        />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  ticketRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
  },
  ticketRail: {
    position: 'absolute',
    left: 6,
    top: -spacing.md,
    bottom: -spacing.md,
    borderLeftWidth: 2,
    borderStyle: 'dashed',
    borderColor: colors.borderSubtle,
  },
  dot: {
    width: 14,
    height: 14,
    borderRadius: radii.pill,
    marginLeft: spacing.sm,
    marginTop: 5,
    borderWidth: 2,
    borderColor: colors.paperRaised,
  },
  dotRecording: {
    backgroundColor: colors.accentPrimary,
  },
  dotPaused: {
    backgroundColor: colors.warning,
  },
  dotIdle: {
    backgroundColor: colors.inkMuted,
  },
  ticketText: {
    flex: 1,
    gap: 2,
  },
  ticketTitle: {
    color: colors.inkPrimary,
    fontFamily: fonts.serif,
    fontSize: 20,
    fontWeight: '600',
  },
  ticketNumbers: {
    color: colors.inkMuted,
    fontFamily: fonts.mono,
    fontSize: 13,
  },
  metaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: spacing.sm,
    paddingLeft: spacing.lg + spacing.xs,
  },
  metaText: {
    color: colors.inkMuted,
    fontFamily: fonts.mono,
    fontSize: 12,
  },
  controls: {
    gap: spacing.sm,
  },
  gapTitle: {
    color: colors.inkMuted,
    fontSize: 12,
    marginBottom: 4,
  },
  gapRow: {
    color: colors.inkPrimary,
    fontFamily: fonts.mono,
    fontSize: 12,
  },
  navRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  navButton: {
    flex: 1,
  },
});
