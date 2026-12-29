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

  test('不在堆叠里的卡片滑动不改变状态', () => {
    const state = loaded();
    expect(inboxReducer(state, {type: 'swipe', id: 'c5', dir: 'left'})).toBe(state);
    expect(inboxReducer(state, {type: 'swipe', id: 'nope', dir: 'left'})).toBe(state);
  });

  test('连续滑动后撤销只回退最后一张', () => {
    const first = inboxReducer(loaded(), {type: 'swipe', id: 'c1', dir: 'left'});
    const second = inboxReducer(first, {type: 'swipe', id: 'c2', dir: 'right'});
    const undone = inboxReducer(second, {type: 'undo'});

    expect(effectiveFeedback(undone, 'c2')).toBeNull();
    expect(effectiveFeedback(undone, 'c1')).toBe('not_useful');
    expect(undone.deck).toEqual(['c2', 'c3', 'c4', 'c6']);
    expect(undone.undo).toBeNull();
  });

  test('撤销把卡片放回堆顶并清掉反馈', () => {
    const swiped = inboxReducer(loaded(), {type: 'swipe', id: 'c1', dir: 'left'});
    const state = inboxReducer(swiped, {type: 'undo'});

    expect(effectiveFeedback(state, 'c1')).toBeNull();
    expect(state.deck).toEqual(['c1', 'c2', 'c3', 'c4', 'c6']);
    expect(state.undo).toBeNull();
    expect(state.decisions).toEqual({});
  });

  test('没有可撤销的记录时 undo 是空操作', () => {
    const state = loaded();
    expect(inboxReducer(state, {type: 'undo'})).toBe(state);
  });

  test('撤销窗口过期后不能再撤销', () => {
    const swiped = inboxReducer(loaded(), {type: 'swipe', id: 'c1', dir: 'left'});
    const expired = inboxReducer(swiped, {type: 'undo/expire'});
    expect(expired.undo).toBeNull();
    expect(inboxReducer(expired, {type: 'undo'})).toBe(expired);
    expect(effectiveFeedback(expired, 'c1')).toBe('not_useful');
  });

  test('服务端已反馈的卡片被清空时以本地的 null 为准', () => {
    const state = loaded([card('c1', {feedback: 'not_useful'})]);
    expect(state.deck).toEqual([]);
    const restored: InboxState = {...state, decisions: {c1: null}};
    expect(effectiveFeedback(restored, 'c1')).toBeNull();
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
    state = inboxReducer(state, {type: 'undo'});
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
