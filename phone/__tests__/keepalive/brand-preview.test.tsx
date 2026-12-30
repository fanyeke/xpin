import React from 'react';
import {fireEvent, render, screen, waitFor, within} from '@testing-library/react-native';
import {RecorderApp} from '../../src/recorder/RecorderApp';
import {deviceOf, makeFakeBridge} from '../../test-utils/fakeBridge';
import {brandById, brands} from '../../src/keepalive/guide';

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

describe('机型兼容预览选择器', () => {
  test('选择器列出引导数据里的全部 11 个品牌', async () => {
    const bridge = makeFakeBridge({device: xiaomi});
    await openGuide(bridge);
    await screen.findAllByTestId(/^guide-step-/);

    // 已识别的机型默认收起选择器，点开才铺开品牌。
    expect(screen.queryByTestId('guide-brand-vivo')).toBeNull();
    await fireEvent.press(screen.getByTestId('guide-preview-brands'));

    const ids = brands().map(brand => brand.id);
    expect(ids).toHaveLength(11);
    for (const id of ids) {
      expect(screen.getByTestId(`guide-brand-${id}`)).toBeOnTheScreen();
    }
  });

  test('识别不到品牌时选择器默认展开', async () => {
    const bridge = makeFakeBridge({
      device: deviceOf({manufacturer: 'Acme', brand: 'Acme', brandId: ''}),
    });
    await openGuide(bridge);
    await screen.findAllByTestId(/^guide-step-/);

    expect(screen.getByTestId('guide-brand-vivo')).toBeOnTheScreen();
    expect(screen.getByTestId('guide-detected')).toHaveTextContent('当前识别：未识别');
  });

  test('选中 vivo 后按 vivo 渲染五步，当前识别仍是本机的小米', async () => {
    const bridge = makeFakeBridge({device: xiaomi});
    await openGuide(bridge);
    await screen.findAllByTestId(/^guide-step-/);

    await fireEvent.press(screen.getByTestId('guide-preview-brands'));
    await fireEvent.press(screen.getByTestId('guide-brand-vivo'));

    await waitFor(() =>
      expect(screen.getByTestId('guide-step-background_high_power')).toBeOnTheScreen(),
    );
    const steps = screen.getAllByTestId(/^guide-step-/);
    expect(steps).toHaveLength(5);
    expect(within(steps[0]!).getByText('允许通知（常驻通知）')).toBeOnTheScreen();
    expect(screen.getByTestId('guide-detected')).toHaveTextContent('当前识别：小米');
    expect(bridge.getGuideProgress).toHaveBeenCalledWith('vivo');
  });

  test.each([
    ['vivo', 5, '允许通知（常驻通知）'],
    ['oppo', 4, '允许通知（常驻通知）'],
    ['xiaomi', 4, '允许通知（常驻通知）'],
    ['huawei', 5, '允许通知（常驻通知）'],
    ['honor', 4, '允许通知（常驻通知）'],
    ['samsung', 4, '允许通知（常驻通知）'],
    ['google', 4, '允许通知（常驻通知）'],
  ])('预览 %s：%i 步，第一步是「%s」', async (brandId, count, firstTitle) => {
    const bridge = makeFakeBridge({device: xiaomi});
    await openGuide(bridge);
    await screen.findAllByTestId(/^guide-step-/);

    await fireEvent.press(screen.getByTestId('guide-preview-brands'));
    await fireEvent.press(screen.getByTestId(`guide-brand-${brandId}`));

    await waitFor(() => expect(screen.getAllByTestId(/^guide-step-/)).toHaveLength(count));
    const steps = screen.getAllByTestId(/^guide-step-/);
    const expected = brandById(brandId)!;
    expect(steps.map(step => step.props.testID)).toEqual(
      expected.steps.map(step => `guide-step-${step.id}`),
    );
    expect(within(steps[0]!).getByText(firstTitle)).toBeOnTheScreen();
  });

  test('预览其他机型时勾选写进那个品牌，不写进本机品牌', async () => {
    const bridge = makeFakeBridge({device: xiaomi});
    await openGuide(bridge);
    await screen.findAllByTestId(/^guide-step-/);

    await fireEvent.press(screen.getByTestId('guide-preview-brands'));
    await fireEvent.press(screen.getByTestId('guide-brand-oppo'));
    await waitFor(() => expect(screen.getByTestId('guide-toggle-autostart')).toBeOnTheScreen());

    await fireEvent.press(screen.getByTestId('guide-toggle-autostart'));

    await waitFor(() =>
      expect(bridge.setGuideStepDone).toHaveBeenCalledWith('oppo', 'autostart', true),
    );
    expect(bridge.setGuideStepDone).not.toHaveBeenCalledWith('xiaomi', 'autostart', true);
  });

  test('预览其他机型时不再显示「没认出这台机型」，换成预览提示', async () => {
    const bridge = makeFakeBridge({device: xiaomi});
    await openGuide(bridge);
    await screen.findAllByTestId(/^guide-step-/);

    await fireEvent.press(screen.getByTestId('guide-preview-brands'));
    await fireEvent.press(screen.getByTestId('guide-brand-vivo'));

    await waitFor(() =>
      expect(screen.getByTestId('guide-preview-note')).toBeOnTheScreen(),
    );
    expect(screen.queryByTestId('guide-fallback-note')).toBeNull();
  });
});
