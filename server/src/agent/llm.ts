/**
 * OpenAI compatible chat client for the card Agent (docs/04 §7.x.2). Node's built-in fetch, no SDK:
 * the pipeline only needs one call shape, and a recorded request/response is enough to test it.
 */

export type LlmMessage = { role: 'system' | 'user' | 'assistant'; content: string };

export type LlmUsage = {
  /** `null` when the provider sent no prompt count (some gateways report only a total). */
  promptTokens: number | null;
  completionTokens: number | null;
  totalTokens: number;
};

export type LlmRequest = {
  messages: LlmMessage[];
  model?: string;
  temperature?: number;
  maxTokens?: number;
};

export type LlmResponse = {
  text: string;
  model: string;
  /** `null` when the provider reported no usage: unknown, never a fabricated zero. */
  usage: LlmUsage | null;
  /** HTTP attempts it took, 1 when the first call answered. */
  attempts: number;
};

export type LlmClient = (request: LlmRequest) => Promise<LlmResponse>;

export type LlmClientOptions = {
  baseUrl: string;
  apiKey: string;
  model: string;
  /** Per-attempt deadline, headers and body together. Default 180 s. */
  timeoutMs?: number;
  /** Retries after the first attempt. Default 3. */
  maxRetries?: number;
  /** First backoff step; doubles per retry, capped at MAX_BACKOFF_MS. Default 500 ms. */
  baseDelayMs?: number;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
};

const DEFAULT_TIMEOUT_MS = 180_000;
const DEFAULT_MAX_RETRIES = 3;
const DEFAULT_BASE_DELAY_MS = 500;
const MAX_BACKOFF_MS = 10_000;
const MAX_BODY_EXCERPT = 300;

export class LlmError extends Error {
  status?: number;
  attempts: number;
  /** True for transport failures and 429/5xx; a 400 or an unreadable body is not worth repeating. */
  retryable: boolean;
  /** Server asked for this wait, in ms, instead of the computed backoff. */
  retryAfterMs?: number;
  constructor(message: string, status?: number, attempts = 1, retryable = false, retryAfterMs?: number) {
    super(message);
    this.name = 'LlmError';
    this.attempts = attempts;
    this.retryable = retryable;
    if (status !== undefined) this.status = status;
    if (retryAfterMs !== undefined) this.retryAfterMs = retryAfterMs;
  }
}

/** A reply we could not read as JSON. Carries the head of the text for the run log. */
export class LlmJsonError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LlmJsonError';
  }
}

type Payload = {
  model?: unknown;
  choices?: Array<{ message?: { content?: unknown } }>;
  usage?: { prompt_tokens?: unknown; completion_tokens?: unknown; total_tokens?: unknown };
};

function retryable(status: number): boolean {
  return status === 429 || status === 408 || status >= 500;
}

/** Waits `ms` between attempts; tests inject a recorder so no wall-clock sleep is needed. */
const defaultSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** A count the provider actually sent; absent is `null`, never a padded zero. */
function tokenCount(value: unknown): number | null {
  if (value === undefined || value === null) return null;
  const count = Number(value);
  return Number.isFinite(count) ? count : null;
}

function readUsage(payload: Payload): LlmUsage | null {
  const usage = payload.usage;
  if (usage === undefined || usage === null) return null;
  const prompt = tokenCount(usage.prompt_tokens);
  const completion = tokenCount(usage.completion_tokens);
  const total = tokenCount(usage.total_tokens) ?? (prompt === null || completion === null ? null : prompt + completion);
  // Nothing countable at all reads as "no usage" rather than as zero.
  if (total === null) return null;
  return { promptTokens: prompt, completionTokens: completion, totalTokens: total };
}

function retryAfterMs(header: string | null): number | undefined {
  if (header === null) return undefined;
  const seconds = Number(header.trim());
  if (!Number.isFinite(seconds) || seconds <= 0) return undefined;
  return Math.min(seconds * 1000, MAX_BACKOFF_MS);
}

/**
 * Chat completion against an OpenAI compatible gateway. Retries 429/5xx and dropped connections with
 * exponential backoff; a timeout is reported at once because it already spent the whole deadline.
 */
export function createLlmClient(options: LlmClientOptions): LlmClient {
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const sleep = options.sleep ?? defaultSleep;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
  const baseDelayMs = options.baseDelayMs ?? DEFAULT_BASE_DELAY_MS;
  const endpoint = `${options.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const redact = (value: string): string => (options.apiKey === '' ? value : value.split(options.apiKey).join('<redacted>'));

  const once = async (request: LlmRequest, attempt: number): Promise<LlmResponse> => {
    const controller = new AbortController();
    const timedOut = (): LlmError => new LlmError(`llm request timed out after ${timeoutMs} ms`, undefined, attempt);
    let timer: NodeJS.Timeout | undefined;
    // One deadline covers the whole attempt: the wait for the headers and the body read after them.
    const deadline = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(timedOut());
      }, timeoutMs);
    });
    // Read through the races below; a timeout that fires after an earlier failure must not surface
    // as an unhandled rejection.
    deadline.catch(() => {});

    const body: Record<string, unknown> = {
      model: request.model ?? options.model,
      messages: request.messages,
      stream: false,
    };
    if (request.temperature !== undefined) body.temperature = request.temperature;
    if (request.maxTokens !== undefined) body.max_tokens = request.maxTokens;

    try {
      const response = await Promise.race([
        fetchImpl(endpoint, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${options.apiKey}`,
          },
          body: JSON.stringify(body),
          signal: controller.signal,
        }),
        deadline,
      ]);

      // The body is subject to the same deadline: a gateway that sends the headers and then stalls
      // used to keep the attempt pending for ever, and with it the whole run.
      const raw = await Promise.race([response.text().catch(() => ''), deadline]);
      // Our own abort makes the body read reject into that empty string; report the deadline.
      if (controller.signal.aborted) throw timedOut();

      if (!response.ok) {
        const excerpt = redact(raw).slice(0, MAX_BODY_EXCERPT);
        throw new LlmError(
          `llm http ${response.status}: ${excerpt}`,
          response.status,
          attempt,
          retryable(response.status),
          retryAfterMs(response.headers.get('retry-after')),
        );
      }

      let payload: Payload;
      try {
        payload = JSON.parse(raw) as Payload;
      } catch {
        throw new LlmError(`llm returned a non-json body: ${redact(raw).slice(0, 80)}`, response.status, attempt);
      }

      const content = payload.choices?.[0]?.message?.content;
      if (typeof content !== 'string') throw new LlmError('llm returned a malformed completion (no message content)', response.status, attempt);

      return {
        text: content,
        model: typeof payload.model === 'string' ? payload.model : (request.model ?? options.model),
        usage: readUsage(payload),
        attempts: attempt,
      };
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  };

  return async (request) => {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await once(request, attempt);
      } catch (error) {
        const failure =
          error instanceof LlmError ? error : new LlmError(`llm request failed: ${redact(String(error))}`, undefined, attempt, true);
        if (!failure.retryable || attempt > maxRetries) {
          failure.attempts = attempt;
          throw failure;
        }
        await sleep(failure.retryAfterMs ?? Math.min(MAX_BACKOFF_MS, baseDelayMs * 2 ** (attempt - 1)));
      }
    }
  };
}

/** Index of the bracket that closes the one at `start`, honouring json strings. -1 when unbalanced. */
function matchBracket(text: string, start: number): number {
  const open = text[start]!;
  const close = open === '{' ? '}' : ']';
  let depth = 0;
  let inString = false;

  for (let i = start; i < text.length; i += 1) {
    const char = text[i]!;
    if (inString) {
      if (char === '\\') i += 1;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === open) depth += 1;
    else if (char === close) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** A quote inside a string value only closes it when a structural character follows; else it is text. */
function repairUnescapedQuotes(text: string): string {
  let out = '';
  let inString = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]!;
    if (inString && char === '\\') {
      out += char + (text[i + 1] ?? '');
      i += 1;
      continue;
    }
    if (char !== '"') {
      out += char;
      continue;
    }
    if (!inString) {
      inString = true;
      out += char;
      continue;
    }
    let next = i + 1;
    while (next < text.length && /\s/.test(text[next]!)) next += 1;
    const after = text[next];
    if (after === undefined || after === ',' || after === '}' || after === ']' || after === ':') {
      inString = false;
      out += char;
      continue;
    }
    out += '\\"';
  }
  return out;
}

/**
 * Reads the JSON the model meant, even when it wrapped it in ```json fences, added a sentence of
 * prose, or left an inner double quote unescaped. A reply with no readable JSON is an error:
 * guessing would silently corrupt a day's cards.
 */
export function extractJson(text: string): unknown {
  const candidates: string[] = [];
  const trimmed = text.trim();
  candidates.push(trimmed);

  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  if (fence !== null) candidates.push(fence[1]!.trim());

  for (const start of [trimmed.indexOf('{'), trimmed.indexOf('[')]) {
    if (start === -1) continue;
    const end = matchBracket(trimmed, start);
    if (end !== -1) candidates.push(trimmed.slice(start, end + 1));
  }
  candidates.push(...candidates.map(repairUnescapedQuotes));

  for (const candidate of candidates) {
    if (candidate === '') continue;
    try {
      return JSON.parse(candidate);
    } catch {
      // try the next candidate
    }
  }
  throw new LlmJsonError(`no json found in the model reply: ${text.slice(0, 120)}`);
}
