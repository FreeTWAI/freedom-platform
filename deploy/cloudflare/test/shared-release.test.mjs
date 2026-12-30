import { EventEmitter } from 'node:events';
import childProcess from 'node:child_process';
import fsPromises from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { acquireReleaseLease } from '../../shared-release/portable/lease.mjs';
import { runPortableMigration, preparePortableMigration, sourceMigrationProfile } from '../../shared-release/portable/migration.mjs';
import { deriveDisabledMaterialPolicyAdditions, appendDisabledMaterialPolicies } from '../../shared-release/portable/material-policy.mjs';
import { reconcileFailedBackup, adoptLegacyPredecessor } from '../../shared-release/portable/backup-recovery.mjs';
import { reconcileArchivedBackup } from '../../shared-release/portable/archived-backup-recovery.mjs';
import { backupDiagnosticCode, isBackupDiagnosticCode } from '../../../packages/media-migration/backup-diagnostics.ts';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm, mkdir, stat, symlink, realpath, statfs, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RELEASE_FAILURE_CODES } from '../../shared-release/failure-codes.mjs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { REPOSITORY, REPOSITORY_ID, OPERATORS, PHASES, requestFromEnvironment, admitRelease,
  admitInstallation, requireStaging, requireLegacyPredecessor, githubClient, releaseFailureCode, isReleaseFailureCode,
  RELEASE_RECONCILE_CRON, automaticReleaseEvent, sameAutomaticRelease } from '../../shared-release/admission.mjs';
import { entryLoginSupport, validateOperatorResult, validateBackupOperatorResult, operatorProgress, publicControlReadFailure, publicLeaseLoss, operatorCommand, runOperator, pullOperatorImage, quietCommand } from '../../shared-release/operator.mjs';
import { remotePostgresEnvironment, runPostgresProcess, writeSnapshotDump } from '../../shared-release/portable/postgres.mjs';
import { decodeReceiptArchive, artifactReader } from '../../shared-release/artifacts.mjs';
import { boundedResponseBytes, createCloudflareRecoveryTransport, waitForPublicRelease } from '../../shared-release/portable/cloudflare.mjs';
import { backupObjectStore, backupTar, bytesStream, newBackupDirectories } from '../../shared-release/portable/backup-storage.mjs';
import { openCapturePolicy } from '../../shared-release/portable/capture-policy.mjs';
import { createWorkerDeployer, renderWorkerConfig, assertReleasePredecessor } from '../../shared-release/portable/deploy.mjs';
import { readFlagDecisions, validateFlagDecisions, applyFlagDecisions, planReleaseBindings, plannedFlagChanges, publicFlagChanges } from '../../shared-release/portable/flag-decisions.mjs';
import { loginDecisions, operatorLoginInputs, planLoginBindings, readLoginInputs, validateLoginInputs } from '../../shared-release/portable/login-bindings.mjs';
import { backupExpectation } from '../../shared-release/portable/backup-expectation.mjs';
import { parseJsonc } from '../lib/wrangler.mjs';
import { buildApplication, directoryDigest } from '../../shared-release/portable/build.mjs';
import { git as fixtureGit } from './migration-fixtures.mjs';
import { createControlStore } from '../../shared-release/portable/control-store.mjs';
import { validateCoordinateAuthority, verifyCoordinateFence } from '../../shared-release/portable/coordinate-fence.mjs';
import { replayReleaseFloor, openReleaseFloor, gitAncestor } from '../../shared-release/portable/floor.mjs';
import { migrationDigest, migrationLedgerDigest } from '../../../packages/db/migration-plan.mjs';
import { validatePortableConfig, portableConnections } from '../../shared-release/portable/config.mjs';
import { BACKUP_PHASES, BACKUP_CRON, backupRequestFromEnvironment, requireScheduledBackup, requireFailedBackup } from '../../shared-release/scheduled-admission.mjs';
import { admitAutomaticRelease, automaticDisposition } from '../../shared-release/automatic-admission.mjs';
import { admitPairedRelease, pairedDisposition } from '../../shared-release/paired-admission.mjs';
import { admitImage, verifyImageCheckout } from '../../shared-release/image-admission.mjs';
import { checkEnvironment } from '../../shared-release/environment-check.mjs';
import { main as releaseMain } from '../../shared-release/cli.mjs';
import { requireFailedReleaseHandoff, requireFailedReleaseMigration } from '../../shared-release/handoff-admission.mjs';
import { inspectReleaseHandoff, completeReleaseHandoff, settleOwnHandoff, settleOwnHealth } from '../../shared-release/portable/handoff-recovery.mjs';
import * as handoffRecovery from '../../shared-release/portable/handoff-recovery.mjs';
import { reconcileCommittedRelease } from '../../shared-release/portable/migration-recovery.mjs';

async function diskFixture(t, prefix) {
  const candidates = process.env.FREEDOM_RELEASE_TEST_DISK_ROOT ? [process.env.FREEDOM_RELEASE_TEST_DISK_ROOT]
    : [resolve('.freedom'), '/var/tmp'];
  for (const candidate of candidates) {
    let root, fs;
    try { root = await realpath(candidate); fs = await statfs(root); }
    catch (error) { if (error.code === 'ENOENT') continue; throw error; }
    if ([0x01021994, 0x858458f6].includes(fs.type >>> 0)) continue;
    const path = await mkdtemp(join(root, prefix));
    t.after(() => rm(path, { recursive: true, force: true })); return path;
  }
  throw Error('A disk-backed fixture directory is required; set FREEDOM_RELEASE_TEST_DISK_ROOT');
}

const sha = 'a'.repeat(40), main = 'b'.repeat(40), tree = 'c'.repeat(40);
const hash = value => createHash('sha256').update(value).digest('hex');
const config = JSON.stringify({ format: 'freedom.shared-release-config/v1', target: 'staging-next' });
const installation = { image: `ghcr.io/freetwai/freedom-release-operator@sha256:${'d'.repeat(64)}`, configSha256: hash(config) };

test('shared workflows use only GitHub-supported job environment contexts before runner allocation', async () => {
  const allowed = new Set(['github', 'needs', 'strategy', 'matrix', 'vars', 'secrets', 'inputs']);
  for (const name of ['shared-release', 'shared-backup', 'release-operator-image']) {
    const workflow = await readFile(new URL(`../../../.github/workflows/${name}.yml`, import.meta.url), 'utf8');
    // These workflows use block mappings at the conventional four-space job
    // property indentation. This regression guard is not a full YAML validator.
    for (const [, jobEnv] of workflow.matchAll(/^    env:\n((?: {6}.*\n)*)/gm)) {
        for (const [, expression] of jobEnv.matchAll(/\$\{\{([\s\S]*?)\}\}/g)) {
          for (const [, context] of expression.matchAll(/(?<![.\w])([a-z_]+)\./g)) assert(allowed.has(context), `${name}: ${context} is unavailable in jobs.<id>.env`);
        }
    }
  }
});
const environment = () => ({ GITHUB_REPOSITORY: REPOSITORY, GITHUB_REPOSITORY_ID: String(REPOSITORY_ID),
  GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF: 'refs/heads/main',
  GITHUB_WORKFLOW_REF: `${REPOSITORY}/.github/workflows/shared-release.yml@refs/heads/main`,
  CONTROLLER_SHA: main, RELEASE_SHA: sha, RELEASE_TARGET: 'staging-next', RELEASE_MODE: 'plan',
  GITHUB_ACTOR: 'teddashh', GITHUB_ACTOR_ID: String(OPERATORS.teddashh),
  GITHUB_TRIGGERING_ACTOR: 'arumwu', GITHUB_RUN_ID: '100', GITHUB_RUN_ATTEMPT: '2' });
// Retain legacy receipt/journal fixtures; independent coverage below is explicit.
const request = () => ({ ...requestFromEnvironment(environment()), releaseKind: undefined, admittedAt: new Date(0).toISOString() });

function automaticFixture() {
  const env = { ...environment(), GITHUB_EVENT_NAME: 'workflow_run', RELEASE_MODE: 'deploy',
    RELEASE_TRIGGER_RUN_ID: '11', RELEASE_TRIGGER_RUN_ATTEMPT: '2', AUTO_RELEASE_ENABLED: 'true' };
  const request = requestFromEnvironment(env);
  const current = { id: 100, run_attempt: 2, workflow_id: 3, path: '.github/workflows/shared-release.yml',
    event: 'workflow_run', repository: { id: REPOSITORY_ID }, head_repository: { id: REPOSITORY_ID },
    head_branch: 'main', head_sha: main, status: 'in_progress', conclusion: null,
    actor: { login: env.GITHUB_ACTOR, id: Number(env.GITHUB_ACTOR_ID) }, triggering_actor: { login: env.GITHUB_TRIGGERING_ACTOR } };
  const overrides = {};
  const api = fixtureApi(path => {
    if (Object.hasOwn(overrides, path)) return overrides[path];
    if (path.endsWith('/actions/runs/100')) return current;
    if (path.endsWith('/workflows/shared-release.yml')) return { id: 3, path: current.path, state: 'active' };
    if (path.includes('/deployments?')) return [];
  });
  return { env, request, current, overrides, api };
}

function scheduledReleaseFixture() {
  const f = automaticFixture();
  f.env = { ...f.env, GITHUB_EVENT_NAME: 'schedule', RELEASE_SCHEDULE: RELEASE_RECONCILE_CRON,
    RELEASE_TRIGGER_RUN_ID: '', RELEASE_TRIGGER_RUN_ATTEMPT: '' };
  f.request = requestFromEnvironment(f.env); f.current.event = 'schedule';
  f.overrides[`/repos/${REPOSITORY}/branches/main`] = { commit: { sha } };
  for (const [index, target] of ['next', 'staging-next'].entries()) {
    f.overrides[`/repos/${REPOSITORY}/deployments?environment=${target}&per_page=100`] = [
      { id: 50 + index, environment: target, sha: 'e'.repeat(40) }];
    f.overrides[`/repos/${REPOSITORY}/deployments/${50 + index}/statuses?per_page=1`] = [{ state: 'success' }];
  }
  return f;
}

test('scheduled reconciliation requires actual main workflow identity and current maintainer authority', async () => {
  const f = scheduledReleaseFixture();
  const admitted = await admitAutomaticRelease(f.request, f.api, { allowSkip: true });
  assert.equal(admitted.sourceSha, sha); assert.equal(admitted.verification.length, 2);
  assert.deepEqual(admitted.automatic, { schedule: RELEASE_RECONCILE_CRON });
  for (const patch of [{ event: 'workflow_dispatch' }, { event: 'workflow_run' }, { head_branch: 'feature' },
    { head_repository: { id: 2 } }, { head_sha: sha }, { run_attempt: 3 }, { workflow_id: 8 },
    { actor: { login: 'teddashh', id: 1 } }, { triggering_actor: { login: 'unknown' } }, { status: 'completed' }]) {
    const bad = scheduledReleaseFixture(); Object.assign(bad.current, patch);
    await assert.rejects(admitAutomaticRelease(bad.request, bad.api), { code: 'release_automatic_run_invalid' });
  }
  const revoked = scheduledReleaseFixture();
  revoked.overrides[`/repos/${REPOSITORY}/collaborators/teddashh/permission`] = {
    permission: 'read', user: { login: 'teddashh', id: OPERATORS.teddashh } };
  await assert.rejects(admitAutomaticRelease(revoked.request, revoked.api), { code: 'release_operator_permission_missing' });
  const bot = scheduledReleaseFixture();
  Object.assign(bot.request, { actor: 'github-merge-queue[bot]', actorId: 118344674 });
  bot.current.actor = { login: bot.request.actor, id: bot.request.actorId };
  await assert.rejects(admitAutomaticRelease(bot.request, bot.api), { code: 'release_operator_not_allowed' });
});

test('scheduled requests cannot masquerade as notifications or carry recovery inputs', () => {
  const f = scheduledReleaseFixture();
  for (const patch of [{ RELEASE_SCHEDULE: '* * * * *' }, { RELEASE_SCHEDULE: '' }, { RELEASE_MODE: 'check' },
    { RELEASE_TRIGGER_RUN_ID: '11' }, { RELEASE_TRIGGER_RUN_ATTEMPT: '2' },
    { RELEASE_RECOVER_BACKUP_RUN_ID: '77' }, { RELEASE_RECOVER_RELEASE_RUN_ID: '77' }, { RELEASE_RECOVER_MIGRATION_RUN_ID: '77' }]) {
    assert.throws(() => requestFromEnvironment({ ...f.env, ...patch }), { code: 'release_automatic_request_invalid' });
  }
  const marker = { schedule: RELEASE_RECONCILE_CRON }, notification = { triggerRunId: 11, triggerRunAttempt: 2 };
  for (const bad of [undefined, {}, [], { schedule: 'wrong' }, { ...marker, ...notification }, { ...marker, extra: true }]) {
    assert.equal(automaticReleaseEvent(bad), undefined);
    assert.equal(sameAutomaticRelease(marker, bad), false);
  }
  assert.equal(sameAutomaticRelease(marker, notification), false);
});

test('scheduled admission waits for successful exact-source CI without executing or accepting PR checks', async () => {
  for (const patch of [{ status: 'in_progress', conclusion: null }, { status: 'completed', conclusion: 'failure' }]) {
    const f = scheduledReleaseFixture(), path = `/repos/${REPOSITORY}/actions/runs/22`;
    f.overrides[path] = { ...await f.api(path), ...patch };
    assert.deepEqual(await admitAutomaticRelease(f.request, f.api, { allowSkip: true }), { skipReason: 'waiting_for_both_main_checks' });
    await assert.rejects(admitAutomaticRelease(f.request, f.api), { code: 'release_verification_not_successful' });
  }
  const f = scheduledReleaseFixture(), path = `/repos/${REPOSITORY}/actions/runs/11`;
  f.overrides[path] = { ...await f.api(path), event: 'pull_request' };
  await assert.rejects(admitAutomaticRelease(f.request, f.api, { allowSkip: true }), { code: 'release_verification_identity_invalid' });
});

test('main advancing during scheduled selection skips admission but does not interrupt an admitted source', async () => {
  const f = scheduledReleaseFixture();
  f.overrides[`/repos/${REPOSITORY}/branches/main`] = { commit: { sha: main } };
  assert.deepEqual(await admitAutomaticRelease(f.request, f.api, { allowSkip: true }), { skipReason: 'scheduled_main_advanced' });
  assert.equal((await admitAutomaticRelease(f.request, f.api)).sourceSha, sha);
});

test('scheduled CLI selects main through GitHub and leaves pending checks without operator execution', async t => {
  const f = scheduledReleaseFixture(), path = `/repos/${REPOSITORY}/actions/runs/22`;
  f.overrides[path] = { ...await f.api(path), status: 'in_progress', conclusion: null };
  const directory = await mkdtemp(join(tmpdir(), 'scheduled-release-admit-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await releaseMain({ ...f.env, RELEASE_SHA: 'untrusted-selection', RELEASE_COMMAND: 'admit',
    PUBLIC_RECEIPT_DIRECTORY: directory, GITHUB_OUTPUT: join(directory, 'output') },
  { api: f.api, executeOperator: () => assert.fail('pending CI must never execute the operator') });
  const receipt = JSON.parse(await readFile(join(directory, 'receipt.json'), 'utf8'));
  assert.equal(receipt.status, 'skipped'); assert.equal(receipt.providerOutcome, 'not_started');
  assert.equal(await readFile(join(directory, 'output'), 'utf8'), 'mode=skip\n');
  assert(f.api.calls.includes(`/repos/${REPOSITORY}/actions/workflows/1/runs?head_sha=${sha}&branch=main&per_page=100`));
  assert(!f.api.calls.some(path => path.includes('untrusted-selection')));
});

test('automatic CLI incident switch accepts only raw true before any API or operator call', async t => {
  const root = await mkdtemp(join(tmpdir(), 'automatic-release-switch-')), exitCode = process.exitCode;
  t.after(async () => { process.exitCode = exitCode; await rm(root, { recursive: true, force: true }); });
  const api = () => assert.fail('disabled automation must not access GitHub or create a Deployment');
  for (const [eventIndex, fixture] of [automaticFixture, scheduledReleaseFixture].entries()) {
    for (const [index, value] of [undefined, '', 'false', 'TRUE', 'True', ' true', 'true\n'].entries()) {
      for (const command of ['admit', 'execute']) {
        const directory = join(root, `${eventIndex}-${index}-${command}`);
        await releaseMain({ ...fixture().env, AUTO_RELEASE_ENABLED: value, RELEASE_COMMAND: command,
          PUBLIC_RECEIPT_DIRECTORY: directory }, { api, executeOperator: () => assert.fail('operator must not start') });
        const receipt = JSON.parse(await readFile(join(directory, 'receipt.json'), 'utf8'));
        assert.equal(receipt.providerOutcome, 'not_started');
        assert.equal(receipt.status, command === 'admit' ? 'skipped' : 'failed');
        assert.equal(command === 'admit' ? receipt.skipReason : receipt.error,
          command === 'admit' ? 'automatic_releases_disabled' : 'release_environment_disabled');
      }
    }
  }
  process.exitCode = exitCode;
});

test('scheduled reconciliation deduplicates success and cannot retry failed, pending or earlier-attempt releases', async () => {
  const f = scheduledReleaseFixture();
  const rows = target => [{ id: 1, environment: target, sha, payload: { runId: 100, runAttempt: 2 } }];
  const api = (target, state) => async path => path.includes('/deployments?')
    ? path.includes(`environment=${target}`) ? rows(target) : [{ id: 2, environment: 'next', sha: 'e'.repeat(40) }]
    : path.includes('/deployments/2/statuses?') ? [{ state: 'success' }]
      : path.includes('/compare/') ? { status: 'ahead', merge_base_commit: { sha: 'e'.repeat(40) } } : [{ state }];
  assert.equal(await automaticDisposition(api('next', 'success'), f.request), 'already_released');
  for (const target of ['next', 'staging-next']) for (const status of ['failure', 'error', 'in_progress', 'pending']) {
    await assert.rejects(automaticDisposition(api(target, status), f.request), { code: 'release_automatic_previous_unsettled' });
  }
  await assert.rejects(automaticDisposition(api('staging-next', 'success'), f.request), { code: 'release_automatic_previous_attempt' });
  assert.equal(await automaticDisposition(api('staging-next', 'success'), { ...f.request, target: 'next' }), undefined);
  await assert.rejects(automaticDisposition(api('staging-next', 'success'), { ...f.request, target: 'next', runAttempt: 3 }),
    { code: 'release_automatic_previous_attempt' });
  const recovered = automaticHandoffFixture(); recovered.admission.automatic = f.request.automatic;
  await assert.rejects(automaticDisposition(recovered.api, recovered.admission), { code: 'release_automatic_previous_unsettled' });
  await assert.rejects(automaticDisposition(async () => [], f.request), { code: 'release_automatic_previous_unsettled' });
});

test('scheduled production binds its own completed staging job, exact marker and hashed receipt', async () => {
  const fixture = () => {
    const f = automaticStagingFixture(), marker = { schedule: RELEASE_RECONCILE_CRON };
    f.admission.automatic = marker; f.state.deployment.payload.automatic = marker; f.state.receipt.automatic = marker;
    f.state.run.event = 'schedule'; return f;
  };
  const f = fixture(); assert.equal((await requireStaging(f.api, f.admission, installation)).artifactId, 81);
  for (const mutate of [f => { f.admission.runAttempt++; }, f => { f.state.run.event = 'workflow_run'; },
    f => { f.state.receipt.automatic = { triggerRunId: 11, triggerRunAttempt: 2 }; },
    f => { f.state.deployment.payload.automatic = { schedule: 'wrong' }; },
    f => { f.state.receipt.automatic = { schedule: RELEASE_RECONCILE_CRON, triggerRunId: 11 }; },
    f => { f.state.jobs[1].conclusion = 'failure'; }, f => { f.state.receipt.phases.pop(); },
    f => { f.state.artifact.digest = 'invalid'; }, f => { f.state.receipt.sourceSha = main; }]) {
    const bad = fixture(); mutate(bad); await assert.rejects(requireStaging(bad.api, bad.admission, installation));
  }
});

test('scheduled failed releases retain authenticated manual handoff and migration recovery', async () => {
  for (const [fixture, verify] of [[failedReleaseHandoffFixture, requireFailedReleaseHandoff],
    [failedReleaseMigrationFixture, requireFailedReleaseMigration]]) for (const target of ['staging-next', 'next']) {
    const f = fixture(); f.state.run.event = 'schedule'; f.admission.target = target; f.state.receipt.target = target;
    f.state.receipt.automatic = { schedule: RELEASE_RECONCILE_CRON }; f.state.artifact.name += '-' + target;
    f.state.jobs.push({ ...structuredClone(f.state.jobs[1]), name: 'production', conclusion: target === 'next' ? 'failure' : 'skipped' });
    if (target === 'next') { f.state.jobs[1].conclusion = 'success'; f.state.jobs[1].steps[0].conclusion = 'success'; }
    assert.equal((await verify(f.api, f.admission, installation)).target, target);
    f.state.receipt.automatic = { triggerRunId: 11, triggerRunAttempt: 2 };
    await assert.rejects(verify(f.api, f.admission, installation));
  }
});

test('schedule metadata passes through the existing operator contract with the same five phases and request digest', async t => {
  const f = await operatorFixture(t), original = f.options.run;
  const { admission, value } = codeResult(); admission.automatic = { schedule: RELEASE_RECONCILE_CRON };
  const phases = await runOperator({ ...f.options, admission, run: async (...args) => {
    await original(...args);
    if (args[1][0] === 'run') {
      const input = await readFile(join(f.temporaryRoot, 'input/request.json'), 'utf8');
      assert.deepEqual(JSON.parse(input).automatic, admission.automatic); value.requestSha256 = hash(input);
      await writeFile(join(f.temporaryRoot, 'output/result.json'), JSON.stringify(value));
    }
  } });
  assert.deepEqual(phases.map(phase => phase.name), ['preflight', 'migration', 'deploy', 'health', 'handoff']);
  assert.equal(f.calls.filter(call => call[1] === 'run').length, 1);
});

test('automatic admission authenticates both exact main checks and the actual upstream notification', async () => {
  const f = automaticFixture();
  assert.equal((await admitAutomaticRelease(f.request, f.api)).sourceSha, sha);
  for (const patch of [{ RELEASE_MODE: 'plan' }, { RELEASE_TRIGGER_RUN_ID: '' },
    { RELEASE_TRIGGER_RUN_ATTEMPT: '0' }, { RELEASE_RECOVER_BACKUP_RUN_ID: '77' }]) {
    assert.throws(() => requestFromEnvironment({ ...f.env, ...patch }));
  }
  for (const patch of [{ event: 'pull_request' }, { head_repository: { id: 2 } }, { head_sha: main },
    { head_branch: 'feature' }, { conclusion: 'failure' }, { run_attempt: 3 }, { path: '.github/workflows/other.yml' }]) {
    const f = automaticFixture(), path = `/repos/${REPOSITORY}/actions/runs/11`;
    f.overrides[path] = { ...await f.api(path), ...patch };
    await assert.rejects(admitAutomaticRelease(f.request, f.api), { code: 'release_automatic_trigger_invalid' });
  }
  for (const patch of [{ event: 'workflow_dispatch' }, { head_sha: sha }, { run_attempt: 3 },
    { actor: { login: 'teddashh', id: 1 } }, { triggering_actor: { login: 'someone' } }, { status: 'completed' }]) {
    const f = automaticFixture(); Object.assign(f.current, patch);
    await assert.rejects(admitAutomaticRelease(f.request, f.api), { code: 'release_automatic_run_invalid' });
  }
});

test('only read-only admission can wait for the second check; execution never falls through', async () => {
  const f = automaticFixture(), path = `/repos/${REPOSITORY}/actions/runs/22`;
  f.overrides[path] = { ...await f.api(path), status: 'in_progress', conclusion: null };
  assert.deepEqual(await admitAutomaticRelease(f.request, f.api, { allowSkip: true }), { skipReason: 'waiting_for_both_main_checks' });
  await assert.rejects(admitAutomaticRelease(f.request, f.api), { code: 'release_verification_not_successful' });
  f.overrides[path].repository = { id: 2 };
  await assert.rejects(admitAutomaticRelease(f.request, f.api, { allowSkip: true }), { code: 'release_verification_identity_invalid' });
});

test('automatic release deduplicates notifications, refuses backwards releases and never retries uncertainty', async () => {
  const f = automaticFixture();
  const latest = { id: 5, sha, environment: 'next', payload: { runId: 100, runAttempt: 2 } };
  let state = 'success', comparison = { status: 'ahead', merge_base_commit: { sha: main } };
  const api = async path => path.includes('/deployments?') ? [latest]
    : path.includes('/statuses?') ? [{ state }] : comparison;
  assert.equal(await automaticDisposition(api, f.request), 'already_released');
  latest.sha = main;
  assert.equal(await automaticDisposition(api, f.request), undefined);
  comparison = { status: 'behind', merge_base_commit: { sha } };
  assert.equal(await automaticDisposition(api, f.request), 'newer_source_already_deployed');
  comparison.status = 'diverged';
  await assert.rejects(automaticDisposition(api, f.request), { code: 'release_automatic_source_not_forward' });
  for (state of ['failure', 'in_progress', 'pending', 'error', 'inactive']) {
    await assert.rejects(automaticDisposition(api, f.request), { code: 'release_automatic_previous_unsettled' });
  }
  state = 'success'; latest.sha = sha; latest.environment = 'staging-next';
  await assert.rejects(automaticDisposition(api, f.request), { code: 'release_automatic_previous_attempt' });
  assert.equal(await automaticDisposition(api, { ...f.request, target: 'next' }), undefined);
  latest.payload.runAttempt++;
  await assert.rejects(automaticDisposition(api, { ...f.request, target: 'next' }), { code: 'release_automatic_previous_attempt' });
});


function automaticHandoffFixture(target = 'staging-next') {
  const f = stagingFixture(), state = f.state;
  Object.assign(state.deployment, { sha: main, environment: target, created_at: new Date(1000).toISOString(),
    payload: { runId: 77, runAttempt: 1 } });
  state.statuses = [{ state: 'failure' }];
  state.run.created_at = new Date(2000).toISOString();
  state.run.display_title = `handoff ${target} at ${main} by @teddashh`;
  Object.assign(state.receipt, { mode: 'handoff', status: 'reconciled', providerOutcome: 'handoff_reconciled',
    target, sourceSha: main, handoffReconciliation: { runId: 77, runAttempt: 1 } });
  state.candidates = [state.run];
  const api = async (path, options) => {
    assert.equal(options, undefined, 'automatic disposition must only read GitHub facts');
    if (path.includes('/workflows/3/runs?')) {
      state.calls.push(path);
      return { total_count: state.candidates.length, workflow_runs: state.candidates };
    }
    return f.api(path);
  };
  api.readArtifact = f.api.readArtifact;
  return { ...f, api, admission: { ...f.admission, target: 'staging-next' } };
}

for (const target of ['staging-next', 'next']) {
  test(`automatic release accepts a verified hosted handoff of the latest failed ${target} deployment`, async () => {
    const f = automaticHandoffFixture(target);
    assert.equal(await automaticDisposition(f.api, f.admission), undefined);
    assert.equal(f.state.reads, 1);
    assert.equal(f.state.statuses[0].state, 'failure', 'the original failure is retained');
    assert.equal(f.state.calls.filter(path => path.includes('/workflows/3/runs?')).length, 1);
    assert.ok(f.state.calls.some(path => path.endsWith('event=workflow_dispatch&status=success&branch=main&per_page=100')));
    // The reconciled SHA is already live in production. Staging still needs a
    // fully passed deploy receipt, even if the current run binding were equal.
    f.admission.sourceSha = main;
    Object.assign(f.admission, { runId: 77, runAttempt: 1, target: 'next' });
    if (target === 'next') assert.equal(await automaticDisposition(f.api, f.admission), 'already_released');
    else await assert.rejects(automaticDisposition(f.api, f.admission), { code: 'release_automatic_previous_attempt' });
  });
}

const reconciliationMismatches = {
  'other failed run': s => { s.receipt.handoffReconciliation.runId++; },
  'other failed attempt': s => { s.receipt.handoffReconciliation.runAttempt++; },
  'other target': s => { s.receipt.target = 'next'; },
  'other source': s => { s.receipt.sourceSha = sha; },
  'deploy mode': s => { s.receipt.mode = 'deploy'; },
  'failed receipt': s => { s.receipt.status = 'failed'; },
  'other outcome': s => { s.receipt.providerOutcome = 'release_confirmed'; },
  'other format': s => { s.receipt.format = 'other'; },
  'other repository': s => { s.receipt.repository = 'someone/freedom-platform'; },
  'other repository id': s => { s.receipt.repositoryId++; },
  'other receipt run': s => { s.receipt.runId++; },
  'other receipt attempt': s => { s.receipt.runAttempt++; },
  'other receipt controller': s => { s.receipt.controllerSha = sha; },
  'invalid config digest': s => { s.receipt.configSha256 = 'invalid'; },
  'non-operator receipt actor': s => { s.receipt.original = { login: 'someone', id: 1 }; },
  'non-operator receipt triggering actor': s => { s.receipt.triggeredBy = { login: 'someone', id: 1 }; },
  'non-operator run actor': s => { s.run.actor = { login: 'someone', id: 1 }; },
  'non-operator run triggering actor': s => { s.run.triggering_actor = { login: 'someone', id: 1 }; },
  'wrong operator id': s => { s.run.actor = { login: 'teddashh', id: 1 }; s.receipt.original = s.run.actor; },
  'expired artifact': s => { s.artifact.expired = true; },
  'wrong artifact owner': s => { s.artifact.workflow_run.id++; },
  'wrong artifact repository': s => { s.artifact.workflow_run.repository_id++; },
  'wrong artifact head repository': s => { s.artifact.workflow_run.head_repository_id++; },
  'wrong artifact sha': s => { s.artifact.workflow_run.head_sha = sha; },
  'wrong artifact branch': s => { s.artifact.workflow_run.head_branch = 'other'; },
  'wrong artifact name': s => { s.artifact.name = 'release-result-33-1'; },
  'invalid artifact digest': s => { s.artifact.digest = '4'.repeat(64); },
  'duplicate artifact': s => { s.artifacts.push(s.artifact); },
  'absent artifact': s => { s.artifacts = []; },
  'failed run': s => { s.run.conclusion = 'failure'; },
  'incomplete run': s => { s.run.status = 'in_progress'; },
  'non-dispatch run': s => { s.run.event = 'workflow_run'; },
  'wrong run workflow': s => { s.run.workflow_id++; },
  'wrong run path': s => { s.run.path = '.github/workflows/other.yml'; },
  'wrong run branch': s => { s.run.head_branch = 'other'; },
  'wrong run repository': s => { s.run.repository.id++; },
  'wrong run head repository': s => { s.run.head_repository.id++; },
  'invalid run attempt': s => { s.run.run_attempt = 0; },
  'run predates deployment': s => { s.run.created_at = new Date(999).toISOString(); },
  'missing run date': s => { delete s.run.created_at; },
  'missing deployment date': s => { delete s.deployment.created_at; },
  'missing failed run': s => { delete s.deployment.payload.runId; },
  'missing failed attempt': s => { delete s.deployment.payload.runAttempt; },
  'failed admission job': s => { s.jobs[0].conclusion = 'failure'; },
  'failed deploy job': s => { s.jobs[1].conclusion = 'failure'; },
  'wrong job attempt': s => { s.jobs[1].run_attempt++; },
  'failed operator step': s => { s.jobs[1].steps[0].conclusion = 'failure'; },
  'failed receipt upload': s => { s.jobs[1].steps[1].conclusion = 'failure'; },
  'unreconciled failure': s => { s.candidates = []; },
};
for (const [label, mutate] of Object.entries(reconciliationMismatches)) {
  test(`automatic release keeps a failed deployment unsettled: ${label}`, async () => {
    const f = automaticHandoffFixture(); mutate(f.state);
    await assert.rejects(automaticDisposition(f.api, f.admission), { code: 'release_automatic_previous_unsettled' });
  });
}

test('automatic reconciliation rejects an untrusted controller and changed run after artifact read', async () => {
  for (const changedRun of [false, true]) {
    const f = automaticHandoffFixture();
    const api = Object.assign(async path => {
      if (!changedRun && path.includes('/compare/')) return { status: 'diverged', merge_base_commit: { sha: main } };
      if (changedRun && f.state.reads && path.endsWith('/runs/33')) return { ...f.state.run, run_attempt: 3 };
      return f.api(path);
    }, { readArtifact: f.api.readArtifact });
    await assert.rejects(automaticDisposition(api, f.admission), { code: 'release_automatic_previous_unsettled' });
  }
});

test('missing, malformed or unavailable reconciliation evidence keeps the original failure unsettled', async () => {
  for (const override of [
    path => path.endsWith('/workflows/shared-release.yml') ? { id: 3, path: '.github/workflows/shared-release.yml', state: 'disabled' } : undefined,
    path => path.includes('/workflows/3/runs?') ? { total_count: 1, workflow_runs: [] } : undefined,
    path => path.includes('/workflows/3/runs?') ? { total_count: 0, workflow_runs: [{ id: 33 }] } : undefined,
    path => path.includes('/workflows/3/runs?') ? { total_count: 101, workflow_runs: Array(101).fill({ id: 33 }) } : undefined,
    path => path.includes('/artifacts?') ? { total_count: 2, artifacts: [] } : undefined,
  ]) {
    const f = automaticHandoffFixture();
    const api = Object.assign(async path => override(path) ?? f.api(path), { readArtifact: f.api.readArtifact });
    await assert.rejects(automaticDisposition(api, f.admission), { code: 'release_automatic_previous_unsettled' });
  }
  for (const failure of ['listing', 'artifact']) {
    const f = automaticHandoffFixture();
    const api = Object.assign(async path => {
      if (failure === 'listing' && path.includes('/workflows/3/runs?')) throw Error('unavailable');
      return f.api(path);
    }, { readArtifact: async () => { throw Error('unavailable'); } });
    await assert.rejects(automaticDisposition(api, f.admission), { code: 'release_automatic_previous_unsettled' });
  }
});

test('only a failure can use reconciliation; uncertain or missing latest status never can', async () => {
  for (const state of ['error', 'pending', 'queued', 'in_progress', 'inactive', undefined]) {
    const f = automaticHandoffFixture(); f.state.statuses = [{ state }];
    await assert.rejects(automaticDisposition(f.api, f.admission), { code: 'release_automatic_previous_unsettled' });
    assert.equal(f.state.reads, 0);
    assert.ok(!f.state.calls.some(path => path.includes('/workflows/3/runs?')));
  }
  const f = automaticHandoffFixture(); f.state.statuses = [];
  await assert.rejects(automaticDisposition(f.api, f.admission), { code: 'release_automatic_previous_unsettled' });
});

test('reconciliation searches newest first within one page and accepts a run created exactly with the deployment', async () => {
  const f = automaticHandoffFixture(); f.state.run.created_at = f.state.deployment.created_at;
  f.state.candidates = [{ ...f.state.run }, { ...f.state.run, id: 44 }];
  const calls = [];
  const api = Object.assign(async path => {
    calls.push(path);
    if (path.endsWith('/runs/44')) return { ...f.state.run, id: 44, event: 'push' };
    if (path.includes('/workflows/3/runs?')) return { total_count: 150, workflow_runs: f.state.candidates };
    return f.api(path);
  }, { readArtifact: f.api.readArtifact });
  assert.equal(await automaticDisposition(api, f.admission), undefined);
  assert.ok(calls.indexOf(`/repos/${REPOSITORY}/actions/runs/44`) < calls.indexOf(`/repos/${REPOSITORY}/actions/runs/33`));
  assert.equal(calls.filter(path => path.includes('/workflows/3/runs?')).length, 1);
  assert.ok(calls.every(path => !/[?&]page=/.test(path)));
  // A proven reconciliation still cannot authorize a backwards/divergent source.
  const backwards = Object.assign(async path => path.endsWith(`/compare/${main}...${sha}`)
    ? { status: 'behind', merge_base_commit: { sha } } : api(path), { readArtifact: api.readArtifact });
  assert.equal(await automaticDisposition(backwards, f.admission), 'newer_source_already_deployed');
});

test('100 successful dispatch runs without the handoff title prefix need no per-run API calls', async () => {
  for (const target of ['next', 'staging-next']) {
    const f = automaticHandoffFixture(target), prefix = `/repos/${REPOSITORY}`;
    const titles = ['plan', 'check', 'deploy'].map(mode => `${mode} ${target} at ${main} by @teddashh`);
    titles.push(`handoff other at ${main} by @teddashh`, `handoff ${target} at ${sha} by @teddashh`,
      ` handoff ${target} at ${main} by @teddashh`, undefined);
    f.state.candidates = Array.from({ length: 100 }, (_, i) => ({ ...f.state.run, id: 1000 + i,
      display_title: titles[i % titles.length] }));
    const calls = [];
    const api = Object.assign(async path => { calls.push(path); return f.api(path); }, { readArtifact: f.api.readArtifact });
    await assert.rejects(automaticDisposition(api, f.admission), { code: 'release_automatic_previous_unsettled' });
    assert.deepEqual(calls, [
      `${prefix}/deployments?environment=next&per_page=100`,
      ...(target === 'staging-next' ? [`${prefix}/deployments?environment=staging-next&per_page=100`] : []),
      `${prefix}/deployments/1/statuses?per_page=1`,
      `${prefix}/actions/workflows/shared-release.yml`,
      `${prefix}/actions/workflows/3/runs?event=workflow_dispatch&status=success&branch=main&per_page=100`,
    ]);
    assert.equal(f.state.reads, 0);
  }
});

test('matching titles with stale dates or unsuccessful dispatch fields need no per-run API calls', async () => {
  for (const patch of [{ created_at: new Date(999).toISOString() }, { created_at: 'invalid' },
    { created_at: undefined }, { event: 'workflow_run' }, { status: 'in_progress' }, { conclusion: 'failure' }]) {
    const f = automaticHandoffFixture();
    f.state.candidates = [{ ...f.state.run, ...patch }];
    const calls = [];
    const api = Object.assign(async path => { calls.push(path); return f.api(path); }, { readArtifact: f.api.readArtifact });
    await assert.rejects(automaticDisposition(api, f.admission), { code: 'release_automatic_previous_unsettled' });
    assert.deepEqual(calls.filter(path => path.includes('/actions/') || path.includes('/compare/')), [
      `/repos/${REPOSITORY}/actions/workflows/shared-release.yml`,
      `/repos/${REPOSITORY}/actions/workflows/3/runs?event=workflow_dispatch&status=success&branch=main&per_page=100`,
    ]);
    assert.equal(f.state.reads, 0);
  }
});

for (const validPosition of [6, 5]) {
  test(`reconciliation caps verification at five candidates when valid proof is ${validPosition}th newest`, async () => {
    const f = automaticHandoffFixture(), calls = [];
    // Run 33 has the only valid jobs/artifact/receipt; list in ascending order
    // so selection must sort by ID before applying the cap.
    f.state.candidates = Array.from({ length: 7 }, (_, i) => ({ ...f.state.run, id: 26 + validPosition + i }));
    const api = Object.assign(async path => {
      calls.push(path);
      const match = path.match(/\/actions\/runs\/(\d+)$/);
      if (match) return { ...f.state.run, id: Number(match[1]) };
      return f.api(path);
    }, { readArtifact: f.api.readArtifact });
    if (validPosition === 6) {
      await assert.rejects(automaticDisposition(api, f.admission), { code: 'release_automatic_previous_unsettled' });
      assert.equal(f.state.reads, 0);
    } else {
      assert.equal(await automaticDisposition(api, f.admission), undefined);
      assert.equal(f.state.reads, 1);
    }
    const runs = calls.filter(path => /\/actions\/runs\/\d+$/.test(path));
    const expected = Array.from({ length: 5 }, (_, i) => `/repos/${REPOSITORY}/actions/runs/${32 + validPosition - i}`);
    assert.deepEqual(runs, validPosition === 5 ? [...expected, expected.at(-1)] : expected);
    assert.equal(calls.filter(path => path.includes('/workflows/3/runs?')).length, 1);
    assert.ok(calls.every(path => !/[?&](?:page|created)=/.test(path)));
  });
}

function fixtureApi(override = () => undefined) {
  const calls = [];
  const api = async path => {
    calls.push(path);
    const replacement = override(path); if (replacement !== undefined) return structuredClone(replacement);
    if (path.includes('/collaborators/')) {
      const login = path.split('/').at(-2);
      return { permission: 'admin', user: { login, id: OPERATORS[login] } };
    }
    if (path.endsWith('/branches/main')) return { commit: { sha: main } };
    if (path.includes('/compare/')) return { status: 'ahead', merge_base_commit: { sha: path.split('/').at(-1).split('...')[0] } };
    if (path.includes('/commits/')) return { sha, commit: { tree: { sha: tree } } };
    if (/\/workflows\/[^/]+\.yml$/.test(path)) {
      const file = path.split('/').at(-1);
      return { id: file === 'verify.yml' ? 1 : 2, path: `.github/workflows/${file}`, state: 'active' };
    }
    if (path.includes('/workflows/1/runs?')) return { total_count: 1, workflow_runs: [{ id: 11, event: 'push' }] };
    if (path.includes('/workflows/2/runs?')) return { total_count: 1, workflow_runs: [{ id: 22, event: 'push' }] };
    if (/\/actions\/runs\/\d+$/.test(path)) {
      const id = Number(path.split('/').at(-1)), workflowId = id === 11 ? 1 : 2;
      return { id, workflow_id: workflowId, path: `.github/workflows/${workflowId === 1 ? 'verify' : 'codeql'}.yml`,
        head_sha: sha, head_branch: 'main', event: 'push', repository: { id: REPOSITORY_ID },
        head_repository: { id: REPOSITORY_ID }, run_attempt: 2, status: 'completed', conclusion: 'success' };
    }
    throw Error(`Unexpected fixture API: ${path}`);
  };
  return Object.assign(api, { calls });
}

test('each named operator can use an exact main SHA; original and rerun actors are independently checked', async () => {
  for (const [login, id] of Object.entries(OPERATORS)) {
    const api = fixtureApi();
    const value = await admitRelease({ ...request(), actor: login, actorId: id }, api);
    assert.equal(value.original.login, login); assert.equal(value.triggeredBy.login, 'arumwu');
    assert.equal(value.sourceTree, tree); assert.equal(value.verification.length, 2);
    assert.ok(api.calls.includes(`/repos/${REPOSITORY}/collaborators/arumwu/permission`));
    assert.ok(api.calls.every(path => !path.includes('status=success') && !path.includes('conclusion=success')));
  }
});

test('dispatch rejects fork/branch workflow, aliases, invalid environments and injected inputs', () => {
  for (const patch of [
    { GITHUB_REPOSITORY: 'someone/freedom-platform' }, { GITHUB_REPOSITORY_ID: '2' },
    { GITHUB_EVENT_NAME: 'pull_request' }, { GITHUB_REF: 'refs/heads/feature' },
    { GITHUB_WORKFLOW_REF: `${REPOSITORY}/.github/workflows/shared-release.yml@refs/heads/other` },
    { CONTROLLER_SHA: 'main' }, { RELEASE_SHA: 'main' }, { RELEASE_SHA: '$(id)' },
    { RELEASE_TARGET: 'production' }, { RELEASE_MODE: 'rollback' },
    { GITHUB_RUN_ID: '1\nother=value' }, { GITHUB_RUN_ATTEMPT: '0' }, { GITHUB_ACTOR_ID: 'NaN' },
  ]) assert.throws(() => requestFromEnvironment({ ...environment(), ...patch }));
});

test('renamed/replaced or revoked accounts and unapproved rerun actors cannot release', async () => {
  for (const patch of [{ actor: 'someone' }, { triggeringActor: 'someone' }, { actorId: 1 }])
    await assert.rejects(admitRelease({ ...request(), ...patch }, fixtureApi()));
  for (const permission of ['read', 'triage', 'none']) {
    await assert.rejects(admitRelease(request(), fixtureApi(path => path.includes('/collaborators/arumwu/')
      ? { permission, user: { login: 'arumwu', id: OPERATORS.arumwu } } : undefined)),
    { code: 'release_operator_permission_missing' });
  }
  await assert.rejects(admitRelease(request(), fixtureApi(path => path.includes('/collaborators/arumwu/')
    ? { permission: 'admin', user: { login: 'arumwu', id: 999 } } : undefined)));
});

test('unmerged source, unmerged controller and incorrect Git tree evidence fail admission', async () => {
  for (const patch of [{ status: 'diverged' }, { status: 'behind' }, { merge_base_commit: { sha: tree } }]) {
    await assert.rejects(admitRelease(request(), fixtureApi(path => path.includes('/compare/')
      ? { status: 'ahead', merge_base_commit: { sha }, ...patch } : undefined)), { code: 'release_source_not_merged_main' });
  }
  await assert.rejects(admitRelease(request(), fixtureApi(path => path.includes('/commits/')
    ? { sha: main, commit: { tree: { sha: tree } } } : undefined)), { code: 'release_source_identity_invalid' });
});

test('same-name/wrong-repository/PR/rerun CI evidence never counts as exact-source main success', async () => {
  const baseline = await fixtureApi()(`/repos/${REPOSITORY}/actions/runs/11`);
  for (const patch of [{ workflow_id: 77 }, { path: '.github/workflows/forged.yml' }, { head_sha: main },
    { head_branch: 'feature' }, { event: 'pull_request' }, { repository: { id: 2 } },
    { head_repository: { id: 2 } }, { run_attempt: 0 }, { status: 'in_progress' },
    { conclusion: 'failure' }, { conclusion: 'cancelled' }, { conclusion: 'skipped' }]) {
    await assert.rejects(admitRelease(request(), fixtureApi(path => path.endsWith('/actions/runs/11')
      ? { ...baseline, ...patch } : undefined)));
  }
});

test('release accepts main manual checks, excludes scheduled and PR results and binds the event to its run', async () => {
  const baseline = await fixtureApi()(`/repos/${REPOSITORY}/actions/runs/11`);
  function manualApi(events, patch = {}) {
    return fixtureApi(path => path.includes('/workflows/1/runs?')
      ? { total_count: events.length, workflow_runs: events.map((event, index) => ({ id: 31 + index, event })) }
      : path.endsWith('/actions/runs/32')
        ? { ...baseline, id: 32, event: 'workflow_dispatch', ...patch } : undefined);
  }
  const events = ['push', 'workflow_dispatch', 'schedule', 'pull_request'];
  const accepted = await admitRelease(request(), manualApi(events));
  assert.equal(accepted.verification[0].runId, 32);
  for (const patch of [{ event: 'push' }, { head_branch: 'other' }, { head_sha: main },
      { conclusion: 'failure' }, { status: 'in_progress', conclusion: null }]) {
    await assert.rejects(admitRelease(request(), manualApi(events, patch)));
  }
  await assert.rejects(admitRelease(request(), manualApi(['schedule','pull_request'])),
    { code: 'release_verification_unavailable' });
});

test('newer pending CI defeats an older success; absent and truncated run listings fail closed', async () => {
  const api = fixtureApi(path => path.includes('/workflows/1/runs?')
    ? { total_count: 2, workflow_runs: [{ id: 11, event: 'push' }, { id: 33, event: 'push' }] }
    : path.endsWith('/actions/runs/33') ? { id: 33, status: 'queued' } : undefined);
  await assert.rejects(admitRelease(request(), api)); assert.ok(api.calls.some(path => path.endsWith('/runs/33')));
  for (const listing of [{ total_count: 0, workflow_runs: [] }, { total_count: 101, workflow_runs: [{ id: 11, event: 'push' }] },
    { total_count: 2, workflow_runs: [{ id: 11, event: 'push' }] }]) {
    await assert.rejects(admitRelease(request(), fixtureApi(path => path.includes('/workflows/1/runs?') ? listing : undefined)),
      { code: 'release_verification_unavailable' });
  }
});

test('deployment is disabled by default and accepts only the configured digest-pinned operator', () => {
  const good = { RELEASE_ENABLED: 'true', RELEASE_OPERATOR_IMAGE: installation.image, RELEASE_CONFIG_SHA256: installation.configSha256 };
  assert.deepEqual(admitInstallation(good), installation);
  for (const patch of [{ RELEASE_ENABLED: '' }, { RELEASE_ENABLED: 'false' }, { RELEASE_ENABLED: 'TRUE' },
    { RELEASE_OPERATOR_IMAGE: 'ghcr.io/freetwai/freedom-release-operator:latest' },
    { RELEASE_OPERATOR_IMAGE: installation.image.replace('freetwai', 'someone') }, { RELEASE_CONFIG_SHA256: '' }])
    assert.throws(() => admitInstallation({ ...good, ...patch }));
});

function stagingFixture() {
  const original = { login: 'teddashh', id: OPERATORS.teddashh }, triggeredBy = { login: 'arumwu', id: OPERATORS.arumwu };
  const runId = 33, runAttempt = 2;
  const deployment = { id: 1, sha, environment: 'staging-next', payload: {
    format: 'freedom.shared-release/v1', operatorImage: installation.image, configSha256: '3'.repeat(64),
    controllerSha: main, runId, runAttempt, actor: original, triggeredBy } };
  const run = { id: runId, run_attempt: runAttempt, workflow_id: 3, path: '.github/workflows/shared-release.yml',
    event: 'workflow_dispatch', repository: { id: REPOSITORY_ID }, head_repository: { id: REPOSITORY_ID },
    head_branch: 'main', head_sha: main, status: 'completed', conclusion: 'success', actor: original,
    triggering_actor: triggeredBy, run_started_at: new Date(0).toISOString(), updated_at: new Date(120000).toISOString() };
  const jobs = ['admission', 'deploy'].map(name => ({ name, run_id: runId, run_attempt: runAttempt,
    head_sha: main, status: 'completed', conclusion: 'success', steps: [
      { name: 'Execute the installed environment operator', status: 'completed', conclusion: 'success' },
      { name: 'Save public release receipt', status: 'completed', conclusion: 'success' }] }));
  const artifact = { id: 81, name: `release-result-${runId}-${runAttempt}`, expired: false, digest: 'sha256:' + '4'.repeat(64),
    size_in_bytes: 500, workflow_run: { id: runId, repository_id: REPOSITORY_ID, head_repository_id: REPOSITORY_ID,
      head_sha: main, head_branch: 'main' } };
  const receipt = { ...request(), format: 'freedom.shared-release/v1', status: 'passed',
    providerOutcome: 'release_and_recovery_confirmed', operatorEvidence: 'validated-seven-phases/v1',
    sourceTree: tree, target: 'staging-next', mode: 'deploy', runId, runAttempt, deploymentId: 1,
    operatorImage: installation.image, configSha256: deployment.payload.configSha256, original, triggeredBy,
    completedAt: new Date(90000).toISOString(), phases: resultFixture().phases.map(({ name, status, startedAt, completedAt }) =>
      ({ name, status, startedAt, completedAt })) };
  const state = { deployment, run, jobs, artifact, receipt, statuses: [{ state: 'success',
    log_url: `https://github.com/${REPOSITORY}/actions/runs/${runId}/attempts/${runAttempt}` }],
    artifacts: [artifact], deployments: [deployment], reads: 0, calls: [] };
  const api = async path => {
    state.calls.push(path);
    if (path.includes('/deployments?')) return state.deployments;
    if (path.includes('/statuses?')) return state.statuses;
    if (path.endsWith('/workflows/shared-release.yml')) return { id: 3, path: '.github/workflows/shared-release.yml', state: 'active' };
    if (path.endsWith('/actions/runs/33')) return state.run;
    if (path.includes('/compare/')) return { status: 'ahead', merge_base_commit: { sha: main } };
    if (path.includes('/jobs?')) return { total_count: state.jobs.length, jobs: state.jobs };
    if (path.includes('/artifacts?')) return { total_count: state.artifacts.length, artifacts: state.artifacts };
    throw Error('Unexpected staging fixture path');
  };
  api.readArtifact = async actual => { state.reads++; assert.equal(actual.id, state.artifact.id); return state.receipt; };
  return { state, api, admission: { ...request(), target: 'next', sourceTree: tree, mainShaObserved: main } };
}

test('production authenticates latest staging workflow, exact attempt, controller, artifact and all successful phases', async () => {
  const { api, state, admission } = stagingFixture();
  assert.deepEqual(await requireStaging(api, admission, installation), { deploymentId: 1, runId: 33, runAttempt: 2,
    controllerSha: main, artifactId: 81, artifactDigest: state.artifact.digest });
  assert.equal(state.reads, 1);
  assert.equal(state.calls.filter(path => path.endsWith('/actions/runs/33')).length, 2);
  assert.equal(state.calls.filter(path => path.includes('/deployments?')).length, 2);
});

function automaticStagingFixture() {
  const f = stagingFixture(), marker = { triggerRunId: 11, triggerRunAttempt: 2 };
  Object.assign(f.admission, { runId: 33, runAttempt: 2, automatic: marker });
  f.state.deployment.payload.automatic = marker;
  Object.assign(f.state.run, { event: 'workflow_run', status: 'in_progress', conclusion: null });
  f.state.jobs[1].completed_at = new Date(120000).toISOString();
  f.state.jobs.push({ ...f.state.jobs[0], name: 'production', status: 'in_progress', conclusion: null });
  f.state.artifact.name += '-staging-next';
  Object.assign(f.state.receipt, { automatic: marker, releaseKind: 'independent',
    providerOutcome: 'release_confirmed', operatorEvidence: 'validated-independent-release/v1',
    phases: f.state.receipt.phases.filter(phase => !phase.name.startsWith('backup-')) });
  return f;
}

test('automatic production requires the completed staging job and its receipt in the same active run/attempt', async () => {
  const f = automaticStagingFixture();
  assert.equal((await requireStaging(f.api, f.admission, installation)).artifactId, 81);
  for (const mutate of [
    f => { f.admission.runId++; }, f => { f.admission.runAttempt++; },
    f => { f.state.jobs[1].status = 'in_progress'; }, f => { f.state.jobs[1].conclusion = 'failure'; },
    f => { f.state.jobs[2].conclusion = 'skipped'; }, f => { f.state.jobs[1].completed_at = new Date(0).toISOString(); },
    f => { f.state.receipt.releaseKind = undefined; }, f => { f.state.receipt.phases.pop(); },
    f => { f.state.receipt.automatic = { triggerRunId: 22, triggerRunAttempt: 1 }; },
    f => { f.state.run.status = 'completed'; f.state.run.conclusion = 'failure'; },
    f => { f.state.artifact.name = 'release-result-33-2-next'; },
    f => { f.state.deployment.payload.operatorImage = installation.image.replace(/d/g, 'e'); },
  ]) {
    const f = automaticStagingFixture(); mutate(f);
    await assert.rejects(requireStaging(f.api, f.admission, installation));
  }
  const manual = stagingFixture();
  manual.state.jobs.push({ ...manual.state.jobs[0], name: 'production', conclusion: 'skipped' });
  assert.equal((await requireStaging(manual.api, manual.admission, installation)).artifactId, 81);
});

test('matching caller-written Deployment and success without a trusted workflow/artifact never authorize production', async () => {
  const { state, admission } = stagingFixture();
  const manufactured = async path => path.includes('/statuses?') ? state.statuses
    : path.includes('/deployments?') ? state.deployments : {};
  await assert.rejects(requireStaging(manufactured, admission, installation), { code: 'release_staging_workflow_invalid' });
  const fixture = stagingFixture(); fixture.state.artifacts = [];
  await assert.rejects(requireStaging(fixture.api, fixture.admission, installation), { code: 'release_staging_artifact_invalid' });
});

test('wrong workflow, branch, repository, event, controller, actors and changed rerun cannot authenticate staging', async () => {
  for (const patch of [{ workflow_id: 77 }, { path: '.github/workflows/forged.yml' }, { event: 'push' },
    { head_branch: 'other' }, { head_sha: sha }, { repository: { id: 2 } }, { head_repository: { id: 2 } },
    { run_attempt: 3 }, { status: 'in_progress' }, { conclusion: 'failure' },
    { actor: { login: 'someone', id: 999 } }, { triggering_actor: { login: 'arumwu', id: 999 } }]) {
    const fixture = stagingFixture(); Object.assign(fixture.state.run, patch);
    await assert.rejects(requireStaging(fixture.api, fixture.admission, installation), { code: 'release_staging_run_invalid' });
    assert.equal(fixture.state.reads, 0);
  }
});

test('plan-only/skipped execution, stale/wrong-run/expired or duplicate artifacts cannot supply staging evidence', async () => {
  const mutations = [state => { state.jobs[1].conclusion = 'skipped'; },
    state => { state.jobs[1].steps[0].conclusion = 'skipped'; }, state => { state.jobs[0].run_attempt = 1; },
    state => { state.artifact.workflow_run.id = 44; }, state => { state.artifact.workflow_run.head_sha = sha; },
    state => { state.artifact.workflow_run.repository_id = 2; }, state => { state.artifact.name = 'release-result-33-1'; },
    state => { state.artifact.expired = true; }, state => { delete state.artifact.digest; },
    state => { state.artifacts.push({ ...state.artifact, id: 82 }); }];
  for (const mutate of mutations) {
    const fixture = stagingFixture(); mutate(fixture.state);
    await assert.rejects(requireStaging(fixture.api, fixture.admission, installation)); assert.equal(fixture.state.reads, 0);
  }
});

test('artifact receipt must bind the deployment, source, operator, config, actors and seven ordered completed phases', async () => {
  for (const patch of [{ status: 'plan_passed' }, { providerOutcome: 'unknown_until_confirmed' }, { operatorEvidence: undefined },
    { sourceSha: main }, { sourceTree: sha }, { controllerSha: sha }, { target: 'next' }, { mode: 'plan' },
    { mode: 'check' }, { status: 'checks_passed' },
    { runId: 44 }, { runAttempt: 1 }, { deploymentId: 2 }, { operatorImage: 'other' }, { configSha256: '0'.repeat(64) },
    { original: { login: 'Hao0321', id: OPERATORS.Hao0321 } }, { phases: [] }, { completedAt: new Date(0).toISOString() }]) {
    const fixture = stagingFixture(); Object.assign(fixture.state.receipt, patch);
    await assert.rejects(requireStaging(fixture.api, fixture.admission, installation), { code: 'release_staging_receipt_invalid' });
  }
  for (const mutate of [phases => phases.reverse(), phases => { phases[2].status = 'failed'; },
    phases => { phases[4].startedAt = new Date(0).toISOString(); }]) {
    const fixture = stagingFixture(); mutate(fixture.state.receipt.phases);
    await assert.rejects(requireStaging(fixture.api, fixture.admission, installation), { code: 'release_staging_receipt_invalid' });
  }
});

test('newer failed staging and a rerun started while reading the artifact defeat prior success', async () => {
  const fixture = stagingFixture(); fixture.state.deployments.push({ ...fixture.state.deployment, id: 2 });
  fixture.state.statuses = [{ state: 'failure' }];
  await assert.rejects(requireStaging(fixture.api, fixture.admission, installation), { code: 'release_staging_not_successful' });
  const rerun = stagingFixture();
  rerun.api.readArtifact = async () => { rerun.state.run.run_attempt++; return rerun.state.receipt; };
  await assert.rejects(requireStaging(rerun.api, rerun.admission, installation), { code: 'release_staging_run_invalid' });
  const newer = stagingFixture();
  newer.api.readArtifact = async () => { newer.state.deployments.push({ ...newer.state.deployment, id: 2 }); return newer.state.receipt; };
  await assert.rejects(requireStaging(newer.api, newer.admission, installation), { code: 'release_staging_evidence_changed' });
});

function resultFixture(admission = request(), requestSha256 = 'e'.repeat(64)) {
  const phases = PHASES.map((name, i) => ({ name, status: 'passed',
    startedAt: new Date(i * 10_000).toISOString(), completedAt: new Date(i * 10_000 + 1000).toISOString() }));
  Object.assign(phases[0], { leaseHeld: true, sourceCompatible: true, retainedFloorVerified: true,
    flagsPreserved: true, previousSourceSha: main });
  for (const [i, sourceSha] of [[1, main], [5, sha]]) Object.assign(phases[i], { sourceSha,
    archiveSha256: 'f'.repeat(64), remoteReadback: 'verified', restore: 'database_and_objects_restored',
    cleanupVerified: true, exposure: 'quarantine' });
  Object.assign(phases[2], { outcome: 'committed', ledgerVerified: true, runtimeGrantsVerified: true });
  Object.assign(phases[3], { sourceSha: sha, providerConfirmed: true });
  Object.assign(phases[4], { sourceSha: sha, statusCode: 200, schemaVerified: true, smokePassed: true });
  Object.assign(phases[6], { scheduledBackupsVerified: true, cleanupVerified: true,
    leaseReleased: true, retainedFloorAdvanced: true });
  return { format: 'freedom.shared-release-operator-result/v1', requestSha256,
    sourceSha: admission.sourceSha, target: admission.target, runId: admission.runId,
    runAttempt: admission.runAttempt, operatorImage: installation.image, configSha256: installation.configSha256, phases };
}

test('successful operator evidence is projected to a fixed public allowlist', () => {
  const result = resultFixture(); result.secret = 'never publish me'; result.phases[2].databaseUrl = 'private';
  const published = validateOperatorResult(result, request(), installation, 'e'.repeat(64));
  assert.equal(published.length, 7); assert.ok(!JSON.stringify(published).includes('private'));
  assert.deepEqual(Object.keys(published[0]), ['name', 'status', 'startedAt', 'completedAt']);
});

test('missing restore/cleanup/floor/grants/health/schedule evidence and uncertain migration cannot pass', () => {
  const changes = [
    [0, { leaseHeld: false }], [0, { retainedFloorVerified: false }], [0, { flagsPreserved: false }],
    [1, { remoteReadback: 'not_run' }], [1, { restore: 'database_only' }], [1, { cleanupVerified: false }],
    [1, { sourceSha: sha }], [1, { exposure: 'public' }], [2, { outcome: 'unknown' }],
    [2, { runtimeGrantsVerified: false }], [3, { providerConfirmed: false }],
    [4, { sourceSha: main }], [4, { statusCode: 500 }], [4, { schemaVerified: false }],
    [5, { restore: 'not_run' }], [6, { scheduledBackupsVerified: false }],
    [6, { leaseReleased: false }], [6, { retainedFloorAdvanced: false }],
  ];
  for (const [index, patch] of changes) {
    const result = resultFixture(); Object.assign(result.phases[index], patch);
    assert.throws(() => validateOperatorResult(result, request(), installation, 'e'.repeat(64)));
  }
});

test('receipts from another attempt/source/operator/config or with out-of-order phases are rejected', () => {
  for (const patch of [{ sourceSha: main }, { target: 'next' }, { runId: 999 }, { runAttempt: 1 },
    { operatorImage: 'other' }, { requestSha256: '0'.repeat(64) }, { configSha256: '0'.repeat(64) },
    { phases: [] }, { phases: [...resultFixture().phases].reverse() }]) {
    assert.throws(() => validateOperatorResult({ ...resultFixture(), ...patch }, request(), installation, 'e'.repeat(64)));
  }
  const result = resultFixture(); result.phases[2].startedAt = result.phases[0].startedAt;
  assert.throws(() => validateOperatorResult(result, request(), installation, 'e'.repeat(64)));
});

test('failed progress reports identify the phase without publishing arbitrary operator diagnostics', () => {
  const value = resultFixture(); value.phases = value.phases.slice(0, 3);
  Object.assign(value.phases[2], { status: 'failed', error: 'private-token' });
  const progress = operatorProgress(value, request(), installation, 'e'.repeat(64));
  assert.deepEqual(progress.at(-1), { name: 'migration', reportedStatus: 'failed' });
  assert.ok(!JSON.stringify(progress).includes('private-token'));
  value.phases[0].status = 'running';
  assert.throws(() => operatorProgress(value, request(), installation, 'e'.repeat(64)));
});

test('failed backup progress exposes only bounded stage and cleanup evidence', () => {
  const value = resultFixture(); value.phases = value.phases.slice(0, 2);
  value.phases[1].status = 'failed';
  value.phases[1].backupFailure = { stage: 'capture', code: 'daily_backup_phase_failed', cleanupVerified: true,
    secret: 'private-provider-diagnostic' };
  const failure = operatorProgress(value, request(), installation, 'e'.repeat(64)).at(-1);
  assert.deepEqual(failure, { name: 'backup-before', reportedStatus: 'failed',
    backupFailure: { stage: 'capture', code: 'daily_backup_phase_failed', cleanupVerified: true } });
  value.phases[1].backupFailure.snapshotDump = 'failed';
  assert.equal(operatorProgress(value, request(), installation, 'e'.repeat(64)).at(-1).backupFailure.snapshotDump, 'failed');
  value.phases[1].backupFailure.snapshotDump = 'private-dump-error';
  assert.deepEqual(operatorProgress(value, request(), installation, 'e'.repeat(64)).at(-1), failure);
  for (const patch of [{ stage: 'private-stage' }, { code: 'daily_backup_private_token' }, { cleanupVerified: 'true' }]) {
    const changed = structuredClone(value); Object.assign(changed.phases[1].backupFailure, patch);
    assert.deepEqual(operatorProgress(changed, request(), installation, 'e'.repeat(64)).at(-1),
      { name: 'backup-before', reportedStatus: 'failed' });
  }
});

async function operatorFixture(t, outcome = 'passed') {
  const root = await mkdtemp(join(tmpdir(), 'freedom-shared-release-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = join(root, 'source'), temporaryRoot = join(root, 'work');
  await mkdir(source); await mkdir(temporaryRoot);
  const calls = [], credentials = { cloudflareApiToken: 'fixture-token', migrationDatabaseUrl: 'fixture-db', runtimeDatabaseUrl: 'fixture-runtime', backupDatabaseUrl: 'fixture-backup',
    stagingAccessClientId: 'fixture-access-id', stagingAccessClientSecret: 'fixture-access-secret' };
  const registry = { username: 'teddashh', token: 'fixture-registry-secret' };
  const run = async (cmd, args, timeout, options) => {
    if (args[0] === '--config') {
      assert.equal((await stat(args[1])).mode & 0o777, 0o700);
      if (args[2] === 'login') assert.equal(options.input, registry.token);
      else assert.equal(options, undefined);
    }
    calls.push([cmd, ...args]);
    if (args[0] === 'run') {
      await assert.rejects(stat(join(temporaryRoot, 'registry')), { code: 'ENOENT' });
      const input = await readFile(join(temporaryRoot, 'input/request.json'), 'utf8');
      assert.equal((await stat(join(temporaryRoot, 'input/credentials.json'))).mode & 0o777, 0o600);
      assert.deepEqual(JSON.parse(await readFile(join(temporaryRoot, 'input/credentials.json'), 'utf8')), credentials);
      if (outcome.startsWith('interrupted')) throw Error('secret token in provider error');
      if (outcome === 'symlink') await symlink(join(temporaryRoot, 'input/credentials.json'), join(temporaryRoot, 'output/result.json'));
      else await writeFile(join(temporaryRoot, 'output/result.json'), JSON.stringify(resultFixture(request(), hash(input))));
    }
    if (args[0] === 'rm' && outcome.endsWith('cleanup-failed')) throw Error('cleanup failure');
    if (args[2] === 'pull' && outcome === 'pull-failed') throw Error('pull failure');
  };
  return { calls, root, temporaryRoot, options: { admission: request(), installation, sourceRoot: source,
    temporaryRoot, config, credentials, registry, run } };
}

test('one operator process owns the whole release; no credentials enter argv, host mounts or artifacts', async t => {
  const fixture = await operatorFixture(t);
  assert.equal((await runOperator(fixture.options)).length, 7);
  assert.deepEqual(fixture.calls.map(call => call[1] === '--config' ? call[3] : call[1]), ['login', 'pull', 'run', 'rm']);
  assert.ok(!JSON.stringify(fixture.calls).includes('fixture-token'));
  assert.ok(!JSON.stringify(fixture.calls).includes('fixture-registry-secret'));
  assert.ok(!JSON.stringify(fixture.calls).includes('docker.sock'));
  await assert.rejects(stat(join(fixture.temporaryRoot, 'input')));
  await assert.rejects(stat(join(fixture.temporaryRoot, 'output')));
  await assert.rejects(stat(join(fixture.temporaryRoot, 'work')));
  const args = operatorCommand(installation.image, '/source', '/private', '/output', 'release-fixture', '/disk-work');
  assert.ok(args.includes('--read-only')); assert.ok(args.includes('--cap-drop=ALL'));
  assert.ok(args.includes('type=bind,src=/source,dst=/release/source,readonly'));
  assert.ok(args.includes('type=bind,src=/disk-work,dst=/release/work'));
});

test('an interrupted release is not retried and private input/output are removed', async t => {
  const fixture = await operatorFixture(t, 'interrupted');
  await assert.rejects(runOperator(fixture.options));
  assert.deepEqual(fixture.calls.map(call => call[1] === '--config' ? call[3] : call[1]), ['login', 'pull', 'run', 'rm']);
  await assert.rejects(stat(join(fixture.temporaryRoot, 'input')));
  await assert.rejects(stat(join(fixture.temporaryRoot, 'output')));
  await assert.rejects(stat(join(fixture.temporaryRoot, 'work')));
});

test('private registry login and pull failures remove credentials and cannot start an operator', async t => {
  for (const failing of ['login', 'pull']) {
    const fixture = await operatorFixture(t), calls = [];
    await assert.rejects(pullOperatorImage({ image: installation.image, temporaryRoot: fixture.temporaryRoot,
      registry: fixture.options.registry, run: async (command, args, timeout, options) => {
        calls.push(args[2]);
        assert.equal(command, 'docker');
        if (args[2] === 'login') {
          assert.equal(options.input, fixture.options.registry.token);
          await writeFile(join(args[1], 'config.json'), 'synthetic private registry credentials');
        } else assert.equal(args.at(-1), installation.image);
        if (args[2] === failing) throw Error('private provider error with token');
      } }), { code: 'release_registry_pull_failed', message: 'release_registry_pull_failed' });
    assert.deepEqual(calls, failing === 'login' ? ['login'] : ['login', 'pull']);
    await assert.rejects(stat(join(fixture.temporaryRoot, 'registry')), { code: 'ENOENT' });
  }
});

test('registry input is validated before login; quiet subprocess sends token only through stdin', async t => {
  const fixture = await operatorFixture(t); let calls = 0;
  for (const patch of [{ image: 'ghcr.io/other/image:latest' }, { registry: undefined },
    { registry: { username: 'teddashh', token: 'bad\nheader' } }, { registry: { username: '--invalid', token: '' } }]) {
    await assert.rejects(pullOperatorImage({ image: installation.image, temporaryRoot: fixture.temporaryRoot,
      registry: fixture.options.registry, run: async () => { calls++; }, ...patch }));
  }
  assert.equal(calls, 0);
  const program = "let value='';process.stdin.on('data',b=>value+=b);process.stdin.on('end',()=>{"
    + "if(value!=='synthetic-stdin-token'||Object.keys(process.env).some(k=>/TOKEN|DOCKER_CONFIG/.test(k)))process.exit(1);});";
  await quietCommand(process.execPath, ['-e', program], 5000, { input: 'synthetic-stdin-token' });
});

test('remote PostgreSQL credentials bind the expected role/database and require full TLS verification', () => {
  const target = { database: 'fp_target', role: 'fp_target_backup' };
  const uri = 'postgresql://fp_target_backup:fixture-password@db.example.invalid:5432/fp_target?sslmode=verify-full';
  const env = remotePostgresEnvironment(uri, target);
  assert.equal(env.PGSSLMODE, 'verify-full'); assert.equal(env.PGSSLROOTCERT, 'system');
  assert.equal(env.PGDATABASE, 'fp_target'); assert.equal(env.PGUSER, 'fp_target_backup');
  const login = 'fp_target_backup.branch-fixture';
  const branched = uri.replace('fp_target_backup:', login + ':');
  assert.equal(remotePostgresEnvironment(branched, { ...target, login }).PGUSER, login);
  assert.throws(() => remotePostgresEnvironment(branched, target));
  assert.throws(() => remotePostgresEnvironment(branched.replace('branch-fixture', 'other-branch'), { ...target, login }));
  for (const bad of [uri.replace('verify-full', 'require'), uri.replace('verify-full', 'disable'),
    uri.replace('/fp_target?', '/other?'), uri.replace('fp_target_backup:', 'other:'),
    uri + '&options=-csearch_path=other', uri + '&host=elsewhere', uri + '&sslmode=disable', uri + '#fragment',
    'postgresql://fp_target_backup:%xx@db.example.invalid:5432/fp_target?sslmode=verify-full', 'postgresql://fp_target_backup:%00@db.example.invalid:5432/fp_target?sslmode=verify-full'])
    assert.throws(() => remotePostgresEnvironment(bad, target));
});

test('native process output is bounded, private, create-only and does not expose provider stderr', async t => {
  const root = await mkdtemp(join(tmpdir(), 'fp-process-')); t.after(() => rm(root, { recursive: true, force: true }));
  const output = join(root, 'dump');
  const result = await runPostgresProcess(process.execPath, ['-e', "process.stdout.write('PGDMPfixture')"], { output, maxBytes: 1024 });
  assert.equal(result.prefix, 'PGDMP'); assert.equal(result.sha256, hash('PGDMPfixture'));
  assert.equal(result.text, undefined); assert.equal((await stat(output)).mode & 0o777, 0o600);
  await assert.rejects(runPostgresProcess(process.execPath, ['-e', "process.stdout.write('overwritten')"], { output }), { code: 'EEXIST' });
  assert.equal(await readFile(output, 'utf8'), 'PGDMPfixture');
  await assert.rejects(runPostgresProcess(process.execPath, ['-e', "process.stderr.write('private-password');process.exit(1)"], {}),
    { code: 'release_pg_process_failed', message: 'release_pg_process_failed' });
  await assert.rejects(runPostgresProcess(process.execPath, ['-e', "process.stdout.write('x'.repeat(4096))"], { maxBytes: 1024 }),
    { code: 'release_pg_output_limit' });
});

test('native process timeouts and aborts terminate the owned process without an automatic retry', async t => {
  const root = await mkdtemp(join(tmpdir(), 'fp-process-stop-')); t.after(() => rm(root, { recursive: true, force: true }));
  const output = join(root, 'pid');
  await assert.rejects(runPostgresProcess(process.execPath, ['-e', 'process.stdout.write(String(process.pid));setInterval(()=>{},1000)'],
    { output, timeoutMs: 300 }), { code: 'release_pg_process_timeout' });
  const pid = Number(await readFile(output, 'utf8')); assert.ok(pid > 0);
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
  const controller = new AbortController(); controller.abort();
  await assert.rejects(runPostgresProcess(process.execPath, ['-e', 'process.exit(0)'], { signal: controller.signal }));
  await assert.rejects(runPostgresProcess(process.execPath, ['-e', 'process.exit(0)'], { connection: { PGOPTIONS: 'unsafe' } }),
    { code: 'release_pg_environment_invalid' });
});

test('native dump rejects malformed snapshot identities and mismatched targets before opening a process', async () => {
  let calls = 0; const execute = async () => { calls++; throw Error('unexpected process'); };
  for (const snapshotId of ['', '--help', '1;DROP TABLE t', '1-1-0', '$(id)'])
    await assert.rejects(writeSnapshotDump({ binDirectory: '/usr/local/bin', connection: { PGDATABASE: 'fp_target' },
      input: { database: 'fp_target', schema: 'public', snapshotId }, execute }), { code: 'release_pg_snapshot_invalid' });
  await assert.rejects(writeSnapshotDump({ binDirectory: '/usr/local/bin', connection: { PGDATABASE: 'other' },
    input: { database: 'fp_target', schema: 'public', snapshotId: '00000001-00000001-1' }, execute }));
  assert.equal(calls, 0);
});

test('receipt symlinks and failed container cleanup cannot yield successful releases', async t => {
  for (const outcome of ['symlink', 'cleanup-failed', 'interrupted-cleanup-failed', 'pull-failed']) {
    const fixture = await operatorFixture(t, outcome);
    await assert.rejects(runOperator(fixture.options), outcome.endsWith('cleanup-failed')
      ? { code: 'release_operator_cleanup_unconfirmed' } : undefined);
    await assert.rejects(stat(join(fixture.temporaryRoot, 'input')));
    if (outcome.endsWith('cleanup-failed')) assert.equal((await stat(join(fixture.temporaryRoot, 'work'))).mode & 0o777, 0o700);
    else await assert.rejects(stat(join(fixture.temporaryRoot, 'work')));
    if (outcome === 'pull-failed') assert.deepEqual(fixture.calls.map(call => call[3]), ['login', 'pull']);
  }
});

const cfConfig = { accountId: '1'.repeat(32), target: 'staging-next', mediaBucket: 'fixture-media',
  backupBucket: 'fixture-backup', token: 'fixture-provider-token' };
const cfJson = result => Response.json({ success: true, result });
const setId = '11111111-1111-4111-8111-111111111111';

test('Cloudflare reads stay on the fixed provider and reject redirects/errors without exposing private responses', async () => {
  const calls = [];
  const transport = createCloudflareRecoveryTransport({ ...cfConfig, fetchImpl: async (url, options) => {
    calls.push({ url, options }); return new Response('private-provider-diagnostic', { status: 403 });
  } });
  await assert.rejects(transport.readWorkerState(), { code: 'release_cloudflare_read_failed', message: 'release_cloudflare_read_failed' });
  assert.equal(calls.length, 1); assert.equal(calls[0].options.redirect, 'error');
  assert.equal(calls[0].url, `https://api.cloudflare.com/client/v4/accounts/${cfConfig.accountId}/workers/scripts/freedom-platform-staging-next/settings`);
  assert.throws(() => createCloudflareRecoveryTransport({ ...cfConfig, mediaBucket: '../other' }));
  assert.throws(() => createCloudflareRecoveryTransport({ ...cfConfig, backupBucket: cfConfig.mediaBucket }));
  await assert.rejects(boundedResponseBytes(new Response('oversized'), 2), { code: 'release_cloudflare_response_limit' });
});

test('Worker observation requires an exact release and keeps flags/bindings in a stable comparison digest', async () => {
  let bindings = [{ name: 'FREEDOM_RELEASE_SHA', type: 'plain_text', text: sha },
    { name: 'FEATURE_CHECKOUT', type: 'plain_text', text: 'false' }, { name: 'PRIVATE_TOKEN', type: 'secret_text' }];
  const transport = createCloudflareRecoveryTransport({ ...cfConfig, fetchImpl: async () => cfJson({ bindings }) });
  const before = await transport.readWorkerState(); assert.equal(before.sourceSha, sha);
  bindings = [...bindings].reverse().map(binding => ({ ...binding,
    ...(binding.name === 'FREEDOM_RELEASE_SHA' ? { text: main } : {}) }));
  const after = await transport.readWorkerState(); assert.equal(after.sourceSha, main);
  assert.equal(after.bindingsSha256, before.bindingsSha256);
  bindings.find(binding => binding.name === 'FEATURE_CHECKOUT').text = 'true';
  assert.notEqual((await transport.readWorkerState()).bindingsSha256, before.bindingsSha256);
  bindings.push({ name: 'FREEDOM_ASSET_MAINTENANCE_ENABLED', type: 'plain_text', text: 'true' });
  await assert.rejects(transport.readWorkerState(), { code: 'release_worker_maintenance_enabled' });
  bindings = [{ name: 'FREEDOM_RELEASE_SHA', type: 'plain_text', text: 'main' }];
  await assert.rejects(transport.readWorkerState(), { code: 'release_worker_source_invalid' });
  bindings = [null]; await assert.rejects(transport.readWorkerState(), { code: 'release_worker_bindings_invalid' });
});

test('source media is read-only and full bytes must match its metadata before entering the backup', async () => {
  const key = 'assets/fixture', bytes = Buffer.from('media-bytes'); let corrupt = false, queried = 0;
  const transport = createCloudflareRecoveryTransport({ ...cfConfig, fetchImpl: async (url, options) => {
    assert.equal(options.method, 'GET'); queried++;
    if (url.includes('?')) {
      assert.equal(new URL(url).searchParams.get('prefix'), key);
      return cfJson([{ key, size: bytes.length, etag: 'fixture-etag', http_metadata: { contentType: 'image/webp' },
        custom_metadata: { format: 'freedom.asset/v1', sha256: hash(bytes), transform_version: 'v1', policy_revision: 'v1' } }]);
    }
    return new Response(corrupt ? Buffer.alloc(bytes.length) : bytes);
  } });
  const store = transport.sourceObjects({ assertObjectKey: value => assert.equal(value, key),
    validateMetadata: metadata => assert.equal(metadata.contentType, 'image/webp') });
  assert.equal(await new Response((await store.get(key)).body).text(), bytes.toString());
  corrupt = true; await assert.rejects(store.get(key), { code: 'release_object_digest_mismatch' });
  const before = queried;
  await assert.rejects(store.putImmutable(), { code: 'release_source_media_readonly' });
  await assert.rejects(store.delete(), { code: 'release_source_media_readonly' });
  await assert.rejects(store.get(key, { offset: 0, length: 1 }), { code: 'release_object_range_unsupported' });
  await assert.rejects(store.get('../other')); assert.equal(queried, before);
});

test('archive publication records durable intent before one PUT, then reads all bytes back without trusting the upload response', async t => {
  const intentDirectory = await diskFixture(t, 'fp-archive-intent-');
  const events = [], original = Buffer.from('sealed-recovery-set'), bytes = Buffer.from(original); let uploaded;
  const fetchImpl = async (url, options) => {
    const file = join(intentDirectory, `staging-next-${setId}.json`);
    const intent = JSON.parse(await readFile(file, 'utf8'));
    assert.equal(intent.sha256, hash(original)); assert.equal(intent.atomicCreateOnly, false);
    assert.equal(intent.automaticRetry, false); assert.equal((await stat(file)).mode & 0o777, 0o600);
    assert.match(url, /\/fixture-backup\/objects\/daily-v2\/staging\/[a-f0-9-]+\.tar$/);
    events.push(options.method);
    if (options.method === 'PUT') { uploaded = Buffer.from(options.body); return new Response('ok'); }
    return uploaded ? new Response(uploaded) : new Response('absent', { status: 404 });
  };
  const transport = createCloudflareRecoveryTransport({ ...cfConfig, fetchImpl });
  const pending = transport.publishArchive({ setId, bytes, intentDirectory });
  bytes.fill(0); const result = await pending;
  assert.deepEqual(events, ['GET', 'PUT', 'GET']);
  assert.deepEqual(uploaded, original); assert.deepEqual(result.bytes, original);
  assert.deepEqual(result.publication, { mode: 'unique_single_writer', atomicCreateOnly: false });
  await assert.rejects(transport.publishArchive({ setId, bytes, intentDirectory }), { code: 'release_archive_retry_forbidden' });
  const restarted = createCloudflareRecoveryTransport({ ...cfConfig, fetchImpl });
  await assert.rejects(restarted.publishArchive({ setId, bytes, intentDirectory }), { code: 'release_archive_intent_exists' });
  assert.equal(events.length, 3);
});

test('existing archive, failed durable intent and lost PUT response cannot cause overwrite or retry', async t => {
  for (const failure of ['exists', 'intent', 'lost-response', 'readback']) {
    const root = await diskFixture(t, 'fp-archive-failure-');
    const intentDirectory = failure === 'intent' ? join(root, 'missing-directory') : root;
    const events = []; let uploaded = false;
    const transport = createCloudflareRecoveryTransport({ ...cfConfig, fetchImpl: async (url, options) => {
      events.push(options.method);
      if (options.method === 'PUT') {
        uploaded = true;
        if (failure === 'lost-response') throw Error('private connection diagnostic');
        return new Response('ok');
      }
      if (uploaded) return new Response('bad');
      return new Response('existing', { status: failure === 'exists' ? 200 : 404 });
    } });
    const args = { setId, bytes: Buffer.from('tar'), intentDirectory };
    const codes = { exists: 'release_archive_key_not_absent', intent: 'release_archive_intent_failed',
      'lost-response': 'release_archive_upload_unknown', readback: 'release_archive_readback_mismatch' };
    await assert.rejects(transport.publishArchive(args), codes[failure] ? { code: codes[failure] } : undefined);
    await assert.rejects(transport.publishArchive(args), { code: 'release_archive_retry_forbidden' });
    assert.deepEqual(events, failure === 'readback' ? ['GET', 'PUT', 'GET']
      : failure === 'lost-response' ? ['GET', 'PUT'] : failure === 'intent' ? [] : ['GET']);
  }
});

test('public health retries only bounded unauthenticated GETs and requires the selected exact source', async () => {
  const observations = [], calls = [], waits = [];
  const result = await waitForPublicRelease({ target: 'next', sourceSha: sha,
    sleep: async ms => waits.push(ms), record: async value => observations.push(value),
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return Response.json({ status: 'ok', release_sha: calls.length === 1 ? main : sha, private: 'not-published' });
    } });
  assert.equal(result.attempts, 2); assert.deepEqual(waits, [15000]);
  assert.deepEqual(observations.map(value => value.matched), [false, true]);
  assert.ok(!JSON.stringify(observations).includes('private'));
  for (const { url, options } of calls) {
    assert.equal(url, 'https://freetwai.com/api/v1/health'); assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'error'); assert.equal(options.headers.Authorization, undefined);
  }
  let failed = 0;
  await assert.rejects(waitForPublicRelease({ target: 'next', sourceSha: sha, sleep: async () => {},
    fetchImpl: async () => { failed++; return Response.json({ status: 'ok', release_sha: sha }, { status: 503 }); } }),
  { code: 'release_health_source_not_propagated' });
  assert.equal(failed, 10);
});

test('staging health requires Access credentials only for its fixed origin and never follows a login redirect', async () => {
  const access = { clientId: 'fixture-access-id', clientSecret: 'fixture-access-secret' };
  let requests = 0; const observations = [];
  const fetchImpl = async (url, options) => {
    requests++; assert.equal(url, 'https://staging.freetwai.com/api/v1/health'); assert.equal(options.redirect, 'error');
    assert.equal(options.headers['CF-Access-Client-Id'], access.clientId);
    assert.equal(options.headers['CF-Access-Client-Secret'], access.clientSecret);
    assert.equal(options.headers.Authorization, undefined);
    return requests === 1 ? new Response('private login response', { status: 302, headers: { Location: 'https://other.example' } })
      : Response.json({ status: 'ok', release_sha: sha });
  };
  await assert.rejects(waitForPublicRelease({ target: 'staging-next', sourceSha: sha, fetchImpl }), { code: 'release_staging_access_required' });
  await assert.rejects(waitForPublicRelease({ target: 'next', sourceSha: sha, access, fetchImpl }), { code: 'release_health_access_target_invalid' });
  assert.equal(requests, 0);
  const result = await waitForPublicRelease({ target: 'staging-next', sourceSha: sha, access, fetchImpl,
    sleep: async () => {}, record: async value => observations.push(value) });
  assert.equal(result.attempts, 2); assert.equal(observations[0].matched, false);
  assert.ok(!JSON.stringify(observations).includes('fixture-access'));
});

function zipFixture(entries, symlink = false) {
  return execFileSync('python3', ['-I', '-c', `import io,json,sys,zipfile
value=json.load(sys.stdin); output=io.BytesIO()
with zipfile.ZipFile(output,'w',compression=zipfile.ZIP_DEFLATED) as archive:
 for name,text in value['entries']:
  info=zipfile.ZipInfo(name);info.compress_type=zipfile.ZIP_DEFLATED
  info.external_attr=(0o120777 if value['symlink'] else 0o100600)<<16
  with archive.open(info,'w',force_zip64=True) as stream: stream.write(text.encode())
sys.stdout.buffer.write(output.getvalue())`], { input: JSON.stringify({ entries, symlink }), maxBuffer: 1_000_000 });
}

test('artifact receipt decoding bounds decompression, rejects paths/duplicates/symlinks and never extracts files', () => {
  const bytes = zipFixture([['receipt.json', '{"status":"passed"}']]);
  assert.deepEqual(decodeReceiptArchive(bytes), { status: 'passed' });
  const invalid = [Buffer.from('not zip'), bytes.subarray(0, 35), zipFixture([['../receipt.json', '{}']]),
    zipFixture([['receipt.json', '{}'], ['receipt.json', '{}']]), zipFixture([['receipt.json', '{}']], true),
    zipFixture([['receipt.json', 'x'.repeat(100000)]]), zipFixture([['receipt.json', 'not JSON']])];
  for (const value of invalid) assert.throws(() => decodeReceiptArchive(value), { code: 'release_staging_archive_invalid' });
});

test('GitHub artifact download validates metadata digest and does not forward the job token to the artifact host', async () => {
  const bytes = zipFixture([['receipt.json', '{"status":"passed"}']]);
  const artifact = { id: 81, size_in_bytes: bytes.length, digest: 'sha256:' + hash(bytes) };
  const calls = [];
  const api = githubClient('fixture-token', async (url, options) => {
    calls.push({ url, options });
    return calls.length === 1 ? new Response(null, { status: 302,
      headers: { Location: 'https://fixture.blob.core.windows.net/results/artifact.zip?sig=private-link' } }) : new Response(bytes);
  });
  assert.deepEqual(await api.readArtifact(artifact), { status: 'passed' });
  assert.equal(calls[0].url, `https://api.github.com/repos/${REPOSITORY}/actions/artifacts/81/zip`);
  assert.equal(calls[0].options.headers.Authorization, 'Bearer fixture-token');
  assert.equal(calls[0].options.redirect, 'manual');
  assert.equal(calls[1].options.headers, undefined); assert.equal(calls[1].options.redirect, 'error');
});

test('artifact redirects, changed bytes, oversized archives and expired downloads are rejected without exposing URLs', async () => {
  const bytes = zipFixture([['receipt.json', '{}']]);
  const artifact = { id: 81, size_in_bytes: bytes.length, digest: 'sha256:' + hash(bytes) };
  for (const scenario of ['origin', 'userinfo', 'insecure', 'redirect', 'digest', 'size', 'expired']) {
    let calls = 0;
    const api = githubClient('fixture-token', async () => {
      calls++;
      if (calls === 1) {
        if (scenario === 'expired') return new Response('private provider diagnostic', { status: 410 });
        const location = scenario === 'origin' ? 'https://evil.example/secret' : scenario === 'userinfo'
          ? 'https://username:password@fixture.blob.core.windows.net/secret' : scenario === 'insecure'
            ? 'http://fixture.blob.core.windows.net/secret' : 'https://fixture.blob.core.windows.net/secret';
        return new Response(null, { status: 302, headers: { Location: location } });
      }
      if (scenario === 'redirect') return new Response('login', { status: 302, headers: { Location: 'https://other.example' } });
      return new Response(scenario === 'digest' ? Buffer.alloc(bytes.length) : scenario === 'size' ? Buffer.alloc(1_000_001) : bytes);
    });
    await assert.rejects(api.readArtifact(artifact), error => /^release_staging_[a-z_]+$/.test(error.message));
    if (['origin', 'userinfo', 'insecure', 'expired'].includes(scenario)) assert.equal(calls, 1);
  }
});

test('config pin/target drift and missing credentials stop before Docker or provider work', async t => {
  const fixture = await operatorFixture(t);
  for (const patch of [{ config: '{}' }, { credentials: {} }, { config: undefined }])
    await assert.rejects(runOperator({ ...fixture.options, ...patch }));
  assert.equal(fixture.calls.length, 0);
  await assert.rejects(runOperator({ ...fixture.options, credentials: { ...fixture.options.credentials,
    stagingAccessClientSecret: undefined } }), { code: 'release_staging_access_required' });
});

test('GitHub transport neither follows redirects nor prints response bodies or tokens on failure', async () => {
  let observed;
  const api = githubClient('fixture-token', async (url, options) => {
    observed = { url, options }; return new Response('secret provider response', { status: 403 });
  });
  await assert.rejects(api(`/repos/${REPOSITORY}/branches/main`), { code: 'release_github_request_failed' });
  assert.equal(observed.options.redirect, 'error');
  assert.equal(observed.url, `https://api.github.com/repos/${REPOSITORY}/branches/main`);
  await assert.rejects(api('/user'), { code: 'release_api_path_invalid' });
});

test('workflow keeps dispatch input out of shell, secrets out of admission, and pins controller/actions', async () => {
  const text = await readFile(new URL('../../../.github/workflows/shared-release.yml', import.meta.url), 'utf8');
  assert.match(text, /\n  workflow_dispatch:/);
  assert.match(text, /cancel-in-progress: false/);
  assert.match(text, /deployment: false/);
  const admission = text.split('  admission:')[1].split('\n  deploy:')[0];
  assert.ok(!admission.includes('secrets.')); assert.ok(!admission.includes('\n    environment:'));
  for (const match of text.matchAll(/uses: ([^\n#]+)/g)) assert.match(match[1].trim(), /^[a-z0-9/-]+@[a-f0-9]{40}$/);
  for (const match of text.matchAll(/run: ([^\n]+)/g)) assert.ok(!match[1].includes('${{'));
  assert.equal([...text.matchAll(/ref: \$\{\{ job.workflow_sha \}\}/g)].length, 3);
  assert.equal([...text.matchAll(/persist-credentials: false/g)].length, 5);
  assert.doesNotMatch(text, /^  (?:workflow_run|schedule|push|pull_request):/m);
  assert.match(text, /if: github\.event_name == 'workflow_dispatch' && needs\.admission\.outputs\.mode == 'deploy-pair' && needs\.deploy\.result == 'success'/);
  assert.match(text, /queue: max/);
  const production = text.split('\n  production:')[1];
  assert.match(production, /needs: \[admission, deploy\]/);
  assert.match(production, /needs\.deploy\.result == 'success'/);
  assert.match(production, /environment:\n      name: next/);
  assert.match(production, /RELEASE_SHA: \$\{\{ needs.admission.outputs.source_sha \}\}/);
  assert.match(production, /RELEASE_OPERATOR_IMAGE: \$\{\{ vars.RELEASE_OPERATOR_IMAGE \}\}/);
});

test('release accepts manual dispatch only on this repository main and preserves operator run titles', async () => {
  const text = await readFile(new URL('../../../.github/workflows/shared-release.yml', import.meta.url), 'utf8');
  const condition = text.split('  admission:')[1].split('    runs-on:')[0].split('    if: >-\n')[1].trim();
  const github = { ref: 'refs/heads/main', repository: REPOSITORY, event_name: 'workflow_dispatch', actor: 'teddashh' };
  assert.equal(runInNewContext(condition, { github }), true);
  for (const patch of [{ event_name:'workflow_run' }, { event_name:'schedule' }, { event_name:'push' },
    { repository:'someone/freedom-platform' }, { ref:'refs/heads/another' }]) {
    assert.equal(runInNewContext(condition, { github: { ...github, ...patch } }), false);
  }
  const title = text.match(/^run-name: (.*)$/m)[1];
  const format = (template, ...values) => template.replace(/\{(\d+)\}/g, (_, index) => values[index]);
  for (const mode of ['plan','check','deploy','handoff','deploy-pair']) {
    for (const target of ['staging-next','next']) {
      assert.equal(runInNewContext(title.slice(3,-2), { github, inputs:{ mode, target, release_sha:sha }, format }),
        mode+' '+target+' at '+sha+' by @teddashh');
    }
  }
  assert.equal((text.match(/AUTO_RELEASE_ENABLED: \$\{\{ vars.AUTO_RELEASE_ENABLED \}\}/g) ?? []).length, 3);
});

test('one read-only build verifies the source without scheduling the retired browser and runtime matrices', async () => {
  const workflow = await readFile(new URL('../../../.github/workflows/verify.yml', import.meta.url), 'utf8');
  for (const name of ['verify', 'codeql', 'directory-runtime-profile']) {
    const yaml = await readFile(new URL(`../../../.github/workflows/${name}.yml`, import.meta.url), 'utf8');
    const triggers = yaml.split('\non:\n')[1].split(/\n\S/)[0];
    assert.match(triggers, /^  workflow_dispatch:/m);
    assert.doesNotMatch(triggers, /^  (push|pull_request|merge_group|workflow_run):/m);
    if (name === 'codeql') assert.match(triggers, /^  schedule:/m);
  }
  assert.deepEqual([...workflow.split('\njobs:\n')[1].matchAll(/^  ([\w-]+):/gm)].map(m => m[1]), ['verify']);
  assert.match(workflow, /permissions:\n  contents: read/);
  assert.match(workflow, /persist-credentials: false/);
  assert.doesNotMatch(workflow, /matrix:|continue-on-error:|secrets\.|pull_request_target/);
  for (const cmd of ['npm ci','npm run typecheck','npm run build','npm run module:check','shared-release.test.mjs']) {
    assert.ok(workflow.includes(cmd), cmd);
  }
  for (const match of workflow.matchAll(/uses: ([^\n#]+)/g)) assert.match(match[1].trim(), /^[a-z0-9/-]+@[a-f0-9]{40}$/);
});

test('source migration frontier advances without changing private config and rejects gaps, privileged SQL and downgrades', async t => {
  const root = await mkdtemp(join(tmpdir(), 'automatic-frontier-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'migrations'));
  const installed = { format: 'freedom.migrations/legacy-v1', first: 1, last: 189, known_gaps: [22] };
  for (let n = 1; n <= 190; n++) if (n !== 22) {
    await writeFile(join(root, 'migrations', `${String(n).padStart(3, '0')}_fixture.sql`), 'SELECT 1;\n');
  }
  const profile = sourceMigrationProfile(root, installed);
  assert.equal(profile.last, 190); assert.equal(installed.last, 189);
  assert.throws(() => sourceMigrationProfile(root, { ...installed, last: 191 }), { code: 'release_migration_frontier_mismatch' });
  const newest = join(root, 'migrations/190_fixture.sql');
  await writeFile(newest, 'CREATE EXTENSION unreviewed;');
  assert.throws(() => sourceMigrationProfile(root, installed), { code: 'release_migration_sql_policy_invalid' });
  await writeFile(newest, 'SELECT 1;');
  await rm(join(root, 'migrations/188_fixture.sql'));
  assert.throws(() => sourceMigrationProfile(root, installed), { code: 'release_migration_sql_policy_invalid' });
  await writeFile(join(root, 'migrations/188_fixture.sql'), 'SELECT 1;');
  await writeFile(join(root, 'migrations/v2_unapproved.sql'), 'SELECT 1;');
  assert.throws(() => sourceMigrationProfile(root, installed), { code: 'release_migration_profile_invalid' });
});

test('backup TAR round trip preserves private bytes and refuses links at the source', async t => {
  const root = await diskFixture(t, 'fp-tar-'), local = join(root, 'local'), remote = join(root, 'remote');
  await mkdir(local, { mode: 0o700 }); await mkdir(remote, { mode: 0o700 });
  await newBackupDirectories(local);
  await writeFile(join(local, 'control.json'), '{"format":"synthetic"}', { mode: 0o600 });
  await writeFile(join(local, 'sealed/database.dump'), Buffer.from('PGDMP synthetic'), { mode: 0o600 });
  const bytes = await backupTar('pack', local);
  await backupTar('unpack', remote, bytes);
  assert.deepEqual(await readFile(join(remote, 'sealed/database.dump')), Buffer.from('PGDMP synthetic'));
  assert.equal((await stat(join(remote, 'sealed/database.dump'))).mode & 0o777, 0o600);
  await assert.rejects(backupTar('unpack', remote, bytes), /release_backup_archive_failed/);
  await symlink(join(local, 'control.json'), join(local, 'objects/link'));
  await assert.rejects(backupTar('pack', local), /release_backup_archive_failed/);
});

function fixtureTar(entries) {
  return execFileSync('/usr/bin/python3', ['-I', '-c', `import io,json,sys,tarfile
data=json.load(sys.stdin); output=io.BytesIO()
with tarfile.open(fileobj=output,mode='w') as archive:
 for entry in data:
  member=tarfile.TarInfo(entry['name']); body=entry.get('body','fixture').encode()
  if entry.get('link'):
   member.type=tarfile.SYMTYPE; member.linkname=entry['link']; archive.addfile(member)
  else:
   member.size=len(body); archive.addfile(member,io.BytesIO(body))
sys.stdout.buffer.write(output.getvalue())`], { input: JSON.stringify(entries), maxBuffer: 1_000_000 });
}

test('downloaded TAR rejects traversal, symlinks, duplicate names and file/directory collisions before extraction', async t => {
  const root = await diskFixture(t, 'fp-bad-tar-'); let index = 0;
  for (const entries of [
    [{ name: '../escape' }], [{ name: '/tmp/escape' }], [{ name: 'objects/link', link: '../control.json' }],
    [{ name: 'objects/same' }, { name: 'objects/same' }], [{ name: 'objects/parent' }, { name: 'objects/parent/child' }],
    [{ name: 'secrets/credential.json' }],
  ]) {
    const directory = join(root, String(index++)); await mkdir(directory, { mode: 0o700 });
    await assert.rejects(backupTar('unpack', directory, fixtureTar([{ name: 'control.json' }, ...entries])), /release_backup_archive_failed/);
    await assert.rejects(stat(join(directory, 'control.json')), { code: 'ENOENT' });
  }
});

test('backup object member binds bytes and metadata atomically and never overwrites or deletes', async () => {
  const files = new Map();
  const archive = { async putIfAbsent(key, body) {
    const bytes = Buffer.from(await new Response(body).arrayBuffer());
    if (files.has(key)) return 'exists'; files.set(key, bytes); return 'created';
  }, async get(key) { return files.has(key) ? bytesStream(files.get(key)) : null; } };
  const store = backupObjectStore(archive, {
    assertObjectKey: key => assert.equal(key, 'v1/scope/asset/representation'),
    validateMetadata: metadata => { assert.equal(typeof metadata.sha256, 'string'); assert(Number.isInteger(metadata.byteSize)); },
  });
  const key = 'v1/scope/asset/representation', bytes = Buffer.from('synthetic object');
  const metadata = { byteSize: bytes.length, sha256: hash(bytes) };
  assert.equal(await store.putImmutable(key, { bytes, metadata }), 'created');
  assert.equal(await store.putImmutable(key, { bytes, metadata }), 'exists');
  assert.deepEqual(Buffer.from(await new Response((await store.get(key)).body).arrayBuffer()), bytes);
  await assert.rejects(store.putImmutable(key, { bytes: Buffer.from('wrong'), metadata }), /release_backup_object_invalid/);
  await assert.rejects(store.delete(key), /release_backup_delete_forbidden/);
  files.get(key)[files.get(key).length - 1] ^= 1;
  await assert.rejects(store.get(key), /release_backup_object_invalid/);
});

test('uncertain capture-policy mutation must settle its exact backend before GC-off cleanup', async () => {
  let released, disabled = false, intentWritten = false;
  const client = { on() {}, removeListener() {}, release(destroy) { released = destroy; },
    async query(input) {
      if (input.text.startsWith('SELECT set_config')) return { rows: [] };
      if (input.text.startsWith('SELECT current_database')) return { rows: [{ database: 'fixture', role: 'operator', session_role: 'operator', pid: 4321 }] };
      assert(intentWritten); throw Error('synthetic unknown commit');
    } };
  const pool = { async connect() { return client; }, async query(input, values) {
    const text = input.text ?? input;
    if (text.startsWith('SELECT pid FROM pg_stat_activity')) { assert.deepEqual(values.slice(0, 3), [4321, 'fixture', 'operator']); return { rows: [{ pid: 4321 }] }; }
    if (text.startsWith('SELECT pg_terminate_backend')) return { rows: [{ stopped: false }] };
    disabled = true; throw Error('must not disable while an earlier UPDATE can still commit');
  } };
  const policy = await openCapturePolicy({ pool, database: 'fixture', role: 'operator',
    async retainIntent(value) { assert.equal(value.pid, 4321); assert.equal(value.automaticRetry, false); },
    lease: { signal: new AbortController().signal, assertHeld() {} },
    revision: 'shared-backup-11111111-1111-1111-1111-111111111111', before: 'a'.repeat(64),
    intent: { async putIfAbsent() { intentWritten = true; return 'created'; } } });
  await assert.rejects(policy.enable(), /synthetic unknown commit/); assert.equal(released, true);
  await assert.rejects(policy.cleanup(), /release_capture_policy_unsettled/); assert.equal(disabled, false);
  await assert.rejects(policy.enable(), /release_capture_policy_retry_forbidden/);
});

test('capture policy refuses a new enable after ownership is lost during intent persistence or before enable', async () => {
  for (const point of ['intent', 'external-intent', 'before-enable', 'ownership-check']) {
    const controller = new AbortController(); let enables = 0, released = 0, held = true;
    const lease = { signal: controller.signal, assertHeld() { if (!held) throw Error('synthetic ownership lost'); } };
    const client = { on() {}, removeListener() {}, release() { released++; }, async query(input) {
      if (input.text.startsWith('SELECT set_config')) return { rows: [] };
      if (input.text.startsWith('SELECT current_database')) return { rows: [{ database: 'fixture', role: 'operator', session_role: 'operator', pid: 4321 }] };
      if (input.text.includes('SET enabled=true')) enables++;
      throw Error('enable UPDATE must not be submitted');
    } };
    const policy = await openCapturePolicy({ pool: { async connect() { return client; } }, lease,
      async retainIntent() { if (point === 'external-intent') controller.abort(Error('synthetic setup abort')); },
      database: 'fixture', role: 'operator', revision: 'shared-backup-11111111-1111-1111-1111-111111111111', before: 'a'.repeat(64),
      intent: { async putIfAbsent() { if (point === 'intent') controller.abort(Error('synthetic setup abort')); return 'created'; } } });
    if (point === 'before-enable') controller.abort(Error('synthetic setup abort'));
    if (point === 'ownership-check') held = false;
    await assert.rejects(policy.enable(), /synthetic (setup abort|ownership lost)/);
    assert.equal(enables, 0); assert.equal(released, 1);
    await assert.rejects(policy.enable(), /release_capture_policy_retry_forbidden/);
  }
});

async function deployFixture(t, decisions, liveFlags = {}, { retainedSecrets = [], sameSource = false, target = 'staging-next' } = {}) {
  const workRoot = await diskFixture(t, 'fp-deploy-'), controller = new AbortController();
  const oldVersion = '11111111-1111-4111-8111-111111111111', newVersion = '22222222-2222-4222-8222-222222222222';
  const sourceRoot = join(workRoot, 'source'); await mkdir(sourceRoot);
  if (decisions) {
    await mkdir(join(sourceRoot, 'deploy/shared-release'), { recursive: true });
    await writeFile(join(sourceRoot, 'deploy/shared-release/flag-decisions.json'), JSON.stringify(decisions));
  } else await writeFile(join(sourceRoot, 'fixture.txt'), 'Synthetic release');
  fixtureGit(sourceRoot, ['init', '-q', '-b', 'main']); fixtureGit(sourceRoot, ['add', '.']);
  fixtureGit(sourceRoot, ['commit', '-qm', 'Synthetic flag source']);
  const sourceSha = fixtureGit(sourceRoot, ['rev-parse', 'HEAD']), previous = sameSource ? sourceSha : 'b'.repeat(40);
  const worker = 'freedom-platform-' + target, staging = target === 'staging-next';
  const host = staging ? 'staging.freetwai.com' : 'freetwai.com';
  let published = false, polls = 0, cacheEnabled = false, failPoll = false, logs;
  let deployedFlags, deployedSecrets = [], dropFlagsAfterMatch = false;
  const bindings = activeVersion => {
    const source = activeVersion ? sourceSha : previous;
    const values = [
    ...Object.entries({ APP_ORIGIN: 'https://' + host, FREEDOM_ENV: staging ? 'staging' : 'public',
      FREEDOM_DATABASE_NAME: staging ? 'freedom_staging_next' : 'freedom_next', FREEDOM_TRUST_CF_CONNECTING_IP: 'true',
      FREEDOM_RELEASE_SHA: source, FREEDOM_COMMERCE_CHECKOUT_ENABLED: 'false', ...liveFlags }).map(([name, text]) => ({ name, text, type: 'plain_text' })),
    { name: 'ASSETS', type: 'assets' }, { name: 'IMAGES', type: 'images' },
    { name: 'HYPERDRIVE', type: 'hyperdrive', id: 'c'.repeat(32) },
    { name: 'EMAIL', type: 'send_email', allowed_sender_addresses: ['no-reply@mail.freetwai.com'] },
    { name: 'MEDIA', type: 'r2_bucket', bucket_name: 'fixture-media' },
    { name: 'GUIDE_STATIC', type: 'r2_bucket', bucket_name: 'fixture-guide' },
    { name: 'TOTP_ENCRYPTION_KEY', type: 'secret_text' },
    ...retainedSecrets.map(name => ({ name, type: 'secret_text' })),
    ];
    if (activeVersion) values.push(...deployedSecrets.filter(row => !retainedSecrets.includes(row.name)));
    if (activeVersion && deployedFlags && !(dropFlagsAfterMatch && polls >= 3)) {
      for (const [name, text] of Object.entries(deployedFlags)) {
        const binding = values.find(row => row.name === name);
        if (binding) binding.text = text;
        else values.push({ name, type: 'plain_text', text });
      }
    }
    return values;
  };
  const runtime = { compatibility_date: '2026-09-21', compatibility_flags: ['nodejs_compat'], usage_model: 'standard',
    assets: { html_handling: 'auto-trailing-slash', not_found_handling: 'none', serve_directly: false, raw_run_worker_first: true, base_path: '/' } };
  const fetchImpl = async (address, options) => {
    const url = new URL(address); assert.equal(url.origin, 'https://api.cloudflare.com');
    assert.equal(options.method, 'GET'); assert.equal(options.redirect, 'error');
    let result;
    if (url.pathname.endsWith('/deployments')) {
      if (published) polls++;
      if (published && failPoll) { failPoll = false; throw Error('synthetic provider GET failure'); }
      result = { deployments: [{ versions: [{ version_id: published && polls > 1 ? newVersion : oldVersion, percentage: 100 }] }] };
    } else if (url.pathname.includes('/versions/')) {
      result = { resources: { bindings: bindings(url.pathname.endsWith(newVersion)),
        script_runtime: runtime, script: { placement: { mode: 'targeted', target: [{ id: 12, region: 'aws:ap-northeast-1', type: 'region' }] } } } };
    } else if (url.pathname.endsWith('/settings')) result = { bindings: bindings(published && polls > 1), logpush: false, tail_consumers: [] };
    else if (url.pathname.endsWith('/schedules')) result = { schedules: [{ cron: '*/10 * * * *' }] };
    else if (url.pathname.endsWith('/subdomain')) result = { enabled: false, previews_enabled: false };
    else if (url.pathname.endsWith('/domains')) result = [];
    else if (url.pathname.endsWith('/routes')) result = [{ id: 'fixture-route', pattern: host + '/*', script: worker }];
    else if (url.pathname.includes('/hyperdrive/configs/')) result = { caching: { disabled: !cacheEnabled } };
    else if (url.pathname.endsWith('/environments/production')) result = { script: { logpush: false, tail_consumers: null,
      compatibility_date: runtime.compatibility_date, compatibility_flags: runtime.compatibility_flags, observability: logs } };
    else throw Error('unexpected provider path');
    return new Response(JSON.stringify({ success: true, result }));
  };
  const deployer = createWorkerDeployer({ accountId: 'a'.repeat(32), zoneId: 'b'.repeat(32), target,
    token: 'synthetic-deploy-token', signal: controller.signal, fetchImpl });
  const before = await deployer.inspect();
  const source = parseJsonc(await readFile(new URL('../../../wrangler.jsonc', import.meta.url), 'utf8'));
  return { deployer, before, sourceSha, oldVersion, newVersion, controller, fetchImpl,
    args: { sourceSha, before, source, sourceRoot, workRoot,
      async retainIntent(value) { assert.equal(value.sourceSha, sourceSha); assert.equal(value.automaticRetry, false); },
      lease: { signal: controller.signal, assertHeld() { controller.signal.throwIfAborted(); } } },
    publish(flags, secrets = []) { published = true; deployedFlags = flags; deployedSecrets = secrets; },
    failNextPoll() { failPoll = true; }, enableCache() { cacheEnabled = true; },
    dropFlagsAfterMatch() { dropFlagsAfterMatch = true; },
    setLogs(value) { logs = value; } };
}

test('Worker publish preserves bindings/secrets/routes, records stale reads, and deploys once', async t => {
  const f = await deployFixture(t); let calls = 0, sleeps = 0;
  const expected = renderWorkerConfig({ ...f.args, target: 'staging-next' }), { config } = expected;
  assert.equal(expected.bindingsSha256, f.before.bindingsSha256); assert.deepEqual(expected.flagChanges, []);
  assert.equal(config.keep_vars, true); assert.deepEqual(config.routes, []);
  assert.deepEqual(config.observability, { enabled: false }); assert.equal(config.logpush, false);
  assert.equal(config.vars.FREEDOM_COMMERCE_CHECKOUT_ENABLED, 'false');
  assert.equal(config.vars.FREEDOM_RELEASE_SHA, f.sourceSha);
  assert(!('TOTP_ENCRYPTION_KEY' in config.vars));
  assert.deepEqual(config.alias, { sharp: join(f.args.sourceRoot, 'packages/shared/sharp-unavailable.ts'),
    './model-step-node-transport.js': join(f.args.sourceRoot, 'modules/agent-execution/model-step-worker-transport-unavailable.ts') });
  assert.deepEqual(config.rules, [{ type: 'Text', globs: ['**/share-introductions/*.json'], fallthrough: true }]);
  const broad = { ...f.args.source, rules: [{ type: 'Text', globs: ['**/*.json'], fallthrough: true }] };
  assert.throws(() => renderWorkerConfig({ ...f.args, target: 'staging-next', source: broad }),
    { code: 'release_deploy_module_rules_invalid' });
  const result = await f.deployer.publish({ ...f.args, async execute(input) {
    calls++; assert.equal(input.sourceSha, f.sourceSha);
    assert.deepEqual(JSON.parse(await readFile(input.configPath)), config);
    f.publish(); return { versionId: f.newVersion };
  }, async sleep(ms) { assert.equal(ms, 3000); sleeps++; } });
  assert.equal(calls, 1); assert.equal(sleeps, 1); assert.equal(result.observations, 2);
  assert.equal(result.providerConfirmed, true);
  assert.equal(JSON.parse(await readFile(join(f.args.workRoot, 'deploy-observation-1.json'))).matched, false);
  assert.equal(JSON.parse(await readFile(join(f.args.workRoot, 'deploy-observation-2.json'))).matched, true);
});

test('uncertain Worker publish is not retried and an existing intent refuses another mutation', async t => {
  const f = await deployFixture(t); let calls = 0;
  const execute = async () => { calls++; throw Error('synthetic lost provider reply'); };
  await assert.rejects(f.deployer.publish({ ...f.args, execute }), /synthetic lost provider reply/);
  assert.equal(JSON.parse(await readFile(join(f.args.workRoot, 'deploy-intent.json'))).automaticRetry, false);
  await assert.rejects(f.deployer.publish({ ...f.args, execute }), { code: 'EEXIST' });
  assert.equal(calls, 1);
});

test('Worker propagation retains a failed GET and retries only the read', async t => {
  const f = await deployFixture(t); let calls = 0;
  const result = await f.deployer.publish({ ...f.args, execute: async () => {
    calls++; f.publish(); f.failNextPoll(); return { versionId: f.newVersion };
  }, sleep: async () => {} });
  assert.equal(calls, 1); assert.equal(result.observations, 2);
  const first = JSON.parse(await readFile(join(f.args.workRoot, 'deploy-observation-1.json')));
  assert.equal(first.error, 'provider_observation_failed'); assert.equal(first.matched, false);
});

test('Worker admission refuses enabled Hyperdrive cache and cancelled ownership', async t => {
  const f = await deployFixture(t); f.enableCache();
  await assert.rejects(f.deployer.inspect(), /release_deploy_hyperdrive_cache_enabled/);
  f.controller.abort(Error('synthetic lease lost'));
  await assert.rejects(f.deployer.publish({ ...f.args, execute() { throw Error('must not publish'); } }), /synthetic lease lost/);
});

test('application build copies only the selected commit, binds outputs and rejects source/output drift', async t => {
  const f = await deployFixture(t), root = await diskFixture(t, 'fp-build-');
  const sourceRoot = join(root, 'source'); await mkdir(sourceRoot, { mode: 0o700 });
  await mkdir(join(sourceRoot, 'apps/platform-api/src'), { recursive: true });
  await writeFile(join(sourceRoot, 'apps/platform-api/src/worker.ts'), 'export default {};\n');
  await writeFile(join(sourceRoot, 'package.json'), '{"name":"synthetic-build","private":true}\n');
  await writeFile(join(sourceRoot, 'package-lock.json'), '{"lockfileVersion":3}\n');
  await writeFile(join(sourceRoot, 'wrangler.jsonc'), JSON.stringify(f.args.source));
  await writeFile(join(sourceRoot, '.gitignore'), 'node_modules/\napps/portal-web/dist/\n');
  fixtureGit(sourceRoot, ['init', '-q', '-b', 'main']); fixtureGit(sourceRoot, ['add', '.']);
  fixtureGit(sourceRoot, ['commit', '-qm', 'Synthetic build source']);
  const sourceSha = fixtureGit(sourceRoot, ['rev-parse', 'HEAD']), sourceTree = fixtureGit(sourceRoot, ['rev-parse', 'HEAD^{tree}']);
  const calls = [];
  const execute = async (program, args, options) => {
    calls.push([program, args]);
    assert.deepEqual(Object.keys(options).sort(), ['cache', 'cwd', 'signal']);
    if (program === '/usr/bin/git') return execFileSync(program, args, { cwd: options.cwd,
      env: { PATH: '/usr/bin:/bin', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' }, stdio: 'ignore' });
    if (program === '/usr/local/bin/npm' && args[0] === 'ci') return;
    if (program === '/usr/local/bin/npm' && args[0] === 'run') {
      const dist = join(options.cwd, 'apps/portal-web/dist'); await mkdir(dist, { recursive: true });
      await writeFile(join(dist, 'index.html'), '<!doctype html><title>Synthetic</title>'); return;
    }
    assert.equal(program, process.execPath); assert(args.includes('--dry-run'));
    assert(!args.includes('--secrets-file'));
    assert(!(await readFile(args[args.indexOf('--config') + 1], 'utf8')).includes('LINE_LIFF_ID'));
    const out = args[args.indexOf('--outdir') + 1]; await mkdir(out); await writeFile(join(out, 'worker.js'), 'export default {};\n');
  };
  const built = await buildApplication({ sourceRoot, sourceSha, sourceTree, workRoot: root,
    target: 'staging-next', before: f.before, signal: f.controller.signal, execute, suppliedNames: ['LINE_LIFF_ID'] });
  assert.deepEqual(built.uploadNames, ['LINE_LIFF_ID']);
  assert.notEqual(built.bindingsSha256, f.before.bindingsSha256);
  assert.equal(built.sourceSha, sourceSha); assert.notEqual(built.root, sourceRoot);
  assert.equal(built.providerMutation, false); assert.equal(calls.length, 6);
  await built.assertUnchanged();
  await writeFile(join(built.root, 'apps/portal-web/dist/index.html'), 'Changed');
  await assert.rejects(built.assertUnchanged(), /release_build_outputs_changed/);
  await symlink(join(sourceRoot, 'package.json'), join(built.root, 'apps/portal-web/dist/link'));
  await assert.rejects(directoryDigest(join(built.root, 'apps/portal-web/dist')), /release_build_output_invalid/);
  await writeFile(join(sourceRoot, 'apps/platform-api/src/worker.ts'), 'changed source');
  await assert.rejects(buildApplication({ sourceRoot, sourceSha, sourceTree, workRoot: root,
    target: 'staging-next', before: f.before, signal: f.controller.signal, execute }), /release_build_source_changed/);
  assert.equal(calls.length, 6);
});

async function controlFixture(t) {
  const directory = await diskFixture(t, 'fp-control-'), controller = new AbortController();
  const epoch = '11111111-1111-4111-8111-111111111111', target = 'staging-next';
  const prefix = `shared-release/v1/${target}/${epoch}/`, map = new Map(); let puts = 0, mode = 'normal';
  const bytes = value => Buffer.from(JSON.stringify(value) + '\n');
  const seed = bytes({ format: 'freedom.shared-control-record/v1', target, epoch, generation: 0,
    previousSha256: null, seedSha256: null, createdAt: '2026-10-25T00:00:00Z', data: { state: 'ready' } });
  const seedSha256 = hash(seed), seedKey = prefix + 'records/00000000-' + seedSha256 + '.json'; map.set(seedKey, seed);
  const lease = { signal: controller.signal, assertHeld() { controller.signal.throwIfAborted(); } };
  const fetchImpl = async (address, options) => {
    const url = new URL(address); assert.equal(url.origin, 'https://api.cloudflare.com'); assert.equal(options.redirect, 'error');
    if (url.searchParams.has('prefix')) {
      assert.equal(options.method, 'GET');
      const rows = [...map].filter(([key]) => key.startsWith(url.searchParams.get('prefix'))).sort(([a], [b]) => a.localeCompare(b))
        .map(([key, value]) => ({ key, size: value.length }));
      // Deliberately paginate after a single item, independently of per_page.
      const offset = Number(url.searchParams.get('cursor') ?? 0), more = offset + 1 < rows.length;
      return new Response(JSON.stringify({ success: true, result: rows.slice(offset, offset + 1),
        result_info: { is_truncated: more, ...(more ? { cursor: String(offset + 1) } : {}) } }));
    }
    const key = decodeURIComponent(url.pathname.split('/objects/')[1]);
    if (options.method === 'PUT') {
      puts++; assert(!map.has(key)); map.set(key, Buffer.from(options.body));
      if (mode === 'lost-put') throw Error('synthetic lost control reply');
      return new Response(null, { status: 200 });
    }
    assert.equal(options.method, 'GET');
    if (map.has(key)) return new Response(map.get(key));
    if (mode === 'abort-before-put') controller.abort(Error('synthetic control lease lost'));
    return new Response(null, { status: 404 });
  };
  const options = { accountId: 'a'.repeat(32), bucket: 'fixture-backups', target, epoch, seedSha256,
    token: 'synthetic-control-token', lease, fetchImpl };
  return { directory, map, prefix, seedKey, seedSha256, options, controller, store: createControlStore(options),
    setMode(value) { mode = value; }, puts() { return puts; } };
}

test('external control journal pins its seed and validates every paginated predecessor', async t => {
  const f = await controlFixture(t);
  const first = (await f.store.load()).at(-1);
  const next = await f.store.append({ previous: first, data: { state: 'release-started', runId: 1 }, intentDirectory: f.directory });
  assert.equal(next.generation, 1); assert.equal(next.record.previousSha256, f.seedSha256); assert.equal(f.puts(), 1);
  const chain = await createControlStore(f.options).load(); assert.equal(chain.length, 2);
  assert.equal(chain[1].record.data.state, 'release-started');
  await assert.rejects(f.store.append({ previous: first, data: { state: 'replay' }, intentDirectory: f.directory }), /release_control_head_changed/);
  assert.equal(f.puts(), 1);
  await assert.rejects(createControlStore({ ...f.options, seedSha256: 'f'.repeat(64) }).load(), /release_control_history_gap_or_fork/);
  const original = f.map.get(next.key); f.map.set(next.key, Buffer.from(original)); f.map.get(next.key)[20] ^= 1;
  await assert.rejects(f.store.load(), /release_control_digest_mismatch/);
  f.map.set(next.key, original);
  f.map.set(f.prefix + 'records/00000001-' + 'f'.repeat(64) + '.json', original);
  await assert.rejects(f.store.load(), /release_control_history_gap_or_fork/);
});

test('control GET retries transient transport and HTTP failures with the same pinned bytes', async t => {
  const f = await controlFixture(t); let reads = 0;
  const store = createControlStore({ ...f.options, fetchImpl: async (url, options) => {
    if (url.endsWith(f.seedKey)) {
      reads++;
      if (reads === 1) throw new TypeError('synthetic private network details');
      if (reads === 2) return new Response(null, { status: 503 });
    }
    return f.options.fetchImpl(url, options);
  } });
  const chain = await store.load();
  assert.equal(chain.length, 1); assert.equal(chain[0].sha256, f.seedSha256);
  assert.equal(reads, 3); assert.equal(f.puts(), 0);
});

test('control GET retries interrupted listing and record bodies within one shared budget', async t => {
  const interrupted = () => new Response(new ReadableStream({ start(controller) {
    controller.enqueue(new Uint8Array([123])); controller.error(new TypeError('synthetic private stream details'));
  } }));
  const f = await controlFixture(t); let lists = 0, reads = 0;
  const store = createControlStore({ ...f.options, fetchImpl: async (url, options) => {
    if (new URL(url).searchParams.has('prefix') && ++lists === 1) return interrupted();
    if (url.endsWith(f.seedKey)) {
      reads++;
      if (reads === 1) throw new TypeError('synthetic network interruption');
      if (reads === 2) return interrupted();
    }
    return f.options.fetchImpl(url, options);
  } });
  assert.equal((await store.load())[0].sha256, f.seedSha256);
  assert.equal(lists, 2); assert.equal(reads, 3); assert.equal(f.puts(), 0);
  reads = 0;
  const failed = createControlStore({ ...f.options, fetchImpl: async (url, options) => {
    if (url.endsWith(f.seedKey)) { reads++; return interrupted(); }
    return f.options.fetchImpl(url, options);
  } });
  await assert.rejects(failed.load(), /release_control_read_network_failed/);
  assert.equal(reads, 3); assert.equal(f.puts(), 0);
});

for (const [status, code] of [[429, 'release_control_read_rate_limited'], [503, 'release_control_read_unavailable'],
  [null, 'release_control_read_network_failed']]) {
  test(`control GET exhausts a finite retry budget and retains ${code}`, async t => {
    const f = await controlFixture(t); let reads = 0;
    const store = createControlStore({ ...f.options, fetchImpl: async (url, options) => {
      if (url.endsWith(f.seedKey)) {
        reads++;
        if (status === null) throw new TypeError('synthetic private network details');
        return new Response(null, { status, headers: { 'retry-after': '0' } });
      }
      return f.options.fetchImpl(url, options);
    } });
    await assert.rejects(store.load(), error => error.message === code);
    assert.equal(reads, 3); assert.equal(f.puts(), 0);
  });
}

test('control GET distinguishes its deadline without retrying authorization or digest failures', async t => {
  const f = await controlFixture(t);
  for (const status of [401, 403, 404]) {
    let reads = 0;
    const store = createControlStore({ ...f.options, fetchImpl: async (url, options) => {
      if (url.endsWith(f.seedKey)) { reads++; return new Response(null, { status }); }
      return f.options.fetchImpl(url, options);
    } });
    await assert.rejects(store.load(), /release_control_read_failed/); assert.equal(reads, 1);
  }
  let reads = 0;
  const corrupt = createControlStore({ ...f.options, fetchImpl: async (url, options) => {
    if (url.endsWith(f.seedKey)) { reads++; return new Response('corrupt'); }
    return f.options.fetchImpl(url, options);
  } });
  await assert.rejects(corrupt.load(), /release_control_digest_mismatch/); assert.equal(reads, 1);
  reads = 0;
  const oversized = createControlStore({ ...f.options, fetchImpl: async (url, options) => {
    if (url.endsWith(f.seedKey)) { reads++; return new Response(Buffer.alloc(f.map.get(f.seedKey).length + 1)); }
    return f.options.fetchImpl(url, options);
  } });
  await assert.rejects(oversized.load(), /release_cloudflare_response_limit/); assert.equal(reads, 1);
  t.mock.method(AbortSignal, 'timeout', () => AbortSignal.abort(new DOMException('synthetic deadline', 'TimeoutError')));
  reads = 0;
  const timed = createControlStore({ ...f.options, fetchImpl: async (url, options) => {
    if (url.endsWith(f.seedKey)) { reads++; options.signal.throwIfAborted(); }
    return f.options.fetchImpl(url, options);
  } });
  await assert.rejects(timed.load(), /release_control_read_timeout/); assert.equal(reads, 3); assert.equal(f.puts(), 0);
});

for (const after of ['300', '0000300']) test(`control GET stops ${after}-second backoff when the release lease is lost`, async t => {
  const f = await controlFixture(t); let reads = 0, timer;
  t.after(() => clearTimeout(timer));
  const store = createControlStore({ ...f.options, fetchImpl: async (url, options) => {
    if (url.endsWith(f.seedKey)) {
      reads++; timer = setTimeout(() => f.controller.abort(Error('release_lease_lost')), 1);
      return new Response(null, { status: 429, headers: { 'retry-after': after } });
    }
    return f.options.fetchImpl(url, options);
  } });
  await assert.rejects(store.load(), /release_lease_lost/); assert.equal(reads, 1); assert.equal(f.puts(), 0);
});

test('control GET stops instead of retrying before an excessive provider delay', async t => {
  const f = await controlFixture(t);
  for (const after of ['301', '1000000', '0000301', '9'.repeat(1000)]) {
    let reads = 0;
    const store = createControlStore({ ...f.options, fetchImpl: async (url, options) => {
      if (url.endsWith(f.seedKey)) {
        reads++; return new Response(null, { status: 429, headers: { 'retry-after': after } });
      }
      return f.options.fetchImpl(url, options);
    } });
    await assert.rejects(store.load(), /release_control_read_rate_limited/);
    assert.equal(reads, 1); assert.equal(f.puts(), 0);
  }
});

test('control intent survives an unknown PUT and setup ownership loss submits zero PUTs', async t => {
  const f = await controlFixture(t), first = (await f.store.load()).at(-1); f.setMode('lost-put');
  await assert.rejects(f.store.append({ previous: first, data: { state: 'unsettled', runId: 2 }, intentDirectory: f.directory }), /release_control_write_unknown/);
  assert.equal(f.puts(), 1);
  const fresh = createControlStore(f.options), head = (await fresh.load()).at(-1);
  assert.equal(head.record.data.state, 'unsettled');
  await assert.rejects(fresh.append({ previous: first, data: { state: 'replay' }, intentDirectory: f.directory }), /release_control_head_changed/);
  assert.equal(f.puts(), 1);
  const g = await controlFixture(t), seed = (await g.store.load()).at(-1); g.setMode('abort-before-put');
  await assert.rejects(g.store.append({ previous: seed, data: { state: 'started' }, intentDirectory: g.directory }), /synthetic control lease lost/);
  assert.equal(g.puts(), 0);
});

function coordinateFixture() {
  const names = ['canonical_repositories', 'catalog_repo_observations', 'development_grants', 'github_items',
    'github_repository_events', 'github_repository_metrics', 'github_sync_repositories', 'maintainer_repositories', 'oss_projects', 'skill_star_support'];
  const constraints = names.map(table => ({ schema: 'public', table, name: 'fp166_live_coordinate_fence', type: 'c',
    validated: true, enforced: true, no_inherit: false, deferrable: false, deferred: false, definition: 'CHECK (true)' }));
  const migration = { name: '166_freetwai_repository_transfer.sql', raw_sha256: '6d387e7fe02494056158aaa4365a960b06b3006f17b7147060d1b63d4204caca',
    ledger_sha256: '1e72cf94952d42fe19f20bcf278d89be873b4a598dfb92adb41c109463abc188' };
  const inventory = { format: 'freedom.operator-coordinate-fence-inventory/v1', postgres_major: 18, sql_sha256: 'a'.repeat(64), constraints };
  const inventorySha256 = hash(JSON.stringify(inventory));
  const variants = { format: 'freedom.restore-exact-check-variants/v1', originalInventorySha256: inventorySha256,
    originalFenceSqlSha256: inventory.sql_sha256, diagnosticSha256: 'b'.repeat(64),
    variants: ['canonical_repositories', 'catalog_repo_observations', 'development_grants', 'maintainer_repositories', 'oss_projects'].map(table => ({
      schema: 'public', table, name: 'fp166_live_coordinate_fence', originalDefinitionSha256: hash('CHECK (true)'), restoredDefinition: 'CHECK ((true))',
    })) };
  const legacy = { restoreQuarantineRequired: true, retained172: {
    floor: { floor: { environment: 'production', minimumSchema: 172 }, operatorExtensions: { coordinateFence: {
      format: 'freedom.operator-coordinate-fence/v1', commit_status: 'confirmed', transaction_id: '123',
      retain_after_admission_off: true, restore_verification_required: true, deployment_authorized: false,
      inventory_sha256: inventorySha256, sql_sha256: inventory.sql_sha256, migration, constraints,
    } } }, binding: { schemaLedger: [{ name: migration.name, sha256: migration.ledger_sha256 }] },
  } };
  return { target: 'next', legacy, inventory, inventorySha256, variants, variantsSha256: hash(JSON.stringify(variants)) };
}

test('retained coordinate fence accepts only original live constraints and exact reviewed restore variants', async () => {
  const input = coordinateFixture(), authority = validateCoordinateAuthority(input);
  let rows = structuredClone(input.inventory.constraints);
  const q = { async query(sql) { return { rows: sql.includes('server_version_num') ? [{ major: 18 }] : rows }; } };
  assert.equal((await verifyCoordinateFence(q, authority)).constraints, 10);
  rows[0].definition = 'CHECK ((true))';
  await assert.rejects(verifyCoordinateFence(q, authority), /release_coordinate_definition_changed/);
  assert.equal((await verifyCoordinateFence(q, authority, { restored: true })).accepted[0], 'reviewed_pg18_roundtrip');
  rows[0].definition = 'CHECK (false)';
  await assert.rejects(verifyCoordinateFence(q, authority, { restored: true }), /release_coordinate_definition_changed/);
  rows = structuredClone(input.inventory.constraints); rows[0].enforced = false;
  await assert.rejects(verifyCoordinateFence(q, authority), /release_coordinate_constraint_changed/);
  input.variants.variants[0].originalDefinitionSha256 = 'f'.repeat(64);
  assert.throws(() => validateCoordinateAuthority(input), /release_coordinate_variant_binding_invalid/);
});

async function adoptionFixture(t) {
  const sourceRoot = await mkdtemp(join(tmpdir(), 'fp-floor-adoption-'));
  t.after(() => rm(sourceRoot, { recursive: true, force: true }));
  fixtureGit(sourceRoot, ['init', '-q', '-b', 'main']); await mkdir(join(sourceRoot, 'migrations'));
  const sql = 'CREATE TABLE fixture(id integer);\n';
  await writeFile(join(sourceRoot, 'migrations/189_fixture.sql'), sql);
  const commit = () => {
    fixtureGit(sourceRoot, ['add', '.']); fixtureGit(sourceRoot, ['commit', '-qm', 'Synthetic floor fixture']);
    return { sourceSha: fixtureGit(sourceRoot, ['rev-parse', 'HEAD']), sourceTree: fixtureGit(sourceRoot, ['rev-parse', 'HEAD^{tree}']) };
  };
  const previous = commit(), schemaLedger = [{ name: '189_fixture.sql', sha256: migrationDigest(sql) }];
  const policies = [{ bucket: 'synthetic-media', revision: 'retained' }];
  const legacy = { format: 'freedom.schema189-committed-floor/v1', restoreQuarantineRequired: true,
    floor: { environment: 'staging', minimumSchema: 189, candidateRelease: previous.sourceSha },
    migration: { release: previous.sourceSha, tree: previous.sourceTree, commitStatus: 'confirmed' }, schemaLedger,
    retained172: { floor: { floor: { environment: 'staging', minimumSchema: 172 } },
      materialPolicy: { format: 'freedom.backup-material-policy-observation/v1', policies } } };
  await writeFile(join(sourceRoot, 'app.txt'), 'independent update'); const current = commit();
  const seed = { format: 'freedom.shared-floor-seed/v2', authority: { legacyFloorSha256: hash(JSON.stringify(legacy)) },
    state: { ...current, deployedSourceSha: current.sourceSha, bindingsSha256: 'd'.repeat(64),
      materialPolicySha256: hash(JSON.stringify(policies)), schemaLedger, schemaVersion: 189, pending: null } };
  const open = (candidate = seed, authority = legacy) => openReleaseFloor({ sourceRoot, intentDirectory: sourceRoot,
    store: { target: 'staging-next', load: async () => [{ sha256: hash(JSON.stringify(candidate)), record: { data: candidate } }],
      readAuthority: async () => structuredClone(authority), append: async () => { throw Error('No writes during adoption'); } } });
  return { sourceRoot, previous, current, legacy, seed, commit, open };
}

test('seed v2 adopts a independent Git descendant while keeping original migration authority', async t => {
  const f = await adoptionFixture(t), before = JSON.stringify(f.legacy);
  assert.equal((await f.open()).state().sourceSha, f.current.sourceSha);
  assert.equal(JSON.stringify(f.legacy), before);
  // Immutable Git blobs are authoritative, not mutable working-tree SQL.
  await writeFile(join(f.sourceRoot, 'migrations/189_fixture.sql'), 'uncommitted SQL is not authority');
  assert.equal((await f.open()).state().sourceSha, f.current.sourceSha);
  assert.notEqual(f.seed.state.schemaLedger[0].sha256, hash('CREATE TABLE fixture(id integer);\n'));
});

test('seed v1 retains exact-source compatibility and rejects independent adoption', async t => {
  const f = await adoptionFixture(t), seed = structuredClone(f.seed); seed.format = 'freedom.shared-floor-seed/v1';
  await assert.rejects(f.open(seed), { code: 'release_floor_legacy_authority_invalid' });
  Object.assign(seed.state, f.previous, { deployedSourceSha: f.previous.sourceSha });
  assert.equal((await f.open(seed)).state().sourceSha, f.previous.sourceSha);
});

test('seed v2 rejects new, edited, removed and symlink migration catalogs', async t => {
  for (const change of ['add', 'edit', 'remove', 'symlink']) {
    const f = await adoptionFixture(t), path = join(f.sourceRoot, 'migrations/189_fixture.sql');
    if (change === 'add') await writeFile(join(f.sourceRoot, 'migrations/190_new.sql'), 'SELECT 1;');
    if (change === 'edit') await writeFile(path, 'SELECT 2;');
    if (change === 'remove' || change === 'symlink') await rm(path);
    if (change === 'symlink') await symlink('../app.txt', path);
    const updated = f.commit(); Object.assign(f.seed.state, updated, { deployedSourceSha: updated.sourceSha });
    await assert.rejects(f.open(), { code: change === 'symlink' ? 'release_floor_adoption_catalog_invalid' : 'release_floor_adoption_catalog_changed' });
  }
});

test('seed v2 rejects unrelated ancestry, wrong trees, ledger substitution and changed original policies', async t => {
  const f = await adoptionFixture(t);
  const unrelated = fixtureGit(f.sourceRoot, ['commit-tree', f.current.sourceTree, '-m', 'Unrelated synthetic root']);
  for (const sourceSha of [unrelated, 'f'.repeat(40)]) {
    const seed = structuredClone(f.seed); Object.assign(seed.state, { sourceSha, deployedSourceSha: sourceSha });
    await assert.rejects(f.open(seed), { code: 'release_floor_adoption_source_invalid' });
  }
  const wrongTree = structuredClone(f.seed); wrongTree.state.sourceTree = f.previous.sourceTree;
  await assert.rejects(f.open(wrongTree), { code: 'release_floor_adoption_tree_invalid' });
  const wrongLegacy = structuredClone(f.legacy); wrongLegacy.migration.tree = f.current.sourceTree;
  await assert.rejects(f.open(f.seed, wrongLegacy), { code: 'release_floor_adoption_tree_invalid' });
  const wrongLedger = structuredClone(f.legacy); wrongLedger.schemaLedger[0].sha256 = '0'.repeat(64);
  await assert.rejects(f.open(f.seed, wrongLedger), { code: 'release_floor_legacy_ledger_changed' });
  const wrongPolicy = structuredClone(f.legacy); wrongPolicy.retained172.materialPolicy.policies[0].revision = 'changed';
  await assert.rejects(f.open(f.seed, wrongPolicy), { code: 'release_floor_legacy_policy_changed' });
});

function floorFixture() {
  const before = [{ name: '001_initial.sql', sha256: '1'.repeat(64) }];
  const after = [...before, { name: '002_next.sql', sha256: '2'.repeat(64) }];
  const id = '11111111-1111-4111-8111-111111111111';
  const request = { runId: 12, runAttempt: 1, sourceSha: sha, sourceTree: tree, controllerSha: main,
    operatorImage: installation.image, configSha256: installation.configSha256 };
  const chain = [{ record: { data: { format: 'freedom.shared-floor-seed/v1', authority: { legacyFloorSha256: '3'.repeat(64) },
    state: { sourceSha: main, deployedSourceSha: main, sourceTree: tree, schemaVersion: 1, schemaLedger: before,
      bindingsSha256: '4'.repeat(64), materialPolicySha256: '5'.repeat(64), pending: null } } } }];
  const options = { isAncestor: (a, b) => (a === main && b === sha) || a === b };
  const event = (kind, stage, proof, extra = {}) => ({ record: { data: { format: 'freedom.shared-floor-event/v1',
    kind, stage, proof, runId: 12, runAttempt: 1, ...extra } } });
  const add = value => { chain.push(value); return replayReleaseFloor(chain, options).state; };
  const begin = event('begin', undefined, undefined, { request, candidate: { sourceSha: sha, sourceTree: tree, schemaLedger: after } });
  const capture = { format: 'freedom.shared-capture-policy-intent/v1', pid: 123, application: 'fp-capture-' + id,
    revision: 'shared-backup-' + id, before: '6'.repeat(64), automaticRetry: false };
  const archive = { setId: id, archiveSha256: '7'.repeat(64), bytes: 1234, automaticRetry: false };
  const backup = sourceSha => ({ ...archive, sourceSha, remoteReadback: 'verified', restore: 'database_and_objects_restored',
    cleanupVerified: true, exposure: 'quarantine' });
  const runBackup = (stage, sourceSha) => {
    add(event('intent', stage, capture, { operation: 'capture-policy' }));
    add(event('intent', stage, archive, { operation: 'archive' })); return add(event('passed', stage, backup(sourceSha)));
  };
  const commit = { transactionId: '123', source: sha, tree, beforeDigest: migrationLedgerDigest(before),
    afterDigest: migrationLedgerDigest(after), automaticRetry: false };
  return { chain, options, event, add, begin, runBackup, before, after, commit, id, request };
}

test('shared floor advances immediately after confirmed commit and keeps incomplete later verification unsettled', () => {
  const f = floorFixture(); f.add(f.begin); f.runBackup('backup-before', main);
  f.add(f.event('intent', 'migration', f.commit, { operation: 'commit' }));
  let state = f.add(f.event('committed', 'migration', { ...f.commit, ledger: f.after }));
  assert.equal(state.sourceSha, sha); assert.equal(state.schemaVersion, 2); assert.equal(state.pending.stage, 1);
  assert.throws(() => replayReleaseFloor([...f.chain, f.begin], f.options), /release_floor_unsettled/);
  assert.throws(() => replayReleaseFloor([...f.chain, f.event('passed', 'deploy', {})], f.options), /release_floor_stage_mismatch/);
  f.add(f.event('passed', 'migration', { transactionId: '123', commitStatus: 'confirmed', ledgerVerified: true,
    runtimeGrantsVerified: true, ledgerSha256: migrationLedgerDigest(f.after) }));
  f.add(f.event('intent', 'deploy', { sourceSha: sha, previousSourceSha: main, previousVersion: f.id,
    configSha256: '8'.repeat(64), automaticRetry: false }, { operation: 'publish' }));
  f.add(f.event('passed', 'deploy', { sourceSha: sha, providerConfirmed: true, versionId: f.id }));
  f.add(f.event('passed', 'health', { sourceSha: sha, statusCode: 200, schemaVerified: true, smokePassed: true }));
  f.runBackup('backup-after', sha);
  assert.throws(() => replayReleaseFloor([...f.chain, f.event('passed', 'handoff', { scheduledBackupsVerified: true })], f.options),
    /release_floor_schedule_unverified/);
  state = f.add(f.event('passed', 'handoff', { cleanupVerified: true, schedule: { format: 'freedom.verified-scheduled-backup/v1',
    runId: 10, operatorImage: f.request.operatorImage, configSha256: f.request.configSha256,
    receiptSha256: '9'.repeat(64), completedAt: '2026-10-25T00:00:00Z' } }));
  assert.equal(state.pending, null); assert.equal(state.deployedSourceSha, sha);
});

test('shared floor rejects rollback, changed ledger, missing mutation intents and duplicate attempts', () => {
  for (const patch of [value => { value.candidate.schemaLedger[0].sha256 = 'f'.repeat(64); },
    value => { value.request.sourceSha = value.candidate.sourceSha = 'f'.repeat(40); }]) {
    const f = floorFixture(), begin = structuredClone(f.begin); patch(begin.record.data);
    assert.throws(() => replayReleaseFloor([...f.chain, begin], f.options), /release_floor_(ledger|source)_rewind/);
  }
  const f = floorFixture(); f.add(f.begin);
  assert.throws(() => replayReleaseFloor([...f.chain, f.event('passed', 'backup-before', {})], f.options), /release_floor_capture_intent_missing/);
  f.runBackup('backup-before', main);
  const intent = f.event('intent', 'migration', f.commit, { operation: 'commit' }); f.add(intent);
  assert.throws(() => replayReleaseFloor([...f.chain, intent], f.options), /release_floor_intent_invalid/);
  assert.throws(() => replayReleaseFloor([...f.chain, f.event('passed', 'migration', { transactionId: '123', commitStatus: 'confirmed',
    ledgerVerified: true, runtimeGrantsVerified: true, ledgerSha256: migrationLedgerDigest(f.after) })], f.options), /release_floor_commit_unverified/);
});

test('failed shared publish intent prevents all provider mutations', async t => {
  const f = await deployFixture(t); let calls = 0;
  await assert.rejects(f.deployer.publish({ ...f.args,
    async retainIntent() { throw Error('synthetic shared intent failed'); }, async execute() { calls++; } }), /synthetic shared intent failed/);
  assert.equal(calls, 0);
});

test('Worker Logs changes are rejected before upload and explicit disabled state is preserved', async t => {
  const f = await deployFixture(t); let calls = 0;
  f.setLogs({ enabled: false }); assert.deepEqual((await f.deployer.inspect()).observability, { enabled: false });
  for (const value of [{ enabled: true }, { enabled: false, logs: { enabled: true } }, { enabled: false, traces: { enabled: true } }]) {
    f.setLogs(value);
    await assert.rejects(f.deployer.publish({ ...f.args, async execute() { calls++; } }), /release_deploy_observability_unsupported/);
  }
  assert.equal(calls, 0);
});

test('portable configuration cannot select programs, foreign resources, profiles or database logins', () => {
  const value = { format: 'freedom.shared-release-config/v1', target: 'staging-next', accountId: 'a'.repeat(32), zoneId: 'b'.repeat(32),
    mediaBucket: 'fixture-media', backupBucket: 'fixture-backups',
    database: { name: 'freedom_staging_next', host: 'fixture.pg.psdb.cloud', port: '5432', loginSuffix: 'fixture' },
    floor: { epoch: '11111111-1111-4111-8111-111111111111', seedSha256: 'c'.repeat(64) },
    migrationProfile: { format: 'freedom.migrations/legacy-v1', first: 1, last: 189, known_gaps: [22] } };
  const parsed = validatePortableConfig(value, 'staging-next');
  const url = suffix => `postgresql://freedom_staging_next${suffix}.fixture:synthetic@fixture.pg.psdb.cloud:5432/freedom_staging_next?sslmode=verify-full`;
  const credentials = { migrationDatabaseUrl: url('_migrator'), runtimeDatabaseUrl: url('_app'), backupDatabaseUrl: url('_backup') };
  assert.equal(portableConnections(parsed, credentials).runtime.options.ssl.rejectUnauthorized, true);
  const codeCredentials = { ...credentials }; delete codeCredentials.backupDatabaseUrl;
  assert.deepEqual(Object.keys(portableConnections(parsed, codeCredentials, { includeBackup: false })), ['migrator', 'runtime']);
  assert.throws(() => portableConnections(parsed, codeCredentials));
  for (const change of [v => { v.program = '/bin/sh'; }, v => { v.database.host = 'foreign.invalid'; },
    v => { v.migrationProfile.format = 'freedom.migrations/dag-v2'; }, v => { v.database.name = 'freedom_next'; },
    v => { v.backupBucket = v.mediaBucket; }, v => { v.floor.seedSha256 = 'untrusted'; }]) {
    const changed = structuredClone(value); change(changed); assert.throws(() => validatePortableConfig(changed, 'staging-next'));
  }
  assert.throws(() => portableConnections(parsed, { ...credentials, runtimeDatabaseUrl: url('_migrator') }), /release_pg_connection_invalid/);
  assert.throws(() => portableConnections(parsed, { ...credentials, runtimeDatabaseUrl: url('_app').replace('fixture.pg.psdb.cloud', 'other.pg.psdb.cloud') }),
    /release_config_database_host_changed/);
});

function scheduledFixture() {
  const start = Date.now() - 600000, at = offset => new Date(start + offset).toISOString();
  const run = { id: 77, run_attempt: 1, workflow_id: 9, path: '.github/workflows/shared-backup.yml', event: 'schedule',
    repository: { id: REPOSITORY_ID }, head_repository: { id: REPOSITORY_ID }, head_branch: 'main', head_sha: main,
    status: 'completed', conclusion: 'success', actor: { login: 'teddashh', id: OPERATORS.teddashh },
    triggering_actor: { login: 'arumwu', id: OPERATORS.arumwu }, run_started_at: at(0), updated_at: at(300000) };
  const jobs = ['staging-next', 'next'].map(target => ({ name: `backup (${target})`, run_id: run.id, run_attempt: run.run_attempt,
    head_sha: main, status: 'completed', conclusion: 'success', steps: ['Execute scheduled backup', 'Save public backup receipt'].map(name => ({ name, status: 'completed', conclusion: 'success' })) }));
  const name = 'backup-result-staging-next-77-1';
  const artifact = { id: 99, name, expired: false, digest: 'sha256:' + 'a'.repeat(64),
    workflow_run: { id: 77, repository_id: REPOSITORY_ID, head_repository_id: REPOSITORY_ID, head_branch: 'main', head_sha: main } };
  const receipt = { format: 'freedom.shared-backup/v1', status: 'passed', event: 'schedule', mode: 'backup',
    providerOutcome: 'backup_and_restore_confirmed', operatorEvidence: 'validated-backup-phases/v1', repository: REPOSITORY,
    repositoryId: REPOSITORY_ID, controllerSha: main, target: 'staging-next', runId: 77, runAttempt: 1, sourceSha: sha, sourceTree: tree,
    operatorImage: installation.image, configSha256: installation.configSha256, original: run.actor, triggeredBy: run.triggering_actor,
    admittedAt: at(1000), completedAt: at(200000), phases: BACKUP_PHASES.map((name, i) => ({ name, status: 'passed',
      startedAt: at(2000 + i * 10000), completedAt: at(3000 + i * 10000) })) };
  const state = { run, jobs, artifact, receipt, latestId: 77 };
  const api = async path => {
    if (path.endsWith('/workflows/shared-backup.yml')) return { id: 9, path: run.path, state: 'active' };
    if (path.includes('/workflows/9/runs?')) return { total_count: 1, workflow_runs: [{ id: state.latestId }] };
    if (path.endsWith('/actions/runs/77')) return structuredClone(run);
    if (path.includes('/compare/')) return { status: 'identical', merge_base_commit: { sha: main } };
    if (path.includes('/jobs?')) return { total_count: jobs.length, jobs: structuredClone(jobs) };
    if (path.includes('/artifacts?')) return { total_count: 1, artifacts: [structuredClone(artifact)] };
    throw Error('unexpected scheduler fixture request');
  };
  api.readArtifact = async () => structuredClone(receipt);
  return { state, api, admission: { ...request(), mainShaObserved: main } };
}

test('natural backup handoff authenticates the completed main run, both jobs and exact environment artifact', async () => {
  const f = scheduledFixture(), proof = await requireScheduledBackup(f.api, f.admission, installation);
  assert.equal(proof.runId, 77); assert.equal(proof.runAttempt, 1); assert.equal(proof.artifactId, 99);
  assert.equal(proof.receiptSha256, hash(JSON.stringify(f.state.receipt)));
});

test('manual, failed, skipped, stale, foreign and forged backup evidence cannot authorize handoff', async () => {
  const mutations = [s => { s.run.event = 'workflow_dispatch'; }, s => { s.run.conclusion = 'failure'; },
    s => { s.run.head_repository.id = 123; }, s => { s.run.head_branch = 'feature'; },
    s => { s.jobs[0].steps[0].conclusion = 'skipped'; }, s => { s.artifact.expired = true; },
    s => { s.artifact.workflow_run.head_sha = sha; }, s => { s.receipt.target = 'next'; },
    s => { s.receipt.configSha256 = 'f'.repeat(64); }, s => { s.receipt.operatorEvidence = 'caller-asserted'; },
    s => { s.receipt.phases[1].status = 'failed'; }, s => { s.receipt.runAttempt = 2; }, s => { s.run.run_attempt = 2; },
    s => { s.receipt.completedAt = '2026-01-01T00:00:00Z'; }, s => { s.run.actor.id = 123; }];
  for (const change of mutations) {
    const f = scheduledFixture(); change(f.state); await assert.rejects(requireScheduledBackup(f.api, f.admission, installation));
  }
  const f = scheduledFixture(); f.api.readArtifact = async () => { f.state.run.run_attempt++; return structuredClone(f.state.receipt); };
  await assert.rejects(requireScheduledBackup(f.api, f.admission, installation), /release_schedule_run_invalid/);
});

test('backup and image entries validate their own main workflow identity and actual operator permissions', async () => {
  const env = { ...environment(), GITHUB_WORKFLOW_REF: `${REPOSITORY}/.github/workflows/shared-backup.yml@refs/heads/main`,
    GITHUB_EVENT_NAME: 'schedule', BACKUP_CRON };
  assert.equal(backupRequestFromEnvironment(env, sha).event, 'schedule');
  assert.throws(() => backupRequestFromEnvironment({ ...env, BACKUP_CRON: '* * * * *' }, sha));
  assert.throws(() => backupRequestFromEnvironment({ ...env, GITHUB_REF: 'refs/heads/feature' }, sha));
  const imageEnv = { ...environment(), CONTROLLER_SHA: sha,
    GITHUB_WORKFLOW_REF: `${REPOSITORY}/.github/workflows/release-operator-image.yml@refs/heads/main` };
  assert.equal((await admitImage(imageEnv, fixtureApi())).sourceSha, sha);
  await assert.rejects(admitImage({ ...imageEnv, GITHUB_ACTOR: 'unknown' }, fixtureApi()), /release_operator_not_allowed/);
  await assert.rejects(admitImage({ ...imageEnv, GITHUB_REF: 'refs/heads/feature' }, fixtureApi()), /release_image_workflow_invalid/);
});

test('backup operator receipt requires actual restore, cleanup, retained pins and release of the lease', () => {
  const admission = { ...request(), mode: 'backup' }, full = resultFixture(admission);
  const value = { ...full, format: 'freedom.shared-backup-operator-result/v1', phases: [
    { ...full.phases[0], previousSourceSha: sha }, { ...full.phases[5], name: 'backup' },
    { ...full.phases[6], sourcePinsRetained: true }] };
  assert.equal(validateBackupOperatorResult(value, admission, installation, 'e'.repeat(64)).length, 3);
  for (const [index, patch] of [[1, { remoteReadback: 'not_run' }], [1, { exposure: 'public' }],
    [2, { sourcePinsRetained: false }], [2, { leaseReleased: false }]]) {
    const changed = structuredClone(value); Object.assign(changed.phases[index], patch);
    assert.throws(() => validateBackupOperatorResult(changed, admission, installation, 'e'.repeat(64)));
  }
});

test('scheduled backup uses the same floor and cannot overlap or change the committed source', () => {
  const f = floorFixture(), request = { ...f.request, sourceSha: main }, begin = f.event('backup-begin', undefined, undefined, { request });
  f.add(begin); assert.throws(() => replayReleaseFloor([...f.chain, f.begin], f.options), /release_floor_unsettled/);
  const state = f.runBackup('backup', main); assert.equal(state.pending, null); assert.equal(state.sourceSha, main);
  const changed = structuredClone(begin); changed.record.data.request.sourceSha = sha;
  assert.throws(() => replayReleaseFloor([...f.chain, changed], f.options), /release_floor_backup_source_changed/);
});

function failedBackupFixture() {
  const f = scheduledFixture();
  Object.assign(f.state.run, { event: 'workflow_dispatch', conclusion: 'failure' });
  f.state.jobs.splice(1); f.state.jobs[0].conclusion = 'failure'; f.state.jobs[0].steps[0].conclusion = 'failure';
  Object.assign(f.state.receipt, { status: 'failed', event: 'workflow_dispatch', providerOutcome: 'unknown_until_confirmed' });
  delete f.state.receipt.operatorEvidence; f.state.receipt.phases = [];
  Object.assign(f.admission, { mode: 'backup', event: 'workflow_dispatch', recoverRunId: 77, sourceTree: tree });
  return f;
}

test('manual recovery authenticates a failed backup, not a caller-supplied cleanup claim', async () => {
  const f = failedBackupFixture(), proof = await requireFailedBackup(f.api, f.admission, installation);
  assert.equal(proof.runId, 77); assert.equal(proof.receiptSha256, hash(JSON.stringify(f.state.receipt)));
  assert.equal(proof.cleanupVerified, undefined);
  for (const mutate of [s => { s.run.status = 'in_progress'; }, s => { s.run.conclusion = 'success'; },
    s => { s.run.head_repository.id = 2; }, s => { s.run.head_branch = 'feature'; },
    s => { s.run.actor.id++; }, s => { s.run.run_attempt++; }, s => { s.jobs[0].steps[0].conclusion = 'skipped'; },
    s => { s.jobs[0].steps[1].conclusion = 'failure'; }, s => { s.receipt.target = 'next'; },
    s => { s.artifact.workflow_run.head_sha = sha; }, s => { s.artifact.expired = true; },
    s => { s.receipt.sourceSha = main; }, s => { s.receipt.configSha256 = 'f'.repeat(64); }]) {
    const bad = failedBackupFixture(); mutate(bad.state);
    await assert.rejects(requireFailedBackup(bad.api, bad.admission, installation));
  }
  const changed = failedBackupFixture(); changed.api.readArtifact = async () => {
    changed.state.run.run_attempt++; return structuredClone(changed.state.receipt);
  };
  await assert.rejects(requireFailedBackup(changed.api, changed.admission, installation));
});

test('backup recovery input is explicit, manual-only and cannot name the current run', () => {
  const env = { ...environment(), GITHUB_WORKFLOW_REF: `${REPOSITORY}/.github/workflows/shared-backup.yml@refs/heads/main`,
    BACKUP_RECOVER_RUN_ID: '77' };
  assert.equal(backupRequestFromEnvironment(env, sha).recoverRunId, 77);
  for (const value of ['100', '0', '-1', '1e2', '77\n', 'abc']) {
    assert.throws(() => backupRequestFromEnvironment({ ...env, BACKUP_RECOVER_RUN_ID: value }, sha));
  }
  assert.throws(() => backupRequestFromEnvironment({ ...env, GITHUB_EVENT_NAME: 'schedule', BACKUP_CRON }, sha));
});

test('abandoned backup keeps history and floor; archive, release and unverified cleanup remain blocked', () => {
  const f = floorFixture(), old = { ...f.request, sourceSha: main };
  f.add(f.event('backup-begin', undefined, undefined, { request: old }));
  const capture = { format: 'freedom.shared-capture-policy-intent/v1', pid: 123, application: 'fp-capture-' + f.id,
    revision: 'shared-backup-' + f.id, before: '6'.repeat(64), automaticRetry: false };
  f.add(f.event('intent', 'backup', capture, { operation: 'capture-policy' }));
  const prior = replayReleaseFloor(f.chain, f.options).state;
  const proof = { format: 'freedom.abandoned-backup/v1', recovery: { ...old, format: 'freedom.verified-failed-backup/v1',
    receiptSha256: '9'.repeat(64), artifactId: 99, artifactDigest: 'sha256:' + '9'.repeat(64), completedAt: '2026-10-26T00:00:00Z' },
    settledBy: { ...old, runId: 13 }, sourceSha: main, sourceTree: tree, bindingsSha256: prior.bindingsSha256,
    ledgerSha256: migrationLedgerDigest(prior.schemaLedger), materialPolicySha256: prior.materialPolicySha256,
    maintenanceEnabled: false, domainMaintenanceEnabled: false, deletionFences: 0, captureBackendAbsent: true,
    captureRevision: capture.revision, sourcePins: 'retained', archiveIntent: 'absent', observedAt: '2026-10-26T01:00:00Z' };
  for (const patch of [{ maintenanceEnabled: true }, { domainMaintenanceEnabled: true }, { deletionFences: 1 },
    { captureBackendAbsent: false }, { captureRevision: 'other' }, { sourceSha: sha }, { sourcePins: 'released' },
    { materialPolicySha256: 'f'.repeat(64) }, { recovery: { ...proof.recovery, runId: 99 } }, { settledBy: old }]) {
    assert.throws(() => replayReleaseFloor([...f.chain, f.event('backup-abandoned', 'backup', { ...proof, ...patch })], f.options));
  }
  const archive = f.event('intent', 'backup', { setId: f.id, archiveSha256: '7'.repeat(64), bytes: 123, automaticRetry: false }, { operation: 'archive' });
  assert.throws(() => replayReleaseFloor([...f.chain, archive, f.event('backup-abandoned', 'backup', proof)], f.options));
  const g = floorFixture(); g.add(g.begin);
  assert.throws(() => replayReleaseFloor([...g.chain, g.event('backup-abandoned', 'backup-before', proof)], g.options));
  const state = f.add(f.event('backup-abandoned', 'backup', proof));
  assert.deepEqual(state, { ...prior, pending: null }); assert.equal(f.chain.length, 4);
  assert.equal(f.chain[2].record.data.kind, 'intent');
});

async function environmentCheckFixture(t, decisions, liveFlags, target = 'staging-next') {
  const f = await deployFixture(t, decisions, liveFlags, { target }), calls = [];
  const value = { format: 'freedom.shared-release-config/v1', target, accountId: 'a'.repeat(32), zoneId: 'b'.repeat(32),
    mediaBucket: 'fixture-media', backupBucket: 'fixture-backups',
    database: { name: target === 'next' ? 'freedom_next' : 'freedom_staging_next', host: 'fixture.pg.psdb.cloud', port: '5432', loginSuffix: 'fixture' },
    floor: { epoch: '11111111-1111-4111-8111-111111111111', seedSha256: 'c'.repeat(64) },
    migrationProfile: { format: 'freedom.migrations/legacy-v1', first: 1, last: 189, known_gaps: [22] } };
  const config = JSON.stringify(value), env = { RELEASE_CONFIG_JSON: config, RELEASE_CONFIG_SHA256: hash(config),
    CLOUDFLARE_API_TOKEN: 'fixture-management-secret', CF_ACCESS_CLIENT_ID: 'fixture-access-id', CF_ACCESS_CLIENT_SECRET: 'fixture-access-secret',
    RELEASE_ENABLED: 'false', BACKUP_ENABLED: 'false' };
  const fetchImpl = async (address, options) => {
    const url = new URL(address); calls.push({ url, options });
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, url.origin === 'https://staging.freetwai.com'
      || url.pathname.endsWith('/tokens/verify') || url.pathname.includes('/r2/buckets/') ? 'manual' : 'error');
    if (url.origin === 'https://api.cloudflare.com') {
      assert.equal(options.headers.Authorization, 'Bearer ' + env.CLOUDFLARE_API_TOKEN);
      assert(!('CF-Access-Client-Id' in options.headers)); assert(!('CF-Access-Client-Secret' in options.headers));
      if (url.pathname.endsWith('/tokens/verify')) return Response.json({ success: true, result: { status: 'active' } });
      if (url.pathname.includes('/r2/buckets/')) return Response.json({ success: true, result: [{ key: 'private-object-do-not-publish' }] });
      return f.fetchImpl(address, options);
    }
    assert.equal(url.href, 'https://staging.freetwai.com/api/v1/health');
    assert.equal(options.headers['CF-Access-Client-Id'], env.CF_ACCESS_CLIENT_ID);
    assert.equal(options.headers['CF-Access-Client-Secret'], env.CF_ACCESS_CLIENT_SECRET);
    assert(!('Authorization' in options.headers));
    return Response.json({ status: 'ok', release_sha: f.before.sourceSha, private: 'private-health-do-not-publish' });
  };
  return { env, value, fetchImpl, calls, f };
}

test('credential check works with releases disabled, makes only GETs and never attests a deployment', async t => {
  const f = await environmentCheckFixture(t);
  assert.equal(requestFromEnvironment({ ...environment(), RELEASE_MODE: 'check' }).mode, 'check');
  const report = await checkEnvironment(f.env, 'staging-next', { fetchImpl: f.fetchImpl });
  assert.equal(report.status, 'passed'); assert.equal(report.checks.length, 5);
  assert.equal(report.cloudflareTokenKind, 'account');
  assert.equal(report.observedSourceSha, f.f.before.sourceSha);
  assert.equal(report.healthSourceSha, report.observedSourceSha);
  assert.equal(report.databaseCredentials, 'not_checked'); assert.equal(report.writePermissions, 'not_checked');
  assert.equal(report.deployment, 'not_run'); assert.equal(report.backupAndRestore, 'not_run');
  assert(f.calls.length > 5);
  const serialized = JSON.stringify(report);
  for (const secret of [f.env.CLOUDFLARE_API_TOKEN, f.env.CF_ACCESS_CLIENT_SECRET, f.env.CF_ACCESS_CLIENT_ID,
    'private-object-do-not-publish', 'private-health-do-not-publish', 'fixture-backups', 'fixture.pg.psdb.cloud']) assert(!serialized.includes(secret));
});

test('credential diagnostics retain named failures without leaking provider bodies or exception messages', async t => {
  const f = await environmentCheckFixture(t);
  const report = await checkEnvironment(f.env, 'staging-next', { fetchImpl: async (url, options) => {
    if (url.includes('/tokens/verify')) return new Response('private-api-body', { status: 403 });
    if (url.includes('/r2/buckets/fixture-backups/')) throw Error('private-exception-' + f.env.CLOUDFLARE_API_TOKEN);
    if (url.startsWith('https://staging.')) return new Response('private-access-body', { status: 302 });
    return f.fetchImpl(url, options);
  } });
  assert.equal(report.status, 'failed');
  assert.deepEqual(report.checks.map(c => c.status), ['failed', 'passed', 'passed', 'failed', 'failed']);
  assert.equal(report.checks[0].httpStatus, 403); assert.equal(report.checks[4].httpStatus, 302);
  assert.equal(report.checks[4].error, 'release_environment_redirect_rejected');
  assert(!JSON.stringify(report).includes('private-')); assert(!JSON.stringify(report).includes(f.env.CLOUDFLARE_API_TOKEN));
});

test('an active user token is identified without accepting it as an account service credential', async t => {
  const f = await environmentCheckFixture(t), tokenPaths = [];
  const report = await checkEnvironment(f.env, 'staging-next', { fetchImpl: async (url, options) => {
    if (url.endsWith('/tokens/verify')) {
      tokenPaths.push(new URL(url).pathname);
      if (url.includes('/accounts/')) return new Response('private-account-error', { status: 401 });
      assert.equal(options.redirect, 'manual'); assert.equal(options.method, 'GET');
      assert.equal(options.headers.Authorization, 'Bearer ' + f.env.CLOUDFLARE_API_TOKEN);
      return Response.json({ success: true, result: { status: 'active', id: 'private-token-id' } });
    }
    return f.fetchImpl(url, options);
  } });
  assert.deepEqual(tokenPaths, ['/client/v4/accounts/' + 'a'.repeat(32) + '/tokens/verify', '/client/v4/user/tokens/verify']);
  assert.equal(report.status, 'failed'); assert.equal(report.cloudflareTokenKind, 'user');
  assert.equal(report.checks[0].error, 'release_account_owned_token_required');
  assert.equal(report.checks[0].httpStatus, 401);
  assert(!JSON.stringify(report).includes('private-'));
});

test('token verification transport and server errors never trigger a user-token fallback', async t => {
  for (const failure of [() => { throw Error('private-network-detail'); }, () => new Response('private-api-detail', { status: 503 })]) {
    const f = await environmentCheckFixture(t); let attempts = 0;
    const report = await checkEnvironment(f.env, 'staging-next', { fetchImpl: (url, options) => {
      if (url.endsWith('/tokens/verify')) { attempts++; assert(url.includes('/accounts/')); return failure(); }
      return f.fetchImpl(url, options);
    } });
    assert.equal(attempts, 1); assert.equal(report.status, 'failed');
    assert.equal(report.cloudflareTokenKind, undefined); assert(!JSON.stringify(report).includes('private-'));
    assert(['release_environment_http_failed', 'release_environment_transport_failed'].includes(report.checks[0].error));
  }
});

test('real HTTP redirect is reported without following it or forwarding Access credentials', async t => {
  const f = await environmentCheckFixture(t), received = [];
  const server = createServer((req, res) => {
    received.push(req.url);
    res.writeHead(302, { Location: '/credential-sink?private-location-data' }); res.end('private-redirect-body');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const report = await checkEnvironment(f.env, 'staging-next', { fetchImpl: (url, options) => url.startsWith('https://staging.')
    ? fetch(`http://127.0.0.1:${server.address().port}/health`, options) : f.fetchImpl(url, options) });
  assert.deepEqual(received, ['/health']);
  assert.equal(report.checks.at(-1).httpStatus, 302);
  assert.equal(report.checks.at(-1).error, 'release_environment_redirect_rejected');
  assert.equal(report.status, 'failed'); assert(!JSON.stringify(report).includes('private-'));
});

test('credential checks reject wrong config pins before network and wrong health versions after reading', async t => {
  const f = await environmentCheckFixture(t);
  for (const env of [{ ...f.env, RELEASE_CONFIG_SHA256: 'f'.repeat(64) }, { ...f.env, RELEASE_CONFIG_JSON: '{}' }]) {
    await assert.rejects(checkEnvironment(env, 'staging-next', { fetchImpl() { assert.fail('no network for unpinned config'); } }), /release_config_pin_mismatch/);
  }
  const report = await checkEnvironment(f.env, 'staging-next', { fetchImpl: (url, options) => url.startsWith('https://staging.')
    ? Response.json({ status: 'ok', release_sha: 'f'.repeat(40) }) : f.fetchImpl(url, options) });
  assert.equal(report.status, 'failed'); assert.equal(report.checks.at(-1).error, 'release_environment_health_source_mismatch');
});

test('production health never receives staging service credentials even when they exist in the environment', async t => {
  const f = await environmentCheckFixture(t);
  const config = JSON.stringify({ ...f.value, target: 'next', database: { ...f.value.database, name: 'freedom_next' } });
  let health = 0;
  const report = await checkEnvironment({ ...f.env, RELEASE_CONFIG_JSON: config, RELEASE_CONFIG_SHA256: hash(config) }, 'next', {
    fetchImpl: async (url, options) => {
      assert(!('CF-Access-Client-Id' in options.headers)); assert(!('CF-Access-Client-Secret' in options.headers));
      if (url === 'https://freetwai.com/api/v1/health') {
        health++; assert(!('Authorization' in options.headers)); return Response.json({ status: 'ok', release_sha: sha });
      }
      return new Response('', { status: 403 });
    },
  });
  assert.equal(health, 1); assert.equal(report.checks.at(-1).name, 'public_health');
  assert.equal(report.checks.at(-1).status, 'passed'); assert.equal(report.status, 'failed');
});

test('public backup diagnostics accept only exact enumerated codes independently', () => {
  const value = resultFixture(); value.phases = value.phases.slice(0, 2); value.phases[1].status = 'failed';
  value.phases[1].backupFailure = { stage: 'preflight', code: 'daily_backup_cleanup_failed', cleanupVerified: false,
    phaseCode: 'backup_database_permission_denied', cleanupCode: 'release_backup_worker_changed' };
  const progress = () => operatorProgress(value, request(), installation, 'e'.repeat(64)).at(-1).backupFailure;
  assert.equal(progress().phaseCode, 'backup_database_permission_denied');
  assert.equal(progress().cleanupCode, 'release_backup_worker_changed');
  for (const secret of ['private-token', 'release_backup_private_token', 'release_backup_worker_changed\nsecret', { code: 'secret' }]) {
    Object.assign(value.phases[1].backupFailure, { phaseCode: secret, cleanupCode: secret });
    assert.equal(progress().phaseCode, undefined); assert.equal(progress().cleanupCode, undefined);
  }
});

test('BEGIN-only eligibility is derived from authenticated pre-capture progress, not caller claims', async () => {
  const setup = () => { const f = failedBackupFixture(); f.state.receipt.operatorProgress = [
    { name: 'preflight', reportedStatus: 'passed' }, { name: 'backup', reportedStatus: 'failed',
      backupFailure: { stage: 'preflight', snapshotDump: 'not_started', cleanupVerified: false } }]; return f; };
  const f = setup(); assert.equal((await requireFailedBackup(f.api, f.admission, installation)).failureBoundary, 'before_capture');
  for (const mutate of [p => { p.pop(); }, p => { p[0].reportedStatus = 'failed'; },
    p => { p[1].backupFailure.stage = 'seal'; }, p => { p[1].backupFailure.snapshotDump = 'running'; },
    p => { delete p[1].backupFailure; }, p => { p[1].reportedStatus = 'passed'; }]) {
    const bad = setup(); mutate(bad.state.receipt.operatorProgress);
    assert.equal((await requireFailedBackup(bad.api, bad.admission, installation)).failureBoundary, undefined);
  }
});

test('BEGIN-only floor recovery preserves history and refuses intents, unrelated runs and missing readback', () => {
  const f = floorFixture(), old = { ...f.request, sourceSha: main };
  f.add(f.event('backup-begin', undefined, undefined, { request: old }));
  const prior = replayReleaseFloor(f.chain, f.options).state;
  const proof = { format: 'freedom.abandoned-backup/v1', recovery: { ...old, format: 'freedom.verified-failed-backup/v1',
    failureBoundary: 'before_capture', receiptSha256: '9'.repeat(64), artifactId: 99,
    artifactDigest: 'sha256:' + '9'.repeat(64), completedAt: '2026-10-26T00:00:00Z' },
    settledBy: { ...old, runId: 13 }, sourceSha: main, sourceTree: tree, bindingsSha256: prior.bindingsSha256,
    ledgerSha256: migrationLedgerDigest(prior.schemaLedger), materialPolicySha256: prior.materialPolicySha256,
    failureBoundary: 'before_capture', maintenanceEnabled: false, domainMaintenanceEnabled: false,
    deletionFences: 0, captureBackendAbsent: true, sourcePins: 'retained', archiveIntent: 'absent',
    observedAt: '2026-10-26T01:00:00Z' };
  for (const patch of [{ failureBoundary: undefined }, { captureBackendAbsent: false }, { maintenanceEnabled: true },
    { deletionFences: 1 }, { ledgerSha256: 'f'.repeat(64) }, { recovery: { ...proof.recovery, failureBoundary: undefined } },
    { recovery: { ...proof.recovery, runId: 999 } }, { recovery: { ...proof.recovery, runAttempt: 2 } },
    { recovery: { ...proof.recovery, operatorImage: 'wrong' } }, { observedAt: '2026-10-25T00:00:00Z' }]) {
    assert.throws(() => replayReleaseFloor([...f.chain, f.event('backup-abandoned', 'backup', { ...proof, ...patch })], f.options));
  }
  const archive = f.event('intent', 'backup', { setId: f.id, archiveSha256: '7'.repeat(64), bytes: 123, automaticRetry: false }, { operation: 'archive' });
  assert.throws(() => replayReleaseFloor([...f.chain, archive, f.event('backup-abandoned', 'backup', proof)], f.options));
  const capture = f.event('intent', 'backup', { format: 'freedom.shared-capture-policy-intent/v1', pid: 123,
    application: 'fp-capture-' + f.id, revision: 'shared-backup-' + f.id, before: '6'.repeat(64), automaticRetry: false }, { operation: 'capture-policy' });
  assert.throws(() => replayReleaseFloor([...f.chain, capture, f.event('backup-abandoned', 'backup', proof)], f.options));
  const advanced = { ...proof, legacyPredecessor: legacyEvidenceFixture({admittedRunId: 13}) };
  assert.equal(replayReleaseFloor([...f.chain, f.event('backup-abandoned', 'backup', advanced)], f.options).state.pending, null);
  for (const patch of [{admittedRunId: 99}, {admittedRunAttempt: 2}, {sourceSha: 'f'.repeat(40)}])
    assert.throws(() => replayReleaseFloor([...f.chain, f.event('backup-abandoned', 'backup', {
      ...advanced, legacyPredecessor: {...advanced.legacyPredecessor, ...patch} })], f.options));
  assert.throws(() => replayReleaseFloor([...f.chain, capture, f.event('backup-abandoned', 'backup', advanced)], f.options));
  const state = f.add(f.event('backup-abandoned', 'backup', proof));
  assert.deepEqual(state, { ...prior, pending: null }); assert.equal(f.chain.length, 3);
  assert.equal(f.chain[1].record.data.kind, 'backup-begin');
});

function backupRecoveryFixture() {
  const f = floorFixture(), old = { ...f.request, sourceSha: main };
  f.add(f.event('backup-begin', undefined, undefined, { request: old }));
  const state = replayReleaseFloor(f.chain, f.options).state, material = [];
  state.materialPolicySha256 = hash(JSON.stringify(material));
  const evidence = { ...old, format: 'freedom.verified-failed-backup/v1', failureBoundary: 'before_capture' };
  const observations = { identity: { database: 'fixture', role: 'maintainer' },
    policy: { enabled: false, domain_media_enabled: false, revision: 'prior' }, backends: [], fences: 0, material };
  const calls = [], queries = []; let proof;
  const q = { async query(sql, values) {
    calls.push(sql); queries.push({ sql, values });
    if (sql.includes('current_database() database')) return { rows: [observations.identity] };
    if (sql.includes('FROM asset_maintenance_policy')) return { rows: [observations.policy] };
    if (sql.includes('FROM pg_stat_activity')) return { rows: observations.backends };
    if (sql.includes('FROM assets')) return { rows: [{ count: observations.fences }] };
    if (sql.includes('FROM domain_media_storage_policy')) return { rows: observations.material };
    return { rows: [] };
  }, release() { calls.push('release'); } };
  const args = { request: { ...old, runId: 13, mode: 'backup', event: 'workflow_dispatch', recoverRunId: old.runId,
    recoveryEvidence: evidence }, database: 'fixture', role: 'maintainer', pool: { options: { database: 'fixture', user: 'maintainer' }, connect: async () => q },
    floor: { state: () => structuredClone(state), assertCurrent: async () => calls.push('floor-current'),
      verifyDatabase: async () => calls.push('verify-ledger-and-coordinate-fence'), abandonBackup: async value => { proof = value; } },
    deployer: { inspect: async () => ({ sourceSha: main, bindingsSha256: state.bindingsSha256 }) },
    lease: { signal: new AbortController().signal, assertHeld() { calls.push('lease-held'); } } };
  return { args, observations, calls, queries, state, proof: () => proof };
}

test('BEGIN-only reconciliation requires independent read-only observations under the lease before append', async () => {
  const setup = backupRecoveryFixture;
  const good = setup(); await reconcileFailedBackup(good.args);
  assert.equal(good.proof().failureBoundary, 'before_capture'); assert.equal(good.proof().archiveIntent, 'absent');
  assert(good.calls.includes('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY'));
  assert(good.calls.includes('verify-ledger-and-coordinate-fence'));
  assert(!good.calls.some(sql => /UPDATE|DELETE|pg_terminate_backend/.test(sql)));
  for (const mutate of [f => { f.observations.identity.role = 'other'; }, f => { f.observations.policy.enabled = true; },
    f => { f.observations.policy.domain_media_enabled = true; }, f => { f.observations.backends.push({ pid: 123 }); },
    f => { f.observations.fences = 1; }, f => { f.observations.material.push({ purpose: 'changed' }); },
    f => { f.args.floor.verifyDatabase = async () => { throw Error('ledger changed'); }; },
    f => { f.args.deployer.inspect = async () => ({ sourceSha: sha }); },
    f => { f.state.pending.request.runId++; }, f => { f.state.pending.intents.archive = {}; },
    f => { delete f.args.request.recoveryEvidence.failureBoundary; },
    f => { f.args.lease.assertHeld = () => { throw Error('lease lost'); }; }]) {
    const bad = setup(); mutate(bad); await assert.rejects(reconcileFailedBackup(bad.args)); assert.equal(bad.proof(), undefined);
  }
});

function codeResult() {
  const admission = { ...request(), releaseKind: 'independent' }, value = resultFixture(admission);
  value.phases = [value.phases[0], { ...value.phases[2], name: 'migration', outcome: 'unchanged', readOnly: true },
    value.phases[3], value.phases[4], value.phases[6]];
  delete value.phases[4].scheduledBackupsVerified;
  return { admission, value };
}
test('ordinary release validates schema, publication, health and lease cleanup without backup evidence', () => {
  assert.equal(requestFromEnvironment(environment()).releaseKind, 'independent');
  const { admission, value } = codeResult();
  assert.deepEqual(validateOperatorResult(value, admission, installation, 'e'.repeat(64)).map(p => p.name),
    ['preflight', 'migration', 'deploy', 'health', 'handoff']);
  for (const [index, patch] of [[0, { leaseHeld: false }], [1, { outcome: 'committed' }], [1, { readOnly: false }],
    [1, { ledgerVerified: false }], [1, { runtimeGrantsVerified: false }], [2, { sourceSha: main }],
    [3, { smokePassed: false }], [4, { leaseReleased: false }]]) {
    const bad = structuredClone(value); Object.assign(bad.phases[index], patch);
    assert.throws(() => validateOperatorResult(bad, admission, installation, 'e'.repeat(64)));
  }
  assert.throws(() => validateOperatorResult(resultFixture(admission), admission, installation, 'e'.repeat(64)));
});
test('production accepts authenticated independent staging receipt and rejects legacy or forged substitutes', async () => {
  const f = stagingFixture(), admission = { ...request(), sourceTree: tree, target: 'next', mainShaObserved: main, releaseKind: 'independent' };
  Object.assign(f.state.receipt, { releaseKind: 'independent', providerOutcome: 'release_confirmed',
    operatorEvidence: 'validated-independent-release/v1', phases: codeResult().value.phases });
  await requireStaging(f.api, admission, installation);
  const legacy = stagingFixture(); await requireStaging(legacy.api, admission, installation);
  for (const patch of [{ releaseKind: undefined }, { providerOutcome: 'release_and_recovery_confirmed' },
    { operatorEvidence: 'validated-seven-phases/v1' }, { sourceSha: main }, { phases: resultFixture().phases }]) {
    const old = { ...f.state.receipt }; Object.assign(f.state.receipt, patch);
    await assert.rejects(requireStaging(f.api, admission, installation)); Object.assign(f.state.receipt, old);
  }
});
test('independent floor advances source after health while retaining ledger and rejecting schema changes or overlapping intents', () => {
  const f = floorFixture(), before = structuredClone(f.chain[0].record.data.state);
  const begin = f.event('release-begin-v2', undefined, undefined, { request: { ...f.request, releaseKind: 'independent' },
    candidate: { sourceSha: sha, sourceTree: tree, schemaLedger: before.schemaLedger } });
  const bad = structuredClone(begin); bad.record.data.candidate.schemaLedger.push({ name: '002_added.sql', sha256: '2'.repeat(64) });
  const pending = replayReleaseFloor([...f.chain, bad], f.options).state.pending;
  assert.equal(pending.candidate.schemaLedger.length, 2); // Approved schema changes are reachable.
  assert.throws(() => replayReleaseFloor([...f.chain, bad, f.event('passed', 'migration', { outcome: 'unchanged', readOnly: true,
    ledgerVerified: true, runtimeGrantsVerified: true, ledgerSha256: migrationLedgerDigest(before.schemaLedger) })], f.options));
  f.add(begin);
  assert.throws(() => replayReleaseFloor([...f.chain, begin], f.options), /release_floor_unsettled/);
  const schema = { outcome: 'unchanged', readOnly: true, ledgerVerified: true, runtimeGrantsVerified: true,
    ledgerSha256: migrationLedgerDigest(before.schemaLedger) };
  assert.throws(() => replayReleaseFloor([...f.chain, f.event('passed', 'migration', { ...schema, readOnly: false })], f.options));
  f.add(f.event('passed', 'migration', schema));
  f.add(f.event('intent', 'deploy', { sourceSha: sha, previousSourceSha: main, previousVersion: f.id,
    configSha256: '3'.repeat(64), automaticRetry: false }, { operation: 'publish' }));
  f.add(f.event('passed', 'deploy', { sourceSha: sha, providerConfirmed: true, versionId: f.id }));
  f.add(f.event('passed', 'health', { sourceSha: sha, statusCode: 200, schemaVerified: true, smokePassed: true }));
  const final = f.add(f.event('passed', 'handoff', { cleanupVerified: true, migrationVerified: true }));
  assert.equal(final.sourceSha, sha); assert.equal(final.deployedSourceSha, sha); assert.equal(final.pending, null);
  assert.deepEqual(final.schemaLedger, before.schemaLedger); assert.equal(final.schemaVersion, before.schemaVersion);
  assert(!JSON.stringify(f.chain).includes('backup-before'));
});
test('deploy reconciliation accepts only an authenticated failed pre-capture backup, not capture or arbitrary input', async () => {
  const f = failedBackupFixture();
  Object.assign(f.admission, { mode: 'deploy', releaseKind: 'independent', sourceSha: main });
  await assert.rejects(requireFailedBackup(f.api, f.admission, installation), /release_backup_recovery_boundary_invalid/);
  f.state.receipt.operatorProgress = [{ name: 'preflight', reportedStatus: 'passed' },
    { name: 'backup', reportedStatus: 'failed', backupFailure: { stage: 'preflight', snapshotDump: 'not_started' } }];
  const proof = await requireFailedBackup(f.api, f.admission, installation);
  assert.equal(proof.sourceSha, sha); assert.equal(proof.failureBoundary, 'before_capture');
  for (const value of ['100', '-1', '77\n', '0', '1e2']) {
    assert.throws(() => requestFromEnvironment({ ...environment(), RELEASE_MODE: 'deploy', RELEASE_RECOVER_BACKUP_RUN_ID: value }));
  }
  assert.equal(requestFromEnvironment({ ...environment(), RELEASE_MODE: 'deploy', RELEASE_RECOVER_BACKUP_RUN_ID: '77' }).recoverRunId, 77);
  assert.throws(() => requestFromEnvironment({ ...environment(), RELEASE_RECOVER_BACKUP_RUN_ID: '77' }));
});
test('release source has no scheduler dependency, backup calls remain conditional and daily schedule is unchanged', async () => {
  const cli = await readFile(new URL('../../shared-release/cli.mjs', import.meta.url), 'utf8');
  assert(!cli.includes('requireScheduledBackup')); assert(!cli.includes('scheduleEvidence'));
  const entry = await readFile(new URL('../../shared-release/portable/entry.mjs', import.meta.url), 'utf8');
  assert(entry.includes("if (!independentRelease) await phase('backup-after'"));
  assert(entry.includes("const proof = plan.pending.length === 0"));
  assert(entry.includes('independent: true'));
  const backup = await readFile(new URL('../../../.github/workflows/shared-backup.yml', import.meta.url), 'utf8');
  assert(backup.includes("cron: '43 5 * * *'")); assert(backup.includes('group: shared-release'));
});

test('independent controller runs without backup credentials or schedule evidence and binds five phases', async t => {
  const fixture = await operatorFixture(t), { admission, value } = codeResult();
  fixture.options.admission = admission; delete fixture.options.credentials.backupDatabaseUrl;
  const oldRun = fixture.options.run;
  fixture.options.run = async (cmd, args, ...rest) => {
    if (args[0] !== 'run') return oldRun(cmd, args, ...rest);
    const input = await readFile(join(fixture.temporaryRoot, 'input/request.json'), 'utf8');
    const request = JSON.parse(input), credentials = JSON.parse(await readFile(join(fixture.temporaryRoot, 'input/credentials.json'), 'utf8'));
    assert.equal(request.scheduleEvidence, undefined); assert.equal(credentials.backupDatabaseUrl, undefined);
    assert.deepEqual(request.requiredPhases, ['preflight', 'migration', 'deploy', 'health', 'handoff']);
    await writeFile(join(fixture.temporaryRoot, 'output/result.json'), JSON.stringify({ ...value, requestSha256: hash(input) }));
  };
  assert.equal((await runOperator(fixture.options)).length, 5);
});

test('independent release executes confirmed migration journal transitions without backup events', () => {
  const f = floorFixture();
  const begin = structuredClone(f.begin); begin.record.data.kind = 'release-begin-v2';
  begin.record.data.request.releaseKind = 'independent'; f.add(begin);
  const confirmed = { ...f.commit, ledger: f.after };
  assert.throws(() => replayReleaseFloor([...f.chain, f.event('committed', 'migration', confirmed)], f.options), /release_floor_commit_unverified/);
  f.add(f.event('intent', 'migration', f.commit, { operation: 'commit' }));
  const uncertain = structuredClone(f.chain);
  assert.throws(() => replayReleaseFloor([...uncertain, begin], f.options), /release_floor_unsettled/);
  assert.throws(() => replayReleaseFloor([...uncertain, f.event('passed', 'migration', {
    outcome: 'unchanged', readOnly: true, ledgerVerified: true, runtimeGrantsVerified: true,
    ledgerSha256: migrationLedgerDigest(f.before) })], f.options));
  const state = f.add(f.event('committed', 'migration', confirmed));
  assert.equal(state.schemaVersion, 2); assert.equal(state.sourceSha, sha);
  f.add(f.event('passed', 'migration', { outcome: 'committed', transactionId: '123', commitStatus: 'confirmed',
    ledgerVerified: true, runtimeGrantsVerified: true, ledgerSha256: migrationLedgerDigest(f.after) }));
  f.add(f.event('intent', 'deploy', { sourceSha: sha, previousSourceSha: main, previousVersion: f.id,
    configSha256: '8'.repeat(64), automaticRetry: false }, { operation: 'publish' }));
  f.add(f.event('passed', 'deploy', { sourceSha: sha, providerConfirmed: true, versionId: f.id }));
  f.add(f.event('passed', 'health', { sourceSha: sha, statusCode: 200, schemaVerified: true, smokePassed: true }));
  assert.equal(f.add(f.event('passed', 'handoff', { cleanupVerified: true, migrationVerified: true })).pending, null);
  assert(!f.chain.some(item => item.record.data.stage?.startsWith('backup')));
  const { admission, value } = codeResult();
  Object.assign(value.phases[1], { outcome: 'committed', commitStatus: 'confirmed', transactionId: '123' });
  delete value.phases[1].readOnly;
  assert.equal(validateOperatorResult(value, admission, installation, 'e'.repeat(64)).length, 5);
  value.phases[1].commitStatus = 'unknown';
  assert.throws(() => validateOperatorResult(value, admission, installation, 'e'.repeat(64)), /release_schema_unconfirmed/);
});

test('independent migration preflight read failure never begins a durable release', async t => {
  const root = await diskFixture(t, 'migration-preflight-'); let began = 0, released = false;
  const client = { on() {}, removeListener() {}, release() { released = true; }, async query(input) {
    const sql = typeof input === 'string' ? input : input.text;
    if (sql.startsWith('SELECT current_database()')) return { rows: [{ database: 'fixture', role: 'fixture_migrator',
      session_role: 'fixture_migrator', schema: 'public' }] };
    if (sql.includes('FROM schema_migrations')) throw Error('synthetic transient preflight read');
    return { rows: [], command: sql };
  } };
  await assert.rejects(runPortableMigration({ pool: { connect: async () => client }, database: 'fixture',
    plan: { sourceCommit: sha, sourceTree: tree, canonical: { sourceCommit: sha } },
    expected: { materialPolicySha256: 'a'.repeat(64), rlsTables: ['fixture'], runtimeUnreadable: [], tablePrivileges: [] },
    previousSourceSha: main, journalRoot: root, independent: true, beginMutation: async () => { began++; },
    lease: { signal: new AbortController().signal, assertHeld() {} }, assertFloor: async () => {},
    verifyRetainedConstraints: async () => {}, retainCommitIntent: async () => { assert.fail('no commit intent'); },
    retainCommittedFloor: async () => { assert.fail('no committed floor'); } }), /synthetic transient preflight read/);
  assert.equal(began, 0); assert.equal(released, true);
  const entry = await readFile(new URL('../../shared-release/portable/entry.mjs', import.meta.url), 'utf8');
  assert(entry.indexOf('unchangedProof = await verifyUnchangedSchema') < entry.indexOf('const begin = () => floor.beginIndependent'));
});

function legacyEvidenceFixture(extra = {}) {
  return { format: 'freedom.verified-legacy-deployment/v1', target: 'staging-next', sourceSha: sha, sourceTree: tree,
    deploymentId: 100, statusId: 101, admittedRunId: 12, admittedRunAttempt: 1,
    completedAt: '2026-10-26T00:00:00Z', verification: [{workflow: '.github/workflows/verify.yml'}, {workflow: '.github/workflows/codeql.yml'}], ...extra };
}

test('legacy pre-adoption failure preserves predecessor for retry; later failures and uncertain POST stay recorded', async t => {
  const root = await mkdtemp(join(tmpdir(), 'legacy-retry-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const previousExitCode = process.exitCode; t.after(() => { process.exitCode = previousExitCode; });
  const source = join(root, 'source'); await mkdir(source);
  fixtureGit(source, ['init', '-q']); await writeFile(join(source, 'app.txt'), 'synthetic source');
  fixtureGit(source, ['add', '.']); fixtureGit(source, ['commit', '-qm', 'fixture']);
  const sourceSha = fixtureGit(source, ['rev-parse', 'HEAD']), sourceTree = fixtureGit(source, ['rev-parse', 'HEAD^{tree}']);
  const creator = {login: 'teddashh', id: OPERATORS.teddashh};
  let runId = 200;
  for (const boundary of ['pull', 'preflight', 'after-adoption', 'uncertain-post']) {
    const deployments = [{id: 100, environment: 'staging-next', task: 'deploy', sha: sourceSha, payload: {}, creator}];
    const statuses = []; let posts = 0, executions = 0;
    const read = fixtureApi(path => path.includes('/deployments?') ? deployments
      : path.includes('/statuses?') ? [{id: 101, state: 'success', creator, created_at: '2026-10-26T00:00:00Z'}]
      : path.includes('/commits/') ? {sha: sourceSha, commit: {tree: {sha: sourceTree}}} : undefined);
    const api = async (path, options) => {
      if (options?.method === 'POST') {
        if (path.endsWith('/deployments')) {
          posts++; deployments.unshift({...options.body, sha: options.body.ref, id: 200, creator});
          if (boundary === 'uncertain-post') throw Error('synthetic reply lost after POST');
          return deployments[0];
        }
        assert(path.endsWith('/deployments/200/statuses')); statuses.push(options.body.state); return {};
      }
      const value = await read(path);
      if (/\/actions\/runs\/\d+$/.test(path)) value.head_sha = sourceSha;
      return value;
    };
    const invoke = async executeOperator => {
      const runner = join(root, String(++runId)); await mkdir(runner);
      process.exitCode = previousExitCode;
      await releaseMain({...environment(), PATH: process.env.PATH, RELEASE_SHA: sourceSha, RELEASE_MODE: 'deploy', RELEASE_COMMAND: 'execute',
        GITHUB_RUN_ID: String(runId), GITHUB_RUN_ATTEMPT: '1', RUNNER_TEMP: runner, RELEASE_SOURCE_DIRECTORY: source,
        RELEASE_ENABLED: 'true', RELEASE_OPERATOR_IMAGE: installation.image, RELEASE_CONFIG_SHA256: installation.configSha256,
        PUBLIC_RECEIPT_DIRECTORY: join(runner, 'public'), GITHUB_STEP_SUMMARY: join(runner, 'summary.md')}, {api, executeOperator: async options => {
          executions++; assert.equal(options.admission.legacyPredecessor.deploymentId, 100);
          return executeOperator(options);
        }});
      const receipt = JSON.parse(await readFile(join(runner, 'public/receipt.json'), 'utf8'));
      const failureCode = receipt.operatorProgress?.at(-1)?.failureCode;
      if (failureCode) assert((await readFile(join(runner, 'summary.md'), 'utf8')).includes(`- Failed phase: \`${failureCode}\``));
      return receipt;
    };
    const passed = [{name: 'preflight', reportedStatus: 'passed'}];
    const failed = await invoke(async ({onProgress}) => {
      if (boundary === 'preflight') await onProgress([{name: 'preflight', reportedStatus: 'failed', failureCode: 'release_floor_unsettled'}]);
      if (boundary === 'after-adoption') await onProgress([...passed, {name: 'migration', reportedStatus: 'failed'}]);
      if (boundary === 'uncertain-post') {
        // The operator's progress observer catches callback errors. Final creation
        // must still surface the original uncertainty, never send a second POST.
        await onProgress(passed).catch(() => {}); await onProgress(passed).catch(() => {});
        return codeResult().value.phases;
      }
      throw Object.assign(Error('synthetic failed boundary'), {code: boundary === 'pull' ? 'release_registry_pull_failed' : 'release_operator_failed'});
    });
    assert.equal(failed.status, 'failed'); assert.equal(executions, 1, failed.error);
    assert.equal(failed.providerOutcome, 'unknown_until_confirmed');
    if (['pull', 'preflight'].includes(boundary)) {
      assert.equal(posts, 0); assert.equal(deployments[0].id, 100); assert.equal(failed.deploymentId, undefined);
      const retried = await invoke(async ({onProgress}) => {
        await onProgress(passed); await onProgress(passed);
        assert.equal(posts, 1); return codeResult().value.phases;
      });
      assert.equal(retried.status, 'passed'); assert.equal(retried.deploymentId, 200);
      assert.equal(posts, 1); assert.deepEqual(statuses, ['in_progress', 'success']);
    } else {
      assert.equal(posts, 1); assert.equal(deployments[0].id, 200);
      if (boundary === 'after-adoption') assert.deepEqual(statuses, ['in_progress', 'failure']);
      else assert.deepEqual(statuses, []);
    }
  }
});

test('legacy predecessor requires latest successful authorized deployment and exact main CI', async () => {
  const creator = { login: 'teddashh', id: OPERATORS.teddashh };
  const deployment = { id: 100, environment: 'staging-next', task: 'deploy', sha, payload: {}, creator };
  const status = { id: 101, state: 'success', creator, created_at: '2026-10-26T00:00:00Z' };
  const setup = (d = deployment, s = status, override = () => undefined) => fixtureApi(path => override(path)
    ?? (path.includes('/deployments?') ? [d] : path.includes('/statuses?') ? [s] : undefined));
  const admission = { ...request(), sourceSha: main, target: 'staging-next' };
  const proof = await requireLegacyPredecessor(setup(), admission);
  assert.equal(proof.sourceSha, sha); assert.equal(proof.deploymentId, 100); assert.equal(proof.verification.length, 2);
  assert.equal(await requireLegacyPredecessor(setup({...deployment, payload: {format: 'freedom.shared-release/v1'}}), admission), undefined);
  for (const patch of [{state: 'failure'}, {state: 'in_progress'}, {creator: {login: 'unknown', id: 1}}, {id: 0}])
    await assert.rejects(requireLegacyPredecessor(setup(deployment, {...status, ...patch}), admission));
  for (const patch of [{sha: 'invalid'}, {creator: {...creator, id: 9}}, {payload: {unknown: true}}])
    await assert.rejects(requireLegacyPredecessor(setup({...deployment, ...patch}), admission));
  await assert.rejects(requireLegacyPredecessor(setup(deployment, status, path => path.includes('/actions/runs/11')
    ? {status: 'completed', conclusion: 'failure'} : undefined), admission));
  let reads = 0;
  await assert.rejects(requireLegacyPredecessor(setup(deployment, status, path => path.includes('/deployments?')
    ? [{...deployment, id: ++reads === 1 ? 100 : 102}] : undefined), admission), /release_legacy_deployment_changed/);
});

test('legacy journal adoption appends source history without changing schema or original seed', () => {
  const f = floorFixture(), original = JSON.stringify(f.chain[0]), state = replayReleaseFloor(f.chain, f.options).state;
  const proof = { evidence: legacyEvidenceFixture(), previousSourceSha: main, bindingsSha256: state.bindingsSha256,
    ledgerSha256: migrationLedgerDigest(state.schemaLedger), materialPolicySha256: state.materialPolicySha256,
    readOnly: true, observedAt: '2026-10-26T01:00:00Z' };
  const adopted = replayReleaseFloor([...f.chain, f.event('legacy-source-adopted', undefined, proof)], f.options).state;
  assert.equal(adopted.sourceSha, sha); assert.equal(adopted.deployedSourceSha, sha);
  assert.deepEqual(adopted.schemaLedger, state.schemaLedger); assert.equal(JSON.stringify(f.chain[0]), original);
  for (const patch of [{readOnly: false}, {previousSourceSha: sha}, {ledgerSha256: '0'.repeat(64)},
    {bindingsSha256: '0'.repeat(64)}, {materialPolicySha256: '0'.repeat(64)},
    {evidence: legacyEvidenceFixture({sourceSha: 'f'.repeat(40)})}])
    assert.throws(() => replayReleaseFloor([...f.chain, f.event('legacy-source-adopted', undefined, {...proof, ...patch})], f.options));
  f.add(f.begin);
  assert.throws(() => replayReleaseFloor([...f.chain, f.event('legacy-source-adopted', undefined, proof)], f.options));
});

test('legacy adoption verifies immutable Git SQL and live read-only state before appending', async t => {
  const f = await adoptionFixture(t), floor = await f.open();
  await writeFile(join(f.sourceRoot, 'app.txt'), 'new legacy deployment'); const deployed = f.commit();
  const evidence = legacyEvidenceFixture(deployed), calls = []; let appended;
  const state = floor.state();
  const q = { async query(sql) { calls.push(sql); return { rows: sql.includes('domain_media_storage_policy')
    ? f.legacy.retained172.materialPolicy.policies : [] }; }, release() {} };
  const args = { floor: {...floor, verifyDatabase: async () => calls.push('verify-ledger'),
    adoptLegacySource: async proof => { appended = proof; }}, pool: {connect: async () => q},
    deployer: {inspect: async () => ({sourceSha: deployed.sourceSha, bindingsSha256: state.bindingsSha256})},
    lease: {signal: new AbortController().signal, assertHeld() {}},
    request: {...request(), runId: 12, runAttempt: 1, releaseKind: 'independent', target: 'staging-next', legacyPredecessor: evidence} };
  await adoptLegacyPredecessor(args); assert.equal(appended.evidence.sourceSha, deployed.sourceSha);
  assert(calls.includes('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')); assert(calls.includes('verify-ledger'));
  assert(!calls.some(sql => /UPDATE|DELETE|INSERT|CREATE/.test(sql)));
  for (const patch of [{sourceTree: f.previous.sourceTree}, {target: 'next'}, {sourceSha: f.previous.sourceSha}]) {
    appended = undefined;
    await assert.rejects(adoptLegacyPredecessor({...args, request: {...args.request, legacyPredecessor: {...evidence, ...patch}}}));
    assert.equal(appended, undefined);
  }
  await writeFile(join(f.sourceRoot, 'migrations/190_forbidden.sql'), 'SELECT 1;'); const schemaChange = f.commit();
  assert.throws(() => floor.verifyLegacySource({...evidence, ...schemaChange}), /release_floor_adoption_catalog_changed/);
  appended = undefined;
  await assert.rejects(adoptLegacyPredecessor({...args, floor: {...args.floor, state: () => ({...state, pending: {kind: 'backup'}})}}));
  assert.equal(appended, undefined);
});

const flagName = 'FREEDOM_COMMERCE_CHECKOUT_ENABLED';
const flagRecord = 'https://github.com/FreeTWAI/freedom-platform/pull/1';
const flagDecision = (value = 'true') => ({ value, decidedBy: 'Ted', decidedAt: '2026-10-27', record: flagRecord });
const flagFile = (staging = { [flagName]: flagDecision() }, next = {}) => ({
  format: 'freedom.shared-release.flag-decisions/v1', targets: { 'staging-next': staging, next },
});
const lineIds = ['LINE_LOGIN_CHANNEL_ID', 'LINE_LIFF_ID'];
const messaging = ['LINE_MESSAGING_CHANNEL_SECRET', 'LINE_MESSAGING_CHANNEL_ACCESS_TOKEN'];
const googlePair = ['GOOGLE_LOGIN_CLIENT_ID', 'GOOGLE_LOGIN_CLIENT_SECRET'];
const loginNames = [...lineIds, ...messaging, ...googlePair];
const lineFlag = 'FREEDOM_LINE_ENABLED', googleFlag = 'FREEDOM_GOOGLE_LOGIN_ENABLED';
const recoveryFlag = 'FREEDOM_PASSWORD_RESET_EMAIL_ENABLED';
const sender = { name: 'EMAIL', type: 'send_email', allowed_sender_addresses: ['no-reply@mail.freetwai.com'] };
const secretRow = name => ({ name, type: 'secret_text' });
const plainRow = (name, text = 'true') => ({ name, type: 'plain_text', text });
const loginValues = tag => Object.fromEntries(loginNames.map((name, i) => [name, `synthetic-${tag}-${i}+"\\/=%`]));
const loginEnv = values => Object.fromEntries(Object.entries(values).map(([name, value]) => ['RELEASE_INSTALL_' + name, value]));

test('login secrets are scoped to the two guarded operator step maps only', async () => {
  const workflow = name => readFile(new URL(`../../../.github/workflows/${name}.yml`, import.meta.url), 'utf8');
  const release = await workflow('shared-release');
  const guard = "(needs.admission.outputs.mode == 'deploy' || needs.admission.outputs.mode == 'deploy-pair' || needs.admission.outputs.mode == 'check')";
  const expected = loginNames.map(name => ['RELEASE_INSTALL_' + name, '${{ ' + guard + ' && secrets.' + name + " || '' }}"]);
  const remaining = [await workflow('shared-backup'), await workflow('release-operator-image')];
  const jobs = [];
  remaining.push(release.replace(/^  (deploy|production):\n((?:    .*\n|\n)*)/gm, (_, job, body) => {
    jobs.push(job);
    const target = job === 'production' ? 'next' : '${{ needs.admission.outputs.target }}';
    assert(body.includes('    environment:\n      name: ' + target + '\n'));
    const maps = [...body.matchAll(/^      - name: Execute the installed environment operator\n        env:\n((?:          .*\n)+)        run: node controller\/deploy\/shared-release\/cli.mjs$/gm)];
    assert.equal(maps.length, 1);
    const entries = [...maps[0][1].matchAll(/^          (RELEASE_INSTALL_\w+): (.+)$/gm)];
    assert.deepEqual(entries.map(([, key, value]) => [key, value]).sort(), [...expected].sort());
    return body.replace(maps[0][1], maps[0][1].replace(/^          RELEASE_INSTALL_.*$/gm, ''));
  }));
  assert.deepEqual(jobs, ['deploy', 'production']);
  for (const text of remaining) for (const name of ['RELEASE_INSTALL_', ...loginNames]) assert(!text.includes(name));
});

test('login input maps are bounded, literal, allowlisted and immutable at both boundaries', () => {
  const values = loginValues('validation');
  const inputs = readLoginInputs({ ...loginEnv(values), RELEASE_INSTALL_OTHER: 'ignored' });
  assert(Object.isFrozen(inputs) && loginNames.every(name => inputs[name] === values[name]));
  assert.deepEqual(Object.keys(readLoginInputs({ RELEASE_INSTALL_LINE_LIFF_ID: '', LINE_LOGIN_CHANNEL_ID: 'ignored' })), []);
  assert.deepEqual(readLoginInputs(Object.create({ RELEASE_INSTALL_LINE_LIFF_ID: 'inherited' })), {});
  assert.equal(readLoginInputs({ RELEASE_INSTALL_LINE_LIFF_ID: 'false' }).LINE_LIFF_ID, 'false');
  const invalid = { code: 'release_login_input_invalid' };
  for (const name of loginNames) {
    const limit = name.endsWith('_ID') ? 512 : 4096;
    assert.equal(validateLoginInputs({ [name]: 'x'.repeat(limit) })[name].length, limit);
    for (const value of [null, true, 1, {}, ['x'], ' ', ' x', 'x y', 'x\n', 'x\r', '\0', '\t', '\x1f', '\x7f', 'é', 'x'.repeat(limit + 1)]) {
      assert.throws(() => validateLoginInputs({ [name]: value }), invalid);
      assert.throws(() => readLoginInputs(loginEnv({ [name]: value })), invalid);
    }
  }
  for (const raw of [null, undefined, [], 'x', Object.create({ LINE_LIFF_ID: 'x' }),
    { LINE_LIFF_ID: '' }, { LINE_LIFF_ID: undefined }, { TOTP_ENCRYPTION_KEY: 'x' },
    { ...values, [lineFlag]: 'true' }, { [Symbol()]: 'x' }, { get LINE_LIFF_ID() { assert.fail(); } }]) {
    assert.throws(() => validateLoginInputs(raw), invalid);
  }
});

test('login plans preserve existing types and enforce effective decisions without implicit activation', () => {
  const plan = (selected, bindings, suppliedNames) => planReleaseBindings({
    target: 'staging-next', decisions: flagFile(selected, { [googleFlag]: flagDecision() }), bindings, suppliedNames,
  });
  for (const names of [[], [lineIds[0]], [messaging[0]], [messaging[1]], messaging, googlePair, loginNames]) {
    const result = plan({}, [], names);
    assert.deepEqual(result.flagChanges, []);
    assert.deepEqual(result.uploadNames, [...names].sort());
    assert.deepEqual(result.bindings, result.uploadNames.map(secretRow));
  }
  const both = { [lineFlag]: flagDecision(), [googleFlag]: flagDecision(), [recoveryFlag]: flagDecision() };
  const live = [sender, plainRow(lineFlag), plainRow(googleFlag), plainRow(recoveryFlag)];
  const full = plan(both, [sender], loginNames);
  assert.equal(full.flagChanges.length, 3);
  assert.deepEqual(plan(both, full.bindings, loginNames).bindings, full.bindings);
  assert.deepEqual(plan({}, full.bindings, []).uploadNames, []);
  assert.deepEqual(plan(both, [...live, plainRow(lineIds[0], 'existing'), secretRow(googlePair[0])],
    [googlePair[1], lineIds[1]]).flagChanges, []);
  assert.equal(live.length, 4);
  const disabled = plan({ [lineFlag]: flagDecision('false'), [googleFlag]: flagDecision('false') }, live, []);
  assert.deepEqual(disabled.flagChanges.map(row => row.to), ['false', 'false']);
  for (const name of [...lineIds, ...googlePair]) {
    const names = loginNames.filter(item => item !== name);
    const code = lineIds.includes(name) ? 'release_line_bindings_missing' : 'release_google_login_bindings_missing';
    for (const selected of [both, {}]) assert.throws(() => plan(selected, live, names), { code });
  }
  for (const rows of [[sender], [sender, plainRow(recoveryFlag, 'false')], [plainRow(recoveryFlag)],
    [plainRow(recoveryFlag), secretRow('EMAIL')], [plainRow(recoveryFlag), { ...sender, allowed_sender_addresses: ['other'] }],
    [plainRow(recoveryFlag), { ...sender, allowed_sender_addresses: sender.allowed_sender_addresses[0] }]]) {
    assert.throws(() => plan({ [googleFlag]: flagDecision() }, rows, googlePair), { code: 'release_google_login_recovery_missing' });
  }
  for (const rows of [[plainRow(lineFlag, '1')], [secretRow(googleFlag)], [plainRow(googleFlag), sender, plainRow(recoveryFlag, 'TRUE')]]) {
    assert.throws(() => plan({}, rows, loginNames), { code: 'release_flag_live_binding_invalid' });
  }
  for (const [bindings, suppliedNames] of [
    [[], ['TOTP_ENCRYPTION_KEY']], [[], Array(1)], [[], [lineFlag]], [[], [...lineIds, lineIds[0]]],
    [[secretRow(lineIds[0]), secretRow(lineIds[0])], []], [[plainRow(lineIds[1], '')], []],
    [[plainRow(lineIds[0], 'existing')], lineIds], [[plainRow(googlePair[1])], []],
    [[{ name: lineIds[1], type: 'images' }], lineIds],
  ]) assert.throws(() => planLoginBindings({ bindings, suppliedNames }), { code: 'release_login_binding_conflict' });
  const rows = Array.from({ length: 255 }, (_, i) => secretRow('SECRET_' + i));
  assert.equal(plan({}, rows, [messaging[0]]).bindings.length, 256);
  assert.throws(() => plan({}, rows, lineIds), { code: 'release_deploy_bindings_invalid' });
  assert.throws(() => plan({ [lineIds[0]]: flagDecision() }, [], []), { code: 'release_flag_decisions_invalid' });
  for (const name of [lineFlag, googleFlag, recoveryFlag]) {
    for (const value of ['true', 'false']) assert.deepEqual(loginDecisions({ [name]: flagDecision(value) }),
      { checkLive: true, requireLoginSupport: value === 'true' && name !== recoveryFlag });
  }
});

test('login capability preserves legacy argv and rejects private input without a deploy capability', async t => {
  const legacy = ['--request', '/release/input/request.json', '--config', '/release/input/config.json',
    '--credentials', '/release/input/credentials.json', '--result', '/release/output/result.json'];
  const marker = '--login-bindings-v1', inputs = loginValues('argv');
  // The pre-capability entry compares the entire array before loading any files.
  const oldEntry = args => {
    if (JSON.stringify(args) !== JSON.stringify(legacy)) throw Error('release_entry_arguments_invalid');
  };
  for (const [values, enable] of [[false, false], [true, false], [false, true], [true, true]]) {
    const f = await operatorFixture(t);
    if (values) f.options.credentials.loginBindings = inputs;
    await runOperator({ ...f.options, admission: { ...request(), mode: 'deploy' }, requireLoginSupport: enable });
    const command = f.calls.find(([, action]) => action === 'run');
    const args = command.slice(command.indexOf(installation.image) + 1);
    assert.deepEqual(args, values || enable ? [...legacy, marker] : legacy);
    assert.equal(entryLoginSupport(args), values || enable);
    if (values || enable) assert.throws(() => oldEntry(args), /release_entry_arguments_invalid/);
    else oldEntry(args);
    assert(!JSON.stringify(f.calls).includes('synthetic-argv'));
    await assert.rejects(stat(join(f.temporaryRoot, 'input')), { code: 'ENOENT' });
  }
  for (const args of [[...legacy, marker, marker], [marker, ...legacy], [...legacy, '--other'], legacy.slice(1)]) {
    assert.throws(() => entryLoginSupport(args), { code: 'release_entry_arguments_invalid' });
  }
  const invalid = { code: 'release_login_input_invalid' };
  for (const mode of ['backup', 'handoff', 'plan', 'check']) {
    for (const credentials of [{}, { loginBindings: inputs }]) {
      assert.throws(() => operatorLoginInputs(credentials, mode, true), invalid);
      const f = await operatorFixture(t);
      await assert.rejects(runOperator({ ...f.options, admission: { ...request(), mode },
        credentials: { ...f.options.credentials, ...credentials }, requireLoginSupport: !credentials.loginBindings }), invalid);
      assert.equal(f.calls.length, 0);
    }
  }
  assert.throws(() => operatorLoginInputs({ loginBindings: inputs }, 'deploy', false), invalid);
  for (const loginBindings of [{}, null, { LINE_LIFF_ID: ' ' }, { OTHER: 'x' }]) {
    assert.throws(() => operatorLoginInputs({ loginBindings }, 'deploy', true), invalid);
  }
  const f = await operatorFixture(t);
  await assert.rejects(runOperator({ ...f.options, admission: { ...request(), mode: 'deploy' },
    credentials: { ...f.options.credentials, cloudflareApiToken: 'x'.repeat(60_000),
      loginBindings: { GOOGLE_LOGIN_CLIENT_SECRET: '\\'.repeat(4096) } } }), invalid);
  assert.equal(f.calls.length, 0);
});

function loginPublish(f, loginInputs) {
  const plan = renderWorkerConfig({ ...f.args, target: 'staging-next', suppliedNames: Object.keys(loginInputs) });
  return { ...f.args, loginInputs, expectedUploadNames: plan.uploadNames, expectedBindingsSha256: plan.bindingsSha256,
    sleep: async () => {} };
}

async function verifyLoginFile(path, values) {
  assert.equal((await stat(path)).mode & 0o777, 0o600);
  assert.equal((await stat(dirname(path))).mode & 0o777, 0o700);
  const actual = JSON.parse(await readFile(path));
  assert.deepEqual(Object.keys(actual).sort(), Object.keys(values).sort());
  assert(Object.keys(values).every(name => actual[name] === values[name]));
}

test('login uploads require exact build names and digest even when replacing write-only values', async t => {
  const f = await deployFixture(t, undefined, {}, { retainedSecrets: lineIds });
  const args = loginPublish(f, { LINE_LIFF_ID: 'synthetic' });
  assert.equal(args.expectedBindingsSha256, f.before.bindingsSha256);
  let writes = 0;
  for (const patch of [{ expectedUploadNames: [] }, { expectedUploadNames: [lineIds[0]] },
    { expectedBindingsSha256: 'a'.repeat(64) }, { loginInputs: {} }]) {
    await assert.rejects(f.deployer.publish({ ...args, ...patch,
      async retainIntent() { writes++; }, async execute() { writes++; },
    }), { code: 'release_login_plan_changed' });
  }
  assert.equal(writes, 0);
  assert.deepEqual(await readdir(f.args.workRoot), ['source']);
});

test('login rotation changes no binding metadata and new names agree across render, version and recovery', async t => {
  const hashes = [];
  for (const [tag, retained] of [['first', []], ['rotated', loginNames]]) {
    const f = await deployFixture(t, undefined, {}, { retainedSecrets: retained, sameSource: true });
    const args = loginPublish(f, loginValues(tag));
    const path = join(args.workRoot, 'login-secrets.json');
    let calls = 0;
    const result = await f.deployer.publish({ ...args,
      async retainIntent() { await verifyLoginFile(path, args.loginInputs); },
      async execute(input) {
        calls++;
        assert.equal(input.secretsPath, path);
        await verifyLoginFile(path, args.loginInputs);
        f.publish({}, loginNames.map(secretRow));
        return { versionId: f.newVersion };
      },
    });
    assert.equal(calls, 1);
    await assert.rejects(stat(path), { code: 'ENOENT' });
    const live = await f.deployer.inspect();
    const recovery = createCloudflareRecoveryTransport({ ...cfConfig, fetchImpl: async (url, options) => {
      assert.equal(options.method, 'GET'); assert(url.endsWith('/settings'));
      return cfJson({ bindings: [...live.bindings].reverse() });
    } });
    assert.equal(result.bindingsSha256, args.expectedBindingsSha256);
    assert.equal(live.bindingsSha256, result.bindingsSha256);
    assert.equal((await recovery.readWorkerState()).bindingsSha256, live.bindingsSha256);
    assert.equal(live.bindingsSha256 === f.before.bindingsSha256, retained.length > 0);
    hashes.push(live.bindingsSha256);
    const next = renderWorkerConfig({ ...f.args, target: 'staging-next', before: live });
    assert.equal(next.bindingsSha256, live.bindingsSha256); assert.deepEqual(next.uploadNames, []);
  }
  assert.equal(hashes[0], hashes[1]);
  assert.equal(hashes[0], '53a8da2c1608bd92c50b2548308af25e58a8b0bf35e0be48097d94133b6aaf10');
});

test('login file cleanup covers abort, lost lease, failed intent, stale receipt and uncertain CLI exit', async t => {
  for (const [failure, reason] of [['abort', /aborted/], ['lease', /lease lost/], ['intent', /intent refused/],
    ['stale', /release_deploy_provider_receipt_missing/], ['cli', /release_deploy_outcome_unknown/],
    ['cleanup', /release_login_file_failed/], ['both', /release_deploy_outcome_unknown/],
    ['missing', /release_deploy_bindings_changed/], ['type', /release_deploy_bindings_changed/],
    ['extra', /release_deploy_bindings_changed/]]) {
    const f = await deployFixture(t, undefined, {}, { sameSource: true });
    const args = loginPublish(f, { LINE_LIFF_ID: 'synthetic' });
    const path = join(args.workRoot, 'login-secrets.json');
    let calls = 0, intents = 0;
    await assert.rejects(f.deployer.publish({ ...args, async retainIntent() {
      intents++;
      await verifyLoginFile(path, args.loginInputs);
      if (failure === 'abort') f.controller.abort();
      if (failure === 'lease') args.lease.assertHeld = () => { throw Error('lease lost'); };
      if (failure === 'intent') throw Error('intent refused');
    }, async execute() {
      calls++;
      if (failure === 'cleanup' || failure === 'both') await rm(path);
      if (failure === 'cli' || failure === 'both') throw Error('release_deploy_outcome_unknown');
      f.publish({}, failure === 'type' ? [plainRow('LINE_LIFF_ID')] : failure === 'extra' ? lineIds.map(secretRow) : []);
      return { versionId: failure === 'stale' ? f.oldVersion : f.newVersion };
    } }), reason);
    assert.equal(intents, 1);
    assert.equal(calls, ['abort', 'lease', 'intent'].includes(failure) ? 0 : 1);
    await assert.rejects(stat(path), { code: 'ENOENT' });
  }
});

test('login file creation cleans partial writes and leaves an existing symlink untouched', async t => {
  for (const collision of [true, false]) {
    const f = await deployFixture(t), args = loginPublish(f, { LINE_LIFF_ID: 'synthetic' });
    const path = join(args.workRoot, 'login-secrets.json'), target = join(args.sourceRoot, 'fixture.txt');
    if (collision) await symlink(target, path);
    else {
      const original = fsPromises.open;
      t.mock.method(fsPromises, 'open', async (name, ...options) => {
        const file = await original(name, ...options);
        if (name === path) file.writeFile = async () => { await file.write('partial'); throw Error('partial write'); };
        return file;
      });
      syncBuiltinESMExports();
      t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
    }
    let writes = 0;
    await assert.rejects(f.deployer.publish({ ...args, async retainIntent() { writes++; }, async execute() { writes++; } }),
      { code: 'release_login_file_failed' });
    assert.equal(writes, 0);
    if (collision) {
      assert.equal(await realpath(path), target);
      assert.equal(await readFile(path, 'utf8'), 'Synthetic release');
    } else await assert.rejects(stat(path), { code: 'ENOENT' });
  }
});

// Scan the actual outputs before any Actions masking. Fail with a boolean so
// the assertion itself cannot echo the diagnostic or credential that escaped.
async function loginSinks(t, values) {
  // Let node:test finish reporting the previous case before capturing writes.
  await new Promise(resolve => setImmediate(resolve));
  const forbidden = Object.values(values).flatMap(value => [value, JSON.stringify(value).slice(1, -1),
    encodeURIComponent(value), Buffer.from(value).toString('base64'), hash(value)]);
  const captured = [];
  const capture = (...items) => {
    for (const item of items) captured.push(typeof item === 'string' || Buffer.isBuffer(item) ? String(item) : JSON.stringify(item));
    return true;
  };
  for (const stream of [process.stdout, process.stderr]) t.mock.method(stream, 'write', data => capture(data));
  for (const method of ['log', 'warn', 'error', 'info', 'debug']) t.mock.method(console, method, capture);
  t.mock.method(globalThis, 'fetch', () => assert.fail('unexpected network'));
  const verify = () => {
    assert(!captured.some(text => forbidden.some(part => text?.includes(part))), 'login data reached a public or non-credential sink');
  };
  t.after(verify);
  return { capture, diagnostic: forbidden.join('|'), verify };
}

function stubWrangler(t, sinks, onDeploy, exitCode = 0) {
  const stub = t.mock.method(childProcess, 'spawn', (program, args, options) => {
    sinks.capture(program, args, options);
    assert.equal(program, process.execPath);
    assert.equal(args[1], 'deploy');
    assert.deepEqual(args.slice(4, 6), ['--strict', '--keep-vars']);
    assert.deepEqual(options.stdio, ['ignore', 'pipe', 'ignore']);
    const version = onDeploy(args, options);
    const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter() });
    queueMicrotask(() => {
      child.stdout.emit('data', Buffer.from(sinks.diagnostic + '\nCurrent Version ID: ' + version + '\n'));
      child.stderr.emit('data', Buffer.from(sinks.diagnostic));
      child.emit('close', exitCode, null);
    });
    return child;
  });
  syncBuiltinESMExports();
  t.after(() => { stub.mock.restore(); syncBuiltinESMExports(); });
  return stub;
}

test('login-free deploy uses the old Wrangler argv, with no secrets file or diagnostics', async t => {
  const f = await deployFixture(t), sinks = await loginSinks(t, loginValues('no-upload'));
  const stub = stubWrangler(t, sinks, args => {
    assert.deepEqual(args.slice(1), ['deploy', '--config', join(f.args.workRoot, 'wrangler.publish.json'),
      '--strict', '--keep-vars', '--message', 'freedom release ' + f.sourceSha]);
    f.publish(); return f.newVersion;
  });
  sinks.capture(await f.deployer.publish({ ...f.args, async retainIntent(intent) {
    sinks.capture(intent); await assert.rejects(stat(join(f.args.workRoot, 'login-secrets.json')), { code: 'ENOENT' });
  }, sleep: async () => {} }));
  assert.equal(stub.mock.callCount(), 1);
});

test('login prechecks are read-only and stop a one-decision deploy before GitHub writes or operator execution', async t => {
  const values = loginValues('checks'), sinks = await loginSinks(t, values);
  const decisions = flagFile({ [lineFlag]: flagDecision() });
  const report = await environmentCheckFixture(t, decisions), f = report.f;
  const oldExit = process.exitCode;
  t.after(() => { process.exitCode = oldExit; });
  const read = fixtureApi();
  let writes = 0, operators = 0;
  const api = async (path, options) => {
    if (options?.method === 'POST') { writes++; sinks.capture(options.body); }
    const value = await read(path);
    if (path.includes('/commits/')) value.sha = f.sourceSha;
    if (/\/actions\/runs\/\d+$/.test(path)) value.head_sha = f.sourceSha;
    return value;
  };
  for (const scenario of ['plan', 'missing', 'check', 'provider', 'transport']) {
    const output = join(f.args.workRoot, scenario), summary = join(output, 'summary'), job = join(output, 'job');
    const mode = scenario === 'plan' ? 'plan' : scenario === 'missing' ? 'deploy' : 'check';
    const fetchImpl = async (url, options) => {
      sinks.capture(url, options);
      assert.equal(options.method, 'GET');
      if (url.endsWith('/tokens/verify')) {
        if (scenario === 'provider') return Response.json({ success: false, errors: [sinks.diagnostic] });
        if (scenario === 'transport') throw Object.assign(Error(sinks.diagnostic), { code: sinks.diagnostic, cause: values });
      }
      return report.fetchImpl(url, options);
    };
    process.exitCode = oldExit;
    await releaseMain({ ...environment(), ...report.env, ...loginEnv(values),
      RELEASE_INSTALL_LINE_LIFF_ID: scenario === 'missing' ? '' : scenario === 'plan' ? 'invalid value' : values.LINE_LIFF_ID,
      RELEASE_MODE: mode, RELEASE_SHA: f.sourceSha, RELEASE_COMMAND: mode === 'plan' ? 'admit' : 'execute',
      RELEASE_SOURCE_DIRECTORY: f.args.sourceRoot, PUBLIC_RECEIPT_DIRECTORY: output, GITHUB_STEP_SUMMARY: summary,
      GITHUB_OUTPUT: job, RELEASE_ENABLED: 'true', RELEASE_OPERATOR_IMAGE: installation.image,
    }, { api, controllerRoot: f.args.sourceRoot, fetchImpl, executeOperator: () => { operators++; assert.fail(); } });
    const receipt = JSON.parse(await readFile(join(output, 'receipt.json')));
    for (const file of await readdir(output)) sinks.capture(await readFile(join(output, file)));
    if (scenario === 'plan') {
      assert.equal(report.calls.length, 0); assert.equal(receipt.environmentReadiness, 'not_checked');
    } else if (scenario === 'missing') {
      assert.equal(receipt.error, 'release_line_bindings_missing');
    } else {
      assert.equal(receipt.status, scenario === 'check' ? 'checks_passed' : 'checks_failed');
      assert.equal(receipt.providerOutcome, 'no_mutations');
    }
  }
  assert.equal(writes, 0); assert.equal(operators, 0);
  assert(report.calls.length > 0 && report.calls.every(call => call.options.method === 'GET'));
});

test('login CLI failure and hostile operator diagnostics stay out of failed progress and receipts', async t => {
  const values = loginValues('failed'), sinks = await loginSinks(t, values);
  const f = await deployFixture(t), op = await operatorFixture(t), admission = { ...request(), mode: 'deploy' };
  const stub = stubWrangler(t, sinks, () => f.newVersion, 1);
  const args = loginPublish(f, values);
  const progress = [];
  await assert.rejects(runOperator({ ...op.options, admission, credentials: { ...op.options.credentials, loginBindings: values },
    onProgress: async phases => { progress.push(phases); sinks.capture(phases); },
    async run(command, argv, timeout, options) {
      sinks.capture(command, argv, options);
      if (argv[0] !== 'run') return;
      const requestBytes = await readFile(join(op.temporaryRoot, 'input/request.json'));
      sinks.capture(requestBytes);
      await assert.rejects(f.deployer.publish({ ...args, retainIntent: async intent => { sinks.capture(intent); } }),
        { code: 'release_deploy_outcome_unknown' });
      const value = resultFixture(admission, hash(requestBytes));
      value.phases = [{ ...value.phases[0], status: 'failed', failureCode: sinks.diagnostic,
        controlReadFailure: { operation: 'list', private: values }, diagnostics: { body: sinks.diagnostic } }];
      await writeFile(join(op.temporaryRoot, 'output/result.json'), JSON.stringify(value));
      throw Object.assign(Error(sinks.diagnostic), { code: sinks.diagnostic, cause: { response: values } });
    },
  }), error => {
    sinks.capture(error.message, error.code, error.operatorProgress, error.cause);
    return error.code === 'release_operator_failed';
  });
  assert.equal(stub.mock.callCount(), 1);
  assert.deepEqual(progress, [[{ name: 'preflight', reportedStatus: 'failed', controlReadFailure: { operation: 'list' } }]]);
  await assert.rejects(stat(join(args.workRoot, 'login-secrets.json')), { code: 'ENOENT' });
});

const maximalFlagDecisions = count => Object.fromEntries(Array.from({ length: count }, (_, index) => [
  `FREEDOM_${String(index).padStart(2, '0')}_`.padEnd(56, 'X') + '_ENABLED',
  { ...flagDecision(), record: (flagRecord + '#').padEnd(160, '\\') },
]));

test('normal deploy stops before operator, provider mutations and floor writes when GitHub creation fails', async t => {
  const previousExitCode = process.exitCode;
  try {
    for (const boundary of ['deployment', 'in_progress']) {
      const report = await environmentCheckFixture(t, flagFile()), f = report.f;
      const sourceTree = fixtureGit(f.args.sourceRoot, ['rev-parse', 'HEAD^{tree}']);
      const runner = join(f.args.workRoot, 'runner'), output = join(runner, 'public'); await mkdir(runner);
      let operators = 0, mutations = 0, floorWrites = 0;
      const writes = [], read = fixtureApi(path => path.includes('/deployments?') ? []
        : path.includes('/commits/') ? { sha: f.sourceSha, commit: { tree: { sha: sourceTree } } } : undefined);
      const api = async (path, options) => {
        if (options?.method === 'POST') {
          const operation = path.endsWith('/deployments') ? 'deployment' : options.body.state;
          writes.push(operation);
          if (operation === boundary) throw Error('synthetic GitHub write failed');
          if (operation === 'deployment') return { ...options.body, id: 1, sha: options.body.ref };
          assert(path.endsWith('/deployments/1/statuses')); return {};
        }
        const value = await read(path);
        if (/\/actions\/runs\/\d+$/.test(path)) value.head_sha = f.sourceSha;
        return value;
      };
      process.exitCode = previousExitCode;
      await releaseMain({ ...environment(), ...report.env, PATH: process.env.PATH, RELEASE_SHA: f.sourceSha,
        RELEASE_MODE: 'deploy', RELEASE_COMMAND: 'execute', RUNNER_TEMP: runner,
        RELEASE_SOURCE_DIRECTORY: f.args.sourceRoot, PUBLIC_RECEIPT_DIRECTORY: output,
        RELEASE_ENABLED: 'true', RELEASE_OPERATOR_IMAGE: installation.image,
      }, { api, async executeOperator({ admission }) {
        operators++; assert.equal(admission.legacyPredecessor, undefined);
        await f.deployer.publish({ ...f.args,
          async retainIntent() { floorWrites++; }, async execute() {
            mutations++; f.publish({ [flagName]: 'true' }); return { versionId: f.newVersion };
          }, sleep: async () => {},
        });
        return codeResult().value.phases;
      } });
      const receipt = JSON.parse(await readFile(join(output, 'receipt.json')));
      assert.equal(receipt.status, 'failed'); assert.equal(receipt.error, 'release_operation_failed');
      assert.equal(receipt.providerOutcome, 'not_started'); assert.equal(receipt.legacyPredecessor, undefined);
      assert.equal(process.exitCode, 1);
      assert.deepEqual(writes, boundary === 'deployment' ? ['deployment'] : ['deployment', 'in_progress', 'failure']);
      assert.equal(operators, 0); assert.equal(mutations, 0); assert.equal(floorWrites, 0);
      assert(report.calls.every(call => call.options.method === 'GET'));
    }
  } finally { process.exitCode = previousExitCode; }
});

test('16 maximal flag changes fit operator and public receipts through staging production admission', async t => {
  const decisions = maximalFlagDecisions(64);
  for (const [name, decision] of Object.entries(decisions)) {
    assert.equal(name.length, 64); assert.equal(decision.record.length, 160);
    assert.equal(new URL(decision.record).href, decision.record);
  }
  const liveFlags = Object.fromEntries(Object.keys(decisions).map((name, index) => [name, index < 16 ? 'false' : 'true']));
  const report = await environmentCheckFixture(t, flagFile(decisions), liveFlags), f = report.f;
  const values = loginValues('release'), sinks = await loginSinks(t, values);
  const expected = renderWorkerConfig({ ...f.args, target: 'staging-next', suppliedNames: loginNames });
  const path = join(f.args.workRoot, 'login-secrets.json');
  let publishes = 0;
  const stub = stubWrangler(t, sinks, args => {
    assert.deepEqual(args.slice(8), ['--secrets-file', path]);
    publishes++;
    f.publish(Object.fromEntries(Object.keys(decisions).map(name => [name, 'true'])), loginNames.map(secretRow));
    return f.newVersion;
  });
  assert.equal(expected.flagChanges.length, 16);
  const sourceTree = fixtureGit(f.args.sourceRoot, ['rev-parse', 'HEAD^{tree}']);
  const runner = join(f.args.workRoot, 'runner'), output = join(runner, 'public'); await mkdir(runner);
  const start = new Date().toISOString(); let deployment, operatorBytes;
  const order = [];
  const read = fixtureApi(path => path.includes('/deployments?') ? []
    : path.includes('/commits/') ? { sha: f.sourceSha, commit: { tree: { sha: sourceTree } } } : undefined);
  const api = async (path, options) => {
    if (options?.method === 'POST') {
      sinks.capture(options.body);
      if (path.endsWith('/deployments')) {
        order.push('deployment'); return deployment = { ...options.body, id: 1, sha: options.body.ref };
      }
      order.push(options.body.state);
      assert(path.endsWith('/deployments/1/statuses')); return {};
    }
    const value = await read(path);
    if (/\/actions\/runs\/\d+$/.test(path)) value.head_sha = f.sourceSha;
    return value;
  };
  const previousExitCode = process.exitCode;
  const summary = join(runner, 'summary');
  try {
    await releaseMain({ ...environment(), ...report.env, ...loginEnv(values), GITHUB_STEP_SUMMARY: summary, PATH: process.env.PATH, RELEASE_SHA: f.sourceSha,
      RELEASE_MODE: 'deploy', RELEASE_COMMAND: 'execute', GITHUB_RUN_ID: '33',
      RUNNER_TEMP: runner, RELEASE_SOURCE_DIRECTORY: f.args.sourceRoot, PUBLIC_RECEIPT_DIRECTORY: output,
      RELEASE_ENABLED: 'true', RELEASE_OPERATOR_IMAGE: installation.image,
    }, { api, fetchImpl: report.fetchImpl, executeOperator: options => {
      assert.equal(options.admission.legacyPredecessor, undefined);
      assert.deepEqual(order, ['deployment', 'in_progress']); order.push('operator');
      return runOperator({ ...options,
      registry: { username: 'teddashh', token: 'synthetic-registry' },
      credentials: { ...options.credentials, cloudflareApiToken: 'synthetic-provider', migrationDatabaseUrl: 'synthetic-migrator',
        runtimeDatabaseUrl: 'synthetic-runtime', stagingAccessClientId: 'synthetic-id', stagingAccessClientSecret: 'synthetic-access' },
      async run(command, args, timeout, inputOptions) {
        sinks.capture(command, args, inputOptions);
        assert.equal(command, 'docker'); // Transport stub: never execute Docker or a provider tool.
        if (args[0] !== 'run') return;
        assert.equal(args.at(-1), '--login-bindings-v1');
        const privateRoot = join(options.temporaryRoot, 'input');
        const credentials = JSON.parse(await readFile(join(privateRoot, 'credentials.json')));
        const loginInputs = operatorLoginInputs(credentials, options.admission.mode, true);
        const deployed = await f.deployer.publish({ ...f.args, loginInputs, expectedUploadNames: expected.uploadNames,
          expectedBindingsSha256: expected.bindingsSha256, async retainIntent(intent) {
            await verifyLoginFile(path, values); sinks.capture(intent);
          }, sleep: async () => {} });
        await assert.rejects(stat(path), { code: 'ENOENT' });
        sinks.capture(deployed, await readFile(join(privateRoot, 'config.json')));
        for (const file of await readdir(f.args.workRoot)) {
          if (file.endsWith('.json')) sinks.capture(await readFile(join(f.args.workRoot, file)));
        }
        const input = await readFile(join(options.temporaryRoot, 'input/request.json'));
        sinks.capture(input);
        const value = codeResult().value;
        Object.assign(value, { sourceSha: options.admission.sourceSha, runId: options.admission.runId,
          runAttempt: options.admission.runAttempt, requestSha256: hash(input), configSha256: options.installation.configSha256 });
        Object.assign(value.phases[0], { previousSourceSha: f.before.sourceSha, flagChanges: expected.flagChanges });
        Object.assign(value.phases[2], deployed);
        value.phases[3].sourceSha = f.sourceSha;
        for (const phase of value.phases) phase.startedAt = phase.completedAt = new Date().toISOString();
        const bytes = JSON.stringify(value) + '\n'; operatorBytes = Buffer.byteLength(bytes);
        assert(operatorBytes <= 49_152, `operator result: ${operatorBytes} bytes`);
        sinks.capture(bytes);
        value.phases[2].private = { body: sinks.diagnostic };
        await writeFile(join(options.temporaryRoot, 'output/result.json'), JSON.stringify(value));
        // Include the fullest progress snapshot even when a fast run beats the periodic reader.
        await options.onProgress(operatorProgress(value, options.admission, options.installation, hash(input)));
      },
    });
    } });
    assert.equal(process.exitCode, previousExitCode);
    assert.deepEqual(order, ['deployment', 'in_progress', 'operator', 'success']);
    const text = await readFile(join(output, 'receipt.json'), 'utf8'), receiptBytes = Buffer.byteLength(text);
    const archive = zipFixture([['receipt.json', text]]), decoded = decodeReceiptArchive(archive);
    assert(receiptBytes <= 49_152, `decoded receipt: ${receiptBytes} bytes`);
    assert.equal(decoded.status, 'passed'); assert.equal(publishes, 1);
    assert.deepEqual(decoded.flagChanges, expected.flagChanges);
    assert.deepEqual(decoded.operatorProgress[0].flagChanges, expected.flagChanges);
    assert.deepEqual(decoded.operatorProgress.find(phase => phase.name === 'deploy').flagChanges, expected.flagChanges);
    assert.deepEqual(decoded.phases.find(phase => phase.name === 'deploy').flagChanges, expected.flagChanges);
    const staging = stagingFixture();
    Object.assign(staging.state, { receipt: decoded, deployment, deployments: [deployment] });
    Object.assign(staging.state.run, { run_started_at: start, updated_at: new Date().toISOString() });
    Object.assign(staging.state.artifact, { size_in_bytes: archive.length, digest: 'sha256:' + hash(archive) });
    staging.api.readArtifact = async artifact => {
      assert.equal(artifact.digest, 'sha256:' + hash(archive)); return decodeReceiptArchive(archive);
    };
    const admitted = await requireStaging(staging.api, { ...staging.admission, sourceSha: f.sourceSha,
      sourceTree, releaseKind: 'independent' }, installation);
    assert.equal(admitted.deploymentId, deployment.id);
    assert.equal(stub.mock.callCount(), 1);
    sinks.capture(admitted, text, decoded, decoded.operatorProgress, await readFile(summary), report.calls);
    sinks.verify();
    t.diagnostic(`maximal flag metadata: operator=${operatorBytes} bytes; decoded receipt=${receiptBytes} bytes`);
  } finally { process.exitCode = previousExitCode; }
});

test('17 changes refuse deploy before begin or any provider mutation, and refuse check and plan with the same code', async t => {
  const decisions = flagFile(maximalFlagDecisions(17)), report = await environmentCheckFixture(t, decisions), f = report.f;
  const sourceTree = fixtureGit(f.args.sourceRoot, ['rev-parse', 'HEAD^{tree}']);
  const runner = join(f.args.workRoot, 'runner'); await mkdir(runner);
  let operators = 0, begins = 0, floorWrites = 0, mutations = 0;
  assert.throws(() => renderWorkerConfig({ ...f.args, target: 'staging-next' }), { code: 'release_flag_changes_too_many' });
  await assert.rejects(f.deployer.publish({ ...f.args,
    retainIntent: async () => { floorWrites++; }, execute: async () => { mutations++; },
  }), { code: 'release_flag_changes_too_many' });
  const entry = await readFile(new URL('../../shared-release/portable/entry.mjs', import.meta.url), 'utf8');
  const earlyGuard = entry.indexOf('planReleaseBindings({ target: config.target, bindings: live.bindings');
  assert(earlyGuard > 0);
  for (const operation of ['recovery = await reconcileFailedBackup(', 'await adoptLegacyPredecessor(', 'await floor.begin(', 'floor.beginIndependent('])
    assert(earlyGuard < entry.indexOf(operation), operation);
  assert(entry.indexOf('built = await buildApplication(') < entry.indexOf('await floor.begin('));
  assert(entry.indexOf('built = await buildApplication(') < entry.indexOf('floor.beginIndependent('));
  const build = await readFile(new URL('../../shared-release/portable/build.mjs', import.meta.url), 'utf8');
  assert(build.includes('= renderWorkerConfig('));
  const read = fixtureApi(path => path.includes('/deployments?') ? [] : undefined), api = async (path, options) => {
    if (['PUT', 'POST', 'PATCH', 'DELETE'].includes(options?.method)) mutations++;
    const value = await read(path);
    if (path.includes('/commits/')) { value.sha = f.sourceSha; value.commit.tree.sha = sourceTree; }
    if (/\/actions\/runs\/\d+$/.test(path)) value.head_sha = f.sourceSha;
    return value;
  };
  const previousExitCode = process.exitCode;
  t.mock.method(globalThis, 'fetch', report.fetchImpl);
  try {
    for (const mode of ['deploy', 'check', 'plan']) {
      const output = join(f.args.workRoot, mode);
      process.exitCode = previousExitCode;
      await releaseMain({ ...environment(), ...report.env, PATH: process.env.PATH, RELEASE_SHA: f.sourceSha, RELEASE_MODE: mode,
        RELEASE_COMMAND: mode === 'plan' ? 'admit' : 'execute', RELEASE_SOURCE_DIRECTORY: f.args.sourceRoot,
        RUNNER_TEMP: runner, RELEASE_ENABLED: 'true', RELEASE_OPERATOR_IMAGE: installation.image,
        PUBLIC_RECEIPT_DIRECTORY: output }, { api, controllerRoot: f.args.sourceRoot,
        executeOperator() {
          operators++;
          // Same preflight/render guard as the portable operator, before floor.begin.
          renderWorkerConfig({ ...f.args, target: 'staging-next' });
          begins++; floorWrites++; assert.fail('oversized release must not reach begin');
        } });
      const receipt = JSON.parse(await readFile(join(output, 'receipt.json')));
      if (mode === 'check') {
        assert.equal(receipt.status, 'checks_failed');
        assert.equal(receipt.environmentCheck.checks.find(row => row.name === 'worker_routes_and_hyperdrive').error,
          'release_flag_changes_too_many');
        assert.equal(receipt.providerOutcome, 'no_mutations');
      } else {
        assert.equal(receipt.status, 'failed'); assert.equal(receipt.error, 'release_flag_changes_too_many');
      }
    }
    assert.equal(operators, 0); assert.equal(begins, 0); assert.equal(floorWrites, 0); assert.equal(mutations, 0);
    const checked = await checkEnvironment(report.env, 'staging-next', { fetchImpl: report.fetchImpl, flagDecisions: decisions });
    assert.equal(checked.status, 'failed');
    assert.equal(checked.checks.find(row => row.name === 'worker_routes_and_hyperdrive').error, 'release_flag_changes_too_many');
    assert(report.calls.every(call => call.options.method === 'GET'));
  } finally { process.exitCode = previousExitCode; }
});

test('flag metadata bounds reject 65-character names and 161-character records while 64 retained decisions can have 16 changes', () => {
  const entries = maximalFlagDecisions(64), [name, decision] = Object.entries(entries)[0];
  assert.throws(() => validateFlagDecisions(flagFile({ [name.replace('_ENABLED', 'X_ENABLED')]: decision })),
    { code: 'release_flag_decisions_invalid' });
  assert.throws(() => validateFlagDecisions(flagFile({ [name]: { ...decision, record: decision.record + '1' } })),
    { code: 'release_flag_decisions_invalid' });
  const bindings = Object.keys(entries).slice(16).map(name => ({ name, type: 'plain_text', text: 'true' }));
  const changes = applyFlagDecisions({ target: 'staging-next', bindings, decisions: flagFile(entries) }).flagChanges;
  assert.equal(changes.length, 16); assert.deepEqual(publicFlagChanges(changes), changes);
  const excessive = [...changes, { ...changes[0], name: Object.keys(entries)[16] }];
  assert.throws(() => publicFlagChanges(excessive), { code: 'release_flag_changes_too_many' });
  for (const make of [() => ({ value: resultFixture(), admission: request() }), () => codeResult()]) {
    const { value, admission } = make(); value.phases.find(phase => phase.name === 'deploy').flagChanges = excessive;
    assert.throws(() => validateOperatorResult(value, admission, installation, 'e'.repeat(64)), { code: 'release_flag_changes_too_many' });
    assert.throws(() => operatorProgress(value, admission, installation, 'e'.repeat(64)), { code: 'release_flag_changes_too_many' });
  }
});

test('missing decision file retains every config byte and the old retained binding hash', async t => {
  const f = await deployFixture(t), before = JSON.stringify(f.before);
  const expected = renderWorkerConfig({ ...f.args, target: 'staging-next' });
  const vars = Object.fromEntries(f.before.bindings.filter(row => row.type === 'plain_text').map(row => [row.name, row.text]));
  vars.FREEDOM_RELEASE_SHA = f.sourceSha;
  assert.equal(JSON.stringify(expected.config.vars), JSON.stringify(vars));
  const fixture = JSON.parse(await readFile(new URL('../../shared-release/test/fixtures/pre-flag-floor.json', import.meta.url)));
  const baselineConfig = JSON.parse(JSON.stringify(fixture.workerConfig).replaceAll('/fixture/source', f.args.sourceRoot));
  baselineConfig.vars.FREEDOM_RELEASE_SHA = f.sourceSha;
  // The source's single admitted Text rule is the only key added to the pre-flag baseline.
  assert.deepEqual(expected.config.rules, [{ type: 'Text', globs: ['**/share-introductions/*.json'], fallthrough: true }]);
  assert.equal(JSON.stringify({ ...expected.config, rules: undefined }), JSON.stringify(baselineConfig));
  assert.equal(expected.bindingsSha256, f.before.bindingsSha256); assert.deepEqual(expected.flagChanges, []);
  // An untracked decision, even a malformed one, is not released-source authority.
  await mkdir(join(f.args.sourceRoot, 'deploy/shared-release'), { recursive: true });
  await writeFile(join(f.args.sourceRoot, 'deploy/shared-release/flag-decisions.json'), 'invalid untracked JSON');
  const again = renderWorkerConfig({ ...f.args, target: 'staging-next' });
  assert.equal(JSON.stringify(again.config), JSON.stringify(expected.config));
  assert.equal(again.bindingsSha256, expected.bindingsSha256); assert.equal(JSON.stringify(f.before), before);
});

test('target decisions change or add only boolean plain-text flags and leave all other bindings intact', async t => {
  const added = 'FREEDOM_COMMUNITY_RELATIONS_ENABLED';
  const decisions = flagFile({ [flagName]: flagDecision(), [added]: flagDecision() },
    { [flagName]: flagDecision('false'), FREEDOM_OTHER_ENABLED: flagDecision() });
  const f = await deployFixture(t, decisions), before = structuredClone(f.before);
  const expected = renderWorkerConfig({ ...f.args, target: 'staging-next' });
  assert.equal(expected.config.vars[flagName], 'true'); assert.equal(expected.config.vars[added], 'true');
  assert.equal(expected.config.vars.FREEDOM_OTHER_ENABLED, undefined); assert.equal(expected.config.keep_vars, true);
  assert.notEqual(expected.bindingsSha256, before.bindingsSha256);
  assert.deepEqual(expected.bindings.filter(row => row.type !== 'plain_text'), before.bindings.filter(row => row.type !== 'plain_text'));
  for (const row of before.bindings.filter(row => ![flagName, 'FREEDOM_RELEASE_SHA'].includes(row.name))) {
    assert.deepEqual(expected.bindings.find(value => value.name === row.name), row);
  }
  assert.deepEqual(expected.flagChanges, [
    { name: flagName, from: 'false', to: 'true', record: flagRecord },
    { name: added, from: null, to: 'true', record: flagRecord },
  ]);
  assert.deepEqual(f.before, before);
  assert.deepEqual(applyFlagDecisions({ target: 'staging-next', bindings: expected.bindings, decisions }).flagChanges, []);
  const off = applyFlagDecisions({ target: 'staging-next', bindings: expected.bindings,
    decisions: flagFile({ [added]: flagDecision('false') }) });
  assert.deepEqual(off.flagChanges, [{ name: added, from: 'true', to: 'false', record: flagRecord }]);
  assert.equal(off.bindings.find(row => row.name === flagName).text, 'true'); // Removing an entry retains live state.
  const unchanged = await deployFixture(t, flagFile({ [flagName]: flagDecision('false') }));
  const noDelta = renderWorkerConfig({ ...unchanged.args, target: 'staging-next' });
  assert.equal(noDelta.bindingsSha256, unchanged.before.bindingsSha256); assert.deepEqual(noDelta.flagChanges, []);
});

test('decision validation rejects protected names, non-boolean values and every unknown shape/key', () => {
  const reject = value => assert.throws(() => validateFlagDecisions(value), /release_flag_decisions_invalid/);
  for (const name of ['APP_ORIGIN', 'FREEDOM_ENV', 'FREEDOM_DATABASE_NAME', 'FREEDOM_RELEASE_SHA',
    'FREEDOM_TRUST_CF_CONNECTING_IP', 'OTHER_ENABLED', 'FREEDOM_FLAG', 'FREEDOM_lower_ENABLED',
    'FREEDOM__ENABLED', 'FREEDOM_A-1_ENABLED', 'FREEDOM_A_ENABLED\n', '__proto__', 'constructor']) {
    reject(flagFile(Object.fromEntries([[name, flagDecision()]])));
  }
  for (const value of [true, false, 1, 0, null, undefined, 'TRUE', 'False', '', ' true', 'false\n', {}, []]) {
    reject(flagFile({ [flagName]: { ...flagDecision(), value } }));
  }
  for (const value of [null, [], {}, 'invalid', { format: 'wrong', targets: {} }, { targets: {} },
    { ...flagFile(), extra: true }, { ...flagFile(), targets: null }, { ...flagFile(), targets: [] },
    { ...flagFile(), targets: { unknown: {} } }, flagFile(null), flagFile([]), flagFile('true'),
    flagFile({ [flagName]: null }), flagFile({ [flagName]: [] }), flagFile({ [flagName]: 'true' }),
    flagFile({ [flagName]: { ...flagDecision(), extra: true } })]) reject(value);
  for (const key of ['value', 'decidedBy', 'decidedAt', 'record']) {
    const decision = flagDecision(); delete decision[key]; reject(flagFile({ [flagName]: decision }));
  }
  for (const decidedBy of ['', ' Ted', 'Ted ', '\nTed', 'T\0ed', null, 12, 'x'.repeat(129)])
    reject(flagFile({ [flagName]: { ...flagDecision(), decidedBy } }));
  for (const decidedAt of ['2026-02-30', '2025-02-29', '2026-13-01', '2026-00-01', '2026-1-01', '2026-10-27T00:00:00Z', null, 1])
    reject(flagFile({ [flagName]: { ...flagDecision(), decidedAt } }));
  for (const record of ['http://github.com/FreeTWAI/freedom-platform/pull/1', 'https://evil.example/pull/1',
    'https://github.com/FreeTWAI/other/pull/1', 'https://github.com/FreeTWAI/freedom-platform.evil/pull/1',
    'https://github.com/FreeTWAI/freedom-platform/', 'https://github.com/FreeTWAI/freedom-platform/../other/pull/1',
    'https://github.com/FreeTWAI/freedom-platform/%2e%2e/other',
    'https://user@github.com/FreeTWAI/freedom-platform/pull/1',
    'https://github.com:443/FreeTWAI/freedom-platform/pull/1', null, 1, flagRecord + '\n'])
    reject(flagFile({ [flagName]: { ...flagDecision(), record } }));
  const entries = Object.fromEntries(Array.from({ length: 64 }, (_, n) => ['FREEDOM_FLAG_' + n + '_ENABLED', flagDecision()]));
  assert.deepEqual(validateFlagDecisions(flagFile(entries)), flagFile(entries));
  reject(flagFile({ ...entries, FREEDOM_TOO_MANY_ENABLED: flagDecision() }));
  reject(flagFile({}, { [flagName]: { ...flagDecision(), unknown: true } })); // Other target must also validate.
  assert.deepEqual(validateFlagDecisions(flagFile({}, {})), flagFile({}, {}));
  assert.doesNotThrow(() => validateFlagDecisions(flagFile({ [flagName]: { ...flagDecision(), decidedAt: '2024-02-29' } })));
});

test('decisions never overwrite secrets, other binding types or expose unexpected live values', () => {
  for (const binding of [{ name: flagName, type: 'secret_text' }, { name: flagName, type: 'r2_bucket', bucket_name: 'fixture' },
    { name: flagName, type: 'plain_text', text: 'unexpected-private-value' }]) {
    assert.throws(() => applyFlagDecisions({ target: 'staging-next', bindings: [binding], decisions: flagFile() }), /release_flag_live_binding_invalid/);
  }
  assert.throws(() => applyFlagDecisions({ target: 'unknown', bindings: [], decisions: flagFile() }), /release_flag_target_invalid/);
});

test('decision reader uses exact admitted Git blobs and refuses malformed/unavailable/non-regular sources', async t => {
  const f = await deployFixture(t, flagFile()), sourceRoot = f.args.sourceRoot, path = join(sourceRoot, 'deploy/shared-release/flag-decisions.json');
  await writeFile(path, JSON.stringify(flagFile({ [flagName]: flagDecision('false') })));
  assert.deepEqual(readFlagDecisions({ sourceRoot, sourceSha: f.sourceSha }), flagFile());
  assert.throws(() => readFlagDecisions({ sourceRoot, sourceSha: 'main' }), /release_flag_source_invalid/);
  assert.throws(() => readFlagDecisions({ sourceRoot, sourceSha: 'f'.repeat(40) }), /release_flag_source_invalid/);
  const commit = () => { fixtureGit(sourceRoot, ['add', '.']); fixtureGit(sourceRoot, ['commit', '-qm', 'Synthetic invalid decision']);
    return fixtureGit(sourceRoot, ['rev-parse', 'HEAD']); };
  await writeFile(path, '{');
  assert.throws(() => readFlagDecisions({ sourceRoot, sourceSha: commit() }), /release_flag_decisions_invalid/);
  await writeFile(path, Buffer.alloc(262145, 32));
  assert.throws(() => readFlagDecisions({ sourceRoot, sourceSha: commit() }), /release_flag_source_invalid/);
  await rm(path); await symlink('../../../fixture.txt', path);
  assert.throws(() => readFlagDecisions({ sourceRoot, sourceSha: commit() }), /release_flag_source_invalid/);
});

test('deployer accepts expected changed bindings through stale reads, and refuses old or unrelated changed bindings', async t => {
  for (const outcome of ['expected', 'old', 'unrelated', 'post-check-old']) {
    const f = await deployFixture(t, flagFile()), expected = renderWorkerConfig({ ...f.args, target: 'staging-next' });
    let publishes = 0;
    const operation = f.deployer.publish({ ...f.args, async execute() {
      publishes++; f.publish(outcome === 'old' ? undefined : { [flagName]: 'true', ...(outcome === 'unrelated' ? { FREEDOM_EXTRA_ENABLED: 'true' } : {}) });
      if (outcome === 'post-check-old') f.dropFlagsAfterMatch();
      return { versionId: f.newVersion };
    }, sleep: async () => {} });
    if (outcome === 'expected') {
      const result = await operation;
      assert.equal(result.observations, 2); assert.equal(result.bindingsSha256, expected.bindingsSha256);
      assert.deepEqual(result.flagChanges, expected.flagChanges);
      assert.equal((await f.deployer.inspect()).bindingsSha256, expected.bindingsSha256);
    } else await assert.rejects(operation, outcome === 'post-check-old' ? /release_deploy_preservation_failed/ : /release_deploy_bindings_changed/);
    assert.equal(publishes, 1);
  }
});

test('pre-flag fixture chain replays to the exact baseline state at every prefix', async () => {
  const fixture = JSON.parse(await readFile(new URL('../../shared-release/test/fixtures/pre-flag-floor.json', import.meta.url)));
  assert.equal(fixture.baseline, '34390b1210e51a9ac071e32f8ac1bb6ed8d0382c');
  assert(!Object.hasOwn(fixture.chain[1].record.data.candidate, 'bindingsSha256'));
  const options = { isAncestor: () => true };
  assert.deepEqual(replayReleaseFloor(fixture.chain, options).state, fixture.expectedState);
  for (const [index, digest] of fixture.prefixStateSha256.entries()) {
    assert.equal(hash(JSON.stringify(replayReleaseFloor(fixture.chain.slice(0, index + 1), options).state)), digest);
  }
});

function beginFlagRelease(f, kind, bindingsSha256) {
  const candidate = { ...f.begin.record.data.candidate, bindingsSha256 };
  const request = { ...f.request };
  if (kind === 'release-begin-v2') { request.releaseKind = 'independent'; candidate.schemaLedger = f.before; }
  return f.event(kind, undefined, undefined, { request, candidate });
}

test('flag releases advance bindings only after verified deploy and the next predecessor and backup use the new floor', async t => {
  const deployed = await deployFixture(t, flagFile());
  const args = loginPublish(deployed, loginValues('floor'));
  const expected = await deployed.deployer.publish({ ...args, async execute() {
    deployed.publish({ [flagName]: 'true' }, loginNames.map(secretRow)); return { versionId: deployed.newVersion };
  }, sleep: async () => {} });
  const live = await deployed.deployer.inspect(), released = deployed.sourceSha;
  for (const kind of ['begin', 'release-begin-v2']) {
    const f = floorFixture(), previousHash = deployed.before.bindingsSha256;
    f.chain[0].record.data.state.bindingsSha256 = previousHash;
    f.request.sourceSha = released; f.begin.record.data.candidate.sourceSha = released; f.commit.source = released;
    f.options.isAncestor = (a, b) => (a === main && b === released) || a === b;
    f.add(beginFlagRelease(f, kind, expected.bindingsSha256));
    if (kind === 'begin') {
      f.runBackup('backup-before', main);
      f.add(f.event('intent', 'migration', f.commit, { operation: 'commit' }));
      const committed = f.add(f.event('committed', 'migration', { ...f.commit, ledger: f.after }));
      assert.equal(committed.bindingsSha256, previousHash);
      f.add(f.event('passed', 'migration', { transactionId: '123', commitStatus: 'confirmed', ledgerVerified: true,
        runtimeGrantsVerified: true, ledgerSha256: migrationLedgerDigest(f.after) }));
    } else f.add(f.event('passed', 'migration', { outcome: 'unchanged', readOnly: true, ledgerVerified: true,
      runtimeGrantsVerified: true, ledgerSha256: migrationLedgerDigest(f.before) }));
    assert.equal(replayReleaseFloor(f.chain, f.options).state.bindingsSha256, previousHash);
    f.add(f.event('intent', 'deploy', { sourceSha: released, previousSourceSha: main, previousVersion: f.id,
      configSha256: '8'.repeat(64), automaticRetry: false }, { operation: 'publish' }));
    for (const bindingsSha256 of [undefined, previousHash]) {
      assert.throws(() => replayReleaseFloor([...f.chain, f.event('passed', 'deploy', {
        sourceSha: released, providerConfirmed: true, versionId: f.id, bindingsSha256 })], f.options), /release_floor_deploy_bindings_unverified/);
    }
    let state = f.add(f.event('passed', 'deploy', { sourceSha: released, providerConfirmed: true, versionId: f.id,
      bindingsSha256: expected.bindingsSha256 }));
    assert.equal(state.bindingsSha256, expected.bindingsSha256);
    assert.equal(backupExpectation(state, released).bindingsSha256, expected.bindingsSha256);
    f.add(f.event('passed', 'health', { sourceSha: released, statusCode: 200, schemaVerified: true, smokePassed: true }));
    if (kind === 'begin') f.runBackup('backup-after', released);
    state = f.add(f.event('passed', 'handoff', kind === 'begin' ? { cleanupVerified: true,
      schedule: { format: 'freedom.verified-scheduled-backup/v1', runId: 10, operatorImage: f.request.operatorImage,
        configSha256: f.request.configSha256, receiptSha256: '9'.repeat(64), completedAt: '2026-10-25T00:00:00Z' } }
      : { cleanupVerified: true, migrationVerified: true }));
    assert.equal(state.pending, null);
    assertReleasePredecessor(live, state);
    assert.throws(() => assertReleasePredecessor({ sourceSha: released, bindingsSha256: previousHash }, state), /release_entry_predecessor_changed/);
    assert.equal(backupExpectation(state, released).bindingsSha256, expected.bindingsSha256);
    const next = beginFlagRelease(f, 'release-begin-v2', expected.bindingsSha256);
    next.record.data.candidate.schemaLedger = state.schemaLedger;
    assert.doesNotThrow(() => replayReleaseFloor([...f.chain, next], f.options));
    const backup = f.event('backup-begin', undefined, undefined, { request: { ...f.request, sourceSha: released, sourceTree: tree } });
    assert.equal(replayReleaseFloor([...f.chain, backup], f.options).state.bindingsSha256, expected.bindingsSha256);
  }
  for (const invalid of [null, '', true, 'invalid', 'a'.repeat(63)]) {
    const f = floorFixture(); assert.throws(() => replayReleaseFloor([...f.chain, beginFlagRelease(f, 'begin', invalid)], f.options), /release_floor_candidate_invalid/);
  }
});

test('flag receipts whitelist exact public fields and reject private values in final and progress results', () => {
  const change = plannedFlagChanges(flagFile(), 'staging-next')[0];
  const value = { ...change, secret: 'private-diagnostic' };
  assert.deepEqual(publicFlagChanges([value]), [change]);
  for (const make of [() => ({ value: resultFixture(), admission: request() }), () => codeResult()]) {
    const f = make(), deploy = f.value.phases.find(phase => phase.name === 'deploy');
    deploy.flagChanges = [value];
    const result = validateOperatorResult(f.value, f.admission, installation, 'e'.repeat(64));
    assert.deepEqual(result.find(phase => phase.name === 'deploy').flagChanges, [change]);
    assert(!JSON.stringify(result).includes('private-diagnostic'));
    assert.deepEqual(operatorProgress(f.value, f.admission, installation, 'e'.repeat(64))
      .find(phase => phase.name === 'deploy').flagChanges, [change]);
    deploy.flagChanges = [{ ...change, from: 'private-value' }];
    assert.throws(() => validateOperatorResult(f.value, f.admission, installation, 'e'.repeat(64)), /release_flag_changes_invalid/);
    assert.throws(() => operatorProgress(f.value, f.admission, installation, 'e'.repeat(64)), /release_flag_changes_invalid/);
  }
  for (const value of [null, {}, [change, change], [{ ...change, name: 'APP_ORIGIN' }], [{ ...change, to: true }],
    [{ ...change, record: 'https://other.invalid/' }], Array(65).fill(change)])
    assert.throws(() => publicFlagChanges(value), /release_flag_changes_invalid/);
});

test('check previews only the selected source decisions with observed live from values and no writes', async t => {
  const f = await environmentCheckFixture(t);
  const decisions = flagFile({ [flagName]: flagDecision(), FREEDOM_COMMUNITY_RELATIONS_ENABLED: flagDecision() },
    { FREEDOM_OTHER_ENABLED: flagDecision() });
  const report = await checkEnvironment(f.env, 'staging-next', { fetchImpl: f.fetchImpl, flagDecisions: decisions });
  assert.equal(report.status, 'passed'); assert.equal(report.flagChangesObservation, 'live');
  assert.deepEqual(report.flagChanges, [
    { name: flagName, from: 'false', to: 'true', record: flagRecord },
    { name: 'FREEDOM_COMMUNITY_RELATIONS_ENABLED', from: null, to: 'true', record: flagRecord },
  ]);
  assert.equal(report.deployment, 'not_run'); assert(f.calls.every(call => call.options.method === 'GET'));
});

test('execute check reads admitted decisions from the controller when the source checkout is absent', async t => {
  const f = await environmentCheckFixture(t, flagFile()), controllerRoot = f.f.args.sourceRoot;
  const output = join(f.f.args.workRoot, 'public'), sourceRoot = join(f.f.args.workRoot, 'missing-source');
  await assert.rejects(stat(sourceRoot), { code: 'ENOENT' });
  // The admitted Git blob, rather than working-tree bytes, supplies the decision.
  await writeFile(join(controllerRoot, 'deploy/shared-release/flag-decisions.json'), 'invalid working-tree JSON');
  const read = fixtureApi(), api = async path => {
    const value = await read(path);
    if (path.includes('/commits/')) value.sha = f.f.sourceSha;
    if (/\/actions\/runs\/\d+$/.test(path)) value.head_sha = f.f.sourceSha;
    return value;
  };
  t.mock.method(globalThis, 'fetch', f.fetchImpl);
  const previousExitCode = process.exitCode;
  try {
    await releaseMain({ ...environment(), ...f.env, RELEASE_SHA: f.f.sourceSha,
      RELEASE_COMMAND: 'execute', RELEASE_MODE: 'check', RELEASE_SOURCE_DIRECTORY: sourceRoot,
      PUBLIC_RECEIPT_DIRECTORY: output }, { api, controllerRoot,
      executeOperator() { assert.fail('a check cannot invoke the operator'); } });
    const receipt = JSON.parse(await readFile(join(output, 'receipt.json')));
    assert.equal(receipt.status, 'checks_passed');
    assert.equal(receipt.sourceSha, f.f.sourceSha); assert.equal(receipt.flagChangesObservation, 'live');
    assert.deepEqual(receipt.flagChanges, [{ name: flagName, from: 'false', to: 'true', record: flagRecord }]);
    assert.equal(receipt.providerOutcome, 'no_mutations');
    assert(f.calls.length > 5); assert(f.calls.every(call => call.options.method === 'GET'));
  } finally { process.exitCode = previousExitCode; }
});

test('plan receipt reads decisions from the exact admitted SHA and marks old values unobserved', async t => {
  const f = await deployFixture(t, flagFile()), output = join(f.args.workRoot, 'public'), summary = join(f.args.workRoot, 'summary.md');
  const read = fixtureApi(), api = async path => {
    const value = await read(path);
    if (path.includes('/commits/')) value.sha = f.sourceSha;
    if (/\/actions\/runs\/\d+$/.test(path)) value.head_sha = f.sourceSha;
    return value;
  };
  const previousExitCode = process.exitCode;
  try {
    await releaseMain({ ...environment(), RELEASE_SHA: f.sourceSha, RELEASE_SOURCE_DIRECTORY: f.args.sourceRoot,
      RELEASE_COMMAND: 'admit', PUBLIC_RECEIPT_DIRECTORY: output, GITHUB_STEP_SUMMARY: summary,
      RELEASE_CONFIG_JSON: JSON.stringify({ flagDecisions: flagFile({ [flagName]: flagDecision('false') }) }) }, { api,
      controllerRoot: f.args.sourceRoot,
      executeOperator() { assert.fail('a plan cannot invoke the operator'); } });
    const receipt = JSON.parse(await readFile(join(output, 'receipt.json')));
    assert.equal(receipt.status, 'plan_passed'); assert.equal(receipt.flagChangesObservation, 'not_checked');
    assert.deepEqual(receipt.flagChanges, [{ name: flagName, from: null, to: 'true', record: flagRecord }]);
    assert((await readFile(summary, 'utf8')).includes(flagName));
  } finally { process.exitCode = previousExitCode; }
});

test('capture failure before a dump is authenticated for backup and independent deploy recovery', async () => {
  for (const independent of [false, true]) {
    const f = failedBackupFixture();
    if (independent) Object.assign(f.admission, { mode: 'deploy', releaseKind: 'independent', sourceSha: main });
    f.state.receipt.operatorProgress = [{ name: 'preflight', reportedStatus: 'passed' },
      { name: 'backup', reportedStatus: 'failed', backupFailure: { stage: 'capture', snapshotDump: 'not_started' } }];
    assert.equal((await requireFailedBackup(f.api, f.admission, installation)).failureBoundary, 'before_dump');
    for (const snapshotDump of ['running', 'failed', 'completed', undefined]) {
      f.state.receipt.operatorProgress[1].backupFailure.snapshotDump = snapshotDump;
      if (independent) await assert.rejects(requireFailedBackup(f.api, f.admission, installation), /release_backup_recovery_boundary_invalid/);
      else assert.equal((await requireFailedBackup(f.api, f.admission, installation)).failureBoundary, undefined);
    }
    for (const mutate of [p => p.pop(), p => p.push({ name: 'handoff', reportedStatus: 'running' }),
      p => { p[0].reportedStatus = 'failed'; }, p => { p[1].reportedStatus = 'running'; },
      p => { p[0].name = 'backup'; }, p => { p[1].name = 'handoff'; }]) {
      const bad = structuredClone(f.state.receipt.operatorProgress);
      bad[1].backupFailure.snapshotDump = 'not_started'; mutate(bad); f.state.receipt.operatorProgress = bad;
      if (independent) await assert.rejects(requireFailedBackup(f.api, f.admission, installation), /release_backup_recovery_boundary_invalid/);
      else assert.equal((await requireFailedBackup(f.api, f.admission, installation)).failureBoundary, undefined);
      f.state.receipt.operatorProgress = [{ name: 'preflight', reportedStatus: 'passed' },
        { name: 'backup', reportedStatus: 'failed', backupFailure: { stage: 'capture', snapshotDump: 'not_started' } }];
    }
  }
});

function beforeDumpFixture(withCapture = false) {
  const f = backupRecoveryFixture();
  f.args.request.recoveryEvidence.failureBoundary = 'before_dump';
  if (withCapture) {
    f.state.pending.intents['backup:capture-policy'] = { format: 'freedom.shared-capture-policy-intent/v1',
      pid: 123, application: 'fp-capture-00000000-0000-0000-0000-000000000000', database: 'fixture', role: 'maintainer',
      revision: 'shared-backup-00000000-0000-0000-0000-000000000000', before: '6'.repeat(64), automaticRetry: false };
    f.observations.policy.policy_sha256 = '6'.repeat(64);
  }
  return f;
}

test('before-dump recovery observes unstarted and unmutated policies without writes', async () => {
  for (const withCapture of [false, true]) {
    const f = beforeDumpFixture(withCapture); await reconcileFailedBackup(f.args);
    const proof = f.proof();
    assert.equal(proof.failureBoundary, 'before_dump'); assert.equal(proof.captureRevision, undefined);
    if (withCapture) {
      assert.equal(proof.capturePolicy, 'not_committed'); assert.equal(proof.policySha256, '6'.repeat(64));
      assert.equal(proof.capturePolicyIntent, undefined);
      assert(f.calls.some(sql => sql.includes("encode(pg_catalog.sha256(convert_to((to_jsonb(p)-'generation')::text,'UTF8')),'hex')")));
      assert.deepEqual(f.queries.find(query => query.sql.includes('pid=$1 AND datname=$2 AND usename=$3 AND application_name=$4')).values,
        [123, 'fixture', 'maintainer', f.state.pending.intents['backup:capture-policy'].application]);
    } else {
      assert.equal(proof.capturePolicyIntent, 'absent'); assert.equal(proof.capturePolicy, undefined);
      assert.equal(proof.policySha256, undefined);
      assert(f.calls.some(sql => sql.includes("left(application_name,11)='fp-capture-'")));
    }
    assert.equal(proof.captureBackendAbsent, true); assert.equal(proof.deletionFences, 0);
    assert.equal(proof.maintenanceEnabled, false); assert.equal(proof.domainMaintenanceEnabled, false);
    assert.equal(proof.archiveIntent, 'absent'); assert.equal(proof.materialPolicySha256, f.state.materialPolicySha256);
    assert(f.calls.includes('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY'));
    assert(f.calls.includes('verify-ledger-and-coordinate-fence'));
    assert(!f.calls.some(sql => /UPDATE|DELETE|pg_terminate_backend/.test(sql)));
  }
  const committed = beforeDumpFixture(true);
  committed.observations.policy.revision = committed.state.pending.intents['backup:capture-policy'].revision;
  committed.observations.policy.policy_sha256 = '7'.repeat(64);
  await reconcileFailedBackup(committed.args);
  assert.equal(committed.proof().captureRevision, committed.observations.policy.revision);
  for (const key of ['failureBoundary', 'capturePolicy', 'policySha256']) assert.equal(committed.proof()[key], undefined);
});

test('before-dump recovery refuses every unconfirmed policy, backend, binding and extra intent', async () => {
  for (const withCapture of [false, true]) {
    for (const [mutate, code] of [
      [f => { f.observations.policy.enabled = true; }, 'release_backup_recovery_cleanup_unconfirmed'],
      [f => { f.observations.policy.domain_media_enabled = true; }, 'release_backup_recovery_cleanup_unconfirmed'],
      [f => { f.observations.backends.push({ pid: 123 }); }, 'release_backup_recovery_cleanup_unconfirmed'],
      [f => { f.observations.fences = 1; }, 'release_backup_recovery_cleanup_unconfirmed'],
      [f => { f.observations.material.push({ purpose: 'changed' }); }, 'release_backup_recovery_policy_changed'],
      [f => { f.observations.identity.database = 'other'; }, 'release_backup_recovery_database_changed'],
      [f => { f.observations.identity.role = 'other'; }, 'release_backup_recovery_database_changed'],
      [f => { f.state.pending.intents['backup:archive'] = {}; }, 'release_backup_recovery_binding_invalid'],
      [f => { f.state.pending.intents.extra = {}; if (!withCapture) f.state.pending.intents.other = {}; }, 'release_backup_recovery_binding_invalid'],
      [f => { f.args.request.legacyPredecessor = legacyEvidenceFixture(); }, 'release_backup_recovery_worker_changed'],
    ]) {
      const f = beforeDumpFixture(withCapture); mutate(f);
      await assert.rejects(reconcileFailedBackup(f.args), { code }); assert.equal(f.proof(), undefined);
    }
  }
  const changed = beforeDumpFixture(true); changed.observations.policy.policy_sha256 = '7'.repeat(64);
  await assert.rejects(reconcileFailedBackup(changed.args), { code: 'release_backup_recovery_cleanup_unconfirmed' });
  assert.equal(changed.proof(), undefined);
  const unbound = beforeDumpFixture(); delete unbound.args.request.recoveryEvidence.failureBoundary;
  await assert.rejects(reconcileFailedBackup(unbound.args), { code: 'release_backup_recovery_binding_invalid' });
  assert.equal(unbound.proof(), undefined);
});

test('floor replay accepts exactly the before-dump proofs and refuses each mutated field', () => {
  for (const withCapture of [false, true]) {
    const f = floorFixture(), old = { ...f.request, sourceSha: main };
    f.add(f.event('backup-begin', undefined, undefined, { request: old }));
    const capture = { format: 'freedom.shared-capture-policy-intent/v1', pid: 123, application: 'fp-capture-' + f.id,
      revision: 'shared-backup-' + f.id, before: '6'.repeat(64), automaticRetry: false };
    if (withCapture) f.add(f.event('intent', 'backup', capture, { operation: 'capture-policy' }));
    const state = replayReleaseFloor(f.chain, f.options).state;
    const proof = { format: 'freedom.abandoned-backup/v1', recovery: { ...old, format: 'freedom.verified-failed-backup/v1',
      failureBoundary: 'before_dump', receiptSha256: '9'.repeat(64), artifactId: 99,
      artifactDigest: 'sha256:' + '9'.repeat(64), completedAt: '2026-10-27T00:00:00Z' },
      settledBy: { ...old, runId: 13 }, sourceSha: main, sourceTree: tree, bindingsSha256: state.bindingsSha256,
      ledgerSha256: migrationLedgerDigest(state.schemaLedger), materialPolicySha256: state.materialPolicySha256,
      failureBoundary: 'before_dump', maintenanceEnabled: false, domainMaintenanceEnabled: false,
      deletionFences: 0, captureBackendAbsent: true, sourcePins: 'retained', archiveIntent: 'absent',
      observedAt: '2026-10-27T01:00:00Z', ...(withCapture ? { capturePolicy: 'not_committed', policySha256: capture.before }
        : { capturePolicyIntent: 'absent' }) };
    const replay = (value, extra = []) => replayReleaseFloor([...f.chain, ...extra, f.event('backup-abandoned', 'backup', value)], f.options);
    assert.deepEqual(replay(proof).state, { ...state, pending: null });
    for (const patch of [
      { failureBoundary: undefined }, { failureBoundary: 'before_capture' },
      { recovery: { ...proof.recovery, failureBoundary: undefined } },
      { recovery: { ...proof.recovery, failureBoundary: 'before_capture' } },
      { capturePolicy: 'committed' }, { policySha256: '7'.repeat(64) }, { captureRevision: capture.revision },
      { capturePolicyIntent: withCapture ? 'absent' : undefined },
      { maintenanceEnabled: true }, { domainMaintenanceEnabled: true }, { deletionFences: 1 },
      { captureBackendAbsent: false }, { materialPolicySha256: '7'.repeat(64) },
      { archiveIntent: 'present' }, { legacyPredecessor: legacyEvidenceFixture({ admittedRunId: 13 }) },
      ...(withCapture ? [{ capturePolicy: undefined }, { policySha256: undefined }] : []),
    ]) assert.throws(() => replay({ ...proof, ...patch }));
    const archive = f.event('intent', 'backup', { setId: f.id, archiveSha256: '7'.repeat(64), bytes: 123, automaticRetry: false }, { operation: 'archive' });
    assert.throws(() => replay(proof, [archive]));
    const extra = f.event('intent', 'backup', capture, { operation: 'capture-policy' });
    assert.throws(() => replay(proof, [extra]));
  }
});

// Scan source text rather than importing it: this also works in the plain-Node preflight suite.
async function releaseSourceLiterals() {
  const root = fileURLToPath(new URL('../../../', import.meta.url));
  const excluded = resolve(root, 'deploy/shared-release/failure-codes.mjs');
  const walk = async directory => {
    const paths = [];
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (entry.name === 'test') continue;
      const path = resolve(directory, entry.name);
      if (entry.isDirectory()) paths.push(...await walk(path));
      else if (entry.name.endsWith('.mjs') && path !== excluded) paths.push(path);
    }
    return paths;
  };
  const resolveImport = async path => {
    const candidates = [path, path.replace(/\.js$/, '.ts'),
      ...['.ts', '.mjs', '.js', '.tsx', '/index.ts', '/index.mjs', '/index.js'].map(suffix => path + suffix)];
    for (const candidate of candidates) {
      try { if ((await stat(candidate)).isFile()) return candidate; }
      catch (error) { if (!['ENOENT', 'ENOTDIR'].includes(error.code)) throw error; }
    }
    assert.fail(`Unresolved static relative import: ${relative(root, path)}`);
  };
  const pending = await walk(resolve(root, 'deploy/shared-release')), seen = new Set(), codes = new Set();
  while (pending.length) {
    const path = pending.pop();
    if (seen.has(path) || path === excluded) continue;
    assert(!relative(root, path).startsWith('..'), 'source imports stay inside the repository');
    seen.add(path);
    const source = await readFile(path, 'utf8');
    assert(!/release_\$\{/.test(source), `dynamic release identifier in ${relative(root, path)}`);
    for (const [, , code] of source.matchAll(/(['"`])(release_[a-z0-9_]{1,80})\1/g)) codes.add(code);
    for (const [, , specifier] of source.matchAll(/(?:^|\n)\s*(?:import|export)\s+[^;'"`]*?\s+from\s*(['"])(\.[^'"]+)\1/g)) {
      const target = await resolveImport(resolve(dirname(path), specifier));
      if (!target.includes('/node_modules/')) pending.push(target);
    }
  }
  // Guard the transitive TS and MJS dependencies called out by the backup boundary.
  for (const path of ['packages/media-migration/backup-diagnostics.ts', 'packages/asset-storage/index.ts',
    'modules/assets/maintenance.ts', 'packages/db/migration-plan.mjs']) assert(seen.has(resolve(root, path)), path);
  return codes;
}

test('release failure allowlist equals every source literal in the static relative import closure', async () => {
  const source = await releaseSourceLiterals(), allowed = new Set(RELEASE_FAILURE_CODES);
  assert(Object.isFrozen(RELEASE_FAILURE_CODES));
  assert.equal(allowed.size, RELEASE_FAILURE_CODES.length, 'no duplicates');
  assert.deepEqual(RELEASE_FAILURE_CODES, [...RELEASE_FAILURE_CODES].sort());
  for (const code of RELEASE_FAILURE_CODES) {
    assert.match(code, /^release_[a-z0-9_]{1,80}$/);
    assert(source.has(code), `allowlist entry removed from source: ${code}`);
    assert(isReleaseFailureCode(code));
  }
  for (const code of source) assert(allowed.has(code), `source identifier missing from allowlist: ${code}`);
  assert.deepEqual(allowed, source);
});

test('release failure membership rejects shape-valid unknown codes and accepts the first known candidate', () => {
  for (const error of [{ code: 'P0001', message: 'release_private_token_abc123' },
    { code: 'release_private_token_abc123' }, { message: 'release_not_a_real_code' }]) {
    assert.equal(releaseFailureCode(error), 'release_operation_failed');
    assert(!isReleaseFailureCode(error.code)); assert(!isReleaseFailureCode(error.message));
  }
  assert.equal(releaseFailureCode({ code: 'release_private_token_abc123', message: 'release_lease_lost' }), 'release_lease_lost');
  assert.equal(releaseFailureCode({ code: 'release_floor_unsettled', message: 'release_lease_lost' }), 'release_floor_unsettled');
});

test('release CLI receipts and summaries omit unknown codes and P0001 exception messages', async t => {
  const root = await mkdtemp(join(tmpdir(), 'release-error-membership-'));
  const exitCode = process.exitCode;
  t.after(async () => { process.exitCode = exitCode; await rm(root, { recursive: true, force: true }); });
  for (const [index, error] of [
    { code: 'P0001', message: 'release_private_token_abc123' },
    { code: 'release_private_token_abc123' }, { message: 'release_not_a_real_code' },
    { code: 'release_private_token_abc123', message: 'release_lease_lost' },
  ].entries()) {
    const output = join(root, String(index)), summary = join(root, `${index}.md`);
    await releaseMain({ ...environment(), RELEASE_COMMAND: 'admit', PUBLIC_RECEIPT_DIRECTORY: output,
      GITHUB_STEP_SUMMARY: summary }, { api: async () => { throw error; } });
    const receipt = JSON.parse(await readFile(join(output, 'receipt.json'), 'utf8'));
    assert.equal(receipt.status, 'failed');
    assert.equal(receipt.error, index === 3 ? 'release_lease_lost' : 'release_operation_failed');
    assert((await readFile(summary, 'utf8')).includes(`- Stopped: \`${receipt.error}\``));
    for (const text of [JSON.stringify(receipt), await readFile(summary, 'utf8')])
      assert(!text.includes('release_private_token_abc123') && !text.includes('release_not_a_real_code'));
  }
  process.exitCode = exitCode;
});

test('operator failures preserve only source-owned codes with the existing fallback', async t => {
  for (const code of ['release_private_token_abc123', 'release_not_a_real_code', 'release_lease_lost']) {
    const fixture = await operatorFixture(t), run = fixture.options.run;
    await assert.rejects(runOperator({ ...fixture.options, run: async (command, args, ...rest) => {
      if (args[0] === 'run') throw Object.assign(Error('release_private_token_abc123'), { code });
      return run(command, args, ...rest);
    } }), { code: code === 'release_lease_lost' ? code : 'release_operator_failed' });
  }
});

test('backup CLI catch projects only known codes and keeps its own fallback', async () => {
  // No backup CLI injection harness exists. Execute its actual catch projection with inert ports.
  const source = await readFile(new URL('../../shared-release/backup-cli.mjs', import.meta.url), 'utf8');
  const start = source.indexOf('  } catch (error) {') + '  } catch (error) {'.length;
  const project = new Function('receipt', 'error', 'isReleaseFailureCode', 'process',
    source.slice(start, source.indexOf('\n  } finally {', start)));
  for (const error of [{ code: 'P0001', message: 'release_private_token_abc123' },
    { code: 'release_private_token_abc123' }, { code: 'release_not_a_real_code' }, { code: 'release_lease_lost' }]) {
    const receipt = {}, process = {};
    project(receipt, error, isReleaseFailureCode, process);
    assert.equal(receipt.error, error.code === 'release_lease_lost' ? error.code : 'release_backup_failed');
    assert.equal(receipt.status, 'failed'); assert.equal(process.exitCode, 1);
  }
});

test('environment checks omit unknown codes and keep known identifiers', async t => {
  const fixture = await environmentCheckFixture(t);
  for (const code of ['release_private_token_abc123', 'release_not_a_real_code', 'release_lease_lost']) {
    const error = Object.assign(Error('release_private_token_abc123'), { code });
    const report = await checkEnvironment(fixture.env, 'staging-next', { fetchImpl: async () => ({
      get status() { throw error; },
    }) });
    assert.equal(report.checks[0].error, code === 'release_lease_lost' ? code : 'release_environment_check_failed');
    assert(!JSON.stringify(report).includes('release_private_token_abc123'));
  }
});

test('artifact reader preserves only known staging codes and keeps its download fallback', async () => {
  const artifact = { id: 1, digest: 'sha256:' + 'a'.repeat(64), size_in_bytes: 1 };
  for (const code of ['release_staging_private_token_abc123', 'release_private_token_abc123',
    'release_lease_lost', 'release_staging_archive_invalid']) {
    const read = artifactReader(REPOSITORY, 'fixture', async () => { throw Object.assign(Error('private'), { code }); });
    await assert.rejects(read(artifact), { code: code === 'release_staging_archive_invalid' ? code : 'release_staging_download_failed' });
  }
});

test('all failed operator phases record fixed codes and public progress filters every other field', async () => {
  // Execute the entry's actual phase closure with only its persistence ports replaced.
  const entry = await readFile(new URL('../../shared-release/portable/entry.mjs', import.meta.url), 'utf8');
  const source = entry.slice(entry.indexOf('const phase = async ') + 'const phase = '.length, entry.indexOf('\n  const backup ='));
  for (const [error, expected] of [
    [Object.assign(Error('private'), { code: 'release_floor_unsettled' }), 'release_floor_unsettled'],
    [Error('release_floor_unsettled'), 'release_floor_unsettled'],
    [Object.assign(Error('release_control_read_unavailable'), { controlReadFailure: { operation: 'append_readback', httpStatus: 503, url: 'PRIVATE', transport: 'PRIVATE', cause: 'PRIVATE' } }), 'release_control_read_unavailable'],
    [Object.assign(Error('release_floor_unsettled'), { code: 'INVALID' }), 'release_floor_unsettled'],
    [Object.assign(Error('release_private_token_abc123'), { code: 'P0001' }), 'release_operation_failed'],
    [Object.assign(Error('private'), { code: 'release_private_token_abc123' }), 'release_operation_failed'],
    [Error('release_not_a_real_code'), 'release_operation_failed'],
    [Object.assign(Error('release_lease_lost'), { code: 'release_private_token_abc123' }), 'release_lease_lost'],
    [Error('connect ECONNREFUSED 10.1.2.3:5432'), 'release_operation_failed'],
    [Object.assign(Error('private'), { code: 'release_' + 'a'.repeat(81) }), 'release_operation_failed'],
    [Object.assign(Error('private'), { code: 'release_bad\nsecret' }), 'release_operation_failed'],
  ]) {
    const value = resultFixture(); value.phases = [];
    const phase = new Function('result', 'phases', 'save', 'path', 'same', 'releaseFailureCode', 'publicControlReadFailure', 'publicLeaseLoss', 'lease', 'return ' + source)(
      value, PHASES, async () => {}, '/synthetic', assert.equal, releaseFailureCode, publicControlReadFailure, publicLeaseLoss, undefined);
    await assert.rejects(phase('preflight', async () => { throw error; }), error);
    assert.equal(value.phases[0].failureCode, expected);
    if (error.controlReadFailure) {
      assert.deepEqual(value.phases[0].controlReadFailure, { operation: 'append_readback', httpStatus: 503 });
      assert(!JSON.stringify(value).includes('PRIVATE'));
    }
    const progress = operatorProgress(value, request(), installation, 'e'.repeat(64));
    assert.equal(progress[0].failureCode, expected);
    assert(!JSON.stringify(progress).includes('10.1.2.3')); assert(!JSON.stringify(progress).includes('private'));
  }
  for (const status of ['passed', 'running', 'failed']) {
    const value = resultFixture(); value.phases = value.phases.slice(0, 2);
    Object.assign(value.phases[0], { failureCode: 'release_floor_unsettled' });
    Object.assign(value.phases[1], { status, failureCode: 'release_floor_unsettled' });
    const progress = operatorProgress(value, request(), installation, 'e'.repeat(64));
    assert.equal(progress[0].failureCode, undefined);
    assert.equal(progress[1].failureCode, status === 'failed' ? 'release_floor_unsettled' : undefined);
    for (const invalid of ['release_private_token_abc123', 'release_not_a_real_code', 'connect ECONNREFUSED 10.1.2.3:5432', 'release_', 'release_BAD', 'release_bad\n', {}, null]) {
      value.phases[1].failureCode = invalid;
      assert.equal(operatorProgress(value, request(), installation, 'e'.repeat(64))[1].failureCode, undefined);
    }
  }
});

test('backup diagnostic allowlist covers every fixed portable backup release identifier', async () => {
  const codes = new Set();
  for (const name of ['backup', 'capture-policy', 'intent', 'control-store', 'floor', 'lease', 'cloudflare',
    'coordinate-fence', 'backup-storage', 'backup-expectation', 'postgres']) {
    const source = await readFile(new URL(`../../shared-release/portable/${name}.mjs`, import.meta.url), 'utf8');
    for (const [, , code] of source.matchAll(/(['"`])(release_[a-z0-9_]{1,80})\1/g)) codes.add(code);
  }
  assert(codes.size > 0);
  for (const code of codes) assert(isBackupDiagnosticCode(code), code);
  for (const code of ['release_backup_private_secret', 'release_not_a_real_code']) assert(!isBackupDiagnosticCode(code));
});

test('backup diagnostics keep Node errno codes out of SQLSTATEs and continue resolving errors', () => {
  const fallback = 'daily_backup_phase_failed';
  for (const code of ['EPERM', 'EBADF', 'EROFS', 'EBUSY', 'EINTR', 'ENOENT']) {
    for (const error of [{ code }, { cause: { code } }, { cause: { cause: { code } } }]) {
      const result = backupDiagnosticCode(error, fallback);
      assert.equal(result, fallback); assert(!result.startsWith('backup_database_sqlstate_'));
    }
    assert.equal(backupDiagnosticCode({ code, message: 'release_lease_lost' }, fallback), 'release_lease_lost');
    assert.equal(backupDiagnosticCode({ code, message: 'Query read timeout' }, fallback), 'backup_database_query_timeout');
    assert.equal(backupDiagnosticCode({ code, cause: { code: 'ECONNRESET' } }, fallback), 'backup_network_econnreset');
    assert.equal(backupDiagnosticCode({ code, name: 'AbortError' }, fallback), 'backup_operation_aborted');
    assert(!isBackupDiagnosticCode('backup_database_sqlstate_' + code.toLowerCase()));
  }
});

test('backup diagnostics translate public SQLSTATEs, fixed network codes and pg messages without provider text', () => {
  const mappings = {
    '42501': 'permission_denied', '57014': 'query_cancelled', '55P03': 'lock_timeout',
    '53300': 'resources_exhausted', '53100': 'resources_exhausted', '53200': 'resources_exhausted',
    '40001': 'conflict', '40P01': 'conflict', '08001': 'connection_failed', '08006': 'connection_failed',
    '08003': 'connection_failed', '08P01': 'connection_failed', '57P01': 'connection_failed',
    '57P02': 'connection_failed', '57P03': 'connection_failed', '23505': 'sqlstate_23505', 'XX000': 'sqlstate_xx000',
    '3D000': 'sqlstate_3d000', '3F000': 'sqlstate_3f000', '0A000': 'sqlstate_0a000',
    '2BP01': 'sqlstate_2bp01', '0LP01': 'sqlstate_0lp01',
    'F0000': 'sqlstate_f0000', 'HV000': 'sqlstate_hv000', 'P0001': 'sqlstate_p0001', '57P05': 'sqlstate_57p05',
  };
  for (const [code, suffix] of Object.entries(mappings)) {
    const result = backupDiagnosticCode({ code, message: 'PRIVATE_SQL_DETAIL' }, 'daily_backup_phase_failed');
    assert.equal(result, 'backup_database_' + suffix); assert(isBackupDiagnosticCode(result));
  }
  for (const code of ['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EPIPE', 'EHOSTUNREACH', 'ENETUNREACH', 'EAI_AGAIN',
    'ENOTFOUND', 'ECONNABORTED', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT']) {
    for (const error of [{ code, message: 'PRIVATE_NETWORK_DETAIL' }, { message: 'fetch failed', cause: { code } }]) {
      const result = backupDiagnosticCode(error, 'daily_backup_phase_failed');
      assert.equal(result, 'backup_network_' + code.toLowerCase()); assert(isBackupDiagnosticCode(result));
    }
  }
  for (const [message, suffix] of Object.entries({
    'Connection terminated unexpectedly': 'connection_terminated', 'timeout exceeded when trying to connect': 'connect_timeout',
    'Query read timeout': 'query_timeout', 'Connection terminated due to connection timeout': 'connect_timeout',
  })) assert.equal(backupDiagnosticCode({ message }, 'fallback'), 'backup_database_' + suffix);
  for (const error of [null, {}, { code: 'PRIVATE' }, { code: '23505\n' }, { code: 'xx000' },
    { message: 'Query read timeout private' }, { message: 'connect ECONNREFUSED 10.1.2.3:5432' }])
    assert.equal(backupDiagnosticCode(error, 'fallback'), 'fallback');
  assert.equal(backupDiagnosticCode({ name: 'AbortError' }, 'fallback'), 'backup_operation_aborted');
  assert.equal(backupDiagnosticCode({ name: 'AbortError', cause: { code: 'ECONNRESET' } }, 'fallback'), 'backup_network_econnreset');
  for (const code of ['release_lease_lost', 'daily_backup_phase_failed', 'backup_snapshot_mismatch', 'gc_observation_unavailable', 'release_fixed_123']) {
    assert.equal(backupDiagnosticCode({ code }, 'fallback'), code);
    assert.equal(backupDiagnosticCode({ message: code }, 'fallback'), code);
  }
});

test('backup diagnostic cause walk is bounded, preserves specific codes and validates generated public shapes', () => {
  for (const wrapper of ['backup_capture_failed', 'daily_backup_phase_failed', 'private wrapper']) {
    let error = { code: 'ECONNRESET', message: 'PRIVATE' };
    for (let depth = 1; depth <= 4; depth++) {
      error = { message: wrapper, cause: error };
      assert.equal(backupDiagnosticCode(error, 'daily_backup_phase_failed'), depth <= 3 ? 'backup_network_econnreset'
        : wrapper === 'backup_capture_failed' ? wrapper : 'daily_backup_phase_failed');
    }
  }
  const cycle = { message: 'private' }; cycle.cause = cycle;
  assert.equal(backupDiagnosticCode(cycle, 'fallback'), 'fallback');
  assert.equal(backupDiagnosticCode({ code: 'release_lease_lost', cause: { code: 'ECONNRESET' } }, 'fallback'), 'release_lease_lost');
  for (const code of ['backup_database_sqlstate_57p05', 'backup_network_econnrefused', 'backup_operation_aborted', 'release_lease_lost'])
    assert(isBackupDiagnosticCode(code));
  for (const code of ['PRIVATE', 'backup_database_sqlstate_ABC12', 'backup_database_sqlstate_abc12',
    'backup_database_sqlstate_eperm', 'backup_database_sqlstate_abc123', 'backup_network_evil',
    'backup_network_ECONNRESET', 'backup_network_econnreset\n', 'release_backup_private_token', {}, undefined]) assert(!isBackupDiagnosticCode(code));
  const value = resultFixture(); value.phases = value.phases.slice(0, 2); value.phases[1].status = 'failed';
  value.phases[1].backupFailure = { stage: 'capture', code: 'daily_backup_cleanup_failed', cleanupVerified: false,
    phaseCode: 'backup_database_sqlstate_23505', cleanupCode: 'backup_network_econnreset', cause: 'PRIVATE' };
  assert.deepEqual(operatorProgress(value, request(), installation, 'e'.repeat(64)).at(-1).backupFailure,
    { stage: 'capture', code: 'daily_backup_cleanup_failed', cleanupVerified: false,
      phaseCode: 'backup_database_sqlstate_23505', cleanupCode: 'backup_network_econnreset' });
});

test('control read diagnostics preserve bounded locations and HTTP status without changing the three-attempt GET budget', async t => {
  for (const operation of ['list', 'chain_record', 'authority', 'append_existence', 'append_readback', 'append_list']) {
    const f = await controlFixture(t); let armed = false, putSeen = false, failures = 0;
    const store = createControlStore({ ...f.options, fetchImpl: async (url, options) => {
      const listing = new URL(url).searchParams.has('prefix');
      const key = decodeURIComponent(new URL(url).pathname.split('/objects/')[1] ?? '');
      if (options.method === 'PUT') putSeen = true;
      const hit = armed && options.method === 'GET' && (
        operation === 'list' && listing || operation === 'chain_record' && key === f.seedKey ||
        operation === 'authority' && key.includes('/authority/') ||
        operation === 'append_existence' && !listing && !f.map.has(key) ||
        operation === 'append_readback' && putSeen && !listing || operation === 'append_list' && putSeen && listing);
      if (hit) { failures++; return new Response('PRIVATE body', { status: 429, headers: { 'x-private': 'PRIVATE header' } }); }
      return f.options.fetchImpl(url, options);
    } });
    const head = (await store.load()).at(-1); armed = true;
    const action = operation === 'authority' ? () => store.readAuthority('d'.repeat(64))
      : ['list', 'chain_record'].includes(operation) ? () => store.load()
      : () => store.append({ previous: head, data: { state: 'synthetic' }, intentDirectory: f.directory });
    await assert.rejects(action(), error => {
      assert.deepEqual(error.controlReadFailure, { operation, httpStatus: 429 });
      assert(!JSON.stringify(error).includes('PRIVATE')); return true;
    });
    assert.equal(failures, 3);
    assert.equal(f.puts(), ['append_readback', 'append_list'].includes(operation) ? 1 : 0);
  }
});

test('control transport failure never fabricates HTTP status or leaks original errors', async t => {
  const f = await controlFixture(t);
  const store = createControlStore({ ...f.options, fetchImpl: async () => { throw Object.assign(Error('PRIVATE https://secret.invalid/token'), { status: 429, headers: 'PRIVATE' }); } });
  await assert.rejects(store.load(), error => {
    assert.equal(error.message, 'release_control_read_network_failed');
    assert.deepEqual(error.controlReadFailure, { operation: 'list' });
    assert(!JSON.stringify(error).includes('PRIVATE')); return true;
  });
  assert.equal(f.puts(), 0);
});

test('public control diagnostics strip private fields and reject malformed values', () => {
  for (const operation of ['list', 'chain_record', 'authority', 'append_existence', 'append_readback', 'append_list']) {
    for (const httpStatus of [undefined, 100, 403, 429, 503, 599]) {
      const value = resultFixture(); value.phases = [{ name: 'preflight', status: 'failed', failureCode: 'release_control_read_failed',
        controlReadFailure: { operation, httpStatus, url: 'PRIVATE', headers: 'PRIVATE', body: 'PRIVATE', message: 'PRIVATE', token: 'PRIVATE' } }];
      const expected = { operation, ...(httpStatus === undefined ? {} : { httpStatus }) };
      assert.deepEqual(operatorProgress(value, request(), installation, 'e'.repeat(64))[0].controlReadFailure, expected);
      assert(!JSON.stringify(operatorProgress(value, request(), installation, 'e'.repeat(64))).includes('PRIVATE'));
      value.phases[0].status = 'running';
      assert.equal(operatorProgress(value, request(), installation, 'e'.repeat(64))[0].controlReadFailure, undefined);
    }
  }
  for (const value of [null, [], 'PRIVATE', { operation: 'https://secret.invalid' }, ...[0, 99, 600, 429.1, '429', NaN, null].map(httpStatus => ({ operation: 'authority', httpStatus }))]) {
    assert.equal(publicControlReadFailure(value), undefined);
  }
});


test('terminal GET diagnostics never retain an earlier HTTP status after network failure', async t => {
  const f = await controlFixture(t); let calls = 0;
  const store = createControlStore({ ...f.options, fetchImpl: async () => {
    calls++;
    if (calls === 1) return new Response('PRIVATE', { status: 429 });
    throw Object.assign(Error('PRIVATE provider detail'), { status: 503 });
  } });
  await assert.rejects(store.load(), error => {
    assert.equal(error.message, 'release_control_read_network_failed');
    assert.deepEqual(error.controlReadFailure, { operation: 'list' }); return true;
  });
  assert.equal(calls, 3); assert.equal(f.puts(), 0);
});

test('candidate policy additions permit only new disabled purposes and preserve installed policy rows', () => {
  const disabled = purpose => ({ purpose, mode: 'legacy', policy_lock: 0, policy_revision: null,
    persistence_allowed: false, retained_byte_limit: null });
  const before = [disabled('member.service-cover')], added = disabled('member.profile-cover');
  const after = [added, ...before];
  assert.deepEqual(deriveDisabledMaterialPolicyAdditions(before, after), [added]);
  assert.deepEqual(deriveDisabledMaterialPolicyAdditions(before, [...after].reverse()), [added]);
  const installed = [{ ...before[0], mode: 'r2_only', policy_revision: 'approved-v1', persistence_allowed: true, retained_byte_limit: '524288' }];
  assert.deepEqual(appendDisabledMaterialPolicies(installed, [added]), [added, ...installed]);
  for (const patch of [{ mode: 'bridge' }, { persistence_allowed: true }, { policy_lock: 1 },
    { policy_revision: 'enabled-v1' }, { retained_byte_limit: '524288' }]) {
    assert.throws(() => deriveDisabledMaterialPolicyAdditions(before, [{ ...added, ...patch }, ...before]),
      { code: 'release_migration_policy_addition_invalid' });
  }
  assert.throws(() => deriveDisabledMaterialPolicyAdditions(before, [added]), { code: 'release_migration_policy_changed' });
  assert.throws(() => deriveDisabledMaterialPolicyAdditions(before, [{ ...before[0], mode: 'bridge' }]), { code: 'release_migration_policy_changed' });
  assert.throws(() => appendDisabledMaterialPolicies(installed, before), { code: 'release_migration_policy_addition_invalid' });
});

test('policy digest changes require matching commit intent and confirmed SQL; historical records keep the old digest', () => {
  const f = floorFixture(), initial = f.chain[0].record.data.state.materialPolicySha256;
  const begin = structuredClone(f.begin); begin.record.data.kind = 'release-begin-v2';
  begin.record.data.request.releaseKind = 'independent'; f.add(begin);
  const commit = { ...f.commit, beforeMaterialPolicySha256: initial, afterMaterialPolicySha256: 'e'.repeat(64) };
  const invalid = [{ beforeMaterialPolicySha256: 'f'.repeat(64) }, { afterMaterialPolicySha256: undefined },
    { beforeMaterialPolicySha256: undefined }, { afterMaterialPolicySha256: 'bad' }];
  for (const patch of invalid) assert.throws(() => replayReleaseFloor([...f.chain,
    f.event('intent', 'migration', { ...commit, ...patch }, { operation: 'commit' })], f.options), { code: 'release_floor_commit_intent_invalid' });
  assert.equal(f.add(f.event('intent', 'migration', commit, { operation: 'commit' })).materialPolicySha256, initial);
  for (const patch of [{ afterMaterialPolicySha256: 'f'.repeat(64) }, { beforeMaterialPolicySha256: undefined }]) {
    assert.throws(() => replayReleaseFloor([...f.chain,
      f.event('committed', 'migration', { ...commit, ledger: f.after, ...patch })], f.options), { code: 'release_floor_commit_unverified' });
  }
  assert.equal(f.add(f.event('committed', 'migration', { ...commit, ledger: f.after })).materialPolicySha256, commit.afterMaterialPolicySha256);
  const old = floorFixture(); old.add(old.begin); old.runBackup('backup-before', main);
  old.add(old.event('intent', 'migration', old.commit, { operation: 'commit' }));
  assert.throws(() => replayReleaseFloor([...old.chain, old.event('committed', 'migration', { ...commit, ledger: old.after })], old.options),
    { code: 'release_floor_commit_unverified' });
  assert.equal(old.add(old.event('committed', 'migration', { ...old.commit, ledger: old.after })).materialPolicySha256, initial);
});

test('an outdated environment frontier has its own actionable failure before migration installation', () => {
  assert.throws(() => preparePortableMigration({ sourceRoot: resolve('.'), sourceCommit: sha,
    profile: { format: 'freedom.migrations/legacy-v1', first: 1, last: 189, known_gaps: [22] },
    installationParent: '/unused', beforeLedger: [{ name: '001_initial.sql', sha256: '1'.repeat(64) }] }),
  { code: 'release_migration_frontier_mismatch' });
});

function failedReleaseHandoffFixture(source = { sourceSha: sha, sourceTree: tree }) {
  const original = { login: 'teddashh', id: OPERATORS.teddashh }, triggeredBy = { login: 'arumwu', id: OPERATORS.arumwu };
  const run = { id: 77, run_attempt: 1, workflow_id: 3, path: '.github/workflows/shared-release.yml',
    event: 'workflow_dispatch', repository: { id: REPOSITORY_ID }, head_repository: { id: REPOSITORY_ID },
    head_branch: 'main', head_sha: main, status: 'completed', conclusion: 'failure', actor: original,
    triggering_actor: triggeredBy, run_started_at: '2026-10-25T00:00:00Z', updated_at: '2026-10-25T00:10:00Z' };
  const jobs = ['admission', 'deploy'].map((name, i) => ({ name, run_id: 77, run_attempt: 1, head_sha: main,
    status: 'completed', conclusion: i ? 'failure' : 'success', steps: i ? [
      { name: 'Execute the installed environment operator', status: 'completed', conclusion: 'failure' },
      { name: 'Save public release receipt', status: 'completed', conclusion: 'success' }] : [] }));
  const artifact = { id: 78, name: 'release-result-77-1', expired: false, digest: 'sha256:' + '8'.repeat(64),
    workflow_run: { id: 77, repository_id: REPOSITORY_ID, head_repository_id: REPOSITORY_ID, head_branch: 'main', head_sha: main } };
  const receipt = { format: 'freedom.shared-release/v1', status: 'failed', mode: 'deploy', releaseKind: 'independent',
    providerOutcome: 'unknown_until_confirmed', repository: REPOSITORY, repositoryId: REPOSITORY_ID, controllerSha: main,
    target: 'staging-next', runId: 77, runAttempt: 1, ...source, original, triggeredBy,
    operatorImage: installation.image, configSha256: installation.configSha256, completedAt: '2026-10-25T00:09:59Z',
    operatorProgress: ['preflight', 'migration', 'deploy', 'health', 'handoff'].map((name, i) => ({ name,
      reportedStatus: i === 4 ? 'failed' : 'passed', ...(i === 4 ? { failureCode: 'release_lease_lost' } : {}) })) };
  const admission = { ...requestFromEnvironment({ ...environment(), RELEASE_MODE: 'handoff', RELEASE_RECOVER_RELEASE_RUN_ID: '77' }),
    ...source, mainShaObserved: main, admittedAt: new Date(0).toISOString(), original, triggeredBy };
  const state = { run, jobs, artifact, receipt }, calls = [];
  const fallback = fixtureApi(path => path.includes('/commits/') ? { sha: source.sourceSha, commit: { tree: { sha: source.sourceTree } } }
    : /\/actions\/runs\/(11|22)$/.test(path) ? { id: path.endsWith('/11') ? 11 : 22, workflow_id: path.endsWith('/11') ? 1 : 2,
      path: `.github/workflows/${path.endsWith('/11') ? 'verify' : 'codeql'}.yml`, head_sha: source.sourceSha, head_branch: 'main',
      event: 'push', repository: { id: REPOSITORY_ID }, head_repository: { id: REPOSITORY_ID }, run_attempt: 2,
      status: 'completed', conclusion: 'success' } : undefined);
  const api = async (path, options) => {
    calls.push({ path, method: options?.method ?? 'GET' }); assert.equal(options?.method ?? 'GET', 'GET');
    if (path.endsWith('/workflows/shared-release.yml')) return { id: 3, path: run.path, state: 'active' };
    if (path.endsWith('/runs/77')) return structuredClone(state.run);
    if (path.includes('/runs/77/attempts/')) return { total_count: state.jobs.length, jobs: structuredClone(state.jobs) };
    if (path.includes('/runs/77/artifacts?')) return { total_count: 1, artifacts: [structuredClone(state.artifact)] };
    return fallback(path);
  };
  api.readArtifact = async () => structuredClone(state.receipt);
  return { admission, state, api, calls };
}

function healthFailureProgress() {
  return ['preflight', 'migration', 'deploy', 'health'].map((name, i) => ({ name,
    reportedStatus: i === 3 ? 'failed' : 'passed',
    ...(i === 3 ? { failureCode: 'release_lease_lost', leaseLoss: lossFixture() } : {}) }));
}

test('hosted health recovery requires exact terminal lease-loss progress and authenticated original bindings', async () => {
  const f = failedReleaseHandoffFixture(); f.state.receipt.operatorProgress = healthFailureProgress();
  const proof = await requireFailedReleaseHandoff(f.api, f.admission, installation);
  assert.equal(proof.format, 'freedom.verified-failed-release-health/v1');
  assert.equal(proof.failureBoundary, 'health_lease_lost'); assert.deepEqual(proof.leaseLoss, lossFixture());
  assert.equal(proof.receiptSha256, hash(JSON.stringify(f.state.receipt)));
  for (const mutate of [p => { p[3].failureCode = 'release_smoke_not_passed'; }, p => { delete p[3].leaseLoss; },
    p => { p[3].leaseLoss.cause = 'PRIVATE'; }, p => { p[3].leaseLoss.heldMs = -1; },
    p => { p[2].reportedStatus = 'failed'; }, p => { p[3].reportedStatus = 'passed'; },
    p => { p[2].name = 'migration'; }, p => { p.pop(); }, p => { p.push({ name: 'handoff', reportedStatus: 'running' }); }]) {
    const bad = failedReleaseHandoffFixture(); bad.state.receipt.operatorProgress = healthFailureProgress();
    mutate(bad.state.receipt.operatorProgress);
    await assert.rejects(requireFailedReleaseHandoff(bad.api, bad.admission, installation), /release_handoff_recovery_boundary_invalid/);
  }
  for (const mutate of [s => { s.receipt.sourceSha = main; }, s => { s.receipt.sourceTree = main; },
    s => { s.receipt.configSha256 = '9'.repeat(64); }, s => { s.run.run_attempt++; },
    s => { s.run.status = 'in_progress'; }, s => { s.artifact.expired = true; }]) {
    const bad = failedReleaseHandoffFixture(); bad.state.receipt.operatorProgress = healthFailureProgress(); mutate(bad.state);
    await assert.rejects(requireFailedReleaseHandoff(bad.api, bad.admission, installation));
  }
});

test('handoff input is explicit, four-operator admitted and separate from deploy/backup recovery', async () => {
  for (const [login, id] of Object.entries(OPERATORS)) {
    const input = requestFromEnvironment({ ...environment(), RELEASE_MODE: 'handoff', RELEASE_RECOVER_RELEASE_RUN_ID: '77',
      GITHUB_ACTOR: login, GITHUB_ACTOR_ID: String(id) });
    assert.equal((await admitRelease(input, fixtureApi())).original.login, login);
    assert.equal(input.recoverReleaseRunId, 77);
  }
  for (const id of ['', '100', '0', '-1', '77\n', '1e2']) assert.throws(() => requestFromEnvironment({ ...environment(),
    RELEASE_MODE: 'handoff', RELEASE_RECOVER_RELEASE_RUN_ID: id }));
  for (const mode of ['plan', 'check', 'deploy']) assert.throws(() => requestFromEnvironment({ ...environment(),
    RELEASE_MODE: mode, RELEASE_RECOVER_RELEASE_RUN_ID: '77' }));
  assert.throws(() => requestFromEnvironment({ ...environment(), RELEASE_MODE: 'handoff',
    RELEASE_RECOVER_RELEASE_RUN_ID: '77', RELEASE_RECOVER_BACKUP_RUN_ID: '76' }));
});

test('handoff authenticates terminal failed release and exact artifact while allowing a repaired operator image', async () => {
  const f = failedReleaseHandoffFixture();
  const proof = await requireFailedReleaseHandoff(f.api, f.admission, { ...installation,
    image: `ghcr.io/freetwai/freedom-release-operator@sha256:${'9'.repeat(64)}` });
  assert.equal(proof.operatorImage, installation.image); assert.equal(proof.runId, 77);
  assert.equal(proof.receiptSha256, hash(JSON.stringify(f.state.receipt)));
  assert.equal(proof.cleanupVerified, undefined);
  for (const mutate of [s => { s.run.status = 'in_progress'; }, s => { s.run.conclusion = 'success'; },
    s => { s.run.head_repository.id = 2; }, s => { s.run.actor.id++; }, s => { s.run.triggering_actor.id++; },
    s => { s.run.run_attempt++; }, s => { s.jobs[0].run_attempt++; }, s => { s.jobs[1].steps[0].conclusion = 'success'; },
    s => { s.jobs[1].steps[1].conclusion = 'failure'; }, s => { s.artifact.workflow_run.id++; },
    s => { s.artifact.expired = true; }, s => { s.artifact.digest = 'invalid'; }, s => { s.receipt.original.id++; },
    s => { s.receipt.target = 'next'; }, s => { s.receipt.sourceSha = main; }, s => { s.receipt.sourceTree = main; },
    s => { s.receipt.configSha256 = '9'.repeat(64); }, s => { s.receipt.completedAt = '2026-10-26T00:00:00Z'; },
    s => { s.receipt.mode = 'handoff'; }, s => { s.receipt.operatorProgress[3].reportedStatus = 'failed'; },
    s => { s.receipt.operatorProgress.pop(); }, s => { s.receipt.operatorProgress[4].failureCode = 'release_private_detail'; }]) {
    const bad = failedReleaseHandoffFixture(); mutate(bad.state);
    await assert.rejects(requireFailedReleaseHandoff(bad.api, bad.admission, installation));
  }
  const changed = failedReleaseHandoffFixture(); changed.api.readArtifact = async () => {
    changed.state.run.run_attempt++; return structuredClone(changed.state.receipt);
  };
  await assert.rejects(requireFailedReleaseHandoff(changed.api, changed.admission, installation));
});

test('handoff can authenticate either failed automatic environment without redoing deployment', async () => {
  for (const target of ['staging-next', 'next']) {
    const f = failedReleaseHandoffFixture();
    f.state.run.event = 'workflow_run';
    f.admission.target = target; f.state.receipt.target = target;
    f.state.receipt.automatic = { triggerRunId: 11, triggerRunAttempt: 2 };
    f.state.artifact.name += '-' + target;
    f.state.jobs.push({ ...structuredClone(f.state.jobs[1]), name: 'production',
      conclusion: target === 'next' ? 'failure' : 'skipped' });
    if (target === 'next') {
      f.state.jobs[1].conclusion = 'success'; f.state.jobs[1].steps[0].conclusion = 'success';
    }
    assert.equal((await requireFailedReleaseHandoff(f.api, f.admission, installation)).target, target);
    f.state.jobs[2].run_attempt++;
    await assert.rejects(requireFailedReleaseHandoff(f.api, f.admission, installation));
  }
  const manual = failedReleaseHandoffFixture();
  manual.state.jobs.push({ ...manual.state.jobs[0], name: 'production', conclusion: 'skipped' });
  assert.equal((await requireFailedReleaseHandoff(manual.api, manual.admission, installation)).runId, 77);
});

async function pendingHandoffFixture(t, stop = 'health', descendant = false, healthFailure = false) {
  const f = await adoptionFixture(t);
  if (descendant) await writeFile(join(f.sourceRoot, 'app.txt'), 'next application, unchanged migrations');
  const candidate = descendant ? f.commit() : f.current, hosted = failedReleaseHandoffFixture(candidate);
  if (healthFailure) hosted.state.receipt.operatorProgress = healthFailureProgress();
  const evidence = await requireFailedReleaseHandoff(hosted.api, hosted.admission, installation);
  const chain = [{ sha256: hash(JSON.stringify(f.seed)), record: { data: structuredClone(f.seed) } }];
  let appends = 0;
  const reopenFloor = () => openReleaseFloor({ sourceRoot: f.sourceRoot, intentDirectory: f.sourceRoot, store: {
    target: 'staging-next', load: async () => structuredClone(chain), readAuthority: async () => structuredClone(f.legacy),
    append: async ({ data }) => { appends++; const row = { sha256: hash(JSON.stringify(data)), record: { data } }; chain.push(row); return row; },
  } });
  const floor = await reopenFloor();
  const originalRequest = { ...hosted.admission, mode: 'deploy', runId: 77, runAttempt: 1,
    operatorImage: installation.image, configSha256: installation.configSha256 };
  await floor.beginIndependent(originalRequest, { ...candidate, schemaLedger: f.seed.state.schemaLedger });
  if (stop !== 'begin') {
    await floor.passed('migration', { outcome: 'unchanged', readOnly: true, ledgerVerified: true, runtimeGrantsVerified: true,
      ledgerSha256: migrationLedgerDigest(f.seed.state.schemaLedger) });
    await floor.intent('deploy', 'publish', { sourceSha: candidate.sourceSha, previousSourceSha: f.current.sourceSha,
      previousVersion: '11111111-1111-4111-8111-111111111111', configSha256: '8'.repeat(64), automaticRetry: false });
    await floor.passed('deploy', { sourceSha: candidate.sourceSha, providerConfirmed: true, versionId: '11111111-1111-4111-8111-111111111111' });
    if (stop === 'health') await floor.passed('health', { sourceSha: candidate.sourceSha, statusCode: 200, schemaVerified: true, smokePassed: true });
  }
  appends = 0;
  const rows = { identity: [{ database: 'fixture', role: 'fixture_migrator', session_role: 'fixture_migrator' }],
    policies: structuredClone(f.legacy.retained172.materialPolicy.policies), gc: [{ policies: 1, enabled: false, domain_enabled: false, fences: 0 }],
    sessions: [{ remaining: 0 }], ledger: structuredClone(f.seed.state.schemaLedger) }, queries = [];
  let released = 0, leaseLost = false;
  const q = { async query(sql) {
    queries.push(sql); assert(/^(BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY|SELECT|ROLLBACK)/.test(sql));
    if (sql.includes('current_database() database')) return { rows: rows.identity };
    if (sql.includes('domain_media_storage_policy')) return { rows: rows.policies };
    if (sql.includes('asset_maintenance_policy')) return { rows: rows.gc };
    if (sql.includes('pg_stat_activity')) return { rows: rows.sessions };
    if (sql.includes('schema_migrations')) return { rows: rows.ledger };
    if (sql.includes("current_setting('server_version_num')")) return { rows: [{ major: 18 }] };
    return { rows: [] };
  }, release() { released++; } };
  const worker = { sourceSha: candidate.sourceSha, bindingsSha256: f.seed.state.bindingsSha256,
    versionId: '11111111-1111-4111-8111-111111111111' };
  const args = { floor, pool: { connect: async () => q }, deployer: { inspect: async () => worker },
    lease: { pid: 999, assertHeld() { if (leaseLost) throw Object.assign(Error('release_lease_lost'), { code: 'release_lease_lost' }); } },
    request: { ...hosted.admission, operatorImage: installation.image, configSha256: installation.configSha256, handoffRecoveryEvidence: evidence },
    database: 'fixture', role: 'fixture_migrator' };
  return { ...f, candidate, floor, reopenFloor, args, evidence, chain, rows, queries, worker, appends: () => appends, released: () => released,
    loseLease: () => { leaseLost = true; } };
}

test('handoff reads retained ledger/policy/Worker and appends exactly once; replay is read-only after settlement', async t => {
  const f = await pendingHandoffFixture(t), before = f.floor.state();
  const observed = await inspectReleaseHandoff(f.args); assert.equal(observed.alreadySettled, false); assert.equal(f.appends(), 0);
  assert.equal(f.released(), 1); assert(f.queries.includes('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY'));
  await assert.rejects(completeReleaseHandoff({ ...f.args, observed }), /release_handoff_recovery_binding_invalid/);
  const result = await completeReleaseHandoff({ ...f.args, observed: { ...observed, healthVerified: true } });
  assert.equal(result.pendingCleared, true); assert.equal(f.appends(), 1);
  assert.deepEqual(f.floor.state(), { ...before, pending: null });
  const record = f.chain.at(-1).record.data;
  assert.equal(record.runId, 77); assert.equal(record.proof.reconciliation.settledBy.runId, f.args.request.runId);
  assert.equal(record.proof.reconciliation.originalWorkflowFailureRetained, true);
  const repeated = await inspectReleaseHandoff(f.args);
  assert.equal(repeated.alreadySettled, true);
  assert.equal((await completeReleaseHandoff({ ...f.args, observed: { ...repeated, healthVerified: true } })).alreadySettled, true);
  assert.equal(f.appends(), 1);
});

test('hosted health recovery completes only missing health and handoff, then reads settled state without another append', async t => {
  for (const stop of ['deploy', 'health']) {
    const f = await pendingHandoffFixture(t, stop, true, true);
    const observed = await inspectReleaseHandoff(f.args);
    assert.equal(observed.healthPending, stop === 'deploy'); assert.equal(f.appends(), 0);
    const healthProof = { sourceSha: f.candidate.sourceSha, statusCode: 200, schemaVerified: true, smokePassed: true };
    if (stop === 'deploy') {
      await assert.rejects(completeReleaseHandoff({ ...f.args, observed: { ...observed, healthVerified: true } }),
        /release_floor_health_unverified/);
      assert.equal(f.appends(), 0);
    }
    await completeReleaseHandoff({ ...f.args, observed: { ...observed, healthVerified: true, healthProof } });
    assert.equal(f.appends(), stop === 'deploy' ? 2 : 1);
    assert.equal(f.floor.state().pending, null); assert.equal(f.floor.state().sourceSha, f.candidate.sourceSha);
    assert.equal(f.chain.at(-1).record.data.proof.reconciliation.originalWorkflowFailureRetained, true);
    f.args.floor = await f.reopenFloor();
    const repeated = await inspectReleaseHandoff(f.args); assert.equal(repeated.alreadySettled, true);
    await completeReleaseHandoff({ ...f.args, observed: { ...repeated, healthVerified: true, healthProof } });
    assert.equal(f.appends(), stop === 'deploy' ? 2 : 1);
    assert(f.queries.every(sql => /^(BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY|SELECT|ROLLBACK)/.test(sql)));
  }
});

test('health recovery refuses unknown publish, another Worker version, identity drift and unsafe live state', async t => {
  for (const mutate of [
    f => { f.chain.pop(); }, // publish intent without provider-confirmed deploy
    f => { f.worker.versionId = '22222222-2222-4222-8222-222222222222'; },
    f => { f.worker.sourceSha = f.current.sourceSha; }, f => { f.worker.bindingsSha256 = '9'.repeat(64); },
    f => { f.rows.ledger[0].sha256 = '9'.repeat(64); }, f => { f.rows.policies[0].revision = 'changed'; },
    f => { f.rows.gc[0].enabled = true; }, f => { f.rows.gc[0].domain_enabled = true; },
    f => { f.rows.gc[0].fences = 1; }, f => { f.rows.sessions[0].remaining = 1; },
    f => { f.args.request.handoffRecoveryEvidence = { ...f.evidence, runAttempt: 2 }; },
    f => { f.args.request.handoffRecoveryEvidence = { ...f.evidence, operatorImage: installation.image.replace(/.$/, '9') }; },
    f => { f.args.request.handoffRecoveryEvidence = { ...f.evidence, failureBoundary: 'arbitrary' }; },
    f => { f.args.request.handoffRecoveryEvidence = { ...f.evidence, format: 'freedom.verified-failed-release-handoff/v1' }; },
    f => { f.args.request.handoffRecoveryEvidence = { ...f.evidence, failureBoundary: undefined }; },
  ]) {
    const f = await pendingHandoffFixture(t, 'deploy', true, true); mutate(f);
    f.args.floor = await f.reopenFloor();
    await assert.rejects(inspectReleaseHandoff(f.args)); assert.equal(f.appends(), 0);
  }
  const f = await pendingHandoffFixture(t, 'deploy', true, true);
  const observed = await inspectReleaseHandoff(f.args);
  for (const patch of [{ sourceSha: f.current.sourceSha }, { schemaVerified: false }, { smokePassed: false }, { statusCode: 503 }]) {
    await assert.rejects(completeReleaseHandoff({ ...f.args, observed: { ...observed, healthVerified: true,
      healthProof: { sourceSha: f.candidate.sourceSha, statusCode: 200, schemaVerified: true, smokePassed: true, ...patch } } }));
    assert.equal(f.appends(), 0);
  }
});

test('handoff settles a deployed Git descendant with unchanged ledger and replays without another append', async t => {
  const f = await pendingHandoffFixture(t, 'health', true);
  assert.notEqual(f.candidate.sourceSha, f.current.sourceSha);
  assert.notEqual(f.candidate.sourceTree, f.current.sourceTree);
  assert.equal(fixtureGit(f.sourceRoot, ['rev-parse', f.candidate.sourceSha + '^']), f.current.sourceSha);
  assert.equal(fixtureGit(f.sourceRoot, ['rev-parse', f.candidate.sourceSha + ':migrations']),
    fixtureGit(f.sourceRoot, ['rev-parse', f.current.sourceSha + ':migrations']));
  f.args.floor = await f.reopenFloor();
  const before = f.args.floor.state();
  assert.equal(before.sourceSha, f.current.sourceSha); assert.equal(before.sourceTree, f.current.sourceTree);
  assert.equal(before.deployedSourceSha, f.candidate.sourceSha); assert.equal(before.pending.stage, 3);
  assert.deepEqual(before.schemaLedger, before.pending.candidate.schemaLedger);
  assert.equal(before.pending.committed, undefined);
  const observed = await inspectReleaseHandoff(f.args);
  assert.equal(observed.alreadySettled, false); assert.equal(f.appends(), 0);
  await completeReleaseHandoff({ ...f.args, observed: { ...observed, healthVerified: true } });
  assert.equal(f.appends(), 1);
  assert.deepEqual(f.args.floor.state(), { ...before, ...f.candidate, pending: null });
  f.args.floor = await f.reopenFloor();
  const repeated = await inspectReleaseHandoff(f.args);
  assert.equal(repeated.alreadySettled, true);
  await completeReleaseHandoff({ ...f.args, observed: { ...repeated, healthVerified: true } });
  assert.equal(f.appends(), 1);
});

test('descendant handoff rejects predecessor Worker and mismatched original identities before and after replay', async t => {
  const f = await pendingHandoffFixture(t, 'health', true);
  f.worker.sourceSha = f.current.sourceSha;
  await assert.rejects(inspectReleaseHandoff(f.args), /release_handoff_recovery_state_changed/);
  assert.equal(f.appends(), 0); f.worker.sourceSha = f.candidate.sourceSha;
  for (const settled of [false, true]) {
    f.args.floor = await f.reopenFloor();
    for (const patch of [{ runId: 78 }, { runAttempt: 2 }, { sourceSha: f.current.sourceSha },
      { sourceTree: f.current.sourceTree }, { target: 'next' }, { controllerSha: sha },
      { operatorImage: `ghcr.io/freetwai/freedom-release-operator@sha256:${'9'.repeat(64)}` },
      { configSha256: '9'.repeat(64) }]) {
      assert.throws(() => f.args.floor.handoffRecoveryState({ ...f.evidence, ...patch }),
        /release_floor_(request_invalid|stage_mismatch)/);
      assert.equal(f.appends(), settled ? 1 : 0);
    }
    // Even matching caller/evidence identities cannot authorize the predecessor.
    const stale = { ...f.args.request, ...f.current, handoffRecoveryEvidence: { ...f.evidence, ...f.current } };
    await assert.rejects(inspectReleaseHandoff({ ...f.args, request: stale }), /release_floor_request_invalid/);
    if (!settled) {
      const observed = await inspectReleaseHandoff(f.args);
      await completeReleaseHandoff({ ...f.args, observed: { ...observed, healthVerified: true } });
    }
  }
  assert.equal(f.appends(), 1);
});

test('descendant handoff replay rejects altered candidate identity and an original receipt after newer release work', async t => {
  for (const key of ['sourceSha', 'sourceTree']) {
    const f = await pendingHandoffFixture(t, 'health', true);
    f.chain.find(row => row.record.data.kind === 'release-begin-v2').record.data.candidate[key] = f.current[key];
    await assert.rejects(f.reopenFloor(), /release_floor_candidate_invalid/); assert.equal(f.appends(), 0);
  }
  const f = await pendingHandoffFixture(t, 'health', true), pending = f.floor.state().pending;
  await f.floor.passed('handoff', { cleanupVerified: true, migrationVerified: true });
  await f.floor.beginIndependent({ ...pending.request, runId: 78 }, pending.candidate);
  await assert.rejects(inspectReleaseHandoff(f.args), /release_floor_stage_mismatch/);
  await f.floor.passed('migration', { outcome: 'unchanged', readOnly: true, ledgerVerified: true, runtimeGrantsVerified: true,
    ledgerSha256: migrationLedgerDigest(f.seed.state.schemaLedger) });
  await f.floor.intent('deploy', 'publish', { sourceSha: f.candidate.sourceSha, previousSourceSha: f.candidate.sourceSha,
    previousVersion: '11111111-1111-4111-8111-111111111111', configSha256: '8'.repeat(64), automaticRetry: false });
  await f.floor.passed('deploy', { sourceSha: f.candidate.sourceSha, providerConfirmed: true,
    versionId: '11111111-1111-4111-8111-111111111111' });
  await f.floor.passed('health', { sourceSha: f.candidate.sourceSha, statusCode: 200, schemaVerified: true, smokePassed: true });
  await assert.rejects(inspectReleaseHandoff(f.args), /release_floor_request_invalid/);
  await f.floor.passed('handoff', { cleanupVerified: true, migrationVerified: true });
  f.args.floor = await f.reopenFloor();
  const appends = f.appends();
  await assert.rejects(inspectReleaseHandoff(f.args), /release_floor_stage_mismatch/);
  assert.equal(f.appends(), appends);
});

test('handoff rejects earlier phases, changed original bindings, newer work, DB/Worker drift and lost lease before append', async t => {
  for (const stop of ['begin', 'deploy']) {
    const f = await pendingHandoffFixture(t, stop);
    await assert.rejects(inspectReleaseHandoff(f.args), /release_floor_stage_mismatch/); assert.equal(f.appends(), 0);
  }
  for (const mutate of [f => { f.rows.identity[0].role = 'wrong'; }, f => { f.rows.ledger[0].sha256 = '8'.repeat(64); },
    f => { f.rows.policies[0].revision = 'changed'; }, f => { f.rows.gc[0].enabled = true; },
    f => { f.rows.gc[0].fences = 1; }, f => { f.rows.sessions[0].remaining = 1; },
    f => { f.worker.sourceSha = main; }, f => { f.worker.bindingsSha256 = '9'.repeat(64); }, f => f.loseLease(),
    f => { f.args.request.handoffRecoveryEvidence.operatorImage = `ghcr.io/freetwai/freedom-release-operator@sha256:${'9'.repeat(64)}`; }]) {
    const f = await pendingHandoffFixture(t);
    f.args.request.handoffRecoveryEvidence = { ...f.evidence }; mutate(f);
    await assert.rejects(inspectReleaseHandoff(f.args)); assert.equal(f.appends(), 0);
  }
  const changed = await pendingHandoffFixture(t), observed = await inspectReleaseHandoff(changed.args);
  changed.loseLease(); await assert.rejects(completeReleaseHandoff({ ...changed.args, observed: { ...observed, healthVerified: true } }));
  assert.equal(changed.appends(), 0);
  const newer = await pendingHandoffFixture(t);
  await newer.floor.passed('handoff', { cleanupVerified: true, migrationVerified: true });
  await newer.floor.beginBackup({ ...newer.args.request, mode: 'backup', runId: 101 });
  await assert.rejects(inspectReleaseHandoff(newer.args), /release_floor_stage_mismatch/);
  const drift = await pendingHandoffFixture(t), checked = await inspectReleaseHandoff(drift.args);
  drift.chain.push({ sha256: '9'.repeat(64), record: {} });
  await assert.rejects(completeReleaseHandoff({ ...drift.args, observed: { ...checked, healthVerified: true } }), /release_floor_external_state_changed/);
  assert.equal(drift.appends(), 0);
});

function handoffResult() {
  const f = failedReleaseHandoffFixture(), value = resultFixture(f.admission);
  value.phases = [value.phases[0], { ...value.phases[6], name: 'handoff', reconciledRunId: 77,
    reconciledRunAttempt: 1, alreadySettled: false, pendingCleared: true, originalFailureRetained: true }];
  Object.assign(value.phases[0], { ledgerVerified: true, policyVerified: true, workerVerified: true,
    healthVerified: true, cleanupVerified: true });
  return { ...f, value };
}

test('handoff operator receipt needs all readback, cleanup and original-failure proofs and exposes no private details', () => {
  const f = handoffResult(); f.value.phases[0].private = 'never publish';
  const result = validateOperatorResult(f.value, f.admission, installation, 'e'.repeat(64));
  assert.deepEqual(result.map(p => p.name), ['preflight', 'handoff']);
  assert.equal(result[1].reconciledRunId, 77); assert(!JSON.stringify(result).includes('never publish'));
  for (const [i, patch] of [[0, { ledgerVerified: false }], [0, { policyVerified: false }], [0, { workerVerified: false }],
    [0, { healthVerified: false }], [1, { reconciledRunId: 78 }], [1, { alreadySettled: undefined }],
    [1, { pendingCleared: false }], [1, { leaseReleased: false }], [1, { originalFailureRetained: false }]]) {
    const bad = structuredClone(f.value); Object.assign(bad.phases[i], patch);
    assert.throws(() => validateOperatorResult(bad, f.admission, installation, 'e'.repeat(64)));
  }
});

test('hosted handoff binds original evidence without backup credentials and controller makes no Deployment writes', async t => {
  const previousExitCode = process.exitCode;
  try {
    const source = await adoptionFixture(t), f = failedReleaseHandoffFixture(source.current);
    const root = await diskFixture(t, 'fp-handoff-controller-'), runner = join(root, 'runner'); await mkdir(runner);
    let executed = 0;
    await releaseMain({ ...environment(), RELEASE_MODE: 'handoff', RELEASE_RECOVER_RELEASE_RUN_ID: '77',
      RELEASE_COMMAND: 'execute', RELEASE_SHA: source.current.sourceSha, RELEASE_ENABLED: 'true',
      RELEASE_CONFIG_JSON: config, RELEASE_CONFIG_SHA256: installation.configSha256, RELEASE_OPERATOR_IMAGE: installation.image,
      RELEASE_SOURCE_DIRECTORY: source.sourceRoot, RUNNER_TEMP: runner, PUBLIC_RECEIPT_DIRECTORY: join(root, 'public'),
      PATH: process.env.PATH }, { api: f.api, async executeOperator({ admission, handoffRecoveryEvidence, credentials, onProgress }) {
      executed++; assert.equal(admission.legacyPredecessor, undefined); assert.equal(handoffRecoveryEvidence.runId, 77);
      assert.equal(credentials.backupDatabaseUrl, undefined);
      await onProgress([{ name: 'preflight', reportedStatus: 'passed' }]);
      return validateOperatorResult(handoffResult().value, handoffResult().admission, installation, 'e'.repeat(64));
    } });
    assert.equal(process.exitCode, previousExitCode); assert.equal(executed, 1);
    const receipt = JSON.parse(await readFile(join(root, 'public/receipt.json')));
    assert.equal(receipt.status, 'reconciled'); assert.equal(receipt.providerOutcome, 'handoff_reconciled');
    assert.equal(receipt.deploymentId, undefined); assert.equal(receipt.handoffReconciliation.runId, 77);
    assert(f.calls.every(call => call.method === 'GET'));
    assert(!f.calls.some(call => /deployments|shared-backup/.test(call.path)));
    const image = await operatorFixture(t), result = handoffResult();
    image.options.admission = result.admission; image.options.handoffRecoveryEvidence = await requireFailedReleaseHandoff(result.api, result.admission, installation);
    delete image.options.credentials.backupDatabaseUrl;
    const oldRun = image.options.run;
    image.options.run = async (cmd, args, ...rest) => {
      if (args[0] !== 'run') return oldRun(cmd, args, ...rest);
      const input = await readFile(join(image.temporaryRoot, 'input/request.json'), 'utf8'), request = JSON.parse(input);
      assert.deepEqual(request.requiredPhases, ['preflight', 'handoff']);
      assert.equal(request.handoffRecoveryEvidence.runId, 77);
      await writeFile(join(image.temporaryRoot, 'output/result.json'), JSON.stringify({ ...result.value, requestSha256: hash(input) }));
    };
    assert.equal((await runOperator(image.options)).length, 2);
  } finally { process.exitCode = previousExitCode; }
});

// A confirmed COMMIT whose run lost its lease before deploy. Recovery only reads
// back and abandons that run; a fresh entry of the same source then deploys.
function failedReleaseMigrationFixture(source = { sourceSha: sha, sourceTree: tree }) {
  const f = failedReleaseHandoffFixture(source);
  f.state.receipt.operatorProgress = [{ name: 'preflight', reportedStatus: 'passed', flagChanges: [] },
    { name: 'migration', reportedStatus: 'failed', failureCode: 'release_lease_lost',
      leaseLoss: { cause: 'heartbeat_timeout', heldMs: 290007, sinceHeartbeatMs: 49890, heartbeats: 12 } }];
  f.admission = { ...requestFromEnvironment({ ...environment(), RELEASE_MODE: 'deploy', RELEASE_RECOVER_MIGRATION_RUN_ID: '77' }),
    ...source, mainShaObserved: main, admittedAt: new Date(0).toISOString(),
    original: f.admission.original, triggeredBy: f.admission.triggeredBy };
  return f;
}
function migrationRecoveryResult() {
  const f = codeResult(); f.admission.recoverMigrationRunId = 77;
  f.value.phases[0].migrationRecovery = { previousRunId: 77, previousRunAttempt: 1, status: 'abandoned_after_readback' };
  return f;
}

test('migration recovery input is deploy-only and never combined with backup, handoff or automatic admission', () => {
  const deploy = { ...environment(), RELEASE_MODE: 'deploy' }, invalid = { code: 'release_migration_recovery_request_invalid' };
  assert.equal(requestFromEnvironment({ ...deploy, RELEASE_RECOVER_MIGRATION_RUN_ID: '77' }).recoverMigrationRunId, 77);
  assert.equal(Object.hasOwn(requestFromEnvironment({ ...deploy, RELEASE_RECOVER_MIGRATION_RUN_ID: '' }), 'recoverMigrationRunId'), false);
  for (const id of ['100', '0', '-1', '77\n', '1e2', '077', ' 77']) {
    assert.throws(() => requestFromEnvironment({ ...deploy, RELEASE_RECOVER_MIGRATION_RUN_ID: id }), invalid);
  }
  for (const mode of ['plan', 'check']) {
    assert.throws(() => requestFromEnvironment({ ...environment(), RELEASE_MODE: mode, RELEASE_RECOVER_MIGRATION_RUN_ID: '77' }), invalid);
  }
  assert.throws(() => requestFromEnvironment({ ...environment(), RELEASE_MODE: 'handoff',
    RELEASE_RECOVER_RELEASE_RUN_ID: '76', RELEASE_RECOVER_MIGRATION_RUN_ID: '77' }), invalid);
  assert.throws(() => requestFromEnvironment({ ...deploy, RELEASE_RECOVER_BACKUP_RUN_ID: '76', RELEASE_RECOVER_MIGRATION_RUN_ID: '77' }), invalid);
  assert.throws(() => requestFromEnvironment({ ...deploy, GITHUB_EVENT_NAME: 'workflow_run', RELEASE_TRIGGER_RUN_ID: '11',
    RELEASE_TRIGGER_RUN_ATTEMPT: '2', RELEASE_RECOVER_MIGRATION_RUN_ID: '77' }), { code: 'release_automatic_request_invalid' });
});

test('migration recovery authenticates only a terminal run that lost its lease during migration', async () => {
  for (const target of ['staging-next', 'next']) {
    const f = failedReleaseMigrationFixture(); f.admission.target = target; f.state.receipt.target = target;
    const proof = await requireFailedReleaseMigration(f.api, f.admission, { ...installation,
      image: `ghcr.io/freetwai/freedom-release-operator@sha256:${'9'.repeat(64)}` });
    assert.equal(proof.format, 'freedom.verified-failed-release-migration/v1'); assert.equal(proof.runId, 77);
    assert.equal(proof.target, target); assert.equal(proof.operatorImage, installation.image); assert(Object.isFrozen(proof));
    assert.equal(proof.receiptSha256, hash(JSON.stringify(f.state.receipt)));
    assert(f.calls.every(call => call.method === 'GET'));
  }
  const automatic = failedReleaseMigrationFixture();
  automatic.state.run.event = 'workflow_run'; automatic.admission.target = 'next'; automatic.state.receipt.target = 'next';
  automatic.state.receipt.automatic = { triggerRunId: 11, triggerRunAttempt: 2 }; automatic.state.artifact.name += '-next';
  automatic.state.jobs.push({ ...structuredClone(automatic.state.jobs[1]), name: 'production', conclusion: 'failure' });
  automatic.state.jobs[1].conclusion = 'success'; automatic.state.jobs[1].steps[0].conclusion = 'success';
  assert.equal((await requireFailedReleaseMigration(automatic.api, automatic.admission, installation)).target, 'next');
  const boundary = { code: 'release_migration_recovery_boundary_invalid' };
  for (const mutate of [p => { p[1].failureCode = 'release_migration_commit_unconfirmed'; }, p => { delete p[1].leaseLoss; },
    p => { p[1].leaseLoss.cause = 'private'; }, p => { p[1].leaseLoss.sinceHeartbeatMs = p[1].leaseLoss.heldMs + 1; },
    p => { p[0].reportedStatus = 'failed'; }, p => { p[1].reportedStatus = 'passed'; }, p => { p[1].name = 'deploy'; },
    p => { p.push({ name: 'deploy', reportedStatus: 'failed', failureCode: 'release_lease_lost' }); }, p => { p.shift(); }]) {
    const bad = failedReleaseMigrationFixture(); mutate(bad.state.receipt.operatorProgress);
    await assert.rejects(requireFailedReleaseMigration(bad.api, bad.admission, installation), boundary);
  }
  // Handoff and migration boundaries never authorize each other.
  const handoff = failedReleaseHandoffFixture(), migration = failedReleaseMigrationFixture();
  await assert.rejects(requireFailedReleaseMigration(handoff.api, migration.admission, installation), boundary);
  await assert.rejects(requireFailedReleaseHandoff(migration.api, handoff.admission, installation),
    { code: 'release_handoff_recovery_boundary_invalid' });
  for (const mutate of [s => { s.run.conclusion = 'success'; }, s => { s.run.actor.id++; },
    s => { s.jobs[1].steps[0].conclusion = 'success'; }, s => { s.artifact.digest = 'invalid'; }, s => { s.receipt.mode = 'handoff'; },
    s => { s.receipt.providerOutcome = 'not_started'; }, s => { s.receipt.sourceSha = main; }, s => { s.receipt.target = 'next'; },
    s => { s.receipt.configSha256 = '9'.repeat(64); }, s => { s.receipt.completedAt = '2026-10-26T00:00:00Z'; }]) {
    const bad = failedReleaseMigrationFixture(); mutate(bad.state);
    await assert.rejects(requireFailedReleaseMigration(bad.api, bad.admission, installation),
      { code: 'release_migration_recovery_evidence_invalid' });
  }
  for (const patch of [{ mode: 'handoff' }, { releaseKind: undefined }, { recoverRunId: 76 }, { recoverMigrationRunId: 100 },
    { recoverMigrationRunId: undefined }]) {
    const bad = failedReleaseMigrationFixture();
    await assert.rejects(requireFailedReleaseMigration(bad.api, { ...bad.admission, ...patch }, installation),
      { code: 'release_migration_recovery_request_invalid' });
    assert.equal(bad.calls.length, 0);
  }
});

function abandonedReleaseFloor(stop = 'committed') {
  const f = floorFixture(), original = { ...f.request, target: 'next', releaseKind: 'independent' };
  const candidate = { sourceSha: sha, sourceTree: tree, schemaLedger: f.after };
  f.add(f.event('release-begin-v2', undefined, undefined, { request: original, candidate }));
  if (stop !== 'begin') f.add(f.event('intent', 'migration', f.commit, { operation: 'commit' }));
  if (stop !== 'begin' && stop !== 'intent') f.add(f.event('committed', 'migration', { ...f.commit, ledger: f.after }));
  if (stop === 'passed') f.add(f.event('passed', 'migration', { transactionId: '123', commitStatus: 'confirmed',
    ledgerVerified: true, runtimeGrantsVerified: true, ledgerSha256: migrationLedgerDigest(f.after) }));
  const recovery = { format: 'freedom.verified-failed-release-migration/v1', runId: 12, runAttempt: 1, sourceSha: sha,
    sourceTree: tree, target: 'next', controllerSha: main, operatorImage: installation.image, configSha256: installation.configSha256,
    artifactId: 78, artifactDigest: 'sha256:' + '8'.repeat(64), receiptSha256: '9'.repeat(64), completedAt: '2026-11-04T21:53:57.454Z' };
  const proof = { format: 'freedom.abandoned-committed-release/v1', recovery, settledBy: { runId: 13, runAttempt: 1,
    controllerSha: main, operatorImage: installation.image, configSha256: installation.configSha256 },
    transactionId: '123', migrationOutcome: 'committed_ledger_verified', sourceSha: sha, sourceTree: tree, workerSourceSha: main,
    bindingsSha256: '4'.repeat(64), ledgerSha256: migrationLedgerDigest(f.after), materialPolicySha256: '5'.repeat(64),
    readOnly: true, observedAt: '2026-11-04T22:30:00.000Z' };
  return { ...f, original, candidate, proof, abandon: (value = proof, extra = {}) => f.event('release-abandoned', 'migration', value, extra) };
}

test('abandoned committed release keeps the raised floor and admits only a fresh release of that source', () => {
  const f = abandonedReleaseFloor();
  let state = f.add(f.abandon());
  assert.equal(state.pending, null); assert.equal(state.sourceSha, sha); assert.equal(state.deployedSourceSha, main);
  assert.deepEqual(state.schemaLedger, f.after); assert.equal(state.schemaVersion, 2);
  assert.throws(() => replayReleaseFloor([...f.chain, f.abandon()], f.options), /release_floor_stage_mismatch/);
  const next = { ...f.original, runId: 13 }, run = (kind, stage, proof, extra) => f.event(kind, stage, proof, { runId: 13, ...extra });
  const any = { isAncestor: () => true }, descendant = 'e'.repeat(40);
  const evidence = { format: 'freedom.verified-legacy-deployment/v1', target: 'next', sourceSha: descendant, sourceTree: tree,
    deploymentId: 1, statusId: 2, admittedRunId: 14, admittedRunAttempt: 1, completedAt: '2026-11-04T22:40:00Z', verification: [{}, {}] };
  const adopted = f.event('legacy-source-adopted', undefined, { evidence, previousSourceSha: sha, bindingsSha256: '4'.repeat(64),
    ledgerSha256: migrationLedgerDigest(f.after), materialPolicySha256: '5'.repeat(64), readOnly: true, observedAt: '2026-11-04T22:41:00Z' });
  const backup = f.event('backup-begin', undefined, undefined, { request: { ...f.request, runId: 14 } });
  // Until this source is deployed: no backup, adoption, legacy release or other source, even with any ancestry.
  for (const [event, code] of [[backup, /release_floor_backup_source_changed/], [adopted, /release_floor_legacy_adoption_invalid/],
    [f.event('begin', undefined, undefined, { request: f.request, candidate: f.candidate }), /release_floor_unsettled/],
    [f.event('release-begin-v2', undefined, undefined, { request: { ...next, sourceSha: descendant },
      candidate: { ...f.candidate, sourceSha: descendant } }), /release_floor_unsettled/]]) {
    assert.throws(() => replayReleaseFloor([...f.chain, event], any), code);
  }
  f.add(f.event('release-begin-v2', undefined, undefined, { request: next, candidate: f.candidate }));
  assert.equal(replayReleaseFloor(f.chain, f.options).state.pending.previousSourceSha, main);
  // The original COMMIT is never repeated; only the read-only schema proof passes.
  assert.throws(() => replayReleaseFloor([...f.chain, run('intent', 'migration', f.commit, { operation: 'commit' })], f.options),
    /release_floor_commit_intent_invalid/);
  f.add(run('passed', 'migration', { outcome: 'unchanged', readOnly: true, ledgerVerified: true, runtimeGrantsVerified: true,
    ledgerSha256: migrationLedgerDigest(f.after) }));
  f.add(run('intent', 'deploy', { sourceSha: sha, previousSourceSha: main, previousVersion: f.id, configSha256: '3'.repeat(64),
    automaticRetry: false }, { operation: 'publish' }));
  assert.equal(f.add(run('passed', 'deploy', { sourceSha: sha, providerConfirmed: true, versionId: f.id })).deployedSourceSha, sha);
  f.add(run('passed', 'health', { sourceSha: sha, statusCode: 200, schemaVerified: true, smokePassed: true }));
  state = f.add(run('passed', 'handoff', { cleanupVerified: true, migrationVerified: true }));
  assert.equal(state.pending, null); assert.equal(state.deployedSourceSha, sha); assert.deepEqual(state.schemaLedger, f.after);
  for (const event of [backup, adopted]) assert.doesNotThrow(() => replayReleaseFloor([...f.chain, event], any));
});

test('committed release abandonment rejects proofs that differ from the retained COMMIT, Worker, floor or runs', () => {
  const f = abandonedReleaseFloor(), invalid = /release_floor_(release_recovery|request)_invalid/;
  assert.doesNotThrow(() => replayReleaseFloor([...f.chain, f.abandon()], f.options));
  for (const mutate of [p => { p.readOnly = false; }, p => { p.transactionId = '124'; },
    p => { p.migrationOutcome = 'aborted_ledger_verified'; }, p => { p.workerSourceSha = sha; },
    p => { p.ledgerSha256 = migrationLedgerDigest(f.before); }, p => { p.materialPolicySha256 = '6'.repeat(64); },
    p => { p.bindingsSha256 = '6'.repeat(64); }, p => { p.sourceSha = main; }, p => { p.sourceTree = main; },
    p => { p.format = 'freedom.abandoned-backup/v1'; }, p => { p.recovery.format = 'freedom.verified-failed-release-handoff/v1'; },
    p => { p.recovery.runId = 77; }, p => { p.recovery.runAttempt = 2; }, p => { p.recovery.target = 'staging-next'; },
    p => { p.recovery.sourceSha = main; }, p => { p.recovery.controllerSha = sha; },
    p => { p.recovery.operatorImage = `ghcr.io/freetwai/freedom-release-operator@sha256:${'9'.repeat(64)}`; },
    p => { p.recovery.configSha256 = '9'.repeat(64); }, p => { p.recovery.receiptSha256 = 'private'; },
    p => { p.recovery.artifactDigest = 'invalid'; }, p => { p.recovery.artifactId = 0; },
    p => { p.observedAt = '2026-11-04T21:00:00Z'; }, p => { p.observedAt = 'later'; }, p => { delete p.recovery; },
    p => { p.settledBy.runId = 12; }, p => { p.settledBy.configSha256 = '9'.repeat(64); },
    p => { p.settledBy.operatorImage = 'docker.io/other'; }, p => { delete p.settledBy; }]) {
    const proof = structuredClone(f.proof); mutate(proof);
    assert.throws(() => replayReleaseFloor([...f.chain, f.abandon(proof)], f.options), invalid);
  }
  assert.throws(() => replayReleaseFloor([...f.chain, f.abandon(f.proof, { runId: 13 })], f.options), /release_floor_stage_mismatch/);
  // Only a confirmed COMMIT with no later intent or passed stage, never a backup or seven-phase release.
  const stale = /release_floor_(release_recovery_invalid|stage_mismatch)/;
  for (const stop of ['begin', 'intent', 'passed']) {
    const g = abandonedReleaseFloor(stop);
    for (const stage of ['migration', 'deploy']) {
      assert.throws(() => replayReleaseFloor([...g.chain, g.event('release-abandoned', stage, g.proof)], g.options), stale);
    }
  }
  const legacy = floorFixture(); legacy.add(legacy.begin); legacy.runBackup('backup-before', main);
  legacy.add(legacy.event('intent', 'migration', legacy.commit, { operation: 'commit' }));
  legacy.add(legacy.event('committed', 'migration', { ...legacy.commit, ledger: legacy.after }));
  assert.throws(() => replayReleaseFloor([...legacy.chain, legacy.event('release-abandoned', 'migration', f.proof)], legacy.options), stale);
  const backup = floorFixture(); backup.add(backup.event('backup-begin', undefined, undefined, { request: { ...backup.request, sourceSha: main } }));
  for (const stage of ['backup', 'migration']) {
    assert.throws(() => replayReleaseFloor([...backup.chain, backup.event('release-abandoned', stage, f.proof)], backup.options), stale);
  }
});

test('release predecessor may trail the floor only for a release of the committed source', () => {
  const split = { sourceSha: sha, deployedSourceSha: main, bindingsSha256: '4'.repeat(64) };
  const worker = { sourceSha: main, bindingsSha256: '4'.repeat(64) };
  assertReleasePredecessor(worker, split, sha);
  assertReleasePredecessor(worker, { ...split, sourceSha: main }, 'e'.repeat(40));
  for (const [before, sourceSha] of [[worker, main], [worker, 'e'.repeat(40)], [worker, undefined],
    [{ ...worker, sourceSha: sha }, sha], [{ ...worker, bindingsSha256: '5'.repeat(64) }, sha]]) {
    assert.throws(() => assertReleasePredecessor(before, split, sourceSha), /release_entry_predecessor_changed/);
  }
});

async function committedReleaseFixture(t, stop = 'committed') {
  const f = await adoptionFixture(t), sql = 'CREATE TABLE next_fixture(id integer);\n';
  await writeFile(join(f.sourceRoot, 'migrations/190_next.sql'), sql);
  const candidate = f.commit(), ledger = [...f.seed.state.schemaLedger, { name: '190_next.sql', sha256: migrationDigest(sql) }];
  const hosted = failedReleaseMigrationFixture(candidate);
  const evidence = await requireFailedReleaseMigration(hosted.api, hosted.admission, installation);
  const chain = [{ sha256: hash(JSON.stringify(f.seed)), record: { data: structuredClone(f.seed) } }];
  let appends = 0, released = 0, inspections = 0, held = true;
  const reopenFloor = () => openReleaseFloor({ sourceRoot: f.sourceRoot, intentDirectory: f.sourceRoot, store: {
    target: 'staging-next', load: async () => structuredClone(chain), readAuthority: async () => structuredClone(f.legacy),
    append: async ({ data }) => { appends++; const row = { sha256: hash(JSON.stringify(data)), record: { data } }; chain.push(row); return row; },
  } });
  const floor = await reopenFloor(), original = { ...hosted.admission, runId: 77, runAttempt: 1,
    operatorImage: installation.image, configSha256: installation.configSha256 };
  delete original.recoverMigrationRunId;
  const attempt = { source: candidate.sourceSha, tree: candidate.sourceTree, database: 'fixture', transactionId: '1503143',
    beforeDigest: migrationLedgerDigest(f.seed.state.schemaLedger), afterDigest: migrationLedgerDigest(ledger), automaticRetry: false };
  if (stop !== 'none') await floor.beginIndependent(original, { ...candidate, schemaLedger: ledger });
  if (!['none', 'begin'].includes(stop)) await floor.intent('migration', 'commit', attempt);
  if (['committed', 'passed'].includes(stop)) await floor.committed({ ...attempt, schemaVersion: 190, ledger });
  if (stop === 'passed') await floor.passed('migration', { transactionId: attempt.transactionId, commitStatus: 'confirmed',
    ledgerVerified: true, runtimeGrantsVerified: true, ledgerSha256: attempt.afterDigest });
  appends = 0;
  const rows = { identity: { database: 'fixture', role: 'fixture_migrator', session_role: 'fixture_migrator', schema: 'public' },
    readback: {}, status: 'committed', ledger: structuredClone(ledger), policies: structuredClone(f.legacy.retained172.materialPolicy.policies),
    gc: { policies: 1, enabled: false, domain_enabled: false, fences: 0 }, sessions: { remaining: 0 }, onQuery() {} }, queries = [];
  const q = { async query(sql, params) {
    queries.push(sql); rows.onQuery(sql);
    assert.match(sql, /^(BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY|SET LOCAL statement_timeout|SELECT|ROLLBACK)/);
    if (sql.includes('current_database() database')) return { rows: [{ ...rows.identity, ...(sql.includes('current_schema()') ? {} : rows.readback) }] };
    if (sql.includes('pg_xact_status')) { assert.deepEqual(params, [attempt.transactionId]); return { rows: [{ status: rows.status }] }; }
    if (sql.includes('schema_migrations')) return { rows: structuredClone(rows.ledger) };
    if (sql.includes('domain_media_storage_policy')) return { rows: structuredClone(rows.policies) };
    if (sql.includes('asset_maintenance_policy')) return { rows: [{ ...rows.gc }] };
    if (sql.includes('pg_stat_activity')) {
      assert.deepEqual(params, [999, 'fixture_migrator', 'fixture_backup']); return { rows: [{ ...rows.sessions }] };
    }
    if (sql.includes("current_setting('server_version_num')")) return { rows: [{ major: 18 }] };
    return { rows: [] };
  }, release() { released++; } };
  const workers = [{ sourceSha: f.current.sourceSha, versionId: '11111111-1111-4111-8111-111111111111',
    bindingsSha256: f.seed.state.bindingsSha256 }], controller = new AbortController();
  const args = { floor, pool: { connect: async () => q }, database: 'fixture', role: 'fixture_migrator',
    deployer: { inspect: async () => structuredClone(workers[Math.min(inspections++, workers.length - 1)]) },
    lease: { pid: 999, signal: controller.signal, assertHeld() {
      if (!held) throw Object.assign(Error('release_lease_lost'), { code: 'release_lease_lost' });
    } },
    request: { ...hosted.admission, operatorImage: installation.image, configSha256: installation.configSha256,
      migrationRecoveryEvidence: evidence } };
  return { ...f, candidate, ledger, attempt, evidence, floor, reopenFloor, chain, rows, queries, workers, args, controller,
    appends: () => appends, released: () => released, loseLease: () => { held = false; } };
}

test('committed migration recovery reads back the original COMMIT and appends one abandonment without SQL mutation', async t => {
  const f = await committedReleaseFixture(t), before = f.floor.state();
  assert.equal(before.sourceSha, f.candidate.sourceSha); assert.equal(before.deployedSourceSha, f.current.sourceSha);
  assert.deepEqual(before.pending.intents, { 'migration:commit': f.attempt });
  assert.deepEqual(await reconcileCommittedRelease(f.args), { previousRunId: 77, previousRunAttempt: 1, status: 'abandoned_after_readback' });
  assert.equal(f.appends(), 1); assert.equal(f.released(), 2);
  assert.equal(f.queries.filter(sql => sql === 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY').length, 2);
  assert(!f.queries.some(sql => /\b(INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|GRANT|REVOKE|COMMIT|TRUNCATE)\b/.test(sql)));
  const record = f.chain.at(-1).record.data;
  assert.equal(record.kind, 'release-abandoned'); assert.equal(record.runId, 77); assert.equal(record.stage, 'migration');
  assert.deepEqual(record.proof.recovery, f.evidence); assert.equal(record.proof.settledBy.runId, 100);
  assert.equal(record.proof.transactionId, f.attempt.transactionId); assert.equal(record.proof.workerSourceSha, f.current.sourceSha);
  const floor = await f.reopenFloor();
  assert.deepEqual(floor.state(), { ...before, pending: null });
  await assert.rejects(reconcileCommittedRelease({ ...f.args, floor }), { code: 'release_migration_recovery_binding_invalid' });
  assert.equal(f.appends(), 1);
  // The same run then releases this committed source through its own entry.
  assertReleasePredecessor(f.workers[0], floor.state(), f.candidate.sourceSha);
  assert.throws(() => assertReleasePredecessor(f.workers[0], floor.state(), f.current.sourceSha), /release_entry_predecessor_changed/);
  await floor.beginIndependent(f.args.request, { ...f.candidate, schemaLedger: f.ledger });
  await floor.passed('migration', { outcome: 'unchanged', readOnly: true, ledgerVerified: true, runtimeGrantsVerified: true,
    ledgerSha256: f.attempt.afterDigest });
  await floor.intent('deploy', 'publish', { sourceSha: f.candidate.sourceSha, previousSourceSha: f.current.sourceSha,
    previousVersion: f.workers[0].versionId, configSha256: '8'.repeat(64), automaticRetry: false });
  await floor.passed('deploy', { sourceSha: f.candidate.sourceSha, providerConfirmed: true, versionId: '22222222-2222-4222-8222-222222222222' });
  await floor.passed('health', { sourceSha: f.candidate.sourceSha, statusCode: 200, schemaVerified: true, smokePassed: true });
  const settled = await floor.passed('handoff', { cleanupVerified: true, migrationVerified: true });
  assert.equal(settled.pending, null); assert.equal(settled.deployedSourceSha, f.candidate.sourceSha);
  assert.deepEqual(settled.schemaLedger, f.ledger);
  assert.equal(f.chain.filter(row => row.record.data.operation === 'commit').length, 1);
});

test('a second lease loss after the recovery begin cannot replay migration or bypass the new pending run', async t => {
  for (const migrationPassed of [false, true]) {
    const f = await committedReleaseFixture(t);
    await reconcileCommittedRelease(f.args);
    const candidate = { ...f.candidate, schemaLedger: f.ledger };
    await f.floor.beginIndependent(f.args.request, candidate);
    if (migrationPassed) await f.floor.passed('migration', { outcome: 'unchanged', readOnly: true,
      ledgerVerified: true, runtimeGrantsVerified: true, ledgerSha256: f.attempt.afterDigest });
    f.loseLease();
    assert.throws(() => f.args.lease.assertHeld(), { code: 'release_lease_lost' });
    const before = f.floor.state(), writes = f.appends(), reads = f.queries.length;
    assert.equal(before.pending.stage, migrationPassed ? 1 : 0);
    assert.equal(before.pending.request.runId, 100);
    assert.deepEqual(before.pending.intents, {});
    assert.equal(before.pending.committed, undefined);
    const floor = await f.reopenFloor();
    const request = { ...f.args.request, runId: 101 };
    await assert.rejects(floor.beginIndependent(request, candidate), { code: 'release_floor_unsettled' });
    // Both the original failure and the new run lack authority to abandon this pending state.
    for (const runId of [77, 100]) {
      await assert.rejects(reconcileCommittedRelease({ ...f.args, floor, request: { ...request,
        recoverMigrationRunId: runId, migrationRecoveryEvidence: { ...f.evidence, runId } } }),
      { code: 'release_migration_recovery_binding_invalid' });
      assert.throws(() => floor.handoffRecoveryState({ ...f.evidence, runId }), { code: 'release_floor_stage_mismatch' });
    }
    await assert.rejects(floor.intent('migration', 'commit', f.attempt),
      { code: migrationPassed ? 'release_floor_stage_mismatch' : 'release_floor_commit_intent_invalid' });
    assert.deepEqual(floor.state(), before);
    assert.equal(f.appends(), writes); assert.equal(f.queries.length, reads);
    assert.equal(before.sourceSha, f.candidate.sourceSha); assert.equal(before.deployedSourceSha, f.current.sourceSha);
    assert.deepEqual(before.schemaLedger, f.ledger);
    assert.equal(f.chain.filter(row => row.record.data.operation === 'commit').length, 1);
  }
});

test('committed migration recovery appends nothing unless COMMIT, Worker, ledger, policy, GC, sessions and lease all hold', async t => {
  const lost = () => Object.assign(Error('release_lease_lost'), { code: 'release_lease_lost' }), changed = 'release_migration_recovery_state_changed';
  const on = (f, match, effect) => { f.rows.onQuery = sql => { if (sql.includes(match)) effect(); }; };
  for (const [code, mutate] of [
    ['release_migration_recovery_outcome_unresolved', f => { f.rows.status = 'aborted'; f.rows.ledger = structuredClone(f.seed.state.schemaLedger); }],
    ['release_migration_recovery_outcome_unresolved', f => { f.rows.status = 'in progress'; }],
    ['release_migration_recovery_outcome_unresolved', f => { f.rows.ledger.pop(); }],
    ['release_migration_observe_identity', f => { f.rows.identity.schema = 'private'; }],
    ['release_migration_recovery_binding_invalid', f => { f.rows.readback = { session_role: 'fixture_app' }; }],
    [changed, f => { f.workers[0].sourceSha = f.candidate.sourceSha; }], [changed, f => { f.workers[0].bindingsSha256 = '9'.repeat(64); }],
    [changed, f => { f.workers.push({ ...f.workers[0], versionId: '22222222-2222-4222-8222-222222222222' }); }],
    [changed, f => { f.workers.push({ ...f.workers[0], sourceSha: f.candidate.sourceSha }); }],
    [changed, f => { f.rows.policies[0].revision = 'changed'; }], [changed, f => { f.rows.gc.enabled = true; }],
    [changed, f => { f.rows.gc.domain_enabled = true; }], [changed, f => { f.rows.gc.fences = 1; }],
    [changed, f => { f.rows.gc.policies = 2; }], [changed, f => { f.rows.sessions.remaining = 1; }],
    ['release_floor_database_ledger_changed', f => on(f, 'SET LOCAL', () => f.rows.ledger.push({ name: '191_extra.sql', sha256: '0'.repeat(64) }))],
    ['release_lease_lost', f => f.loseLease()], ['release_lease_lost', f => on(f, 'pg_xact_status', f.loseLease)],
    ['release_lease_lost', f => on(f, 'pg_stat_activity', () => f.controller.abort(lost()))],
    ['release_floor_external_state_changed', f => on(f, 'pg_stat_activity', () => f.chain.push({ sha256: 'f'.repeat(64), record: { data: {} } }))],
  ]) {
    const f = await committedReleaseFixture(t), before = f.floor.state(); mutate(f);
    await assert.rejects(reconcileCommittedRelease(f.args), { code });
    assert.equal(f.appends(), 0); assert.deepEqual(f.floor.state(), before);
  }
  const f = await committedReleaseFixture(t), binding = { code: 'release_migration_recovery_binding_invalid' };
  for (const patch of [{ migrationRecoveryEvidence: { ...f.evidence, runId: 78 } }, { recoverMigrationRunId: 78 }, { recoverRunId: 76 },
    { mode: 'handoff' }, { releaseKind: undefined }, { runId: 77 }, { sourceSha: f.current.sourceSha }, { target: 'next' },
    { configSha256: '9'.repeat(64) }, { migrationRecoveryEvidence: { ...f.evidence, artifactDigest: 'invalid' } },
    { migrationRecoveryEvidence: { ...f.evidence, operatorImage: `ghcr.io/freetwai/freedom-release-operator@sha256:${'9'.repeat(64)}` } },
    { migrationRecoveryEvidence: { ...f.evidence, format: 'freedom.verified-failed-release-handoff/v1' } }]) {
    await assert.rejects(reconcileCommittedRelease({ ...f.args, request: { ...f.args.request, ...patch } }), binding);
  }
  await assert.rejects(reconcileCommittedRelease({ ...f.args, database: 'other' }), binding);
  assert.equal(f.appends(), 0); assert.equal(f.queries.length, 0);
  // Unknown COMMIT, no commit intent, no release or a later stage stop before any readback.
  for (const stop of ['none', 'begin', 'intent', 'passed']) {
    const g = await committedReleaseFixture(t, stop);
    await assert.rejects(reconcileCommittedRelease(g.args), binding);
    assert.equal(g.appends(), 0); assert.equal(g.queries.length, 0);
  }
});

test('migration recovery result requires and publishes only the bounded abandonment summary', () => {
  const { admission, value } = migrationRecoveryResult(), incomplete = { code: 'release_migration_recovery_incomplete' };
  value.phases[0].migrationRecovery.private = 'never publish';
  const published = validateOperatorResult(value, admission, installation, 'e'.repeat(64));
  assert.deepEqual(published[0].migrationRecovery, { previousRunId: 77, previousRunAttempt: 1, status: 'abandoned_after_readback' });
  assert(!JSON.stringify(published).includes('never publish'));
  assert(published.slice(1).every(phase => !Object.hasOwn(phase, 'migrationRecovery')));
  for (const patch of [undefined, { previousRunId: 78 }, { previousRunAttempt: 0 }, { status: 'committed' }]) {
    const bad = structuredClone(value);
    if (patch) Object.assign(bad.phases[0].migrationRecovery, patch); else delete bad.phases[0].migrationRecovery;
    assert.throws(() => validateOperatorResult(bad, admission, installation, 'e'.repeat(64)), incomplete);
  }
  // The recovering run never commits SQL itself.
  const committed = structuredClone(value);
  Object.assign(committed.phases[1], { outcome: 'committed', commitStatus: 'confirmed', transactionId: '123' });
  assert.throws(() => validateOperatorResult(committed, admission, installation, 'e'.repeat(64)), incomplete);
  assert(!Object.hasOwn(validateOperatorResult(value, codeResult().admission, installation, 'e'.repeat(64))[0], 'migrationRecovery'));
});

test('operator request carries authenticated migration recovery evidence only when admitted', async t => {
  for (const recovered of [true, false]) {
    const image = await operatorFixture(t), result = recovered ? migrationRecoveryResult() : codeResult(), hosted = failedReleaseMigrationFixture();
    image.options.admission = result.admission;
    if (recovered) image.options.migrationRecoveryEvidence = await requireFailedReleaseMigration(hosted.api, hosted.admission, installation);
    const oldRun = image.options.run;
    image.options.run = async (cmd, args, ...rest) => {
      if (args[0] !== 'run') return oldRun(cmd, args, ...rest);
      const input = await readFile(join(image.temporaryRoot, 'input/request.json'), 'utf8'), request = JSON.parse(input);
      assert.deepEqual(request.requiredPhases, ['preflight', 'migration', 'deploy', 'health', 'handoff']);
      assert.equal(Object.hasOwn(request, 'migrationRecoveryEvidence'), recovered);
      if (recovered) assert.deepEqual(request.migrationRecoveryEvidence, { ...image.options.migrationRecoveryEvidence });
      await writeFile(join(image.temporaryRoot, 'output/result.json'), JSON.stringify({ ...result.value, requestSha256: hash(input) }));
    };
    assert.equal((await runOperator(image.options))[0].migrationRecovery?.previousRunId, recovered ? 77 : undefined);
  }
});

test('hosted migration recovery authenticates the failed run before any Deployment write and keeps its failure visible', async t => {
  const previousExitCode = process.exitCode;
  try {
    const source = await adoptionFixture(t);
    for (const [failureCode, operatorFailure] of [['release_lease_lost'], ['release_migration_commit_unconfirmed'],
      ['release_lease_lost', 'release_migration_recovery_binding_invalid'],
      ['release_lease_lost', 'release_migration_recovery_state_changed']]) {
      const f = failedReleaseMigrationFixture(source.current); f.state.receipt.operatorProgress[1].failureCode = failureCode;
      const root = await diskFixture(t, 'fp-migration-controller-'), runner = join(root, 'runner'); await mkdir(runner);
      const writes = [], api = async (path, options) => {
        if (options?.method !== 'POST') return path.includes('/deployments?') ? [] : f.api(path, options);
        writes.push(path.endsWith('/deployments') ? 'deployment' : options.body.state);
        return path.endsWith('/deployments') ? { id: 1, sha: options.body.ref } : {};
      };
      api.readArtifact = f.api.readArtifact;
      let executed = 0; process.exitCode = previousExitCode;
      await releaseMain({ ...environment(), RELEASE_MODE: 'deploy', RELEASE_RECOVER_MIGRATION_RUN_ID: '77',
        RELEASE_COMMAND: 'execute', RELEASE_SHA: source.current.sourceSha, RELEASE_ENABLED: 'true',
        RELEASE_CONFIG_JSON: config, RELEASE_CONFIG_SHA256: installation.configSha256, RELEASE_OPERATOR_IMAGE: installation.image,
        RELEASE_SOURCE_DIRECTORY: source.sourceRoot, RUNNER_TEMP: runner, PUBLIC_RECEIPT_DIRECTORY: join(root, 'public'),
        GITHUB_STEP_SUMMARY: join(root, 'summary.md'), PATH: process.env.PATH },
      { api, async executeOperator({ admission, migrationRecoveryEvidence, recoveryEvidence, handoffRecoveryEvidence, onProgress }) {
        executed++; assert.equal(admission.recoverMigrationRunId, 77); assert.equal(migrationRecoveryEvidence.runId, 77);
        assert.equal(recoveryEvidence, undefined); assert.equal(handoffRecoveryEvidence, undefined);
        if (operatorFailure) throw Object.assign(new Error(operatorFailure), { code: operatorFailure });
        await onProgress([{ name: 'preflight', reportedStatus: 'passed' }]);
        const result = migrationRecoveryResult();
        return validateOperatorResult(result.value, result.admission, installation, 'e'.repeat(64));
      } });
      const receipt = JSON.parse(await readFile(join(root, 'public/receipt.json')));
      const summary = await readFile(join(root, 'summary.md'), 'utf8');
      if (operatorFailure) {
        assert.equal(process.exitCode, 1); assert.equal(executed, 1); assert.equal(receipt.status, 'failed');
        assert.equal(receipt.error, operatorFailure); assert.equal(receipt.migrationReconciliation.runId, 77);
        assert.deepEqual(writes, ['deployment', 'in_progress', 'failure']);
        assert.match(summary, /Requested migration recovery for original failed release: \[77\]/);
        assert.doesNotMatch(summary, /committed migration|Migration recovery confirmed|COMMIT read back|release settled|no SQL (?:is|was) repeated/);
      } else if (failureCode === 'release_lease_lost') {
        assert.equal(process.exitCode, previousExitCode); assert.equal(executed, 1); assert.equal(receipt.status, 'passed');
        assert.equal(receipt.migrationReconciliation.runId, 77);
        assert.equal(receipt.migrationReconciliation.receiptSha256, hash(JSON.stringify(f.state.receipt)));
        assert.equal(receipt.phases[0].migrationRecovery.previousRunId, 77);
        assert.deepEqual(writes, ['deployment', 'in_progress', 'success']);
        assert.match(summary, /Requested migration recovery for original failed release: \[77\]/);
        assert.match(summary, /Migration recovery confirmed: COMMIT read back and original release settled; no SQL was repeated/);
      } else {
        assert.equal(process.exitCode, 1); assert.equal(executed, 0); assert.equal(receipt.status, 'failed');
        assert.equal(receipt.error, 'release_migration_recovery_boundary_invalid'); assert.deepEqual(writes, []);
      }
      assert(f.calls.every(call => call.method === 'GET'));
    }
  } finally { process.exitCode = previousExitCode; }
});

test('workflow forwards migration recovery to manual admission and deploy only, never to automatic production', async () => {
  const text = await readFile(new URL('../../../.github/workflows/shared-release.yml', import.meta.url), 'utf8');
  assert.match(text, /\n      recover_migration_run_id:\n        description: '[^'\n]*never repeats SQL'\n        required: false\n        type: string\n/);
  const line = 'RELEASE_RECOVER_MIGRATION_RUN_ID: ${{ inputs.recover_migration_run_id }}';
  const [admission, rest] = text.split('\njobs:\n')[1].split('\n  deploy:'), [deploy, production] = rest.split('\n  production:');
  assert.equal(admission.split(line).length, 2); assert.equal(deploy.split(line).length, 2);
  assert(!production.includes('RECOVER_'));
});

function leaseFixture() {
  const client = new EventEmitter(), queries = [], releases = [];
  const row = { database: 'fixture', role: 'fixture_migrator', session_role: 'fixture_migrator', pid: 123, locked: true };
  let heartbeat = async () => ({ rows: [{ ...row }] });
  client.query = async input => {
    queries.push(input);
    if (input.text.includes('pg_locks')) return heartbeat(input);
    return { rows: [{ ...row, ...(input.text.includes('pg_advisory_unlock') ? { unlocked: true } : {}) }] };
  };
  client.release = destroy => releases.push(destroy);
  return { client, queries, releases, row, setHeartbeat: fn => { heartbeat = fn; },
    acquire: () => acquireReleaseLease({ connect: async () => client },
      { database: row.database, role: row.role, heartbeatMs: 50 }) };
}
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };

test('lease records the first bounded public loss cause for connection errors and end', async t => {
  for (const event of ['error', 'end']) {
    const f = leaseFixture(), lease = await f.acquire();
    const error = Object.assign(Error('PRIVATE host password SQL'), { code: 'ECONNRESET' });
    f.client.emit(event, error); const loss = lease.loss();
    f.client.emit('error', Object.assign(Error('PRIVATE'), { code: 'PRIVATE' }));
    assert.equal(lease.loss(), loss); assert(Object.isFrozen(loss));
    assert.equal(loss.cause, event === 'error' ? 'connection_error' : 'connection_ended');
    assert.equal(loss.errorClass, event === 'error' ? 'ECONNRESET' : undefined);
    assert.equal(loss.heartbeats, 0); assert(loss.heldMs >= loss.sinceHeartbeatMs);
    assert(!JSON.stringify(loss).includes('PRIVATE')); assert.equal(lease.signal.aborted, true);
    await assert.rejects(lease.release(), { code: 'release_lease_cleanup_failed' });
    assert.deepEqual(f.releases, [true]);
  }
});

test('ownership heartbeat checks exact granted bigint lock and distinguishes identity, lock, timeout and query loss', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  for (const [cause, mutate] of [
    ['identity_changed', f => { f.row.pid++; }],
    ['identity_changed', f => { f.row.role = 'other'; }],
    ['identity_changed', f => { f.row.session_role = 'other'; }],
    ['lock_not_held', f => { f.row.locked = false; }],
    ['heartbeat_timeout', f => f.setHeartbeat(async () => { throw Error('Query read timeout'); })],
    ['heartbeat_failed', f => f.setHeartbeat(async () => { throw Object.assign(Error('PRIVATE'), { code: '57P01' }); })],
  ]) {
    const f = leaseFixture(), lease = await f.acquire(); mutate(f);
    t.mock.timers.tick(50); await flush();
    assert.equal(lease.loss().cause, cause); assert.equal(lease.signal.aborted, true);
    assert.equal(lease.loss().errorClass, cause === 'heartbeat_failed' ? '57P01' : undefined);
    const query = f.queries.find(q => q.text.includes('pg_locks'));
    for (const sql of ["locktype='advisory'", 'pid=pg_backend_pid()', 'AND granted', 'classid::bigint', 'objid::bigint',
      'objsubid=1', '>> 32', '& 4294967295']) assert(query.text.includes(sql));
    assert.equal(query.query_timeout, 30000);
    await assert.rejects(lease.release(), { code: 'release_lease_cleanup_failed' }); assert.deepEqual(f.releases, [true]);
  }
});

test('a slow heartbeat lasting beyond the old 5 s budget stays held and never overlaps another query', async t => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const f = leaseFixture();
  f.setHeartbeat(input => new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(Error('Query read timeout')), input.query_timeout);
    setTimeout(() => { clearTimeout(timeout); resolve({ rows: [{ ...f.row }] }); }, 6500);
  }));
  const lease = await f.acquire(); t.mock.timers.tick(50); await flush();
  t.mock.timers.tick(6000); await flush(); lease.assertHeld(); assert.equal(lease.loss(), undefined);
  assert.equal(f.queries.filter(q => q.text.includes('pg_locks')).length, 1);
  t.mock.timers.tick(500); await flush(); lease.assertHeld();
  await lease.release(); assert.deepEqual(f.releases, [false]);
  assert.throws(lease.assertHeld, { code: 'release_lease_not_held' });
});

test('positive Git ancestry is cached by root and both SHAs, bounded, and failures are retried', t => {
  let calls = 0, succeeds = false;
  t.mock.method(childProcess, 'execFileSync', () => { calls++; if (!succeeds) throw Error('missing object'); return Buffer.alloc(0); });
  syncBuiltinESMExports(); t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  const root = '/synthetic-ancestry-cache';
  assert.equal(gitAncestor(root, main, sha), false); assert.equal(gitAncestor(root, main, sha), false); assert.equal(calls, 2);
  succeeds = true;
  assert.equal(gitAncestor(root, main, sha), true); assert.equal(gitAncestor(root, main, sha), true); assert.equal(calls, 3);
  gitAncestor(root + '-other', main, sha); gitAncestor(root, sha, main); assert.equal(calls, 5);
  for (let i = 0; i < 4096; i++) gitAncestor(root, i.toString(16).padStart(40, '0'), sha);
  const before = calls; gitAncestor(root, main, sha); assert.equal(calls, before + 1);
  assert.throws(() => gitAncestor(root, 'invalid', sha), /release_floor_source_invalid/);
});

const lossFixture = () => ({ cause: 'connection_error', heldMs: 250000, sinceHeartbeatMs: 10000, heartbeats: 12, errorClass: 'ECONNRESET' });

test('lease diagnostics project safe fields into passed results and public progress; malformed values are dropped or rejected', () => {
  const f = codeResult(), loss = lossFixture();
  Object.assign(f.admission, { mode: 'deploy' });
  Object.assign(f.value.phases[4], { leaseLoss: { ...loss, message: 'PRIVATE' },
    leaseRecovered: { cause: loss.cause, attempts: 2, host: 'PRIVATE' } });
  for (const phases of [validateOperatorResult(f.value, f.admission, installation, 'e'.repeat(64)),
    operatorProgress(f.value, f.admission, installation, 'e'.repeat(64))]) {
    assert.deepEqual(phases[4].leaseLoss, loss);
    assert.deepEqual(phases[4].leaseRecovered, { cause: loss.cause, attempts: 2 });
    assert(!JSON.stringify(phases).includes('PRIVATE'));
  }
  const invalid = [null, [], {}, { ...loss, cause: 'PRIVATE' }, { ...loss, heldMs: -1 }, { ...loss, heartbeats: 0.5 },
    { ...loss, heldMs: Infinity }, { ...loss, sinceHeartbeatMs: 99999999 }, { ...loss, errorClass: 'PRIVATE' }];
  for (const value of invalid) {
    assert.equal(publicLeaseLoss(value), undefined);
    const failed = structuredClone(f.value); failed.phases = [{ ...failed.phases[0], status: 'failed', leaseLoss: value }];
    assert.equal(operatorProgress(failed, f.admission, installation, 'e'.repeat(64))[0].leaseLoss, undefined);
    f.value.phases[4].leaseLoss = value;
    assert.throws(() => validateOperatorResult(f.value, f.admission, installation, 'e'.repeat(64)));
  }
  f.value.phases[4].leaseLoss = loss;
  for (const recovery of [null, [], { cause: 'PRIVATE', attempts: 1 }, { cause: loss.cause, attempts: 0 },
    { cause: loss.cause, attempts: 4 }, { cause: loss.cause, attempts: 1.5 }]) {
    f.value.phases[4].leaseRecovered = recovery;
    assert.throws(() => validateOperatorResult(f.value, f.admission, installation, 'e'.repeat(64)));
    assert.throws(() => operatorProgress(f.value, f.admission, installation, 'e'.repeat(64)));
  }
  const failed = structuredClone(f.value); failed.phases = [{ ...failed.phases[0], status: 'failed', leaseLoss: loss }];
  assert.deepEqual(operatorProgress(failed, f.admission, installation, 'e'.repeat(64))[0].leaseLoss, loss);
});

async function ownHandoffFixture(t, stop = 'health') {
  const f = await pendingHandoffFixture(t, stop, true);
  const request = f.floor.state().pending.request, controller = new AbortController(); controller.abort();
  let acquired = 0, oldReleased = 0, freshReleased = 0, health = 0, opened = 0, renewed = 0;
  const loss = lossFixture(), error = Object.assign(Error('release_lease_lost'), { code: 'release_lease_lost' });
  const args = { request, error, expectedHead: f.floor.head(),
    phases: ['preflight', 'migration', 'deploy', ...(stop === 'health' ? ['health'] : [])].map(name => ({ name, status: 'passed' })),
    lease: { signal: controller.signal, loss: () => loss, release: async () => { oldReleased++; } },
    renewConnections: async () => { assert.equal(oldReleased, 1); renewed++; },
    acquire: async () => { assert.equal(renewed, 1); acquired++; return { ...f.args.lease, release: async () => { freshReleased++; } }; },
    reopen: async fresh => { opened++; assert.notEqual(fresh, args.lease); return { ...f.args, floor: await f.reopenFloor() }; },
    verifyHealth: async () => { health++; return { sourceSha: f.candidate.sourceSha, statusCode: 200, smokePassed: true }; },
    pause: async ms => assert.equal(ms, 2000) };
  return { ...f, own: args, loss, counts: () => ({ acquired, oldReleased, freshReleased, health, opened, renewed }) };
}

async function runEntryHandoff(f) {
  const entry = await readFile(new URL('../../shared-release/portable/entry.mjs', import.meta.url), 'utf8');
  const start = entry.lastIndexOf("    await phase('handoff', async () => {");
  const source = entry.slice(start, entry.indexOf('\n    validateOperatorResult(result', start));
  const ports = { ...f.own, floor: f.floor, independentRelease: true,
    result: { phases: [...f.own.phases, { name: 'handoff', status: 'running' }] },
    controller: new AbortController(), config: { target: 'staging-next' }, access: { clientId: 'fixture', clientSecret: 'fixture' },
    waitForPublicRelease: async options => {
      await f.own.verifyHealth();
      return waitForPublicRelease({ ...options, fetchImpl: async () => new Response(JSON.stringify({
        status: 'ok', release_sha: f.candidate.sourceSha }), { status: 200 }) });
    }, save: async () => {}, join, WORK: '/synthetic',
    settleOwnHandoff, settleOwnConfirmedHandoff: handoffRecovery.settleOwnConfirmedHandoff };
  let proof; ports.phase = async (name, execute) => { assert.equal(name, 'handoff'); proof = await execute(); };
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  await new AsyncFunction(...Object.keys(ports), source)(...Object.values(ports));
  return proof;
}

test('entry recovers confirmed handoff cleanup failure by readback without another append', async t => {
  const f = await ownHandoffFixture(t), controller = new AbortController(), release = f.own.lease.release;
  f.own.lease.signal = controller.signal; f.own.lease.assertHeld = () => assert(!controller.signal.aborted);
  let destroyed = false;
  f.own.lease.release = async () => {
    if (destroyed) return;
    destroyed = true; controller.abort(); await release();
    throw Object.assign(Error('release_lease_cleanup_failed'), { code: 'release_lease_cleanup_failed' });
  };
  const proof = await runEntryHandoff(f);
  assert.deepEqual(f.counts(), { acquired: 1, oldReleased: 1, freshReleased: 1, health: 1, opened: 1, renewed: 1 });
  assert.equal(f.appends(), 1); assert.equal(f.chain.at(-1).record.data.stage, 'handoff');
  assert.equal((await f.reopenFloor()).state().pending, null);
  assert.equal(f.queries.filter(sql => sql === 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY').length, 2);
  assert.deepEqual(proof.leaseLoss, f.loss); assert.deepEqual(proof.leaseRecovered, { cause: f.loss.cause, attempts: 1 });
  const result = codeResult(); result.admission.mode = 'deploy'; Object.assign(result.value.phases[4], proof);
  assert(validateOperatorResult(result.value, result.admission, installation, 'e'.repeat(64)).every(p => p.status === 'passed'));
});

async function confirmedHandoffFixture(t) {
  const f = await ownHandoffFixture(t);
  await f.floor.passed('handoff', { cleanupVerified: true, migrationVerified: true });
  f.own.expectedHead = f.floor.head();
  f.own.error = Object.assign(Error('release_lease_cleanup_failed'), { code: 'release_lease_cleanup_failed' });
  const verify = f.own.verifyHealth;
  f.own.verifyHealth = async () => { const { sourceSha, statusCode } = await verify(); return { sourceSha, statusCode, attempts: 1 }; };
  return f;
}

test('entry leaves an uncertain handoff append stopped and the missing-handoff helper refuses cleanup failure', async t => {
  const f = await ownHandoffFixture(t), passed = f.floor.passed;
  f.own.lease.assertHeld = () => {};
  f.floor = { ...f.floor, passed: async (...args) => { await passed(...args); throw f.own.error; } };
  await assert.rejects(runEntryHandoff(f), { code: 'release_lease_lost' });
  assert.equal(f.appends(), 1); assert.equal(f.counts().health, 0);
  const confirmed = await confirmedHandoffFixture(t);
  await assert.rejects(settleOwnHandoff(confirmed.own), { code: 'release_lease_cleanup_failed' });
  assert.equal(confirmed.counts().acquired, 0); assert.equal(confirmed.appends(), 1);
});

test('confirmed handoff cleanup requires the exact original request and final head with no pending work', async t => {
  const changes = Object.entries({ runId: 999, runAttempt: 2, sourceSha: main, sourceTree: main,
    target: 'next', controllerSha: '9'.repeat(40), operatorImage: 'ghcr.io/example/operator@sha256:' + '9'.repeat(64),
    configSha256: '9'.repeat(64) }).map(([key, value]) => [key, f => { f.own.request = { ...f.own.request, [key]: value }; }]);
  changes.push(['head', f => { f.chain.at(-1).sha256 = '9'.repeat(64); }]);
  for (const [name, mutate] of changes) await t.test(name, async t => {
    const f = await confirmedHandoffFixture(t); mutate(f);
    await assert.rejects(handoffRecovery.settleOwnConfirmedHandoff(f.own), { code: 'release_lease_cleanup_failed' });
    assert.equal(f.appends(), 1); assert.equal(f.counts().health, 0); assert.equal(f.counts().freshReleased, 1);
  });
  const missing = await ownHandoffFixture(t); missing.own.error.code = 'release_lease_cleanup_failed';
  await assert.rejects(handoffRecovery.settleOwnConfirmedHandoff(missing.own), { code: 'release_lease_cleanup_failed' });
  assert.equal(missing.appends(), 0); assert.equal(missing.counts().health, 0);
});

test('confirmed handoff cleanup refuses retained database and Worker drift before or during public health', async t => {
  const changes = [
    ['database', f => { f.rows.identity[0].database = 'other'; }],
    ['role', f => { f.rows.identity[0].session_role = 'other'; }],
    ['ledger', f => { f.rows.ledger[0].sha256 = '9'.repeat(64); }],
    ['policy', f => { f.rows.policies[0].revision = 'changed'; }],
    ['GC', f => { f.rows.gc[0].enabled = true; }],
    ['domain GC', f => { f.rows.gc[0].domain_enabled = true; }],
    ['fence', f => { f.rows.gc[0].fences = 1; }],
    ['sessions', f => { f.rows.sessions[0].remaining = 1; }],
    ['Worker source', f => { f.worker.sourceSha = main; }],
    ['Worker bindings', f => { f.worker.bindingsSha256 = '9'.repeat(64); }],
    ['Worker version', f => { f.worker.versionId = '22222222-2222-4222-8222-222222222222'; }],
    ['head', f => { f.chain.at(-1).sha256 = '9'.repeat(64); }],
    ['lease', f => f.loseLease()],
  ];
  for (const duringHealth of [false, true]) for (const [name, mutate] of changes) await t.test(
    `${name} ${duringHealth ? 'during' : 'before'} health`, async t => {
      const f = await confirmedHandoffFixture(t);
      if (duringHealth) {
        const verify = f.own.verifyHealth; f.own.verifyHealth = async () => { mutate(f); return verify(); };
      } else mutate(f);
      await assert.rejects(handoffRecovery.settleOwnConfirmedHandoff(f.own), { code: 'release_lease_cleanup_failed' });
      assert.equal(f.appends(), 1); assert.equal(f.counts().acquired, 1); assert.equal(f.counts().freshReleased, 1);
    });
});

test('confirmed handoff cleanup never retries readback, health, connection renewal or fresh release failures', async t => {
  for (const [name, mutate] of [
    ['connection renewal', f => { f.own.renewConnections = async () => { throw Error('cleanup failed'); }; }],
    ['readback', f => { f.own.reopen = async () => { throw Error('readback failed'); }; }],
    ['health failure', f => { f.own.verifyHealth = async () => { throw Error('health failed'); }; }],
    ['health source', f => { f.own.verifyHealth = async () => ({ sourceSha: main, statusCode: 200, smokePassed: true }); }],
    ['health status', f => { f.own.verifyHealth = async () => ({ sourceSha: f.candidate.sourceSha, statusCode: 503, smokePassed: true }); }],
    ['missing health', f => { f.own.verifyHealth = async () => undefined; }],
    ['fresh release', f => {
      const acquire = f.own.acquire; f.own.acquire = async () => ({ ...await acquire(), release: async () => { throw Error('release failed'); } });
    }],
    ['cancellation during health', f => {
      const controller = new AbortController(), verify = f.own.verifyHealth; f.own.signal = controller.signal;
      f.own.verifyHealth = async () => { controller.abort(); return verify(); };
    }],
  ]) await t.test(name, async t => {
    const f = await confirmedHandoffFixture(t); mutate(f);
    await assert.rejects(handoffRecovery.settleOwnConfirmedHandoff(f.own), error => {
      assert.equal(error.code, 'release_lease_cleanup_failed'); assert.deepEqual(error.leaseLoss, f.loss); return true;
    });
    assert.equal(f.appends(), 1); assert(f.counts().acquired <= 1);
  });
});

test('confirmed handoff cleanup rejects incomplete admission without acquiring and bounds busy attempts at three', async t => {
  for (const mutate of [
    f => { f.own.expectedHead = undefined; }, f => { f.own.phases.pop(); }, f => { f.own.phases[3].status = 'failed'; },
    f => { f.own.request = { ...f.own.request, mode: 'handoff' }; },
    f => { f.own.request = { ...f.own.request, releaseKind: 'legacy' }; },
    f => { f.own.signal = AbortSignal.abort(); }, f => { f.own.lease.signal = new AbortController().signal; },
    f => { f.own.lease.loss = () => undefined; }, f => { f.own.lease.loss = () => ({ ...f.loss, cause: 'unknown' }); },
    f => { f.own.error.code = 'release_lease_lost'; },
  ]) {
    const f = await confirmedHandoffFixture(t); mutate(f);
    await assert.rejects(handoffRecovery.settleOwnConfirmedHandoff(f.own), error => error === f.own.error);
    assert.equal(f.counts().acquired, 0); assert.equal(f.counts().renewed, 0); assert.equal(f.appends(), 1);
  }
  for (const eventuallyFree of [false, true]) {
    const f = await confirmedHandoffFixture(t), acquire = f.own.acquire; let attempts = 0, waits = 0;
    f.own.acquire = async () => {
      if (++attempts < 3 || !eventuallyFree) throw Object.assign(Error('busy'), { code: 'release_lease_busy' });
      return acquire();
    };
    f.own.pause = async ms => { assert.equal(ms, 2000); waits++; };
    if (eventuallyFree) assert.equal((await handoffRecovery.settleOwnConfirmedHandoff(f.own)).leaseRecovered.attempts, 3);
    else await assert.rejects(handoffRecovery.settleOwnConfirmedHandoff(f.own), { code: 'release_lease_cleanup_failed' });
    assert.equal(attempts, 3); assert.equal(waits, 2); assert.equal(f.appends(), 1);
  }
});

test('same-run handoff re-acquires a fresh lease and appends only its missing handoff with normal passed evidence', async t => {
  const f = await ownHandoffFixture(t), before = f.floor.head();
  const proof = await settleOwnHandoff(f.own);
  assert.deepEqual(f.counts(), { acquired: 1, oldReleased: 1, freshReleased: 1, health: 1, opened: 1, renewed: 1 });
  assert.equal(f.appends(), 1); assert.notEqual(f.chain.at(-1).sha256, before);
  assert.equal((await f.reopenFloor()).state().pending, null);
  assert.deepEqual(proof.leaseLoss, f.loss); assert.deepEqual(proof.leaseRecovered, { cause: f.loss.cause, attempts: 1 });
  assert.equal(f.chain.at(-1).record.data.stage, 'handoff');
  const result = codeResult(); result.admission.mode = 'deploy'; Object.assign(result.value.phases[4], proof);
  assert(validateOperatorResult(result.value, result.admission, installation, 'e'.repeat(64)).every(p => p.status === 'passed'));
});

test('same-run health recovery returns its fresh lease and floor for the normal handoff without replaying publish', async t => {
  const f = await ownHandoffFixture(t, 'deploy'), recovered = await settleOwnHealth(f.own);
  assert.deepEqual(f.counts(), { acquired: 1, oldReleased: 1, freshReleased: 0, health: 1, opened: 1, renewed: 1 });
  assert.equal(f.appends(), 1); assert.equal(recovered.floor.state().pending.stage, 3);
  assert.notEqual(recovered.lease, f.own.lease); assert.notEqual(recovered.floor, f.floor);
  assert.equal(f.chain.at(-1).record.data.stage, 'health');
  await recovered.floor.passed('handoff', { cleanupVerified: true, migrationVerified: true });
  await recovered.lease.release(); assert.equal(f.counts().freshReleased, 1); assert.equal(f.appends(), 2);
  const result = codeResult(); result.admission.mode = 'deploy';
  Object.assign(result.value.phases[3], recovered.proof, { sourceSha: result.admission.sourceSha });
  const phases = validateOperatorResult(result.value, result.admission, installation, 'e'.repeat(64));
  assert.deepEqual(phases[3].leaseRecovered, { cause: f.loss.cause, attempts: 1 });
  assert.deepEqual(operatorProgress(result.value, result.admission, installation, 'e'.repeat(64))[3].leaseLoss, f.loss);
});

test('same-run health refuses changed head, uncertain health append, drift during smoke, failed smoke and interrupted work', async t => {
  for (const mutate of [
    async f => { f.chain.at(-1).sha256 = '9'.repeat(64); },
    async f => { await f.floor.passed('health', { sourceSha: f.candidate.sourceSha, statusCode: 200, smokePassed: true, schemaVerified: true }); },
    async f => { f.rows.sessions[0].remaining = 1; },
    async f => { f.own.verifyHealth = async () => { throw Error('smoke failed'); }; },
    async f => { f.own.verifyHealth = async () => ({ sourceSha: main, statusCode: 200, smokePassed: true }); },
    async f => { const verify = f.own.verifyHealth; f.own.verifyHealth = async () => { f.worker.versionId = '22222222-2222-4222-8222-222222222222'; return verify(); }; },
    async f => { const verify = f.own.verifyHealth; f.own.verifyHealth = async () => { f.worker.bindingsSha256 = '9'.repeat(64); return verify(); }; },
    async f => { const verify = f.own.verifyHealth; f.own.verifyHealth = async () => { f.rows.gc[0].enabled = true; return verify(); }; },
    async f => { f.own.verifyHealth = async () => f.loseLease(); },
  ]) {
    const f = await ownHandoffFixture(t, 'deploy'); await mutate(f); const appends = f.appends();
    await assert.rejects(settleOwnHealth(f.own), { code: 'release_lease_lost' }); assert.equal(f.appends(), appends);
    assert.equal(f.counts().freshReleased, 1);
  }
  for (const mutate of [f => { f.own.signal = AbortSignal.abort(); }, f => { f.own.phases[2].status = 'failed'; },
    f => { f.own.phases.pop(); }, f => { f.own.lease.loss = () => undefined; },
    f => { f.own.error = Object.assign(Error('smoke failed'), { code: 'release_smoke_not_passed' }); },
    f => { f.own.request = { ...f.own.request, mode: 'handoff' }; }]) {
    const f = await ownHandoffFixture(t, 'deploy'); mutate(f);
    await assert.rejects(settleOwnHealth(f.own)); assert.equal(f.counts().acquired, 0); assert.equal(f.appends(), 0);
  }
});

test('health recovery bounds busy retries and preserves original sanitized loss diagnostics on failure', async t => {
  const f = await ownHandoffFixture(t, 'deploy'); let attempts = 0, waits = 0;
  f.own.error.controlReadFailure = { operation: 'list', token: 'PRIVATE' };
  f.own.acquire = async () => { attempts++; throw Object.assign(Error('busy'), { code: 'release_lease_busy' }); };
  f.own.pause = async ms => { assert.equal(ms, 2000); waits++; };
  await assert.rejects(settleOwnHealth(f.own), error => {
    assert.equal(error.code, 'release_lease_lost'); assert.deepEqual(error.controlReadFailure, { operation: 'list' });
    assert(!JSON.stringify(error).includes('PRIVATE')); return true;
  });
  assert.equal(attempts, 3); assert.equal(waits, 2); assert.equal(f.appends(), 0);
});

test('same-run settlement refuses changed head, other sessions, Worker, ledger, policy, GC, health and lease drift', async t => {
  for (const mutate of [
    f => { f.chain.at(-1).sha256 = '9'.repeat(64); },
    f => { f.rows.sessions[0].remaining = 1; },
    f => { f.worker.sourceSha = main; },
    f => { f.worker.bindingsSha256 = '9'.repeat(64); },
    f => { f.rows.ledger[0].sha256 = '9'.repeat(64); },
    f => { f.rows.policies[0].revision = 'changed'; },
    f => { f.rows.gc[0].enabled = true; },
    f => { f.rows.gc[0].fences = 1; },
    f => { f.own.request = { ...f.own.request, runId: 999 }; },
    f => { f.own.renewConnections = async () => { throw Error('cleanup failed'); }; },
    f => { f.own.verifyHealth = async () => { throw Error('health differs'); }; },
    f => { f.own.verifyHealth = async () => { f.chain.at(-1).sha256 = '8'.repeat(64); }; },
    f => { f.own.verifyHealth = async () => f.loseLease(); },
  ]) {
    const f = await ownHandoffFixture(t); mutate(f);
    await assert.rejects(settleOwnHandoff(f.own), { code: 'release_lease_lost' }); assert.equal(f.appends(), 0);
  }
});

test('same-run handoff retries busy at most three times; earlier loss and unrelated failures never acquire', async t => {
  const busy = await ownHandoffFixture(t); let attempts = 0, waits = 0;
  busy.own.acquire = async () => { attempts++; throw Object.assign(Error('release_lease_busy'), { code: 'release_lease_busy' }); };
  busy.own.pause = async ms => { assert.equal(ms, 2000); waits++; };
  await assert.rejects(settleOwnHandoff(busy.own), { code: 'release_lease_lost' });
  assert.equal(attempts, 3); assert.equal(waits, 2); assert.equal(busy.appends(), 0);
  const succeeds = await ownHandoffFixture(t), acquire = succeeds.own.acquire; let retry = 0;
  succeeds.own.acquire = async () => { if (++retry < 3) throw Object.assign(Error('busy'), { code: 'release_lease_busy' }); return acquire(); };
  assert.equal((await settleOwnHandoff(succeeds.own)).leaseRecovered.attempts, 3);
  for (let length = 0; length < 4; length++) {
    const f = await ownHandoffFixture(t); f.own.phases.length = length;
    await assert.rejects(settleOwnHandoff(f.own), { code: 'release_lease_lost' }); assert.equal(f.counts().acquired, 0);
  }
  for (const mutate of [f => { f.own.phases[3].status = 'failed'; }, f => { f.own.request = { ...f.own.request, mode: 'handoff' }; },
    f => { f.own.error = Object.assign(Error('unrelated'), { code: 'release_control_history_gap_or_fork' }); },
    f => { f.own.signal = AbortSignal.abort(); }, f => { f.own.lease.loss = () => undefined; }]) {
    const f = await ownHandoffFixture(t); mutate(f); await assert.rejects(settleOwnHandoff(f.own)); assert.equal(f.counts().acquired, 0);
  }
});

test('production admission accepts normal successful staging receipts with recovered health or handoff diagnostics', async () => {
  for (const index of [3, 4]) {
    const f = stagingFixture(), result = codeResult(); result.admission.mode = 'deploy';
    Object.assign(result.value.phases[index], { leaseLoss: lossFixture(), leaseRecovered: { cause: 'connection_error', attempts: 1 } });
    Object.assign(f.state.receipt, { releaseKind: 'independent', providerOutcome: 'release_confirmed',
      operatorEvidence: 'validated-independent-release/v1', phases: validateOperatorResult(result.value, result.admission, installation, 'e'.repeat(64)) });
    await requireStaging(f.api, { ...request(), sourceTree: tree, target: 'next', mainShaObserved: main, releaseKind: 'independent' }, installation);
  }
});

test('unknown lock acquisition outcomes and busy sessions are destroyed instead of returning an advisory lock to the pool', async () => {
  for (const busy of [true, false]) {
    const f = leaseFixture(), query = f.client.query;
    f.client.query = async input => {
      if (input.text.includes('pg_try_advisory_lock')) {
        if (busy) return { rows: [{ locked: false }] };
        throw Error('Query read timeout');
      }
      return query(input);
    };
    await assert.rejects(f.acquire(), busy ? { code: 'release_lease_busy' } : /Query read timeout/);
    assert.deepEqual(f.releases, [true]);
  }
});

test('entry phase persists a lost lease diagnostic before rethrowing and public progress strips its private fields', async () => {
  const entry = await readFile(new URL('../../shared-release/portable/entry.mjs', import.meta.url), 'utf8');
  const source = entry.slice(entry.indexOf('const phase = async ') + 'const phase = '.length, entry.indexOf('\n  const backup ='));
  const value = codeResult().value; value.phases = [];
  const loss = lossFixture(), lease = { loss: () => ({ ...loss, message: 'PRIVATE' }) };
  const phase = new Function('result', 'phases', 'save', 'path', 'same', 'releaseFailureCode', 'publicControlReadFailure',
    'publicLeaseLoss', 'lease', 'return ' + source)(value, ['preflight'], async () => {}, '/synthetic', assert.equal,
    releaseFailureCode, publicControlReadFailure, publicLeaseLoss, lease);
  await assert.rejects(phase('preflight', async () => { throw Error('release_lease_not_held'); }));
  assert.equal(value.phases[0].failureCode, 'release_lease_lost'); assert.deepEqual(value.phases[0].leaseLoss, loss);
  const progress = operatorProgress(value, codeResult().admission, installation, 'e'.repeat(64));
  assert.deepEqual(progress[0].leaseLoss, loss); assert(!JSON.stringify(progress).includes('PRIVATE'));
});

test('operator and CLI preserve lease diagnostics in failed and recovered public receipts', async t => {
  const previousExitCode = process.exitCode;
  t.after(() => { process.exitCode = previousExitCode; });
  for (const recovered of [true, false]) {
    const source = await adoptionFixture(t), root = await diskFixture(t, 'fp-lease-receipt-');
    const runner = join(root, 'runner'), output = join(root, 'public'); await mkdir(runner);
    const read = fixtureApi(path => path.includes('/deployments?') ? []
      : path.includes('/commits/') ? { sha: source.current.sourceSha, commit: { tree: { sha: source.current.sourceTree } } } : undefined);
    const api = async (path, options) => {
      if (options?.method === 'POST') return path.endsWith('/deployments') ? { ...options.body, id: 1, sha: options.body.ref } : {};
      const value = await read(path); if (/\/actions\/runs\/\d+$/.test(path)) value.head_sha = source.current.sourceSha;
      return value;
    };
    process.exitCode = previousExitCode;
    await releaseMain({ ...environment(), RELEASE_MODE: 'deploy', RELEASE_COMMAND: 'execute', RELEASE_SHA: source.current.sourceSha,
      RELEASE_ENABLED: 'true', RELEASE_CONFIG_JSON: config, RELEASE_CONFIG_SHA256: installation.configSha256,
      RELEASE_OPERATOR_IMAGE: installation.image, RELEASE_SOURCE_DIRECTORY: source.sourceRoot, RUNNER_TEMP: runner,
      PUBLIC_RECEIPT_DIRECTORY: output, PATH: process.env.PATH }, { api, executeOperator: options => runOperator({ ...options,
      registry: { username: 'teddashh', token: 'synthetic-registry' },
      credentials: { cloudflareApiToken: 'synthetic-provider', migrationDatabaseUrl: 'synthetic-migrator', runtimeDatabaseUrl: 'synthetic-runtime',
        stagingAccessClientId: 'synthetic-id', stagingAccessClientSecret: 'synthetic-access' },
      run: async (_command, args) => {
        if (args[0] !== 'run') return;
        const bytes = await readFile(join(options.temporaryRoot, 'input/request.json')), value = codeResult().value;
        Object.assign(value, { sourceSha: source.current.sourceSha, runId: options.admission.runId,
          runAttempt: options.admission.runAttempt, requestSha256: hash(bytes) });
        value.phases[2].sourceSha = value.phases[3].sourceSha = source.current.sourceSha;
        const now = new Date().toISOString(); for (const phase of value.phases) phase.startedAt = phase.completedAt = now;
        Object.assign(value.phases[4], { leaseLoss: { ...lossFixture(), message: 'PRIVATE' },
          ...(recovered ? { leaseRecovered: { cause: 'connection_error', attempts: 1 } }
            : { status: 'failed', failureCode: 'release_lease_lost' }) });
        await writeFile(join(options.temporaryRoot, 'output/result.json'), JSON.stringify(value));
        if (!recovered) throw Object.assign(Error('release_lease_lost'), { code: 'release_lease_lost' });
      } }) });
    const receipt = JSON.parse(await readFile(join(output, 'receipt.json')));
    assert.equal(receipt.status, recovered ? 'passed' : 'failed');
    assert.deepEqual(receipt.operatorProgress.at(-1).leaseLoss, lossFixture());
    if (recovered) {
      assert(receipt.phases.every(p => p.status === 'passed'));
      assert.deepEqual(receipt.phases[4].leaseRecovered, { cause: 'connection_error', attempts: 1 });
      assert.equal(receipt.operatorEvidence, 'validated-independent-release/v1');
    } else assert.equal(receipt.operatorProgress.at(-1).failureCode, 'release_lease_lost');
    assert(!JSON.stringify(receipt).includes('PRIVATE'));
  }
});

function imageFixtureApi(override = () => undefined) {
  return fixtureApi(path => {
    const replacement = override(path); if (replacement !== undefined) return replacement;
    for (const [workflowId, runId, name] of [[1, 33, 'verify'], [2, 44, 'codeql']]) {
      if (path.includes(`/workflows/${workflowId}/runs?head_sha=${main}&`))
        return { total_count: 1, workflow_runs: [{ id: runId, event: 'push' }] };
      if (path.endsWith(`/actions/runs/${runId}`)) return {
        id: runId, workflow_id: workflowId, path: `.github/workflows/${name}.yml`,
        head_sha: main, head_branch: 'main', event: 'push', repository: { id: REPOSITORY_ID },
        head_repository: { id: REPOSITORY_ID }, run_attempt: 1, status: 'completed', conclusion: 'success',
      };
    }
  });
}

test('image source selection defaults to controller and admits an independently verified main ancestor', async () => {
  const env = { ...environment(), GITHUB_WORKFLOW_REF: `${REPOSITORY}/.github/workflows/release-operator-image.yml@refs/heads/main` };
  for (const input of [undefined, '']) {
    const value = await admitImage({ ...env, CONTROLLER_SHA: sha, OPERATOR_SOURCE_SHA: input }, fixtureApi());
    assert.equal(value.sourceSha, sha); assert.equal(value.controllerSha, sha);
    assert.deepEqual(value.controllerVerification, value.verification);
  }
  const api = imageFixtureApi();
  const value = await admitImage({ ...env, OPERATOR_SOURCE_SHA: sha }, api);
  assert.equal(value.sourceSha, sha); assert.equal(value.controllerSha, main); assert.equal(value.sourceTree, tree);
  assert(api.calls.includes(`/repos/${REPOSITORY}/compare/${sha}...${main}`));
  assert(api.calls.includes(`/repos/${REPOSITORY}/compare/${main}...${main}`));
  assert(api.calls.includes(`/repos/${REPOSITORY}/actions/workflows/1/runs?head_sha=${sha}&branch=main&per_page=100`));
  assert.deepEqual(value.verification.map(run => run.runId), [11, 22]);
  assert.deepEqual(value.controllerVerification.map(run => run.runId), [33, 44]);
  assert(api.calls.includes(`/repos/${REPOSITORY}/actions/workflows/2/runs?head_sha=${main}&branch=main&per_page=100`));
  assert(api.calls.every(path => !path.includes('conclusion=success')));
});

test('image source cannot be newer than or diverged from the controller even when both are merged main', async () => {
  const env = { ...environment(), OPERATOR_SOURCE_SHA: sha,
    GITHUB_WORKFLOW_REF: `${REPOSITORY}/.github/workflows/release-operator-image.yml@refs/heads/main` };
  for (const comparison of [
    { status: 'behind', merge_base_commit: { sha: main } },
    { status: 'diverged', merge_base_commit: { sha } },
    { status: 'ahead', merge_base_commit: { sha: main } },
    { status: 'identical', merge_base_commit: { sha } },
  ]) {
    const observedMain = 'e'.repeat(40);
    const api = imageFixtureApi(path => path.endsWith('/branches/main') ? { commit: { sha: observedMain } }
      : path.endsWith(`/compare/${sha}...${main}`) ? comparison : undefined);
    await assert.rejects(admitImage(env, api), { code: 'release_image_source_after_controller' });
    for (const revision of [sha, main]) assert(api.calls.includes(`/repos/${REPOSITORY}/compare/${revision}...${observedMain}`));
    assert(!api.calls.some(path => path.includes(`/runs?head_sha=${main}&`)));
  }
});

test('older image source success cannot mask absent, newer failed or pending controller CI', async () => {
  const env = { ...environment(), OPERATOR_SOURCE_SHA: sha,
    GITHUB_WORKFLOW_REF: `${REPOSITORY}/.github/workflows/release-operator-image.yml@refs/heads/main` };
  for (const [workflowId, goodId, latestId] of [[1, 33, 55], [2, 44, 66]]) {
    const good = await imageFixtureApi()(`/repos/${REPOSITORY}/actions/runs/${goodId}`);
    for (const patch of [{ status: 'queued', conclusion: null }, { status: 'in_progress', conclusion: null },
      { conclusion: 'failure' }, { conclusion: 'cancelled' }, { conclusion: 'skipped' }]) {
      const api = imageFixtureApi(path => path.includes(`/workflows/${workflowId}/runs?head_sha=${main}&`)
        ? { total_count: 2, workflow_runs: [{ id: goodId, event: 'push' }, { id: latestId, event: 'push' }] }
        : path.endsWith(`/runs/${latestId}`) ? { ...good, id: latestId, ...patch } : undefined);
      await assert.rejects(admitImage(env, api), { code: 'release_verification_not_successful' });
      assert(api.calls.some(path => path.endsWith(`/runs/${latestId}`)));
    }
    const missing = imageFixtureApi(path => path.includes(`/workflows/${workflowId}/runs?head_sha=${main}&`)
      ? { total_count: 0, workflow_runs: [] } : undefined);
    await assert.rejects(admitImage(env, missing), { code: 'release_verification_unavailable' });
    for (const patch of [{ head_sha: sha }, { event: 'pull_request' }, { head_branch: 'feature' },
      { head_repository: { id: 2 } }, { repository: { id: 2 } }, { run_attempt: 0 }]) {
      const api = imageFixtureApi(path => path.endsWith(`/runs/${goodId}`) ? { ...good, ...patch } : undefined);
      await assert.rejects(admitImage(env, api), { code: 'release_verification_identity_invalid' });
    }
  }
});

test('image source input cannot bypass identity, ancestry or latest exact-source CI', async () => {
  const env = { ...environment(), OPERATOR_SOURCE_SHA: sha,
    GITHUB_WORKFLOW_REF: `${REPOSITORY}/.github/workflows/release-operator-image.yml@refs/heads/main` };
  for (const input of ['main', 'v1', sha.slice(0, 39), sha.toUpperCase(), ` ${sha}`, `${sha}\n`, '$(id)']) {
    const api = fixtureApi();
    await assert.rejects(admitImage({ ...env, OPERATOR_SOURCE_SHA: input }, api), /release_exact_sha_required/);
    assert.equal(api.calls.length, 0);
  }
  for (const patch of [{ GITHUB_REPOSITORY: 'fork/repo' }, { GITHUB_REPOSITORY_ID: '2' },
    { GITHUB_REF: 'refs/heads/feature' }, { GITHUB_ACTOR_ID: '1' }, { GITHUB_TRIGGERING_ACTOR: 'unknown' }])
    await assert.rejects(admitImage({ ...env, ...patch }, fixtureApi()));
  for (const selected of [sha, main]) await assert.rejects(admitImage(env, fixtureApi(path =>
    path.includes(`/compare/${selected}...`) ? { status: 'diverged', merge_base_commit: { sha: selected } } : undefined)),
  /release_source_not_merged_main/);
  const good = await fixtureApi()(`/repos/${REPOSITORY}/actions/runs/11`);
  for (const patch of [{ status: 'queued', conclusion: null }, { conclusion: 'failure' },
    { head_sha: main }, { head_repository: { id: 2 } }, { event: 'pull_request' }]) {
    const api = fixtureApi(path => path.includes('/workflows/1/runs?')
      ? { total_count: 2, workflow_runs: [{ id: 11, event: 'push' }, { id: 33, event: 'push' }] }
      : path.endsWith('/runs/33') ? { ...good, id: 33, ...patch } : undefined);
    await assert.rejects(admitImage(env, api));
    assert(api.calls.some(path => path.endsWith('/runs/33')));
  }
});

test('image checkout requires the admitted commit/tree and tracked regular implementation files', async t => {
  const root = await mkdtemp(join(tmpdir(), 'image-source-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  fixtureGit(root, ['init', '-q']);
  const paths = ['package.json', 'package-lock.json', 'deploy/shared-release/image/Dockerfile',
    'deploy/shared-release/image/freedom-release', 'deploy/shared-release/portable/entry.mjs',
    'deploy/shared-release/portable/login-bindings.mjs',
    ...['image-native', 'backup-integration', 'migration-integration', 'smoke-integration'].map(name => `deploy/shared-release/test/${name}.mjs`)];
  for (const path of paths) {
    await mkdir(join(root, path, '..'), { recursive: true });
    await writeFile(join(root, path), 'synthetic tracked source\n');
  }
  const commit = () => {
    fixtureGit(root, ['add', '.']); fixtureGit(root, ['commit', '-qm', 'Synthetic image source']);
    return { sourceRoot: root, sourceSha: fixtureGit(root, ['rev-parse', 'HEAD']), sourceTree: fixtureGit(root, ['rev-parse', 'HEAD^{tree}']) };
  };
  const admitted = commit(); verifyImageCheckout(admitted);
  for (const patch of [{ sourceSha: sha }, { sourceTree: tree }])
    assert.throws(() => verifyImageCheckout({ ...admitted, ...patch }), /release_checkout_identity_invalid/);
  await writeFile(join(root, 'untracked'), 'no');
  assert.throws(() => verifyImageCheckout(admitted), /release_checkout_identity_invalid/);
  await rm(join(root, 'untracked'));
  await writeFile(join(root, 'package.json'), 'modified');
  assert.throws(() => verifyImageCheckout(admitted), /release_checkout_identity_invalid/);
  fixtureGit(root, ['checkout', '--', 'package.json']);
  for (const name of ['portable/login-bindings.mjs', 'image/Dockerfile']) {
    const path = join(root, 'deploy/shared-release', name);
    await rm(path);
    assert.throws(() => verifyImageCheckout(commit()), /release_image_implementation_missing/);
    await symlink('../../../package.json', path);
    assert.throws(() => verifyImageCheckout(commit()), /release_image_implementation_missing/);
    await rm(path);
    await writeFile(path, 'synthetic tracked source\n');
  }
});

test('image workflow keeps main controller separate from admitted source and pins the build context', async () => {
  const workflow = await readFile(new URL('../../../.github/workflows/release-operator-image.yml', import.meta.url), 'utf8');
  assert.match(workflow, /ref: \$\{\{ job.workflow_sha \}\}[\s\S]*?persist-credentials: false\n          path: controller/);
  assert.match(workflow, /ref: \$\{\{ steps.admit.outputs.source_sha \}\}\n          persist-credentials: false\n          path: operator-source/);
  assert.match(workflow, /node controller\/deploy\/shared-release\/image-admission.mjs --verify-source/);
  assert.match(workflow, /working-directory: operator-source/);
  assert.match(workflow, /git archive --format=tar "\$IMAGE_SOURCE" \| docker build --file deploy\/shared-release\/image\/Dockerfile/);
  assert.match(workflow, /IMAGE_TREE: \$\{\{ steps.admit.outputs.source_tree \}\}/);
  assert(!workflow.includes('run: node operator-source/'));
});

test('archive recovery admission binds terminal failed journal writes without claiming restore success', async () => {
  const setup = () => {
    const f = failedBackupFixture(); Object.assign(f.admission, { mode: 'deploy', releaseKind: 'independent' });
    f.state.receipt.operatorProgress = [{ name: 'preflight', reportedStatus: 'passed' },
      { name: 'backup', reportedStatus: 'failed', failureCode: 'release_control_write_unknown' }];
    return f;
  };
  const f = setup(), proof = await requireFailedBackup(f.api, f.admission, installation);
  assert.equal(proof.failureBoundary, 'archive_unconfirmed'); assert.equal(proof.restore, undefined);
  const backup = setup(); backup.admission.mode = 'backup';
  assert.equal((await requireFailedBackup(backup.api, backup.admission, installation)).failureBoundary, undefined,
    'legacy manual backup recovery retains its existing admission contract');
  for (const change of [x => { x.state.run.status = 'in_progress'; }, x => { x.state.receipt.configSha256 = 'f'.repeat(64); },
    x => { x.state.receipt.operatorProgress[1].failureCode = 'release_operation_failed'; },
    x => { x.state.receipt.operatorProgress[1].name = 'handoff'; }, x => { x.state.receipt.operatorProgress[0].reportedStatus = 'failed'; },
    x => { x.state.receipt.operatorProgress.push({ name: 'handoff', reportedStatus: 'failed' }); }]) {
    const bad = setup(); change(bad); await assert.rejects(requireFailedBackup(bad.api, bad.admission, installation));
  }
});

test('retained archive readback uses only GET and rejects missing, oversized and changed bytes', async () => {
  const bytes = Buffer.from('synthetic immutable archive'), calls = [];
  let status = 200, body = bytes;
  const transport = createCloudflareRecoveryTransport({ accountId: 'a'.repeat(32), target: 'staging-next',
    mediaBucket: 'fixture-media', backupBucket: 'fixture-backups', token: 'synthetic-token',
    signal: new AbortController().signal, fetchImpl: async (url, options) => {
      calls.push({ url, method: options.method ?? 'GET' }); return new Response(body, { status });
    } });
  const intent = { setId: '11111111-1111-4111-8111-111111111111', archiveSha256: hash(bytes), bytes: bytes.length };
  assert.deepEqual(await transport.readArchive(intent), bytes);
  assert(calls.every(x => x.method === 'GET' && x.url.endsWith('/daily-v2/staging/' + intent.setId + '.tar')));
  for (const code of [403, 404]) { status = code; await assert.rejects(transport.readArchive(intent)); }
  status = 200; body = Buffer.from('wrong'); await assert.rejects(transport.readArchive(intent));
  body = Buffer.alloc(bytes.length + 1); await assert.rejects(transport.readArchive(intent));
  await assert.rejects(transport.readArchive({ ...intent, setId: '../foreign' }));
  assert(calls.every(x => x.method === 'GET'));
});

function archivedBackupFixture() {
  const f = backupRecoveryFixture(), old = f.state.pending.request;
  old.target = 'staging-next';
  const archive = { setId: '11111111-1111-4111-8111-111111111111', archiveSha256: '7'.repeat(64), bytes: 1234, automaticRetry: false };
  const capture = { database: f.args.database, role: f.args.role, revision: 'shared-backup-' + archive.setId };
  f.state.pending.intents = { 'backup:capture-policy': capture, 'backup:archive': archive };
  Object.assign(f.args.request, { mode: 'deploy', releaseKind: 'independent', target: 'staging-next',
    recoveryEvidence: { ...old, format: 'freedom.verified-failed-backup/v1', failureBoundary: 'archive_unconfirmed' } });
  f.observations.policy.revision = capture.revision;
  let restored = 0, proof;
  f.args.floor.reconcileBackup = async value => { proof = value; };
  f.args.restoreArchive = async value => {
    restored++; assert.deepEqual(value.intent, archive); assert.equal(value.expected.sourceSha, main);
    return { setId: archive.setId, archiveSha256: archive.archiveSha256, sourceSha: main,
      remoteReadback: 'verified', restore: 'database_and_objects_restored', cleanupVerified: true, exposure: 'quarantine' };
  };
  return { ...f, proof: () => proof, restored: () => restored };
}

test('a parsed and admitted manual release can reconcile its retained backup archive', async () => {
  const f = archivedBackupFixture(), previous = f.args.request;
  const admitted = await admitRelease(requestFromEnvironment({ ...environment(), RELEASE_MODE: 'deploy',
    RELEASE_RECOVER_BACKUP_RUN_ID: String(previous.recoverRunId) }), fixtureApi());
  // Use the actual admission output and JSON boundary, without supplying an event in the fixture.
  f.args.request = JSON.parse(JSON.stringify({ ...admitted, operatorImage: previous.operatorImage,
    configSha256: previous.configSha256, recoveryEvidence: previous.recoveryEvidence }));
  const result = await reconcileArchivedBackup(f.args);
  assert.equal(result.status, 'archive_restored_after_readback');
  assert.equal(f.restored(), 1); assert.equal(f.proof().settledBy.runId, admitted.runId);
  assert.equal(f.calls.filter(sql => sql === 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY').length, 2);
});

test('archived backup reconciliation checks live state twice and never uploads or writes the source database', async () => {
  const f = archivedBackupFixture(), result = await reconcileArchivedBackup(f.args);
  assert.equal(result.status, 'archive_restored_after_readback'); assert.equal(f.restored(), 1);
  assert.equal(f.proof().archiveUpload, 'not_repeated'); assert.equal(f.proof().sourcePins, 'retained');
  assert.equal(f.calls.filter(x => x === 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY').length, 2);
  assert(!f.calls.some(sql => /UPDATE|DELETE|pg_terminate_backend/.test(sql)));
  for (const mutate of [x => { x.args.request.event = 'schedule'; }, x => { x.args.request.mode = 'backup'; },
    x => { x.args.request.legacyPredecessor = {}; }, x => { x.args.request.recoveryEvidence.runId++; },
    x => { x.args.request.recoveryEvidence.configSha256 = 'f'.repeat(64); },
    x => { x.state.pending.request.target = 'next'; },
    x => { x.state.pending.intents['backup:archive'] = undefined; }, x => { x.state.pending.intents.extra = {}; },
    x => { x.observations.identity.role = 'other'; }, x => { x.observations.policy.enabled = true; },
    x => { x.observations.policy.revision = 'other'; }, x => { x.observations.fences = 1; },
    x => { x.observations.backends.push({ pid: 123 }); }, x => { x.observations.material.push({ changed: true }); },
    x => { x.args.deployer.inspect = async () => ({ sourceSha: sha }); },
    x => { x.args.lease.assertHeld = () => { throw Error('lost lease'); }; }]) {
    const bad = archivedBackupFixture(); mutate(bad);
    await assert.rejects(reconcileArchivedBackup(bad.args)); assert.equal(bad.restored(), 0); assert.equal(bad.proof(), undefined);
  }
});

test('archive restore failure, cleanup failure and state changes after restore cannot settle the journal', async () => {
  for (const mutate of [x => { x.args.restoreArchive = async () => { throw Error('archive corrupt'); }; },
    x => { const restore = x.args.restoreArchive; x.args.restoreArchive = async v => ({ ...await restore(v), cleanupVerified: false }); },
    x => { const restore = x.args.restoreArchive; x.args.restoreArchive = async v => { const result = await restore(v); x.observations.policy.enabled = true; return result; }; },
    x => { const restore = x.args.restoreArchive; x.args.restoreArchive = async v => { const result = await restore(v); x.args.lease.assertHeld = () => { throw Error('lost lease'); }; return result; }; }]) {
    const bad = archivedBackupFixture(); mutate(bad); await assert.rejects(reconcileArchivedBackup(bad.args)); assert.equal(bad.proof(), undefined);
  }
});

test('archive reconciliation appends its separate proof and preserves the retained floor and failed run history', () => {
  const f = floorFixture(), old = { ...f.request, sourceSha: main, target: 'staging-next' };
  f.add(f.event('backup-begin', undefined, undefined, { request: old }));
  const capture = { format: 'freedom.shared-capture-policy-intent/v1', pid: 123, application: 'fp-capture-' + f.id,
    revision: 'shared-backup-' + f.id, before: '6'.repeat(64), automaticRetry: false };
  const archive = { setId: f.id, archiveSha256: '7'.repeat(64), bytes: 1234, automaticRetry: false };
  f.add(f.event('intent', 'backup', capture, { operation: 'capture-policy' }));
  f.add(f.event('intent', 'backup', archive, { operation: 'archive' }));
  const before = replayReleaseFloor(f.chain, f.options).state;
  const proof = { format: 'freedom.reconciled-archived-backup/v1', recovery: { ...old,
    format: 'freedom.verified-failed-backup/v1', failureBoundary: 'archive_unconfirmed', receiptSha256: '9'.repeat(64),
    artifactId: 99, artifactDigest: 'sha256:' + '9'.repeat(64), completedAt: '2026-11-08T12:21:00Z' },
    settledBy: { ...old, runId: 13 }, sourceSha: main, sourceTree: tree, bindingsSha256: before.bindingsSha256,
    ledgerSha256: migrationLedgerDigest(before.schemaLedger), materialPolicySha256: before.materialPolicySha256,
    setId: archive.setId, archiveSha256: archive.archiveSha256, remoteReadback: 'verified',
    restore: 'database_and_objects_restored', cleanupVerified: true, exposure: 'quarantine',
    captureRevision: capture.revision, maintenanceEnabled: false, domainMaintenanceEnabled: false,
    deletionFences: 0, captureBackendAbsent: true, sourcePins: 'retained', archiveUpload: 'not_repeated', observedAt: '2026-11-08T14:00:00Z' };
  for (const patch of [{ cleanupVerified: false }, { restore: 'not_run' }, { remoteReadback: 'not_verified' },
    { archiveSha256: 'a'.repeat(64) }, { exposure: 'public' }, { sourcePins: 'released' }, { archiveUpload: 'repeated' },
    { captureRevision: 'other' }, { sourceSha: sha }, { deletionFences: 1 }, { settledBy: old },
    { recovery: { ...proof.recovery, target: 'next' } }, { observedAt: '2026-11-08T12:20:00Z' }]) {
    assert.throws(() => replayReleaseFloor([...f.chain, f.event('backup-reconciled', 'backup', { ...proof, ...patch })], f.options));
  }
  const result = f.add(f.event('backup-reconciled', 'backup', proof));
  assert.deepEqual(result, { ...before, pending: null });
  assert.equal(f.chain[1].record.data.kind, 'backup-begin'); assert.equal(f.chain[3].record.data.kind, 'intent');
});

const backupLeaseLoss = () => ({ cause: 'heartbeat_timeout', heldMs: 690049, sinceHeartbeatMs: 49843, heartbeats: 32 });
function leaseLostBackupFixture(shape = 'empty') {
  const f = shape === 'archive' ? archivedBackupFixture() : beforeDumpFixture(shape !== 'empty');
  f.state.pending.request.target = f.args.request.target = 'staging-next';
  Object.assign(f.args.request.recoveryEvidence, { target: 'staging-next', failureBoundary: 'backup_lease_lost', leaseLoss: backupLeaseLoss() });
  if (shape === 'capture') f.observations.policy.revision = f.state.pending.intents['backup:capture-policy'].revision;
  return f;
}

test('backup lease loss authenticates terminal evidence without inventing a capture or archive outcome', async () => {
  const setup = () => {
    const f = failedBackupFixture(); Object.assign(f.admission, { mode: 'deploy', releaseKind: 'independent', sourceSha: main });
    f.state.receipt.operatorProgress = [{ name: 'preflight', reportedStatus: 'passed' },
      { name: 'backup', reportedStatus: 'failed', failureCode: 'release_lease_lost', leaseLoss: backupLeaseLoss(),
        controlReadFailure: { operation: 'chain_record' } }];
    return f;
  };
  const f = setup(), proof = await requireFailedBackup(f.api, f.admission, installation);
  assert.equal(proof.failureBoundary, 'backup_lease_lost'); assert.deepEqual(proof.leaseLoss, backupLeaseLoss());
  assert.equal(proof.restore, undefined); assert.equal(proof.capturePolicyIntent, undefined);
  const backup = setup(); Object.assign(backup.admission, { mode: 'backup', sourceSha: backup.state.receipt.sourceSha });
  assert.equal((await requireFailedBackup(backup.api, backup.admission, installation)).failureBoundary, undefined);
  for (const mutate of [x => { x.state.run.status = 'in_progress'; }, x => { x.state.run.conclusion = 'cancelled'; },
    x => { x.state.receipt.operatorProgress[1].failureCode = 'release_operation_failed'; },
    x => { delete x.state.receipt.operatorProgress[1].leaseLoss; },
    x => { x.state.receipt.operatorProgress[1].leaseLoss.heldMs = -1; },
    x => { x.state.receipt.operatorProgress[1].leaseLoss.cause = 'unknown'; },
    x => { x.state.receipt.operatorProgress[1].leaseLoss.sinceHeartbeatMs = 700000; },
    x => { x.state.receipt.operatorProgress[0].reportedStatus = 'failed'; },
    x => { x.state.receipt.operatorProgress.push({ name: 'handoff', reportedStatus: 'passed' }); },
    x => { x.state.receipt.configSha256 = 'f'.repeat(64); }]) {
    const bad = setup(); mutate(bad); await assert.rejects(requireFailedBackup(bad.api, bad.admission, installation));
  }
});

test('lease-loss readback distinguishes absent, uncommitted and completed capture intents without database writes', async () => {
  for (const shape of ['empty', 'uncommitted', 'capture']) {
    const f = leaseLostBackupFixture(shape); await reconcileFailedBackup(f.args); const proof = f.proof();
    assert.equal(proof.recovery.failureBoundary, 'backup_lease_lost'); assert.equal(proof.archiveIntent, 'absent');
    assert.equal(proof.sourcePins, 'retained');
    if (shape === 'empty') { assert.equal(proof.capturePolicyIntent, 'absent'); assert.equal(proof.captureRevision, undefined); }
    if (shape === 'uncommitted') { assert.equal(proof.capturePolicy, 'not_committed'); assert.equal(proof.captureRevision, undefined); }
    if (shape === 'capture') assert.equal(proof.captureRevision, f.state.pending.intents['backup:capture-policy'].revision);
    assert(f.calls.includes('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY'));
    assert(f.calls.some(sql => sql.includes("left(application_name,11)='fp-capture-'")));
    assert(!f.calls.some(sql => /UPDATE|DELETE|pg_terminate_backend/.test(sql)));
    for (const mutate of [x => { x.args.request.recoveryEvidence.leaseLoss.cause = 'unknown'; },
      x => { x.args.request.recoveryEvidence.target = 'next'; }, x => { x.state.pending.request.runId++; },
      x => { x.state.pending.intents['backup:archive'] = {}; }, x => { x.state.pending.intents.other = {}; },
      x => { x.observations.backends.push({ pid: 123 }); }, x => { x.observations.fences = 1; },
      x => { x.observations.policy.enabled = true; }, x => { x.observations.policy.domain_media_enabled = true; },
      x => { x.observations.material.push({ changed: true }); },
      x => { x.args.deployer.inspect = async () => ({ sourceSha: sha }); },
      x => { x.args.lease.assertHeld = () => { throw Error('lost lease'); }; },
      x => { x.args.floor.assertCurrent = async () => { throw Error('changed journal'); }; }]) {
      const bad = leaseLostBackupFixture(shape); mutate(bad);
      await assert.rejects(reconcileFailedBackup(bad.args)); assert.equal(bad.proof(), undefined);
    }
  }
});

test('lease-loss archive recovery requires successful readback, isolated restore and a second live check', async () => {
  const f = leaseLostBackupFixture('archive'); await reconcileArchivedBackup(f.args);
  assert.equal(f.restored(), 1); assert.equal(f.proof().archiveUpload, 'not_repeated');
  assert.equal(f.proof().recovery.failureBoundary, 'backup_lease_lost');
  for (const mutate of [x => { delete x.args.request.recoveryEvidence.leaseLoss; },
    x => { delete x.state.pending.intents['backup:capture-policy']; },
    x => { x.args.restoreArchive = async () => { throw Error('archive absent'); }; },
    x => { const restore = x.args.restoreArchive; x.args.restoreArchive = async v => ({ ...await restore(v), cleanupVerified: false }); },
    x => { const restore = x.args.restoreArchive; x.args.restoreArchive = async v => { const result = await restore(v); x.observations.backends.push({ pid: 123 }); return result; }; }]) {
    const bad = leaseLostBackupFixture('archive'); mutate(bad);
    await assert.rejects(reconcileArchivedBackup(bad.args)); assert.equal(bad.proof(), undefined);
  }
});

test('lease-loss floor replay preserves every original intent and rejects incomplete settlement evidence', () => {
  for (const shape of ['empty', 'uncommitted', 'capture', 'archive']) {
    const f = floorFixture(), old = { ...f.request, sourceSha: main, target: 'staging-next' };
    f.add(f.event('backup-begin', undefined, undefined, { request: old }));
    const capture = { format: 'freedom.shared-capture-policy-intent/v1', pid: 123, application: 'fp-capture-' + f.id,
      revision: 'shared-backup-' + f.id, before: '6'.repeat(64), automaticRetry: false };
    const archive = { setId: f.id, archiveSha256: '7'.repeat(64), bytes: 1234, automaticRetry: false };
    if (shape !== 'empty') f.add(f.event('intent', 'backup', capture, { operation: 'capture-policy' }));
    if (shape === 'archive') f.add(f.event('intent', 'backup', archive, { operation: 'archive' }));
    const before = replayReleaseFloor(f.chain, f.options).state, original = JSON.stringify(f.chain);
    const proof = { format: shape === 'archive' ? 'freedom.reconciled-archived-backup/v1' : 'freedom.abandoned-backup/v1',
      recovery: { ...old, format: 'freedom.verified-failed-backup/v1', failureBoundary: 'backup_lease_lost', leaseLoss: backupLeaseLoss(),
        receiptSha256: '9'.repeat(64), artifactId: 99, artifactDigest: 'sha256:' + '9'.repeat(64), completedAt: '2026-11-09T14:31:05Z' },
      settledBy: { ...old, runId: 13 }, sourceSha: main, sourceTree: tree, bindingsSha256: before.bindingsSha256,
      ledgerSha256: migrationLedgerDigest(before.schemaLedger), materialPolicySha256: before.materialPolicySha256,
      maintenanceEnabled: false, domainMaintenanceEnabled: false, deletionFences: 0, captureBackendAbsent: true,
      sourcePins: 'retained', observedAt: '2026-11-10T00:30:00Z',
      ...(shape === 'archive' ? { setId: archive.setId, archiveSha256: archive.archiveSha256, remoteReadback: 'verified',
        restore: 'database_and_objects_restored', cleanupVerified: true, exposure: 'quarantine', archiveUpload: 'not_repeated', captureRevision: capture.revision }
        : { archiveIntent: 'absent', ...(shape === 'empty' ? { failureBoundary: 'backup_lease_lost', capturePolicyIntent: 'absent' }
          : shape === 'uncommitted' ? { failureBoundary: 'backup_lease_lost', capturePolicy: 'not_committed', policySha256: capture.before }
            : { captureRevision: capture.revision }) }) };
    const kind = shape === 'archive' ? 'backup-reconciled' : 'backup-abandoned';
    const apply = value => replayReleaseFloor([...f.chain, f.event(kind, 'backup', value)], f.options).state;
    assert.deepEqual(apply(proof), { ...before, pending: null }); assert.equal(JSON.stringify(f.chain), original);
    for (const change of [p => { p.recovery.leaseLoss.cause = 'unknown'; }, p => { delete p.recovery.leaseLoss; },
      p => { p.recovery.target = 'next'; }, p => { p.recovery.runAttempt++; }, p => { p.ledgerSha256 = 'f'.repeat(64); },
      p => { p.captureBackendAbsent = false; }, p => { p.deletionFences = 1; }, p => { p.settledBy = old; }]) {
      const bad = structuredClone(proof); change(bad); assert.throws(() => apply(bad));
    }
    if (shape === 'archive') assert.throws(() => apply({ ...proof, cleanupVerified: false }));
    if (shape === 'empty') assert.throws(() => apply({ ...proof, capturePolicyIntent: 'present' }));
    if (shape === 'uncommitted') assert.throws(() => apply({ ...proof, policySha256: 'f'.repeat(64) }));
  }
});

test('pass-2 source frontier reaches 210 without changing the installed profile or admitting unknown gaps', async t => {
  const root = await mkdtemp(join(tmpdir(), 'pass2-frontier-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'migrations'));
  const installed = { format: 'freedom.migrations/legacy-v1', first: 1, last: 189, known_gaps: [22] };
  for (let n = 1; n <= 206; n++) if (n !== 22) {
    await writeFile(join(root, 'migrations', `${String(n).padStart(3, '0')}_fixture.sql`), 'SELECT 1;\n');
  }
  assert.deepEqual(sourceMigrationProfile(root, installed), { ...installed, last: 206 });
  await writeFile(join(root, 'migrations/208_unreviewed.sql'), 'SELECT 1;');
  assert.throws(() => sourceMigrationProfile(root, installed), { code: 'release_migration_sql_policy_invalid' });
  await rm(join(root, 'migrations/208_unreviewed.sql'));
  await writeFile(join(root, 'migrations/208_event_publication.sql'), 'SELECT 1;');
  assert.throws(() => sourceMigrationProfile(root, installed), { code: 'release_migration_sql_policy_invalid' });
  await writeFile(join(root, 'migrations/207_guild_tools.sql'), 'SELECT 1;');
  assert.deepEqual(sourceMigrationProfile(root, installed), { ...installed, last: 208 });
  await writeFile(join(root, 'migrations/210_work_public_sharing.sql'), 'SELECT 1;');
  assert.throws(() => sourceMigrationProfile(root, installed), { code: 'release_migration_sql_policy_invalid' });
  await writeFile(join(root, 'migrations/209_event_management.sql'), 'SELECT 1;');
  assert.deepEqual(sourceMigrationProfile(root, installed), { ...installed, last: 210 });
  assert.deepEqual(installed, { format: 'freedom.migrations/legacy-v1', first: 1, last: 189, known_gaps: [22] });
  for (const name of ['204_fixture.sql','205_fixture.sql','206_fixture.sql','207_guild_tools.sql','208_event_publication.sql','209_event_management.sql']) {
    const path = join(root, 'migrations', name);
    await rm(path);
    assert.throws(() => sourceMigrationProfile(root, installed), { code: 'release_migration_sql_policy_invalid' });
    await writeFile(path, 'SELECT 1;');
  }
  await writeFile(join(root, 'migrations/207_unreviewed.sql'), 'SELECT 1;');
  assert.throws(() => sourceMigrationProfile(root, installed), { code: 'release_migration_sql_policy_invalid' });
  await rm(join(root, 'migrations/207_unreviewed.sql'));
  // A truncated source cannot satisfy an installed minimum frontier of 210.
  await rm(join(root, 'migrations/210_work_public_sharing.sql'));
  assert.throws(() => sourceMigrationProfile(root, { ...installed, last: 210 }), { code: 'release_migration_frontier_mismatch' });
  await writeFile(join(root, 'migrations/210_work_public_sharing.sql'), 'SELECT 1;');
  for (const name of ['208_event_publication.sql','209_event_management.sql','210_work_public_sharing.sql']) {
    await writeFile(join(root, 'migrations', name), 'CREATE ROLE unreviewed;');
    assert.throws(() => sourceMigrationProfile(root, installed), { code: 'release_migration_sql_policy_invalid' });
    await writeFile(join(root, 'migrations', name), 'SELECT 1;');
  }
});

function pairedReleaseFixture() {
  const f = scheduledReleaseFixture();
  f.env = { ...f.env, GITHUB_EVENT_NAME: 'workflow_dispatch', RELEASE_MODE: 'deploy-pair', RELEASE_SCHEDULE: '' };
  f.request = requestFromEnvironment(f.env);
  f.current.event = 'workflow_dispatch';
  f.current.triggering_actor.id = OPERATORS[f.env.GITHUB_TRIGGERING_ACTOR];
  return f;
}

function pairedStagingFixture() {
  const f = automaticStagingFixture();
  delete f.admission.automatic; delete f.state.deployment.payload.automatic; delete f.state.receipt.automatic;
  const authorization = { kind: 'operator_dispatch_pair', dispatcherId: OPERATORS.teddashh,
    sourceSha: sha, runId: 33, runAttempt: 2 };
  f.admission.authorization = structuredClone(authorization);
  f.state.deployment.payload.authorization = structuredClone(authorization);
  f.state.receipt.authorization = structuredClone(authorization);
  f.state.run.event = 'workflow_dispatch';
  return f;
}

test('paired dispatch admits actual operators with explicit exact-source authorization and preserves a second operator rerun', async () => {
  const f = pairedReleaseFixture(), admitted = await admitPairedRelease(f.request, f.api);
  assert.deepEqual(admitted.authorization, { kind: 'operator_dispatch_pair', dispatcherId: OPERATORS.teddashh,
    sourceSha: sha, runId: 100, runAttempt: 2 });
  assert.equal(admitted.mode, 'deploy'); assert.equal(admitted.automatic, undefined);
  assert.deepEqual(admitted.original, { login: 'teddashh', id: OPERATORS.teddashh });
  assert.deepEqual(admitted.triggeredBy, { login: 'arumwu', id: OPERATORS.arumwu });
  assert.equal(admitted.verification.length, 2);
  assert.equal(f.api.calls.filter(path => path.endsWith('/actions/runs/100')).length, 2);
  for (const login of Object.keys(OPERATORS)) {
    const other = pairedReleaseFixture();
    other.env.GITHUB_ACTOR = login; other.env.GITHUB_ACTOR_ID = String(OPERATORS[login]);
    other.request = requestFromEnvironment(other.env);
    other.current.actor = { login, id: OPERATORS[login] };
    assert.equal((await admitPairedRelease(other.request, other.api)).original.login, login);
  }
});

test('paired dispatch refuses every recovery input, invalid SHA and synthetic automatic event', () => {
  const f = pairedReleaseFixture();
  for (const value of ['main', 'a'.repeat(39), 'A'.repeat(40), 'a'.repeat(41), sha + '\n', '$(id)', '']) {
    assert.throws(() => requestFromEnvironment({ ...f.env, RELEASE_SHA: value }), { code: 'release_exact_sha_required' });
  }
  for (const key of ['RELEASE_RECOVER_BACKUP_RUN_ID', 'RELEASE_RECOVER_RELEASE_RUN_ID', 'RELEASE_RECOVER_MIGRATION_RUN_ID',
    'RELEASE_SCHEDULE', 'RELEASE_TRIGGER_RUN_ID', 'RELEASE_TRIGGER_RUN_ATTEMPT']) {
    for (const value of ['77', '0', ' ']) assert.throws(() => requestFromEnvironment({ ...f.env, [key]: value }),
      { code: 'release_pair_request_invalid' });
  }
  for (const event of ['schedule', 'workflow_run']) assert.throws(() => requestFromEnvironment({ ...f.env, GITHUB_EVENT_NAME: event }),
    { code: 'release_pair_request_invalid' });
});

test('paired dispatch rejects nonoperators, bots, revoked permissions and replayed or forged active-run identities', async () => {
  for (const field of ['actor', 'triggering_actor']) for (const login of ['someone', 'github-merge-queue[bot]']) {
    const f = pairedReleaseFixture();
    f.current[field] = { login, id: 118344674 };
    if (field === 'actor') { f.request.actor = login; f.request.actorId = 118344674; f.request.authorization.dispatcherId = 118344674; }
    else f.request.triggeringActor = login;
    await assert.rejects(admitPairedRelease(f.request, f.api), { code: 'release_pair_run_invalid' });
  }
  for (const login of ['teddashh', 'arumwu']) {
    const f = pairedReleaseFixture();
    f.overrides[`/repos/${REPOSITORY}/collaborators/${login}/permission`] = { permission: 'read', user: { login, id: OPERATORS[login] } };
    await assert.rejects(admitPairedRelease(f.request, f.api), { code: 'release_operator_permission_missing' });
  }
  for (const patch of [{ id: 99 }, { run_attempt: 1 }, { workflow_id: 99 }, { path: '.github/workflows/other.yml' },
    { event: 'workflow_run' }, { event: 'schedule' }, { repository: { id: 1 } }, { head_repository: { id: 1 } },
    { head_branch: 'feature' }, { head_sha: sha }, { status: 'completed', conclusion: 'success' },
    { actor: { login: 'teddashh', id: 1 } }, { triggering_actor: { login: 'arumwu', id: 1 } }]) {
    const f = pairedReleaseFixture(); Object.assign(f.current, patch);
    await assert.rejects(admitPairedRelease(f.request, f.api), { code: 'release_pair_run_invalid' });
  }
  for (const patch of [{ kind: 'schedule' }, { dispatcherId: OPERATORS.arumwu }, { sourceSha: main }, { runId: 99 },
    { runAttempt: 1 }, { extra: 'forged' }]) {
    const f = pairedReleaseFixture(); Object.assign(f.request.authorization, patch);
    await assert.rejects(admitPairedRelease(f.request, f.api), { code: 'release_pair_request_invalid' });
  }
  const inherited = pairedReleaseFixture(), { dispatcherId, ...fields } = inherited.request.authorization;
  inherited.request.authorization = Object.assign(Object.create({ dispatcherId }), fields, { extra: true });
  await assert.rejects(admitPairedRelease(inherited.request, inherited.api), { code: 'release_pair_request_invalid' });
  const f = pairedReleaseFixture(); let reads = 0;
  const api = async path => path.endsWith('/actions/runs/100') && ++reads === 2 ? { ...f.current, run_attempt: 3 } : f.api(path);
  await assert.rejects(admitPairedRelease(f.request, api), { code: 'release_pair_run_invalid' });
});

test('paired dispatch requires main ancestry and latest exact-SHA push Verify and CodeQL even when older CI passed', async () => {
  for (const source of [sha, main]) {
    const f = pairedReleaseFixture();
    f.overrides[`/repos/${REPOSITORY}/compare/${source}...${sha}`] = { status: 'diverged', merge_base_commit: { sha: tree } };
    await assert.rejects(admitPairedRelease(f.request, f.api), { code: 'release_source_not_merged_main' });
  }
  for (const [workflow, runId] of [[1, 11], [2, 22]]) {
    for (const patch of [{ status: 'queued', conclusion: null }, { status: 'in_progress', conclusion: null },
      { conclusion: 'failure' }, { event: 'merge_group' }, { head_sha: main }]) {
      const f = pairedReleaseFixture(), path = `/repos/${REPOSITORY}/actions/runs/${runId}`;
      f.overrides[path] = { ...await f.api(path), ...patch };
      await assert.rejects(admitPairedRelease(f.request, f.api));
    }
    const missing = pairedReleaseFixture();
    missing.overrides[`/repos/${REPOSITORY}/actions/workflows/${workflow}/runs?head_sha=${sha}&branch=main&per_page=100`] = {
      total_count: 0, workflow_runs: [] };
    await assert.rejects(admitPairedRelease(missing.request, missing.api), { code: 'release_verification_unavailable' });
    const newer = pairedReleaseFixture();
    newer.overrides[`/repos/${REPOSITORY}/actions/workflows/${workflow}/runs?head_sha=${sha}&branch=main&per_page=100`] = {
      total_count: 2, workflow_runs: [{ id: runId, event: 'push' }, { id: 44, event: 'push' }] };
    newer.overrides[`/repos/${REPOSITORY}/actions/runs/44`] = { ...await newer.api(`/repos/${REPOSITORY}/actions/runs/${runId}`),
      id: 44, status: 'in_progress', conclusion: null };
    await assert.rejects(admitPairedRelease(newer.request, newer.api), { code: 'release_verification_not_successful' });
  }
});

test('paired strict disposition rejects absent, failed, pending, equal, newer and diverged latest Deployments in either environment', async () => {
  const prefix = `/repos/${REPOSITORY}`;
  for (const [index, target] of ['next', 'staging-next'].entries()) {
    for (const status of ['failure', 'pending', 'in_progress', 'inactive', 'error', 'queued']) {
      const f = pairedReleaseFixture(); f.overrides[`${prefix}/deployments/${50 + index}/statuses?per_page=1`] = [{ state: status }];
      await assert.rejects(admitPairedRelease(f.request, f.api), { code: 'release_pair_previous_unsettled' });
      assert(!f.api.calls.some(path => path.includes('status=success'))); // no handoff exception lookup
    }
    for (const deployments of [[], [{ id: 52, environment: target, sha }]]) {
      const f = pairedReleaseFixture(); f.overrides[`${prefix}/deployments?environment=${target}&per_page=100`] = deployments;
      f.overrides[`${prefix}/deployments/52/statuses?per_page=1`] = [{ state: 'success' }];
      await assert.rejects(admitPairedRelease(f.request, f.api));
    }
    for (const status of ['behind', 'identical', 'diverged']) {
      const f = pairedReleaseFixture();
      f.overrides[`${prefix}/compare/${'e'.repeat(40)}...${sha}`] = { status, merge_base_commit: { sha } };
      await assert.rejects(admitPairedRelease(f.request, f.api), { code: 'release_pair_source_not_forward' });
    }
    const latest = pairedReleaseFixture();
    latest.overrides[`${prefix}/deployments?environment=${target}&per_page=100`].push({ id: 99, environment: target, sha: tree });
    latest.overrides[`${prefix}/deployments/99/statuses?per_page=1`] = [{ state: 'failure' }];
    await assert.rejects(admitPairedRelease(latest.request, latest.api), { code: 'release_pair_previous_unsettled' });
  }
});

test('paired staging then production uses a fixed source after main advances and a same-attempt authorization receipt', async () => {
  const f = pairedReleaseFixture();
  const staged = await admitPairedRelease(f.request, f.api);
  f.overrides[`/repos/${REPOSITORY}/branches/main`] = { commit: { sha: main } };
  const staging = pairedStagingFixture();
  // Join the real admission and staging-reader fixtures into a single run/attempt.
  f.env.GITHUB_RUN_ID = '33'; f.request = requestFromEnvironment(f.env); f.current.id = 33;
  f.overrides[`/repos/${REPOSITORY}/actions/runs/33`] = f.current;
  f.overrides[`/repos/${REPOSITORY}/deployments?environment=staging-next&per_page=100`] = [staging.state.deployment];
  f.overrides[`/repos/${REPOSITORY}/deployments/1/statuses?per_page=1`] = staging.state.statuses;
  const production = await admitPairedRelease({ ...f.request, target: 'next' }, f.api);
  assert.equal(production.sourceSha, staged.sourceSha); assert.equal(production.mainShaObserved, main);
  assert.equal((await requireStaging(staging.api, production, installation)).runAttempt, 2);
  for (const patch of [{ runId: 34 }, { runAttempt: 1 }]) {
    await assert.rejects(pairedDisposition(f.api, { ...production, ...patch }), { code: 'release_pair_staging_attempt_invalid' });
  }
});

test('paired production rejects cross-run/attempt staging, lost authorization, changed provenance and bad digests', async () => {
  for (const mutate of [f => { f.admission.runId++; }, f => { f.admission.runAttempt++; },
    f => { delete f.admission.authorization; }, f => { delete f.state.deployment.payload.authorization; },
    f => { f.state.deployment.payload.authorization.runAttempt--; }, f => { f.state.deployment.payload.controllerSha = sha; },
    f => { f.state.receipt.authorization.dispatcherId = OPERATORS.arumwu; }, f => { f.state.receipt.authorization.runId++; },
    f => { f.state.receipt.authorization.sourceSha = main; }, f => { f.state.receipt.authorization.extra = true; },
    f => { f.state.receipt.automatic = { schedule: RELEASE_RECONCILE_CRON }; },
    f => { f.state.receipt.sourceSha = main; }, f => { f.state.receipt.configSha256 = 'f'.repeat(64); },
    f => { f.state.receipt.controllerSha = sha; }, f => { f.state.receipt.operatorImage = 'forged'; },
    f => { f.state.receipt.event = 'schedule'; }, f => { f.state.receipt.original.id = 1; },
    f => { f.state.run.event = 'workflow_run'; }, f => { f.state.jobs[1].conclusion = 'failure'; },
    f => { f.state.artifact.workflow_run.id++; }, f => { f.state.artifact.name = 'release-result-33-1-staging-next'; },
    f => { f.state.artifact.digest = 'invalid'; }, f => { f.state.receipt.phases.pop(); }]) {
    const f = pairedStagingFixture(); mutate(f);
    await assert.rejects(requireStaging(f.api, f.admission, installation));
  }
  // Exercise the real digest/archive reader, not a pre-parsed receipt stub.
  const f = pairedStagingFixture(), bytes = zipFixture([['receipt.json', JSON.stringify(f.state.receipt)]]);
  f.state.artifact.size_in_bytes = bytes.length;
  const download = async url => new URL(String(url)).hostname === 'api.github.com'
    ? new Response(null, { status: 302, headers: { location: 'https://fixture.blob.core.windows.net/receipt' } })
    : new Response(bytes);
  f.api.readArtifact = artifactReader(REPOSITORY, 'synthetic-job-token', download);
  await assert.rejects(requireStaging(f.api, f.admission, installation), { code: 'release_staging_artifact_digest_mismatch' });
  f.state.artifact.digest = 'sha256:' + hash(bytes);
  assert.equal((await requireStaging(f.api, f.admission, installation)).artifactDigest, f.state.artifact.digest);
});

test('paired CLI honours the raw incident switch and rejects production as the initial dispatch target', async t => {
  const root = await mkdtemp(join(tmpdir(), 'fp-pair-cli-')); t.after(() => rm(root, { recursive: true, force: true }));
  const old = process.exitCode; t.after(() => { process.exitCode = old; });
  for (const command of ['admit', 'execute']) for (const enabled of [undefined, '', 'false', 'TRUE', 'True', ' true']) {
    const f = pairedReleaseFixture(), output = join(root, `${command}-${String(enabled).trim() || 'empty'}`);
    await releaseMain({ ...f.env, AUTO_RELEASE_ENABLED: enabled, RELEASE_COMMAND: command, PUBLIC_RECEIPT_DIRECTORY: output }, {
      api: async () => assert.fail('disabled pair must not call GitHub'), executeOperator: async () => assert.fail('disabled pair cannot execute') });
    assert.equal(JSON.parse(await readFile(join(output, 'receipt.json'))).error, 'release_pair_disabled');
  }
  const f = pairedReleaseFixture();
  await releaseMain({ ...f.env, RELEASE_COMMAND: 'admit', RELEASE_TARGET: 'next', PUBLIC_RECEIPT_DIRECTORY: root }, { api: f.api });
  assert.equal(JSON.parse(await readFile(join(root, 'receipt.json'))).error, 'release_pair_request_invalid');
});

test('paired failed receipts retain strict manual handoff and migration recovery in both environments', async () => {
  for (const [fixture, verify] of [[failedReleaseHandoffFixture, requireFailedReleaseHandoff],
    [failedReleaseMigrationFixture, requireFailedReleaseMigration]]) for (const target of ['staging-next', 'next']) {
    const make = () => {
      const f = fixture(); f.admission.target = target; f.state.receipt.target = target;
      f.state.receipt.event = 'workflow_dispatch';
      f.state.receipt.authorization = { kind: 'operator_dispatch_pair', dispatcherId: OPERATORS.teddashh,
        sourceSha: sha, runId: 77, runAttempt: 1 };
      f.state.artifact.name += '-' + target;
      f.state.jobs.push({ ...structuredClone(f.state.jobs[1]), name: 'production', conclusion: target === 'next' ? 'failure' : 'skipped' });
      if (target === 'next') { f.state.jobs[1].conclusion = 'success'; f.state.jobs[1].steps[0].conclusion = 'success'; }
      return f;
    };
    const f = make(); assert.equal((await verify(f.api, f.admission, installation)).target, target);
    for (const mutate of [f => { f.state.receipt.authorization.runAttempt++; },
      f => { f.state.receipt.authorization.dispatcherId = OPERATORS.arumwu; },
      f => { f.state.artifact.name = 'release-result-77-1'; },
      f => { f.state.jobs[2].conclusion = target === 'next' ? 'skipped' : 'failure'; },
      f => { f.state.receipt.automatic = { schedule: RELEASE_RECONCILE_CRON }; }]) {
      const bad = make(); mutate(bad); await assert.rejects(verify(bad.api, bad.admission, installation));
    }
  }
});

test('only an explicit pair dispatch with successful staging can start the production job', async () => {
  const text = await readFile(new URL('../../../.github/workflows/shared-release.yml', import.meta.url), 'utf8');
  assert.match(text, /options: \[plan, check, deploy, handoff, deploy-pair\]/);
  const deploy = text.split('\n  deploy:')[1].split('\n  production:')[0];
  const production = text.split('\n  production:')[1];
  const condition = production.match(/    if: (.*)/)[1];
  for (const event of ['workflow_run', 'schedule', 'workflow_dispatch']) for (const mode of ['plan', 'check', 'deploy', 'handoff', 'deploy-pair']) {
    for (const result of ['success', 'failure', 'skipped']) {
      const needs = { admission: { outputs: { mode } }, deploy: { result } };
      assert.equal(runInNewContext(condition, { github: { event_name: event }, needs }),
        result === 'success' && event === 'workflow_dispatch' && mode === 'deploy-pair');
    }
  }
  assert.match(deploy, /if: needs.admission.outputs.mode == 'deploy-pair' \|\| needs.admission.outputs.mode == 'deploy'/);
  assert.match(deploy, /needs.admission.outputs.mode == 'deploy-pair'\) && '-staging-next'/);
  assert.match(production, /RELEASE_SHA: \$\{\{ needs.admission.outputs.source_sha \}\}/);
  assert.match(production, /RELEASE_MODE: \$\{\{ needs.admission.outputs.mode \}\}/);
});

test('paired authorization cannot be relabelled as natural backup, failed backup or handoff proof', async () => {
  for (const [fixture, verify] of [[scheduledFixture, requireScheduledBackup], [failedBackupFixture, requireFailedBackup]]) {
    const f = fixture(); f.state.receipt.authorization = { kind: 'operator_dispatch_pair', dispatcherId: OPERATORS.teddashh,
      sourceSha: sha, runId: 77, runAttempt: 1 };
    await assert.rejects(verify(f.api, f.admission, installation));
  }
  const f = automaticHandoffFixture();
  f.state.receipt.authorization = { kind: 'operator_dispatch_pair', dispatcherId: OPERATORS.teddashh,
    sourceSha: f.state.receipt.sourceSha, runId: f.state.run.id, runAttempt: f.state.run.run_attempt };
  await assert.rejects(automaticDisposition(f.api, f.admission), { code: 'release_automatic_previous_unsettled' });
});

test('paired terminal recovery rejects ambiguous artifact names and incomplete listings', async () => {
  for (const listing of [
    artifact => ({ total_count: 2, artifacts: [artifact, { ...artifact, id: 79, name: artifact.name + '-staging-next' }] }),
    artifact => ({ total_count: 101, artifacts: [artifact] }),
    artifact => ({ total_count: 2, artifacts: [artifact] }),
  ]) {
    const f = failedReleaseHandoffFixture();
    const api = Object.assign(async path => path.includes('/artifacts?') ? listing(f.state.artifact) : f.api(path),
      { readArtifact: f.api.readArtifact });
    await assert.rejects(requireFailedReleaseHandoff(api, f.admission, installation), { code: 'release_handoff_recovery_evidence_invalid' });
  }
});

test('paired CLI publishes staging then production receipts while preserving the installed operator protocol', async t => {
  const root = await mkdtemp(join(tmpdir(), 'fp-pair-chain-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const reports = { 'staging-next': await environmentCheckFixture(t), next: await environmentCheckFixture(t, undefined, {}, 'next') };
  const oldExit = process.exitCode, realExec = childProcess.execFileSync;
  t.after(() => { process.exitCode = oldExit; t.mock.restoreAll(); syncBuiltinESMExports(); });
  // The checkout boundary is synthetic here; existing checkout tests exercise Git.
  t.mock.method(childProcess, 'execFileSync', (program, args, ...rest) => {
    if (program !== 'git' && program !== '/usr/bin/git') return realExec(program, args, ...rest);
    if (args.includes('ls-tree')) return Buffer.alloc(0);
    if (args.includes('rev-parse')) return args.at(-1) === 'HEAD' ? sha : tree;
    if (args.includes('status')) return '';
    assert.fail('unexpected Git operation');
  });
  syncBuiltinESMExports();
  const f = pairedReleaseFixture(), prefix = `/repos/${REPOSITORY}`;
  const start = new Date(Date.now() - 1000).toISOString(); f.current.run_started_at = start;
  const deployments = Object.fromEntries(['next', 'staging-next'].map((target, i) => [target, {
    id: 50 + i, environment: target, sha: 'e'.repeat(40), payload: { format: 'freedom.shared-release/v1' } }]));
  const states = new Map([[50, 'success'], [51, 'success']]);
  const posts = [], operators = [];
  const configByTarget = Object.fromEntries(Object.entries(reports).map(([target, report]) => [target, report.env.RELEASE_CONFIG_SHA256]));
  let nextId = 1000, archive, artifact, stagedReceipt, completed;
  const api = Object.assign(async (path, options) => {
    if (options?.method === 'POST') {
      posts.push(structuredClone(options.body));
      if (path === `${prefix}/deployments`) {
        const row = { ...options.body, sha: options.body.ref, id: nextId++ };
        deployments[row.environment] = row; return row;
      }
      states.set(Number(path.split('/').at(-2)), options.body.state); return {};
    }
    if (path.includes('/deployments?')) {
      const target = new URL('https://fixture.invalid' + path).searchParams.get('environment');
      return [structuredClone(deployments[target])];
    }
    if (path.includes('/statuses?')) return [{ state: states.get(Number(path.split('/').at(-2))),
      log_url: `https://github.com/${REPOSITORY}/actions/runs/100/attempts/2` }];
    if (path.includes('/jobs?')) return { total_count: 3, jobs: ['admission', 'deploy', 'production'].map(name => ({
      name, run_id: 100, run_attempt: 2, head_sha: main, status: name === 'production' ? 'in_progress' : 'completed',
      conclusion: name === 'production' ? null : 'success', completed_at: completed,
      steps: ['Execute the installed environment operator', 'Save public release receipt'].map(name => ({ name, status: 'completed', conclusion: 'success' })) })) };
    if (path.includes('/artifacts?')) return { total_count: 1, artifacts: [artifact] };
    return f.api(path);
  }, { readArtifact: artifactReader(REPOSITORY, 'synthetic-job-token', async url => new URL(String(url)).hostname === 'api.github.com'
    ? new Response(null, { status: 302, headers: { location: 'https://fixture.blob.core.windows.net/receipt' } })
    : new Response(archive)) });
  const executeOperator = async ({ admission, credentials, installation: installed, recoveryEvidence, handoffRecoveryEvidence, migrationRecoveryEvidence }) => {
    assert.equal(admission.mode, 'deploy'); assert.equal(admission.event, 'workflow_dispatch');
    assert.equal(admission.authorization, undefined); assert.equal(admission.automatic, undefined);
    assert.equal(admission.sourceSha, sha); assert.equal(admission.controllerSha, main);
    assert.equal(installed.configSha256, configByTarget[admission.target]);
    assert.equal(recoveryEvidence, undefined); assert.equal(handoffRecoveryEvidence, undefined); assert.equal(migrationRecoveryEvidence, undefined);
    const values = loginValues(admission.target);
    assert(loginNames.every(name => credentials.loginBindings[name] === values[name]));
    assert(!JSON.stringify(admission).includes('synthetic-'));
    operators.push(admission.target);
    const now = new Date().toISOString();
    return ['preflight', 'migration', 'deploy', 'health', 'handoff'].map(name => ({ name, status: 'passed', startedAt: now, completedAt: now }));
  };
  const admissionOut = join(root, 'admission-output');
  await releaseMain({ ...f.env, RELEASE_COMMAND: 'admit', GITHUB_OUTPUT: admissionOut,
    PUBLIC_RECEIPT_DIRECTORY: join(root, 'admission') }, { api });
  assert.match(await readFile(admissionOut, 'utf8'), new RegExp(`source_sha=${sha}\\ntarget=staging-next\\nmode=deploy-pair\\n`));
  assert.equal(posts.length, 0);
  for (const target of ['staging-next', 'next']) {
    const runner = join(root, target); await mkdir(runner);
    const output = join(runner, 'public');
    const beforeReads = f.api.calls.filter(path => path.endsWith('/actions/runs/100')).length;
    await releaseMain({ ...f.env, ...reports[target].env, ...loginEnv(loginValues(target)), RELEASE_COMMAND: 'execute', RELEASE_TARGET: target, RELEASE_ENABLED: 'true',
      RELEASE_OPERATOR_IMAGE: installation.image, RELEASE_CONFIG_SHA256: configByTarget[target],
      RUNNER_TEMP: runner, RELEASE_SOURCE_DIRECTORY: join(root, 'source'), PUBLIC_RECEIPT_DIRECTORY: output,
    }, { api, executeOperator, fetchImpl: reports[target].fetchImpl });
    const receipt = JSON.parse(await readFile(join(output, 'receipt.json')));
    assert(!JSON.stringify([receipt, posts]).includes('synthetic-'));
    assert.equal(receipt.status, 'passed', receipt.error);
    assert.deepEqual(receipt.authorization, f.request.authorization);
    assert.equal(receipt.original.login, 'teddashh'); assert.equal(receipt.triggeredBy.login, 'arumwu');
    assert.equal(receipt.mode, 'deploy'); assert.equal(receipt.sourceSha, sha);
    assert.deepEqual(deployments[target].payload.authorization, receipt.authorization);
    assert(f.api.calls.filter(path => path.endsWith('/actions/runs/100')).length - beforeReads >= 4,
      'active run was rechecked immediately before this environment');
    if (target === 'staging-next') {
      stagedReceipt = receipt; archive = zipFixture([['receipt.json', JSON.stringify(receipt)]]);
      completed = new Date().toISOString();
      artifact = { id: 80, name: 'release-result-100-2-staging-next', expired: false,
        digest: 'sha256:' + hash(archive), size_in_bytes: archive.length,
        workflow_run: { id: 100, repository_id: REPOSITORY_ID, head_repository_id: REPOSITORY_ID, head_sha: main, head_branch: 'main' } };
      f.overrides[`${prefix}/branches/main`] = { commit: { sha: tree } }; // main advances after staging
    } else {
      assert.equal(receipt.mainShaObserved, tree);
      assert.equal(receipt.stagingEvidence.deploymentId, stagedReceipt.deploymentId);
      assert.equal(receipt.stagingEvidence.artifactDigest, artifact.digest);
    }
  }
  assert.deepEqual(operators, ['staging-next', 'next']);
  assert.deepEqual(posts.filter(body => body.task === 'deploy').map(body => body.ref), [sha, sha]);
});

test('paired CLI rechecks mutable authority and Deployment state after checkout before any environment write', async t => {
  const root = await mkdtemp(join(tmpdir(), 'fp-pair-recheck-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const oldExit = process.exitCode, realExec = childProcess.execFileSync;
  t.after(() => { process.exitCode = oldExit; t.mock.restoreAll(); syncBuiltinESMExports(); });
  let onCheckout = () => {};
  t.mock.method(childProcess, 'execFileSync', (program, args, ...rest) => {
    if (program !== 'git' && program !== '/usr/bin/git') return realExec(program, args, ...rest);
    if (args.includes('ls-tree')) return Buffer.alloc(0);
    if (args.includes('rev-parse')) return args.at(-1) === 'HEAD' ? sha : tree;
    if (args.includes('status')) { onCheckout(); return ''; }
    assert.fail('unexpected Git operation');
  });
  syncBuiltinESMExports();
  const prefix = `/repos/${REPOSITORY}`;
  for (const scenario of ['permission', 'ci', 'deployment', 'attempt', 'installation']) {
    const f = pairedReleaseFixture();
    for (const target of ['staging-next', 'next']) {
      f.overrides[`${prefix}/deployments?environment=${target}&per_page=100`][0].payload = { format: 'freedom.shared-release/v1' };
    }
    const ci = await f.api(`${prefix}/actions/runs/22`);
    onCheckout = () => {
      if (scenario === 'permission') f.overrides[`${prefix}/collaborators/arumwu/permission`] = {
        permission: 'read', user: { login: 'arumwu', id: OPERATORS.arumwu } };
      if (scenario === 'ci') f.overrides[`${prefix}/actions/runs/22`] = { ...ci, conclusion: 'failure' };
      if (scenario === 'deployment') f.overrides[`${prefix}/deployments/50/statuses?per_page=1`] = [{ state: 'in_progress' }];
      if (scenario === 'attempt') f.current.run_attempt++;
    };
    const runner = join(root, scenario); await mkdir(runner);
    const output = join(runner, 'public');
    const api = async (path, options) => { assert.equal(options?.method ?? 'GET', 'GET'); return f.api(path); };
    await releaseMain({ ...f.env, RELEASE_COMMAND: 'execute', RELEASE_ENABLED: scenario === 'installation' ? 'false' : 'true',
      RELEASE_OPERATOR_IMAGE: installation.image, RELEASE_CONFIG_SHA256: installation.configSha256,
      RUNNER_TEMP: runner, RELEASE_SOURCE_DIRECTORY: join(root, 'source'), PUBLIC_RECEIPT_DIRECTORY: output,
    }, { api, executeOperator: async () => assert.fail('mutable refusal must stop before operator') });
    const receipt = JSON.parse(await readFile(join(output, 'receipt.json')));
    assert.equal(receipt.status, 'failed'); assert.equal(receipt.providerOutcome, 'not_started');
    assert.equal(receipt.error, { permission: 'release_operator_permission_missing', ci: 'release_verification_not_successful',
      deployment: 'release_pair_previous_unsettled', attempt: 'release_pair_run_invalid', installation: 'release_environment_disabled' }[scenario]);
  }
});
