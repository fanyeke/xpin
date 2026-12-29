import React from 'react';
import {Alert} from 'react-native';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import {RecorderApp} from '../../src/recorder/RecorderApp';
import {makeFakeBridge, perms, statusOf} from '../../test-utils/fakeBridge';

describe('控制按钮', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('空闲且已授权时只有开始可用', async () => {
    const bridge = makeFakeBridge({
      status: statusOf({state: 'idle'}),
      permissions: perms({microphone: true}),
    });

    await render(<RecorderApp bridge={bridge} />);

    const start = await screen.findByTestId('control-start');
    await waitFor(() => expect(start).toBeEnabled());
    expect(screen.getByTestId('control-pause')).toBeDisabled();
    expect(screen.getByTestId('control-resume')).toBeDisabled();
    expect(screen.getByTestId('control-stop')).toBeDisabled();

    await fireEvent.press(start);
    await waitFor(() => expect(bridge.start).toHaveBeenCalledTimes(1));
  });

  test('没有麦克风权限时开始禁用并给出提示', async () => {
    const bridge = makeFakeBridge({
      status: statusOf({state: 'idle'}),
      permissions: perms({microphone: false}),
    });

    await render(<RecorderApp bridge={bridge} />);

    expect(
      await screen.findByText('需要麦克风权限才能开始录音'),
    ).toBeOnTheScreen();
    expect(screen.getByTestId('control-start')).toBeDisabled();
    await fireEvent.press(screen.getByTestId('control-start'));
    expect(bridge.start).not.toHaveBeenCalled();
  });

  test('录音中时暂停和停止可用，开始和恢复禁用', async () => {
    const bridge = makeFakeBridge({
      status: statusOf({state: 'recording'}),
      permissions: perms({microphone: true}),
    });

    await render(<RecorderApp bridge={bridge} />);
    await screen.findByText('录音中');

    expect(screen.getByTestId('control-start')).toBeDisabled();
    expect(screen.getByTestId('control-resume')).toBeDisabled();
    expect(screen.getByTestId('control-pause')).toBeEnabled();
    expect(screen.getByTestId('control-stop')).toBeEnabled();

    await fireEvent.press(screen.getByTestId('control-pause'));
    await waitFor(() => expect(bridge.pause).toHaveBeenCalledTimes(1));
  });

  test('暂停时恢复和停止可用，暂停禁用', async () => {
    const bridge = makeFakeBridge({
      status: statusOf({state: 'paused', pauseReason: 'call'}),
      permissions: perms({microphone: true}),
    });

    await render(<RecorderApp bridge={bridge} />);
    await screen.findByText('来电暂停');

    expect(screen.getByTestId('control-pause')).toBeDisabled();
    expect(screen.getByTestId('control-start')).toBeDisabled();
    expect(screen.getByTestId('control-resume')).toBeEnabled();
    expect(screen.getByTestId('control-stop')).toBeEnabled();

    await fireEvent.press(screen.getByTestId('control-resume'));
    await waitFor(() => expect(bridge.resume).toHaveBeenCalledTimes(1));
  });

  test('已停止后可以重新开始', async () => {
    const bridge = makeFakeBridge({
      status: statusOf({state: 'stopped'}),
      permissions: perms({microphone: true}),
    });

    await render(<RecorderApp bridge={bridge} />);
    await screen.findByText('已停止');

    const start = screen.getByTestId('control-start');
    await waitFor(() => expect(start).toBeEnabled());
    expect(screen.getByTestId('control-pause')).toBeDisabled();
    expect(screen.getByTestId('control-resume')).toBeDisabled();
    expect(screen.getByTestId('control-stop')).toBeDisabled();
  });

  test('停止需要二次确认，取消时不停止', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const bridge = makeFakeBridge({
      status: statusOf({state: 'recording'}),
      permissions: perms({microphone: true}),
    });

    await render(<RecorderApp bridge={bridge} />);
    await screen.findByText('录音中');

    await fireEvent.press(screen.getByTestId('control-stop'));

    expect(alertSpy).toHaveBeenCalledTimes(1);
    const buttons = alertSpy.mock.calls[0][2] ?? [];
    const cancel = buttons.find(button => button.text === '取消');
    const confirm = buttons.find(button => button.text === '停止');
    expect(cancel).toBeDefined();
    expect(confirm).toBeDefined();

    cancel?.onPress?.();
    expect(bridge.stop).not.toHaveBeenCalled();

    confirm?.onPress?.();
    await waitFor(() => expect(bridge.stop).toHaveBeenCalledTimes(1));
  });

  test('启动被原生拒绝时显示错误提示', async () => {
    const bridge = makeFakeBridge({
      status: statusOf({state: 'idle'}),
      permissions: perms({microphone: true}),
    });
    bridge.start.mockRejectedValueOnce(
      new Error('microphone permission required'),
    );

    await render(<RecorderApp bridge={bridge} />);
    const start = await screen.findByTestId('control-start');
    await waitFor(() => expect(start).toBeEnabled());

    await fireEvent.press(start);

    expect(
      await screen.findByText('启动失败：microphone permission required'),
    ).toBeOnTheScreen();
  });
});
