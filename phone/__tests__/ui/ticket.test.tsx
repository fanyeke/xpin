import React from 'react';
import {StyleSheet} from 'react-native';
import {render, screen} from '@testing-library/react-native';
import {Ticket} from '../../src/ui/Ticket';
import {THEMES, fonts, shared} from '../../src/ui/tokens';

const hoshi = THEMES.hoshizora!;

function filled(testID: string): Record<string, unknown> {
  return StyleSheet.flatten(screen.getByTestId(testID).props.style) as Record<string, unknown>;
}

describe('Ticket · 状态车票', () => {
  test('纸色车票上两行：状态词衬线、数字等宽', async () => {
    await render(
      <Ticket
        testID="ticket"
        title="录音中"
        subtitle="已录 0:41:12 · 待上传 0 段"
        tone="recording"
      />,
    );

    expect(screen.getByText('录音中')).toBeOnTheScreen();
    expect(screen.getByText('已录 0:41:12 · 待上传 0 段')).toBeOnTheScreen();

    const card = StyleSheet.flatten(screen.getByTestId('ticket').props.style) as Record<string, unknown>;
    expect(card.backgroundColor).toBe(hoshi.paper);
    expect(card.borderRadius).toBe(16);

    const title = StyleSheet.flatten(screen.getByText('录音中').props.style) as Record<string, unknown>;
    expect(title.fontFamily).toBe(fonts.serif);
    const numbers = StyleSheet.flatten(
      screen.getByText('已录 0:41:12 · 待上传 0 段').props.style,
    ) as Record<string, unknown>;
    expect(numbers.fontFamily).toBe(fonts.mono);
    expect(numbers.color).toBe(hoshi.muted);
  });

  test('录音中的圆点是强调色', async () => {
    await render(<Ticket testID="ticket" title="录音中" subtitle="—" tone="recording" />);

    expect(filled('ticket-dot').backgroundColor).toBe(hoshi.accent);
  });

  test('暂停时圆点换成警告色，和设计稿 #p4 一致', async () => {
    await render(<Ticket testID="ticket" title="已暂停" subtitle="21:36 起没有录音" tone="paused" />);

    expect(filled('ticket-dot').backgroundColor).toBe(shared.warning);
  });

  test('空闲与已停止用墨灰圆点，不再抢强调色', async () => {
    await render(<Ticket testID="ticket" title="未录音" subtitle="—" tone="idle" />);

    expect(filled('ticket-dot').backgroundColor).toBe(hoshi.muted);
  });
});
