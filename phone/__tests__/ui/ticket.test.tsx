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

  test('车票按内容收窄，不铺满整行（设计稿是贴着左边的一张存根）', async () => {
    await render(<Ticket testID="ticket" title="录音中" subtitle="已录 0:41:12 · 待上传 0 段" />);

    const card = filled('ticket');
    expect(card.alignSelf).toBe('flex-start');
    // 行向容器里给正文 flex: 1，容器就会去顶满可用宽度，alignSelf 收不回来。
    const body = filled('ticket-body');
    expect(body.flex).toBeUndefined();
    expect(body.flexShrink).toBe(1);
  });

  test('录制圆点是 18 的实心点，外面留 2 的纸色间隙再套一圈细线', async () => {
    await render(<Ticket testID="ticket" title="录音中" subtitle="—" tone="recording" />);

    expect(filled('ticket-dot').width).toBe(18);
    expect(filled('ticket-dot').height).toBe(18);
    const ring = StyleSheet.flatten(screen.getByTestId('ticket-dot-ring').props.style) as Record<
      string,
      unknown
    >;
    expect(ring.width).toBe(24);
    expect(ring.height).toBe(24);
    expect(ring.borderWidth).toBe(1);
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
