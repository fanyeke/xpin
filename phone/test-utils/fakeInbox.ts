import type {InboxClient} from '../src/inbox/api';
import type {AudioPlayer, AudioState, PlayRequest} from '../src/inbox/player';
import type {ThemeIndex, ThemeManifest} from '../src/inbox/themeVars';
import type {Card} from '../src/inbox/types';

export const hoshizora: ThemeManifest = {
  id: 'hoshizora',
  name: '星夜列车',
  cover: 'hoshizora/cover.webp',
  motion: 'soft',
  paper: 'oklch(0.975 0.012 85)',
  paper2: 'oklch(0.945 0.016 85)',
  ink: 'oklch(0.22 0.03 270)',
  muted: 'oklch(0.52 0.03 270)',
  line: 'oklch(0.87 0.02 85)',
  accent: 'oklch(0.58 0.16 25)',
  accent2: 'oklch(0.60 0.08 200)',
  accent3: 'oklch(0.74 0.08 60)',
  onCover: 'oklch(0.98 0.01 85)',
  glow: 'oklch(0.65 0.14 320 / 0.45)',
};

export const yukiyo: ThemeManifest = {
  ...hoshizora,
  id: 'yukiyo',
  name: '雪夜车站',
  cover: 'yukiyo/cover.webp',
  paper: 'oklch(0.98 0.006 260)',
  ink: 'oklch(0.24 0.03 260)',
  accent: 'oklch(0.55 0.09 255)',
  accent2: 'oklch(0.62 0.06 330)',
};

export const themeIndex: ThemeIndex = {
  schemaVersion: 1,
  default: 'hoshizora',
  themes: [hoshizora, yukiyo],
};

/** The six templates the computer produces (design/index.html `CARDS`, markup per server prompts). */
export function inboxCards(day = '2026-12-29'): Card[] {
  const base = {day, feedback: null as Card['feedback'], createdAt: `${day}T07:02:00.000+08:00`};
  return [
    {
      ...base,
      id: 'c-01',
      template: 'day',
      title: '上午写文档，下午卡在一个 bug',
      html:
        '<h4>上午写文档，下午卡在一个 bug</h4><ol class="tl"><li><time>09:40</time>' +
        '<span><b>开始录音</b>，上午安静，写了两个小时文档</span></li>' +
        '<li><time>14:02</time><span>和同事过接口文档</span></li></ol>',
      evidence: [
        {start: `${day}T09:40:00+08:00`, end: `${day}T09:40:23+08:00`, segmentId: 'seg-01', offsetMs: 0},
      ],
    },
    {
      ...base,
      id: 'c-02',
      template: 'pattern',
      title: '连续三天 16 点后效率下降',
      html:
        '<h4>连续三天 16 点后效率下降</h4><div class="bars"><span style="height:80%"></span>' +
        '<span style="height:72%"></span><span class="hot" style="height:20%"></span></div>' +
        '<small>12-23 到 12-29，16 到 18 点的产出</small>',
      evidence: [
        {start: `${day}T16:10:00+08:00`, end: `${day}T16:50:00+08:00`, segmentId: 'seg-02', offsetMs: 0},
      ],
    },
    {
      ...base,
      id: 'c-03',
      template: 'question',
      title: '这个 bug，明天要不要找人一起看？',
      html:
        '<p class="q">这个 bug，明天要不要找人一起看？</p><p class="ctx">卡了 40 分钟</p>' +
        '<div class="chips"><span>想了想，是</span><span>不是</span></div>',
      evidence: [
        {start: `${day}T16:50:00+08:00`, end: `${day}T16:50:20+08:00`, segmentId: 'seg-03', offsetMs: 2000},
      ],
    },
    {
      ...base,
      id: 'c-04',
      template: 'event',
      title: '和同事过接口文档',
      html:
        '<h4>和同事过接口文档</h4><blockquote>“文档我周三前给你，领星那边轮询你来对。”</blockquote>' +
        '<p class="ctx">对方问了分页参数，你答 pageNo 从 1 开始。</p>',
      evidence: [
        {start: `${day}T14:02:00+08:00`, end: `${day}T14:02:48+08:00`, segmentId: 'seg-04', offsetMs: 0},
      ],
    },
    {
      ...base,
      id: 'c-05',
      template: 'quote',
      title: '算了，明天再说。',
      html: '<blockquote class="big">“算了，明天再说。”</blockquote><p class="ctx">一个人改 bug 的时候</p>',
      evidence: [
        {start: `${day}T16:50:00+08:00`, end: `${day}T16:50:12+08:00`, segmentId: 'seg-05', offsetMs: 0},
      ],
    },
    {
      ...base,
      id: 'c-06',
      template: 'suggestion',
      title: '周三的文档，现在定个开始时间？',
      html: '<h4>周三的文档，现在定个开始时间？</h4><p>口头答应了，还没进日历。</p><button class="mini">加到日历</button>',
      evidence: [
        {start: `${day}T14:03:00+08:00`, end: `${day}T14:03:11+08:00`, segmentId: 'seg-04', offsetMs: 60000},
      ],
    },
  ];
}

export type FakeInbox = jest.Mocked<InboxClient>;

export function makeFakeInboxClient(options: {cards?: Card[]; themes?: ThemeIndex} = {}): FakeInbox {
  let cards = options.cards ?? inboxCards();
  const themes = options.themes ?? themeIndex;

  return {
    fetchInbox: jest.fn(async () => cards),
    sendFeedback: jest.fn(async () => {}),
    generate: jest.fn(async () => {
      cards = inboxCards();
      return cards;
    }),
    fetchThemes: jest.fn(async () => themes),
    coverUrl: jest.fn((theme: ThemeManifest) => `http://10.0.2.2:8790/themes/${theme.cover}`),
  };
}

export type FakePlayer = {
  player: AudioPlayer;
  played: PlayRequest[];
  stopped: number;
  emit(state: AudioState): void;
};

export function makeFakePlayer(): FakePlayer {
  const played: PlayRequest[] = [];
  const listeners = new Set<(state: AudioState) => void>();
  let stopped = 0;
  const player: AudioPlayer = {
    play: jest.fn(async (request: PlayRequest) => {
      played.push(request);
    }),
    stop: jest.fn(async () => {
      stopped += 1;
    }),
    onState: jest.fn((listener: (state: AudioState) => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    }),
  };
  return {
    player,
    played,
    get stopped() {
      return stopped;
    },
    emit(state: AudioState) {
      listeners.forEach(listener => listener(state));
    },
  };
}
