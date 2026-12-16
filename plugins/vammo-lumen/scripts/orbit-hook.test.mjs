import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { arch, platform, tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const plugin = fileURLToPath(new URL('..', import.meta.url));
const { hooks } = JSON.parse(readFileSync(join(plugin, 'hooks', 'hooks.json'), 'utf8'));
const { tag } = JSON.parse(readFileSync(join(plugin, 'scripts', 'orbit-release.json'), 'utf8'));
const response = { level: 'high', levelUp: true, knowledge: [{ id: 'fixture' }] };

function fixture(t) {
  const checkout = realpathSync(mkdtempSync(join(tmpdir(), 'orbit checkout ')));
  t.after(() => rmSync(checkout, { recursive: true, force: true }));
  mkdirSync(join(checkout, 'node-bin'));
  symlinkSync(process.execPath, join(checkout, 'node-bin', 'node'));
  const cached = join(checkout, '.local', 'share', 'vammo-lumen', 'orbit', `${platform()}-${arch()}`, tag);
  mkdirSync(cached, { recursive: true });
  const executable = [
    '#!/usr/bin/env node',
    'if (process.env.ORBIT_FIXTURE === "timeout") setInterval(() => {}, 1000);',
    'else if (process.env.ORBIT_FIXTURE === "failure") {',
    '  console.error("orbit: service request failed (HTTP 503)");',
    '  console.log(JSON.stringify({ level: "low" }));',
    '  process.exitCode = 1;',
    '} else if (process.env.ORBIT_FIXTURE === "invalid") console.log("invalid response");',
    'else console.log(JSON.stringify({ cwd: process.cwd(), args: process.argv.slice(2), ...'
      + JSON.stringify(response) + ' }));',
  ].join('\n');
  writeFileSync(join(cached, 'orbit'), executable, { mode: 0o755 });
  writeFileSync(join(cached, 'sha256'), createHash('sha256').update(executable).digest('hex'));
  return checkout;
}

function invoke(checkout, payload, mode = '', hasOrbit = true, orbitUrl = 'http://127.0.0.1') {
  const [{ hooks: [hook] }] = hooks[payload.hook_event_name ?? 'SessionStart'];
  const nodeBin = join(checkout, 'node-bin');
  const result = spawnSync('/bin/sh', ['-c', hook.command], {
    input: typeof payload === 'string' ? payload : JSON.stringify(payload),
    encoding: 'utf8',
    env: {
      CLAUDE_PLUGIN_ROOT: plugin, HOME: hasOrbit ? checkout : join(checkout, 'empty-home'),
      PATH: nodeBin, ORBIT_FIXTURE: mode, ORBIT_URL: orbitUrl,
    },
    timeout: 6_000,
  });
  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  return result.stdout ? JSON.parse(result.stdout) : undefined;
}

function context(result, event, command) {
  assert.deepEqual(Object.keys(result), ['hookSpecificOutput']);
  assert.equal(result.hookSpecificOutput.hookEventName, event);
  const prefix = 'Orbit ' + command + ' context:\n';
  assert.ok(result.hookSpecificOutput.additionalContext.startsWith(prefix));
  return JSON.parse(result.hookSpecificOutput.additionalContext.slice(prefix.length));
}

test('SessionStart runs orbit start in the payload cwd and provides Claude context', t => {
  const checkout = fixture(t);
  const event = 'SessionStart';
  const matcher = new RegExp('^(?:' + hooks[event][0].matcher + ')$');
  for (const source of ['startup', 'resume', 'clear']) assert.match(source, matcher);
  assert.doesNotMatch('compact', matcher);
  const result = invoke(checkout, { hook_event_name: event, cwd: checkout });
  assert.deepEqual(context(result, event, 'start'), { cwd: checkout, args: ['start'], ...response });
  assert.equal(invoke(checkout, { hook_event_name: event, cwd: checkout }, 'failure', true, ''), undefined);
});

test('PostToolUse delivers Orbit path context for Claude file and notebook edits', t => {
  const checkout = fixture(t);
  const event = 'PostToolUse';
  const path = join(checkout, 'work $(false) [a].ts');
  const matcher = new RegExp('^(?:' + hooks[event][0].matcher + ')$');
  for (const tool of ['Edit', 'MultiEdit', 'Write', 'NotebookEdit']) {
    assert.match(tool, matcher);
    const key = tool === 'NotebookEdit' ? 'notebook_path' : 'file_path';
    const result = invoke(checkout, {
      hook_event_name: event, cwd: checkout, tool_name: tool,
      tool_input: { [key]: path }, tool_response: { filePath: 'unrelated.ts' },
    });
    assert.deepEqual(context(result, event, 'edit'), { cwd: checkout, args: ['edit', path], ...response });
  }
  for (const tool of ['Read', 'Bash']) {
    assert.doesNotMatch(tool, matcher);
    assert.equal(invoke(checkout, { hook_event_name: event, cwd: checkout, tool_name: tool }), undefined);
  }
});

test('hook errors report the cause without injecting fake context or blocking Claude', t => {
  const checkout = fixture(t);
  const edit = {
    hook_event_name: 'PostToolUse', tool_name: 'Write', cwd: checkout,
    tool_input: { file_path: 'src/main.ts' },
  };
  const start = { hook_event_name: 'SessionStart', cwd: checkout };
  const cases = [
    [edit, 'failure', true, /Orbit edit.*exit 1/],
    [edit, 'invalid', true, /Orbit edit.*invalid JSON/],
    [edit, 'timeout', true, /Orbit edit.*timed out/],
    [start, '', false, /Download cosign-/],
    [{ ...start, cwd: 'relative' }, '', true, /Orbit start.*cwd/],
    [{ ...edit, tool_input: {} }, '', true, /Orbit edit.*file path/],
    ['{', '', true, /Orbit hook.*Claude Code event/],
  ];
  for (const [payload, mode, hasOrbit, message] of cases) {
    const result = invoke(checkout, payload, mode, hasOrbit);
    assert.deepEqual(Object.keys(result), ['systemMessage']);
    assert.match(result.systemMessage, message);
    assert.doesNotMatch(result.systemMessage, /HTTP 503/);
  }
});
