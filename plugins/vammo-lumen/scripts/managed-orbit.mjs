import { lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { arch, homedir, platform } from 'node:os';
import { join } from 'node:path';
import { installOrbit, releaseTag } from './install-orbit.mjs';
import { sha256File } from './orbit-download.mjs';

function verifiedBinary(directory) {
  const binary = join(directory, 'orbit');
  let info;
  let digest;
  try {
    info = lstatSync(binary);
    digest = readFileSync(join(directory, 'sha256'), 'utf8').trim();
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  if (!info.isFile() || (info.mode & 0o100) === 0) return null;
  const actual = sha256File(binary);
  return actual === digest ? binary : null;
}

export function managedOrbit(allowInstall) {
  const { tag } = JSON.parse(readFileSync(new URL('./orbit-release.json', import.meta.url), 'utf8'));
  if (tag === null) return null;
  if (typeof tag !== 'string' || !releaseTag.test(tag)) {
    throw new Error('The plugin does not contain a valid Orbit release pin.');
  }
  const root = join(homedir(), '.local', 'share', 'vammo-lumen', 'orbit', `${platform()}-${arch()}`);
  const directory = join(root, tag);
  const cached = verifiedBinary(directory);
  if (cached) return cached;
  if (!allowInstall) throw new Error('Open a new session to prepare the pinned Orbit CLI.');

  mkdirSync(root, { recursive: true, mode: 0o700 });
  const staging = mkdtempSync(join(root, '.orbit-'));
  try {
    const { digest } = installOrbit(tag, staging, { quiet: true, timeout: 120_000 });
    writeFileSync(join(staging, 'sha256'), digest + '\n', { mode: 0o600 });
    try {
      // Publish the executable and its verification receipt together. A concurrent
      // startup can win, but cannot expose an incomplete installation.
      renameSync(staging, directory);
    } catch (error) {
      if (!['EEXIST', 'ENOTEMPTY'].includes(error.code)) throw error;
      const concurrent = verifiedBinary(directory);
      if (concurrent) return concurrent;
      throw new Error('The cached Orbit CLI failed verification. Its files were preserved.');
    }
    return join(directory, 'orbit');
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}
