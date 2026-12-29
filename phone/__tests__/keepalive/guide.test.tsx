import React from 'react';
import {fireEvent, render, screen, waitFor, within} from '@testing-library/react-native';
import {RecorderApp} from '../../src/recorder/RecorderApp';
import {deviceOf, makeFakeBridge} from '../../test-utils/fakeBridge';
import {brandById, guideFor, stepActionLabel} from '../../src/keepalive/guide';

const xiaomi = deviceOf({
  manufacturer: 'Xiaomi',
  brand: 'Redmi',
  model: '23117RK66C',
  sdkInt: 34,
  brandId: 'xiaomi',
  brandName: '小米',
  osNames: ['MIUI', 'HyperOS'],
});

async function openGuide(bridge: ReturnType<typeof makeFakeBridge>) {
  await render(<RecorderApp bridge={bridge} />);
  await fireEvent.press(await screen.findByTestId('nav-keepalive'));
}

describe('引导数据', () => {
  test('未知品牌回退到 Pixel / 原生的 fallback 条目', () => {
    expect(guideFor('')?.id).toBe('google');
    expect(guideFor('unknown-oem')?.id).toBe('google');
  });

  test('已知品牌取自己的条目，vivo 多一步后台高耗电', () => {
    expect(brandById('vivo')?.steps.map(step => step.id)).toEqual([
      'notifications',
      'autostart',
      'background_high_power',
      'battery',
      'lock',
    ]);
  });

  test('有 intent 的步骤是去设置，没有 intent 的步骤退化成应用详情或电池优化', () => {
    const google = guideFor('google');
    expect(
      stepActionLabel(google?.steps.find(step => step.id === 'autostart')!),
    ).toBe('去应用详情');
    expect(
      stepActionLabel(google?.steps.find(step => step.id === 'notifications')!),
    ).toBe('去设置');
  });
});

describe('保活引导页', () => {
  test('按机型列出该品牌的步骤，标题与路径来自引导数据', async () => {
    const bridge = makeFakeBridge({device: xiaomi});
    await openGuide(bridge);

    const steps = await screen.findAllByTestId(/^guide-step-/);
    expect(steps.map(step => step.props.testID)).toEqual([
      'guide-step-notifications',
      'guide-step-autostart',
      'guide-step-battery',
      'guide-step-lock',
    ]);
    expect(within(steps[1]).getByText('自启动')).toBeOnTheScreen();
    expect(within(steps[1]).getByText(/后台自动启动/)).toBeOnTheScreen();
  });

  test('vivo 机型渲染五步，含后台高耗电', async () => {
    const bridge = makeFakeBridge({
      device: deviceOf({
        manufacturer: 'vivo',
        brand: 'vivo',
        brandId: 'vivo',
        brandName: 'vivo',
        osNames: ['OriginOS'],
      }),
    });
    await openGuide(bridge);

    const steps = await screen.findAllByTestId(/^guide-step-/);
    expect(steps).toHaveLength(5);
    expect(screen.getByTestId('guide-step-background_high_power')).toBeOnTheScreen();
  });

  test('小米的电池步骤有 intent，显示去设置', async () => {
    const bridge = makeFakeBridge({device: xiaomi});
    await openGuide(bridge);

    const battery = await screen.findByTestId('guide-step-battery');
    expect(within(battery).getByText('去设置')).toBeOnTheScreen();
    expect(within(screen.getByTestId('guide-step-notifications')).getByText('去设置')).toBeOnTheScreen();
  });

  test('intent 为 null 的步骤显示退化文案，按钮换成去应用详情', async () => {
    const bridge = makeFakeBridge({device: xiaomi});
    await openGuide(bridge);

    const lock = await screen.findByTestId('guide-step-lock');
    expect(within(lock).queryByText('去设置')).toBeNull();
    expect(within(lock).getByText('去应用详情')).toBeOnTheScreen();
    expect(
      within(lock).getByText('这个开关没有公开入口，打开应用详情后按上面的路径找'),
    ).toBeOnTheScreen();
  });

  test('按去设置走原生的 intent 跳转', async () => {
    const bridge = makeFakeBridge({device: xiaomi});
    await openGuide(bridge);

    await fireEvent.press(screen.getByTestId('guide-open-autostart'));

    await waitFor(() =>
      expect(bridge.openGuideStepIntent).toHaveBeenCalledWith('xiaomi', 'autostart'),
    );
  });

  test('勾选已做写本地，并且单步勾选不会提前出现让它一直在', async () => {
    const bridge = makeFakeBridge({device: xiaomi});
    await openGuide(bridge);
    await screen.findAllByTestId(/^guide-step-/);

    const toggle = screen.getByTestId('guide-toggle-autostart');
    expect(within(toggle).getByText('标记已做')).toBeOnTheScreen();

    await fireEvent.press(toggle);

    await waitFor(() =>
      expect(bridge.setGuideStepDone).toHaveBeenCalledWith('xiaomi', 'autostart', true),
    );
    await waitFor(() =>
      expect(
        within(screen.getByTestId('guide-toggle-autostart')).getByText('已做 ✓'),
      ).toBeOnTheScreen(),
    );
    expect(screen.queryByTestId('guide-done-all')).toBeNull();
  });

  test('重新进入引导页时沿用已存的勾选', async () => {
    const bridge = makeFakeBridge({
      device: xiaomi,
      guideProgress: {xiaomi: ['autostart']},
    });
    await openGuide(bridge);

    await waitFor(() =>
      expect(
        within(screen.getByTestId('guide-toggle-autostart')).getByText('已做 ✓'),
      ).toBeOnTheScreen(),
    );
    expect(
      within(screen.getByTestId('guide-toggle-lock')).getByText('标记已做'),
    ).toBeOnTheScreen();
  });

  test('所有步骤都勾选后出现让它一直在', async () => {
    const bridge = makeFakeBridge({
      device: xiaomi,
      guideProgress: {
        xiaomi: ['notifications', 'autostart', 'battery', 'lock'],
      },
    });
    await openGuide(bridge);

    const banner = await screen.findByTestId('guide-done-all');
    expect(within(banner).getByText('让它一直在')).toBeOnTheScreen();
  });

  test('未识别的机型退回 Pixel 引导并说明原因', async () => {
    const bridge = makeFakeBridge({
      device: deviceOf({manufacturer: 'Acme', brand: 'Acme', brandId: ''}),
    });
    await openGuide(bridge);

    expect(await screen.findByTestId('guide-fallback-note')).toBeOnTheScreen();
    const steps = await screen.findAllByTestId(/^guide-step-/);
    expect(steps).toHaveLength(4);
    expect(screen.getByTestId('guide-step-battery')).toBeOnTheScreen();
  });

  test('开机后需要用户自己点开始，引导页直接写明', async () => {
    const bridge = makeFakeBridge({device: xiaomi});
    await openGuide(bridge);

    expect(await screen.findByText(/需要你点一下开始/)).toBeOnTheScreen();
  });
});
