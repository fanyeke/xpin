import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLogger } from '../src/log.ts';

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'xpin-log-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function lines(file: string): Record<string, unknown>[] {
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((l) => l.length > 0)
    .map((l) => JSON.parse(l) as Record<string, unknown>);
}

describe('logger (docs/04 §9.1 JSON Lines, one file per day)', () => {
  it('writes one JSON object per line into <dataDir>/logs/YYYY-MM-DD.log', () => {
    const day = new Date(2026, 11, 29, 23, 30, 0);
    const log = createLogger({ dir: join(dir, 'logs'), now: () => day });
    log.info('server.started', { port: 8787 });
    log.error('asr.failed', { segmentId: 'seg-1', reason: 'exit 1' });

    const file = join(dir, 'logs', '2026-12-29.log');
    const records = lines(file);
    expect(records).toHaveLength(2);
    expect(records[0]).toMatchObject({ level: 'info', event: 'server.started', port: 8787 });
    expect(records[1]).toMatchObject({
      level: 'error',
      event: 'asr.failed',
      segmentId: 'seg-1',
      reason: 'exit 1',
    });
    expect(records[0]!.ts).toBe(day.toISOString());
  });

  it('starts a new file when the local date changes and appends within the same day', () => {
    const lateNight = new Date(2026, 11, 29, 23, 30, 0);
    const earlyMorning = new Date(2026, 11, 30, 0, 30, 0);
    let clock = lateNight;
    const log = createLogger({ dir: join(dir, 'logs'), now: () => clock });

    log.info('a');
    log.info('b');
    clock = earlyMorning;
    log.warn('c');

    expect(readdirSync(join(dir, 'logs')).sort()).toEqual(['2026-12-29.log', '2026-12-30.log']);
    expect(lines(join(dir, 'logs', '2026-12-29.log')).map((r) => r.event)).toEqual(['a', 'b']);
    expect(lines(join(dir, 'logs', '2026-12-30.log')).map((r) => r.event)).toEqual(['c']);
  });

  it('keeps a reserved key from being overwritten by log fields', () => {
    const log = createLogger({ dir: join(dir, 'logs'), now: () => new Date(2026, 0, 2, 8, 0, 0) });
    log.info('x', { event: 'spoofed', level: 'error' });
    const [record] = lines(join(dir, 'logs', '2026-01-02.log'));
    expect(record).toMatchObject({ event: 'x', level: 'info' });
  });
});
