import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { arch, platform, tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const source = fileURLToPath(new URL('..', import.meta.url));
const first = 'orbit-v0.0.1';
const second = 'orbit-v0.0.2';
const file = `orbit-${platform()}-${{ x64: 'amd64', arm64: 'arm64' }[arch()]}`;
const verifierAsset = file.replace(/^orbit-/, 'cosign-');
const supported = /^(darwin|linux)-(x64|arm64)$/.test(`${platform()}-${arch()}`);
const fakeOrbit = tag => `#!/usr/bin/env node\nconsole.log(JSON.stringify({fixtureRelease: '${tag}'}));\n`;

function fixture(t) {
  const base = mkdtempSync(join(tmpdir(), 'managed orbit '));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const plugin = join(base, 'plugin');
  const fixtureHome = join(base, 'home');
  const tools = join(base, 'tools');
  const assets = join(base, 'assets');
  const trace = join(base, 'trace');
  const verifierFixture = join(assets, verifierAsset);
  mkdirSync(tools);
  mkdirSync(fixtureHome);
  mkdirSync(assets);
  cpSync(source, plugin, { recursive: true });
  symlinkSync(process.execPath, join(tools, 'node'));
  for (const tag of [first, second]) {
    const dir = join(assets, tag);
    mkdirSync(dir);
    const binary = fakeOrbit(tag);
    const digest = createHash('sha256').update(binary).digest('hex');
    writeFileSync(join(dir, file), binary);
    writeFileSync(join(dir, 'SHA256SUMS'), digest + '  ' + file + '\n');
    writeFileSync(join(dir, 'SHA256SUMS.sigstore.json'), JSON.stringify({ tag }));
  }
  writeFileSync(join(tools, 'curl'), `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
const fields = new URL(args.at(-1)).pathname.split('/');
const [tag, asset] = fields.slice(-2);
const owner = fields[1];
if (owner !== 'sigstore') process.exit(22);
fs.appendFileSync(process.env.TRACE, JSON.stringify({ tool: 'verifier', tag, asset }) + '\\n');
if (process.env.MODE === 'verifier-digest') fs.writeFileSync(asset, 'tampered verifier');
else fs.copyFileSync(path.join(process.env.ASSETS, asset), asset);
`, { mode: 0o755 });
  writeFileSync(join(tools, 'gh'), `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const [release, download, tag, repoFlag, repo, ...patterns] = process.argv.slice(2);
if (release !== 'release' || download !== 'download' ||
    repoFlag !== '--repo' || repo !== 'github.com/leopardaelectric/lumen-orbit') process.exit(1);
const files = patterns.filter((_, index) => index % 2 === 1);
fs.appendFileSync(process.env.TRACE, JSON.stringify({ tool: 'gh', tag, files }) + '\\n');
if (process.env.MODE === 'denied') process.exit(1);
for (const asset of files) {
  if (process.env.MODE === 'interrupted' && asset.startsWith('orbit-')) {
    fs.writeFileSync(asset, 'partial download');
    process.exit(18);
  }
  if (process.env.MODE === 'checksum' && asset.startsWith('orbit-')) {
    fs.writeFileSync(asset, 'bad binary');
  } else if (process.env.MODE === 'wrong-tag' && asset === 'SHA256SUMS.sigstore.json') {
    fs.writeFileSync(asset, JSON.stringify({ tag: 'orbit-v0.0.1' }));
  } else {
    fs.copyFileSync(path.join(process.env.ASSETS, tag, asset), asset);
  }
}
`, { mode: 0o755 });
  writeFileSync(verifierFixture, `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
const { tag } = JSON.parse(fs.readFileSync('SHA256SUMS.sigstore.json', 'utf8'));
fs.appendFileSync(process.env.TRACE, JSON.stringify({ tool: 'cosign', args }) + '\\n');
if (process.env.MODE === 'signature' || !args.includes('https://token.actions.githubusercontent.com') ||
    !args.includes('https://github.com/leopardaelectric/lumen-orbit/.github/workflows/cli-release.yml@refs/tags/' + tag)) {
  process.exit(1);
}
`, { mode: 0o755 });

  const hooks = {
    claude: JSON.parse(readFileSync(join(plugin, 'hooks', 'hooks.json'))).hooks,
    codex: JSON.parse(readFileSync(join(plugin, 'hooks', 'codex.json'))).hooks,
  };
  const verifierDigest = createHash('sha256').update(readFileSync(verifierFixture)).digest('hex');
  writeFileSync(join(plugin, 'scripts', 'cosign-release.json'), JSON.stringify({
    version: 'v3.0.2', sha256: { [verifierAsset]: verifierDigest },
  }));
  return {
    verifierFixture,
    verifierOnPath: join(tools, 'cosign'),
    pin: tag => writeFileSync(join(plugin, 'scripts', 'orbit-release.json'), JSON.stringify({ tag })),
    cached: tag => join(fixtureHome, '.local', 'share', 'vammo-lumen', 'orbit', `${platform()}-${arch()}`, tag, 'orbit'),
    calls: () => existsSync(trace) ? readFileSync(trace, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : [],
    independent: join(tools, 'orbit'),
    async startup(agent, mode = '', event = JSON.stringify({ hook_event_name: 'SessionStart', cwd: base })) {
      const [{ hooks: [{ command }] }] = hooks[agent].SessionStart;
      const input = join(base, 'event.json');
      writeFileSync(input, event);
      const result = await exec('/bin/sh', ['-c', `${command} < "$ORBIT_EVENT"`], {
        timeout: 15_000,
        env: {
          HOME: fixtureHome,
          PATH: tools,
          MODE: mode,
          ORBIT_URL: mode === 'configured' ? 'https://orbit.invalid' : '',
          ASSETS: assets,
          TRACE: trace,
          ORBIT_EVENT: input,
          CLAUDE_PLUGIN_ROOT: plugin,
          PLUGIN_ROOT: plugin,
        },
      });
      assert.equal(result.stderr, '');
      return result.stdout ? JSON.parse(result.stdout) : undefined;
    },
  };
}

test('both clients reject missing and invalid pins without downloading or using Orbit on PATH', { skip: !supported }, async t => {
  const f = fixture(t);
  writeFileSync(f.independent, `#!/usr/bin/env node
require('node:fs').appendFileSync(process.env.TRACE, JSON.stringify({ tool: 'orbit' }) + '\\n');
`, { mode: 0o755 });
  for (const tag of [undefined, null, 'latest']) {
    f.pin(tag);
    for (const agent of ['claude', 'codex']) {
      const warning = await f.startup(agent, 'configured');
      assert.deepEqual(Object.keys(warning), ['systemMessage']);
      assert.deepEqual(f.calls(), []);
    }
  }
});

test('trusted startup installs the same pin in both clients without the CLI or login and upgrades on a changed pin', { skip: !supported }, async t => {
  const f = fixture(t);
  assert.equal(existsSync(f.independent), false);
  assert.equal(existsSync(f.verifierOnPath), false);

  f.pin(first);
  assert.equal(await f.startup('codex'), undefined);
  assert.equal(readFileSync(f.cached(first), 'utf8'), fakeOrbit(first));
  assert.equal(f.calls().filter(x => x.tool === 'gh').length, 1);
  assert.equal(await f.startup('claude'), undefined);
  assert.equal(f.calls().filter(x => x.tool === 'gh').length, 1);

  writeFileSync(f.independent, 'independent installation');
  f.pin(second);
  assert.equal(await f.startup('claude'), undefined);
  assert.equal(readFileSync(f.cached(second), 'utf8'), fakeOrbit(second));
  assert.equal(readFileSync(f.cached(first), 'utf8'), fakeOrbit(first));
  assert.equal(readFileSync(f.independent, 'utf8'), 'independent installation');
  assert.equal(f.calls().filter(x => x.tool === 'gh').length, 2);
  assert.equal(f.calls().filter(x => x.tool === 'verifier').length, 1);
});

test('Claude Code initialization without event input prepares the pinned CLI', { skip: !supported }, async t => {
  const f = fixture(t);
  f.pin(first);
  assert.equal(await f.startup('claude', '', ''), undefined);
  assert.equal(readFileSync(f.cached(first), 'utf8'), fakeOrbit(first));
});

test('concurrent Claude and Codex starts only expose a complete verified installation', { skip: !supported }, async t => {
  const f = fixture(t);
  f.pin(first);
  assert.deepEqual(await Promise.all([f.startup('claude'), f.startup('codex')]), [undefined, undefined]);
  assert.equal(readFileSync(f.cached(first), 'utf8'), fakeOrbit(first));
  const prior = f.calls().length;
  assert.equal(await f.startup('claude'), undefined);
  assert.equal(f.calls().length, prior);
});

test('signature, digest and interrupted-download failures preserve the previous pin and allow a clean retry', { skip: !supported }, async t => {
  const f = fixture(t);
  f.pin(first);
  await f.startup('claude');
  f.pin(second);
  for (const mode of ['denied', 'interrupted', 'signature', 'wrong-tag', 'checksum']) {
    const warning = await f.startup('codex', mode);
    assert.deepEqual(Object.keys(warning), ['systemMessage']);
    assert.equal(existsSync(f.cached(second)), false);
    assert.equal(readFileSync(f.cached(first), 'utf8'), fakeOrbit(first));
  }
  assert.equal(await f.startup('codex'), undefined);
  assert.equal(readFileSync(f.cached(second), 'utf8'), fakeOrbit(second));
});

test('fails closed when the configured signature verifier is unavailable', { skip: !supported }, async t => {
  const f = fixture(t);
  f.pin(first);
  rmSync(f.verifierFixture);
  const warning = await f.startup('claude');
  assert.deepEqual(Object.keys(warning), ['systemMessage']);
  assert.equal(existsSync(f.cached(first)), false);
});

test('refuses a tampered verifier before downloading any Orbit artifact', { skip: !supported }, async t => {
  const f = fixture(t);
  f.pin(first);
  const warning = await f.startup('codex', 'verifier-digest');
  assert.deepEqual(Object.keys(warning), ['systemMessage']);
  assert.deepEqual(f.calls().map(call => call.tool), ['verifier']);
  assert.equal(existsSync(f.cached(first)), false);
});

test('pins the verifier on all four supported platform and architecture pairs', () => {
  const { version, sha256 } = JSON.parse(readFileSync(join(source, 'scripts', 'cosign-release.json'), 'utf8'));
  assert.match(version, /^v\d+\.\d+\.\d+$/);
  assert.deepEqual(Object.keys(sha256).sort(), [
    'cosign-darwin-amd64',
    'cosign-darwin-arm64',
    'cosign-linux-amd64',
    'cosign-linux-arm64',
  ]);
  assert.equal(new Set(Object.values(sha256)).size, 4);
  for (const digest of Object.values(sha256)) assert.match(digest, /^[0-9a-f]{64}$/);
});
