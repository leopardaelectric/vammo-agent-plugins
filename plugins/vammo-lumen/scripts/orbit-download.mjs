import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, openSync, readSync } from 'node:fs';

export function sha256File(path) {
  const hash = createHash('sha256');
  const fd = openSync(path, 'r');
  try {
    const buffer = Buffer.alloc(1024 * 1024);
    for (;;) {
      const bytesRead = readSync(fd, buffer);
      if (bytesRead === 0) return hash.digest('hex');
      hash.update(buffer.subarray(0, bytesRead));
    }
  } finally {
    closeSync(fd);
  }
}

export function runReleaseTool(command, args, cwd, action, quiet, deadline) {
  const timeout = deadline - Date.now();
  if (timeout <= 0) throw new Error(`${action} timed out.`);
  const output = quiet ? 'ignore' : 'inherit';
  const result = spawnSync(command, args, {
    cwd,
    stdio: ['ignore', output, output],
    timeout,
    killSignal: 'SIGKILL',
  });
  if (result.error || result.status !== 0) {
    const cause = result.error?.code ?? result.signal ?? `exit ${result.status}`;
    throw new Error(`${action} failed (${cause}).`);
  }
}

export function download(url, asset, directory, quiet, deadline) {
  runReleaseTool('curl', [
    '--disable', '--fail', '--silent', '--show-error', '--location',
    '--proto', '=https', '--proto-redir', '=https', '--max-time', '120',
    '--max-filesize', '200000000', '--output', asset, url,
  ], directory, `Download ${asset}`, quiet, deadline);
}
