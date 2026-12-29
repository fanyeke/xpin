import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** A pairing code is good for five minutes and for one use (docs/04 §5.2). */
export const PAIRING_CODE_TTL_MS = 5 * 60_000;

export type PairingService = {
  /** The token the phone sends as `Authorization: Bearer <token>`. */
  token(): string;
  /** The code currently on screen; a fresh one is issued after use or expiry. */
  code(): string;
  /** One use only: returns the token, or undefined for a wrong, expired or already used code. */
  redeem(code: string): string | undefined;
};

export type PairingOptions = {
  /** data/config.json next to the database, so a restart keeps paired phones paired. */
  configPath: string;
  now?: () => Date;
  ttlMs?: number;
};

type ActiveCode = { code: string; issuedAt: number; used: boolean };

/**
 * Reads the server token, or writes a fresh one on first start.
 * An existing token is never replaced: doing so would silently unpair a phone that already holds
 * it. A file we cannot read is an operator problem, not a reason to hand out a new identity.
 */
export function loadOrCreateToken(configPath: string, now: () => Date): string {
  if (existsSync(configPath)) {
    const raw = readFileSync(configPath, 'utf8');
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw) as unknown;
    } catch {
      throw new Error(`${configPath} is not valid JSON; fix or delete it before starting (a new token would unpair the phone)`);
    }
    const token = (parsed as { token?: unknown } | null)?.token;
    if (typeof token !== 'string' || token.length < 16) {
      throw new Error(`${configPath} has no usable token; fix or delete it before starting`);
    }
    return token;
  }

  const token = randomBytes(32).toString('base64url');
  mkdirSync(dirname(configPath), { recursive: true });
  const temporary = `${configPath}.tmp`;
  writeFileSync(temporary, `${JSON.stringify({ token, createdAt: now().toISOString() }, null, 2)}\n`, { mode: 0o600 });
  renameSync(temporary, configPath);
  return token;
}

function sameString(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

function randomCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

/** Holds the token and the one pairing code currently on screen. */
export function createPairing(options: PairingOptions): PairingService {
  const now = options.now ?? ((): Date => new Date());
  const ttlMs = options.ttlMs ?? PAIRING_CODE_TTL_MS;
  const token = loadOrCreateToken(options.configPath, now);
  let active: ActiveCode | undefined;

  const current = (): ActiveCode => {
    const at = now().getTime();
    if (active === undefined || active.used || at - active.issuedAt >= ttlMs) {
      active = { code: randomCode(), issuedAt: at, used: false };
    }
    return active;
  };

  return {
    token: () => token,
    code: () => current().code,

    redeem(code) {
      const candidate = code.trim();
      if (!/^[0-9]{6}$/.test(candidate)) return undefined;
      // Only the code that was actually on screen can be redeemed; guessing does not burn it.
      if (active === undefined || active.used) return undefined;
      if (now().getTime() - active.issuedAt >= ttlMs) return undefined;
      if (!sameString(candidate, active.code)) return undefined;
      active.used = true;
      return token;
    },
  };
}
