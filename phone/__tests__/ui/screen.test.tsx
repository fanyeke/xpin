import React from 'react';
import {StyleSheet, Text} from 'react-native';
import {render, screen} from '@testing-library/react-native';
import {Screen} from '../../src/ui/Screen';

function styleOf(testID: string): Record<string, unknown> {
  return StyleSheet.flatten(screen.getByTestId(testID).props.style) as Record<string, unknown>;
}

describe('Screen · 四层结构', () => {
  test('封面铺满 + 星点 + 遮罩 + 纸面，四层都在', async () => {
    await render(
      <Screen sheetTop={430} coverUri="http://10.0.2.2:8790/themes/hoshizora/cover.webp">
        <Text>内容</Text>
      </Screen>,
    );

    expect(screen.getByTestId('screen-cover').props.source).toEqual({
      uri: 'http://10.0.2.2:8790/themes/hoshizora/cover.webp',
    });
    expect(screen.getByTestId('screen-stars')).toBeOnTheScreen();
    expect(screen.getByTestId('screen-mask')).toBeOnTheScreen();
    expect(screen.getByTestId('screen-sheet')).toBeOnTheScreen();
    expect(screen.getByText('内容')).toBeOnTheScreen();
  });

  test('没有服务端封面时用内置的星夜列车封面，不空一块', async () => {
    await render(<Screen sheetTop={430} />);

    const source = screen.getByTestId('screen-cover').props.source as {uri?: string};
    expect(source.uri).toBeUndefined();
    expect(source).toBeTruthy();
  });

  test('封面按 cover 铺满整屏，不留白边', async () => {
    await render(<Screen sheetTop={430} />);

    const style = styleOf('screen-cover');
    expect(style.position).toBe('absolute');
    expect(style.top).toBe(0);
    expect(style.left).toBe(0);
    expect(style.right).toBe(0);
    expect(style.bottom).toBe(0);
    expect(screen.getByTestId('screen-cover').props.resizeMode).toBe('cover');
  });

  test('没有纸面的屏（收件箱）把内容直接压在画上', async () => {
    await render(
      <Screen fade="top">
        <Text>压在封面上</Text>
      </Screen>,
    );

    expect(screen.queryByTestId('screen-sheet')).toBeNull();
    expect(screen.getByText('压在封面上')).toBeOnTheScreen();
  });

  test('没有纸面的屏，内容区撑满整屏，flex:1 的子节点才有高度', async () => {
    await render(
      <Screen fade="top">
        <Text>压在封面上</Text>
      </Screen>,
    );

    // 收件箱的卡片堆叠靠 `flex: 1` 撑开；内容区只有 bottom 没有 top 时高度是内容高度，
    // 里面的 absolute + top/bottom 卡片会被算成 0 高，整叠塌成几条边。
    const style = styleOf('screen-overlay');
    expect(style.position).toBe('absolute');
    expect(style.top).toBe(0);
    expect(style.left).toBe(0);
    expect(style.right).toBe(0);
    expect(style.bottom).toBe(0);
  });

  test('内容层不吃掉画上控件的触摸（分段控件在它下面一层）', async () => {
    const onPress = jest.fn();
    await render(
      <Screen fade="top" header={<Text onPress={onPress}>卡片</Text>}>
        <Text>压在封面上</Text>
      </Screen>,
    );

    expect(screen.getByTestId('screen-overlay').props.pointerEvents).toBe('box-none');
  });

  test('有纸面又要滚动时，滚动区撑满纸面剩下的高度', async () => {
    await render(
      <Screen sheetTop={430} scroll>
        <Text>内容</Text>
      </Screen>,
    );

    const style = styleOf('screen-scroll');
    // 纸面是 absolute + top/bottom，高度是定值；滚动区不 flex: 1 就会按内容高度长出去，
    // 后面的内容被纸面裁掉，滚也滚不动。
    expect(style.flex).toBe(1);
  });

  test('底部操作条和返回按钮都由 Screen 摆在安全区里', async () => {
    const onBack = jest.fn();
    await render(
      <Screen sheetTop={430} onBack={onBack} bottomBar={<Text>底部条</Text>}>
        <Text>内容</Text>
      </Screen>,
    );

    expect(screen.getByTestId('nav-back')).toBeOnTheScreen();
    expect(screen.getByText('底部条')).toBeOnTheScreen();
  });
});
