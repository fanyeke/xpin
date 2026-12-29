export type Config = {
  dataDir: string;
  host: string;
  port: number;
  whisperBin: string;
  whisperModel: string;
  ffmpegBin: string;
  lang: string;
  pollIntervalMs: number;
};

export function loadConfig(_env: Record<string, string | undefined>, _cwd: string): Config {
  throw new Error('not implemented');
}
