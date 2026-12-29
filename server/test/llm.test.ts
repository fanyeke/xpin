import { describe, expect, it } from 'vitest';
import { createLlmClient, extractJson, LlmError, type LlmClientOptions } from '../src/agent/llm.ts';

type Call = { url: string; init: RequestInit };

const API_KEY = 'sk-test-not-a-real-key';

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function completion(content: string, usage?: unknown): Response {
  return jsonResponse({
    id: 'chatcmpl-1',
    object: 'chat.completion',
    model: 'group/cheap-models',
    choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
    ...(usage === undefined ? {} : { usage }),
  });
}

/** Fake fetch that replays a list of responders and records every call. */
function stubFetch(responders: Array<() => Response | Promise<Response>>): { calls: Call[]; fetch: typeof fetch } {
  const calls: Call[] = [];
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit): Promise<Response> => {
    calls.push({ url: String(url), init: init ?? {} });
    const next = responders[Math.min(calls.length - 1, responders.length - 1)]!;
    return next();
  }) as typeof fetch;
  return { calls, fetch: fetchImpl };
}

function client(fetchImpl: typeof fetch, over: Partial<LlmClientOptions> = {}): { client: ReturnType<typeof createLlmClient>; delays: number[] } {
  const delays: number[] = [];
  const llm = createLlmClient({
    baseUrl: 'https://gateway.example/v1',
    apiKey: API_KEY,
    model: 'group/cheap-models',
    fetch: fetchImpl,
    sleep: async (ms) => {
      delays.push(ms);
    },
    ...over,
  });
  return { client: llm, delays };
}

describe('OpenAI compatible client (docs/04 §7.x.2 two-call pipeline)', () => {
  it('posts a chat completion and returns the text with usage', async () => {
    const { fetch, calls } = stubFetch([
      () => completion('{"ok":true}', { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150 }),
    ]);
    const { client: llm } = client(fetch);

    const response = await llm({ messages: [{ role: 'user', content: '你好' }] });

    expect(response.text).toBe('{"ok":true}');
    expect(response.usage).toEqual({ promptTokens: 120, completionTokens: 30, totalTokens: 150 });
    expect(response.attempts).toBe(1);
    expect(calls[0]!.url).toBe('https://gateway.example/v1/chat/completions');
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe(`Bearer ${API_KEY}`);
    expect((calls[0]!.init.headers as Record<string, string>)['content-type']).toBe('application/json');
    const body = JSON.parse(String(calls[0]!.init.body)) as Record<string, unknown>;
    expect(body).toMatchObject({ model: 'group/cheap-models', stream: false });
    expect(body.messages).toEqual([{ role: 'user', content: '你好' }]);
  });

  it('joins a base url that already ends in a slash without doubling it', async () => {
    const { fetch, calls } = stubFetch([() => completion('x')]);
    const { client: llm } = client(fetch, { baseUrl: 'https://gateway.example/v1/' });
    await llm({ messages: [{ role: 'user', content: 'x' }] });
    expect(calls[0]!.url).toBe('https://gateway.example/v1/chat/completions');
  });

  it('reports usage as unknown when the provider omits it instead of inventing zeros', async () => {
    const { fetch } = stubFetch([() => completion('x')]);
    const { client: llm } = client(fetch);
    expect((await llm({ messages: [{ role: 'user', content: 'x' }] })).usage).toBeNull();
  });

  it('leaves the prompt/completion split unknown when the provider reports only total_tokens', async () => {
    const { fetch } = stubFetch([() => completion('x', { total_tokens: 150 })]);
    const { client: llm } = client(fetch);

    const response = await llm({ messages: [{ role: 'user', content: 'x' }] });

    // Zero padding here used to price the call as free; the split simply is not known.
    expect(response.usage).toEqual({ promptTokens: null, completionTokens: null, totalTokens: 150 });
  });

  it('adds the total up when the provider reports only the split', async () => {
    const { fetch } = stubFetch([() => completion('x', { prompt_tokens: 120, completion_tokens: 30 })]);
    const { client: llm } = client(fetch);
    expect((await llm({ messages: [{ role: 'user', content: 'x' }] })).usage).toEqual({
      promptTokens: 120,
      completionTokens: 30,
      totalTokens: 150,
    });
  });

  it('retries a 429 with exponential backoff and succeeds on the third attempt', async () => {
    const { fetch, calls } = stubFetch([
      () => jsonResponse({ error: { message: 'rate limited' } }, 429),
      () => jsonResponse({ error: { message: 'rate limited' } }, 429),
      () => completion('第三次成功', { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 }),
    ]);
    const { client: llm, delays } = client(fetch);

    const response = await llm({ messages: [{ role: 'user', content: 'x' }] });

    expect(response.text).toBe('第三次成功');
    expect(response.attempts).toBe(3);
    expect(calls).toHaveLength(3);
    expect(delays).toEqual([500, 1000]);
  });

  it('honours a numeric Retry-After header instead of the computed backoff', async () => {
    const { fetch } = stubFetch([
      () => jsonResponse({ error: 'slow down' }, 429, { 'retry-after': '3' }),
      () => completion('好了'),
    ]);
    const { client: llm, delays } = client(fetch);
    await llm({ messages: [{ role: 'user', content: 'x' }] });
    expect(delays).toEqual([3000]);
  });

  it('gives up after the third retry on persistent 5xx and surfaces the status', async () => {
    const { fetch, calls } = stubFetch([() => jsonResponse({ error: 'boom' }, 503)]);
    const { client: llm, delays } = client(fetch);

    const error = await llm({ messages: [{ role: 'user', content: 'x' }] }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(LlmError);
    expect((error as LlmError).status).toBe(503);
    expect((error as LlmError).attempts).toBe(4);
    expect(calls).toHaveLength(4);
    expect(delays).toEqual([500, 1000, 2000]);
  });

  it('does not retry a 4xx that is not a rate limit', async () => {
    const { fetch, calls } = stubFetch([() => jsonResponse({ error: 'bad model' }, 400)]);
    const { client: llm } = client(fetch);
    const error = await llm({ messages: [{ role: 'user', content: 'x' }] }).catch((e: unknown) => e);
    expect((error as LlmError).status).toBe(400);
    expect(calls).toHaveLength(1);
  });

  it('retries a dropped connection and never leaks the api key into the error message', async () => {
    const { fetch } = stubFetch([
      () => {
        throw new TypeError(`connect ECONNREFUSED (key ${API_KEY})`);
      },
      () => completion('重连成功'),
    ]);
    const { client: llm } = client(fetch);
    expect((await llm({ messages: [{ role: 'user', content: 'x' }] })).text).toBe('重连成功');

    const failing = stubFetch([
      () => {
        throw new TypeError(`bad gateway for key ${API_KEY}`);
      },
    ]);
    const { client: broken } = client(failing.fetch, { maxRetries: 0 });
    const message = await broken({ messages: [{ role: 'user', content: 'x' }] }).catch((e: unknown) => String(e));
    expect(message).not.toContain(API_KEY);
    expect(message).toContain('<redacted>');
  });

  it('aborts a call that never answers and reports a timeout without retrying', async () => {
    let aborted = false;
    const fetchImpl = ((_url: string | URL | Request, init?: RequestInit) => {
      init?.signal?.addEventListener('abort', () => {
        aborted = true;
      });
      return new Promise<Response>(() => {});
    }) as typeof fetch;
    const { client: llm, delays } = client(fetchImpl, { timeoutMs: 20 });

    const started = Date.now();
    const error = await llm({ messages: [{ role: 'user', content: 'x' }] }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(LlmError);
    expect((error as LlmError).message).toMatch(/timed out/);
    expect((error as LlmError).attempts).toBe(1);
    expect(delays).toEqual([]);
    expect(aborted).toBe(true);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('times out a body that stalls after the headers have arrived', async () => {
    const encoder = new TextEncoder();
    let aborted = false;
    const fetchImpl = ((_url: string | URL | Request, init?: RequestInit) => {
      init?.signal?.addEventListener('abort', () => {
        aborted = true;
      });
      // Headers arrive at once and the body sends half a reply, then stops: a gateway that dies
      // mid-answer. The per-attempt deadline has to cover this read too.
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode('{"id":"chatcmpl-1","choices":[{"message":'));
        },
      });
      return Promise.resolve(new Response(stream, { status: 200, headers: { 'content-type': 'application/json' } }));
    }) as typeof fetch;
    const { client: llm, delays } = client(fetchImpl, { timeoutMs: 200 });

    const started = Date.now();
    const settled = await Promise.race([
      llm({ messages: [{ role: 'user', content: 'x' }] }).then(
        () => 'resolved' as const,
        (e: unknown) => e,
      ),
      new Promise<'pending'>((resolve) => {
        setTimeout(() => resolve('pending'), 3000);
      }),
    ]);

    expect(settled).not.toBe('pending');
    const error = settled as LlmError;
    expect(error).toBeInstanceOf(LlmError);
    expect(error.message).toMatch(/timed out/);
    expect(error.attempts).toBe(1);
    expect(delays).toEqual([]);
    expect(aborted).toBe(true);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('fails loudly when the provider returns no message content', async () => {
    const { fetch } = stubFetch([() => jsonResponse({ choices: [] })]);
    const { client: llm } = client(fetch);
    const error = await llm({ messages: [{ role: 'user', content: 'x' }] }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LlmError);
    expect((error as LlmError).message).toContain('malformed');
  });
});

describe('extractJson (tolerating fenced and chatty replies)', () => {
  it('parses a bare json payload', () => {
    expect(extractJson('{"cards":[]}')).toEqual({ cards: [] });
  });

  it('parses a ```json fenced block', () => {
    const text = '好的，结果如下：\n```json\n{"events":[{"id":"e1"}]}\n```\n希望有用。';
    expect(extractJson(text)).toEqual({ events: [{ id: 'e1' }] });
  });

  it('parses an unlabelled fenced block', () => {
    expect(extractJson('```\n{"a":1}\n```')).toEqual({ a: 1 });
  });

  it('parses json that follows prose with no fence', () => {
    expect(extractJson('Here you go:\n{"a":1}\nDone.')).toEqual({ a: 1 });
  });

  it('keeps braces inside strings intact', () => {
    expect(extractJson('{"title":"他说 \\"}\\" 然后走了","n":1}')).toEqual({ title: '他说 "}" 然后走了', n: 1 });
  });

  it('parses a top level array', () => {
    expect(extractJson('[{"id":"e1"},{"id":"e2"}]')).toEqual([{ id: 'e1' }, { id: 'e2' }]);
  });

  it('throws a descriptive error when there is no json at all', () => {
    expect(() => extractJson('模型今天不想干活')).toThrow(/json/i);
  });

  it('throws when the json is cut off', () => {
    expect(() => extractJson('{"a":1,')).toThrow(/json/i);
  });

  it('repairs an inner double quote the model left unescaped', () => {
    // Observed on a real reply: Chinese quoting slipped into ASCII quotes inside a json string.
    const text = '{"events":[{"title":"外放朗读维基百科"汉字"条目","what":"一路朗读全文"}]}';
    expect(extractJson(text)).toEqual({ events: [{ title: '外放朗读维基百科"汉字"条目', what: '一路朗读全文' }] });
  });

  it('still reads a clean reply that merely contains quotes in prose', () => {
    expect(extractJson('{"title":"他说 \\"好\\" 然后走了"}')).toEqual({ title: '他说 "好" 然后走了' });
  });
});
