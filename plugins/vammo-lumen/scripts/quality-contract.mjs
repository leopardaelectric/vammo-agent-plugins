// Plain-JavaScript mirror of the Quality contract v1 of lumen-orbit
// (src/quality/contract/schemas.ts): builder evidence, findings and the functional verdict.
// This repository cannot import lumen-orbit, so the examples are copied unchanged into
// fixtures/quality-contract and the tests prove that both the examples and the evidence this
// plugin produces pass these checks. A check returns a list of issues; an empty list is valid.

export const CONTRACT_VERSION = 1;
/** Automatic audit rounds per Change and scope. A third one is not representable. */
export const ROUND_LIMIT = 2;
/** Travis codes: 0 success, 1 failure observed, 2 invalid usage, 77 inconclusive. */
export const STATUS_BY_CODE = { 0: 'passed', 1: 'failed', 2: 'invalid_usage', 77: 'inconclusive' };
export const SEVERITIES = ['blocker', 'major', 'minor', 'info'];
/** Format can wait for CI; isolation stops the experiment; a missing mandatory control stops certification. */
export const BLOCKS = ['experiment', 'certification', 'ci', 'none'];
export const RESULTS = ['passed', 'failed', 'inconclusive', 'human_review_required', 'experimental_only'];
/** The permission to advance follows the result: only `passed` reaches approval. */
export const PERMISSION = {
  passed: 'approval',
  failed: 'build',
  inconclusive: 'evidence',
  human_review_required: 'human',
  experimental_only: 'experiment',
};

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const fail = path => [`${path}: invalid`];

export const match = (pattern, max = Infinity) => (value, path) =>
  typeof value === 'string' && pattern.test(value) && value.length <= max ? [] : fail(path);
export const digest = match(/^[a-f0-9]{64}$/);
export const sha = match(/^[a-f0-9]{40}$/);
/** Short identifiers only (step, block, tool, key id): never prose. */
export const label = match(/^[\w.:@/+-]+$/, 120);
export const repo = match(/^[\w.-]+\/[\w.-]+$/);
// The uuid() pattern of zod 4, which the contract uses.
export const uuid = match(
  /^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/
);
export const int = (min, max = Infinity) => (value, path) =>
  Number.isInteger(value) && value >= min && value <= max ? [] : fail(path);
export const positive = int(1);
export const count = int(0);
export const oneOf = values => (value, path) => (values.includes(value) ? [] : fail(path));
export const literal = value => oneOf([value]);
export const nullable = check => (value, path) => (value === null ? [] : check(value, path));
export const optional = check => Object.assign((value, path) => check(value, path), { optional: true });
export const array = (check, { min = 0, max = Infinity } = {}) => (value, path) => {
  if (!Array.isArray(value)) return fail(path);
  const size = value.length < min || value.length > max ? [`${path}: length ${value.length}`] : [];
  return [...size, ...value.flatMap((item, index) => check(item, `${path}[${index}]`))];
};
/** A strict object: unknown keys are refused. Refinements run only on a valid shape, as in zod. */
export const object = (shape, ...refinements) => (value, path) => {
  if (!isObject(value)) return fail(path);
  const issues = Object.keys(value)
    .filter(key => !Object.hasOwn(shape, key))
    .map(key => `${path}.${key}: unknown key`);
  for (const [key, check] of Object.entries(shape)) {
    if (!Object.hasOwn(value, key)) {
      if (!check.optional) issues.push(`${path}.${key}: missing`);
    } else issues.push(...check(value[key], `${path}.${key}`));
  }
  if (issues.length > 0) return issues;
  return refinements.flatMap(([rule, message]) => (rule(value) ? [] : [`${path}: ${message}`]));
};

const unique = (items, key) => new Set(items.map(key)).size === items.length;
const code = oneOf([0, 1, 2, 77]);
const blocking = finding => finding.severity === 'blocker';

export const subject = object({ repo, base: sha, head: sha, pr: optional(positive) });
export const blockRef = object({ repo, step: label, block: label, inputHash: digest });
export const finding = object(
  {
    fingerprint: digest,
    severity: oneOf(SEVERITIES),
    criterion: label,
    blocks: oneOf(BLOCKS),
    reproduction: nullable(digest),
    block: nullable(blockRef),
  },
  [
    f => (f.severity === 'blocker') === (f.blocks === 'experiment' || f.blocks === 'certification'),
    'Only a blocker stops the experiment or the certification',
  ]
);

const builderEvidenceShape = object(
  {
    version: literal(CONTRACT_VERSION),
    evidenceId: uuid,
    changeId: uuid,
    repo,
    base: sha,
    head: sha,
    diffHash: digest,
    step: label,
    block: label,
    kind: oneOf(['deterministic', 'ai']),
    processVersion: label,
    input: object({ hash: digest, tool: label, toolVersion: label, config: digest, environment: digest }),
    runner: object({ origin: oneOf(['local', 'prepush', 'ci', 'codebuild']), id: label }),
    attempt: positive,
    result: object({ code, status: oneOf(['passed', 'failed', 'invalid_usage', 'inconclusive']) }),
    artifacts: array(object({ name: label, digest }), { max: 100 }),
    provenance: object({ issuer: oneOf(['builder', 'github_actions', 'codebuild']), statement: digest }),
    ai: nullable(
      object({
        model: label,
        promptVersion: label,
        findings: array(finding, { max: 200 }),
        usage: object({ inputTokens: count, outputTokens: count }),
      })
    ),
  },
  [e => STATUS_BY_CODE[e.result.code] === e.result.status, 'Exit code and status disagree'],
  [e => (e.kind === 'ai') === (e.ai !== null), 'AI evidence carries model, prompt, findings and usage'],
  [e => unique(e.artifacts, a => a.name), 'Duplicate artifact']
);

const verdictShape = object(
  {
    version: literal(CONTRACT_VERSION),
    changeId: uuid,
    generation: positive,
    subjects: array(subject, { min: 1 }),
    result: oneOf(RESULTS),
    advance: oneOf(['approval', 'build', 'evidence', 'human', 'experiment']),
    code,
    rounds: object({ used: int(0, ROUND_LIMIT), limit: literal(ROUND_LIMIT) }),
    findings: array(finding, { max: 200 }),
  },
  [v => v.advance === PERMISSION[v.result], 'The permission to advance follows the result'],
  [v => v.result !== 'passed' || (v.code === 0 && !v.findings.some(blocking)), 'passed needs code 0 and no blocker'],
  [v => v.result !== 'failed' || v.code === 1 || v.findings.some(blocking), 'failed needs an observed failure or a blocker'],
  [
    v => v.rounds.used < ROUND_LIMIT || !v.findings.some(blocking) || v.code === 1 || v.result === 'human_review_required',
    'Rounds exhausted with a blocker: a person decides',
  ],
  [v => unique(v.subjects, s => s.repo), 'One subject per repo']
);

/** An unknown `version` is refused before the shape is read, as the contract's parsers do. */
const versioned = (document, shape) => value => {
  const found = isObject(value) ? value.version : undefined;
  if (found !== CONTRACT_VERSION) return [`Unknown ${document} version: ${String(found)}`];
  return shape(value, document);
};
export const checkBuilderEvidence = versioned('builder evidence', builderEvidenceShape);
export const checkVerdict = versioned('verdict', verdictShape);

/** lumen-orbit's `reviewDelivery`, sent unsigned; stricter in one point: evidence only with `reviewed`. */
const reviewDeliveryShape = object(
  {
    version: literal(CONTRACT_VERSION),
    issuer: literal('plugin'),
    changeId: uuid,
    generation: positive,
    round: int(1, ROUND_LIMIT),
    sampleHash: digest,
    author: object({ account: label }),
    outcome: oneOf(['reviewed', 'unavailable']),
    reason: label,
    evidence: array(value => checkBuilderEvidence(value), { max: 20 }),
  },
  [d => (d.outcome === 'unavailable') === (d.evidence.length === 0), 'Evidence only from a reviewed round']
);
export const checkReviewDelivery = versioned('review delivery', reviewDeliveryShape);
