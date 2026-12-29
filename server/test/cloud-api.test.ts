import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createCloudProvider, CLOUD_PROVIDER_ID, parseCloudTranscription } from '../src/asr/cloud-api.ts';
import type { AsrContext } from '../src/asr/provider.ts';
import { makeWav } from './helpers.ts';

const STARTED_AT = new Date(2026, 11, 29, 10, 0, 0);
const CTX: AsrContext = { segmentId: 'pixel8-20261229-0007', startedAt: STARTED_AT.toISOString() };

type Seen = { method?: string; url?: string; headers: Record<string, unknown>; body: string };

let server: Server | undefined;
let scratch: string;
let wavPath: string;

beforeAll(() => {
  scratch = mkdtempSync(join(tmpdir(), 'xpin-cloud-'));
  wavPath = join(scratch, 'audio.wav');
  writeFileSync(wavPath, makeWav({ seconds: 1 }));
});

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

afterEach(async () => {
  if (server !== undefined) {
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = undefined;
  }
});

/** An OpenAI compatible /audio/transcriptions endpoint that records what it was sent. */
async function mockEndpoint(response: unknown, status = 200): Promise<{ url: string; seen: Seen[] }> {
  const seen: Seen[] = [];
  server = createServer((req: IncomingMessage, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      seen.push({
        method: req.method,
        url: req.url,
        headers: req.headers,
        body: Buffer.concat(chunks).toString('latin1'),
      });
      const payload = JSON.stringify(response);
      res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) });
      res.end(payload);
    });
  });
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}/v1`, seen };
}

const VERBOSE_JSON = {
  text: '今天上午十点我在时间轴上测试中文转写',
  segments: [
    { id: 0, start: 0.04, end: 1.54, text: '今天上午十点' },
    { id: 1, start: 1.77, end: 6.98, text: '我在时间轴上测试中文转写' },
  ],
};

describe('cloud ASR provider (docs/04 §6.2c, OpenAI compatible audio/transcriptions)', () => {
  it('posts the wav and the model as multipart form data to {base}/audio/transcriptions', async () => {
    const { url, seen } = await mockEndpoint(VERBOSE_JSON);
    const provider = createCloudProvider({ baseUrl: url, apiKey: 'sk-test', model: 'qwen3-asr-flash', language: 'zh' });

    const result = await provider.transcribe(wavPath, CTX);

    expect(provider.id).toBe(CLOUD_PROVIDER_ID);
    expect(seen).toHaveLength(1);
    expect(seen[0]!.method).toBe('POST');
    expect(seen[0]!.url).toBe('/v1/audio/transcriptions');
    expect(seen[0]!.headers.authorization).toBe('Bearer sk-test');
    expect(String(seen[0]!.headers['content-type'])).toMatch(/^multipart\/form-data; boundary=/);
    expect(seen[0]!.body).toContain('name="file"');
    expect(seen[0]!.body).toContain('filename="audio.wav"');
    expect(seen[0]!.body).toContain('RIFF');
    expect(seen[0]!.body).toMatch(/name="model"\r\n\r\nqwen3-asr-flash/);
    expect(seen[0]!.body).toMatch(/name="language"\r\n\r\nzh/);
    expect(seen[0]!.body).toMatch(/name="response_format"\r\n\r\nverbose_json/);
    expect(result.map((u) => u.text)).toEqual(['今天上午十点我在时间轴上测试中文转写']);
  });

  it('turns the returned segments into utterances on the segment clock', async () => {
    const { url } = await mockEndpoint(VERBOSE_JSON);
    const provider = createCloudProvider({ baseUrl: url, apiKey: 'sk-test', model: 'qwen3-asr-flash' });

    const utterances = await provider.transcribe(wavPath, CTX);

    // The two API segments are 230 ms apart and carry no sentence punctuation, so the shared line
    // rules fold them into one playable utterance — the same rules whisper and SenseVoice use.
    expect(utterances).toEqual([
      {
        id: 'pixel8-20261229-0007-u0000',
        day: '2026-12-29',
        start: new Date(STARTED_AT.getTime() + 40).toISOString(),
        end: new Date(STARTED_AT.getTime() + 6980).toISOString(),
        text: '今天上午十点我在时间轴上测试中文转写',
        segmentId: 'pixel8-20261229-0007',
        offsetMs: 40,
        asrProvider: 'cloud-api',
      },
    ]);
  });

  it('folds a text-only answer into one line spanning the wav instead of dropping it', () => {
    expect(parseCloudTranscription({ text: '只有整段文字' }, 2_000)).toEqual([
      { index: 0, offsetMs: 0, endOffsetMs: 2000, text: '只有整段文字' },
    ]);
  });

  it('rejects an answer with no text at all instead of reporting silence', () => {
    expect(() => parseCloudTranscription({}, 1_000)).toThrow(/cloud ASR/);
    expect(() => parseCloudTranscription({ segments: [{ start: 0, end: 1 }] }, 1_000)).toThrow(/cloud ASR/);
    expect(() => parseCloudTranscription({ segments: 'nope' }, 1_000)).toThrow(/cloud ASR/);
  });

  it('reports an HTTP error with the status and the body tail, never an empty transcript', async () => {
    const { url } = await mockEndpoint({ error: { message: 'invalid api key' } }, 401);
    const provider = createCloudProvider({ baseUrl: url, apiKey: 'wrong-key', model: 'qwen3-asr-flash' });

    await expect(provider.transcribe(wavPath, CTX)).rejects.toThrow(/401.*invalid api key/s);
  });

  it('does not send a request when the audio file cannot be read', async () => {
    const { url, seen } = await mockEndpoint(VERBOSE_JSON);
    const provider = createCloudProvider({ baseUrl: url, apiKey: 'sk-test', model: 'qwen3-asr-flash' });

    await expect(provider.transcribe(join(scratch, 'missing.wav'), CTX)).rejects.toThrow(/ENOENT/);
    expect(seen).toEqual([]);
  });
});
