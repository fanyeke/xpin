import React from 'react';
import {AppState} from 'react-native';
import {act, fireEvent, render, screen, waitFor} from '@testing-library/react-native';
import {RecorderApp} from '../../src/recorder/RecorderApp';
import {makeFakeBridge, statusOf} from '../../test-utils/fakeBridge';
import {
  RECONCILE_INTERVAL_MS,
  shouldRequestReconcile,
} from '../../src/recorder/reconcile';

const paired = {
  serverUrl: 'http://10.0.2.2:8790',
  token: 'paired-token',
  deviceId: 'dev-1',
  vadEnabled: true,
  cleanupAfterHours: 24,
  paired: true,
  theme: '',
};

/** The `change` listener RecorderApp registered on AppState (the RN jest mock records the calls). */
function appStateListener(): (state: string) => void {
  const calls = (AppState.addEventListener as unknown as jest.Mock).mock.calls.filter(
    call => call[0] === 'change',
  );
  const last = calls[calls.length - 1];
  return last[1] as (state: string) => void;
}

async function backToForeground() {
  await act(async () => {
    appStateListener()('active');
  });
}

describe('停止态核对的触发节奏', () => {
  test('第一次一定触发，60 秒内不重复，超过 60 秒再触发', () => {
    expect(shouldRequestReconcile(null, 1_000)).toBe(true);
    expect(shouldRequestReconcile(1_000, 1_000 + RECONCILE_INTERVAL_MS - 1)).toBe(false);
    expect(shouldRequestReconcile(1_000, 1_000 + RECONCILE_INTERVAL_MS)).toBe(true);
  });

  test('回前台且已配对时调用 reconcileNow，60 秒内不重复', async () => {
    const base = new Date(2026, 11, 30, 9, 30, 0).getTime();
    const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(base);
    const bridge = makeFakeBridge({settings: paired, status: statusOf({state: 'stopped'})});

    await render(<RecorderApp bridge={bridge} />);
    // 打开 App（已配对）就先核对一次：重开 App 也走同一条入口。
    await waitFor(() => expect(bridge.reconcileNow).toHaveBeenCalledTimes(1));

    await backToForeground();
    expect(bridge.reconcileNow).toHaveBeenCalledTimes(1);

    nowSpy.mockReturnValue(base + RECONCILE_INTERVAL_MS + 1);
    await backToForeground();
    expect(bridge.reconcileNow).toHaveBeenCalledTimes(2);
    nowSpy.mockRestore();
  });

  test('没配对时回前台不触发核对', async () => {
    const bridge = makeFakeBridge({status: statusOf({state: 'idle'})});

    await render(<RecorderApp bridge={bridge} />);
    await screen.findByText('未录音');

    await backToForeground();
    expect(bridge.reconcileNow).not.toHaveBeenCalled();
  });

  test('原生拒绝（后台或 token 过期）不打断界面，下一次回前台还会再试', async () => {
    const base = new Date(2026, 11, 30, 9, 30, 0).getTime();
    const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(base);
    const bridge = makeFakeBridge({settings: paired});
    bridge.reconcileNow.mockRejectedValueOnce(new Error('reconcileNow must be called from a visible activity'));

    await render(<RecorderApp bridge={bridge} />);
    await waitFor(() => expect(bridge.reconcileNow).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('control-error')).toBeNull();

    // 失败没有占用节流窗口：紧接着回到前台就再试一次。
    await backToForeground();
    expect(bridge.reconcileNow).toHaveBeenCalledTimes(2);
    nowSpy.mockRestore();
  });
});

describe('首页的立即核对按钮', () => {
  test('已配对时显示，点一下就调用 reconcileNow，且不受 60 秒节流限制', async () => {
    const base = new Date(2026, 11, 30, 9, 30, 0).getTime();
    const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(base);
    const bridge = makeFakeBridge({settings: paired});

    await render(<RecorderApp bridge={bridge} />);
    await waitFor(() => expect(bridge.reconcileNow).toHaveBeenCalledTimes(1));

    const button = await screen.findByTestId('control-reconcile');
    await fireEvent.press(button);

    await waitFor(() => expect(bridge.reconcileNow).toHaveBeenCalledTimes(2));
    nowSpy.mockRestore();
  });

  test('没配对时首页不显示立即核对', async () => {
    const bridge = makeFakeBridge();

    await render(<RecorderApp bridge={bridge} />);
    await screen.findByText('未录音');

    expect(screen.queryByTestId('control-reconcile')).toBeNull();
  });

  test('立即核对失败会显示错误', async () => {
    const bridge = makeFakeBridge({settings: paired});
    bridge.reconcileNow.mockRejectedValueOnce(new Error('reconcileNow must be called from a visible activity'));

    await render(<RecorderApp bridge={bridge} />);
    await screen.findByTestId('control-reconcile');
    bridge.reconcileNow.mockRejectedValueOnce(new Error('服务起不来'));

    await fireEvent.press(screen.getByTestId('control-reconcile'));

    expect(await screen.findByTestId('control-error')).toBeOnTheScreen();
    expect(screen.getByText(/立即核对失败：服务起不来/)).toBeOnTheScreen();
  });
});
