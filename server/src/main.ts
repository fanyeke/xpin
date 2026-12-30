import { join } from 'node:path';
import { loadLlmConfig, withEnvFile } from './agent/config.ts';
import { createApp } from './app.ts';
import { loadConfig } from './config.ts';

// .env.local lives beside the repository (the server usually runs from server/), so the agent
// settings come from there; the model key stays in this process only.
const env = withEnvFile(process.cwd(), process.env);
const config = loadConfig(env, process.cwd());
const llmConfig = loadLlmConfig(env);
const app = createApp({ config, ...(llmConfig === undefined ? {} : { llmConfig }) });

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
