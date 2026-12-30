import React from 'react';
import {StyleSheet} from 'react-native';
import {render, screen} from '@testing-library/react-native';
import {Mono, Sans, Serif, TYPE} from '../../src/ui/text';
import {fonts} from '../../src/ui/tokens';

function styleOf(testID: string): Record<string, unknown> {
  return StyleSheet.flatten(screen.getByTestId(testID).props.style) as Record<string, unknown>;
}

describe('文本三档：Serif / Sans / Mono', () => {
  test('衬线只给标题：字族是 NotoSerifSC，且不加字重', async () => {
    await render(<Serif testID="t" role="title">今早的收件箱</Serif>);

    expect(screen.getByText('今早的收件箱')).toBeOnTheScreen();
    const style = styleOf('t');
    expect(style.fontFamily).toBe(fonts.serif);
    expect(style.fontSize).toBe(TYPE.title.size);
    // 600 已经是静态字面本身；加 fontWeight 会让 Android 去找不存在的 NotoSerifSC_bold.ttf
    expect(style.fontWeight).toBe('normal');
    expect(style.letterSpacing).toBeCloseTo(TYPE.title.size * TYPE.title.tracking, 1);
  });

  test('正文走系统无衬线，行高按 1.75 倍算', async () => {
    await render(<Sans testID="t">录音中</Sans>);

    const style = styleOf('t');
    expect(style.fontFamily).toBe(fonts.sans);
    expect(style.fontSize).toBe(TYPE.body.size);
    expect(style.lineHeight).toBe(Math.round(TYPE.body.size * 1.75));
    expect(style.letterSpacing).toBe(0);
  });

  test('等宽带 tabular-nums，数字不会跳动', async () => {
    await render(<Mono testID="t">已录 0:41:12</Mono>);

    const style = styleOf('t');
    expect(style.fontFamily).toBe(fonts.mono);
    expect(style.fontVariant).toEqual(['tabular-nums']);
  });

  test('传了 size 时行高与字距跟着字走', async () => {
    await render(<Serif testID="t" role="display" size={30}>12 月 29 日</Serif>);

    const style = styleOf('t');
    expect(style.fontSize).toBe(30);
    expect(style.lineHeight).toBe(36);
    expect(style.letterSpacing).toBeCloseTo(1.8, 1);
  });

  test('颜色交给主题，不写死', async () => {
    await render(<Sans testID="t" color="#c74b47">没用</Sans>);

    expect(styleOf('t').color).toBe('#c74b47');
  });
});
