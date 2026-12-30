import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { toSentences } from '../src/asr/whisper-json.ts';

function fixture(name: string): unknown {
  return JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
}

/** Minimal payload in the exact shape whisper-cli writes (see fixtures/whisper-zh-tokens.json). */
function payload(segments: { from: number; to: number; text: string; tokens?: [string, number, number][] }[]): unknown {
  return {
    transcription: segments.map((s) => ({
      timestamps: { from: '00:00:00,000', to: '00:00:00,000' },
      offsets: { from: s.from, to: s.to },
      text: s.text,
      ...(s.tokens
        ? {
            tokens: s.tokens.map(([text, from, to]) => ({
              text,
              timestamps: { from: '00:00:00,000', to: '00:00:00,000' },
              offsets: { from, to },
            })),
          }
        : {}),
    })),
  };
}

describe('whisper.cpp JSON adapter (docs/04 §6.2a)', () => {
  it('splits a recorded 30 s take into playable sentences with real token timestamps', () => {
    // Recorded 2026-12-30 from say -v Tingting + whisper-cli -m ggml-large-v3-turbo.bin -l zh -ojf.
    const sentences = toSentences(fixture('whisper-zh-tokens.json'));
    expect(sentences.map((s) => [s.offsetMs, s.endOffsetMs, s.text])).toEqual([
      [60, 4170, '今天早上8点半起床,先煮了一杯咖啡,'],
      [4430, 8880, '然后我打开电脑,检查了一下昨晚的录音文件,'],
      [9200, 12930, '一共有12个分段,上午10点开会,'],
      [12980, 15210, '讨论下个版本要做的功能,'],
      [15560, 19500, '重点是时间轴页面,中午和同事一起吃了饭,'],
      [19590, 24840, '聊到最近在读的一本书,下午整理数据的时候发现,'],
      [24840, 27660, '有几段音频没有转写出来,'],
      [27660, 29840, '需要重新处理一遍。'],
    ]);
    expect(sentences.map((s) => s.index)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });

  it('merges a short clause across a whisper segment boundary and drops special tokens', () => {
    const sentences = toSentences(
      payload([
        {
          from: 0,
          to: 1900,
          text: '你好',
          tokens: [
            ['[_BEG_]', 0, 0],
            ['你好', 100, 400],
            ['，', 400, 900],
          ],
        },
        {
          from: 1000,
          to: 4000,
          text: '今天把时间轴做完!',
          tokens: [
            ['今天', 1000, 1200],
            ['把时间轴做完', 1200, 3000],
            ['!', 3000, 3800],
            ['[_TT_100]', 3800, 3800],
          ],
        },
      ]),
    );
    // '你好，' is only 3 characters, so it does not earn its own line: it joins the next clause.
    expect(sentences.map((s) => [s.offsetMs, s.endOffsetMs, s.text])).toEqual([
      [100, 3800, '你好，今天把时间轴做完!'],
    ]);
  });

  it('does not merge across a real silence between whisper segments', () => {
    const sentences = toSentences(
      payload([
        { from: 0, to: 2000, text: '第一段没标点', tokens: [['第一段没标点', 100, 2000]] },
        { from: 30_000, to: 32_000, text: '隔了很久', tokens: [['隔了很久', 30_000, 32_000]] },
      ]),
    );
    expect(sentences.map((s) => s.text)).toEqual(['第一段没标点', '隔了很久']);
  });

  it('falls back to the segment offsets when a segment carries no token list', () => {
    const sentences = toSentences(
      payload([{ from: 500, to: 2500, text: ' 只有整段文字。 ' }, { from: 3000, to: 4000, text: '   ' }]),
    );
    expect(sentences.map((s) => [s.offsetMs, s.endOffsetMs, s.text])).toEqual([[500, 2500, '只有整段文字。']]);
  });

  it('breaks a run-on stretch of speech once it exceeds the length budget', () => {
    const chunk: [string, number, number][] = Array.from({ length: 14 }, (_, i) => [
      '一二三四五',
      1000 + i * 500,
      1500 + i * 500,
    ]);
    const sentences = toSentences(payload([{ from: 0, to: 8000, text: '', tokens: chunk }]));
    expect(sentences.map((s) => [s.offsetMs, s.endOffsetMs, s.text.length])).toEqual([
      [1000, 7000, 60],
      [7000, 8000, 10],
    ]);
  });

  it('breaks a run-on stretch of speech once it exceeds the duration budget', () => {
    // 2.5 s of sound every 3 s: no punctuation, no silence wide enough to split on.
    const chunk: [string, number, number][] = Array.from({ length: 9 }, (_, i) => [
      '嗯',
      i * 3000,
      i * 3000 + 2500,
    ]);
    const sentences = toSentences(payload([{ from: 0, to: 30_000, text: '', tokens: chunk }]));
    expect(sentences.map((s) => [s.offsetMs, s.endOffsetMs, s.text])).toEqual([
      [0, 20_500, '嗯嗯嗯嗯嗯嗯嗯'],
      [21_000, 26_500, '嗯嗯'],
    ]);
  });

  it('fails closed when the payload is not a whisper result', () => {
    expect(() => toSentences(null)).toThrow(/transcription/);
    expect(() => toSentences({})).toThrow(/transcription/);
    expect(() => toSentences({ transcription: [{ text: 42 }] })).toThrow(/text/);
    expect(toSentences({ transcription: [] })).toEqual([]);
  });
});
