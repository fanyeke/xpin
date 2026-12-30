import React from 'react';
import {StyleSheet, View} from 'react-native';
import {PillButton, Screen} from '../components';
import {GlassButton} from '../../ui/GlassButton';
import {Sans} from '../../ui/text';
import {useTheme} from '../../ui/theme';
import {radii, shared, spacing} from '../../ui/tokens';
import type {PermissionStatus} from '../types';

type Props = {
  permissions: PermissionStatus | null;
  onRefresh: () => void;
  onRequestMic: () => void;
  onRequestNotification: () => void;
  onOpenBatterySettings: () => void;
  onOpenGuide: () => void;
  /** Cover art of the current pack; `null` falls back to the bundled 星夜列车 cover. */
  coverUri?: string | null;
  onBack: () => void;
};

type Step = {
  key: string;
  title: string;
  explanation: string;
  granted: boolean;
  statusText: string;
  actionLabel: string | null;
  onAction: () => void;
  degrade: string | null;
};

function buildSteps(props: PermissionsScreenProps): Step[] {
  const {permissions, onRequestMic, onRequestNotification, onOpenBatterySettings} = props;
  const microphoneGranted = permissions?.microphone === true;
  const notificationsGranted = permissions?.notifications === true;
  const batteryIgnored = permissions?.batteryOptimizationIgnored === true;
  const sdkInt = permissions?.sdkInt ?? 0;
  const notificationSupported = sdkInt >= 33;
  const localNetworkSupported = sdkInt >= 37;
  const localNetworkGranted = permissions?.localNetwork === true;

  const microphone: Step = {
    key: 'microphone',
    title: '麦克风',
    explanation: '录音由麦克风采集，前台服务运行期间一直使用。',
    granted: microphoneGranted,
    statusText: microphoneGranted ? '已允许' : '未允许',
    actionLabel: '允许麦克风',
    onAction: onRequestMic,
    degrade: microphoneGranted ? null : '未授权麦克风就无法录音，开始按钮会保持禁用。',
  };

  const notifications: Step = {
    key: 'notifications',
    title: '通知',
    explanation: 'Android 13 起要授权通知，状态栏才会显示录音中、已暂停和待上传数。',
    granted: notificationSupported ? notificationsGranted : true,
    statusText: notificationSupported
      ? notificationsGranted
        ? '已允许'
        : '未允许'
      : '系统已默认允许',
    actionLabel: notificationSupported ? '允许通知' : null,
    onAction: onRequestNotification,
    degrade:
      notificationSupported && !notificationsGranted
        ? '通知被关闭：仍会录音，但状态栏看不到正在录音。'
        : null,
  };

  const localNetwork: Step = {
    key: 'local-network',
    title: '本地网络',
    explanation: '连家里电脑需要这个权限。',
    granted: localNetworkSupported ? localNetworkGranted : true,
    statusText: localNetworkSupported
      ? localNetworkGranted
        ? '已允许'
        : '未允许'
      : '系统不需要',
    actionLabel: null,
    onAction: () => {},
    degrade:
      localNetworkSupported && !localNetworkGranted
        ? '没给本地网络权限：手机连不上电脑，录音传不出去。'
        : null,
  };

  const battery: Step = {
    key: 'battery',
    title: '电池优化',
    explanation: '把 xpin 设为无限制，锁屏后系统才不会停掉录音服务。',
    granted: batteryIgnored,
    statusText: batteryIgnored ? '已允许' : '未允许',
    actionLabel: '去设置',
    onAction: onOpenBatterySettings,
    degrade: batteryIgnored ? null : '系统可能在锁屏后暂停录音，建议把 xpin 设为无限制。',
  };

  return localNetworkSupported
    ? [microphone, notifications, localNetwork, battery]
    : [microphone, notifications, battery];
}

type PermissionsScreenProps = Props;

/**
 * Permissions: one group on the sunken paper tone, rows told apart by white space and a hairline,
 * not by a bordered card per step (design/DESIGN.md「Do's and Don'ts」: 不要细直角框堆叠).
 */
export function PermissionsScreen(props: Props) {
  const tokens = useTheme();
  const steps = buildSteps(props);
  return (
    <Screen
      title="权限"
      caption="逐项授权，拒绝时会说明降级后果"
      coverUri={props.coverUri ?? null}
      onBack={props.onBack}>
      <View style={[styles.group, {backgroundColor: tokens.paper2, borderRadius: radii.card}]}>
        {steps.map((step, index) => (
          <View
            key={step.key}
            testID={`permission-step-${step.key}`}
            style={[styles.step, index > 0 && {borderTopWidth: 1, borderTopColor: tokens.line}]}>
            <View style={styles.headerRow}>
              <Sans bold color={tokens.ink} style={styles.stepTitle}>
                {step.title}
              </Sans>
              <Sans
                role="caption"
                bold
                color={step.granted ? shared.successInk : tokens.muted}>
                {step.statusText}
              </Sans>
            </View>
            <Sans role="caption" color={tokens.muted}>
              {step.explanation}
            </Sans>
            {step.degrade ? (
              <Sans role="label" color={tokens.accent}>
                {step.degrade}
              </Sans>
            ) : null}
            {step.actionLabel ? (
              <GlassButton
                testID={`permission-action-${step.key}`}
                label={step.actionLabel}
                height={40}
                compact
                disabled={step.granted}
                onPress={step.onAction}
                style={styles.action}
              />
            ) : null}
          </View>
        ))}
      </View>
      <PillButton testID="permissions-refresh" label="刷新状态" onPress={props.onRefresh} />
      <PillButton
        testID="permissions-to-guide"
        label="下一步：按机型保活引导"
        variant="primary"
        onPress={props.onOpenGuide}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  group: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
  },
  step: {
    paddingVertical: spacing.md,
    gap: spacing.sm,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  stepTitle: {
    flex: 1,
  },
  action: {
    alignSelf: 'flex-start',
  },
});
