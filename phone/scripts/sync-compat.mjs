#!/usr/bin/env node
// Copies the OEM keep-alive guide data into the two places the app reads it from:
//   phone/src/assets/oem-guides.json            (React Native, renders the guide screen)
//   phone/android/app/src/main/assets/oem-guides.json  (Kotlin BrandResolver, picks the brand)
//
// The single source is `compat/oem-guides.json` at the repository root, which lands when
// fanyeke/xpin#16 (branch docs/oem-compat) merges. Until then the copies are already committed and
// this script only checks that they agree with each other.
//
// Usage:
//   node phone/scripts/sync-compat.mjs            sync when the source exists, else verify copies
//   node phone/scripts/sync-compat.mjs --check    never write, exit 1 when anything is out of sync
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const phoneDir = resolve(scriptDir, '..');
const repoRoot = resolve(phoneDir, '..');
const sourcePath = join(repoRoot, 'compat', 'oem-guides.json');
const targets = [
  join(phoneDir, 'src', 'assets', 'oem-guides.json'),
  join(phoneDir, 'android', 'app', 'src', 'main', 'assets', 'oem-guides.json'),
];

const checkOnly = process.argv.includes('--check');
const sourceExists = existsSync(sourcePath);
const source = readFileSync(sourceExists ? sourcePath : targets[0], 'utf8');

let stale = 0;
if (!checkOnly) {
  for (const target of targets) {
    mkdirSync(dirname(target), {recursive: true});
    if (!existsSync(target) || readFileSync(target, 'utf8') !== source) {
      writeFileSync(target, source);
      console.log(`wrote ${target}`);
    }
  }
}

for (const target of targets) {
  if (!existsSync(target) || readFileSync(target, 'utf8') !== source) {
    console.error(`out of sync: ${target}`);
    stale += 1;
  }
}

if (!sourceExists) {
  console.log('compat/oem-guides.json is not on this branch yet (see fanyeke/xpin#16); checked the committed copies');
}

if (stale > 0) {
  console.error(`sync-compat: ${stale} copy/copies differ from the source`);
  process.exit(1);
}
console.log(`sync-compat: ${targets.length} copies match${sourceExists ? ` compat/oem-guides.json` : ''}`);
