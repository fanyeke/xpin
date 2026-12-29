import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AsrProvider } from '../src/asr/provider.ts';
import { SAMPLE_SIZE, samplePairs, tallyJudgements } from '../src/asr/quality.ts';
import { openDb, type XpinDb } from '../src/db.ts';
import { createLogger, localDay } from '../src/log.ts';
import { createPairing } from '../src/pairing.ts';
import { createPipeline } from '../src/pipeline.ts';
import { startServer, type HttpServer } from '../src/server.ts';
import type { SegmentRecord, StoredTranscriptLine } from '../src/types.ts';
import { makeWav } from './helpers.ts';

const AT = new Date(2026, 11, 29, 10, 0, 0);
const NOW = new Date(2026, 11, 29, 12, 0, 0);
const DAY = localDay(AT);
const SEGMENT = 'pixel8-20261229-0007';
const LEFT = 'whisper.cpp';
const RIGHT = 'sensevoice';

let dataDir: string;
let db: XpinDb;
let server: HttpServer;
let providers: { left: AsrProvider; right: AsrProvider };

function segment(over: Partial<SegmentRecord> = {}): SegmentRecord {
  return {
    id: SEGMENT,
    day: DAY,
    startedAt: AT.toISOString(),
    durationMs: 30_000,
    format: 'wav',
    sampleRate: 16_000,
    trigger: 'vad',
    deviceId: 'pixel8',
    sourceName: 'seg.wav',
    state: 'transcribed',
    path: `audio/${DAY}/${SEGMENT}.wav`,
    ...over,
  };
}

/** Both sides transcribed the same 6 s: the left side is our whisper baseline. */
function seedComparison(): void {
  db.insertSegment(segment());
  mkdirSync(join(dataDir, 'audio', DAY), { recursive: true });
  writeFileSync(join(dataDir, 'audio', DAY, `${SEGMENT}.wav`), makeWav({ seconds: 1 }));
  db.saveTranscriptLines({
    segmentId: SEGMENT,
    day: DAY,
    provider: LEFT,
    lines: [
      { offsetMs: 40, endOffsetMs: 1540, text: '今天上午十点' },
      { offsetMs: 1770, endOffsetMs: 6980, text: '我在时间轴上测试中文转写' },
    ],
  });
  db.saveTranscriptLines({
    segmentId: SEGMENT,
    day: DAY,
    provider: RIGHT,
    lines: [
      { offsetMs: 40, endOffsetMs: 1540, text: '今天上午十点' },
      { offsetMs: 1770, endOffsetMs: 6980, text: '我在时间轴上测试中文转写关键词' },
    ],
  });
}

beforeEach(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'xpin-quality-'));
  db = openDb(join(dataDir, 'db', 'xpin.sqlite'));
  const pairing = createPairing({ configPath: join(dataDir, 'config.json') });
  providers = {
    left: {
      id: LEFT,
      transcribe: async (_wav, ctx) => [
        {
          id: `${ctx.segmentId}-u0000`,
          day: DAY,
          start: ctx.startedAt,
          end: new Date(AT.getTime() + 1500).toISOString(),
          text: '左边转写',
          segmentId: ctx.segmentId,
          offsetMs: 0,
          asrProvider: LEFT,
        },
      ],
    },
    right: {
      id: RIGHT,
      transcribe: async (_wav, ctx) => [
        {
          id: `${ctx.segmentId}-u0000`,
          day: DAY,
          start: ctx.startedAt,
          end: new Date(AT.getTime() + 1500).toISOString(),
          text: '右边转写',
          segmentId: ctx.segmentId,
          offsetMs: 0,
          asrProvider: RIGHT,
        },
      ],
    },
  };
  server = await startServer({
    dataDir,
    db,
    log: createLogger({ dir: join(dataDir, 'logs'), now: () => NOW }),
    pairing,
    auth: { token: pairing.token(), skip: true, lan: false },
    transcode: async () => {
      throw new Error('the dashboard never transcodes');
    },
    quality: providers,
    now: () => NOW,
  });
});

afterEach(async () => {
  await server.close();
  db.close();
  rmSync(dataDir, { recursive: true, force: true });
});

const line = (segmentId: string, offsetMs: number, text: string): StoredTranscriptLine => ({
  segmentId,
  offsetMs,
  endOffsetMs: offsetMs + 1_000,
  text,
});

describe('judgement tally (docs/04 §6.7 页顶显示两家各对了多少)', () => {
  it('counts who was right and how many pairs were judged', () => {
    expect(
      tallyJudgements([
        { judgement: 'left' },
        { judgement: 'left' },
        { judgement: 'right' },
        { judgement: 'both-wrong' },
      ]),
    ).toEqual({ left: 2, right: 1, bothWrong: 1, total: 4 });
  });

  it('starts from zero when nothing was judged yet', () => {
    expect(tallyJudgements([])).toEqual({ left: 0, right: 0, bothWrong: 0, total: 0 });
  });
});

describe('pairing the two transcripts (docs/04 §6.7 左右并排)', () => {
  it('takes at most twenty sentences, spread across the day', () => {
    const many = Array.from({ length: 45 }, (_, index) => line('seg', index * 2_000, `第 ${index} 句`));

    const pairs = samplePairs({ left: many, right: [], judgements: new Map() });

    expect(SAMPLE_SIZE).toBe(20);
    expect(pairs).toHaveLength(20);
    // Stride sampling: the first and the last of the day are both worth judging.
    expect(pairs[0]!.offsetMs).toBe(0);
    expect(pairs.at(-1)!.offsetMs).toBe(44 * 2_000);
  });

  it('joins the other provider’s lines that cover the same stretch of audio', () => {
    const pairs = samplePairs({
      left: [line(SEGMENT, 0, '今天上午十点')],
      right: [line(SEGMENT, 0, '今天'), line(SEGMENT, 900, '上午10点')],
      judgements: new Map(),
    });

    expect(pairs).toEqual([
      { segmentId: SEGMENT, offsetMs: 0, leftText: '今天上午十点', rightText: '今天上午10点', judgement: undefined },
    ]);
  });

  it('leaves the other side blank when that provider has nothing for the stretch', () => {
    const pairs = samplePairs({ left: [line(SEGMENT, 0, '只有一边')], right: [], judgements: new Map() });
    expect(pairs[0]).toMatchObject({ leftText: '只有一边', rightText: '' });
  });

  it('carries an existing judgement into the pair so the page can show what was decided', () => {
    const key = `${SEGMENT}|0`;
    const pairs = samplePairs({
      left: [line(SEGMENT, 0, '左边')],
      right: [line(SEGMENT, 0, '右边')],
      judgements: new Map([[key, 'right']]),
    });
    expect(pairs[0]!.judgement).toBe('right');
  });
});

describe('pipeline keeps both providers in reach (docs/04 §6.7)', () => {
  it('stores the winning provider’s lines for the dashboard', async () => {
    db.insertSegment(segment({ state: 'received' }));
    await createPipeline({
      db,
      dataDir,
      providers: [providers.right],
      log: createLogger({ dir: join(dataDir, 'logs'), now: () => NOW }),
    }).runOnce();

    expect(db.listDayTranscriptLines(DAY, RIGHT)).toEqual([
      { segmentId: SEGMENT, offsetMs: 0, endOffsetMs: 1_500, text: '右边转写' },
    ]);
    expect(db.listDayTranscriptLines(DAY, LEFT)).toEqual([]);
  });
});

describe('GET /admin/asr (docs/04 §6.7 转写质量看板)', () => {
  it('puts the two providers’ text side by side with a button each way to judge it', async () => {
    seedComparison();
    const html = await fetch(`${server.url}/admin/asr?day=${DAY}`).then((r) => r.text());

    expect(html).toContain('今天上午十点');
    expect(html).toContain('我在时间轴上测试中文转写关键词');
    expect(html).toContain(`data-pair="${SEGMENT}|40"`);
    expect(html).toContain('data-judgement="left"');
    expect(html).toContain('data-judgement="right"');
    expect(html).toContain('data-judgement="both-wrong"');
    expect(html).toContain('左对');
    expect(html).toContain('右对');
    expect(html).toContain('都错');
    expect(html).toContain('data-left-correct="0"');
    expect(html).toContain('data-right-correct="0"');
  });

  it('records a judgement and shows the running tally at the top of the page', async () => {
    seedComparison();
    const judge = (judgement: string, offsetMs: number): Promise<Response> =>
      fetch(`${server.url}/admin/asr/judge`, {
        method: 'POST',
        redirect: 'manual',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ day: DAY, segmentId: SEGMENT, offsetMs: String(offsetMs), judgement }),
      });

    const first = await judge('right', 40);
    expect(first.status).toBe(303);
    expect(first.headers.get('location')).toBe(`/admin/asr?day=${DAY}`);

    await judge('left', 1770);
    const html = await fetch(`${server.url}/admin/asr?day=${DAY}`).then((r) => r.text());

    expect(html).toContain('data-left-correct="1"');
    expect(html).toContain('data-right-correct="1"');
    expect(db.listDayJudgements(DAY)).toEqual([
      {
        day: DAY,
        segmentId: SEGMENT,
        offsetMs: 40,
        leftProvider: LEFT,
        rightProvider: RIGHT,
        judgement: 'right',
        judgedAt: NOW.toISOString(),
      },
      {
        day: DAY,
        segmentId: SEGMENT,
        offsetMs: 1770,
        leftProvider: LEFT,
        rightProvider: RIGHT,
        judgement: 'left',
        judgedAt: NOW.toISOString(),
      },
    ]);
  });

  it('judging the same pair again replaces the earlier answer', async () => {
    seedComparison();
    const judge = (judgement: string): Promise<Response> =>
      fetch(`${server.url}/admin/asr/judge`, {
        method: 'POST',
        redirect: 'manual',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ day: DAY, segmentId: SEGMENT, offsetMs: '40', judgement }),
      });

    await judge('left');
    await judge('both-wrong');

    expect(db.listDayJudgements(DAY)).toHaveLength(1);
    expect(db.listDayJudgements(DAY)[0]!.judgement).toBe('both-wrong');
  });

  it('refuses a judgement it cannot understand instead of storing a typo', async () => {
    seedComparison();
    const response = await fetch(`${server.url}/admin/asr/judge`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ day: DAY, segmentId: SEGMENT, offsetMs: '40', judgement: 'maybe' }),
    });

    expect(response.status).toBe(400);
    expect(db.listDayJudgements(DAY)).toEqual([]);
  });

  it('explains an empty dashboard instead of showing an empty table', async () => {
    const html = await fetch(`${server.url}/admin/asr`).then((r) => r.text());
    expect(html).toContain('还没有可对照的句子');
  });
});

describe('POST /admin/asr/compare (fills the dashboard for a day)', () => {
  it('transcribes a day with both providers and stores both sets of lines', async () => {
    db.insertSegment(segment());
    mkdirSync(join(dataDir, 'audio', DAY), { recursive: true });
    writeFileSync(join(dataDir, 'audio', DAY, `${SEGMENT}.wav`), makeWav({ seconds: 1 }));

    const response = await fetch(`${server.url}/admin/asr/compare?day=${DAY}`, { method: 'POST', redirect: 'manual' });

    expect(response.status).toBe(303);
    expect(db.listDayTranscriptLines(DAY, LEFT).map((l) => l.text)).toEqual(['左边转写']);
    expect(db.listDayTranscriptLines(DAY, RIGHT).map((l) => l.text)).toEqual(['右边转写']);
  });

  it('answers 400 for a malformed day', async () => {
    const response = await fetch(`${server.url}/admin/asr/compare?day=today`, { method: 'POST', redirect: 'manual' });
    expect(response.status).toBe(400);
  });
});
