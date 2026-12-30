import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

export type LogFields = Record<string, unknown>;

export type Logger = {
  info(event: string, fields?: LogFields): void;
  warn(event: string, fields?: LogFields): void;
  error(event: string, fields?: LogFields): void;
};

export type LoggerOptions = {
  dir: string;
  now?: () => Date;
};

type LogLevel = 'info' | 'warn' | 'error';

/** Local calendar day, matching the day buckets used for audio storage. */
export function localDay(at: Date): string {
  const y = at.getFullYear();
  const m = String(at.getMonth() + 1).padStart(2, '0');
  const d = String(at.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** JSON Lines writer: one file per local day under <dir>/YYYY-MM-DD.log. */
export function createLogger(options: LoggerOptions): Logger {
  const now = options.now ?? ((): Date => new Date());
  mkdirSync(options.dir, { recursive: true });

  const write = (level: LogLevel, event: string, fields?: LogFields): void => {
    const at = now();
    // Reserved keys come last so log fields can never rewrite ts/level/event.
    const record = { ...fields, ts: at.toISOString(), level, event };
    appendFileSync(join(options.dir, `${localDay(at)}.log`), `${JSON.stringify(record)}\n`, 'utf8');
  };

  return {
    info: (event, fields) => write('info', event, fields),
    warn: (event, fields) => write('warn', event, fields),
    error: (event, fields) => write('error', event, fields),
  };
}
