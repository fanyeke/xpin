import {
  deckCards,
  effectiveFeedback,
  feedCards,
  inboxReducer,
  initialInboxState,
  isFinished,
  type InboxState,
} from '../../src/inbox/inboxReducer';
import type {Card} from '../../src/inbox/types';

function card(id: string, over: Partial<Card> = {}): Card {
  return {
    id,
    day: '2026-12-29',
    template: 'event',
    title: `卡片 ${id}`,
    html: '<p>正文</p>',
    evidence: [{start: '2026-12-29T14:02:00+08:00', end: '2026-12-29T14:02:48+08:00', segmentId: 'seg-a', offsetMs: 0}],
    feedback: null,
    ...over,
  };
}

/** Six cards, one of them already answered on the computer. */
const cards: Card[] = [
  card('c1', {template: 'day'}),
  card('c2', {template: 'pattern'}),
  card('c3', {template: 'question'}),
  card('c4', {template: 'event'}),
  card('c5', {template: 'quote', feedback: 'useful'}),
  card('c6', {template: 'suggestion'}),
];

function loaded(list: Card[] = cards): InboxState {
  return inboxReducer(initialInboxState('2026-12-29'), {type: 'load/success', cards: list});
}

describe('inboxReducer 加载', () => {
  test('初始状态是 loading，堆叠为空', () => {
    const state = initialInboxState('2026-12-29');
    expect(state.phase).toBe('loading');
    expect(state.deck).toEqual([]);
    expect(state.mode).toBe('deck');
  });

  test('加载成功后堆叠按送到顺序排，已反馈的不进堆叠', () => {
    const state = loaded();
    expect(state.phase).toBe('ready');
    expect(state.deck).toEqual(['c1', 'c2', 'c3', 'c4', 'c6']);
    expect(deckCards(state).map(c => c.id)).toEqual(['c1', 'c2', 'c3', 'c4', 'c6']);
  });

  test('加载成功后仍未翻完', () => {
    expect(isFinished(loaded())).toBe(false);
  });

  test('加载失败记下错误并进入 error', () => {
    const state = inboxReducer(initialInboxState('2026-12-29'), {
      type: 'load/failure',
      error: '电脑端没有响应',
    });
    expect(state.phase).toBe('error');
    expect(state.error).toBe('电脑端没有响应');
  });

  test('空收件箱不算翻完', () => {
    const state = loaded([]);
    expect(state.cards).toEqual([]);
    expect(isFinished(state)).toBe(false);
  });
});

describe('inboxReducer 滑动与反馈', () => {
  test('左滑写入 not_useful，卡片从堆顶移除，记下撤销信息', () => {
    const state = inboxReducer(loaded(), {type: 'swipe', id: 'c1', dir: 'left'});
    expect(effectiveFeedback(state, 'c1')).toBe('not_useful');
    expect(state.deck).toEqual(['c2', 'c3', 'c4', 'c6']);
    expect(state.undo).toEqual({cardId: 'c1', dir: 'left', prevFeedback: null});
  });

  test('右滑写入 useful', () => {
    const state = inboxReducer(loaded(), {type: 'swipe', id: 'c1', dir: 'right'});
    expect(effectiveFeedback(state, 'c1')).toBe('useful');
    expect(state.deck[0]).toBe('c2');
  });

  test('不再推写入 dont_show_again 并离开堆叠', () => {
    const state = inboxReducer(loaded(), {type: 'swipe', id: 'c1', dir: 'dont'});
    expect(effectiveFeedback(state, 'c1')).toBe('dont_show_again');
    expect(state.deck).not.toContain('c1');
  });

  test('不在堆叠里的卡片不走 swipe（手势只作用于堆叠），改反馈走 decide', () => {
    const state = loaded();
    expect(inboxReducer(state, {type: 'swipe', id: 'c5', dir: 'left'})).toBe(state);
    expect(inboxReducer(state, {type: 'swipe', id: 'nope', dir: 'left'})).toBe(state);

    const decided = inboxReducer(state, {type: 'decide', id: 'c5', feedback: 'not_useful'});
    expect(effectiveFeedback(decided, 'c5')).toBe('not_useful');
    expect(effectiveFeedback(state, 'c5')).toBe('useful');
  });

  test('连续滑动后撤销只回退最后一张', () => {
    const first = inboxReducer(loaded(), {type: 'swipe', id: 'c1', dir: 'left'});
    const second = inboxReducer(first, {type: 'swipe', id: 'c2', dir: 'right'});
    const undone = inboxReducer(second, {type: 'undo', cardId: 'c2'});

    expect(effectiveFeedback(undone, 'c2')).toBeNull();
    expect(effectiveFeedback(undone, 'c1')).toBe('not_useful');
    expect(undone.deck).toEqual(['c2', 'c3', 'c4', 'c6']);
    expect(undone.undo).toBeNull();
  });

  test('撤销把卡片放回堆顶并清掉反馈', () => {
    const swiped = inboxReducer(loaded(), {type: 'swipe', id: 'c1', dir: 'left'});
    const state = inboxReducer(swiped, {type: 'undo', cardId: 'c1'});

    expect(effectiveFeedback(state, 'c1')).toBeNull();
    expect(state.deck).toEqual(['c1', 'c2', 'c3', 'c4', 'c6']);
    expect(state.undo).toBeNull();
    expect(state.decisions).toEqual({});
  });

  test('没有可撤销的记录时 undo 是空操作', () => {
    const state = loaded();
    expect(inboxReducer(state, {type: 'undo', cardId: 'c1'})).toBe(state);
  });

  test('撤销只认撤销条上那张卡，别的 cardId 原样返回', () => {
    const swiped = inboxReducer(loaded(), {type: 'swipe', id: 'c1', dir: 'left'});
    expect(inboxReducer(swiped, {type: 'undo', cardId: 'c2'})).toBe(swiped);
  });

  test('撤销窗口过期后不能再撤销', () => {
    const swiped = inboxReducer(loaded(), {type: 'swipe', id: 'c1', dir: 'left'});
    const expired = inboxReducer(swiped, {type: 'undo/expire'});
    expect(expired.undo).toBeNull();
    expect(inboxReducer(expired, {type: 'undo', cardId: 'c1'})).toBe(expired);
    expect(effectiveFeedback(expired, 'c1')).toBe('not_useful');
  });

  test('服务端已反馈的卡片被清空时以本地的 null 为准', () => {
    const state = loaded([card('c1', {feedback: 'not_useful'})]);
    expect(state.deck).toEqual([]);
    const restored: InboxState = {...state, decisions: {c1: null}};
    expect(effectiveFeedback(restored, 'c1')).toBeNull();
  });
});

describe('inboxReducer 反馈失败回滚', () => {
  test('两次滑动后第一次失败：失败的那张回堆顶，后一张的反馈与堆叠都不动', () => {
    const first = inboxReducer(loaded(), {type: 'swipe', id: 'c1', dir: 'left'});
    const second = inboxReducer(first, {type: 'swipe', id: 'c2', dir: 'right'});
    const failed = inboxReducer(second, {type: 'swipe/failed', id: 'c1', prevFeedback: null});

    expect(failed.deck).toEqual(['c1', 'c3', 'c4', 'c6']);
    expect(effectiveFeedback(failed, 'c1')).toBeNull();
    expect(effectiveFeedback(failed, 'c2')).toBe('useful');
    expect(failed.undo?.cardId).toBe('c2');
  });

  test('失败回滚不看撤销窗口：过期了也照样把卡片放回堆顶', () => {
    const swiped = inboxReducer(loaded(), {type: 'swipe', id: 'c1', dir: 'left'});
    const expired = inboxReducer(swiped, {type: 'undo/expire'});
    const failed = inboxReducer(expired, {type: 'swipe/failed', id: 'c1', prevFeedback: null});

    expect(failed.deck[0]).toBe('c1');
    expect(effectiveFeedback(failed, 'c1')).toBeNull();
    expect(failed.undo).toBeNull();
  });

  test('失败回滚不会把不在堆叠里的卡片重新塞回堆叠', () => {
    const state = loaded();
    const failed = inboxReducer(state, {
      type: 'swipe/failed',
      id: 'c5',
      prevFeedback: 'useful',
      requeue: false,
    });

    expect(failed.deck).toEqual(state.deck);
    expect(effectiveFeedback(failed, 'c5')).toBe('useful');
  });

  test('未知卡片的失败回滚是空操作', () => {
    const state = loaded();
    expect(inboxReducer(state, {type: 'swipe/failed', id: 'nope'})).toBe(state);
  });
});

describe('inboxReducer 列表里的反馈', () => {
  test('已反馈（不在堆叠里）的卡片改反馈只写 decisions，堆叠不动', () => {
    const state = loaded();
    const next = inboxReducer(state, {type: 'decide', id: 'c5', feedback: 'not_useful'});

    expect(effectiveFeedback(next, 'c5')).toBe('not_useful');
    expect(next.deck).toEqual(state.deck);
    expect(next.undo).toBeNull();
  });

  test('滑走的卡片在列表里也能改反馈，已反馈筛选跟着更新', () => {
    const swiped = inboxReducer(loaded(), {type: 'swipe', id: 'c1', dir: 'left'});
    const decided = inboxReducer(swiped, {type: 'decide', id: 'c1', feedback: 'useful'});

    expect(effectiveFeedback(decided, 'c1')).toBe('useful');
    expect(feedCards(decided, 'answered').map(entry => entry.card.id)).toEqual(['c1', 'c5']);
  });

  test('decide 落在堆叠里的卡片时把它移出堆叠，仍可撤销', () => {
    const next = inboxReducer(loaded(), {type: 'decide', id: 'c1', feedback: 'dont_show_again'});

    expect(effectiveFeedback(next, 'c1')).toBe('dont_show_again');
    expect(next.deck).toEqual(['c2', 'c3', 'c4', 'c6']);
    expect(next.undo?.cardId).toBe('c1');

    const undone = inboxReducer(next, {type: 'undo', cardId: 'c1'});
    expect(effectiveFeedback(undone, 'c1')).toBeNull();
    expect(undone.deck[0]).toBe('c1');
  });

  test('列表里改完反馈保存失败，回滚成上一版反馈、不把卡片塞回堆叠', () => {
    const decided = inboxReducer(loaded(), {type: 'decide', id: 'c5', feedback: 'not_useful'});
    const failed = inboxReducer(decided, {
      type: 'swipe/failed',
      id: 'c5',
      prevFeedback: 'useful',
      requeue: false,
    });

    expect(effectiveFeedback(failed, 'c5')).toBe('useful');
    expect(failed.deck).toEqual(loaded().deck);
  });

  test('未知卡片的 decide 是空操作', () => {
    const state = loaded();
    expect(inboxReducer(state, {type: 'decide', id: 'nope', feedback: 'useful'})).toBe(state);
  });
});

describe('inboxReducer 翻完与视图', () => {
  test('最后一张滑走后显示都看完了', () => {
    let state = loaded([card('c1'), card('c2')]);
    state = inboxReducer(state, {type: 'swipe', id: 'c1', dir: 'right'});
    expect(isFinished(state)).toBe(false);
    state = inboxReducer(state, {type: 'swipe', id: 'c2', dir: 'left'});
    expect(state.deck).toEqual([]);
    expect(isFinished(state)).toBe(true);
  });

  test('撤销最后一张后不再是翻完状态', () => {
    let state = loaded([card('c1')]);
    state = inboxReducer(state, {type: 'swipe', id: 'c1', dir: 'left'});
    expect(isFinished(state)).toBe(true);
    state = inboxReducer(state, {type: 'undo', cardId: 'c1'});
    expect(isFinished(state)).toBe(false);
  });

  test('切换到列表模式，卡片按送到顺序排', () => {
    const state = inboxReducer(loaded(), {type: 'mode', mode: 'feed'});
    expect(state.mode).toBe('feed');
    expect(feedCards(state, 'all').map(c => c.card.id)).toEqual(['c1', 'c2', 'c3', 'c4', 'c5', 'c6']);
  });

  test('列表模式能看到已反馈的卡片与它们的状态', () => {
    const swiped = inboxReducer(loaded(), {type: 'swipe', id: 'c1', dir: 'left'});
    const feed = feedCards(swiped, 'all');
    expect(feed.find(entry => entry.card.id === 'c1')?.feedback).toBe('not_useful');
    expect(feed.find(entry => entry.card.id === 'c5')?.feedback).toBe('useful');
    expect(feed.find(entry => entry.card.id === 'c2')?.feedback).toBeNull();
  });

  test('列表可以只看已反馈的卡片', () => {
    const swiped = inboxReducer(loaded(), {type: 'swipe', id: 'c1', dir: 'right'});
    const filtered = inboxReducer(swiped, {type: 'filter', filter: 'answered'});
    expect(filtered.filter).toBe('answered');
    expect(feedCards(filtered, 'answered').map(c => c.card.id)).toEqual(['c1', 'c5']);
  });

  test('反馈值到滑动手势的映射是全覆盖的', () => {
    const left = inboxReducer(loaded(), {type: 'swipe', id: 'c1', dir: 'left'});
    const right = inboxReducer(loaded(), {type: 'swipe', id: 'c1', dir: 'right'});
    const dont = inboxReducer(loaded(), {type: 'swipe', id: 'c1', dir: 'dont'});
    expect([
      effectiveFeedback(left, 'c1'),
      effectiveFeedback(right, 'c1'),
      effectiveFeedback(dont, 'c1'),
    ]).toEqual(['not_useful', 'useful', 'dont_show_again']);
  });
});
