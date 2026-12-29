import React from 'react';
import {StyleSheet} from 'react-native';
import {act, fireEvent, render, screen} from '@testing-library/react-native';
import {CardHtml} from '../../src/inbox/CardHtml';
import {Deck} from '../../src/inbox/Deck';
import {hoshizora, inboxCards} from '../../test-utils/fakeInbox';

const cards = inboxCards('2026-12-29').slice(0, 3);
const top = cards[0]!;

function renderDeck() {
  return render(
    <Deck
      cards={cards}
      theme={hoshizora}
      feedbackOf={() => null}
      playingId={null}
      onPlay={jest.fn()}
      onFeedback={jest.fn()}
      onSwipe={jest.fn()}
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
