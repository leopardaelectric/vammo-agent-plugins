import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { arch, homedir, platform } from 'node:os';
import { join, resolve } from 'node:path';

const repository = 'https://github.com/leopardaelectric/lumen-orbit';
const issuer = 'https://token.actions.githubusercontent.com';
const manifest = 'SHA256SUMS';
const bundle = 'SHA256SUMS.sigstore.json';
const releaseTag = /^orbit-v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

function run(command, args, cwd, action) {
  const result = spawnSync(command, args, { cwd, stdio: ['ignore', 'inherit', 'inherit'] });
  if (result.error || result.status !== 0) {
    const cause = result.error?.code ?? result.signal ?? `exit ${result.status}`;
    throw new Error(`${action} failed (${cause}).`);
  }
}

function install([tag, directory = join(homedir(), '.local', 'bin'), ...extra]) {
  if (!releaseTag.test(tag ?? '') || !directory || extra.length) {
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
  try {
    for (const asset of [manifest, bundle, artifact]) {
      run('curl', [
        '--disable', '--fail', '--silent', '--show-error', '--location',
        '--proto', '=https', '--proto-redir', '=https', '--max-time', '120',
        '--output', asset, `${repository}/releases/download/${tag}/${asset}`,
      ], staging, `Download ${asset}`);
    }
    run('cosign', [
      'verify-blob', '--bundle', bundle,
      '--certificate-oidc-issuer', issuer,
      '--certificate-identity', `${repository}/.github/workflows/cli-release.yml@refs/tags/${tag}`,
      manifest,
    ], staging, 'Verify the signed Orbit checksums');

    const checksums = readFileSync(join(staging, manifest), 'utf8').split(/\r?\n/);
    const entries = checksums
      .map(line => /^([a-f\d]{64})[ \t]+\*?([^\s]+)$/i.exec(line))
      .filter(entry => entry?.[2] === artifact);
    if (entries.length !== 1) {
      throw new Error(`Expected one signed checksum for ${artifact}.`);
    }
    const binary = join(staging, artifact);
    const digest = createHash('sha256').update(readFileSync(binary)).digest('hex');
    if (digest !== entries[0][1].toLowerCase()) {
      throw new Error(`Orbit checksum mismatch for ${artifact}.`);
    }
    chmodSync(binary, 0o755);
    renameSync(binary, installed);
    console.log(`Installed Orbit ${tag} at ${installed}.`);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

try {
  install(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
