import React from 'react';
import {StyleSheet} from 'react-native';
import {act, fireEvent, render, screen} from '@testing-library/react-native';
import {CardShell} from '../../src/ui/CardShell';
import {hoshizora, inboxCards} from '../../test-utils/fakeInbox';
import {THEMES} from '../../src/ui/tokens';

const hoshi = THEMES.hoshizora!;
const cards = inboxCards('2026-12-29');
const dayCard = cards[0]!;
const patternCard = cards[1]!;

function styleOf(testID: string): Record<string, unknown> {
  return StyleSheet.flatten(screen.getByTestId(testID).props.style) as Record<string, unknown>;
}

describe('CardShell · 卡片外壳', () => {
  test('白纸卡片上：模板标记、模板名、时间、正文、页脚都在', async () => {
    await render(
      <CardShell
        card={dayCard}
        theme={hoshizora}
        feedback={null}
        playing={false}
        onPlay={jest.fn()}
        onFeedback={jest.fn()}
        testID="card"
      />,
    );

    const style = styleOf('card');
    expect(style.backgroundColor).toBe(hoshi.card);
    expect(style.borderRadius).toBe(20);
    expect(screen.getByText('今天的一天')).toBeOnTheScreen();
    expect(screen.getByTestId(`html-${dayCard.id}`)).toBeOnTheScreen();
    expect(screen.getByTestId(`play-${dayCard.id}`)).toBeOnTheScreen();
  });

  test('模板标记的颜色随模板：模式用 accent2', async () => {
    await render(
      <CardShell
        card={patternCard}
        theme={hoshizora}
        feedback={null}
        playing={false}
        onPlay={jest.fn()}
        onFeedback={jest.fn()}
        testID="card"
      />,
    );

    const json = JSON.stringify(screen.toJSON());
    expect(json).toContain(hoshi.accent2);
    expect(screen.getByText('值得注意的模式')).toBeOnTheScreen();
  });

  test('听原音与停止共用同一个按钮，按下去把出处交回上层', async () => {
    const onPlay = jest.fn();
    await render(
      <CardShell
        card={dayCard}
        theme={hoshizora}
        feedback={null}
        playing={false}
        onPlay={onPlay}
        onFeedback={jest.fn()}
      />,
    );

    await fireEvent.press(screen.getByTestId(`play-${dayCard.id}`));
    expect(onPlay).toHaveBeenCalledWith(dayCard.evidence[0]);

    await render(
      <CardShell
        card={dayCard}
        theme={hoshizora}
        feedback={null}
        playing
        onPlay={onPlay}
        onFeedback={jest.fn()}
      />,
    );
    expect(screen.getByText('停止')).toBeOnTheScreen();
  });

  test('三个反馈是下划线文字链接，已反馈的那一个变灰并去掉下划线', async () => {
    await render(
      <CardShell
        card={dayCard}
        theme={hoshizora}
        feedback="useful"
        playing={false}
        onPlay={jest.fn()}
        onFeedback={jest.fn()}
      />,
    );

    const useful = StyleSheet.flatten(screen.getByText('有用').props.style) as Record<string, unknown>;
    const notUseful = StyleSheet.flatten(screen.getByText('没用').props.style) as Record<string, unknown>;
    expect(useful.color).toBe(hoshi.muted);
    expect(useful.textDecorationLine).toBe('none');
    expect(notUseful.color).toBe(hoshi.accent);
    expect(notUseful.textDecorationLine).toBe('underline');
  });

  test('紧凑模式（堆叠后面的牌）只留标记与一行标题，不渲染正文', async () => {
    await render(
      <CardShell
        card={patternCard}
        theme={hoshizora}
        feedback={null}
        playing={false}
        onPlay={jest.fn()}
        onFeedback={jest.fn()}
        compact
      />,
    );

    expect(screen.getByText(patternCard.title)).toBeOnTheScreen();
    expect(screen.queryByTestId(`html-${patternCard.id}`)).toBeNull();
    expect(screen.queryByTestId(`play-${patternCard.id}`)).toBeNull();
  });
});
