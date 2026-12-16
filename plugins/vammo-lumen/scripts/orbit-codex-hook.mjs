import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { managedOrbit } from './managed-orbit.mjs';

function run(kind) {
  const start = kind === 'session-start';
  if (!start && (kind !== 'post-tool-use' || !process.env.ORBIT_URL)) return;
  const executable = managedOrbit(start);
  if (!executable || !process.env.ORBIT_URL) return;
  const result = spawnSync(executable, ['hook', kind], {
    input: readFileSync(0),
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'ignore'],
    timeout: start ? 16_000 : 3_000,
    killSignal: 'SIGKILL',
    maxBuffer: 9 * 1024 * 1024,
  });
  if (result.error || result.status !== 0) {
    throw new Error('Orbit could not load context. Run the installed CLI directly for details.');
  }
  if (result.stdout) console.log(JSON.stringify(JSON.parse(result.stdout)));
}

try {
  run(process.argv[2]);
} catch (error) {
  console.log(JSON.stringify({ systemMessage: error.message }));
}
