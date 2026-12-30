import React from 'react';
import {StyleSheet} from 'react-native';
import {render, screen} from '@testing-library/react-native';
import {RecorderApp} from '../../src/recorder/RecorderApp';
import {CONTROL_ROW_HEIGHT} from '../../src/recorder/screens/HomeScreen';
import {spacing} from '../../src/ui/tokens';
import {makeFakeBridge, statusOf} from '../../test-utils/fakeBridge';

describe('状态首页', () => {
  test('滚动内容给底部按钮区留出空间，按钮下面不透出文字', async () => {
    const bridge = makeFakeBridge({status: statusOf({state: 'recording'})});
    await render(<RecorderApp bridge={bridge} />);
    await screen.findByText('录音中');

    const content = StyleSheet.flatten(
      screen.getByTestId('screen-scroll').props.contentContainerStyle,
    ) as {paddingBottom?: number};
    // 底部按钮区 = 控件高 + insets.bottom + spacing.lg；测试里的安全区是 0。
    // 内容区底部留白必须至少盖住整条按钮区，否则滚到底时文字会压在按钮下面。
    expect(content.paddingBottom).toBeGreaterThanOrEqual(CONTROL_ROW_HEIGHT + spacing.lg);
  });

  test('录音中显示状态、今日已录时长、待上传与已上传段数和电量', async () => {
    const bridge = makeFakeBridge({
      status: statusOf({
        state: 'recording',
        todayRecordedMs: 3_665_000,
        pendingUploads: 2,
        uploadedCount: 3,
        batteryPct: 87,
      }),
    });

    await render(<RecorderApp bridge={bridge} />);

    expect(await screen.findByText('录音中')).toBeOnTheScreen();
    expect(screen.getByText('已录 1:01:05 · 待上传 2 段')).toBeOnTheScreen();
    expect(screen.getByText('已上传 3 段')).toBeOnTheScreen();
    expect(screen.getByText('电量 87%')).toBeOnTheScreen();
  });

  test('来电暂停显示专属状态词', async () => {
    const bridge = makeFakeBridge({
      status: statusOf({state: 'paused', pauseReason: 'call'}),
    });

    await render(<RecorderApp bridge={bridge} />);

    expect(await screen.findByText('来电暂停')).toBeOnTheScreen();
  });

  test('手动暂停显示已暂停', async () => {
    const bridge = makeFakeBridge({
      status: statusOf({state: 'paused', pauseReason: 'pause'}),
    });

    await render(<RecorderApp bridge={bridge} />);

    expect(await screen.findByText('已暂停')).toBeOnTheScreen();
  });

  test('已停止显示已停止', async () => {
    const bridge = makeFakeBridge({status: statusOf({state: 'stopped'})});

    await render(<RecorderApp bridge={bridge} />);

    expect(await screen.findByText('已停止')).toBeOnTheScreen();
  });

  test('空闲显示未录音，未知电量显示占位', async () => {
    const bridge = makeFakeBridge({
      status: statusOf({state: 'idle', batteryPct: null}),
    });

    await render(<RecorderApp bridge={bridge} />);

    expect(await screen.findByText('未录音')).toBeOnTheScreen();
    expect(screen.getByText('已录 0:00:00 · 待上传 0 段')).toBeOnTheScreen();
    expect(screen.getByText('电量 —')).toBeOnTheScreen();
  });

  test('原生状态事件推送到界面', async () => {
    const bridge = makeFakeBridge({status: statusOf({state: 'idle'})});
    await render(<RecorderApp bridge={bridge} />);
    await screen.findByText('未录音');

    bridge.emitStatus(
      statusOf({
        state: 'recording',
        todayRecordedMs: 61_000,
        pendingUploads: 1,
      }),
    );

    expect(await screen.findByText('录音中')).toBeOnTheScreen();
    expect(screen.getByText('已录 0:01:01 · 待上传 1 段')).toBeOnTheScreen();
  });
});
