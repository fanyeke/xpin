import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, type XpinDb } from '../src/db.ts';
import { localDay } from '../src/log.ts';
import { createLogger } from '../src/log.ts';
import { createInboxWatcher } from '../src/inbox.ts';
import type { Transcode } from '../src/ingest.ts';

const RECORDED_AT = new Date(2026, 11, 29, 10, 0, 0);
const NOW = new Date(2026, 11, 29, 12, 0, 0);

let dataDir: string;
let db: XpinDb;
let inboxDir: string;

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'xpin-inbox-'));
  inboxDir = join(dataDir, 'inbox');
  mkdirSync(inboxDir, { recursive: true });
  db = openDb(join(dataDir, 'db', 'xpin.sqlite'));
});

afterEach(() => {
  db.close();
  rmSync(dataDir, { recursive: true, force: true });
});

/** Stands in for ffmpeg: writes the canonical file and reports its duration. */
function fakeTranscode(calls: { src: string; dest: string }[] = [], durationMs = 30_000): Transcode {
  return async ({ src, dest }) => {
    calls.push({ src, dest });
    mkdirSync(join(dest, '..'), { recursive: true });
    writeFileSync(dest, Buffer.from('RIFF-fake-transcoded'));
    return { channels: 1, sampleRate: 16_000, bitsPerSample: 16, dataBytes: durationMs * 32, durationMs };
  };
}

function drop(name: string, contents = 'raw audio bytes', mtime = RECORDED_AT): string {
  const path = join(inboxDir, name);
  writeFileSync(path, contents);
  utimesSync(path, mtime, mtime);
  return path;
}

function watcher(transcode: Transcode, pollIntervalMs = 5) {
  return createInboxWatcher({
    dataDir,
    db,
    transcode,
    log: createLogger({ dir: join(dataDir, 'logs'), now: () => NOW }),
    now: () => NOW,
    pollIntervalMs,
  });
}

async function waitFor(predicate: () => boolean, timeoutMs = 3000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('timed out waiting for the inbox watcher');
}

describe('inbox watcher: dropped file -> transcoded WAV -> index row (docs/04 §5.3, §5.4, §6.1)', () => {
  it('stores a dropped file as a received segment on the day of its recording time', async () => {
    drop('morning-talk.wav', 'raw audio bytes');
    const watcherInstance = watcher(fakeTranscode());

    const ingested = await watcherInstance.scanOnce();

    expect(ingested).toHaveLength(1);
    const record = ingested[0]!;
    expect(record.id).toMatch(/^inbox-morning-talk-[0-9a-f]{8}$/);
    expect(record).toMatchObject({
      day: localDay(RECORDED_AT),
      startedAt: RECORDED_AT.toISOString(),
      durationMs: 30_000,
      format: 'wav',
      sampleRate: 16_000,
      trigger: 'inbox',
      deviceId: 'local',
      sourceName: 'morning-talk.wav',
      state: 'received',
      path: `audio/${localDay(RECORDED_AT)}/${record.id}.wav`,
    });
    expect(existsSync(join(dataDir, record.path))).toBe(true);
    expect(db.getSegment(record.id)).toEqual(record);
    // The dropped file is the owner's original: it stays where it was put.
    expect(existsSync(join(inboxDir, 'morning-talk.wav'))).toBe(true);
  });

  it('ignores the same file on the next scan, so a restart never double indexes', async () => {
    drop('morning-talk.wav');
    const calls: { src: string; dest: string }[] = [];
    const watcherInstance = watcher(fakeTranscode(calls));

    expect(await watcherInstance.scanOnce()).toHaveLength(1);
    expect(await watcherInstance.scanOnce()).toEqual([]);
    expect(calls).toHaveLength(1);
    expect(db.listDaySegments(localDay(RECORDED_AT))).toHaveLength(1);
  });

  it('treats a new file with the same name but different content as a new segment', async () => {
    drop('memo.wav', 'first take');
    const watcherInstance = watcher(fakeTranscode());
    const first = await watcherInstance.scanOnce();
    drop('memo.wav', 'second take');
    const second = await watcherInstance.scanOnce();

    expect(second).toHaveLength(1);
    expect(second[0]!.id).not.toBe(first[0]!.id);
  });

  it('skips files still being copied in, and non-audio or hidden entries', async () => {
    drop('fresh.wav', 'still copying', NOW);
    drop('notes.txt', 'not audio');
    drop('.DS_Store', 'hidden');
    mkdirSync(join(inboxDir, 'subdir'));
    const calls: { src: string; dest: string }[] = [];

    expect(await watcher(fakeTranscode(calls)).scanOnce()).toEqual([]);
    expect(calls).toEqual([]);
  });

  it('keeps going when one file fails to transcode and reports it in the log', async () => {
    drop('broken.wav', 'not decodable');
    drop('good.wav', 'decodable');
    const partial: Transcode = async ({ src, dest }) => {
      if (src.endsWith('broken.wav')) throw new Error('ffmpeg failed (exit 1): Invalid data found');
      mkdirSync(join(dest, '..'), { recursive: true });
      writeFileSync(dest, Buffer.from('RIFF-ok'));
      return { channels: 1, sampleRate: 16_000, bitsPerSample: 16, dataBytes: 32_000, durationMs: 1000 };
    };

    const ingested = await watcher(partial).scanOnce();

    expect(ingested.map((s) => s.sourceName)).toEqual(['good.wav']);
    const logText = readFileSync(join(dataDir, 'logs', `${localDay(NOW)}.log`), 'utf8');
    expect(logText).toContain('inbox.failed');
    expect(logText).toContain('broken.wav');
  });

  it('leaves an already stored file alone, so polling costs no work and no log noise', async () => {
    drop('morning-talk.wav');
    const calls: { src: string; dest: string }[] = [];
    const watcherInstance = watcher(fakeTranscode(calls));
    const logFile = join(dataDir, 'logs', `${localDay(NOW)}.log`);

    await watcherInstance.scanOnce();
    const linesAfterFirst = readFileSync(logFile, 'utf8').split('\n').filter(Boolean).length;
    await watcherInstance.scanOnce();
    await watcherInstance.scanOnce();

    expect(calls).toHaveLength(1);
    expect(readFileSync(logFile, 'utf8').split('\n').filter(Boolean)).toHaveLength(linesAfterFirst);
  });

  it('does not retry a file that failed to transcode on every poll', async () => {
    drop('broken.wav', 'not decodable');
    const calls: string[] = [];
    const failing: Transcode = async ({ src }) => {
      calls.push(src);
      throw new Error('ffmpeg failed (exit 1): Invalid data found');
    };
    const watcherInstance = watcher(failing);

    await watcherInstance.scanOnce();
    await watcherInstance.scanOnce();
    await watcherInstance.scanOnce();

    expect(calls).toHaveLength(1);
    const logLines = readFileSync(join(dataDir, 'logs', `${localDay(NOW)}.log`), 'utf8')
      .split('\n')
      .filter((line) => line.includes('inbox.failed'));
    expect(logLines).toHaveLength(1);
  });

  it('polls the inbox on its own timer and stops cleanly', async () => {
    const watcherInstance = watcher(fakeTranscode(), 5);
    drop('dropped-later.wav');

    watcherInstance.start();
    await waitFor(() => db.listDaySegments(localDay(RECORDED_AT)).length === 1);
    watcherInstance.stop();

    drop('after-stop.wav', 'another take');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(db.listDaySegments(localDay(RECORDED_AT))).toHaveLength(1);
  });
});
