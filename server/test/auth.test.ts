import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createPairing, loadOrCreateToken, PAIRING_CODE_TTL_MS } from '../src/pairing.ts';

let dataDir: string;
let configPath: string;

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'xpin-pairing-'));
  configPath = join(dataDir, 'config.json');
});

afterEach(() => {
  rmSync(dataDir, { recursive: true, force: true });
});

describe('server token (docs/04 §5.6)', () => {
  it('writes a fresh token into data/config.json on first start', () => {
    const token = loadOrCreateToken(configPath, () => new Date(2026, 11, 29, 10, 0, 0));

    expect(token).toMatch(/^[A-Za-z0-9_-]{40,}$/);
    expect(JSON.parse(readFileSync(configPath, 'utf8'))).toEqual({
      token,
      createdAt: new Date(2026, 11, 29, 10, 0, 0).toISOString(),
    });
    expect(statSync(configPath).mode & 0o077).toBe(0);
  });

  it('keeps the token an earlier run already wrote, so a paired phone stays paired', () => {
    writeFileSync(configPath, JSON.stringify({ token: 'existing-phone-token', createdAt: '2026-12-01T00:00:00.000Z' }));

    expect(loadOrCreateToken(configPath, () => new Date())).toBe('existing-phone-token');
    expect(JSON.parse(readFileSync(configPath, 'utf8')).token).toBe('existing-phone-token');
  });

  it('refuses to start on an unreadable config.json instead of silently re-pairing', () => {
    writeFileSync(configPath, 'not json at all');
    expect(() => loadOrCreateToken(configPath, () => new Date())).toThrow(/config\.json/);

    writeFileSync(configPath, JSON.stringify({ createdAt: '2026-12-01T00:00:00.000Z' }));
    expect(() => loadOrCreateToken(configPath, () => new Date())).toThrow(/token/);
  });
});

describe('pairing code (docs/04 §5.2, §5.6: 6 digits, 5 minutes, one use)', () => {
  it('issues a six digit code that stays the same until it is used or expires', () => {
    let clock = new Date(2026, 11, 29, 10, 0, 0).getTime();
    const pairing = createPairing({ configPath, now: () => new Date(clock) });

    const code = pairing.code();
    expect(code).toMatch(/^[0-9]{6}$/);
    expect(pairing.code()).toBe(code);

    clock += PAIRING_CODE_TTL_MS - 1;
    expect(pairing.code()).toBe(code);
  });

  it('redeems a code exactly once and hands back the server token', () => {
    const pairing = createPairing({ configPath, now: () => new Date(2026, 11, 29, 10, 0, 0) });
    const code = pairing.code();

    expect(pairing.redeem(code)).toBe(pairing.token());
    expect(pairing.redeem(code)).toBeUndefined();
  });

  it('gives out a new code after the old one was used', () => {
    const pairing = createPairing({ configPath, now: () => new Date(2026, 11, 29, 10, 0, 0) });
    const first = pairing.code();
    pairing.redeem(first);

    const second = pairing.code();
    expect(second).toMatch(/^[0-9]{6}$/);
    expect(pairing.redeem(second)).toBe(pairing.token());
  });

  it('refuses a wrong code, a malformed code and a code nobody was shown', () => {
    const pairing = createPairing({ configPath, now: () => new Date(2026, 11, 29, 10, 0, 0) });
    expect(pairing.redeem('123456')).toBeUndefined();

    const code = pairing.code();
    const wrong = code === '000000' ? '000001' : '000000';
    expect(pairing.redeem(wrong)).toBeUndefined();
    expect(pairing.redeem('12345')).toBeUndefined();
    expect(pairing.redeem('abcdef')).toBeUndefined();
    // The wrong guesses must not burn the real code.
    expect(pairing.redeem(code)).toBe(pairing.token());
  });

  it('refuses a code after five minutes and issues a new one', () => {
    let clock = new Date(2026, 11, 29, 10, 0, 0).getTime();
    const pairing = createPairing({ configPath, now: () => new Date(clock) });
    const code = pairing.code();

    clock += PAIRING_CODE_TTL_MS;
    expect(pairing.redeem(code)).toBeUndefined();

    const next = pairing.code();
    expect(next).toMatch(/^[0-9]{6}$/);
    expect(pairing.redeem(code)).toBeUndefined();
    expect(pairing.redeem(next)).toBe(pairing.token());
  });

  it('creates the data/config.json token the first time a code is shown', () => {
    expect(existsSync(configPath)).toBe(false);
    const pairing = createPairing({ configPath, now: () => new Date(2026, 11, 29, 10, 0, 0) });
    pairing.code();
    expect(existsSync(configPath)).toBe(true);
  });
});
