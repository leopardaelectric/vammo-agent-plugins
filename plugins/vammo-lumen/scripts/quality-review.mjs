#!/usr/bin/env node
// Reads `quality_sample_get`'s answer on stdin, reviews it and prints the `quality_review_record` delivery as JSON.
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { claudeSession, githubDiff, githubIdentity } from './quality-adapters.mjs';
import { fileLedger, reviewRound } from './quality-cycle.mjs';

const defaultPorts = () => ({
  identity: githubIdentity(),
  github: githubDiff(),
  session: claudeSession(),
  ledger: fileLedger(),
});

// A sample holds the Change's docs and its subjects; anything larger is not an answer of Orbit.
export const MAX_ANSWER_BYTES = 4 * 1024 * 1024;

/** Reads the whole of stdin, parses it as the tool's answer and returns the round's result. */
export async function main({ input = process.stdin, ports = defaultPorts() } = {}) {
  let text = '';
  // Decode across chunks: a character split between two chunks must not become U+FFFD.
  input.setEncoding('utf8');
  for await (const chunk of input) {
    text += chunk;
    if (Buffer.byteLength(text) > MAX_ANSWER_BYTES) return { send: false, reason: 'invalid_answer' };
  }
  let answer;
  try {
    answer = JSON.parse(text);
  } catch {
    return { send: false, reason: 'invalid_answer' };
  }
  try {
    return await reviewRound(answer, ports);
  } catch {
    // Never print a stack: it carries local paths.
    return { send: false, reason: 'review_failed' };
  }
}

/** Whether `script` (process.argv[1]) is this file; compared as real paths, since the plugin cache may reach it through symlinks. */
export function isEntry(script) {
  return Boolean(script) && realpathSync(script) === realpathSync(fileURLToPath(import.meta.url));
}

if (isEntry(process.argv[1])) {
  process.stdout.write(`${JSON.stringify(await main())}\n`);
}
