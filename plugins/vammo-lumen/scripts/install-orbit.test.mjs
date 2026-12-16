import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { arch, platform, tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('install-orbit.mjs', import.meta.url));
const tag = 'orbit-v0.0.0';
const artifact = ['orbit', platform(), { x64: 'amd64', arm64: 'arm64' }[arch()]].join('-');
const binary = 'orbit fixture binary\n';
const digest = createHash('sha256').update(binary).digest('hex');
const repository = 'https://github.com/leopardaelectric/lumen-orbit';
const identity = repository + '/.github/workflows/cli-release.yml@refs/tags/' + tag;
const bundle = 'SHA256SUMS.sigstore.json';
const release = repository + '/releases/download/' + tag + '/';
const supported = /^(darwin|linux)-(x64|arm64)$/.test(platform() + '-' + arch());

// PATH contains only these fixture commands and Node. Neither curl nor cosign accesses the network.
function fixture(t, overrides = {}) {
  const root = mkdtempSync(join(tmpdir(), 'orbit install '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const tools = join(root, 'tools');
  const destination = join(root, 'install destination');
  const trace = join(root, 'trace.jsonl');
  mkdirSync(tools);
  mkdirSync(destination);
  symlinkSync(process.execPath, join(tools, 'node'));
  writeFileSync(join(destination, 'orbit'), 'existing binary');

  writeFileSync(join(tools, 'curl'), [
    '#!/usr/bin/env node',
    'const fs = require("node:fs");',
    'const args = process.argv.slice(2);',
    'fs.appendFileSync(process.env.TRACE, JSON.stringify(["curl", ...args]) + "\\n");',
    'const name = args.at(-1).slice(' + release.length + ');',
    'const assets = ' + JSON.stringify({
      SHA256SUMS: digest + '  ' + artifact + '\n',
      [bundle]: 'trusted signature fixture',
      [artifact]: binary,
      ...overrides,
    }) + ';',
    'if (!args.at(-1).startsWith(' + JSON.stringify(release) + ') || !Object.hasOwn(assets, name)) process.exit(22);',
    'fs.writeFileSync(args[args.indexOf("--output") + 1], assets[name]);',
  ].join('\n'), { mode: 0o755 });

  const verification = [
    'verify-blob', '--bundle', bundle,
    '--certificate-oidc-issuer', 'https://token.actions.githubusercontent.com',
    '--certificate-identity', identity, 'SHA256SUMS',
  ];
  writeFileSync(join(tools, 'cosign'), [
    '#!/usr/bin/env node',
    'const fs = require("node:fs");',
    'const args = process.argv.slice(2);',
    'fs.appendFileSync(process.env.TRACE, JSON.stringify(["cosign", ...args]) + "\\n");',
    'if (JSON.stringify(args) !== ' + JSON.stringify(JSON.stringify(verification)) + ') process.exit(1);',
    'if (fs.readFileSync(args[2], "utf8") !== "trusted signature fixture") process.exit(1);',
  ].join('\n'), { mode: 0o755 });
  return { tools, destination, trace, verification };
}

function invoke(f, args = [tag, f.destination]) {
  const result = spawnSync(process.execPath, [script, ...args], {
    env: { PATH: f.tools, TRACE: f.trace },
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
  assert.deepEqual(commands.map(args => args[0]), ['curl', 'curl', 'curl', 'cosign']);
  assert.deepEqual(commands.slice(0, 3).map(args => args.at(-1)),
    [release + 'SHA256SUMS', release + bundle, release + artifact]);
  assert.deepEqual(commands.at(-1), ['cosign', ...f.verification]);
  const installed = join(f.destination, 'orbit');
  assert.equal(readFileSync(installed, 'utf8'), binary);
  assert.equal(statSync(installed).mode & 0o777, 0o755);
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
