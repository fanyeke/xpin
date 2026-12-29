import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createLlmClient, type LlmClient } from './agent/llm.ts';
import type { LlmConfig } from './agent/config.ts';
import { createCardPipeline, type CardPipeline } from './agent/pipeline.ts';
import type { AsrProvider } from './asr/provider.ts';
import { buildProvider, buildProviders } from './asr/providers.ts';
import { LEFT_PROVIDER, RIGHT_PROVIDER } from './asr/quality.ts';
import { transcodeToWav } from './audio.ts';
import type { Config } from './config.ts';
import { openDb, type XpinDb } from './db.ts';
import { createInboxWatcher, type InboxWatcher } from './inbox.ts';
import type { Transcode } from './ingest.ts';
import { createLogger, type Logger } from './log.ts';
import { createMemoryStore, type MemoryLimits, type MemoryStore } from './memory/store.ts';
import { createPairing, type PairingService } from './pairing.ts';
import { createPipeline, type Pipeline } from './pipeline.ts';
import { createRetention, type RetentionDeps, type RetentionService } from './retention.ts';
import { isLoopback, startServer, type HttpServer } from './server.ts';

export type AppOptions = {
  config: Config;
  /** Test seams: real ffmpeg, ASR providers and model gateway are used when these are omitted. */
  transcode?: Transcode;
  providers?: AsrProvider[];
  /** Test seam for the retention schedule; without it the config's windows and time are used. */
  retention?: RetentionService;
  now?: () => Date;
  /** Model settings from the local env file; without them the card endpoints answer 503. */
  llmConfig?: LlmConfig;
  /** Injected model client (tests); wins over `llmConfig`. */
  llm?: LlmClient;
  /** Injected card pipeline (tests); wins over `llm` and `llmConfig`. */
  cards?: CardPipeline;
  /** Character caps for the five memory files; defaults to MEMORY_LIMITS. */
  memoryLimits?: Partial<MemoryLimits>;
};

export type App = {
  config: Config;
  db: XpinDb;
  log: Logger;
  memory: MemoryStore;
  /** The retention schedule this app runs (docs/04 §9.3). */
  retention: RetentionService;
  url: string;
  start(): Promise<void>;
  stop(): Promise<void>;
};

/** Composition root: inbox watcher + transcription queue + HTTP API and page in one process. */
export function createApp(options: AppOptions): App {
  const { config } = options;
  const now = options.now;
  const log = createLogger({
    dir: join(config.dataDir, 'logs'),
    ...(now === undefined ? {} : { now }),
  });
  const db = openDb(join(config.dataDir, 'db', 'xpin.sqlite'));
  const memory = createMemoryStore({
    dir: join(config.dataDir, 'memory'),
    ...(options.memoryLimits === undefined ? {} : { limits: options.memoryLimits }),
  });
  const transcode: Transcode =
    options.transcode ??
    (({ src, dest }) => transcodeToWav({ src, dest, ffmpegBin: config.ffmpegBin }));
  const providers: AsrProvider[] = options.providers ?? buildProviders(config);
  const llm: LlmClient | undefined =
    options.llm ?? (options.llmConfig === undefined ? undefined : createLlmClient(options.llmConfig));
  const cards: CardPipeline | undefined =
    options.cards ?? (llm === undefined ? undefined : createCardPipeline({ db, llm, log, memory, ...(now === undefined ? {} : { now }) }));

  const pipeline: Pipeline = createPipeline({
    db,
    dataDir: config.dataDir,
    providers,
    timeoutMs: config.asrTimeoutMs,
    log,
  });
  const pairing: PairingService = createPairing({
    configPath: join(config.dataDir, 'config.json'),
    ...(now === undefined ? {} : { now }),
  });
  const retention: RetentionService =
    options.retention ??
    createRetention({
      dataDir: config.dataDir,
      db,
      log,
      audioDays: config.retentionDays,
      transcriptDays: config.transcriptRetentionDays,
      runAt: config.retentionAt,
      ...(now === undefined ? {} : { now }),
    } satisfies RetentionDeps);
  let watcher: InboxWatcher | undefined;
  let server: HttpServer | undefined;
  let queueTimer: NodeJS.Timeout | undefined;
  let queue: Promise<unknown> = Promise.resolve();
  let stopped = false;

  /** Serialises transcription; a burst of drops queues up behind the run in flight. */
  const kick = (): void => {
    queue = queue.then(async () => {
      await pipeline.runOnce();
    }).catch((error: unknown) => {
      log.error('pipeline.run_failed', { reason: error instanceof Error ? error.message : String(error) });
    });
  };

  return {
    config,
    db,
    log,
    memory,
    retention,
    url: '',

    async start() {
      mkdirSync(join(config.dataDir, 'inbox'), { recursive: true });
      memory.ensure();
      mkdirSync(join(config.dataDir, 'audio'), { recursive: true });
      mkdirSync(join(config.dataDir, 'tmp'), { recursive: true });

      pipeline.recover();

      watcher = createInboxWatcher({
        dataDir: config.dataDir,
        db,
        transcode,
        log,
        pollIntervalMs: config.pollIntervalMs,
        ...(now === undefined ? {} : { now }),
      });
      watcher.start();

      server = await startServer(
        {
          dataDir: config.dataDir,
          db,
          log,
          transcode,
          pairing,
          auth: { token: pairing.token(), skip: config.skipAuth, lan: !isLoopback(config.host) },
          // The dashboard compares these two whether or not they are the configured chain.
          ...(options.providers === undefined
            ? {
                quality: {
                  left: buildProvider(LEFT_PROVIDER, config),
                  right: buildProvider(RIGHT_PROVIDER, config),
                },
              }
            : {}),
          memory,
          retention,
          ...(now === undefined ? {} : { now }),
          ...(cards === undefined ? {} : { cards }),
          onSegmentStored: kick,
        },
        { host: config.host, port: config.port },
      );
      this.url = server.url;
      retention.start();

      // Anything already queued (a previous run, or an upload) is picked up on the next tick.
      queueTimer = setInterval(kick, config.pollIntervalMs);
      kick();
      log.info('server.started', { url: this.url, dataDir: config.dataDir });
    },

    async stop() {
      if (stopped) return;
      stopped = true;
      if (queueTimer !== undefined) clearInterval(queueTimer);
      queueTimer = undefined;
      retention.stop();
      watcher?.stop();
      await queue;
      await server?.close();
      db.close();
      log.info('server.stopped', {});
    },
  };
}
