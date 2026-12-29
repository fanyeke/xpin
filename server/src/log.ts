export type LogFields = Record<string, unknown>;

export type Logger = {
  info(event: string, fields?: LogFields): void;
  warn(event: string, fields?: LogFields): void;
  error(event: string, fields?: LogFields): void;
};

export type LoggerOptions = {
  dir: string;
  now?: () => Date;
};

export function createLogger(_options: LoggerOptions): Logger {
  const noop = (): void => {};
  return { info: noop, warn: noop, error: noop };
}
