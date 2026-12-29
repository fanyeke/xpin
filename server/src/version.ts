import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

let cached: string | undefined;

/**
 * The version reported to a phone on pairing. Read from package.json so there is one place to bump;
 * an unreadable package.json reports 'unknown' rather than an invented number.
 */
export function serverVersion(): string {
  if (cached !== undefined) return cached;
  try {
    const raw = readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8');
    const version = (JSON.parse(raw) as { version?: unknown }).version;
    cached = typeof version === 'string' ? version : 'unknown';
  } catch {
    cached = 'unknown';
  }
  return cached;
}
