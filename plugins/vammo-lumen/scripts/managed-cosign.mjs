import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { download, sha256File } from './orbit-download.mjs';

export function managedCosign(os, cpu, quiet, deadline) {
  const { version, sha256 } = JSON.parse(
    readFileSync(new URL('./cosign-release.json', import.meta.url), 'utf8'),
  );
  const asset = `cosign-${os}-${cpu}`;
  const expected = sha256?.[asset];
  if (!/^v\d+\.\d+\.\d+$/.test(version ?? '') || !/^[a-f0-9]{64}$/.test(expected ?? '')) {
    throw new Error('This platform has no trusted Cosign release pin.');
  }
  const directory = join(homedir(), '.local', 'share', 'vammo-lumen', 'cosign', version);
  const executable = join(directory, asset);
  try {
    const info = lstatSync(executable);
    if (info.isFile() && (info.mode & 0o100) !== 0 && sha256File(executable) === expected) {
      return executable;
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const staging = mkdtempSync(join(directory, '.cosign-'));
  try {
    const url = `https://github.com/sigstore/cosign/releases/download/${version}/${asset}`;
    download(url, asset, staging, quiet, deadline);
    const candidate = join(staging, asset);
    if (sha256File(candidate) !== expected) throw new Error('Cosign verifier checksum mismatch.');
    chmodSync(candidate, 0o700);
    renameSync(candidate, executable);
    return executable;
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}
