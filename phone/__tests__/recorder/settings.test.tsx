import React from 'react';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import {RecorderApp} from '../../src/recorder/RecorderApp';
import {makeFakeBridge} from '../../test-utils/fakeBridge';

describe('设置页', () => {
  test('回填服务器地址、token 与设备 ID，保存后调用原生保存', async () => {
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

    const url = await screen.findByTestId('settings-server-url');
    const token = screen.getByTestId('settings-token');
    expect(url.props.value).toBe('http://10.0.2.2:8790');
    expect(token.props.value).toBe('token-a');
    expect(screen.getByText('dev-1')).toBeOnTheScreen();

    await fireEvent.changeText(url, 'http://192.168.1.5:8787');
    await fireEvent.changeText(token, 'token-b');
    await fireEvent.press(screen.getByTestId('settings-save'));

    await waitFor(() =>
      expect(bridge.saveSettings).toHaveBeenCalledWith(
        'http://192.168.1.5:8787',
        'token-b',
      ),
    );
    expect(await screen.findByText('已保存')).toBeOnTheScreen();
  });

  test('未配置服务器时首页提示只本地分段', async () => {
    const bridge = makeFakeBridge({
      settings: {
        serverUrl: '',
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
      await screen.findByText('未配置服务器地址，分段只保存在手机本地'),
    ).toBeOnTheScreen();
  });

  test('回到首页后返回按钮可用', async () => {
    const bridge = makeFakeBridge();

    await render(<RecorderApp bridge={bridge} />);
    await fireEvent.press(await screen.findByTestId('nav-settings'));
    await screen.findByTestId('settings-save');

    await fireEvent.press(screen.getByTestId('nav-back'));
    expect(await screen.findByTestId('control-start')).toBeOnTheScreen();
  });
});
