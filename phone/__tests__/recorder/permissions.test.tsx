import React from 'react';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import {RecorderApp} from '../../src/recorder/RecorderApp';
import {makeFakeBridge, perms} from '../../test-utils/fakeBridge';

describe('权限流程', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('从首页进入权限页，三项按麦克风、通知、电池优化顺序列出', async () => {
    const bridge = makeFakeBridge({
      permissions: perms({
        microphone: false,
        notifications: false,
        batteryOptimizationIgnored: false,
        sdkInt: 34,
      }),
    });

    await render(<RecorderApp bridge={bridge} />);
    await fireEvent.press(await screen.findByTestId('nav-permissions'));

    const steps = await screen.findAllByTestId(/^permission-step-/);
    expect(steps.map(step => step.props.testID)).toEqual([
      'permission-step-microphone',
      'permission-step-notifications',
      'permission-step-battery',
    ]);
  });

  test('拒绝各项时给出逐项降级提示', async () => {
    const bridge = makeFakeBridge({
      permissions: perms({
        microphone: false,
        notifications: false,
        batteryOptimizationIgnored: false,
        sdkInt: 34,
      }),
    });

    await render(<RecorderApp bridge={bridge} />);
    await fireEvent.press(await screen.findByTestId('nav-permissions'));

    expect(
      await screen.findByText('未授权麦克风就无法录音，开始按钮会保持禁用。'),
    ).toBeOnTheScreen();
    expect(
      screen.getByText('通知被关闭：仍会录音，但状态栏看不到正在录音。'),
    ).toBeOnTheScreen();
    expect(
      screen.getByText('系统可能在锁屏后暂停录音，建议把 xpin 设为无限制。'),
    ).toBeOnTheScreen();
  });

  test('麦克风授权按钮走原生请求并在授权后刷新为已允许', async () => {
    const bridge = makeFakeBridge({
      permissions: perms({microphone: false}),
    });

    await render(<RecorderApp bridge={bridge} />);
    await fireEvent.press(await screen.findByTestId('nav-permissions'));
    await screen.findByTestId('permission-step-microphone');

    await fireEvent.press(screen.getByTestId('permission-action-microphone'));

    await waitFor(() =>
      expect(bridge.requestMicPermission).toHaveBeenCalledTimes(1),
    );
    await waitFor(() =>
      expect(
        within(screen.getByTestId('permission-step-microphone')).getByText(
          '已允许',
        ),
      ).toBeOnTheScreen(),
    );
    expect(
      screen.getByTestId('permission-action-microphone'),
    ).toBeDisabled();
  });

  test('通知授权按钮只在 Android 13 及以上出现', async () => {
    const bridge = makeFakeBridge({
      permissions: perms({notifications: false, sdkInt: 34}),
    });
    await render(<RecorderApp bridge={bridge} />);
    await fireEvent.press(await screen.findByTestId('nav-permissions'));
    const action = await screen.findByTestId('permission-action-notifications');
    expect(action).toBeEnabled();

    await fireEvent.press(action);
    await waitFor(() =>
      expect(bridge.requestNotificationPermission).toHaveBeenCalledTimes(1),
    );
    await waitFor(() =>
      expect(
        within(screen.getByTestId('permission-step-notifications')).getByText(
          '已允许',
        ),
      ).toBeOnTheScreen(),
    );
  });

  test('Android 12 及以下通知视为系统默认允许，没有授权按钮', async () => {
    const bridge = makeFakeBridge({
      permissions: perms({notifications: false, sdkInt: 31}),
    });
    await render(<RecorderApp bridge={bridge} />);
    await fireEvent.press(await screen.findByTestId('nav-permissions'));

    expect(await screen.findByText('系统已默认允许')).toBeOnTheScreen();
    expect(screen.queryByTestId('permission-action-notifications')).toBeNull();
  });

  test('Android 17 起多出"本地网络"一步，放在通知与电池优化之间', async () => {
    const bridge = makeFakeBridge({
      permissions: perms({sdkInt: 37, localNetwork: false}),
    });

    await render(<RecorderApp bridge={bridge} />);
    await fireEvent.press(await screen.findByTestId('nav-permissions'));

    const steps = await screen.findAllByTestId(/^permission-step-/);
    expect(steps.map(step => step.props.testID)).toEqual([
      'permission-step-microphone',
      'permission-step-notifications',
      'permission-step-local-network',
      'permission-step-battery',
    ]);
    expect(await screen.findByText('连家里电脑需要这个权限。')).toBeOnTheScreen();
    expect(
      await screen.findByText('没给本地网络权限：手机连不上电脑，录音传不出去。'),
    ).toBeOnTheScreen();
  });

  test('Android 16 及以下没有本地网络这一步', async () => {
    const bridge = makeFakeBridge({permissions: perms({sdkInt: 36})});

    await render(<RecorderApp bridge={bridge} />);
    await fireEvent.press(await screen.findByTestId('nav-permissions'));

    const steps = await screen.findAllByTestId(/^permission-step-/);
    expect(steps.map(step => step.props.testID)).toEqual([
      'permission-step-microphone',
      'permission-step-notifications',
      'permission-step-battery',
    ]);
    expect(screen.queryByTestId('permission-step-local-network')).toBeNull();
  });

  test('电池优化按钮打开系统设置，手动刷新后更新状态', async () => {
    const bridge = makeFakeBridge({
      permissions: perms({batteryOptimizationIgnored: false}),
    });

    await render(<RecorderApp bridge={bridge} />);
    await fireEvent.press(await screen.findByTestId('nav-permissions'));

    await fireEvent.press(await screen.findByTestId('permission-action-battery'));
    await waitFor(() =>
      expect(bridge.openBatteryOptimizationSettings).toHaveBeenCalledTimes(1),
    );

    const callsBefore = bridge.getPermissions.mock.calls.length;
    bridge.setPermissions(perms({batteryOptimizationIgnored: true}));
    await fireEvent.press(screen.getByTestId('permissions-refresh'));
    await waitFor(() =>
      expect(bridge.getPermissions.mock.calls.length).toBeGreaterThan(
        callsBefore,
      ),
    );
    await waitFor(() =>
      expect(
        within(screen.getByTestId('permission-step-battery')).getByText(
          '已允许',
        ),
      ).toBeOnTheScreen(),
    );
  });
});
