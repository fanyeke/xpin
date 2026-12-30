import React from 'react';
import {StyleSheet} from 'react-native';
import {act, fireEvent, render, screen, waitFor} from '@testing-library/react-native';
import {CardHtml} from '../../src/inbox/CardHtml';
import {Deck} from '../../src/inbox/Deck';
import {hoshizora, inboxCards} from '../../test-utils/fakeInbox';
import type {Card, SwipeDirection} from '../../src/inbox/types';

const cards = inboxCards('2026-12-29').slice(0, 3);
const top = cards[0]!;

function renderDeck(options: {onSwipe?: (card: Card, dir: SwipeDirection) => void} = {}) {
  return render(
    <Deck
      cards={cards}
      theme={hoshizora}
      feedbackOf={() => null}
      playingId={null}
      onPlay={jest.fn()}
      onFeedback={jest.fn()}
      onSwipe={options.onSwipe ?? jest.fn()}
    />,
  );
}

function touch(pageX: number, pageY: number, timestamp: number) {
  return {nativeEvent: {pageX, pageY, timestamp}};
}

function deckNode() {
  return screen.getByTestId('deck-top').props as unknown as {
    onStartShouldSetResponder?: () => boolean;
    onMoveShouldSetResponder?: () => boolean;
    onResponderGrant?: (event: unknown) => void;
    onResponderMove?: (event: unknown) => void;
    onResponderRelease?: (event: unknown) => void;
  };
}

async function dragRelease(dx: number, dy: number, vx = 0) {
  const node = deckNode();
  await act(async () => {
    node.onResponderGrant?.(touch(700, 900, 1_000));
    node.onResponderMove?.(touch(700 + dx, 900 + dy, 1_000 + dx / vx));
    node.onResponderRelease?.(touch(700 + dx, 900 + dy, 1_000 + dx / vx));
  });
}

function styleOf(testID: string): Record<string, unknown> {
  return StyleSheet.flatten(screen.getByTestId(testID).props.style) as Record<string, unknown>;
}

describe('卡片堆叠 · 顶层卡片撑满容器', () => {
  test('顶层容器的宽度按左右对齐、高度由 top/bottom 定死，flex:1 才有东西可填', async () => {
    await renderDeck();
    const style = styleOf('deck-top');

    expect(style.position).toBe('absolute');
    expect(style.left).toBe(0);
    expect(style.right).toBe(0);
    expect(style.top).toBe(0);
    expect(typeof style.bottom).toBe('number');
  });

  test('Deck 的顶层卡片填满容器高度，正文区按内容撑开而不是被压成 0', async () => {
    await renderDeck();

    expect(screen.getByTestId(`card-${top.id}`)).toHaveStyle({flex: 1});

    const body = styleOf(`body-${top.id}`);
    expect(body.flexGrow).toBe(1);
    expect(body.flexBasis).not.toBe(0);
    expect(body.overflow).toBe('hidden');
  });

  test('后两张露边的卡片只放模板标记与标题，不参与撑满', async () => {
    await renderDeck();

    expect(screen.getByTestId('deck-edge-1')).toBeOnTheScreen();
    expect(screen.queryByTestId(`body-${cards[1]!.id}`)).toBeNull();
  });
});

describe('卡片堆叠 · 手势与飞出', () => {
  test('拖过阈值松手：先飞出，动画结束后才派发 onSwipe', async () => {
    const onSwipe = jest.fn();
    await renderDeck({onSwipe});

    await dragRelease(-300, 0, -1);

    expect(onSwipe).not.toHaveBeenCalled();
    await waitFor(() => expect(onSwipe).toHaveBeenCalledWith(top, 'left'));
    expect(onSwipe).toHaveBeenCalledTimes(1);
  });

  test('飞出期间锁住 responder，快速连滑不会和飞出动画抢同一个 pan', async () => {
    const onSwipe = jest.fn();
    await renderDeck({onSwipe});
    expect(deckNode().onStartShouldSetResponder?.()).toBe(true);

    await dragRelease(-300, 0, -1);

    expect(deckNode().onStartShouldSetResponder?.()).toBe(false);
    expect(deckNode().onMoveShouldSetResponder?.()).toBe(false);
    // 第二根手指在飞出期间拖动：不会改动 pan，也不会再派发一次
    deckNode().onResponderMove?.(touch(900, 900, 1_100));
    deckNode().onResponderRelease?.(touch(900, 900, 1_110));

    await waitFor(() => expect(onSwipe).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(deckNode().onStartShouldSetResponder?.()).toBe(true));
  });

  test('拖得不够又慢就回弹，不派发', async () => {
    const onSwipe = jest.fn();
    await renderDeck({onSwipe});

    await dragRelease(-40, 0, -0.4);
    await new Promise<void>(resolve => {
      setTimeout(resolve, 260);
    });

    expect(onSwipe).not.toHaveBeenCalled();
    expect(deckNode().onStartShouldSetResponder?.()).toBe(true);
  });

  test('纵向拖过阈值就回弹，上下滑不误触左右反馈', async () => {
    const onSwipe = jest.fn();
    await renderDeck({onSwipe});

    await dragRelease(-300, 300, -1);
    await new Promise<void>(resolve => {
      setTimeout(resolve, 260);
    });

    expect(onSwipe).not.toHaveBeenCalled();
  });
});

describe('卡片正文 · 测量回调驱动高度', () => {
  test('WebView 初始给一个可见的最小高度，收到测量值后按内容高度撑开', async () => {
    await render(<CardHtml card={top} theme={hoshizora} testID="html-c1" />);
    expect(styleOf('html-c1').height).toBeGreaterThan(0);

    await act(async () => {
      fireEvent(screen.getByTestId('html-c1'), 'message', {nativeEvent: {data: '184'}});
    });

    expect(styleOf('html-c1').height).toBe(184);
  });

  test('读不出或非正的测量值不改变高度，卡片不会缩没', async () => {
    await render(<CardHtml card={top} theme={hoshizora} testID="html-c1" />);
    await act(async () => {
      fireEvent(screen.getByTestId('html-c1'), 'message', {nativeEvent: {data: '184'}});
    });

    for (const data of ['abc', '', '0', '-40']) {
      await act(async () => {
        fireEvent(screen.getByTestId('html-c1'), 'message', {nativeEvent: {data}});
      });
      expect(styleOf('html-c1').height).toBe(184);
    }
  });
});
