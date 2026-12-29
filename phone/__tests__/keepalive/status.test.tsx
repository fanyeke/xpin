import React from 'react';
import {fireEvent, render, screen, waitFor} from '@testing-library/react-native';
import {RecorderApp} from '../../src/recorder/RecorderApp';
import {
  keepAliveOf,
  makeFakeBridge,
  selfCheckOf,
  statusOf,
} from '../../test-utils/fakeBridge';
import {formatClock, healthEventLabel, selfCheckSummary} from '../../src/keepalive/format';

/** Local wall clock, so the expected "07:12" holds in any timezone. */
function clock(hour: number, minute: number): number {
  return new Date(2026, 11, 30, hour, minute, 0).getTime();
}

describe('自查摘要与事件文案', () => {
  test('摘要写成 上次自查 HH:MM · N/M 正常', () => {
    const snapshot = selfCheckOf({ts: clock(7, 12), passed: 4, total: 5, ok: false});
    expect(selfCheckSummary(snapshot)).toBe('上次自查 07:12 · 4/5 正常');
  });

  test('没有自查记录时说明还没查过', () => {
    expect(selfCheckSummary(selfCheckOf({hasResult: false}))).toBe('还没自查过');
  });

  test('事件类型各有中文说法，时间按本地时分显示', () => {
    expect(healthEventLabel('killed')).toBe('进程被杀');
    expect(healthEventLabel('booted')).toBe('开机');
    expect(healthEventLabel('selfcheck')).toBe('自查');
    expect(formatClock(clock(7, 3))).toBe('07:03');
  });
});

describe('状态页自查摘要', () => {
  test('显示上次自查摘要，4/5 正常说明有一项没过', async () => {
    const bridge = makeFakeBridge({
      status: statusOf({state: 'recording'}),
      keepAlive: keepAliveOf({
        selfCheck: selfCheckOf({
          ts: clock(7, 12),
          ok: false,
          passed: 4,
          total: 5,
          checks: [
            {name: 'service', passed: true},
            {name: 'notification', passed: false},
            {name: 'battery_optimization', passed: true},
            {name: 'recent_segment', passed: true},
            {name: 'battery', passed: true},
          ],
        }),
      }),
    });

    await render(<RecorderApp bridge={bridge} />);

    expect(await screen.findByText('上次自查 07:12 · 4/5 正常')).toBeOnTheScreen();
    expect(screen.getByTestId('selfcheck-failures')).toBeOnTheScreen();
  });

  test('还没自查过时给出占位文案', async () => {
    const bridge = makeFakeBridge({
      keepAlive: keepAliveOf({selfCheck: selfCheckOf({hasResult: false})}),
    });

    await render(<RecorderApp bridge={bridge} />);

    expect(await screen.findByText('还没自查过')).toBeOnTheScreen();
    expect(screen.queryByTestId('selfcheck-failures')).toBeNull();
  });

  test('列出最近事件', async () => {
    const bridge = makeFakeBridge({
      keepAlive: keepAliveOf({
        selfCheck: selfCheckOf({ts: clock(7, 12)}),
        events: [
          {ts: clock(7, 12), type: 'selfcheck', ok: true},
          {ts: clock(7, 3), type: 'killed', ok: false},
        ],
      }),
    });

    await render(<RecorderApp bridge={bridge} />);

    expect(await screen.findByText('07:12 自查正常')).toBeOnTheScreen();
    expect(screen.getByText('07:03 进程被杀')).toBeOnTheScreen();
  });

  test('点立即自查走原生自查，并用返回结果刷新摘要', async () => {
    const bridge = makeFakeBridge({
      keepAlive: keepAliveOf({selfCheck: selfCheckOf({hasResult: false})}),
    });
    bridge.runSelfCheckNow.mockResolvedValue(
      keepAliveOf({
        selfCheck: selfCheckOf({ts: clock(9, 5), passed: 5, total: 5, ok: true}),
      }),
    );

    await render(<RecorderApp bridge={bridge} />);
    await screen.findByText('还没自查过');

    await fireEvent.press(screen.getByTestId('selfcheck-run'));

    await waitFor(() => expect(bridge.runSelfCheckNow).toHaveBeenCalledTimes(1));
    expect(
      await screen.findByText('上次自查 09:05 · 5/5 正常'),
    ).toBeOnTheScreen();
    expect(screen.queryByTestId('selfcheck-failures')).toBeNull();
  });

  test('异常项用中文列出来', async () => {
    const bridge = makeFakeBridge({
      keepAlive: keepAliveOf({
        selfCheck: selfCheckOf({
          ok: false,
          passed: 2,
          total: 5,
          checks: [
            {name: 'service', passed: false},
            {name: 'notification', passed: false},
            {name: 'battery_optimization', passed: false},
            {name: 'recent_segment', passed: true},
            {name: 'battery', passed: true},
          ],
        }),
      }),
    });

    await render(<RecorderApp bridge={bridge} />);

    expect(await screen.findByTestId('selfcheck-failures')).toBeOnTheScreen();
    expect(screen.getByText(/前台服务没在运行/)).toBeOnTheScreen();
    expect(screen.getByText(/常驻通知不在通知栏/)).toBeOnTheScreen();
    expect(screen.getByText(/未加入电池优化白名单/)).toBeOnTheScreen();
  });
});
