import React from 'react';
import {act, fireEvent, render, screen, waitFor} from '@testing-library/react-native';
import {UnauthorizedError} from '../../src/inbox/api';
import {InboxScreen} from '../../src/inbox/InboxScreen';
import {createNativePlayer} from '../../src/inbox/player';
import {makeFakeBridge} from '../../test-utils/fakeBridge';
import {hoshizora, inboxCards, makeFakeInboxClient, makeFakePlayer} from '../../test-utils/fakeInbox';

const DAY = '2026-12-29';

async function setup(
  options: {cards?: ReturnType<typeof inboxCards>; loadFailure?: Error} = {},
) {
  const client = makeFakeInboxClient(options);
  if (options.loadFailure !== undefined) {
    client.fetchInbox.mockRejectedValueOnce(options.loadFailure);
  }
  const fake = makeFakePlayer();
  const onUnauthorized = jest.fn();
  const view = await render(
    <InboxScreen
      client={client}
      day={DAY}
      theme={hoshizora}
      player={fake.player}
      onBack={jest.fn()}
      onUnauthorized={onUnauthorized}
    />,
  );
  return {client, fake, onUnauthorized, unmount: () => view.unmount()};
}

describe('收件箱页 · 卡片堆叠', () => {
  test('加载后显示顶层卡片，副标题写清总数与剩余', async () => {
    await setup();
    expect(await screen.findByTestId('deck-top')).toBeOnTheScreen();
    expect(screen.getByTestId('inbox-subtitle')).toHaveTextContent('昨天 6 张，还剩 6 张');
    expect(screen.getByText('左滑没用，右滑有用')).toBeOnTheScreen();
  });

  test('顶层卡片用 WebView 渲染正文，后两张只露边', async () => {
    await setup();
    await screen.findByTestId('deck-top');
    expect(screen.getByTestId('html-c-01').props.source.html).toContain('上午写文档');
    expect(screen.getByTestId('deck-edge-1')).toBeOnTheScreen();
    expect(screen.getByTestId('deck-edge-2')).toBeOnTheScreen();
  });

  test('点没用写入 not_useful，卡片离开堆叠并出现撤销条', async () => {
    const {client} = await setup();
    await screen.findByTestId('deck-top');

    await fireEvent.press(screen.getByTestId('inbox-dislike'));

    await waitFor(() => expect(client.sendFeedback).toHaveBeenCalledWith('c-01', 'not_useful'));
    expect(screen.getByTestId('inbox-undo')).toBeOnTheScreen();
    expect(screen.getByTestId('inbox-subtitle')).toHaveTextContent('昨天 6 张，还剩 5 张');
    expect(screen.getByTestId('deck-top')).toBeOnTheScreen();
    expect(screen.getByTestId('html-c-02')).toBeOnTheScreen();
  });

  test('点撤销发 feedback null 并把卡片放回堆顶', async () => {
    const {client} = await setup();
    await screen.findByTestId('deck-top');

    await fireEvent.press(screen.getByTestId('inbox-dislike'));
    await waitFor(() => expect(client.sendFeedback).toHaveBeenCalledWith('c-01', 'not_useful'));
    await fireEvent.press(screen.getByTestId('inbox-undo-button'));

    await waitFor(() => expect(client.sendFeedback).toHaveBeenLastCalledWith('c-01', null));
    expect(screen.getByTestId('html-c-01')).toBeOnTheScreen();
    expect(screen.getByTestId('inbox-subtitle')).toHaveTextContent('昨天 6 张，还剩 6 张');
    expect(screen.queryByTestId('inbox-undo')).toBeNull();
  });

  test('撤销窗口过期后撤销条消失', async () => {
    jest.useFakeTimers();
    try {
      const {client} = await setup();
      await screen.findByTestId('deck-top');

      await fireEvent.press(screen.getByTestId('inbox-dislike'));
      await waitFor(() => expect(client.sendFeedback).toHaveBeenCalled());
      expect(screen.getByTestId('inbox-undo')).toBeOnTheScreen();

      await act(async () => {
        jest.advanceTimersByTime(5001);
      });
      expect(screen.queryByTestId('inbox-undo')).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });

  test('点有用写入 useful', async () => {
    const {client} = await setup();
    await screen.findByTestId('deck-top');

    await fireEvent.press(screen.getByTestId('inbox-like'));

    await waitFor(() => expect(client.sendFeedback).toHaveBeenCalledWith('c-01', 'useful'));
  });

  test('卡片底部反馈行里的不再推写入 dont_show_again', async () => {
    const {client} = await setup();
    await screen.findByTestId('deck-top');

    await fireEvent.press(screen.getByTestId('fb-dont-c-01'));

    await waitFor(() => expect(client.sendFeedback).toHaveBeenCalledWith('c-01', 'dont_show_again'));
  });

  test('反馈发送失败时卡片回到堆顶并提示', async () => {
    const {client} = await setup();
    client.sendFeedback.mockRejectedValueOnce(new Error('连不上电脑端'));
    await screen.findByTestId('deck-top');

    await fireEvent.press(screen.getByTestId('inbox-dislike'));

    expect(await screen.findByTestId('inbox-error')).toBeOnTheScreen();
    expect(screen.getByTestId('html-c-01')).toBeOnTheScreen();
  });

  test('两张卡连着滑，第一张保存失败不会把第二张放回来', async () => {
    const {client} = await setup();
    let rejectFirst: ((reason: Error) => void) | null = null;
    client.sendFeedback.mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectFirst = reject;
        }),
    );
    await screen.findByTestId('deck-top');

    await fireEvent.press(screen.getByTestId('inbox-dislike'));
    await fireEvent.press(screen.getByTestId('inbox-like'));
    expect(screen.getByTestId('html-c-03')).toBeOnTheScreen();

    await act(async () => {
      rejectFirst?.(new Error('连不上电脑端'));
    });

    expect(await screen.findByTestId('html-c-01')).toBeOnTheScreen();
    expect(screen.getByTestId('inbox-subtitle')).toHaveTextContent('昨天 6 张，还剩 5 张');
    expect(screen.queryByTestId('html-c-02')).toBeNull();
    expect(client.sendFeedback).toHaveBeenNthCalledWith(1, 'c-01', 'not_useful');
    expect(client.sendFeedback).toHaveBeenNthCalledWith(2, 'c-02', 'useful');
    expect(screen.getByTestId('inbox-error')).toBeOnTheScreen();

    // 撤销条撤销的是第二张，不是刚放回来的第一张
    await fireEvent.press(screen.getByTestId('inbox-undo-button'));
    await waitFor(() => expect(client.sendFeedback).toHaveBeenLastCalledWith('c-02', null));
  });

  test('翻完所有卡片后显示都看完了', async () => {
    const {client} = await setup({cards: inboxCards(DAY).slice(0, 2)});
    await screen.findByTestId('deck-top');

    await fireEvent.press(screen.getByTestId('inbox-like'));
    await waitFor(() => expect(client.sendFeedback).toHaveBeenCalledTimes(1));
    await fireEvent.press(screen.getByTestId('inbox-like'));

    expect(await screen.findByTestId('inbox-finished')).toBeOnTheScreen();
    expect(screen.queryByTestId('deck-top')).toBeNull();
  });

  test('空收件箱提示今天没有卡片', async () => {
    const {client} = await setup({cards: []});
    await waitFor(() => expect(client.fetchInbox).toHaveBeenCalledWith(DAY));
    expect(await screen.findByTestId('inbox-empty')).toBeOnTheScreen();
  });

  test('读不出收件箱时错误提示只渲染一份，不重复挂同一个 testID', async () => {
    const {fake} = await setup({loadFailure: new Error('电脑端没有响应')});
    expect(await screen.findByTestId('inbox-error')).toBeOnTheScreen();
    expect(screen.getAllByTestId('inbox-error')).toHaveLength(1);

    await act(async () => {
      fake.emit({state: 'error', segmentId: 'seg-01', message: '这段音频播不出来'});
    });

    expect(screen.getAllByTestId('inbox-error')).toHaveLength(1);
    expect(screen.getByTestId('inbox-error')).toHaveTextContent('这段音频播不出来');
  });

  test('401 时通知上层需要重新配对', async () => {
    const {onUnauthorized} = await setup({loadFailure: new UnauthorizedError('需要重新配对')});
    await waitFor(() => expect(onUnauthorized).toHaveBeenCalled());
  });
});

describe('收件箱页 · 顶部封面', () => {
  test('顶部铺当前主题的封面并压一层遮罩，与首页一致', async () => {
    await setup();
    await screen.findByTestId('deck-top');

    const cover = screen.getByTestId('inbox-cover');
    expect(cover.props.source).toEqual({uri: 'http://10.0.2.2:8790/themes/hoshizora/cover.webp'});
    expect(screen.getByTestId('inbox-cover-mask')).toBeOnTheScreen();
  });

  test('没有主题包时用内置封面和遮罩，画不会空一块', async () => {
    const client = makeFakeInboxClient();
    await render(
      <InboxScreen
        client={client}
        day={DAY}
        theme={null}
        player={makeFakePlayer().player}
        onBack={jest.fn()}
        onUnauthorized={jest.fn()}
      />,
    );
    await screen.findByTestId('deck-top');

    // 没有主题包时用内置的星夜列车封面，遮罩照旧压着，画上不会空出一块
    const cover = screen.getByTestId('inbox-cover');
    expect((cover.props.source as {uri?: string}).uri).toBeUndefined();
    expect(screen.getByTestId('inbox-cover-mask')).toBeOnTheScreen();
  });
});

describe('收件箱页 · 列表模式', () => {
  test('切到列表模式后六张卡片纵向排开', async () => {
    await setup();
    await screen.findByTestId('deck-top');

    await fireEvent.press(screen.getByTestId('inbox-mode-feed'));

    expect(await screen.findByTestId('inbox-feed')).toBeOnTheScreen();
    expect(screen.getByTestId('feed-card-c-01')).toBeOnTheScreen();
    expect(screen.getByTestId('feed-card-c-06')).toBeOnTheScreen();
    expect(screen.queryByTestId('deck-top')).toBeNull();
  });

  test('已反馈的卡片在列表里标灰并写上已记下', async () => {
    await setup();
    await screen.findByTestId('deck-top');

    await fireEvent.press(screen.getByTestId('inbox-dislike'));
    await fireEvent.press(screen.getByTestId('inbox-mode-feed'));

    expect(await screen.findByText('已记下 · 没用')).toBeOnTheScreen();
    expect(screen.getByTestId('feed-card-c-01')).toHaveStyle({opacity: 0.55});
    expect(screen.getByTestId('feed-card-c-02')).not.toHaveStyle({opacity: 0.55});
  });

  test('列表可以只看已反馈的卡片', async () => {
    await setup();
    await screen.findByTestId('deck-top');
    await fireEvent.press(screen.getByTestId('inbox-like'));
    await fireEvent.press(screen.getByTestId('inbox-mode-feed'));

    await fireEvent.press(await screen.findByTestId('inbox-filter-answered'));

    expect(screen.getByTestId('feed-card-c-01')).toBeOnTheScreen();
    expect(screen.queryByTestId('feed-card-c-02')).toBeNull();
  });

  test('列表里把已反馈的有用改成没用，界面跟着变', async () => {
    const cards = inboxCards(DAY).map(card =>
      card.id === 'c-05' ? {...card, feedback: 'useful' as const} : card,
    );
    const {client} = await setup({cards});
    await screen.findByTestId('deck-top');
    await fireEvent.press(screen.getByTestId('inbox-mode-feed'));

    expect(await screen.findByText('已记下 · 有用')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('fb-not-useful-c-05'));

    await waitFor(() => expect(client.sendFeedback).toHaveBeenCalledWith('c-05', 'not_useful'));
    expect(await screen.findByText('已记下 · 没用')).toBeOnTheScreen();
    expect(screen.getByTestId('feed-card-c-05')).toHaveStyle({opacity: 0.55});
  });

  test('列表里改反馈保存失败时回到原来的反馈', async () => {
    const cards = inboxCards(DAY).map(card =>
      card.id === 'c-05' ? {...card, feedback: 'useful' as const} : card,
    );
    const {client} = await setup({cards});
    client.sendFeedback.mockRejectedValueOnce(new Error('电脑端没有响应'));
    await screen.findByTestId('deck-top');
    await fireEvent.press(screen.getByTestId('inbox-mode-feed'));
    expect(await screen.findByText('已记下 · 有用')).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('fb-not-useful-c-05'));

    expect(await screen.findByTestId('inbox-error')).toBeOnTheScreen();
    expect(await screen.findByText('已记下 · 有用')).toBeOnTheScreen();
    expect(screen.queryByText('已记下 · 没用')).toBeNull();
  });

  test('列表卡片也能听原音与反馈', async () => {
    const {client, fake} = await setup();
    await screen.findByTestId('deck-top');
    await fireEvent.press(screen.getByTestId('inbox-mode-feed'));

    await fireEvent.press(await screen.findByTestId('play-c-02'));

    expect(fake.played).toEqual([{segmentId: 'seg-02', offsetMs: 0, durationMs: 2400000}]);
    await fireEvent.press(screen.getByTestId('fb-useful-c-02'));
    await waitFor(() => expect(client.sendFeedback).toHaveBeenCalledWith('c-02', 'useful'));
  });
});

describe('收件箱页 · 听原音', () => {
  test('点听原音从证据起点播，按钮变成停止', async () => {
    const {fake} = await setup();
    await screen.findByTestId('deck-top');

    await fireEvent.press(screen.getByTestId('play-c-01'));

    expect(fake.played).toHaveLength(1);
    expect(fake.played[0]).toMatchObject({segmentId: 'seg-01', offsetMs: 0});
    expect(await screen.findByText('停止')).toBeOnTheScreen();
  });

  test('再点一次停止播放，按钮回到听原音', async () => {
    const {fake} = await setup();
    await screen.findByTestId('deck-top');
    await fireEvent.press(screen.getByTestId('play-c-01'));

    await fireEvent.press(screen.getByTestId('play-c-01'));

    expect(fake.stopped).toBe(1);
    expect(await screen.findByText('听原音')).toBeOnTheScreen();
  });

  test('播放结束后按钮自己回到听原音', async () => {
    const {fake} = await setup();
    await screen.findByTestId('deck-top');
    await fireEvent.press(screen.getByTestId('play-c-01'));

    await act(async () => {
      fake.emit({state: 'stopped', segmentId: 'seg-01'});
    });

    expect(await screen.findByText('听原音')).toBeOnTheScreen();
  });

  test('离开收件箱时停掉还在播的原音，不让证据窗口继续外放', async () => {
    const {fake, unmount} = await setup();
    await screen.findByTestId('deck-top');
    await fireEvent.press(screen.getByTestId('play-c-01'));
    expect(await screen.findByText('停止')).toBeOnTheScreen();

    await act(async () => {
      unmount();
    });

    expect(fake.stopped).toBe(1);
  });

  test('听原音遇到原生 E_UNAUTHORIZED 时按未配对处理，回首页重新配对', async () => {
    const bridge = makeFakeBridge();
    bridge.playEvidence.mockRejectedValueOnce(
      Object.assign(new Error('需要重新配对'), {code: 'E_UNAUTHORIZED'}),
    );
    const player = createNativePlayer(bridge, 'http://10.0.2.2:8790', 'token-a');
    const client = makeFakeInboxClient();
    const onUnauthorized = jest.fn();
    await render(
      <InboxScreen
        client={client}
        day={DAY}
        theme={hoshizora}
        player={player}
        onBack={jest.fn()}
        onUnauthorized={onUnauthorized}
      />,
    );
    await screen.findByTestId('deck-top');

    await fireEvent.press(screen.getByTestId('play-c-01'));

    await waitFor(() => expect(onUnauthorized).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('inbox-error')).toBeNull();
  });

  test('播放出错时回到听原音并提示', async () => {
    const {fake} = await setup();
    await screen.findByTestId('deck-top');
    await fireEvent.press(screen.getByTestId('play-c-01'));

    await act(async () => {
      fake.emit({state: 'error', segmentId: 'seg-01', message: '电脑端没有这段音频'});
    });

    expect(await screen.findByTestId('inbox-error')).toBeOnTheScreen();
    expect(screen.getByText('听原音')).toBeOnTheScreen();
  });
});
