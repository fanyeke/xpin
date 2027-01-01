#!/usr/bin/env node
// Zero-dependency verifier for .agents/notes/ lifecycle, format, and relative Markdown links.
// Supports both Chinese and English single-source documentation with English machine-checked status headers.
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    root: { type: 'string', default: process.cwd() },
    json: { type: 'boolean', default: false },
    'entry-only': { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h', default: false },
  },
});

if (values.help) {
  console.log('Usage: node verify-docs.mjs [repo-root] [--root <dir>] [--json] [--entry-only]');
  console.log('--entry-only checks relative links from AGENTS.md and linked project Markdown without requiring a scaffold.');
  process.exit(0);
}

const rootDir = resolve(positionals[0] || values.root);
const notesDir = join(rootDir, '.agents', 'notes');
const LIFECYCLES = new Set(['proposed', 'implemented', 'rejected', 'archived']);
const CLASSES = new Set(['feature', 'bug-fix', 'simplification', 'architecture', 'process', 'testing']);
const NOTE_FILE_RE = /^\d{4}-\d{2}-\d{2}-[a-z0-9][a-z0-9-]*\.md$/;

const errors = [];
const warnings = [];
const pending = new Set();
const checked = new Set();
const realRoot = existsSync(rootDir) ? realpathSync.native(rootDir) : rootDir;
let checkedNotes = 0;
let checkedLinks = 0;
let skippedAbsoluteLinks = 0;

function err(file, msg) { errors.push({ file: relative(rootDir, file) || file, msg }); }
function warn(file, msg) { warnings.push({ file: relative(rootDir, file) || file, msg }); }

function extractHeadings(md) {
  const out = [];
  let inFence = false;
  for (const raw of md.split(/\r?\n/)) {
    if (/^```/.test(raw.trim())) { inFence = !inFence; continue; }
    if (inFence) continue;
    const m = raw.match(/^##\s+(.+?)\s*$/);
    if (m) out.push(m[1].trim());
  }
  return out;
}

function hasAnyHeading(headings, patterns) {
  return headings.some((h) => patterns.some((re) => re.test(h)));
}

function isScratch(filePath) {
  const inside = (root, target) => /^\.agents[\\/]scratch(?:[\\/]|$)/i.test(relative(root,target));
  return inside(rootDir,filePath) || (existsSync(filePath) && inside(realRoot,realpathSync.native(filePath)));
}

function queueMarkdown(filePath) {
  if (isScratch(filePath)) return;
  if (!/\.md$/i.test(filePath) || !statSync(filePath).isFile()) return;
  // Use the filesystem's spelling so case aliases on macOS share a queue entry.
  const real = realpathSync.native(filePath);
  const rel = relative(realRoot, real);
  if (isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep)) return;
  if (rel.startsWith(join('.agents', 'notes', 'archived') + sep)) return;
  pending.add(join(rootDir, rel));
}

function checkRelativeLinks(filePath, md) {
  if (checked.has(filePath)) return;
  checked.add(filePath);
  let fence = '';
  const lines = md.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const mark = line.trim().match(/^(`{3,}|~{3,})/)?.[1];
    if (fence) {
      if (mark?.startsWith(fence) && line.trim() === mark) fence = '';
      continue;
    }
    if (mark) { fence = mark; continue; }
    const clean = line.replace(/(`+).*?\1/g, '');
    for (const m of clean.matchAll(/!?\[[^\]]*\]\(\s*(?:<([^>]+)>|([^\s()]+(?:\([^()]*\)[^\s()]*)*))(?:\s+[^)]*)?\)/g)) {
      const rawTarget = m[1] ?? m[2];
      if (!rawTarget || /^(?:[a-z][a-z\d+.-]*:|#|\/\/)/i.test(rawTarget)) continue;
      const targetPath = rawTarget.split('#')[0].split('?')[0];
      if (!targetPath) continue;
      let decoded;
      try { decoded = decodeURIComponent(targetPath); }
      catch { err(filePath, `L${i + 1}: invalid link encoding -> ${rawTarget}`); continue; }
      const resolved = resolve(dirname(filePath), decoded);
      if (isScratch(resolved)) {
        err(filePath, `L${i + 1}: durable links cannot depend on temporary scratch material -> ${rawTarget}`);
        continue;
      }
      if (values['entry-only'] && isAbsolute(decoded)) {
        skippedAbsoluteLinks++;
        continue;
      }
      checkedLinks++;
      if (!existsSync(resolved)) {
        err(filePath, `L${i + 1}: broken relative link -> ${rawTarget}`);
      } else if (!isAbsolute(decoded)) {
        queueMarkdown(resolved);
      }
    }
  }
}

if (values['entry-only']) {
  // Follow the entry even in a research workspace or an existing OMP project.
  const entry = ['AGENTS.md', 'agents.md'].map(name => join(rootDir, name)).find(existsSync);
  if (entry) queueMarkdown(entry);
  if (!pending.size) err(join(rootDir, 'AGENTS.md'), 'Missing project instructions or entry outside this project.');
} else if (existsSync(notesDir) && statSync(notesDir).isDirectory()) {
  for (const top of readdirSync(notesDir)) {
    if (top.startsWith('.')) continue;
    const topPath = join(notesDir, top);
    const st = statSync(topPath);
    if (st.isFile()) {
      if (top.toUpperCase() === 'INDEX.MD') {
        err(topPath, 'Do not create a centralized INDEX.md in .agents/notes/ — browse lifecycle/class folders instead.');
      } else if (top === 'README.md' || top === 'AGENTS.md') {
        checkRelativeLinks(topPath, readFileSync(topPath, 'utf8'));
      }
      continue;
    }
    if (!st.isDirectory()) continue;
    if (!LIFECYCLES.has(top)) {
      err(topPath, `Unknown lifecycle directory '${top}'. Allowed: ${[...LIFECYCLES].join(', ')}`);
      continue;
    }
    for (const cls of readdirSync(topPath)) {
      if (cls.startsWith('.')) continue;
      const clsPath = join(topPath, cls);
      const cst = statSync(clsPath);
      if (cst.isFile()) {
        if (cls === 'README.md' || cls === 'AGENTS.md') checkRelativeLinks(clsPath, readFileSync(clsPath, 'utf8'));
        else err(clsPath, `Notes must sit inside a class folder (${[...CLASSES].join(', ')}), not directly under ${top}/`);
        continue;
      }
      if (!cst.isDirectory()) continue;
      if (!CLASSES.has(cls)) {
        err(clsPath, `Unknown note class '${cls}'. Closed set: ${[...CLASSES].join(', ')}`);
        continue;
      }
      for (const fname of readdirSync(clsPath)) {
        if (fname.startsWith('.')) continue;
        const fpath = join(clsPath, fname);
        if (!statSync(fpath).isFile()) continue;
        if (!NOTE_FILE_RE.test(fname)) {
          err(fpath, `Invalid filename '${fname}'. Expected YYYY-MM-DD-kebab-topic.md`);
          continue;
        }
        checkedNotes++;
        const content = readFileSync(fpath, 'utf8');
        const lines = content.split(/\r?\n/);
        const h1 = lines[0] || '';
        const blank = lines[1] ?? '';
        const statusLine = lines[2] || '';
        if (!/^# Agent Note:\s+\S/.test(h1)) {
          err(fpath, `Line 1 must start with '# Agent Note: <title>' (got: ${JSON.stringify(h1.slice(0, 60))})`);
        }
        if (blank !== '') {
          err(fpath, 'Line 2 must be blank between title and Status line');
        }

        if (top === 'proposed') {
          if (statusLine !== 'Status: proposed') err(fpath, `Line 3 must be exactly 'Status: proposed' (got: ${JSON.stringify(statusLine)})`);
        } else if (top === 'implemented') {
          if (statusLine !== 'Status: implemented') err(fpath, `Line 3 must be exactly 'Status: implemented' (got: ${JSON.stringify(statusLine)})`);
        } else if (top === 'rejected') {
          if (!/^Status:\s+rejected\s+(?:—|--|-)\s+\S/.test(statusLine)) {
            err(fpath, `Line 3 must be 'Status: rejected — <one-line reason>' (got: ${JSON.stringify(statusLine)})`);
          }
        } else if (top === 'archived') {
          if (statusLine !== 'Status: implemented') err(fpath, `Archived note line 3 must retain 'Status: implemented' (got: ${JSON.stringify(statusLine)})`);
          const archLine = lines[3] || '';
          if (!/^Archived:\s+\d{4}-\d{2}-\d{2}$/.test(archLine)) {
            err(fpath, `Archived note line 4 must be 'Archived: YYYY-MM-DD' (got: ${JSON.stringify(archLine)})`);
          }
          // Archived snapshots are frozen history; skip body & outbound link checks.
          continue;
        }

        const headings = extractHeadings(content);
        const hasProblem = hasAnyHeading(headings, [/^Problem$/i, /^问题/, /^背景与问题/]);
        const hasAlt = hasAnyHeading(headings, [/^Alternatives considered$/i, /^备选方案/]) || content.includes('agent-note-format: alternatives-not-recorded');
        if (!hasProblem) err(fpath, 'Missing opening problem section (## Problem or ## 问题背景)');
        if (!hasAlt) err(fpath, 'Missing mandatory alternatives section (## Alternatives considered or ## 备选方案)');

        if (top === 'proposed') {
          if (!hasAnyHeading(headings, [/^Proposal$/i, /^提案/])) err(fpath, 'Proposed note missing ## Proposal (or ## 提案方案)');
          if (!hasAnyHeading(headings, [/^Acceptance criteria$/i, /^验收/])) err(fpath, 'Proposed note missing ## Acceptance criteria (or ## 验收标准)');
        } else if (top === 'implemented') {
          if (!hasAnyHeading(headings, [/^Decision$/i, /^最终决策/, /^决策/])) err(fpath, 'Implemented note missing present-tense ## Decision (or ## 最终决策)');
          if (!hasAnyHeading(headings, [/^Consequences$/i, /^影响与后果/, /^影响与验证/, /^后果/])) err(fpath, 'Implemented note missing ## Consequences (or ## 影响与后果)');
          const forbidden = headings.filter((h) => /^(Proposal|Plan|Migration plan|Acceptance criteria|提案|提案方案|实施计划|迁移计划|验收标准)$/i.test(h));
          if (forbidden.length) {
            err(fpath, `Implemented note still contains proposal-era heading(s): ${forbidden.join(', ')}. Rewrite into present-tense Decision / Consequences.`);
          }
        } else if (top === 'rejected') {
          if (!hasAnyHeading(headings, [/^Proposal$/i, /^提案/])) err(fpath, 'Rejected note missing ## Proposal (or ## 提案方案)');
        }

        checkRelativeLinks(fpath, content);
      }
    }
  }
} else {
  warn(notesDir, 'No .agents/notes/ directory found (run dev-init to scaffold).');
}

if (!values['entry-only']) {
  for (const rel of ['README.md', 'AGENTS.md', 'LESSONS.md', 'docs/code-standards.md', 'docs/PRD.md', 'docs/HLD.md']) {
    const fp = join(rootDir, rel);
    if (!existsSync(fp) || !statSync(fp).isFile() || !readFileSync(fp, 'utf8').trim()) {
      err(fp, 'Required project document is missing or empty.');
    } else queueMarkdown(fp);
  }
}
// Set iteration visits newly discovered targets and terminates on cycles.
for (const fp of pending) {
  if (!checked.has(fp)) checkRelativeLinks(fp, readFileSync(fp, 'utf8'));
}

if (values.json) {
  console.log(JSON.stringify({ ok: errors.length === 0, checkedNotes, checkedLinks, checkedFiles: checked.size, skippedAbsoluteLinks, errors, warnings }, null, 2));
} else {
  console.log(`verify-docs: checked ${checkedNotes} note(s), ${checkedLinks} link(s) in ${checked.size} file(s) under ${rootDir}`);
  if (skippedAbsoluteLinks) console.log(`Skipped ${skippedAbsoluteLinks} absolute path(s) in entry-only mode.`);
  for (const w of warnings) console.log(`  WARN  ${w.file}: ${w.msg}`);
  for (const e of errors) console.log(`  FAIL  ${e.file}: ${e.msg}`);
  const scope = values['entry-only'] ? 'entry link' : 'documentation governance';
  console.log(errors.length === 0 ? `PASS: ${scope} checks passed.` : `FAIL: ${errors.length} error(s) found.`);
}
process.exit(errors.length === 0 ? 0 : 1);
