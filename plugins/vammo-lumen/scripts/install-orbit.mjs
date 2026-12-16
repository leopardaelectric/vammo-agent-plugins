import { chmodSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { arch, homedir, platform } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { managedCosign } from './managed-cosign.mjs';
import { runReleaseTool, sha256File } from './orbit-download.mjs';

const repository = 'github.com/leopardaelectric/lumen-orbit';
const issuer = 'https://token.actions.githubusercontent.com';
const manifest = 'SHA256SUMS';
const bundle = 'SHA256SUMS.sigstore.json';
export const releaseTag = /^orbit-v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

export function installOrbit(tag, directory, { quiet = false, timeout = 420_000 } = {}) {
  if (!releaseTag.test(tag ?? '') || !directory) {
    throw new Error('Usage: node install-orbit.mjs orbit-vMAJOR.MINOR.PATCH [install-directory]');
  }
  const os = platform();
  const cpu = { x64: 'amd64', arm64: 'arm64' }[arch()];
  if (!['darwin', 'linux'].includes(os) || !cpu) {
    throw new Error('Orbit releases support macOS and Linux on amd64 and arm64.');
  }
  const artifact = `orbit-${os}-${cpu}`;
  const destination = resolve(directory);
  const installed = join(destination, 'orbit');
  mkdirSync(destination, { recursive: true });
  const staging = mkdtempSync(join(destination, '.orbit-'));
  const deadline = Date.now() + timeout;
  try {
    const verifier = managedCosign(os, cpu, quiet, deadline);
    runReleaseTool('gh', [
      'release', 'download', tag, '--repo', repository,
      '--pattern', manifest, '--pattern', bundle, '--pattern', artifact,
    ], staging, `Download Orbit ${tag} using gh with read access to ${repository}`, quiet, deadline);
    runReleaseTool(verifier, [
      'verify-blob', '--bundle', bundle,
      '--certificate-oidc-issuer', issuer,
      '--certificate-identity', `https://${repository}/.github/workflows/cli-release.yml@refs/tags/${tag}`,
      manifest,
    ], staging, 'Verify the signed Orbit checksums', quiet, deadline);

    const checksums = readFileSync(join(staging, manifest), 'utf8').split(/\r?\n/);
    const entries = checksums
      .map(line => /^([a-f\d]{64})[ \t]+\*?([^\s]+)$/i.exec(line))
      .filter(entry => entry?.[2] === artifact);
    if (entries.length !== 1) {
      throw new Error(`Expected one signed checksum for ${artifact}.`);
    }
    const binary = join(staging, artifact);
    const digest = sha256File(binary);
    if (digest !== entries[0][1].toLowerCase()) {
      throw new Error(`Orbit checksum mismatch for ${artifact}.`);
    }
    chmodSync(binary, 0o755);
    renameSync(binary, installed);
    return { installed, digest };
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [tag, directory = join(homedir(), '.local', 'bin'), ...extra] = process.argv.slice(2);
    if (extra.length) {
      throw new Error('Usage: node install-orbit.mjs orbit-vMAJOR.MINOR.PATCH [install-directory]');
    }
    const { installed } = installOrbit(tag, directory);
    console.log(`Installed Orbit ${tag} at ${installed}.`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
