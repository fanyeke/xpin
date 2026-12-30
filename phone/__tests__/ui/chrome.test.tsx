import React from 'react';
import {StyleSheet} from 'react-native';
import {fireEvent, render, screen} from '@testing-library/react-native';
import {Chip} from '../../src/ui/Chip';
import {Divider} from '../../src/ui/Divider';
import {Icon} from '../../src/ui/Icon';
import {Metrics} from '../../src/ui/Metrics';
import {THEMES} from '../../src/ui/tokens';

const hoshi = THEMES.hoshizora!;

function styleOf(testID: string): Record<string, unknown> {
  return StyleSheet.flatten(screen.getByTestId(testID).props.style) as Record<string, unknown>;
}

/** The svg root of an icon is a host node, so the props are read off the rendered JSON. */
function svgPropsOf(testID: string): Record<string, unknown> {
  const node = screen.toJSON();
  const flat: Array<{type: string; props: Record<string, unknown>}> = [];
  const walk = (value: unknown): void => {
    if (value === null || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      value.forEach(walk);
      return;
    }
    const candidate = value as {type?: string; props?: Record<string, unknown>; children?: unknown};
    if (typeof candidate.type === 'string' && candidate.props !== undefined) {
      flat.push({type: candidate.type, props: candidate.props});
    }
    walk(candidate.children);
  };
  walk(node);
  const found = flat.find(entry => entry.props.testID === testID);
  return found?.props ?? {};
}

describe('Icon', () => {
  test('线性图标：1.8 描边、按尺寸渲染、颜色跟随主题', async () => {
    await render(<Icon name="play" testID="icon" size={20} />);

    const props = svgPropsOf('icon');
    expect(props.strokeWidth).toBe(1.8);
    expect(props.width).toBe(20);
    expect(props.height).toBe(20);
    expect(props.stroke).toBe(hoshi.ink);
  });

  test('可以覆盖颜色与描边粗细', async () => {
    await render(<Icon name="check" testID="icon" color={hoshi.paper} strokeWidth={2} />);

    const props = svgPropsOf('icon');
    expect(props.stroke).toBe(hoshi.paper);
    expect(props.strokeWidth).toBe(2);
  });
});

describe('Divider', () => {
  test('水平分隔线用主题的 line 色，高度是发丝线', async () => {
    await render(<Divider testID="d" />);

    const style = styleOf('d');
    expect(style.backgroundColor).toBe(hoshi.line);
    expect(style.height).toBeGreaterThan(0);
  });

  test('竖向分隔线用来分开并排的列', async () => {
    await render(<Divider testID="d" vertical />);

    const style = styleOf('d');
    expect(style.width).toBeGreaterThan(0);
    expect(style.height).toBeUndefined();
  });
});

describe('Chip', () => {
  test('未选中时只有描边与墨色文字，不加底色', async () => {
    await render(<Chip testID="chip" label="想了想，是" />);

    expect(screen.getByText('想了想，是')).toBeOnTheScreen();
    const style = styleOf('chip');
    expect(style.backgroundColor).toBe('transparent');
    expect(style.borderColor).toBe(hoshi.line);
    expect(style.borderRadius).toBe(999);
  });

  test('选中时用强调色描边并抬成卡片纸', async () => {
    await render(<Chip testID="chip" label="全部" selected />);

    const style = styleOf('chip');
    expect(style.borderColor).toBe(hoshi.accent);
    expect(style.backgroundColor).toBe(hoshi.card);
    expect(screen.getByTestId('chip').props.accessibilityState).toMatchObject({selected: true});
  });

  test('可点击时是个按钮，按下回调被调用', async () => {
    const onPress = jest.fn();
    await render(<Chip testID="chip" label="已反馈" onPress={onPress} />);

    await fireEvent.press(screen.getByTestId('chip'));

    expect(onPress).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('chip').props.accessibilityRole).toBe('button');
  });
});

describe('Metrics', () => {
  test('三列指标：值用衬线，说明用等宽小字，列之间用竖线隔开', async () => {
    await render(
      <Metrics
        testID="metrics"
        items={[
          {value: '2h 14m', label: '昨天录音'},
          {value: '1,204', label: '已转文字'},
          {value: '6', label: '新卡片'},
        ]}
      />,
    );

    expect(screen.getByText('2h 14m')).toBeOnTheScreen();
    expect(screen.getByText('已转文字')).toBeOnTheScreen();
    expect(screen.getByTestId('metrics-divider-1')).toBeOnTheScreen();
    expect(screen.getByTestId('metrics-divider-2')).toBeOnTheScreen();
    // 第一列前面没有分隔线
    expect(screen.queryByTestId('metrics-divider-0')).toBeNull();
    expect(styleOf('metrics').backgroundColor).toBe(hoshi.paper2);
  });
});
