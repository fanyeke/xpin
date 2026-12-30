import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLlmClient, type LlmClient, type LlmRequest } from '../src/agent/llm.ts';
import { MAX_CARD_HTML_BYTES } from '../src/agent/sanitize.ts';
import { createApp, type App } from '../src/app.ts';
import { loadConfig, type Config } from '../src/config.ts';
import { localDay } from '../src/log.ts';
import { shiftDay } from '../src/memory/preferences.ts';
import { charCount, MEMORY_FILES, MEMORY_LIMITS } from '../src/memory/store.ts';

/** The day built for v0.1.4: 26 minutes of Chinese lesson plus two scripted dialogues. */
const REAL_DAY_DIR = '/tmp/xpin-day';
const REAL_DAY = '2026-12-30';
const TEMPLATES = ['day', 'event', 'pattern', 'question', 'suggestion', 'quote'];
const MODEL = process.env.XPIN_WHISPER_MODEL ?? join(homedir(), '.cache/whisper/ggml-large-v3-turbo.bin');

let dataDir: string;
let app: App;
let day: string;
let captured: LlmRequest[] = [];

type GenerateBody = {
  day: string;
  cards: Array<{ id: string; template: string; title: string; html: string; eventIds: string[]; evidence: Array<{ segmentId: string }> }>;
  run: {
    id: number;
    status: string;
    tokens: number | null;
    started: string;
    finished: string | null;
    calls: Array<{ stage: string; durationMs: number; usage: { totalTokens: number } | null }>;
  };
  suppressed: {
    templates: string[];
    dropped: Array<{ index: number; template: string; salience: number }>;
    kept: Array<{ index: number; template: string; salience: number; mark?: string }>;
  };
  memoryPatches: Array<{ file: string; applied: boolean; reason: string | null }>;
};

function realClient(): LlmClient {
  return createLlmClient({
    baseUrl: process.env.LLM_BASE_URL ?? '',
    apiKey: process.env.LLM_API_KEY ?? '',
    model: process.env.LLM_MODEL ?? 'group/cheap-models',
  });
}

async function waitFor(predicate: () => boolean, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error('timed out waiting for the transcript');
}

/** Fallback when /tmp/xpin-day is gone: three minutes of say speech uploaded like the phone does. */
async function uploadSpokenDay(): Promise<string> {
  const paragraph =
    '今天上午和同事过了接口文档，分页参数用 pageNo 从 1 开始，周三前把文档发过去。' +
    '中午在食堂吃了面，下午两点约了联调，晚上和家里说周五回去吃饭。';
  const aiff = join(dataDir, 'spoken.aiff');
  const wav = join(dataDir, 'spoken.wav');
  execFileSync('say', ['-v', 'Tingting', '-o', aiff, paragraph.repeat(8)]);
  execFileSync('ffmpeg', ['-y', '-i', aiff, '-ar', '16000', '-ac', '1', wav], { stdio: 'ignore' });
  const startedAt = new Date();
  const response = await fetch(`${app.url}/v1/segments/it-spoken-0001`, {
    method: 'PUT',
    headers: {
      'content-type': 'audio/wav',
      'x-xpin-device-id': 'pixel8',
      'x-xpin-started-at': startedAt.toISOString(),
      'x-xpin-format': 'wav',
      'x-xpin-sample-rate': '16000',
      'x-xpin-trigger': 'vad',
    },
    body: readFileSync(wav),
  });
  if (response.status !== 201) throw new Error(`PUT answered ${response.status}: ${await response.text()}`);
  const spokenDay = localDay(startedAt);
  await waitFor(() => app.db.listDayUtterances(spokenDay).length > 0, 600_000);
  return spokenDay;
}

function promptOf(stage: 'extract' | 'cards' | 'memory' | 'summary'): LlmRequest {
  const marker = { extract: '事件抽取器', cards: '卡片写手', memory: '记忆整理器', summary: '小时摘要器' }[stage];
  const found = captured.find((request) => request.messages[0]!.content.includes(marker));
  if (found === undefined) throw new Error(`no ${stage} prompt was captured`);
  return found;
}

const promptText = (request: LlmRequest): string => request.messages.map((message) => message.content).join('\n');

async function generate(dayString: string): Promise<GenerateBody> {
  const response = await fetch(`${app.url}/v1/inbox/${dayString}/generate?sync=1&force=1`, { method: 'POST' });
  const raw = await response.text();
  if (response.status !== 200) throw new Error(`generate answered ${response.status}: ${raw}`);
  return JSON.parse(raw) as GenerateBody;
}

const durationOf = (run: GenerateBody['run']): number =>
  run.finished === null ? 0 : Date.parse(run.finished) - Date.parse(run.started);

describe.skipIf((process.env.LLM_API_KEY ?? '') === '')(
  'feedback takes effect and memory patches stay within their caps (needs LLM_API_KEY)',
  () => {
    let first: GenerateBody;
    let targetTemplate = '';

    beforeAll(async () => {
      dataDir = mkdtempSync(join(tmpdir(), 'xpin-feedback-memory-'));
      const realData = join(REAL_DAY_DIR, 'data');
      const hasRealDay = existsSync(join(realData, 'db', 'xpin.sqlite'));
      if (hasRealDay) {
        for (const entry of readdirSync(realData)) cpSync(join(realData, entry), join(dataDir, entry), { recursive: true });
        day = REAL_DAY;
      }

      const config: Config = {
        ...loadConfig(
          {
            XPIN_DATA_DIR: dataDir,
            XPIN_WHISPER_BIN: process.env.XPIN_WHISPER_BIN ?? 'whisper-cli',
            XPIN_WHISPER_MODEL: MODEL,
            XPIN_FFMPEG_BIN: process.env.XPIN_FFMPEG_BIN ?? 'ffmpeg',
            XPIN_LANG: 'zh',
            XPIN_POLL_MS: '200',
            // The inbox routes carry the v0.1.3 token guard; this file tests the memory loop, not auth.
            XPIN_SKIP_AUTH: '1',
          },
          process.cwd(),
        ),
        port: 0,
      };
      const base = realClient();
      app = createApp({
        config,
        llm: async (request) => {
          captured.push(request);
          return base(request);
        },
      });
      await app.start();
      if (!hasRealDay) day = await uploadSpokenDay();
    }, 600_000);

    afterAll(async () => {
      await app?.stop();
      rmSync(dataDir, { recursive: true, force: true });
    });

    it('writes a real day into 4 to 12 cards through the synchronous endpoint', async () => {
      captured = [];
      first = await generate(day);

      console.log(
        `[v0.1.6] first generation: ${first.cards.length} cards, tokens=${first.run.tokens}, durationMs=${durationOf(first.run)}, calls=${first.run.calls.map((call) => `${call.stage}:${call.durationMs}ms`).join(' ')}`,
      );

      expect(first.cards.length).toBeGreaterThanOrEqual(4);
      expect(first.cards.length).toBeLessThanOrEqual(12);
      const used = new Set(first.cards.map((card) => card.template));
      expect(TEMPLATES.filter((template) => !used.has(template))).toEqual([]);
      for (const card of first.cards) {
        expect(Buffer.byteLength(card.html)).toBeLessThanOrEqual(MAX_CARD_HTML_BYTES);
        expect(card.evidence.length).toBeGreaterThan(0);
      }
      expect(first.run.status).toBe('done');
      expect(first.run.tokens).toBeGreaterThan(0);
      expect(first.run.calls.map((call) => call.stage)).toEqual(['extract', 'cards', 'memory']);
      expect(first.suppressed.dropped).toEqual([]);
      expect(first.suppressed.kept).toEqual([]);
    }, 900_000);

    it('suppresses the template after two consecutive days of not_useful and the next run stops writing it', async () => {
      const target = first.cards[0]!;
      targetTemplate = target.template;
      const rated = await fetch(`${app.url}/v1/cards/${encodeURIComponent(target.id)}/feedback`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ feedback: 'not_useful' }),
      });
      expect(rated.status).toBe(200);

      // The same rating on the day before, written straight into the feedback table.
      const previous = shiftDay(day, -1);
      app.db.insertFeedback({
        reviewId: 'run-fake-yesterday',
        cardId: `c-${previous}-99`,
        day: previous,
        value: 'not_useful',
        category: targetTemplate,
        at: `${previous}T23:50:00.000Z`,
      });

      captured = [];
      const second = await generate(day);

      // The generation refreshes PREFERENCES.md from the two rated days before building the prompt.
      const preferences = readFileSync(join(dataDir, 'memory', 'PREFERENCES.md'), 'utf8');
      expect(preferences).toContain('## 卡片偏好');
      expect(preferences).toContain(`- 用户不想要的卡片类型：${targetTemplate}`);

      const cardsPrompt = promptText(promptOf('cards'));
      expect(cardsPrompt).toContain('用户不想要的卡片类型');
      expect(cardsPrompt).toContain(targetTemplate);
      expect(cardsPrompt).toContain('用户标记有用的卡片类型');

      const before = first.cards.filter((card) => card.template === targetTemplate);
      const after = second.cards.filter((card) => card.template === targetTemplate);
      const filterActed =
        second.suppressed.dropped.some((item) => item.template === targetTemplate) ||
        second.suppressed.kept.some((item) => item.template === targetTemplate);

      console.log(
        `[v0.1.6] suppression run: template=${targetTemplate}, cards before=${first.cards.length} after=${second.cards.length}, ${targetTemplate} before=${before.length} after=${after.length}, dropped=${JSON.stringify(second.suppressed.dropped)}, kept=${JSON.stringify(second.suppressed.kept)}, tokens=${second.run.tokens}, durationMs=${durationOf(second.run)}`,
      );
      console.log(`[v0.1.6] cards prompt preference block:\n${cardsPrompt.split('\n').filter((line) => line.includes('卡片类型') || line.includes('统计窗口')).join('\n')}`);

      expect(second.suppressed.templates).toContain(targetTemplate);
      expect(after.length === 0 || after.length < before.length || filterActed).toBe(true);
      expect(second.run.calls.map((call) => call.stage)).toEqual(['extract', 'cards', 'memory']);
      expect(second.cards.length).toBeGreaterThanOrEqual(3);
    }, 900_000);

    it('keeps the memory files patched within their caps and logs every patch', () => {
      for (const file of MEMORY_FILES) {
        const text = readFileSync(join(dataDir, 'memory', `${file}.md`), 'utf8');
        expect(text.startsWith('# ')).toBe(true);
        expect(charCount(text)).toBeLessThanOrEqual(MEMORY_LIMITS[file]);
        console.log(`[v0.1.6] ${file}.md (${charCount(text)}/${MEMORY_LIMITS[file]} chars):\n${text.split('\n').slice(0, 10).join('\n')}`);
      }

      const lines = readFileSync(join(dataDir, 'logs', `${localDay(new Date())}.log`), 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line) as Record<string, unknown>);
      const runs = lines.filter((line) => line.event === 'agent.run');
      expect(runs.length).toBeGreaterThanOrEqual(2);
      for (const run of runs) {
        expect(run.tokens).toBeGreaterThan(0);
        expect(Array.isArray(run.calls)).toBe(true);
      }
      const before = lines.filter((line) => line.event === 'memory.patch_before');
      const after = lines.filter((line) => line.event === 'memory.patch_after');
      expect(after.length).toBe(before.length);
      for (const line of after) expect(line).toHaveProperty('charsAfter');
      console.log(`[v0.1.6] memory patches applied: ${after.filter((line) => line.applied === true).length} of ${after.length}`);
    });
  },
);
