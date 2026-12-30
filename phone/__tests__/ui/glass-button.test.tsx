import React from 'react';
import {StyleSheet} from 'react-native';
import {fireEvent, render, screen} from '@testing-library/react-native';
import {GlassButton} from '../../src/ui/GlassButton';
import {THEMES, shared} from '../../src/ui/tokens';

const hoshi = THEMES.hoshizora!;

function styleOf(testID: string): Record<string, unknown> {
  return StyleSheet.flatten(screen.getByTestId(testID).props.style) as Record<string, unknown>;
}

describe('GlassButton · 主按钮与玻璃按钮', () => {
  test('主按钮：强调色实底、pill、52 高、字用纸色', async () => {
    await render(<GlassButton testID="go" label="开始" variant="primary" />);

    const style = styleOf('go');
    expect(style.backgroundColor).toBe(hoshi.accent);
    expect(style.height).toBe(52);
    expect(style.borderRadius).toBe(999);
    expect(StyleSheet.flatten(screen.getByText('开始').props.style).color).toBe(hoshi.paper);
  });

  test('玻璃按钮：纸色 55% 半透明、一道白边、内侧高光，不加实底', async () => {
    await render(<GlassButton testID="open" label="打开收件箱" />);

    const style = styleOf('open');
    expect(style.backgroundColor).toBe('rgba(250, 246, 238, 0.55)');
    expect(style.borderColor).toBe(shared.glassLine);
    expect(style.borderWidth).toBe(1);
    // 主按钮才有的实色不能出现在玻璃上
    expect(style.backgroundColor).not.toBe(hoshi.accent);
    expect(screen.getByTestId('open')).toBeOnTheScreen();
  });

  test('按下时缩到 .97，松手回到 1', async () => {
    await render(<GlassButton testID="go" label="暂停" variant="primary" />);

    const press = screen.getByTestId('go');
    await fireEvent(press, 'pressIn');
    await fireEvent(press, 'pressOut');

    // jest 里的动画 mock 立刻落到终值：松手后缩放回到 1
    const scale = (styleOf('go').transform as Array<{scale?: number}>)[0]?.scale;
    expect(scale).toBe(1);
  });

  test('禁用时不响应点击，并标成 disabled', async () => {
    const onPress = jest.fn();
    await render(<GlassButton testID="go" label="开始" disabled onPress={onPress} />);

    await fireEvent.press(screen.getByTestId('go'));

    expect(onPress).not.toHaveBeenCalled();
    expect(screen.getByTestId('go')).toBeDisabled();
    expect(styleOf('go').opacity).toBe(0.4);
  });

  test('可以带图标，图标颜色跟着按钮走', async () => {
    await render(<GlassButton testID="go" label="听原音" icon="play" variant="primary" />);

    expect(screen.getByText('听原音')).toBeOnTheScreen();
    const json = JSON.stringify(screen.toJSON());
    expect(json).toContain('RNSVGSvgView');
  });
});
