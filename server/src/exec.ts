import { spawn } from 'node:child_process';

export type ExecResult = { stdout: string; stderr: string };

const TAIL_BYTES = 16_000;

/** Keeps only the tail so a chatty decoder cannot grow the heap without bound. */
function tailBuffer(): { push: (chunk: Buffer) => void; text: () => string } {
  const chunks: Buffer[] = [];
  let size = 0;
  return {
    push(chunk) {
      chunks.push(chunk);
      size += chunk.length;
      while (size > TAIL_BYTES * 2 && chunks.length > 1) {
        size -= chunks.shift()!.length;
      }
    },
    text() {
      return Buffer.concat(chunks).subarray(-TAIL_BYTES).toString('utf8');
    },
  };
}

export type RunOptions = {
  cwd?: string;
  /** Kills the child and rejects when the caller gives up (docs/04 §6.2 provider timeout). */
  signal?: AbortSignal;
};

/** Runs a helper binary to completion. Failure is an error, never a silent empty result. */
export function runCommand(bin: string, args: string[], options?: RunOptions): Promise<ExecResult> {
  return new Promise((resolve, reject) => {
    const signal = options?.signal;
    if (signal?.aborted === true) {
      reject(new Error(`${bin} was cancelled before it started`));
      return;
    }

    const child = spawn(bin, args, {
      cwd: options?.cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const stdout = tailBuffer();
    const stderr = tailBuffer();

    const onAbort = (): void => {
      // The child is reaped by the close handler below, so nothing is left running after a timeout.
      child.kill('SIGKILL');
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk));
    child.on('error', (error) => {
      signal?.removeEventListener('abort', onAbort);
      reject(new Error(`${bin} could not be started: ${error.message}`));
    });
    child.on('close', (code, closeSignal) => {
      signal?.removeEventListener('abort', onAbort);
      if (signal?.aborted === true) {
        reject(new Error(`${bin} was cancelled: ${describeReason(signal.reason)}`));
        return;
      }
      if (code === 0) {
        resolve({ stdout: stdout.text(), stderr: stderr.text() });
        return;
      }
      const reason = closeSignal ? `signal ${closeSignal}` : `exit ${code}`;
      reject(new Error(`${bin} failed (${reason}): ${stderr.text().trim().split('\n').slice(-3).join(' | ')}`));
    });
  });
}

function describeReason(reason: unknown): string {
  if (reason instanceof Error) return reason.message;
  return reason === undefined ? 'aborted' : String(reason);
}
