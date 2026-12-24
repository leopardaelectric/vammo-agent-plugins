// Clean-session AI review for the Quality cycle. Orbit selects a Change for AI review and hands
// the plugin a sample; the plugin fetches the diff from GitHub, runs the review in a clean session
// of the developer's own account (never in CI) and returns builder evidence that validates against
// the Quality contract v1, plus a verdict proposal that Orbit recomputes. Every outside system is a
// port (identity, github, session, ledger), so the tests use doubles and never call a model.
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  BLOCKS,
  PERMISSION,
  ROUND_LIMIT,
  SEVERITIES,
  array,
  blockRef,
  checkBuilderEvidence,
  checkReviewDelivery,
  checkVerdict,
  digest,
  int,
  label,
  literal,
  nullable,
  object,
  oneOf,
  positive,
  repo,
  subject,
  uuid,
} from './quality-contract.mjs';

export const TOOL = 'vammo-lumen';
const RUNNER = 'session:developer';
const MAX_EVIDENCE = 20_000;

export const sha256 = text => createHash('sha256').update(text).digest('hex');
/** JSON with sorted keys, so a hash does not depend on key order. */
export const canonical = value =>
  JSON.stringify(value, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]]))
      : v
  );
const digestOf = value => sha256(canonical(value));
/** A conservative estimate made before the call: about four bytes per token. */
export const estimateTokens = text => Math.ceil(Buffer.byteLength(text, 'utf8') / 4);

const toolVersion = JSON.parse(readFileSync(new URL('../.claude-plugin/plugin.json', import.meta.url), 'utf8')).version;

/** The prompt is pinned: its version and the SHA-256 of its template live in quality-prompt.json. */
export function loadPrompt(read = name => readFileSync(new URL(name, import.meta.url), 'utf8')) {
  const pin = JSON.parse(read('quality-prompt.json'));
  const template = read('quality-prompt.md');
  if (label(pin.version, 'version').length > 0 || sha256(template) !== pin.sha256) {
    throw new Error('The review prompt does not match its pin.');
  }
  return { version: pin.version, digest: pin.sha256, template };
}

const text = max => (value, path) =>
  typeof value === 'string' && value.length > 0 && value.length <= max ? [] : [`${path}: invalid`];

/** What Orbit hands the plugin. Strict: a diff, a patch or a `verified` flag is an unknown key. */
const checkSample = object(
  {
    version: literal(1),
    changeId: uuid,
    generation: positive,
    scope: label,
    processVersion: label,
    promptVersion: label,
    model: label,
    step: label,
    block: label,
    author: object({ account: label, session: label }),
    subjects: array(subject, { min: 1, max: 20 }),
    context: array(object({ name: label, digest, content: text(200_000) }), { max: 50 }),
    rounds: object({ used: int(0, ROUND_LIMIT), limit: literal(ROUND_LIMIT) }),
  },
  [s => new Set(s.subjects.map(x => x.repo)).size === s.subjects.length, 'One subject per repo'],
  [s => new Set(s.context.map(x => x.name)).size === s.context.length, 'Duplicate context document']
);

/** What the reviewer answers for each defect. The evidence is prose and stays on this machine. */
const checkRawFinding = object(
  {
    repo,
    severity: oneOf(SEVERITIES),
    criterion: label,
    blocks: oneOf(BLOCKS),
    cause: label,
    evidence: text(MAX_EVIDENCE),
    reproduction: nullable(digest),
    block: nullable(blockRef),
  },
  [
    f => (f.severity === 'blocker') === (f.blocks === 'experiment' || f.blocks === 'certification'),
    'Only a blocker stops the experiment or the certification',
  ]
);

const usageOf = value =>
  value && Number.isInteger(value.inputTokens) && value.inputTokens >= 0
  && Number.isInteger(value.outputTokens) && value.outputTokens >= 0
    ? { inputTokens: value.inputTokens, outputTokens: value.outputTokens }
    : null;

const isLabel = value => label(value, 'value').length === 0;
const rank = severity => SEVERITIES.indexOf(severity);

/**
 * A ledger keeps the rounds, findings and evidence of each Change and scope. `lock(key)` returns a
 * release function, or null while another review of the same key is running: a round is read,
 * counted and recorded under that lock, so two reviews at once cannot both open round 1.
 *
 * The ledger is local to one machine and a person can delete it. It can only add rounds to the
 * count; Orbit's `rounds.used` is the authority of the budget, and Orbit must enforce it.
 */
export function memoryLedger() {
  const states = new Map();
  const held = new Set();
  return {
    read: key => (states.has(key) ? structuredClone(states.get(key)) : null),
    write: (key, state) => states.set(key, structuredClone(state)),
    lock(key) {
      if (held.has(key)) return null;
      held.add(key);
      return () => held.delete(key);
    },
  };
}

const alive = pid => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
};

/** The local record of rounds, findings and evidence, kept across sessions and restarts. */
export function fileLedger(directory = join(homedir(), '.local', 'state', 'vammo-lumen', 'quality')) {
  const path = key => join(directory, `${sha256(key)}.json`);
  return {
    /**
     * An exclusive lock file per key, created with O_EXCL. A lock whose process is gone (a crash
     * or a killed terminal) is removed once; a live one, of this or another process, means busy.
     */
    lock(key) {
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      const file = `${path(key)}.lock`;
      const token = `${process.pid}:${randomUUID()}`;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          writeFileSync(file, token, { flag: 'wx', mode: 0o600 });
          return () => {
            try {
              if (readFileSync(file, 'utf8') === token) unlinkSync(file);
            } catch {
              // Already gone: nothing to release.
            }
          };
        } catch (error) {
          if (error.code !== 'EEXIST') throw error;
        }
        let owner;
        try {
          owner = Number.parseInt(readFileSync(file, 'utf8').split(':')[0], 10);
        } catch (error) {
          if (error.code === 'ENOENT') continue;
          throw error;
        }
        if (Number.isInteger(owner) && owner > 0 && alive(owner)) return null;
        try {
          unlinkSync(file);
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
      }
      return null;
    },
    read(key) {
      try {
        return JSON.parse(readFileSync(path(key), 'utf8'));
      } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
      }
    },
    write(key, state) {
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      const staging = `${path(key)}.${process.pid}.tmp`;
      writeFileSync(staging, JSON.stringify(state), { mode: 0o600 });
      renameSync(staging, path(key));
    },
  };
}

function assertValid(issues, what) {
  if (issues.length > 0) throw new Error(`The plugin built an invalid ${what}: ${issues.join('; ')}`);
}

function verdictOf(sample, result, used, findings, code = 0) {
  const verdict = {
    version: 1,
    changeId: sample.changeId,
    generation: sample.generation,
    subjects: sample.subjects,
    result,
    advance: PERMISSION[result],
    code,
    rounds: { used, limit: ROUND_LIMIT },
    findings: [...findings].sort((a, b) => a.fingerprint.localeCompare(b.fingerprint)),
  };
  assertValid(checkVerdict(verdict), 'verdict');
  return verdict;
}

/**
 * A round that can serve as the base of the next one: it completed and its answer was readable.
 * An interrupted round has no findings and an inconclusive one has an empty list that means
 * "unknown", not "nothing found": neither proves that its range was reviewed.
 */
const comparable = round => Array.isArray(round.findings) && round.status !== 'inconclusive';

/** The findings of the last comparable round: what is still open when a person takes over. */
function residual(state) {
  const last = state.rounds.findLast(comparable);
  return (last?.findings ?? []).map(fingerprint => state.findings[fingerprint].finding);
}

/**
 * Runs one automatic review round for a sample, or says why it cannot. Outcomes:
 * - `refused`: the input is not acceptable (sample, prompt, context, identity); nothing is consumed.
 * - `pending`: something is uncertain or unavailable before the review starts; nothing is consumed.
 * - `reviewed`: a round ran; `verdict.result` is passed, failed or inconclusive.
 * - `escalated`: a person must review (`human_review_required`), with the selection and evidence kept.
 */
export async function reviewSample(sample, ports, { resend = false } = {}) {
  if (checkSample(sample, 'sample').length > 0) return reviewLocked(sample, ports, resend);
  let release;
  try {
    release = ports.ledger.lock(`${sample.changeId}:${sample.scope}`);
  } catch {
    return { status: 'pending', reason: 'ledger_unreadable' };
  }
  // Another review of the same Change and scope is running: nothing is consumed here.
  if (!release) return { status: 'pending', reason: 'review_in_progress' };
  try {
    return await reviewLocked(sample, ports, resend);
  } finally {
    release();
  }
}

async function reviewLocked(sample, ports, resend) {
  const { identity, github, session, ledger, ids = randomUUID, prompt: readPrompt = loadPrompt } = ports;
  const refused = (reason, extra = {}) => ({ status: 'refused', reason, ...extra });
  const pending = reason => ({ status: 'pending', reason });

  const issues = checkSample(sample, 'sample');
  if (issues.length > 0) return refused('invalid_sample', { issues });
  if (sample.context.some(doc => sha256(doc.content) !== doc.digest)) return refused('context_digest_mismatch');

  let prompt;
  try {
    prompt = readPrompt();
  } catch {
    return refused('prompt_unverified');
  }
  if (prompt.version !== sample.promptVersion) return refused('prompt_version_mismatch');

  let who;
  try {
    who = await identity.whoami();
  } catch {
    return pending('identity_uncertain');
  }
  if (who?.verified !== true || !isLabel(who.account)) return pending('identity_uncertain');
  if (who.account !== sample.author.account) return refused('wrong_account');

  const key = `${sample.changeId}:${sample.scope}`;
  let state;
  try {
    state = ledger.read(key);
  } catch {
    return pending('ledger_unreadable');
  }
  // The first selection is kept as it came, whatever happens afterwards.
  state ??= { selection: { digest: digestOf(sample), sample }, rounds: [], findings: {}, evidence: [] };
  const save = () => ledger.write(key, state);
  save();
  const escalate = (reason, used) => {
    save();
    return {
      status: 'escalated',
      reason,
      selection: state.selection,
      evidence: state.evidence,
      verdict: verdictOf(sample, 'human_review_required', used, residual(state)),
    };
  };

  // With `resend`, a round the ledger holds but Orbit never recorded goes back as it was, never reviewed again.
  if (resend && state.rounds.some(r => r.ordinal > sample.rounds.used)) return resent(sample, state, escalate);

  // Orbit's counter and the local one can only raise the count: resuming, a corrective commit or
  // another machine never gives back a round.
  const used = Math.max(sample.rounds.used, state.rounds.length);
  if (used >= ROUND_LIMIT) return escalate('round_limit', used);
  const ordinal = used + 1;

  // Round 2 reviews the corrections since the last comparable round. After an interrupted or an
  // inconclusive round, or when a subject's base moved, the whole candidate is reviewed again.
  const last = state.rounds.findLast(comparable);
  const previous = sample.subjects.every(s => last?.bases?.[s.repo] === s.base) ? last.heads : undefined;
  const ranges = sample.subjects.map(s => ({ repo: s.repo, base: previous?.[s.repo] ?? s.base, head: s.head }));
  if (previous && ranges.every(r => r.base === r.head)) return pending('awaiting_correction');

  // The diff comes from the provider, for exactly the requested range, and never from the agent.
  const diffs = [];
  for (const range of ranges) {
    let answer;
    try {
      answer = await github.diff(range);
    } catch {
      return pending('diff_unavailable');
    }
    if (answer?.truncated !== false) return pending('diff_truncated');
    if (typeof answer.diff !== 'string' || answer.base !== range.base || answer.head !== range.head) {
      return pending('diff_unverified');
    }
    diffs.push({ ...range, diff: answer.diff, diffHash: sha256(answer.diff) });
  }

  let reviewer;
  try {
    reviewer = await session.open({ account: who.account, model: sample.model });
  } catch {
    return { ...escalate('session_unavailable', used), unavailableRound: ordinal };
  }
  if (typeof reviewer?.review !== 'function') return { ...escalate('session_unavailable', used), unavailableRound: ordinal };
  if (!isLabel(reviewer.id)) return pending('identity_uncertain');
  if (reviewer.id === sample.author.session) return refused('author_is_reviewer');
  if (reviewer.clean !== true) return refused('session_not_clean');

  const context = sample.context.map(doc => ({ name: doc.name, digest: doc.digest }));
  const contextDigest = digestOf(context);
  const carried = previous
    ? residual(state).map(f => ({ ...f, repo: state.findings[f.fingerprint].repo, cause: state.findings[f.fingerprint].cause }))
    : [];
  const input = {
    round: ordinal,
    limit: ROUND_LIMIT,
    kind: previous ? 'corrections' : 'initial',
    documents: sample.context.map(doc => ({ name: doc.name, content: doc.content })),
    previousFindings: carried,
    diffs: diffs.map(({ repo: r, base, head, diff }) => ({ repo: r, base, head, diff })),
  };
  const rendered = `${prompt.template}\n<review-input>\n${JSON.stringify(input)}\n</review-input>\n`;
  const estimate = { inputTokens: estimateTokens(rendered) };
  // The round counts from the moment the prompt leaves: an interrupted round is not given back.
  const round = {
    ordinal,
    bases: Object.fromEntries(sample.subjects.map(s => [s.repo, s.base])),
    heads: Object.fromEntries(ranges.map(r => [r.repo, r.head])),
    estimate,
    status: 'started',
  };
  state.rounds.push(round);
  save();

  let reply;
  try {
    reply = await reviewer.review({ prompt: rendered });
  } catch {
    round.status = 'interrupted';
    return { ...escalate('session_unavailable', ordinal), unavailableRound: ordinal };
  }
  const reported = usageOf(reply?.usage);
  round.usage = reported ?? { inputTokens: estimate.inputTokens, outputTokens: 0 };
  round.usageSource = reported ? 'reported' : 'estimated';
  const consumption = { round: ordinal, estimate, usage: round.usage, source: round.usageSource };

  const repos = new Set(sample.subjects.map(s => s.repo));
  const answer = reply?.findings;
  const valid = Array.isArray(answer) && answer.length <= 200
    && answer.every(raw => checkRawFinding(raw, 'finding').length === 0 && repos.has(raw.repo));

  // Deduplicate by fingerprint (cause, block and criterion), keeping every piece of evidence.
  const grouped = new Map();
  for (const raw of valid ? answer : []) {
    const fingerprint = digestOf({
      repo: raw.repo, criterion: raw.criterion, cause: raw.cause,
      block: raw.block && { step: raw.block.step, block: raw.block.block },
    });
    const entry = grouped.get(fingerprint) ?? {
      repo: raw.repo,
      cause: raw.cause,
      finding: {
        fingerprint, severity: raw.severity, criterion: raw.criterion, blocks: raw.blocks,
        reproduction: raw.reproduction, block: raw.block,
      },
      evidence: {},
    };
    if (rank(raw.severity) < rank(entry.finding.severity)) {
      entry.finding.severity = raw.severity;
      entry.finding.blocks = raw.blocks;
    }
    entry.finding.reproduction ??= raw.reproduction;
    entry.evidence[sha256(raw.evidence)] = raw.evidence;
    grouped.set(fingerprint, entry);
  }

  const repeated = [];
  for (const [fingerprint, entry] of grouped) {
    const known = state.findings[fingerprint];
    const fresh = Object.keys(entry.evidence).some(d => !known?.evidence[d]);
    if (known && entry.finding.severity === 'blocker' && !fresh) repeated.push(fingerprint);
    state.findings[fingerprint] = {
      repo: entry.repo,
      cause: entry.cause,
      finding: entry.finding,
      evidence: { ...known?.evidence, ...entry.evidence },
      rounds: [...(known?.rounds ?? []), ordinal],
    };
  }
  const findings = [...grouped.values()].map(entry => entry.finding);
  const blocked = findings.some(f => f.severity === 'blocker');

  let status = 'reviewed';
  let reason;
  let result;
  if (!valid) [result, reason] = ['inconclusive', 'invalid_review'];
  else if (repeated.length > 0) [status, result, reason] = ['escalated', 'human_review_required', 'repeated_without_new_evidence'];
  else if (blocked && ordinal < ROUND_LIMIT) [result, reason] = ['failed', 'blocking_findings'];
  else if (blocked) [status, result, reason] = ['escalated', 'human_review_required', 'round_limit_reached'];
  else [result, reason] = ['passed', 'no_blocking_findings'];

  const environment = digestOf({ tool: TOOL, toolVersion, model: sample.model, session: 'clean' });
  const evidence = diffs.map(d => {
    const own = [...grouped.values()].filter(entry => entry.repo === d.repo);
    const outcome = !valid
      ? { code: 77, status: 'inconclusive' }
      : own.some(entry => entry.finding.severity === 'blocker')
        ? { code: 1, status: 'failed' }
        : { code: 0, status: 'passed' };
    const findingsDigest = digestOf(own.map(entry => ({ ...entry.finding, evidence: Object.keys(entry.evidence).sort() })));
    const inputHash = digestOf({
      prompt: { version: prompt.version, digest: prompt.digest },
      context: contextDigest,
      diff: d.diffHash,
      range: { base: d.base, head: d.head },
      previousFindings: carried.map(f => f.fingerprint).sort(),
      model: sample.model,
    });
    const document = {
      version: 1,
      evidenceId: ids(),
      changeId: sample.changeId,
      repo: d.repo,
      base: d.base,
      head: d.head,
      diffHash: d.diffHash,
      step: sample.step,
      block: sample.block,
      kind: 'ai',
      processVersion: sample.processVersion,
      input: { hash: inputHash, tool: TOOL, toolVersion, config: prompt.digest, environment },
      runner: { origin: 'local', id: RUNNER },
      attempt: ordinal,
      result: outcome,
      artifacts: [
        { name: 'findings.json', digest: findingsDigest },
        { name: 'context.json', digest: contextDigest },
        { name: 'prompt.txt', digest: sha256(rendered) },
      ],
      provenance: {
        issuer: 'builder',
        statement: digestOf({
          inputHash, findingsDigest, round: ordinal,
          reviewer: sha256(reviewer.id), author: sha256(sample.author.session),
        }),
      },
      ai: {
        model: sample.model,
        promptVersion: prompt.version,
        findings: own.map(entry => entry.finding),
        usage: round.usage,
      },
    };
    assertValid(checkBuilderEvidence(document), 'builder evidence');
    return document;
  });

  round.status = result;
  round.outcome = status;
  round.reason = reason;
  round.findings = [...grouped.keys()];
  round.evidence = evidence.map(e => e.evidenceId);
  state.evidence.push(...evidence);
  save();

  const verdict = verdictOf(sample, result, ordinal, findings, valid ? 0 : 77);
  if (status === 'escalated') {
    const history = { selection: state.selection, evidence: state.evidence };
    return { status, reason, ...history, roundEvidence: evidence, verdict, consumption };
  }
  return { status, reason, evidence, roundEvidence: evidence, verdict, consumption };
}

/** Orbit's next round as the ledger holds it: its evidence if it finished on the same subjects, else `unavailable`. */
function resent(sample, state, escalate) {
  const ordinal = sample.rounds.used + 1;
  const stored = state.rounds.find(r => r.ordinal === ordinal);
  const same = stored?.outcome && Object.keys(stored.heads).length === sample.subjects.length
    && sample.subjects.every(s => stored.bases[s.repo] === s.base && stored.heads[s.repo] === s.head);
  if (!same) {
    const reason = stored?.status === 'interrupted' ? 'session_unavailable' : 'round_not_resendable';
    return { ...escalate(reason, ordinal), unavailableRound: ordinal };
  }
  const ids = new Set(stored.evidence);
  const roundEvidence = state.evidence.filter(e => ids.has(e.evidenceId));
  const findings = roundEvidence.flatMap(e => e.ai.findings);
  const consumption = { round: ordinal, estimate: stored.estimate, usage: stored.usage, source: stored.usageSource };
  const verdict = verdictOf(sample, stored.status, ordinal, findings, stored.status === 'inconclusive' ? 77 : 0);
  return { status: stored.outcome, reason: stored.reason, evidence: roundEvidence, roundEvidence, verdict, consumption, resent: true };
}

/** The `quality_review_record` document for round `rounds.used + 1` of `quality_sample_get`'s sample, or why nothing is sent. */
export function deliveryOf(answer, outcome) {
  const { sample, sampleHash } = answer;
  const skip = reason => ({ send: false, reason });
  const unavailable = outcome.status === 'escalated' && Number.isInteger(outcome.unavailableRound);
  // Only a round that ran (or that the ledger resends) carries consumption; anything else sends nothing.
  const ran = ['reviewed', 'escalated'].includes(outcome.status) && Boolean(outcome.consumption);
  if (!unavailable && !ran) return skip(outcome.reason);
  const round = sample.rounds.used + 1;
  if ((unavailable ? outcome.unavailableRound : outcome.consumption.round) !== round) return skip('round_mismatch');
  const delivery = (kind, reason, evidence) => {
    const document = {
      version: 1,
      issuer: 'plugin',
      changeId: sample.changeId,
      generation: sample.generation,
      round,
      sampleHash,
      author: { account: sample.author.account },
      outcome: kind,
      reason,
      evidence,
    };
    assertValid(checkReviewDelivery(document), 'review delivery');
    return { send: true, delivery: document };
  };
  if (unavailable) return delivery('unavailable', outcome.reason, []);
  const subjects = new Map(sample.subjects.map(s => [s.repo, s]));
  const evidence = outcome.roundEvidence.map(e => bound(e, subjects.get(e.repo), sampleHash));
  return delivery('reviewed', outcome.reason, evidence);
}

/** Binds evidence to the selected sample (sampleHash, subject base/head); the reviewed range stays in diffHash and range.json. */
function bound(e, subject, sampleHash) {
  const range = { name: 'range.json', digest: digestOf({ base: e.base, head: e.head, inputHash: e.input.hash }) };
  const document = {
    ...e,
    base: subject.base,
    head: subject.head,
    input: { ...e.input, hash: sampleHash },
    artifacts: [...e.artifacts, range],
  };
  assertValid(checkBuilderEvidence(document), 'builder evidence');
  return document;
}

/** One round end to end for the skill: review the sample Orbit gave and build what goes back. */
export async function reviewRound(answer, ports) {
  if (answer?.status !== 'ready') {
    const known = ['none', 'reviewed', 'escalated', 'pending'].includes(answer?.status);
    return { send: false, reason: known ? answer.status : 'no_sample' };
  }
  if (digest(answer.sampleHash, 'sampleHash').length > 0) return { send: false, reason: 'invalid_sample' };
  const outcome = await reviewSample(answer.sample, ports, { resend: true });
  return { ...deliveryOf(answer, outcome), status: outcome.status, result: outcome.verdict?.result ?? null };
}
