import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const DAY_DIR = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Bytes one day of audio occupies under data/audio/<day>/. A day with no directory really holds no
 * audio (0); a directory we cannot read is unknown, not empty, so the caller must not print 0.
 */
export function dayAudioBytes(dataDir: string, day: string): number | undefined {
  const root = join(dataDir, 'audio', day);
  let entries: string[];
  try {
    entries = readdirSync(root, { recursive: true }) as string[];
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return 0;
    return undefined;
  }

  let total = 0;
  for (const entry of entries) {
    try {
      const stats = statSync(join(root, entry));
      if (stats.isFile()) total += stats.size;
    } catch {
      // A file that vanished between listing and stat is not a reason to lie about the rest.
      return undefined;
    }
  }
  return total;
}

/**
 * Day directories under data/audio, whether or not the index still knows them: a crashed ingest can
 * leave a directory the rows never mention, and retention has to age out the files it owns.
 * Returns undefined when the root cannot be read (unknown, not empty), [] when it is not there yet.
 */
export function listAudioDayDirs(dataDir: string): string[] | undefined {
  let entries;
  try {
    entries = readdirSync(join(dataDir, 'audio'), { withFileTypes: true });
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? [] : undefined;
  }
  return entries
    .filter((entry) => entry.isDirectory() && DAY_DIR.test(entry.name))
    .map((entry) => entry.name)
    .sort();
}
