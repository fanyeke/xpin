import { describe, expect, it } from 'vitest';
import {
  DEFAULT_EVIDENCE_MS,
  isTemplateName,
  MAX_CARDS_PER_DAY,
  MAX_EVENT_SUMMARY_CHARS,
  MAX_TITLE_CHARS,
  parseEvents,
  parseGenerationCards,
  type TimelineSegment,
} from '../src/agent/cards.ts';

const DAY = '2026-12-29';
const SEGMENTS: TimelineSegment[] = [
  { id: 'inbox-talk-1111aaaa', startedAt: '2026-12-29T06:02:00.000Z', durationMs: 120_000 },
  { id: 'pixel8-0007', startedAt: '2026-12-29T08:10:00.000Z', durationMs: 60_000 },
];
const segments = new Map(SEGMENTS.map((segment) => [segment.id, segment]));

const RAW_EVENTS = [
  {
    id: 'e1',
    start: '2026-12-29T06:02:00.000Z',
    end: '2026-12-29T06:04:00.000Z',
    title: '和同事过接口文档',
    what: '对方问分页参数，你答 pageNo 从 1 开始',
    quotes: ['文档我周三前给你'],
    segmentId: 'inbox-talk-1111aaaa',
    offsetMs: 0,
    salience: 4,
    kind: 'promise',
  },
];

function context(): {
  day: string;
  events: ReturnType<typeof parseEvents>['events'];
  alias: Map<string, string>;
  segments: Map<string, TimelineSegment>;
  utterances: Map<string, { segmentId: string; offsetMs: number }>;
} {
  const { events, alias } = parseEvents(RAW_EVENTS, { day: DAY, segments });
  return {
    day: DAY,
    events,
    alias,
    segments,
    utterances: new Map([['seg-1-u1', { segmentId: 'inbox-talk-1111aaaa', offsetMs: 8000 }]]),
  };
}

describe('template names (docs/04 §7.4: Agent may compose and name new templates)', () => {
  it('accepts the six built-in names and hyphenated names of its own', () => {
    for (const name of ['day', 'event', 'pattern', 'question', 'suggestion', 'quote', 'meeting-grid', 'tool-loop']) {
      expect(isTemplateName(name)).toBe(true);
    }
  });

  it('rejects uppercase, digits, spaces and punctuation', () => {
    for (const name of ['Day', 'meeting2', 'my grid', 'card!', '', '-lead', 'trail-', 'double--dash']) {
      expect(isTemplateName(name)).toBe(false);
    }
  });
});

describe('event extraction yields the docs/04 §3 Event shape', () => {
  it('keeps the fields the card stage reads and qualifies the id with the day', () => {
    const { events, alias } = context();
    expect(events).toEqual([
      {
        id: 'ev-2026-12-29-1',
        day: DAY,
        start: '2026-12-29T06:02:00.000Z',
        end: '2026-12-29T06:04:00.000Z',
        kind: 'promise',
        title: '和同事过接口文档',
        summary: '对方问分页参数，你答 pageNo 从 1 开始',
        salience: 4,
        quotes: ['文档我周三前给你'],
        evidenceUtteranceIds: [],
      },
    ]);
    expect(alias.get('e1')).toBe('ev-2026-12-29-1');
  });

  it('clamps salience into 1..5 and falls back to kind talk for an unknown kind', () => {
    const raw = [
      { ...RAW_EVENTS[0], id: 'a', salience: 9, kind: 'chat' },
      { ...RAW_EVENTS[0], id: 'b', salience: 0 },
      { ...RAW_EVENTS[0], id: 'c', salience: 'high' },
    ];
    const { events } = parseEvents(raw, { day: DAY, segments });
    expect(events.map((event) => event.salience)).toEqual([5, 1, 3]);
    expect(events[0]!.kind).toBe('talk');
    expect(events[0]!.id).toBe('ev-2026-12-29-1');
  });

  it('drops an event whose title is empty or whose segment is not in the timeline', () => {
    const raw = [
      { ...RAW_EVENTS[0], id: 'a', title: '   ' },
      { ...RAW_EVENTS[0], id: 'b', segmentId: 'ghost-segment' },
      { ...RAW_EVENTS[0], id: 'c', segmentId: undefined },
    ];
    const { events, alias } = parseEvents(raw, { day: DAY, segments });
    expect(events).toEqual([]);
    expect(alias.size).toBe(0);
  });

  it('truncates a runaway title and summary instead of rejecting the event', () => {
    const raw = [{ ...RAW_EVENTS[0], id: 'a', title: '标'.repeat(60), what: '要'.repeat(400) }];
    const { events } = parseEvents(raw, { day: DAY, segments });
    expect(events[0]!.title.length).toBeLessThanOrEqual(MAX_TITLE_CHARS);
    expect(events[0]!.summary.length).toBeLessThanOrEqual(MAX_EVENT_SUMMARY_CHARS);
  });

  it('derives the event window from the segment when the model gives no usable start', () => {
    const raw = [{ ...RAW_EVENTS[0], id: 'a', start: 'yesterday', end: undefined, offsetMs: 30_000 }];
    const { events } = parseEvents(raw, { day: DAY, segments });
    expect(events[0]!.start).toBe('2026-12-29T06:02:30.000Z');
    expect(events[0]!.end).toBe('2026-12-29T06:04:00.000Z');
  });

  it('ignores a non-array payload', () => {
    expect(parseEvents({ events: RAW_EVENTS[0] }, { day: DAY, segments }).events).toEqual([]);
    expect(parseEvents(null, { day: DAY, segments }).events).toEqual([]);
  });
});

describe('card shape (docs/04 §3 Card)', () => {
  const base = {
    template: 'event',
    title: '和同事过接口文档',
    html: '<h4>和同事过接口文档</h4><p class="ctx">对方问了分页参数</p>',
    eventIds: ['e1'],
    evidence: [{ segmentId: 'inbox-talk-1111aaaa', offsetMs: 0, quote: '文档我周三前给你' }],
  };

  it('keeps a well-formed card and resolves its evidence against the timeline', () => {
    const result = parseGenerationCards({ cards: [base] }, context());
    expect(result.dropped).toEqual([]);
    expect(result.cards).toHaveLength(1);
    expect(result.cards[0]).toEqual({
      template: 'event',
      title: '和同事过接口文档',
      html: base.html,
      classes: [],
      eventIds: ['ev-2026-12-29-1'],
      evidence: [
        {
          start: '2026-12-29T06:02:00.000Z',
          end: '2026-12-29T06:02:15.000Z',
          segmentId: 'inbox-talk-1111aaaa',
          offsetMs: 0,
          quote: '文档我周三前给你',
        },
      ],
    });
  });

  it('drops a card with no evidence at all', () => {
    const result = parseGenerationCards({ cards: [{ ...base, evidence: [] }] }, context());
    expect(result.cards).toEqual([]);
    expect(result.dropped[0]!.reason).toMatch(/evidence/);
  });

  it('drops a card whose evidence all points outside the timeline', () => {
    const result = parseGenerationCards({ cards: [{ ...base, evidence: [{ segmentId: 'ghost', offsetMs: 0 }] }] }, context());
    expect(result.cards).toEqual([]);
    expect(result.dropped[0]!.reason).toMatch(/evidence/);
  });

  it('drops a card with no eventIds, and filters eventIds the extractor does not know', () => {
    const empty = parseGenerationCards({ cards: [{ ...base, eventIds: [] }] }, context());
    expect(empty.cards).toEqual([]);
    expect(empty.dropped[0]!.reason).toBe('no_event_ids');

    const partial = parseGenerationCards({ cards: [{ ...base, eventIds: ['e1', 'e404'] }] }, context());
    expect(partial.cards[0]!.eventIds).toEqual(['ev-2026-12-29-1']);
  });

  it('accepts the day-qualified event id as well as the raw one', () => {
    const result = parseGenerationCards({ cards: [{ ...base, eventIds: ['ev-2026-12-29-1'] }] }, context());
    expect(result.cards[0]!.eventIds).toEqual(['ev-2026-12-29-1']);
  });

  it('resolves evidence that cites a sentence, or an utterance id in the segmentId field', () => {
    // Observed on a real reply: the card stage never sees the timeline, so the model wrote an
    // utterance id into segmentId. The sentence knows its own segment and offset.
    const context_ = context();
    const byUtterance = parseGenerationCards({ cards: [{ ...base, evidence: [{ utteranceId: 'seg-1-u1' }] }] }, context_);
    expect(byUtterance.cards[0]!.evidence).toEqual([
      {
        start: '2026-12-29T06:02:08.000Z',
        end: '2026-12-29T06:02:23.000Z',
        segmentId: 'inbox-talk-1111aaaa',
        offsetMs: 8000,
      },
    ]);

    const bySegmentField = parseGenerationCards({ cards: [{ ...base, evidence: [{ segmentId: 'seg-1-u1', offsetMs: 0 }] }] }, context_);
    expect(bySegmentField.cards[0]!.evidence[0]!.offsetMs).toBe(8000);
    expect(bySegmentField.cards[0]!.evidence[0]!.segmentId).toBe('inbox-talk-1111aaaa');
  });

  it('clamps an evidence offset past the end of the segment, keeping a playable window', () => {
    const result = parseGenerationCards(
      { cards: [{ ...base, evidence: [{ segmentId: 'pixel8-0007', offsetMs: 999_999 }] }] },
      context(),
    );
    const evidence = result.cards[0]!.evidence[0]!;
    expect(evidence.offsetMs).toBe(59_000);
    expect(evidence.start).toBe('2026-12-29T08:10:59.000Z');
    expect(evidence.end).toBe('2026-12-29T08:11:00.000Z');
  });

  it('honours a playable duration the model asked for, clamped to the segment', () => {
    const result = parseGenerationCards(
      { cards: [{ ...base, evidence: [{ segmentId: 'pixel8-0007', offsetMs: 10_000, durationMs: 25_000 }] }] },
      context(),
    );
    const evidence = result.cards[0]!.evidence[0]!;
    expect(evidence.start).toBe('2026-12-29T08:10:10.000Z');
    expect(evidence.end).toBe('2026-12-29T08:10:35.000Z');
  });

  it('normalises the template name and drops a card whose template is not a valid name', () => {
    const lower = parseGenerationCards({ cards: [{ ...base, template: 'Pattern' }] }, context());
    expect(lower.cards[0]!.template).toBe('pattern');

    const bad = parseGenerationCards({ cards: [{ ...base, template: 'card!' }] }, context());
    expect(bad.cards).toEqual([]);
    expect(bad.dropped[0]!.reason).toMatch(/template/);
  });

  it('accepts a new template name and keeps the class names it declares', () => {
    const result = parseGenerationCards(
      { cards: [{ ...base, template: 'meeting-grid', classes: ['meeting-grid', 'tl', 'bad name!'] }] },
      context(),
    );
    expect(result.cards[0]!.template).toBe('meeting-grid');
    expect(result.cards[0]!.classes).toEqual(['meeting-grid', 'tl']);
  });

  it('drops a declared class name that belongs to the page shell', () => {
    const result = parseGenerationCards(
      { cards: [{ ...base, classes: ['cover', 'play', 'fb', 'meeting-grid'] }] },
      context(),
    );
    expect(result.cards[0]!.classes).toEqual(['meeting-grid']);
  });

  it('truncates a runaway title at a code point instead of cutting a surrogate pair in half', () => {
    const title = `${'一'.repeat(18)}😀二二三`;
    const result = parseGenerationCards({ cards: [{ ...base, title }] }, context());

    const truncated = result.cards[0]!.title;
    expect(truncated).toBe(`${'一'.repeat(18)}😀…`);
    // No lone surrogate: every character of the result is a whole code point.
    expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(truncated)).toBe(false);
    expect([...truncated]).toHaveLength(MAX_TITLE_CHARS);
  });

  it('truncates a runaway title and caps the cards per day', () => {
    const long = parseGenerationCards({ cards: [{ ...base, title: '标'.repeat(80) }] }, context());
    expect(long.cards[0]!.title.length).toBeLessThanOrEqual(MAX_TITLE_CHARS);

    const many = parseGenerationCards({ cards: Array.from({ length: 20 }, () => base) }, context());
    expect(many.cards).toHaveLength(MAX_CARDS_PER_DAY);
    expect(many.dropped).toHaveLength(8);
    expect(many.dropped.every((note) => note.reason === 'over_daily_cap')).toBe(true);
  });

  it('refuses to take a feedback value from the model', () => {
    const result = parseGenerationCards({ cards: [{ ...base, feedback: 'useful' }] }, context());
    expect(result.cards[0]).not.toHaveProperty('feedback');
  });

  it('drops cards that are not objects and ignores a payload without a cards array', () => {
    const result = parseGenerationCards({ cards: [null, 'text', 42, base] }, context());
    expect(result.cards).toHaveLength(1);
    expect(result.dropped).toHaveLength(3);
    expect(parseGenerationCards('not json', context()).cards).toEqual([]);
  });

  it('defaults the listen window to a short excerpt', () => {
    expect(DEFAULT_EVIDENCE_MS).toBe(15_000);
  });
});
