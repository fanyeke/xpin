import React from 'react';
import {fireEvent, render, screen, waitFor} from '@testing-library/react-native';
import {UnauthorizedError} from '../../src/inbox/api';
import {RecorderApp} from '../../src/recorder/RecorderApp';
import {makeFakeBridge} from '../../test-utils/fakeBridge';
import {makeFakeInboxClient} from '../../test-utils/fakeInbox';

function pairedBridge(theme = '') {
  return makeFakeBridge({
    settings: {
      serverUrl: 'http://10.0.2.2:8790',
      token: 'token-a',
      deviceId: 'dev-1',
      vadEnabled: true,
      cleanupAfterHours: 24,
      paired: true,
      theme,
    },
  });
}

describe('首页到收件箱的接线', () => {
  test('配对过之后首页显示今早的收件箱与封面图', async () => {
    const bridge = pairedBridge();
    const client = makeFakeInboxClient();

    await render(<RecorderApp bridge={bridge} inboxClientFactory={() => client} />);

    expect(await screen.findByTestId('inbox-entry-open')).toBeOnTheScreen();
    expect(screen.getByTestId('inbox-entry-subtitle')).toHaveTextContent(/昨天的复盘 · 6 张/);
    expect(screen.getByTestId('cover-image').props.source.uri).toBe(
      'http://10.0.2.2:8790/themes/hoshizora/cover.webp',
    );
  });

  test('打开收件箱进到卡片堆叠', async () => {
    const bridge = pairedBridge();
    const client = makeFakeInboxClient();

    await render(<RecorderApp bridge={bridge} inboxClientFactory={() => client} />);
    await fireEvent.press(await screen.findByTestId('inbox-entry-open'));

    expect(await screen.findByTestId('deck-top')).toBeOnTheScreen();
    expect(screen.getByTestId('inbox-back')).toBeOnTheScreen();
  });

  test('没配对时首页不建客户端，也不发收件箱请求', async () => {
    const bridge = makeFakeBridge();
    const client = makeFakeInboxClient();

    await render(<RecorderApp bridge={bridge} inboxClientFactory={() => client} />);

    expect(await screen.findByTestId('inbox-entry-offline')).toBeOnTheScreen();
    expect(client.fetchInbox).not.toHaveBeenCalled();
  });

  test('收件箱返回 401 时回到首页并提示重新配对', async () => {
    const bridge = pairedBridge();
    const client = makeFakeInboxClient();
    client.fetchInbox.mockRejectedValue(new UnauthorizedError('需要重新配对'));

    await render(<RecorderApp bridge={bridge} inboxClientFactory={() => client} />);

    expect(await screen.findByTestId('control-error')).toHaveTextContent(/需要重新配对/);
  });
});

describe('设置页的主题清单', () => {
  test('从 themes.json 列出主题包，选中后写入本地设置', async () => {
    const bridge = pairedBridge();
    const client = makeFakeInboxClient();

    await render(<RecorderApp bridge={bridge} inboxClientFactory={() => client} />);
    await fireEvent.press(await screen.findByTestId('nav-settings'));

    expect(await screen.findByTestId('theme-hoshizora')).toBeOnTheScreen();
    expect(screen.getByTestId('theme-yukiyo')).toBeOnTheScreen();
    expect(screen.getByText('星夜列车')).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('theme-yukiyo'));

    await waitFor(() => expect(bridge.setTheme).toHaveBeenCalledWith('yukiyo'));
  });

  test('切换主题后收件箱的卡片变量与首页封面跟着换', async () => {
    const bridge = pairedBridge();
    const client = makeFakeInboxClient();

    await render(<RecorderApp bridge={bridge} inboxClientFactory={() => client} />);
    await fireEvent.press(await screen.findByTestId('nav-settings'));
    await fireEvent.press(await screen.findByTestId('theme-yukiyo'));
    await waitFor(() => expect(bridge.setTheme).toHaveBeenCalledWith('yukiyo'));
    await fireEvent.press(screen.getByTestId('nav-back'));

    expect(await screen.findByTestId('cover-image')).toBeOnTheScreen();
    expect(screen.getByTestId('cover-image').props.source.uri).toBe(
      'http://10.0.2.2:8790/themes/yukiyo/cover.webp',
    );

    await fireEvent.press(screen.getByTestId('inbox-entry-open'));
    const html = (await screen.findByTestId('html-c-01')).props.source.html as string;
    expect(html).toMatch(/--accent:#[0-9a-f]{6}/);
    expect(html).not.toContain('--accent:#c74b47');
  });

  test('电脑端没给主题清单时设置页说清楚原因，卡片用内置色值', async () => {
    const bridge = pairedBridge();
    const client = makeFakeInboxClient();
    client.fetchThemes.mockRejectedValue(new Error('连不上电脑端'));

    await render(<RecorderApp bridge={bridge} inboxClientFactory={() => client} />);
    await fireEvent.press(await screen.findByTestId('nav-settings'));

    expect(await screen.findByTestId('settings-themes-empty')).toBeOnTheScreen();
    expect(screen.queryByTestId('theme-hoshizora')).toBeNull();
  });
});
