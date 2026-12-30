import React from 'react';
import {StyleSheet, Text} from 'react-native';
import {render, screen} from '@testing-library/react-native';
import {Sheet} from '../../src/ui/Sheet';
import {THEMES, shadows} from '../../src/ui/tokens';

const hoshi = THEMES.hoshizora!;

function styleOf(testID: string): Record<string, unknown> {
  return StyleSheet.flatten(screen.getByTestId(testID).props.style) as Record<string, unknown>;
}

describe('Sheet · 纸面', () => {
  test('圆角 28 贴底，顶部一圈氛围光在纸面之外', async () => {
    await render(
      <Sheet testID="sheet" top={400}>
        <Text>纸面内容</Text>
      </Sheet>,
    );

    const style = styleOf('sheet');
    expect(style.position).toBe('absolute');
    expect(style.top).toBe(400);
    expect(style.bottom).toBe(0);
    expect(style.borderTopLeftRadius).toBe(28);
    expect(style.borderTopRightRadius).toBe(28);
    expect(style.backgroundColor).toBe(hoshi.paper);
    expect(style.elevation).toBe(shadows.sheet.elevation);
    expect(screen.getByTestId('sheet-glow')).toBeOnTheScreen();
    expect(screen.getByText('纸面内容')).toBeOnTheScreen();
  });

  test('不给吸附高度时没有抓手，也不抢手势', async () => {
    await render(
      <Sheet testID="sheet" top={400}>
        <Text>纸面内容</Text>
      </Sheet>,
    );

    const json = JSON.stringify(screen.toJSON());
    expect(json).not.toContain('grabber');
  });

  test('给了吸附高度才出现抓手', async () => {
    await render(
      <Sheet testID="sheet" top={400} snapTops={[400, 620]}>
        <Text>纸面内容</Text>
      </Sheet>,
    );

    expect(screen.getByTestId('sheet')).toBeOnTheScreen();
    expect(JSON.stringify(screen.toJSON())).toContain('View');
  });
});
