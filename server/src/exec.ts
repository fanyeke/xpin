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

/** Runs a helper binary to completion. Failure is an error, never a silent empty result. */
export function runCommand(bin: string, args: string[], options?: { cwd?: string }): Promise<ExecResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, {
      cwd: options?.cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const stdout = tailBuffer();
    const stderr = tailBuffer();
    child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk));
    child.on('error', (error) => {
      reject(new Error(`${bin} could not be started: ${error.message}`));
    });
    child.on('close', (code, signal) => {
      if (code === 0) {
        resolve({ stdout: stdout.text(), stderr: stderr.text() });
        return;
      }
      const reason = signal ? `signal ${signal}` : `exit ${code}`;
      reject(new Error(`${bin} failed (${reason}): ${stderr.text().trim().split('\n').slice(-3).join(' | ')}`));
    });
  });
}
