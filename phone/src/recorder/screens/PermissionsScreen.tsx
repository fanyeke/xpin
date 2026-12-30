import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {Card, Notice, PillButton, Screen} from '../components';
import {colors} from '../theme';
import type {PermissionStatus} from '../types';

type Props = {
  permissions: PermissionStatus | null;
  onRefresh: () => void;
  onRequestMic: () => void;
  onRequestNotification: () => void;
  onOpenBatterySettings: () => void;
  onOpenGuide: () => void;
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

function buildSteps(props: Props): Step[] {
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

export function PermissionsScreen(props: Props) {
  const steps = buildSteps(props);
  return (
    <Screen title="权限" caption="逐项授权，拒绝时会说明降级后果" onBack={props.onBack}>
      {steps.map(step => (
        <View key={step.key} testID={`permission-step-${step.key}`}>
          <Card>
            <View style={styles.headerRow}>
              <Text style={styles.stepTitle}>{step.title}</Text>
              <Text style={[styles.status, step.granted ? styles.statusOk : styles.statusWarn]}>
                {step.statusText}
              </Text>
            </View>
            <Text style={styles.explanation}>{step.explanation}</Text>
            {step.degrade ? (
              <Notice>
                <Text>{step.degrade}</Text>
              </Notice>
            ) : null}
            {step.actionLabel ? (
              <PillButton
                testID={`permission-action-${step.key}`}
                label={step.actionLabel}
                enabled={!step.granted}
                onPress={step.onAction}
              />
            ) : null}
          </Card>
        </View>
      ))}
      <PillButton
        testID="permissions-refresh"
        label="刷新状态"
        onPress={props.onRefresh}
      />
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
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  stepTitle: {
    color: colors.inkPrimary,
    fontSize: 16,
    fontWeight: '600',
  },
  status: {
    fontSize: 13,
    fontWeight: '600',
  },
  statusOk: {
    color: colors.successInk,
  },
  statusWarn: {
    color: colors.inkMuted,
  },
  explanation: {
    color: colors.inkMuted,
    fontSize: 13,
    lineHeight: 20,
  },
});
