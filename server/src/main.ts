import { join } from 'node:path';
import { createApp } from './app.ts';
import { loadConfig } from './config.ts';

const config = loadConfig(process.env, process.cwd());
const app = createApp({ config });

try {
  await app.start();
} catch (error) {
  console.error(`xpin server could not start: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}

console.log(`xpin server listening on ${app.url}`);
console.log(`drop audio files into ${join(config.dataDir, 'inbox')}`);

const shutdown = async (signal: string): Promise<void> => {
  app.log.info('server.signal', { signal });
  await app.stop();
  process.exit(0);
};

process.once('SIGINT', () => void shutdown('SIGINT'));
process.once('SIGTERM', () => void shutdown('SIGTERM'));
