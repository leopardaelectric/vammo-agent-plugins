import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { arch, platform, tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const scripts = fileURLToPath(new URL('.', import.meta.url));
const verifierAsset = ['cosign', platform(), { x64: 'amd64', arm64: 'arm64' }[arch()]].join('-');
const verifierUrl = 'https://github.com/sigstore/cosign/releases/download/v3.0.2/' + verifierAsset;
const tag = 'orbit-v0.0.0';
const artifact = ['orbit', platform(), { x64: 'amd64', arm64: 'arm64' }[arch()]].join('-');
const binary = 'orbit fixture binary\n';
const digest = createHash('sha256').update(binary).digest('hex');
const repository = 'https://github.com/leopardaelectric/lumen-orbit';
const identity = repository + '/.github/workflows/cli-release.yml@refs/tags/' + tag;
const bundle = 'SHA256SUMS.sigstore.json';
const downloadArgs = [
  'release', 'download', tag, '--repo', 'github.com/leopardaelectric/lumen-orbit',
  '--pattern', 'SHA256SUMS', '--pattern', bundle, '--pattern', artifact,
];
const supported = /^(darwin|linux)-(x64|arm64)$/.test(platform() + '-' + arch());

// PATH contains only fixture commands and Node. Downloads and verification run offline.
function fixture(t, overrides = {}) {
  const root = mkdtempSync(join(tmpdir(), 'orbit install '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const tools = join(root, 'tools');
  const destination = join(root, 'install destination');
  const trace = join(root, 'trace.jsonl');
  const copied = join(root, 'scripts');
  const fixtureHome = join(root, 'home');
  const fakeVerifier = join(root, 'verifier-asset');
  cpSync(scripts, copied, { recursive: true });
  mkdirSync(fixtureHome);
  mkdirSync(tools);
  mkdirSync(destination);
  symlinkSync(process.execPath, join(tools, 'node'));
  writeFileSync(join(destination, 'orbit'), 'existing binary');

  writeFileSync(join(tools, 'curl'), [
    '#!/usr/bin/env node',
    'const fs = require("node:fs");',
    'const args = process.argv.slice(2);',
    'if (args.at(-1) !== ' + JSON.stringify(verifierUrl) + ') process.exit(22);',
    'fs.copyFileSync(process.env.VERIFIER_ASSET, args[args.indexOf("--output") + 1]);',
  ].join('\n'), { mode: 0o755 });
  writeFileSync(join(tools, 'gh'), [
    '#!/usr/bin/env node',
    'const fs = require("node:fs");',
    'const args = process.argv.slice(2);',
    'fs.appendFileSync(process.env.TRACE, JSON.stringify(["gh", ...args]) + "\\n");',
    'if (JSON.stringify(args) !== ' + JSON.stringify(JSON.stringify(downloadArgs)) + ') process.exit(1);',
    'const assets = ' + JSON.stringify({
      SHA256SUMS: digest + '  ' + artifact + '\n',
      [bundle]: 'trusted signature fixture',
      [artifact]: binary,
      ...overrides,
    }) + ';',
    'for (const [name, contents] of Object.entries(assets)) fs.writeFileSync(name, contents);',
  ].join('\n'), { mode: 0o755 });

  const verification = [
    'verify-blob', '--bundle', bundle,
    '--certificate-oidc-issuer', 'https://token.actions.githubusercontent.com',
    '--certificate-identity', identity, 'SHA256SUMS',
  ];
  writeFileSync(fakeVerifier, [
    '#!/usr/bin/env node',
    'const fs = require("node:fs");',
    'const args = process.argv.slice(2);',
    'fs.appendFileSync(process.env.TRACE, JSON.stringify(["cosign", ...args]) + "\\n");',
    'if (JSON.stringify(args) !== ' + JSON.stringify(JSON.stringify(verification)) + ') process.exit(1);',
    'if (fs.readFileSync(args[2], "utf8") !== "trusted signature fixture") process.exit(1);',
  ].join('\n'), { mode: 0o755 });
  const verifierDigest = createHash('sha256').update(readFileSync(fakeVerifier)).digest('hex');
  writeFileSync(join(copied, 'cosign-release.json'), JSON.stringify({
    version: 'v3.0.2', sha256: { [verifierAsset]: verifierDigest },
  }));
  return { tools, destination, trace, verification, fixtureHome, fakeVerifier, script: join(copied, 'install-orbit.mjs') };
}

function invoke(f, args = [tag, f.destination]) {
  const result = spawnSync(process.execPath, [f.script, ...args], {
    env: { HOME: f.fixtureHome, PATH: f.tools, TRACE: f.trace, VERIFIER_ASSET: f.fakeVerifier },
    encoding: 'utf8',
    timeout: 6_000,
  });
  assert.equal(result.error, undefined);
  assert.deepEqual(readdirSync(f.destination), ['orbit']);
  return result;
}

test('installer requires a pinned tag before running any tools', t => {
  const f = fixture(t);
  for (const args of [[], ['latest', f.destination], ['orbit-v01.0.0', f.destination], [tag + '/other', f.destination]]) {
    const result = invoke(f, args);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /orbit-vMAJOR\.MINOR\.PATCH/);
  }
  assert.throws(() => readFileSync(f.trace), { code: 'ENOENT' });
});

test('installer verifies the signed manifest and installs the matching binary', { skip: !supported }, t => {
  const f = fixture(t);
  const result = invoke(f);
  assert.equal(result.status, 0, result.stderr);
  const commands = readFileSync(f.trace, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(commands, [
    ['gh', ...downloadArgs],
    ['cosign', ...f.verification],
  ]);
  const installed = join(f.destination, 'orbit');
  assert.equal(readFileSync(installed, 'utf8'), binary);
  assert.equal(statSync(installed).mode & 0o777, 0o755);
});

test('installer preserves the existing CLI when gh is unavailable', { skip: !supported }, t => {
  const f = fixture(t);
  rmSync(join(f.tools, 'gh'));
  assert.equal(invoke(f).status, 1);
  assert.equal(readFileSync(join(f.destination, 'orbit'), 'utf8'), 'existing binary');
  assert.throws(() => readFileSync(f.trace), { code: 'ENOENT' });
});

test('installer keeps the existing binary when signature or artifact verification fails', { skip: !supported }, t => {
  const cases = [
    [{ [bundle]: 'untrusted signature fixture' }, /Verify the signed Orbit checksums/],
    [{ SHA256SUMS: digest + '  orbit-other-platform\n' }, /Expected one signed checksum/],
    [{ SHA256SUMS: (digest + '  ' + artifact + '\n').repeat(2) }, /Expected one signed checksum/],
    [{ [artifact]: 'tampered binary' }, /checksum mismatch/],
  ];
  for (const [overrides, error] of cases) {
    const f = fixture(t, overrides);
    const result = invoke(f);
    assert.equal(result.status, 1);
    assert.match(result.stderr, error);
    assert.equal(readFileSync(join(f.destination, 'orbit'), 'utf8'), 'existing binary');
  }
});
