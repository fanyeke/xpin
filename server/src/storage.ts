import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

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
