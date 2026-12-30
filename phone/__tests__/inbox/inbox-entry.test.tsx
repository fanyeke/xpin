import React from 'react';
import {StyleSheet} from 'react-native';
import {act, fireEvent, render, screen, waitFor} from '@testing-library/react-native';
import {UnauthorizedError} from '../../src/inbox/api';
import {InboxEntry} from '../../src/inbox/InboxEntry';
import {hoshizora, inboxCards, makeFakeInboxClient} from '../../test-utils/fakeInbox';

const DAY = '2026-12-29';

async function setup(options: {cards?: ReturnType<typeof inboxCards>} = {}) {
  const client = makeFakeInboxClient(options);
  const onOpen = jest.fn();
  const onUnauthorized = jest.fn();
  await render(
    <InboxEntry
      client={client}
      day={DAY}
      theme={hoshizora}
      onOpen={onOpen}
      onUnauthorized={onUnauthorized}
    />,
  );
  return {client, onOpen, onUnauthorized};
}

describe('首页 · 今早的收件箱入口', () => {
  test('有卡片时显示三张扇形预览、张数、送到时间与打开按钮', async () => {
    await setup();

    expect(await screen.findByText('打开收件箱')).toBeOnTheScreen();
    expect(screen.getByTestId('inbox-entry-subtitle')).toHaveTextContent(/昨天的复盘 · 6 张/);
    expect(screen.getByTestId('inbox-entry-subtitle')).toHaveTextContent(/送到/);
    expect(screen.getByTestId('fan-card-0')).toBeOnTheScreen();
    expect(screen.getByTestId('fan-card-2')).toBeOnTheScreen();
    expect(screen.queryByTestId('fan-card-3')).toBeNull();
  });

  test('标题还是今早的收件箱，副标题说清这是昨天的复盘', async () => {
    await setup();
    await screen.findByTestId('inbox-entry-subtitle');

    expect(screen.getByText('今早的收件箱')).toBeOnTheScreen();
    expect(screen.getByTestId('inbox-entry-subtitle')).toHaveTextContent(/^昨天的复盘 · 6 张 · \d{1,2}:\d{2} 送到$/);
  });

  test('扇形预览只在前一张写标题，后两张露出的边不切到字', async () => {
    await setup();
    await screen.findByTestId('fan-card-0');

    expect(screen.getByText('上午写文档，下午卡在一个 bug')).toBeOnTheScreen();
    expect(screen.queryByText('连续三天 16 点后效率下降')).toBeNull();
    expect(screen.queryByText('这个 bug，明天要不要找人一起看？')).toBeNull();

    const topOf = (index: number) =>
      (StyleSheet.flatten(screen.getByTestId(`fan-card-${index}`).props.style) as {top: number}).top;
    // 每张卡片露出的那一条至少要有「上边距 + 标记行」那么高，露出的边才不会压到字
    expect(topOf(2)).toBe(0);
    expect(topOf(1) - topOf(2)).toBeGreaterThanOrEqual(26);
    expect(topOf(0) - topOf(1)).toBeGreaterThanOrEqual(26);
  });

  test('扇形预览只放模板标记与标题，不放正文 HTML', async () => {
    await setup();
    await screen.findByTestId('fan-card-0');

    expect(screen.getByText('上午写文档，下午卡在一个 bug')).toBeOnTheScreen();
    expect(screen.getByText('值得注意的模式')).toBeOnTheScreen();
    expect(screen.queryByTestId('html-c-01')).toBeNull();
  });

  test('点打开收件箱进收件箱页', async () => {
    const {onOpen} = await setup();
    await fireEvent.press(await screen.findByTestId('inbox-entry-open'));
    expect(onOpen).toHaveBeenCalled();
  });

  test('没有卡片时显示还没生成与生成按钮', async () => {
    await setup({cards: []});

    expect(await screen.findByText('还没生成')).toBeOnTheScreen();
    expect(screen.getByTestId('inbox-entry-generate')).toBeOnTheScreen();
    expect(screen.getByText('生成昨天的卡片')).toBeOnTheScreen();
    expect(screen.queryByTestId('inbox-entry-open')).toBeNull();
  });

  test('点生成昨天的卡片后显示阶段文字，跑完换成卡片预览', async () => {
    const {client} = await setup({cards: []});
    let finish: ((cards: ReturnType<typeof inboxCards>) => void) | null = null;
    client.generate.mockImplementationOnce(async (_day, options) => {
      options?.onProgress?.('电脑端正在读这一天的转写');
      return new Promise(resolve => {
        finish = resolve;
      });
    });

    await fireEvent.press(await screen.findByTestId('inbox-entry-generate'));

    expect(client.generate).toHaveBeenCalledWith(DAY, expect.objectContaining({onProgress: expect.any(Function)}));
    expect(await screen.findByTestId('inbox-entry-progress')).toHaveTextContent(
      '电脑端正在读这一天的转写',
    );

    await act(async () => {
      finish?.(inboxCards());
    });

    expect(await screen.findByTestId('inbox-entry-open')).toBeOnTheScreen();
    expect(screen.getByTestId('inbox-entry-subtitle')).toHaveTextContent(/昨天的复盘 · 6 张/);
    expect(screen.queryByTestId('inbox-entry-progress')).toBeNull();
  });

  test('生成同步返回但有卡片时同样换成预览', async () => {
    const {client} = await setup({cards: []});
    await fireEvent.press(await screen.findByTestId('inbox-entry-generate'));
    await waitFor(() => expect(client.generate).toHaveBeenCalled());
    expect(await screen.findByTestId('fan-card-0')).toBeOnTheScreen();
  });

  test('生成失败时提示原因，按钮可以再点一次', async () => {
    const {client} = await setup({cards: []});
    client.generate.mockRejectedValueOnce(new Error('电脑端还没配置卡片模型'));

    await fireEvent.press(await screen.findByTestId('inbox-entry-generate'));

    expect(await screen.findByTestId('inbox-entry-error')).toHaveTextContent(/电脑端还没配置卡片模型/);
    expect(screen.getByTestId('inbox-entry-generate')).toBeOnTheScreen();
  });

  test('401 时通知上层重新配对', async () => {
    const client = makeFakeInboxClient();
    client.fetchInbox.mockRejectedValueOnce(new UnauthorizedError('需要重新配对'));
    const onUnauthorized = jest.fn();
    await render(
      <InboxEntry
        client={client}
        day={DAY}
        theme={hoshizora}
        onOpen={jest.fn()}
        onUnauthorized={onUnauthorized}
      />,
    );
    await waitFor(() => expect(onUnauthorized).toHaveBeenCalled());
  });

  test('没配电脑地址时只提示，不给生成按钮', async () => {
    await render(
      <InboxEntry client={null} day={DAY} theme={hoshizora} onOpen={jest.fn()} onUnauthorized={jest.fn()} />,
    );
    expect(screen.getByTestId('inbox-entry-offline')).toBeOnTheScreen();
    expect(screen.queryByTestId('inbox-entry-generate')).toBeNull();
  });
});
