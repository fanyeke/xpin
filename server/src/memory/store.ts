/**
 * Memory files (docs/04 §7.5, §7.6): five Markdown files with a hard character cap, edited by
 * patches instead of full rewrites. A file is a title, then `## 标题` sections whose bodies are
 * entries (one line or one paragraph each). Appends go to the end of a section, so the oldest
 * entries sit at the top and are the first to go when a write would exceed the cap.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export type MemoryFile = 'USER' | 'PEOPLE' | 'PROJECTS' | 'PATTERNS' | 'PREFERENCES';

export const MEMORY_FILES: MemoryFile[] = ['USER', 'PEOPLE', 'PROJECTS', 'PATTERNS', 'PREFERENCES'];

/** Character caps from the v0.1.6 scope; overridable per file through `XPIN_MEMORY_LIMIT_<FILE>`. */
export type MemoryLimits = Record<MemoryFile, number>;

export const MEMORY_LIMITS: MemoryLimits = {
  USER: 4000,
  PEOPLE: 4000,
  PROJECTS: 6000,
  PATTERNS: 6000,
  PREFERENCES: 3000,
};

export const MEMORY_TITLES: Record<MemoryFile, string> = {
  USER: '用户',
  PEOPLE: '联系人',
  PROJECTS: '在做的事',
  PATTERNS: '跨日模式',
  PREFERENCES: '偏好',
};

/** The one section feedback aggregation owns; model patches may never write it. */
export const PREFERENCES_CARD_SECTION = '卡片偏好';

export type MemoryPatchOp = 'append' | 'replace_section';

export type MemoryPatch = {
  file: string;
  op: MemoryPatchOp;
  section: string;
  text: string;
};

export type PatchSource = 'llm' | 'feedback';

export type MemoryPatchOutcome = {
  /** Canonical file name when it resolved, otherwise the name the model wrote. */
  file: string;
  op: string;
  section: string;
  applied: boolean;
  /** `null` when applied; otherwise why it was refused. */
  reason: string | null;
  truncated: boolean;
  charsBefore: number;
  charsAfter: number;
};

export type MemoryStore = {
  readonly dir: string;
  readonly limits: MemoryLimits;
  path(file: MemoryFile): string;
  /** Creates every missing file with its title; returns the files it created. */
  ensure(): MemoryFile[];
  /** Reads a file, creating it with its title when it is missing. */
  read(file: MemoryFile): string;
  readAll(): Record<MemoryFile, string>;
  /** Applies one patch and enforces the file's character cap. */
  applyPatch(patch: MemoryPatch, options?: { source?: PatchSource }): MemoryPatchOutcome;
};

/** Characters are counted as Unicode code points so an emoji counts once. */
export function charCount(text: string): number {
  return [...text].length;
}

export function canonicalFile(name: string): MemoryFile | undefined {
  const trimmed = name.trim();
  if (trimmed === '' || trimmed.includes('/') || trimmed.includes('\\') || trimmed.includes('..')) return undefined;
  const upper = trimmed.replace(/\.md$/i, '').toUpperCase();
  return (MEMORY_FILES as string[]).includes(upper) ? (upper as MemoryFile) : undefined;
}

/** Reads `XPIN_MEMORY_LIMIT_<FILE>` overrides; a typo fails loudly instead of silently defaulting. */
export function memoryLimitsFromEnv(env: Record<string, string | undefined>): Partial<MemoryLimits> {
  const limits: Partial<MemoryLimits> = {};
  for (const file of MEMORY_FILES) {
    const raw = env[`XPIN_MEMORY_LIMIT_${file}`];
    if (raw === undefined || raw === '') continue;
    if (!/^[1-9][0-9]*$/.test(raw)) {
      throw new Error(`XPIN_MEMORY_LIMIT_${file} must be a positive integer, got ${JSON.stringify(raw)}`);
    }
    limits[file] = Number(raw);
  }
  return limits;
}

type Section = { name: string; entries: string[] };

type MemoryDoc = {
  title: string;
  /** Anything between the title and the first section, kept verbatim. */
  preamble: string[];
  sections: Section[];
};

function blankTrimmed(lines: string[]): string[] {
  let start = 0;
  let end = lines.length;
  while (start < end && lines[start]!.trim() === '') start += 1;
  while (end > start && lines[end - 1]!.trim() === '') end -= 1;
  return lines.slice(start, end);
}

/**
 * Entries are one line or one paragraph: a blank line ends an entry, and a bullet line starts a new
 * entry whenever the current entry is itself a bullet — its continuation lines stay with it, so a
 * bullet never swallows the next one.
 */
function parseEntries(lines: string[]): string[] {
  const entries: string[] = [];
  let current: string[] = [];
  const close = (): void => {
    const text = current.join('\n').trim();
    if (text !== '') entries.push(text);
    current = [];
  };
  for (const line of lines) {
    if (line.trim() === '') {
      close();
      continue;
    }
    if (/^-\s+/.test(line) && /^-\s+/.test(current[0] ?? '')) close();
    current.push(line.replace(/\s+$/, ''));
  }
  close();
  return entries;
}

/** Characters that let a patch write structure instead of content: a name is one line, no `#`. */
const SECTION_SHAPE = /[\r\n]|^#/;
/** A Markdown heading line; the store writes its own headings, the model only writes entries. */
const TEXT_HEADING = /^#{1,6}\s/m;

function injectedSection(section: string): boolean {
  return SECTION_SHAPE.test(section);
}

function injectedText(text: string): boolean {
  return TEXT_HEADING.test(text);
}

function parseDoc(text: string): MemoryDoc {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const doc: MemoryDoc = { title: '', preamble: [], sections: [] };
  let index = 0;
  if ((lines[0] ?? '').startsWith('# ')) {
    doc.title = lines[0]!.trim();
    index = 1;
  }

  let current: Section | undefined;
  let body: string[] = [];
  const flush = (): void => {
    if (current !== undefined) {
      current.entries = parseEntries(body);
      doc.sections.push(current);
    }
    body = [];
  };
  for (; index < lines.length; index += 1) {
    const line = lines[index]!;
    const header = /^##\s+(.+?)\s*$/.exec(line);
    if (header !== null) {
      flush();
      current = { name: header[1]!, entries: [] };
      continue;
    }
    if (current === undefined) doc.preamble.push(line);
    else body.push(line);
  }
  flush();
  doc.preamble = blankTrimmed(doc.preamble);
  return doc;
}

function renderSection(section: Section): string {
  if (section.entries.length === 0) return `## ${section.name}`;
  // Bullets stay one per line; paragraphs need a blank line between them to survive a re-parse.
  const bullets = section.entries.every((entry) => /^-\s+/.test(entry));
  const body = section.entries.join(bullets ? '\n' : '\n\n');
  return `## ${section.name}\n\n${body}`;
}

function renderDoc(doc: MemoryDoc): string {
  const blocks: string[] = [];
  if (doc.title !== '') blocks.push(doc.title);
  const preamble = doc.preamble.join('\n').trim();
  if (preamble !== '') blocks.push(preamble);
  for (const section of doc.sections) blocks.push(renderSection(section));
  return `${blocks.join('\n\n')}\n`;
}

/** Removes the oldest entry (first entry in document order) until the text fits. */
function enforceLimit(doc: MemoryDoc, limit: number): { text: string; truncated: boolean } {
  let text = renderDoc(doc);
  if (charCount(text) <= limit) return { text, truncated: false };

  let truncated = true;
  while (charCount(text) > limit) {
    const section = doc.sections.find((item) => item.entries.length > 0);
    if (section === undefined) break;
    section.entries.shift();
    text = renderDoc(doc);
  }
  if (charCount(text) > limit) {
    // The headers alone are over the cap: cut the tail so the cap still holds.
    text = [...text].slice(0, limit).join('');
  }
  return { text, truncated };
}

export function createMemoryStore(options: { dir: string; limits?: Partial<MemoryLimits> }): MemoryStore {
  const dir = options.dir;
  const limits: MemoryLimits = { ...MEMORY_LIMITS, ...options.limits };

  const path = (file: MemoryFile): string => join(dir, `${file}.md`);

  const write = (file: MemoryFile, text: string): void => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(path(file), text, 'utf8');
  };

  const read = (file: MemoryFile): string => {
    const target = path(file);
    if (!existsSync(target)) {
      const empty = `# ${MEMORY_TITLES[file]}\n`;
      write(file, empty);
      return empty;
    }
    return readFileSync(target, 'utf8');
  };

  const outcome = (
    patch: MemoryPatch,
    fields: { applied: boolean; reason: string | null; truncated?: boolean; charsBefore?: number; charsAfter?: number; file?: string },
  ): MemoryPatchOutcome => ({
    file: fields.file ?? patch.file,
    op: patch.op,
    section: patch.section,
    applied: fields.applied,
    reason: fields.reason,
    truncated: fields.truncated ?? false,
    charsBefore: fields.charsBefore ?? 0,
    charsAfter: fields.charsAfter ?? 0,
  });

  return {
    dir,
    limits,
    path,
    ensure() {
      const created: MemoryFile[] = [];
      for (const file of MEMORY_FILES) {
        if (existsSync(path(file))) continue;
        write(file, `# ${MEMORY_TITLES[file]}\n`);
        created.push(file);
      }
      return created;
    },
    read,
    readAll() {
      const all = {} as Record<MemoryFile, string>;
      for (const file of MEMORY_FILES) all[file] = read(file);
      return all;
    },
    applyPatch(patch, options) {
      const file = canonicalFile(patch.file);
      if (file === undefined) return outcome(patch, { applied: false, reason: 'unknown_file' });

      const before = read(file);
      const charsBefore = charCount(before);
      if (file === 'PREFERENCES' && (options?.source ?? 'llm') !== 'feedback') {
        return outcome(patch, { applied: false, reason: 'preferences_reserved', charsBefore, charsAfter: charsBefore, file });
      }

      const section = patch.section.trim();
      if (section === '') return outcome(patch, { applied: false, reason: 'empty_section', charsBefore, charsAfter: charsBefore, file });
      // A patch names one section and adds entries inside it. A newline or a heading in either
      // field would rewrite the file's structure and plant sections the model never owned.
      if (injectedSection(section)) {
        return outcome(patch, { applied: false, reason: 'invalid_section', charsBefore, charsAfter: charsBefore, file });
      }
      if (injectedText(patch.text)) {
        return outcome(patch, { applied: false, reason: 'invalid_text', charsBefore, charsAfter: charsBefore, file });
      }
      const incoming = parseEntries(patch.text.split('\n'));
      if (incoming.length === 0) return outcome(patch, { applied: false, reason: 'empty_text', charsBefore, charsAfter: charsBefore, file });

      const doc = parseDoc(before);
      const index = doc.sections.findIndex((item) => item.name === section);
      if (patch.op === 'append') {
        if (index === -1) {
          doc.sections.push({ name: section, entries: incoming });
        } else {
          const target = doc.sections[index]!;
          const fresh = incoming.filter((entry) => !target.entries.includes(entry));
          if (fresh.length === 0) {
            return outcome(patch, { applied: false, reason: 'duplicate', charsBefore, charsAfter: charsBefore, file });
          }
          target.entries.push(...fresh);
        }
      } else if (patch.op === 'replace_section') {
        if (index === -1) doc.sections.push({ name: section, entries: incoming });
        else doc.sections[index]!.entries = incoming;
      } else {
        return outcome(patch, { applied: false, reason: 'invalid_op', charsBefore, charsAfter: charsBefore, file });
      }

      const enforced = enforceLimit(doc, limits[file]);
      write(file, enforced.text);
      return outcome(patch, {
        applied: true,
        reason: null,
        truncated: enforced.truncated,
        charsBefore,
        charsAfter: charCount(enforced.text),
        file,
      });
    },
  };
}

export type PatchRejection = { index: number; reason: string };

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Reads the model's patch JSON: `{patches:[…]}`, a bare array, or one patch object. Malformed
 * entries are reported by index so the run log says what was thrown away.
 */
export function parseMemoryPatches(raw: unknown): { patches: MemoryPatch[]; rejected: PatchRejection[] } {
  let list: unknown[];
  if (Array.isArray(raw)) list = raw;
  else if (isObject(raw) && Array.isArray(raw.patches)) list = raw.patches;
  else if (isObject(raw) && ('op' in raw || 'file' in raw)) list = [raw];
  else if (isObject(raw)) list = [];
  else return { patches: [], rejected: [{ index: -1, reason: 'not_patch_json' }] };

  const patches: MemoryPatch[] = [];
  const rejected: PatchRejection[] = [];
  for (const [index, entry] of list.entries()) {
    if (!isObject(entry)) {
      rejected.push({ index, reason: 'not_object' });
      continue;
    }
    const file = typeof entry.file === 'string' ? entry.file.trim() : '';
    if (file === '') {
      rejected.push({ index, reason: 'missing_file' });
      continue;
    }
    const op = (typeof entry.op === 'string' ? entry.op.trim().toLowerCase() : '') as MemoryPatchOp | '';
    if (op !== 'append' && op !== 'replace_section') {
      rejected.push({ index, reason: 'invalid_op' });
      continue;
    }
    const section = typeof entry.section === 'string' ? entry.section.trim() : '';
    if (section === '') {
      rejected.push({ index, reason: 'empty_section' });
      continue;
    }
    if (injectedSection(section)) {
      rejected.push({ index, reason: 'invalid_section' });
      continue;
    }
    const text = typeof entry.text === 'string' ? entry.text.trim() : '';
    if (text === '') {
      rejected.push({ index, reason: 'empty_text' });
      continue;
    }
    if (injectedText(text)) {
      rejected.push({ index, reason: 'invalid_text' });
      continue;
    }
    patches.push({ file, op, section, text });
  }
  return { patches, rejected };
}
