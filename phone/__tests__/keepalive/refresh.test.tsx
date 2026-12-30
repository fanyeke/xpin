import React from 'react';
import {act, render, screen} from '@testing-library/react-native';
import {RecorderApp} from '../../src/recorder/RecorderApp';
import {keepAliveOf, makeFakeBridge, selfCheckOf, statusOf} from '../../test-utils/fakeBridge';
import {KEEP_ALIVE_REFRESH_MS, shouldRefreshKeepAlive} from '../../src/keepalive/refresh';

function clock(hour: number, minute: number): number {
  return new Date(2026, 11, 30, hour, minute, 0).getTime();
}

describe('自查卡片的刷新节奏', () => {
  test('第一次一定刷新，30 秒内不重复，超过 30 秒再刷', () => {
    expect(shouldRefreshKeepAlive(null, 1_000)).toBe(true);
    expect(shouldRefreshKeepAlive(1_000, 1_000 + KEEP_ALIVE_REFRESH_MS - 1)).toBe(false);
    expect(shouldRefreshKeepAlive(1_000, 1_000 + KEEP_ALIVE_REFRESH_MS)).toBe(true);
  });

  test('后台自查写了新结果后，心跳事件把首页卡片刷新出来', async () => {
    const base = clock(7, 10);
    const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(base);
    const bridge = makeFakeBridge({
      status: statusOf({state: 'recording'}),
      keepAlive: keepAliveOf({selfCheck: selfCheckOf({ts: clock(7, 3)})}),
    });

    await render(<RecorderApp bridge={bridge} />);
    expect(await screen.findByText('上次自查 07:03 · 5/5 正常')).toBeOnTheScreen();
    const afterMount = bridge.getKeepAliveStatus.mock.calls.length;

    // The 15 minute worker wrote a newer check while nobody touched the app.
    bridge.getKeepAliveStatus.mockResolvedValue(
      keepAliveOf({selfCheck: selfCheckOf({ts: clock(7, 12)})}),
    );

    await act(async () => {
      bridge.emitStatus(statusOf({state: 'recording', todayRecordedMs: 1_000}));
    });
    expect(bridge.getKeepAliveStatus.mock.calls.length).toBe(afterMount);

    nowSpy.mockReturnValue(base + KEEP_ALIVE_REFRESH_MS + 1_000);
    await act(async () => {
      bridge.emitStatus(statusOf({state: 'recording', todayRecordedMs: 2_000}));
    });

    expect(await screen.findByText('上次自查 07:12 · 5/5 正常')).toBeOnTheScreen();
    expect(bridge.getKeepAliveStatus.mock.calls.length).toBeGreaterThan(afterMount);
    nowSpy.mockRestore();
  });
});
