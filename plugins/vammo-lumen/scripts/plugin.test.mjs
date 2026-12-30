import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { releaseTag } from './install-orbit.mjs';

const plugin = fileURLToPath(new URL('..', import.meta.url));
const self = fileURLToPath(import.meta.url);
const repo = join(plugin, '..', '..');
const readJson = path => JSON.parse(readFileSync(path, 'utf8'));
const files = dir =>
  readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? files(join(dir, entry.name)) : [join(dir, entry.name)]
  );

const manifest = readJson(join(plugin, '.claude-plugin', 'plugin.json'));
const codexManifest = readJson(join(plugin, '.codex-plugin', 'plugin.json'));
const marketplace = readJson(join(repo, '.claude-plugin', 'marketplace.json'));
const servers = readJson(join(plugin, '.mcp.json')).mcpServers;

test('plugin and marketplace versions match', () => {
  assert.equal(manifest.name, 'vammo-lumen');
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
  const entries = marketplace.plugins.filter(p => p.name === manifest.name);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].source, `./plugins/${manifest.name}`);
  assert.equal(entries[0].version, manifest.version);
  assert.equal(codexManifest.name, manifest.name);
  assert.equal(codexManifest.version, manifest.version);
});

test('the distributed plugin pins a CLI release and registers both startup hooks', () => {
  const pin = readJson(join(plugin, 'scripts', 'orbit-release.json'));
  assert.match(pin.tag, releaseTag);
  for (const file of ['hooks/hooks.json', codexManifest.hooks]) {
    const events = readJson(join(plugin, file)).hooks;
    assert.equal(events.SessionStart.length, 1);
    assert.equal(events.PostToolUse.length, 1);
  }
});

test('both MCP servers are https and carry the plugin version header', () => {
  assert.deepEqual(Object.keys(servers).sort(), ['lumen', 'lumen-orbit']);
  for (const [name, server] of Object.entries(servers)) {
    assert.equal(server.type, 'http', name);
    assert.equal(new URL(server.url).protocol, 'https:', name);
    for (const key of ['headers', 'http_headers'])
      assert.deepEqual(server[key], { 'X-Vammo-Plugin': `${manifest.name}@${manifest.version}` }, `${name}.${key}`);
  }
});

test('every skill has name and description frontmatter', () => {
  const skills = files(join(plugin, 'skills')).filter(f => f.endsWith('SKILL.md'));
  assert.ok(skills.length > 0);
  for (const skill of skills) {
    const front = readFileSync(skill, 'utf8').match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
    assert.ok(front, `${skill} has no frontmatter`);
    assert.match(front[1], /^name: \S+\r?$/m, skill);
    assert.match(front[1], /^description: \S.+$/m, skill);
  }
});

test('every relative link in a skill points to a file of the plugin', () => {
  const docs = files(join(plugin, 'skills')).filter(f => f.endsWith('.md'));
  const links = docs.flatMap(doc =>
    [...readFileSync(doc, 'utf8').matchAll(/\]\(([^)\s]+)\)/g)]
      .map(m => m[1].split('#')[0])
      .filter(target => target && !/^[a-z]+:/i.test(target))
      .map(target => [doc, join(dirname(doc), target)])
  );
  assert.ok(links.some(([, target]) => target.endsWith(join('questions', 'SKILL.md'))));
  for (const [doc, target] of links) {
    const where = `${relative(repo, doc)} links to ${relative(repo, target)}`;
    assert.ok(existsSync(target) && statSync(target).isFile(), `${where}, not a file`);
    assert.ok(!relative(plugin, realpathSync(target)).startsWith('..'), `${where}, outside the plugin`);
  }
});

test('every section of the questions skill another skill names is a heading of it', () => {
  const questions = readFileSync(join(plugin, 'skills', 'questions', 'SKILL.md'), 'utf8');
  const headings = new Set([...questions.matchAll(/^## (.+)$/gm)].map(m => m[1].trim()));
  const named = files(join(plugin, 'skills'))
    .filter(f => f.endsWith('SKILL.md'))
    .flatMap(doc =>
      [...readFileSync(doc, 'utf8').matchAll(/questions(?:\]\([^)]*\))? skill(?: says)? \(([^)]+)\)/g)].map(m => [doc, m[1]])
    );
  for (const skill of ['spec', 'quality'])
    assert.ok(
      named.some(([doc, section]) => doc === join(plugin, 'skills', skill, 'SKILL.md') && section === 'Forms, the chat and the language'),
      `${skill} names the forms section`
    );
  for (const [doc, section] of named) assert.ok(headings.has(section), `${relative(repo, doc)} names "${section}"`);
});

const credentialLike = [
  /\blmn_[A-Za-z0-9]{8,}/,
  /\blmo_[A-Za-z0-9]{8,}/,
  /\b(?:ghp|gho|ghs|github_pat)_[A-Za-z0-9_]{16,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /"(?:authorization|x-api-key|bearer_token(?:_env_var)?)"\s*:/i,
  /\bBearer\s+[A-Za-z0-9._~+/-]{16,}/,
];

test('no token or credential-like value in the plugin files, the README or the marketplace', () => {
  const scanned = [
    ...files(plugin).filter(f => f !== self),
    join(repo, 'README.md'),
    join(repo, '.claude-plugin', 'marketplace.json'),
  ];
  for (const file of scanned) {
    const text = readFileSync(file, 'utf8');
    for (const pattern of credentialLike)
      assert.doesNotMatch(text, pattern, `${relative(repo, file)} matches ${pattern}`);
  }
});

test('the credential patterns catch what they are meant to', () => {
  // Built at run time so the file itself holds no credential-shaped value.
  const filler = 'x'.repeat(20);
  const samples = [
    `lmn_${filler}`,
    '"Authorization": "x"',
    `Bearer ${filler}`,
    `AKIA${'X'.repeat(16)}`,
  ];
  for (const sample of samples)
    assert.ok(credentialLike.some(p => p.test(sample)), sample);
});
