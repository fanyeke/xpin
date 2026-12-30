import React from 'react';
import {StyleSheet} from 'react-native';
import {act, fireEvent, render, screen} from '@testing-library/react-native';
import {
  SegmentedControl,
  segmentIndicatorX,
  segmentItemWidth,
} from '../../src/ui/SegmentedControl';
import {THEMES} from '../../src/ui/tokens';

const hoshi = THEMES.hoshizora!;

const OPTIONS = [
  {value: 'deck', label: '卡片', testID: 'seg-deck'},
  {value: 'feed', label: '列表', testID: 'seg-feed'},
];

async function layout(width: number) {
  const node = screen.getByTestId('seg');
  await act(async () => {
    node.props.onLayout({nativeEvent: {layout: {width, height: 44, x: 0, y: 0}}});
  });
}

describe('SegmentedControl', () => {
  test('整条是下沉纸色的 pill，选中的那一项标成 selected', async () => {
    await render(<SegmentedControl testID="seg" options={OPTIONS} value="deck" onChange={jest.fn()} />);

    const track = StyleSheet.flatten(screen.getByTestId('seg').props.style) as Record<string, unknown>;
    expect(track.backgroundColor).toBe(hoshi.paper2);
    expect(track.borderRadius).toBe(999);
    expect(screen.getByTestId('seg-deck').props.accessibilityState).toMatchObject({selected: true});
    expect(screen.getByTestId('seg-feed').props.accessibilityState).toMatchObject({selected: false});
  });

  test('点另一项切换回调，点当前项不重复回调', async () => {
    const onChange = jest.fn();
    await render(<SegmentedControl testID="seg" options={OPTIONS} value="deck" onChange={onChange} />);

    await fireEvent.press(screen.getByTestId('seg-feed'));
    await fireEvent.press(screen.getByTestId('seg-deck'));

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('feed');
  });

  test('量到宽度后才有滑块，滑块宽度把内边距和间隔扣掉后平分', async () => {
    await render(<SegmentedControl testID="seg" options={OPTIONS} value="deck" onChange={jest.fn()} />);
    expect(screen.queryByTestId('seg-indicator')).toBeNull();

    await layout(374);

    const indicator = StyleSheet.flatten(
      screen.getByTestId('seg-indicator').props.style,
    ) as {width: number; backgroundColor: string};
    // 374 - 2*4(padding) - 4(gap) = 362 / 2 = 181
    expect(indicator.width).toBe(181);
    expect(indicator.backgroundColor).toBe(hoshi.card);
    expect(segmentItemWidth(374, 2)).toBe(181);
    expect(segmentItemWidth(374, 3)).toBeCloseTo(119.33, 1);
    expect(segmentItemWidth(0, 2)).toBe(0);
  });

  test('滑块按选中项的序号挪格：一格是选项宽加间隔', async () => {
    const view = await render(
      <SegmentedControl testID="seg" options={OPTIONS} value="deck" onChange={jest.fn()} />,
    );
    await layout(374);

    expect(segmentIndicatorX(0, 181)).toBe(0);
    expect(segmentIndicatorX(1, 181)).toBe(185);
    expect(segmentIndicatorX(2, 119.33)).toBeCloseTo(246.67, 1);

    await view.rerender(
      <SegmentedControl testID="seg" options={OPTIONS} value="feed" onChange={jest.fn()} />,
    );
    expect(screen.getByTestId('seg-feed').props.accessibilityState).toMatchObject({selected: true});
  });
});
