// Real ports for reviewSample: the diff from GitHub through the developer's gh login, the account
// from the same login, and a clean Claude Code session of the developer's own account. Each one
// takes the process runner as a parameter, so the tests run them against doubles: no network,
// no GitHub and no model.
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { repo as repoCheck, sha as shaCheck } from './quality-contract.mjs';

const MAX_OUTPUT = 64 * 1024 * 1024;

export const run = (command, args, options = {}) =>
  spawnSync(command, args, {
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'ignore'],
    killSignal: 'SIGKILL',
    maxBuffer: MAX_OUTPUT,
    ...options,
  });

const ok = result => !result.error && result.status === 0 && typeof result.stdout === 'string';

/** The diff of exactly base...head, as GitHub serves it. A diff too large to serve is an error. */
export function githubDiff({ exec = run } = {}) {
  return {
    async diff({ repo, base, head }) {
      if (repoCheck(repo, 'repo').length + shaCheck(base, 'base').length + shaCheck(head, 'head').length > 0) {
        throw new Error('Invalid diff range.');
      }
      const result = exec(
        'gh',
        ['api', '-H', 'Accept: application/vnd.github.diff', `repos/${repo}/compare/${base}...${head}`],
        { timeout: 60_000 }
      );
      if (!ok(result)) throw new Error('GitHub did not return the diff.');
      return { repo, base, head, diff: result.stdout, truncated: false };
    },
  };
}

/** The GitHub login of the developer running the session. Anything unexpected is uncertain. */
export function githubIdentity({ exec = run } = {}) {
  return {
    async whoami() {
      const result = exec('gh', ['api', 'user', '--jq', '.login'], { timeout: 20_000 });
      const account = ok(result) ? result.stdout.trim() : '';
      return /^[A-Za-z0-9-]{1,39}$/.test(account) ? { account, verified: true } : { account: null, verified: false };
    },
  };
}

/**
 * The flags that isolate the review. `--safe-mode` turns off every customization of the
 * developer: CLAUDE.md and auto-memory, skills, installed plugins and their hooks (vammo-lumen's
 * own included), MCP servers, custom commands and agents and output styles, while keeping the
 * developer's own login. `--bare` would do the same but cannot use an OAuth login. Admin-managed
 * policy and the hooks of organization-managed plugins still apply: they are the company's, not
 * the author's.
 */
export const ISOLATION = [
  '--safe-mode',
  '--disable-slash-commands',
  '--no-session-persistence',
  '--strict-mcp-config',
];

/**
 * A clean session: a new Claude Code process of the developer's account, with a new session id,
 * no session saved to resume, none of the developer's customizations (see ISOLATION), no built-in
 * tools, no MCP servers, and an empty working directory, so it inherits neither the author's
 * conversation, memory or hooks nor the checkout. A Claude Code that does not offer every
 * isolation flag gives a session that is not clean, and the cycle refuses it.
 */
export function claudeSession({ exec = run, workdir = () => mkdtempSync(join(tmpdir(), 'vammo-review-')) } = {}) {
  return {
    async open({ model }) {
      // Orbit's sample names the model family `claude`, which the CLI does not accept as a model.
      const cliModel = model === 'claude' ? 'opus' : model;
      if (!ok(exec('claude', ['--version'], { timeout: 20_000 }))) throw new Error('Claude Code is not available.');
      const help = exec('claude', ['--help'], { timeout: 20_000 });
      const offered = ok(help) ? help.stdout : '';
      const clean = ISOLATION.every(flag => new RegExp(`(^|\\s)${flag}(\\s|$)`, 'm').test(offered));
      const id = randomUUID();
      return {
        id,
        clean,
        async review({ prompt }) {
          if (!clean) throw new Error('This Claude Code cannot open an isolated session.');
          const cwd = workdir();
          try {
            const result = exec(
              'claude',
              ['-p', '--output-format', 'json', ...ISOLATION, '--session-id', id,
                '--model', cliModel, '--tools', ''],
              { cwd, input: prompt, timeout: 900_000 }
            );
            if (!ok(result)) throw new Error('The review session failed.');
            const reply = JSON.parse(result.stdout);
            if (reply.is_error || reply.session_id !== id) throw new Error('The review session answered for another session.');
            let findings = null;
            try {
              findings = JSON.parse(reply.result).findings;
            } catch {
              // An answer that is not the expected JSON makes the round inconclusive.
            }
            const u = reply.usage ?? {};
            const input = [u.input_tokens, u.cache_creation_input_tokens, u.cache_read_input_tokens]
              .filter(Number.isInteger)
              .reduce((a, b) => a + b, 0);
            return {
              findings,
              usage: Number.isInteger(u.input_tokens) && Number.isInteger(u.output_tokens)
                ? { inputTokens: input, outputTokens: u.output_tokens }
                : null,
            };
          } finally {
            rmSync(cwd, { recursive: true, force: true });
          }
        },
      };
    },
  };
}
