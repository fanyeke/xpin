import { describe, expect, it } from 'vitest';
import { runCommand } from '../src/exec.ts';

describe('helper subprocess runner', () => {
  it('returns stdout and stderr of a command that succeeds', async () => {
    const result = await runCommand('/bin/sh', ['-c', 'echo out; echo err >&2']);
    expect(result.stdout.trim()).toBe('out');
    expect(result.stderr.trim()).toBe('err');
  });

  it('reports a non-zero exit with the tail of stderr instead of an empty result', async () => {
    await expect(runCommand('/bin/sh', ['-c', 'echo boom >&2; exit 3'])).rejects.toThrow(/exit 3.*boom/s);
  });

  it('kills the child and rejects as soon as the caller aborts', async () => {
    const controller = new AbortController();
    const started = Date.now();
    const running = runCommand('/bin/sh', ['-c', 'sleep 30'], { signal: controller.signal });
    setTimeout(() => controller.abort(new Error('timeout after 50 ms')), 50);

    await expect(running).rejects.toThrow(/was cancelled: timeout after 50 ms/);
    // The point of cancelling is not waiting for the child to finish on its own.
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it('refuses to start a command whose signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort(new Error('gave up'));
    await expect(runCommand('/bin/sh', ['-c', 'echo nope'], { signal: controller.signal })).rejects.toThrow(
      /cancelled before it started/,
    );
  });
});
