import React from 'react';
import {StyleSheet} from 'react-native';
import {act, fireEvent, render, screen} from '@testing-library/react-native';
import {UndoBar} from '../../src/ui/UndoBar';

function styleOf(testID: string): Record<string, unknown> {
  return StyleSheet.flatten(screen.getByTestId(testID).props.style) as Record<string, unknown>;
}

describe('UndoBar · 已记下与撤销', () => {
  test('玻璃条上写着已记下，撤销是个按钮', async () => {
    const onUndo = jest.fn();
    await render(<UndoBar onUndo={onUndo} />);

    expect(screen.getByText('已记下')).toBeOnTheScreen();
    const style = styleOf('inbox-undo');
    expect(style.backgroundColor).toBe('rgba(250, 246, 238, 0.55)');
    expect(style.borderRadius).toBe(999);

    await fireEvent.press(screen.getByTestId('inbox-undo-button'));
    expect(onUndo).toHaveBeenCalledTimes(1);
  });

  test('文案与 testID 可以换，默认仍是收件箱那一条', async () => {
    const onUndo = jest.fn();
    await act(async () => {
      await render(<UndoBar onUndo={onUndo} message="已撤回" actionLabel="再试一次" testID="undo-x" buttonTestID="undo-x-button" />);
    });

    expect(screen.getByText('已撤回')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('undo-x-button'));
    expect(onUndo).toHaveBeenCalled();
  });
});
