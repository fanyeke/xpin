import {DeckDrag} from '../../src/ui/deckDrag';
import type {DeckDragHooks} from '../../src/ui/deckDrag';
import {SWIPE_DISTANCE_PX, SWIPE_VELOCITY_PX_PER_MS, SWIPE_VERTICAL_PX} from '../../src/inbox/swipe';
import type {SwipeDirection} from '../../src/inbox/types';

function harness() {
  const calls: string[] = [];
  const committed: SwipeDirection[] = [];
  const trajectories: Array<[number, number]> = [];
  const flew: Array<{dir: SwipeDirection; dy: number}> = [];
  const hooks: DeckDragHooks = {
    track: (dx, dy) => {
      calls.push('track');
      trajectories.push([dx, dy]);
    },
    flyOut: (dir, dy) => {
      calls.push('flyOut');
      flew.push({dir, dy});
    },
    springBack: () => {
      calls.push('springBack');
    },
    commit: dir => {
      calls.push('commit');
      committed.push(dir);
    },
  };
  return {drag: new DeckDrag(hooks), calls, committed, trajectories, flew};
}

describe('卡片堆叠 · 手势与飞出', () => {
  test('拖过阈值松手：先飞出，落地后才有裁决', () => {
    const {drag, calls, committed, flew} = harness();

    drag.begin();
    drag.update(-SWIPE_DISTANCE_PX - 40, 0);
    drag.end(-SWIPE_DISTANCE_PX - 40, 0, -1);

    expect(flew).toEqual([{dir: 'left', dy: 0}]);
    expect(committed).toEqual([]);
    expect(calls).toEqual(['track', 'track', 'flyOut']);

    drag.landed('left', true);
    expect(committed).toEqual(['left']);
  });

  test('飞出期间锁住：快速连滑不会和同一个位移抢方向', () => {
    const {drag, calls, committed, trajectories} = harness();

    drag.end(-300, 0, -1);
    expect(drag.flying).toBe(true);

    // 第二根手指在飞出期间拖动：不写位移、不再派发一次
    drag.begin();
    drag.update(200, 40);
    drag.end(200, 40, 1);

    expect(trajectories).toEqual([]);
    expect(committed).toEqual([]);
    expect(calls.filter(call => call === 'flyOut')).toHaveLength(1);

    drag.landed('left', true);
    expect(drag.flying).toBe(false);
    expect(committed).toEqual(['left']);
  });

  test('飞出被系统取消时卡片留在堆顶，不记裁决', () => {
    const {drag, committed} = harness();

    drag.end(-300, 0, -1);
    drag.landed('left', false);

    expect(drag.flying).toBe(false);
    expect(committed).toEqual([]);
  });

  test('拖得不够又慢就回弹，不派发', () => {
    const {drag, calls, committed} = harness();

    drag.begin();
    drag.update(-40, 0);
    drag.end(-40, 0, -SWIPE_VELOCITY_PX_PER_MS / 2);

    expect(calls[calls.length - 1]).toBe('springBack');
    expect(committed).toEqual([]);
    expect(drag.flying).toBe(false);
  });

  test('甩得够快也算数：距离不够但速度过线照样飞出', () => {
    const {drag, flew} = harness();

    drag.end(-30, 0, -SWIPE_VELOCITY_PX_PER_MS - 0.1);

    expect(flew).toEqual([{dir: 'left', dy: 0}]);
  });

  test('纵向拖过阈值就回弹，上下滑不误触左右反馈', () => {
    const {drag, calls, committed} = harness();

    drag.end(-300, SWIPE_VERTICAL_PX + 1, -1);

    expect(calls[calls.length - 1]).toBe('springBack');
    expect(committed).toEqual([]);
  });

  test('右滑记右方向，卡片按手指方向飞出', () => {
    const {drag, flew, committed} = harness();

    drag.end(280, 12, 1);
    drag.landed('right', true);

    expect(flew).toEqual([{dir: 'right', dy: 12}]);
    expect(committed).toEqual(['right']);
  });

  test('手势被系统取消时回弹，且不会在飞出中途把牌弹回来', () => {
    const {drag, calls} = harness();

    drag.cancel();
    expect(calls[calls.length - 1]).toBe('springBack');

    const flying = harness();
    flying.drag.end(-300, 0, -1);
    flying.drag.cancel();
    expect(flying.calls.filter(call => call === 'springBack')).toHaveLength(0);
  });
});
