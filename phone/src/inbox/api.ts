/**
 * HTTP client of the phone inbox (docs/04 §4 interface list). Every request carries the pairing
 * token the same way the recorder uploads do (`Authorization: Bearer <token>`); a 401 means the
 * computer rejected the token, so the UI asks for a re-pair instead of showing an empty inbox.
 *
 * Responses are untrusted input: cards, themes and run states are validated and normalised here
 * (G.4), and a body that cannot be read raises instead of turning into "no cards" (G.3).
 */

import type {Card, Evidence, FeedbackValue} from './types';
import type {ThemeIndex, ThemeManifest} from './themeVars';

export class UnauthorizedError extends Error {}
export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const FEEDBACK_VALUES: FeedbackValue[] = ['useful', 'not_useful', 'dont_show_again'];
const DEFAULT_POLL_MS = 1000;
const DEFAULT_TIMEOUT_MS = 120_000;
/** How long one request may hang before it is aborted; `generate` gets its own longer budget. */
const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;

export type InboxClientOptions = {
  serverUrl: string;
  token: string;
  fetchImpl?: typeof fetch;
  /** Per-request timeout; tests shrink it instead of waiting out the default. */
  timeoutMs?: number;
};

export type GenerateOptions = {
  pollMs?: number;
  timeoutMs?: number;
  onProgress?: (stage: string) => void;
};

export type InboxClient = {
  /** `GET /v1/inbox/{day}`; throws when the body cannot be read. */
  fetchInbox(day: string): Promise<Card[]>;
  /**
   * `POST /v1/cards/{id}/feedback` writes a verdict. `null` clears an earlier feedback (undo) via
   * `DELETE /v1/cards/{id}/feedback`, which the computer only has from v0.1.6 on; on an older
   * computer (404/405) it falls back to the v0.1.4 `POST {feedback: null}`.
   */
  sendFeedback(cardId: string, feedback: FeedbackValue | null): Promise<void>;
  /** `POST /v1/inbox/{day}/generate`; accepts both the synchronous 200 and the 202 + runId poll. */
  generate(day: string, options?: GenerateOptions): Promise<Card[]>;
  /** `GET /themes/themes.json`. */
  fetchThemes(): Promise<ThemeIndex>;
  /** Cover art URL of a theme pack. */
  coverUrl(theme: ThemeManifest): string;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function toEvidence(raw: unknown): Evidence | null {
  const record = asRecord(raw);
  if (record === null) return null;
  const segmentId = asString(record.segmentId);
  const offsetMs = typeof record.offsetMs === 'number' && Number.isFinite(record.offsetMs) ? record.offsetMs : 0;
  if (segmentId === '') return null;
  const durationMs =
    typeof record.durationMs === 'number' && Number.isFinite(record.durationMs) && record.durationMs > 0
      ? record.durationMs
      : undefined;
  const evidence: Evidence = {
    start: asString(record.start),
    end: asString(record.end),
    segmentId,
    offsetMs: Math.max(0, offsetMs),
  };
  if (durationMs !== undefined) evidence.durationMs = durationMs;
  if (typeof record.quote === 'string' && record.quote !== '') evidence.quote = record.quote;
  return evidence;
}

/** One card from the computer, or `null` when the record is unusable (no id). */
export function toCard(raw: unknown): Card | null {
  const record = asRecord(raw);
  if (record === null) return null;
  const id = asString(record.id);
  if (id === '') return null;
  const feedback = FEEDBACK_VALUES.includes(record.feedback as FeedbackValue)
    ? (record.feedback as FeedbackValue)
    : null;
  const evidence = Array.isArray(record.evidence)
    ? record.evidence.map(toEvidence).filter((entry): entry is Evidence => entry !== null)
    : [];
  const card: Card = {
    id,
    day: asString(record.day),
    template: asString(record.template),
    title: asString(record.title),
    html: asString(record.html),
    evidence,
    feedback,
  };
  if (Array.isArray(record.eventIds)) {
    card.eventIds = record.eventIds.filter((entry): entry is string => typeof entry === 'string');
  }
  if (Array.isArray(record.classes)) {
    const classes = record.classes.filter((entry): entry is string => typeof entry === 'string');
    if (classes.length > 0) card.classes = classes;
  }
  const createdAt = asString(record.createdAt);
  if (createdAt !== '') card.createdAt = createdAt;
  if (typeof record.runId === 'number' && Number.isFinite(record.runId)) card.runId = record.runId;
  return card;
}

function toTheme(raw: unknown): ThemeManifest | null {
  const record = asRecord(raw);
  if (record === null) return null;
  const id = asString(record.id);
  // A pack without its cover and the three tokens every card needs is not a usable theme.
  if (id === '' || asString(record.cover) === '') return null;
  if (asString(record.paper) === '' || asString(record.ink) === '' || asString(record.accent) === '') {
    return null;
  }
  const colorKeys = [
    'paper',
    'paper2',
    'ink',
    'muted',
    'line',
    'accent',
    'accent2',
    'accent3',
    'onCover',
    'glow',
  ] as const;
  const colors: Partial<Record<(typeof colorKeys)[number], string>> = {};
  for (const key of colorKeys) colors[key] = asString(record[key]);
  const theme: ThemeManifest = {
    id,
    name: asString(record.name) || id,
    cover: asString(record.cover),
    paper: colors.paper ?? '',
    paper2: colors.paper2 ?? '',
    ink: colors.ink ?? '',
    muted: colors.muted ?? '',
    line: colors.line ?? '',
    accent: colors.accent ?? '',
    accent2: colors.accent2 ?? '',
    accent3: colors.accent3 ?? '',
    onCover: colors.onCover ?? '',
    glow: colors.glow ?? '',
  };
  if (typeof record.motion === 'string' && record.motion !== '') theme.motion = record.motion;
  return theme;
}

/** Reads the cards out of a payload; `null` when the payload does not describe an inbox at all. */
function readCards(payload: unknown): Card[] | null {
  const record = asRecord(payload);
  if (record === null) return null;
  if (!Array.isArray(record.cards)) return null;
  return record.cards.map(toCard).filter((card): card is Card => card !== null);
}

function errorDetail(payload: unknown): string {
  const record = asRecord(payload);
  const error = asString(record?.error);
  const detail = asString(record?.detail);
  return detail !== '' ? detail : error;
}

/** `error` of the computer -> a sentence the phone can show. */
function describeError(status: number, payload: unknown): string {
  const code = asString(asRecord(payload)?.error);
  switch (code) {
    case 'agent_not_configured':
      return '电脑端还没配置卡片模型';
    case 'unknown_day':
      return '电脑端没有这一天的录音';
    case 'generating':
      return '电脑端正在生成这一天的卡片，稍后再看';
    case 'agent_failed':
      return `电脑端生成失败：${asString(asRecord(payload)?.detail) || '未知原因'}`;
    default:
      return errorDetail(payload) || `电脑端返回 ${status}`;
  }
}

function trimTrailingSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => {
    setTimeout(resolve, ms);
  });
}

function timeoutMessage(timeoutMs: number): string {
  const seconds = Math.max(1, Math.round(timeoutMs / 1000));
  return `电脑端没有响应：请求超时（${seconds} 秒）`;
}

export function createInboxClient(options: InboxClientOptions): InboxClient {
  const base = trimTrailingSlash(options.serverUrl.trim());
  const fetchImpl = options.fetchImpl ?? (globalThis.fetch as typeof fetch | undefined);
  const requestTimeoutMs = options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;

  const request = async (
    path: string,
    init?: {method?: string; body?: unknown},
    timeoutMs: number = requestTimeoutMs,
  ): Promise<unknown> => {
    if (base === '') throw new Error('还没配置电脑地址');
    if (fetchImpl === undefined) throw new Error('这台手机没有可用的网络请求');
    const headers: Record<string, string> = {accept: 'application/json'};
    if (options.token !== '') headers.authorization = `Bearer ${options.token}`;
    if (init?.body !== undefined) headers['content-type'] = 'application/json';

    // One hanging request must not freeze the screen: abort the fetch and settle on the timeout
    // even when the platform fetch ignores the signal.
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error(timeoutMessage(timeoutMs)));
      }, timeoutMs);
    });

    let response: Response;
    try {
      response = await Promise.race([
        fetchImpl(`${base}${path}`, {
          method: init?.method ?? 'GET',
          headers,
          body: init?.body === undefined ? undefined : JSON.stringify(init.body),
          signal: controller.signal,
        }),
        timeout,
      ]);
    } catch (error) {
      if (controller.signal.aborted) throw new Error(timeoutMessage(timeoutMs));
      throw new Error(
        `连不上电脑端：${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      clearTimeout(timer);
    }

    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }

    if (response.status === 401) throw new UnauthorizedError('需要重新配对');
    if (!response.ok) throw new HttpError(response.status, describeError(response.status, payload));
    return payload;
  };

  const fetchInbox = async (day: string): Promise<Card[]> => {
    const payload = await request(`/v1/inbox/${encodeURIComponent(day)}`);
    const cards = readCards(payload);
    if (cards === null) throw new Error('收件箱读不出来');
    return cards;
  };

  const waitForRun = async (
    runId: string | number,
    day: string,
    pollMs: number,
    timeoutMs: number,
    onProgress?: (stage: string) => void,
  ): Promise<Card[]> => {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const payload = await request(`/v1/runs/${encodeURIComponent(String(runId))}`);
      const record = asRecord(payload) ?? {};
      const run = asRecord(record.run) ?? {};
      const status = asString(record.status) || asString(run.status);
      const stage = asString(record.stage) || asString(run.stage);
      if (stage !== '') onProgress?.(stage);
      if (status === 'failed' || status === 'error') {
        throw new Error(asString(record.error) || asString(run.error) || '电脑端生成失败');
      }
      if (status === 'ok' || status === 'done' || status === 'finished') {
        const cards = readCards(payload);
        return cards ?? (await fetchInbox(day));
      }
      if (Date.now() >= deadline) throw new Error('生成超时，电脑端还没有跑完');
      await sleep(pollMs);
    }
  };

  const generate = async (day: string, generateOptions: GenerateOptions = {}): Promise<Card[]> => {
    const pollMs = generateOptions.pollMs ?? DEFAULT_POLL_MS;
    const timeoutMs = generateOptions.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    let payload: unknown;
    try {
      payload = await request(
        `/v1/inbox/${encodeURIComponent(day)}/generate`,
        {method: 'POST'},
        Math.max(requestTimeoutMs, timeoutMs),
      );
    } catch (error) {
      // 409 means the computer already has (or is already making) this day's cards whichever
      // reason it wrote: read whatever is there instead of failing the tap.
      if (error instanceof HttpError && error.status === 409) return fetchInbox(day);
      throw error;
    }

    const record = asRecord(payload) ?? {};
    const runId = record.runId ?? asRecord(record.run)?.id;
    const cards = readCards(payload);
    if (cards !== null) return cards;
    if (runId !== undefined && runId !== null) {
      generateOptions.onProgress?.('电脑端正在读这一天的转写');
      return waitForRun(runId as string | number, day, pollMs, timeoutMs, generateOptions.onProgress);
    }
    throw new Error('电脑端没有给出生成结果：既没有 cards 也没有 runId');
  };

  const fetchThemes = async (): Promise<ThemeIndex> => {
    const payload = await request('/themes/themes.json');
    const record = asRecord(payload);
    if (record === null || !Array.isArray(record.themes)) {
      throw new Error('主题清单读不出来');
    }
    const themes = record.themes.map(toTheme).filter((theme): theme is ThemeManifest => theme !== null);
    if (themes.length === 0) throw new Error('主题清单是空的');
    const fallback = themes[0]!.id;
    const preferred = asString(record.default);
    return {
      schemaVersion: typeof record.schemaVersion === 'number' ? record.schemaVersion : 1,
      default: themes.some(theme => theme.id === preferred) ? preferred : fallback,
      themes,
    };
  };

  return {
    fetchInbox,
    sendFeedback: async (cardId, feedback) => {
      const path = `/v1/cards/${encodeURIComponent(cardId)}/feedback`;
      if (feedback !== null) {
        await request(path, {method: 'POST', body: {feedback}});
        return;
      }
      // Undo: the computer answers 400 to `{feedback: null}` on v0.1.4, so ask for the DELETE the
      // v0.1.6 contract provides and only fall back to the older null POST when it is not there.
      try {
        await request(path, {method: 'DELETE'});
        return;
      } catch (error) {
        if (!(error instanceof HttpError) || (error.status !== 404 && error.status !== 405)) throw error;
      }
      await request(path, {method: 'POST', body: {feedback: null}});
    },
    generate,
    fetchThemes,
    coverUrl: theme => `${base}/themes/${theme.cover.replace(/^\/+/, '')}`,
  };
}

/** Local calendar day of `date`, `YYYY-MM-DD`. */
export function dayKey(date: Date): string {
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Yesterday's local day key: the inbox the home screen shows in the morning. */
export function yesterdayKey(now: Date): string {
  const copy = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  copy.setDate(copy.getDate() - 1);
  return dayKey(copy);
}

function minutesOf(iso: string): number | null {
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return null;
  const date = new Date(parsed);
  return date.getHours() * 60 + date.getMinutes();
}

/** Local `H:MM` of the latest `createdAt` among the cards, or `null` when none carries one. */
export function deliveredAt(cards: Card[]): string | null {
  let latest: number | null = null;
  for (const card of cards) {
    if (card.createdAt === undefined) continue;
    const minutes = minutesOf(card.createdAt);
    if (minutes === null) continue;
    if (latest === null || minutes > latest) latest = minutes;
  }
  if (latest === null) return null;
  return `${Math.floor(latest / 60)}:${String(latest % 60).padStart(2, '0')}`;
}
