import React from 'react';
import {StyleSheet} from 'react-native';
import {render, screen} from '@testing-library/react-native';
import {Deck} from '../../src/ui/Deck';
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

  test('后两张露边微旋并压暗，顶层不动', async () => {
    await renderDeck();

    const one = styleOf('deck-edge-1');
    const two = styleOf('deck-edge-2');
    expect(one.transform).toEqual([{rotate: '1.6deg'}]);
    expect(two.transform).toEqual([{rotate: '-1.4deg'}]);
    // 第二张露得更多一点，被压得更暗
    expect(one.top).toBe(22);
    expect(two.top).toBe(44);
  });

  test('顶层卡片按肤色显示模板标记，正文与页脚都挂在顶层卡上', async () => {
    await renderDeck();

    expect(screen.getByTestId('deck-top')).toBeOnTheScreen();
    expect(screen.getByTestId(`html-${top.id}`)).toBeOnTheScreen();
    expect(screen.getByTestId(`play-${top.id}`)).toBeOnTheScreen();
    expect(screen.getByTestId(`fb-useful-${top.id}`)).toBeOnTheScreen();
    expect(screen.getByText('听原音')).toBeOnTheScreen();
  });

  test('没有牌时什么都不画', async () => {
    await render(
      <Deck
        cards={[]}
        theme={hoshizora}
        feedbackOf={() => null}
        playingId={null}
        onPlay={jest.fn()}
        onFeedback={jest.fn()}
        onSwipe={jest.fn()}
      />,
    );

    expect(screen.queryByTestId('deck-top')).toBeNull();
  });
});
