import React from 'react';
import {fireEvent, render, screen, waitFor} from '@testing-library/react-native';
import {RecorderApp} from '../../src/recorder/RecorderApp';
import {makeFakeBridge, statusOf} from '../../test-utils/fakeBridge';

describe('配对页', () => {
  test('首页提示需要重新配对，点按钮进入配对页', async () => {
    const bridge = makeFakeBridge({
      status: statusOf({needsPairing: true}),
      settings: {
        serverUrl: 'http://10.0.2.2:8790',
        token: '',
        deviceId: 'dev-1',
        vadEnabled: true,
        cleanupAfterHours: 24,
        paired: false,
        theme: '',
      },
    });

    await render(<RecorderApp bridge={bridge} />);

    expect(
      await screen.findByText('电脑端拒绝了 token，需要重新配对；上传已暂停'),
    ).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('nav-pairing'));

    expect(await screen.findByTestId('pairing-code')).toBeOnTheScreen();
    expect(screen.getByTestId('pairing-server-url').props.value).toBe(
      'http://10.0.2.2:8790',
    );
  });

  test('配对码不是 6 位数字时本地就报错，不发配对请求', async () => {
    const bridge = makeFakeBridge({status: statusOf({needsPairing: true})});
    await render(<RecorderApp bridge={bridge} />);
    await fireEvent.press(await screen.findByTestId('nav-pairing'));

    const code = await screen.findByTestId('pairing-code');
    await fireEvent.changeText(code, '12345');
    await fireEvent.press(screen.getByTestId('pairing-pair'));

    expect(
      await screen.findByText('配对码是 6 位数字，看电脑端 /pair 页'),
    ).toBeOnTheScreen();
    expect(bridge.pair).not.toHaveBeenCalled();
  });

  test('正确的配对码配对成功后回到首页', async () => {
    const bridge = makeFakeBridge({status: statusOf({needsPairing: true})});
    await render(<RecorderApp bridge={bridge} />);
    await fireEvent.press(await screen.findByTestId('nav-pairing'));

    await fireEvent.changeText(await screen.findByTestId('pairing-code'), '123456');
    await fireEvent.press(screen.getByTestId('pairing-pair'));

    await waitFor(() => expect(bridge.pair).toHaveBeenCalledWith('123456'));
    expect(await screen.findByTestId('control-start')).toBeOnTheScreen();
  });

  test('配对码被电脑端拒绝时留在配对页并显示错误提示', async () => {
    const bridge = makeFakeBridge({status: statusOf({needsPairing: true})});
    await render(<RecorderApp bridge={bridge} />);
    await fireEvent.press(await screen.findByTestId('nav-pairing'));

    await fireEvent.changeText(await screen.findByTestId('pairing-code'), '000000');
    await fireEvent.press(screen.getByTestId('pairing-pair'));

    expect(
      await screen.findByText('配对码不对或已过期，电脑端 /pair 页可重新生成'),
    ).toBeOnTheScreen();
    expect(screen.getByTestId('pairing-code')).toBeOnTheScreen();
  });

  test('测试连通性按钮把地址和结果回显在页面上', async () => {
    const bridge = makeFakeBridge({status: statusOf({needsPairing: true})});
    await render(<RecorderApp bridge={bridge} />);
    await fireEvent.press(await screen.findByTestId('nav-pairing'));

    await fireEvent.changeText(
      await screen.findByTestId('pairing-server-url'),
      'http://192.168.1.5:8787',
    );
    await fireEvent.press(screen.getByTestId('pairing-test'));

    await waitFor(() =>
      expect(bridge.testConnection).toHaveBeenCalledWith('http://192.168.1.5:8787'),
    );
    expect(
      await screen.findByText('已连通，电脑端有这台手机的分段'),
    ).toBeOnTheScreen();
  });

  test('设置页可以解除配对', async () => {
    const bridge = makeFakeBridge({
      settings: {
        serverUrl: 'http://10.0.2.2:8790',
        token: 'token-a',
        deviceId: 'dev-1',
        vadEnabled: true,
        cleanupAfterHours: 24,
        paired: true,
        theme: '',
      },
    });

    await render(<RecorderApp bridge={bridge} />);
    await fireEvent.press(await screen.findByTestId('nav-settings'));
    await fireEvent.press(await screen.findByTestId('settings-unpair'));

    await waitFor(() => expect(bridge.unpair).toHaveBeenCalled());
  });

  test('设置页的配对入口也能进入配对页', async () => {
    const bridge = makeFakeBridge();
    await render(<RecorderApp bridge={bridge} />);
    await fireEvent.press(await screen.findByTestId('nav-settings'));
    await fireEvent.press(await screen.findByTestId('settings-pair'));

    expect(await screen.findByTestId('pairing-code')).toBeOnTheScreen();
  });

  test('VAD 开关关掉后调用原生 setVadEnabled', async () => {
    const bridge = makeFakeBridge();
    await render(<RecorderApp bridge={bridge} />);
    await fireEvent.press(await screen.findByTestId('nav-settings'));

    await fireEvent(await screen.findByTestId('settings-vad'), 'valueChange', false);

    await waitFor(() => expect(bridge.setVadEnabled).toHaveBeenCalledWith(false));
  });
});
