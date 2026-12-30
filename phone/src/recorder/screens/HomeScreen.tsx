import React from 'react';
import {StyleSheet, View, useWindowDimensions} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {SelfCheckCard} from '../../keepalive/SelfCheckCard';
import {Card, Notice, PillButton} from '../components';
import {controlEnabled} from '../controls';
import {InboxEntry} from '../../inbox/InboxEntry';
import type {InboxClient} from '../../inbox/api';
import type {ThemeManifest} from '../../inbox/themeVars';
import {GlassButton} from '../../ui/GlassButton';
import {Metrics} from '../../ui/Metrics';
import {Screen} from '../../ui/Screen';
import {Mono, Sans, Serif} from '../../ui/text';
import {ThemeProvider, tokensFor, useTheme} from '../../ui/theme';
import {Ticket, type TicketTone} from '../../ui/Ticket';
import {shared, spacing} from '../../ui/tokens';
import {formatDuration, gapReasonLabel, statusLabel} from '../format';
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

type ControlName = 'start' | 'pause' | 'resume' | 'stop';

const CONTROL_LABELS: Record<ControlName, string> = {
  start: '开始',
  pause: '暂停',
  resume: '恢复',
  stop: '停止',
};

/** Height of the record control row; the sheet's bottom padding clears it plus the safe area. */
export const CONTROL_ROW_HEIGHT = 44;

/** 三个次级入口（保活引导 / 权限 / 设置）并排：紧凑档，四个字不折行。 */
const NAV_ROW_HEIGHT = 40;

function toneOf(status: RecorderStatus): TicketTone {
  if (status.state === 'recording') return 'recording';
  if (status.state === 'paused') return 'paused';
  if (status.state === 'stopped') return 'stopped';
  return 'idle';
}

/** The one verb of the current state: it gets the accent pill, the others stay glass. */
function mainControlOf(status: RecorderStatus): ControlName {
  if (status.state === 'recording') return 'pause';
  if (status.state === 'paused') return 'resume';
  return 'start';
}

/**
 * Home screen (design/index.html #p1, #p4 for the paused state): the cover fills the screen, the
 * status ticket floats on the sky, the paper sheet carries yesterday's inbox, and the bottom bar is
 * the recording controls one row tall. The four controls are always rendered — each one is enabled
 * or disabled by `controlEnabled`, so the row never hides what you can do next.
 */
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
  const {height} = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const enabled = controlEnabled(status, permissions?.microphone === true);
  const main = mainControlOf(status);
  const gaps = status.recentGaps.slice(0, 5);
  const paused = status.state === 'paused';
  const sheetTop = Math.round(height * 0.474);

  const handlers: Record<ControlName, () => void> = {
    start: onStart,
    pause: onPause,
    resume: onResume,
    stop: onStop,
  };

  return (
    <ThemeProvider theme={tokensFor(theme)}>
      <Screen
        fade={paused ? 'dim' : 'home'}
        coverUri={coverUri}
        sheetTop={sheetTop}
        scroll
        coverTestID="cover-image"
        header={
          <View style={styles.header}>
            <Ticket
              testID="status-ticket"
              tone={toneOf(status)}
              title={statusLabel(status)}
              subtitle={`已录 ${formatDuration(status.todayRecordedMs)} · 待上传 ${status.pendingUploads} 段`}
            />
          </View>
        }
        bottomBar={
          <View style={styles.controls}>
            {(['start', 'pause', 'resume', 'stop'] as ControlName[]).map(name => (
              <GlassButton
                key={name}
                testID={`control-${name}`}
                label={CONTROL_LABELS[name]}
                height={CONTROL_ROW_HEIGHT}
                compact
                variant={name === main && enabled[name] ? 'primary' : 'glass'}
                disabled={!enabled[name]}
                onPress={handlers[name]}
                style={styles.control}
              />
            ))}
          </View>
        }
        contentStyle={[
          styles.sheet,
          // 纸面滚到底时，最后一行要停在按钮区上面：留出整条按钮区（控件 + 安全区 + 类内边距），
          // 再多留一段空白，按钮下面才不会透出文字。
          {paddingBottom: insets.bottom + CONTROL_ROW_HEIGHT + spacing.lg + spacing.lg},
        ]}>
        <SheetBody
          status={status}
          paused={paused}
          gaps={gaps}
          error={error}
          settings={settings}
          permissions={permissions}
          keepAlive={keepAlive}
          inboxClient={inboxClient}
          yesterday={yesterday}
          theme={theme}
          onRunSelfCheck={onRunSelfCheck}
          onReconcile={onReconcile}
          onOpenInbox={onOpenInbox}
          onNeedsPairing={onNeedsPairing}
          onOpenPairing={onOpenPairing}
          onOpenGuide={onOpenGuide}
          onOpenPermissions={onOpenPermissions}
          onOpenSettings={onOpenSettings}
        />
      </Screen>
    </ThemeProvider>
  );
}

type BodyProps = {
  status: RecorderStatus;
  paused: boolean;
  gaps: RecorderStatus['recentGaps'];
  error: string | null;
  settings: RecorderSettings | null;
  permissions: PermissionStatus | null;
  keepAlive: KeepAliveStatus;
  inboxClient: InboxClient | null;
  yesterday: string;
  theme: ThemeManifest | null;
  onRunSelfCheck: () => void;
  onReconcile: () => void;
  onOpenInbox: () => void;
  onNeedsPairing: () => void;
  onOpenPairing: () => void;
  onOpenGuide: () => void;
  onOpenPermissions: () => void;
  onOpenSettings: () => void;
};

function SheetBody({
  status,
  paused,
  gaps,
  error,
  settings,
  permissions,
  keepAlive,
  inboxClient,
  yesterday,
  theme,
  onRunSelfCheck,
  onReconcile,
  onOpenInbox,
  onNeedsPairing,
  onOpenPairing,
  onOpenGuide,
  onOpenPermissions,
  onOpenSettings,
}: BodyProps) {
  const tokens = useTheme();
  return (
    <>
      {paused ? (
        <View testID="paused-block" style={styles.paused}>
          <Serif role="title" color={tokens.ink}>
            暂停期间
          </Serif>
          <Sans role="caption" color={tokens.muted}>
            不采集　不写文件　不上传
          </Sans>
          <Sans role="caption" color={tokens.muted}>
            恢复后另起一段，并在时间轴记一笔。
          </Sans>
        </View>
      ) : null}

      {status.needsPairing ? (
        <Notice>
          <Sans testID="needs-pairing" role="caption" color={tokens.muted}>
            电脑端拒绝了 token，需要重新配对；上传已暂停
          </Sans>
        </Notice>
      ) : null}
      {status.needsPairing ? (
        <GlassButton
          testID="nav-pairing"
          label="重新配对"
          variant="primary"
          onPress={onOpenPairing}
        />
      ) : null}
      {settings && !settings.serverUrl ? (
        <Notice>
          <Sans role="caption" color={tokens.muted}>
            未配置服务器地址，分段只保存在手机本地
          </Sans>
        </Notice>
      ) : null}
      {permissions && !permissions.microphone ? (
        <Notice>
          <Sans role="caption" color={tokens.muted}>
            需要麦克风权限才能开始录音
          </Sans>
        </Notice>
      ) : null}
      {error ? (
        <Notice>
          <Sans testID="control-error" role="caption" color={tokens.muted}>
            {error}
          </Sans>
        </Notice>
      ) : null}

      <InboxEntry
        client={inboxClient}
        day={yesterday}
        theme={theme}
        onOpen={onOpenInbox}
        onUnauthorized={onNeedsPairing}
        metrics={
          // 设计稿的顺序：标题 → 扇形预览 → 指标条 → 按钮。指标条与设备一行都在纸面里，
          // 画上只留车票。
          <View style={styles.metricsSlot}>
            <Metrics
              testID="status-metrics"
              items={[
                {value: formatDuration(status.todayRecordedMs), label: '今天录音'},
                {value: String(status.pendingUploads), label: '待上传'},
                {value: String(status.recentGaps.length), label: '今天缺口'},
              ]}
            />
            <View style={styles.metaRow}>
              <Mono size={11} color={tokens.muted}>
                {`已上传 ${status.uploadedCount} 段`}
              </Mono>
              <Mono size={11} color={tokens.muted}>
                {status.batteryPct === null ? '电量 —' : `电量 ${status.batteryPct}%`}
              </Mono>
            </View>
          </View>
        }
      />

      <SelfCheckCard keepAlive={keepAlive} onRunSelfCheck={onRunSelfCheck} />

      {gaps.length > 0 ? (
        <Card>
          <Sans role="label" color={tokens.muted}>
            最近的缺口
          </Sans>
          {gaps.map((gap, index) => (
            <Sans
              key={`${gap.startedAtMs}-${index}`}
              testID={`gap-${index}`}
              role="label"
              color={tokens.ink}
              style={styles.gapRow}>
              {`${gapReasonLabel(gap.reason)} · ${formatDuration(gap.endedAtMs - gap.startedAtMs)}`}
            </Sans>
          ))}
        </Card>
      ) : null}

      {settings?.paired ? (
        <PillButton
          testID="control-reconcile"
          label="立即核对"
          variant="glass"
          onPress={onReconcile}
        />
      ) : null}

      <View style={styles.navRow}>
        {(
          [
            ['nav-keepalive', '保活引导', onOpenGuide],
            ['nav-permissions', '权限', onOpenPermissions],
            ['nav-settings', '设置', onOpenSettings],
          ] as Array<[string, string, () => void]>
        ).map(([testID, label, onPress]) => (
          <GlassButton
            key={testID}
            testID={testID}
            label={label}
            height={NAV_ROW_HEIGHT}
            compact
            onPress={onPress}
            style={styles.navButton}
          />
        ))}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  header: {
    marginTop: 44,
    gap: spacing.sm,
  },
  metaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.xs,
  },
  metricsSlot: {
    gap: spacing.sm,
    marginTop: spacing.sm,
    marginBottom: spacing.xs,
  },
  sheet: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    gap: spacing.md,
  },
  paused: {
    gap: spacing.xs,
  },
  gapRow: {
    marginTop: 2,
  },
  controls: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  control: {
    flex: 1,
  },
  navRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  navButton: {
    flex: 1,
  },
});
