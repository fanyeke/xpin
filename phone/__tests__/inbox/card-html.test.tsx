import React from 'react';
import {StyleSheet} from 'react-native';
import {act, fireEvent, render, screen} from '@testing-library/react-native';
import {CardHtml} from '../../src/inbox/CardHtml';
import {hoshizora, inboxCards} from '../../test-utils/fakeInbox';

const cards = inboxCards('2026-12-29').slice(0, 3);
const top = cards[0]!;

function styleOf(testID: string): Record<string, unknown> {
  return StyleSheet.flatten(screen.getByTestId(testID).props.style) as Record<string, unknown>;
}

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
