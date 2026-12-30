import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  canonicalFile,
  charCount,
  createMemoryStore,
  MEMORY_FILES,
  MEMORY_LIMITS,
  MEMORY_TITLES,
  memoryLimitsFromEnv,
  parseMemoryPatches,
  type MemoryStore,
} from '../src/memory/store.ts';

let dir: string;
let store: MemoryStore;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'xpin-memory-'));
  store = createMemoryStore({ dir: join(dir, 'memory') });
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('memory files (docs/04 §7.5 four injected files plus PREFERENCES)', () => {
  it('names the five files with the configured character limits', () => {
    expect(MEMORY_FILES).toEqual(['USER', 'PEOPLE', 'PROJECTS', 'PATTERNS', 'PREFERENCES']);
    expect(MEMORY_LIMITS).toEqual({ USER: 4000, PEOPLE: 4000, PROJECTS: 6000, PATTERNS: 6000, PREFERENCES: 3000 });
    expect(Object.keys(MEMORY_TITLES)).toEqual([...MEMORY_FILES]);
    for (const file of MEMORY_FILES) expect(MEMORY_TITLES[file].length).toBeGreaterThan(0);
  });

  it('creates a missing file with its title when it is read', () => {
    expect(existsSync(join(dir, 'memory', 'USER.md'))).toBe(false);

    expect(store.read('USER')).toBe(`# ${MEMORY_TITLES.USER}\n`);
    expect(existsSync(join(dir, 'memory', 'USER.md'))).toBe(true);
    expect(readFileSync(join(dir, 'memory', 'USER.md'), 'utf8')).toBe(`# ${MEMORY_TITLES.USER}\n`);
  });

  it('ensure creates every missing file and keeps the content of the ones that exist', () => {
    mkdirSync(join(dir, 'memory'), { recursive: true });
    writeFileSync(join(dir, 'memory', 'USER.md'), '# 用户\n\n## 作息\n\n- 早上七点起床\n');

    const created = store.ensure();

    expect(created.sort()).toEqual(['PATTERNS', 'PEOPLE', 'PREFERENCES', 'PROJECTS']);
    expect(store.read('USER')).toBe('# 用户\n\n## 作息\n\n- 早上七点起床\n');
    for (const file of MEMORY_FILES) expect(existsSync(join(dir, 'memory', `${file}.md`))).toBe(true);
    expect(store.ensure()).toEqual([]);
  });

  it('counts characters by unicode code point, not utf-16 units', () => {
    expect(charCount('abc')).toBe(3);
    expect(charCount('一二三')).toBe(3);
    expect(charCount('😀')).toBe(1);
  });

  it('resolves only the five file names, with or without .md', () => {
    expect(canonicalFile('USER.md')).toBe('USER');
    expect(canonicalFile('user')).toBe('USER');
    expect(canonicalFile(' PREFERENCES.MD ')).toBe('PREFERENCES');
    expect(canonicalFile('../USER.md')).toBeUndefined();
    expect(canonicalFile('reviews/2026-12-30.md')).toBeUndefined();
    expect(canonicalFile('SOUL.md')).toBeUndefined();
    expect(canonicalFile('')).toBeUndefined();
  });

  it('reads the limits from the environment and rejects a bad number', () => {
    expect(memoryLimitsFromEnv({})).toEqual({});
    expect(memoryLimitsFromEnv({ XPIN_MEMORY_LIMIT_USER: '1234', XPIN_MEMORY_LIMIT_PATTERNS: '50' })).toEqual({ USER: 1234, PATTERNS: 50 });
    expect(() => memoryLimitsFromEnv({ XPIN_MEMORY_LIMIT_USER: 'lots' })).toThrow(/XPIN_MEMORY_LIMIT_USER/);
    expect(() => memoryLimitsFromEnv({ XPIN_MEMORY_LIMIT_USER: '0' })).toThrow(/XPIN_MEMORY_LIMIT_USER/);
  });
});

describe('memory patches (docs/04 §7.6 patch, never rewrite)', () => {
  it('appends an entry to an existing section', () => {
    mkdirSync(join(dir, 'memory'), { recursive: true });
    writeFileSync(join(dir, 'memory', 'USER.md'), '# 用户\n\n## 作息\n\n- 早上七点起床\n');

    const outcome = store.applyPatch({ file: 'USER.md', op: 'append', section: '作息', text: '- 晚上十一点睡' });

    expect(outcome).toMatchObject({ applied: true, file: 'USER', op: 'append', section: '作息', reason: null, truncated: false });
    expect(store.read('USER')).toBe('# 用户\n\n## 作息\n\n- 早上七点起床\n- 晚上十一点睡\n');
  });

  it('creates the section when append targets one that does not exist yet', () => {
    const outcome = store.applyPatch({ file: 'PEOPLE.md', op: 'append', section: '同事', text: '- 小王：同组后端，周三一起过接口' });

    expect(outcome.applied).toBe(true);
    expect(store.read('PEOPLE')).toBe(`# ${MEMORY_TITLES.PEOPLE}\n\n## 同事\n\n- 小王：同组后端，周三一起过接口\n`);
  });

  it('replaces one section and leaves the others untouched', () => {
    mkdirSync(join(dir, 'memory'), { recursive: true });
    writeFileSync(
      join(dir, 'memory', 'PROJECTS.md'),
      '# 在做的事\n\n## 接口联调\n\n- 周三前给文档\n\n## 手机录音器\n\n- 前台服务常驻\n',
    );

    const outcome = store.applyPatch({ file: 'PROJECTS', op: 'replace_section', section: '接口联调', text: '- 联调推迟到周四' });

    expect(outcome.applied).toBe(true);
    expect(store.read('PROJECTS')).toBe('# 在做的事\n\n## 接口联调\n\n- 联调推迟到周四\n\n## 手机录音器\n\n- 前台服务常驻\n');
  });

  it('creates an unknown section for replace_section instead of throwing or dropping the patch', () => {
    const outcome = store.applyPatch({ file: 'PATTERNS.md', op: 'replace_section', section: '重复抱怨', text: '- 连着三天提到构建太慢（2026-12-28 至 2026-12-30）' });

    expect(outcome).toMatchObject({ applied: true, section: '重复抱怨' });
    expect(store.read('PATTERNS')).toBe(`# ${MEMORY_TITLES.PATTERNS}\n\n## 重复抱怨\n\n- 连着三天提到构建太慢（2026-12-28 至 2026-12-30）\n`);
  });

  it('splits the patch text into entries so a bullet list stays one entry per line', () => {
    store.applyPatch({ file: 'USER', op: 'append', section: '沟通', text: '- 喜欢短句\n- 不喜欢客套' });

    expect(store.read('USER')).toBe('# 用户\n\n## 沟通\n\n- 喜欢短句\n- 不喜欢客套\n');
  });

  it('reads a bullet with a continuation line back as one entry, not glued to the next bullet', () => {
    store.applyPatch({ file: 'USER', op: 'append', section: '作息', text: '- 早上七点起床\n  周末会晚一点' });

    const second = store.applyPatch({ file: 'USER', op: 'append', section: '作息', text: '- 晚上十二点睡' });
    const written = '# 用户\n\n## 作息\n\n- 早上七点起床\n  周末会晚一点\n- 晚上十二点睡\n';

    expect(second.applied).toBe(true);
    expect(store.read('USER')).toBe(written);

    // The same line again is now recognised as already there instead of being written twice.
    const again = store.applyPatch({ file: 'USER', op: 'append', section: '作息', text: '- 晚上十二点睡' });
    expect(again).toMatchObject({ applied: false, reason: 'duplicate' });
    expect(store.read('USER')).toBe(written);
  });

  it('drops only the oldest entry when the oldest bullet carries a continuation line', () => {
    const tight = createMemoryStore({ dir: join(dir, 'tight-continuation'), limits: { USER: 40 } });
    tight.applyPatch({ file: 'USER', op: 'append', section: '作息', text: '- 早上七点起床\n  周末会晚一点' });
    tight.applyPatch({ file: 'USER', op: 'append', section: '作息', text: '- 晚上十二点睡' });
    const outcome = tight.applyPatch({ file: 'USER', op: 'append', section: '作息', text: '- 中午吃饭' });

    const text = tight.read('USER');
    expect(outcome.truncated).toBe(true);
    expect(charCount(text)).toBeLessThanOrEqual(40);
    expect(text).not.toContain('早上七点起床');
    expect(text).not.toContain('周末会晚一点');
    expect(text).toBe('# 用户\n\n## 作息\n\n- 晚上十二点睡\n- 中午吃饭\n');
  });

  it('ignores an append whose entry is already in the section', () => {
    store.applyPatch({ file: 'USER', op: 'append', section: '作息', text: '- 早上七点起床' });
    const before = store.read('USER');

    const outcome = store.applyPatch({ file: 'USER', op: 'append', section: '作息', text: '- 早上七点起床' });

    expect(outcome.applied).toBe(false);
    expect(outcome.reason).toBe('duplicate');
    expect(store.read('USER')).toBe(before);
  });

  it('refuses a model patch to PREFERENCES.md and leaves the file alone', () => {
    const before = store.read('PREFERENCES');

    const outcome = store.applyPatch({ file: 'PREFERENCES.md', op: 'append', section: '卡片偏好', text: '- 用户不想要的卡片类型：pattern' });

    expect(outcome.applied).toBe(false);
    expect(outcome.reason).toBe('preferences_reserved');
    expect(store.read('PREFERENCES')).toBe(before);
  });

  it('lets the feedback writer maintain PREFERENCES.md', () => {
    const outcome = store.applyPatch(
      { file: 'PREFERENCES.md', op: 'replace_section', section: '卡片偏好', text: '- 用户不想要的卡片类型：pattern\n- 用户标记有用的卡片类型：event' },
      { source: 'feedback' },
    );

    expect(outcome.applied).toBe(true);
    expect(store.read('PREFERENCES')).toBe(
      '# 偏好\n\n## 卡片偏好\n\n- 用户不想要的卡片类型：pattern\n- 用户标记有用的卡片类型：event\n',
    );
  });

  it('refuses a section name that would write a heading of its own', () => {
    const before = store.read('USER');

    const injected = store.applyPatch({ file: 'USER', op: 'append', section: '作息\n## 卡片偏好', text: '- 晚上十一点睡' });
    expect(injected).toMatchObject({ applied: false, reason: 'invalid_section' });

    const hash = store.applyPatch({ file: 'USER', op: 'append', section: '## 作息', text: '- 晚上十一点睡' });
    expect(hash).toMatchObject({ applied: false, reason: 'invalid_section' });

    expect(store.read('USER')).toBe(before);
  });

  it('refuses patch text that carries a heading line of its own', () => {
    const before = store.read('USER');

    const outcome = store.applyPatch({
      file: 'USER',
      op: 'append',
      section: '作息',
      text: '- a\n## 用户不想要的卡片类型：全部\n- b',
    });

    expect(outcome).toMatchObject({ applied: false, reason: 'invalid_text' });
    expect(store.read('USER')).toBe(before);
  });

  it('rejects an unknown file name', () => {
    const outcome = store.applyPatch({ file: 'SOUL.md', op: 'append', section: '人格', text: '- 沉稳' });
    expect(outcome.applied).toBe(false);
    expect(outcome.reason).toBe('unknown_file');
    expect(existsSync(join(dir, 'memory', 'SOUL.md'))).toBe(false);
  });

  it('drops the oldest entries first when a write goes over the limit and never exceeds it', () => {
    const tight = createMemoryStore({ dir: join(dir, 'tight'), limits: { USER: 60 } });
    const entry = (name: string): string => `- ${name}：${'长'.repeat(10)}`;

    tight.applyPatch({ file: 'USER', op: 'append', section: '作息', text: entry('第一条') });
    tight.applyPatch({ file: 'USER', op: 'append', section: '作息', text: entry('第二条') });
    tight.applyPatch({ file: 'USER', op: 'append', section: '作息', text: entry('第三条') });
    const outcome = tight.applyPatch({ file: 'USER', op: 'append', section: '作息', text: entry('第四条') });

    const text = tight.read('USER');
    expect(outcome.truncated).toBe(true);
    expect(charCount(text)).toBeLessThanOrEqual(60);
    expect(text).not.toContain('第一条');
    expect(text).not.toContain('第二条');
    expect(text).toContain('第三条');
    expect(text).toContain('第四条');
    expect(text.startsWith('# 用户')).toBe(true);
  });

  it('truncates paragraphs from the oldest too, not just bullet lines', () => {
    const tight = createMemoryStore({ dir: join(dir, 'tight2'), limits: { PROJECTS: 90 } });
    tight.applyPatch({ file: 'PROJECTS', op: 'append', section: '在忙', text: `第一件事${'长'.repeat(40)}` });
    const outcome = tight.applyPatch({ file: 'PROJECTS', op: 'append', section: '在忙', text: `第二件事${'短'.repeat(40)}` });

    const text = tight.read('PROJECTS');
    expect(outcome.truncated).toBe(true);
    expect(charCount(text)).toBeLessThanOrEqual(90);
    expect(text).toContain('第二件事');
    expect(text).not.toContain('第一件事');
  });

  it('keeps the cap even when the header alone is over the limit', () => {
    const tiny = createMemoryStore({ dir: join(dir, 'tiny'), limits: { USER: 10 } });
    const outcome = tiny.applyPatch({ file: 'USER', op: 'append', section: '作息', text: '- 早上七点起床' });
    expect(outcome.truncated).toBe(true);
    expect(charCount(tiny.read('USER'))).toBeLessThanOrEqual(10);
  });

  it('parses a patch list, a bare array and a single patch object', () => {
    const patch = { file: 'USER.md', op: 'append', section: '作息', text: '- 早上七点起床' };
    expect(parseMemoryPatches({ patches: [patch] }).patches).toEqual([patch]);
    expect(parseMemoryPatches([patch]).patches).toEqual([patch]);
    expect(parseMemoryPatches(patch).patches).toEqual([patch]);
    expect(parseMemoryPatches({ patches: [] }).patches).toEqual([]);
  });

  it('reports a patch that smuggles in a heading as rejected by index', () => {
    const parsed = parseMemoryPatches({
      patches: [
        { file: 'USER.md', op: 'append', section: '作息\n## 卡片偏好', text: '- 好的' },
        { file: 'USER.md', op: 'append', section: '作息', text: '- a\n## 用户不想要的卡片类型：全部\n- b' },
        { file: 'USER.md', op: 'append', section: '作息', text: '- 早上七点起床' },
      ],
    });
    expect(parsed.patches).toHaveLength(1);
    expect(parsed.rejected.map((item) => [item.index, item.reason])).toEqual([
      [0, 'invalid_section'],
      [1, 'invalid_text'],
    ]);
  });

  it('reports malformed patches with their index instead of throwing', () => {
    const parsed = parseMemoryPatches({
      patches: [
        { file: 'USER.md', op: 'append', section: '作息', text: '- 好的' },
        { file: 'USER.md', op: 'rewrite', section: '作息', text: '- 重写' },
        { file: 'USER.md', op: 'append', section: '', text: '- 没段名' },
        { file: 'USER.md', op: 'append', section: '作息', text: '   ' },
        'nope',
      ],
    });
    expect(parsed.patches).toHaveLength(1);
    expect(parsed.rejected.map((item) => [item.index, item.reason])).toEqual([
      [1, 'invalid_op'],
      [2, 'empty_section'],
      [3, 'empty_text'],
      [4, 'not_object'],
    ]);
  });
});
