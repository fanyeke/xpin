import {
  SWIPE_DISTANCE_PX,
  SWIPE_VELOCITY_PX_PER_MS,
  swipeDecision,
} from '../../src/inbox/swipe';

describe('滑动阈值', () => {
  test('拖过距离阈值就飞出，方向跟着位移', () => {
    expect(swipeDecision(-SWIPE_DISTANCE_PX - 1, 0)).toBe('left');
    expect(swipeDecision(SWIPE_DISTANCE_PX + 1, 0)).toBe('right');
  });

  test('没拖够但松手够快也算数', () => {
    expect(swipeDecision(-20, -SWIPE_VELOCITY_PX_PER_MS - 0.01)).toBe('left');
    expect(swipeDecision(20, SWIPE_VELOCITY_PX_PER_MS + 0.01)).toBe('right');
  });

  test('慢拖一点又松手是回弹', () => {
    expect(swipeDecision(40, 0.1)).toBeNull();
    expect(swipeDecision(-119, -0.49)).toBeNull();
    expect(swipeDecision(0, 0)).toBeNull();
  });

  test('坏输入当没拖过处理，不炸也不误判', () => {
    expect(swipeDecision(Number.NaN, Number.NaN)).toBeNull();
  });
});
