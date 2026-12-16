import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { managedOrbit } from './managed-orbit.mjs';

const editPaths = new Map([
  ['Edit', 'file_path'],
  ['MultiEdit', 'file_path'],
  ['Write', 'file_path'],
  ['NotebookEdit', 'notebook_path'],
]);

const isPath = value => typeof value === 'string' && value.length > 0 && !value.includes('\0');

function warn(message) {
  // A system message surfaces the failure without a blocking hook exit code.
  console.log(JSON.stringify({ systemMessage: message }));
}

function run() {
  let payload;
  try {
    const input = readFileSync(0, 'utf8');
    // Claude Code's initialization-only startup can invoke the hook without a payload.
    payload = process.argv[2] === 'session-start' && input.length === 0
      ? { hook_event_name: 'SessionStart' }
      : JSON.parse(input);
  } catch {
    return warn('Orbit hook could not read the Claude Code event.');
  }

  const event = payload?.hook_event_name;
  const start = event === 'SessionStart';
  const pathKey = event === 'PostToolUse' && editPaths.get(payload.tool_name);
  if (!start && (!pathKey || !process.env.ORBIT_URL)) return;

  let executable;
  try {
    executable = managedOrbit(start) ?? 'orbit';
  } catch (error) {
    return warn(error.message);
  }
  if (!process.env.ORBIT_URL) return;

  const command = start ? 'start' : 'edit';
  const cwd = payload.cwd;
  if (!isPath(cwd) || !isAbsolute(cwd)) {
    return warn(`Orbit ${command} skipped: Claude Code did not provide an absolute cwd.`);
  }
  const path = payload.tool_input?.[pathKey];
  if (!start && !isPath(path)) {
    return warn('Orbit edit skipped: Claude Code did not provide a file path.');
  }

  const result = spawnSync(executable, start ? ['start'] : ['edit', path], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    timeout: start ? 16_000 : 3_000,
    killSignal: 'SIGKILL',
    maxBuffer: 9 * 1024 * 1024,
  });

  if (result.error?.code === 'ENOENT') {
    return warn(`Orbit ${command} could not start. Check that orbit is on PATH and the checkout exists.`);
  }
  if (result.error?.code === 'ETIMEDOUT') {
    return warn(`Orbit ${command} timed out.`);
  }
  if (result.error || result.status !== 0) {
    const cause = result.error?.code ?? result.signal ?? `exit ${result.status}`;
    return warn(`Orbit ${command} failed (${cause}). Run orbit ${command} directly for details.`);
  }

  let context;
  try {
    context = JSON.parse(result.stdout);
  } catch {
    return warn(`Orbit ${command} returned invalid JSON.`);
  }
  if (!context || typeof context !== 'object' || Array.isArray(context)) {
    return warn(`Orbit ${command} returned an unexpected response.`);
  }
  console.log(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: event,
      additionalContext: `Orbit ${command} context:\n${JSON.stringify(context)}`,
    },
  }));
}

run();
