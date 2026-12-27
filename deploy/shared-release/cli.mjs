import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { REPOSITORY, requestFromEnvironment, githubClient, admitRelease, admitInstallation,
  requireStaging, requireLegacyPredecessor, requireRelease, releaseFailureCode } from './admission.mjs';
import { runOperator } from './operator.mjs';
import { requireFailedBackup } from './scheduled-admission.mjs';
import { requireFailedReleaseHandoff, requireFailedReleaseMigration } from './handoff-admission.mjs';
import { admitAutomaticRelease } from './automatic-admission.mjs';
import { admitPairedRelease } from './paired-admission.mjs';
import { checkEnvironment, checkFlagDecisions } from './environment-check.mjs';
import { MAX_FLAG_CHANGES, readFlagDecisions, plannedFlagChanges, publicFlagChanges } from './portable/flag-decisions.mjs';
import { readLoginInputs, loginDecisions } from './portable/login-bindings.mjs';

const json = value => JSON.stringify(value, null, 2) + '\n';

export async function main(env = process.env, { api: suppliedApi, executeOperator = runOperator, fetchImpl = fetch,
  controllerRoot = fileURLToPath(new URL('../../', import.meta.url)) } = {}) {
  const output = resolve(env.PUBLIC_RECEIPT_DIRECTORY ?? 'release-public');
  await mkdir(output, { recursive: true, mode: 0o700 });
  const receipt = { format: 'freedom.shared-release/v1', status: 'rejected', startedAt: new Date().toISOString(),
    phases: [], providerOutcome: 'not_started' };
  const skip = async reason => {
    Object.assign(receipt, { status: 'skipped', skipReason: reason });
    if (env.GITHUB_OUTPUT) await appendFile(env.GITHUB_OUTPUT, 'mode=skip\n');
  };
  let api, deployment;
  try {
    requireRelease(['admit', 'execute'].includes(env.RELEASE_COMMAND), 'release_command_invalid');
    // Scheduled admission selects main using GitHub, without executing source
    // code or reading environment secrets. Execution uses only this job's output.
    const selectMain = env.GITHUB_EVENT_NAME === 'schedule' && env.RELEASE_COMMAND === 'admit';
    let request = requestFromEnvironment(selectMain ? { ...env, RELEASE_SHA: env.CONTROLLER_SHA } : env);
    if (request.authorization) {
      requireRelease(env.AUTO_RELEASE_ENABLED === 'true', 'release_pair_disabled');
      requireRelease(env.RELEASE_COMMAND !== 'admit' || request.target === 'staging-next', 'release_pair_request_invalid');
    }
    // Actions expression comparisons ignore case. The raw value is the incident
    // switch authority, checked again before either environment can execute.
    if (request.automatic && env.AUTO_RELEASE_ENABLED !== 'true') {
      requireRelease(env.RELEASE_COMMAND === 'admit', 'release_environment_disabled');
      await skip('automatic_releases_disabled'); return;
    }
    api = suppliedApi ?? githubClient(env.GH_TOKEN);
    if (selectMain) request = requestFromEnvironment({ ...env,
      RELEASE_SHA: (await api(`/repos/${REPOSITORY}/branches/main`)).commit?.sha });
    const admission = request.automatic
      ? await admitAutomaticRelease(request, api, { allowSkip: env.RELEASE_COMMAND === 'admit' })
      : request.authorization ? await admitPairedRelease(request, api)
      : await admitRelease(request, api);
    if (admission.skipReason) {
      await skip(admission.skipReason);
      return;
    }
    Object.assign(receipt, { ...admission, format: 'freedom.shared-release/v1', status: 'admitted' });
    const flagDecisions = readFlagDecisions({ sourceRoot: resolve(['deploy', 'handoff'].includes(request.mode) && env.RELEASE_COMMAND === 'execute'
      ? env.RELEASE_SOURCE_DIRECTORY ?? 'source' : controllerRoot),
    sourceSha: admission.sourceSha });
    // Only plan lacks a live comparison. Accumulated decisions that already
    // match live must not consume the change budget in check/deploy.
    receipt.flagChanges = request.mode === 'plan' ? plannedFlagChanges(flagDecisions, request.target) : [];
    receipt.flagChangesObservation = 'not_checked';
    if (env.RELEASE_COMMAND === 'admit') {
      if (env.GITHUB_OUTPUT) await appendFile(env.GITHUB_OUTPUT,
        `source_sha=${admission.sourceSha}\ntarget=${admission.target}\nmode=${admission.authorization ? 'deploy-pair' : admission.mode}\n`);
      receipt.status = admission.mode === 'plan' ? 'plan_passed' : 'awaiting_execution';
      // A plan checks GitHub admission only. It has no environment credentials and cannot attest readiness.
      receipt.environmentReadiness = 'not_checked';
      return;
    }
    const loginInputs = ['check', 'deploy'].includes(request.mode) ? readLoginInputs(env) : {};
    const suppliedNames = Object.keys(loginInputs);
    if (request.mode === 'check') {
      receipt.environmentCheck = await checkEnvironment(env, request.target, { flagDecisions, suppliedNames, fetchImpl });
      if (receipt.environmentCheck.flagChangesObservation === 'live') {
        receipt.flagChanges = publicFlagChanges(receipt.environmentCheck.flagChanges);
        receipt.flagChangesObservation = 'live';
      }
      receipt.environmentReadiness = 'read_only_checks_only';
      receipt.providerOutcome = 'no_mutations';
      receipt.status = receipt.environmentCheck.status === 'passed' ? 'checks_passed' : 'checks_failed';
      if (receipt.status === 'checks_failed') process.exitCode = 1;
      return;
    }
    requireRelease(['deploy', 'handoff'].includes(request.mode), 'release_execution_mode_invalid');
    const installation = admitInstallation(env);
    receipt.operatorImage = installation.image;
    receipt.configSha256 = installation.configSha256;
    const selected = flagDecisions.targets[request.target] ?? {};
    const { checkLive, requireLoginSupport } = loginDecisions(selected);
    if (request.mode === 'deploy' && (suppliedNames.length || checkLive || Object.keys(selected).length > MAX_FLAG_CHANGES)) {
      receipt.flagChanges = await checkFlagDecisions(env, request.target, flagDecisions, { suppliedNames, fetchImpl });
      receipt.flagChangesObservation = 'live';
    }
    const recoveryEvidence = admission.recoverRunId ? await requireFailedBackup(api, admission, installation) : undefined;
    if (recoveryEvidence) receipt.backupReconciliation = recoveryEvidence;
    const handoffRecoveryEvidence = request.mode === 'handoff'
      ? await requireFailedReleaseHandoff(api, admission, installation) : undefined;
    if (handoffRecoveryEvidence) receipt.handoffReconciliation = handoffRecoveryEvidence;
    const migrationRecoveryEvidence = admission.recoverMigrationRunId
      ? await requireFailedReleaseMigration(api, admission, installation) : undefined;
    if (migrationRecoveryEvidence) receipt.migrationReconciliation = migrationRecoveryEvidence;
    if (request.mode === 'deploy') {
      receipt.stagingEvidence = await requireStaging(api, admission, installation);
      admission.legacyPredecessor = await requireLegacyPredecessor(api, admission);
    }
    if (admission.legacyPredecessor) receipt.legacyPredecessor = admission.legacyPredecessor;
    const source = resolve(env.RELEASE_SOURCE_DIRECTORY ?? 'source');
    const git = args => execFileSync('git', ['-C', source, ...args], {
      encoding: 'utf8', timeout: 30_000, maxBuffer: 1_000_000, stdio: ['ignore', 'pipe', 'ignore'],
      env: { PATH: env.PATH, HOME: env.RUNNER_TEMP, GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: '/dev/null', GIT_NO_REPLACE_OBJECTS: '1' },
    }).trim();
    requireRelease(git(['rev-parse', 'HEAD']) === admission.sourceSha
      && git(['rev-parse', 'HEAD^{tree}']) === admission.sourceTree
      && git(['status', '--porcelain', '--untracked-files=all']) === '', 'release_checkout_identity_invalid');
    requireRelease(env.RUNNER_TEMP && !source.startsWith(resolve(env.RUNNER_TEMP) + '/'), 'release_runner_paths_invalid');
    if (request.authorization) {
      // Repeat mutable GitHub facts after checkout/receipt verification, before
      // this environment's first write. Main may advance; source never changes.
      await admitPairedRelease(request, api);
      receipt.stagingEvidence = await requireStaging(api, admission, installation);
    }
    const temporaryRoot = join(env.RUNNER_TEMP, `shared-release-${request.runId}-${request.runAttempt}`);
    await mkdir(temporaryRoot, { mode: 0o700 });
    const runUrl = `https://github.com/${REPOSITORY}/actions/runs/${request.runId}/attempts/${request.runAttempt}`;
    let deploymentCreation;
    // A legacy handoff must not hide its authenticated predecessor with a new
    // failed Deployment before adoption. After preflight, the journal owns the
    // adopted source and every later intent. Keep a single creation promise:
    // an uncertain GitHub POST is never repeated by progress/final callbacks.
    // Reconciliation never creates or rewrites a GitHub Deployment. Its own
    // receipt links the failed run; the original failure stays visible.
    const createDeployment = () => request.mode === 'handoff' ? Promise.resolve() : deploymentCreation ??= (async () => {
      deployment = await api(`/repos/${REPOSITORY}/deployments`, { method: 'POST', body: {
        ref: admission.sourceSha, task: 'deploy', auto_merge: false, required_contexts: [],
        environment: request.target, production_environment: request.target === 'next',
        transient_environment: false, description: 'Shared release; exact-source checks recorded in Actions',
        payload: { format: 'freedom.shared-release/v1', operatorImage: installation.image,
          ...(request.automatic ? { automatic: request.automatic } : {}),
          ...(request.authorization ? { authorization: request.authorization } : {}),
          controllerSha: request.controllerSha, configSha256: installation.configSha256,
          runId: request.runId, runAttempt: request.runAttempt,
          actor: admission.original, triggeredBy: admission.triggeredBy },
      } });
      requireRelease(Number.isSafeInteger(deployment.id) && deployment.id > 0
        && deployment.sha === admission.sourceSha, 'release_deployment_identity_invalid');
      receipt.deploymentId = deployment.id;
      await status('in_progress', 'Schema compatibility, deployment and health checks in progress');
    })();
    const status = (state, description) => api(`/repos/${REPOSITORY}/deployments/${deployment.id}/statuses`, {
      method: 'POST', body: { state, description, log_url: runUrl, auto_inactive: false },
    });
    if (!admission.legacyPredecessor) await createDeployment();
    receipt.status = 'running';
    receipt.providerOutcome = 'unknown_until_confirmed';
    // Persist an honest in-progress record before any remote mutation. Abrupt cancellation
    // cannot turn this into a success; GitHub deployment may remain in_progress for reconciliation.
    await writeFile(join(output, 'receipt.json'), json(receipt), { mode: 0o600 });
    // Pair authorization belongs to the hosted controller/public receipt. Keep
    // the installed image's existing deploy request and phase protocol intact.
    const { authorization, ...operatorAdmission } = admission;
    receipt.phases = await executeOperator({ admission: authorization ? operatorAdmission : admission, installation, recoveryEvidence, handoffRecoveryEvidence, migrationRecoveryEvidence,
      sourceRoot: source, temporaryRoot, requireLoginSupport: request.mode === 'deploy' && requireLoginSupport,
      registry: { username: env.GITHUB_ACTOR, token: env.GH_TOKEN },
      onProgress: async phases => {
        receipt.operatorProgress = phases;
        const flags = phases.find(phase => phase.flagChanges)?.flagChanges;
        if (flags) { receipt.flagChanges = publicFlagChanges(flags); receipt.flagChangesObservation = 'live'; }
        await writeFile(join(output, 'receipt.json'), json(receipt), { mode: 0o600 });
        if (phases[0]?.name === 'preflight' && phases[0].reportedStatus === 'passed') await createDeployment();
        const current = phases.at(-1);
        if (current) process.stdout.write(`Release phase: ${current.name} (${current.reportedStatus})\n`);
      },
      config: env.RELEASE_CONFIG_JSON, credentials: {
        ...(suppliedNames.length ? { loginBindings: loginInputs } : {}),
        cloudflareApiToken: env.CLOUDFLARE_API_TOKEN,
        migrationDatabaseUrl: env.MIGRATION_DATABASE_URL,
        runtimeDatabaseUrl: env.RUNTIME_DATABASE_URL,
        ...(request.target === 'staging-next' ? { stagingAccessClientId: env.CF_ACCESS_CLIENT_ID,
          stagingAccessClientSecret: env.CF_ACCESS_CLIENT_SECRET } : {}),
      } });
    const flags = receipt.phases.find(phase => phase.name === 'deploy')?.flagChanges;
    if (flags) { receipt.flagChanges = publicFlagChanges(flags); receipt.flagChangesObservation = 'live'; }
    // Fast runs may finish before the periodic progress reader observes preflight.
    await createDeployment();
    if (request.mode === 'handoff') {
      receipt.providerOutcome = 'handoff_reconciled';
      receipt.operatorEvidence = 'validated-handoff-reconciliation/v1';
      receipt.status = 'reconciled';
      return;
    }
    receipt.providerOutcome = 'release_confirmed';
    receipt.operatorEvidence = 'validated-independent-release/v1';
    await status('success', 'Release, schema verification and health confirmed');
    receipt.status = 'passed';
  } catch (error) {
    receipt.status = 'failed'; receipt.error = releaseFailureCode(error);
    if (deployment?.id && api) {
      try {
        await api(`/repos/${REPOSITORY}/deployments/${deployment.id}/statuses`, { method: 'POST', body: {
          state: 'failure', description: 'Release stopped; inspect receipt. Do not retry an uncertain mutation.',
          auto_inactive: false,
        } });
      } catch { receipt.deploymentStatusUpdate = 'failed'; }
    }
    process.exitCode = 1;
  } finally {
    receipt.completedAt = new Date().toISOString();
    await writeFile(join(output, 'receipt.json'), json(receipt), { mode: 0o600 });
    if (env.GITHUB_STEP_SUMMARY) await appendFile(env.GITHUB_STEP_SUMMARY,
      `### Shared release: ${receipt.status}\n\n`
      + (receipt.sourceSha ? `- Version: \`${receipt.sourceSha}\`\n- Environment: \`${receipt.target}\`\n`
        + `- Requested by: ${receipt.original.login}; run by: ${receipt.triggeredBy.login}\n` : '')
      + `- Provider outcome: \`${receipt.providerOutcome}\`\n`
      + (receipt.skipReason ? `- Skipped: \`${receipt.skipReason}\`\n` : '')
      + (receipt.skipReason === 'waiting_for_both_main_checks'
        ? '- Required main CI is not successful: it may be pending, missing or failed. Reconciliation does not rerun CI.\n' : '')
      + (receipt.handoffReconciliation ? `- Original failed release: [${receipt.handoffReconciliation.runId}](https://github.com/${REPOSITORY}/actions/runs/${receipt.handoffReconciliation.runId}); its failure is retained.\n` : '')
      + (receipt.status === 'reconciled' ? '- Handoff reconciled; no migration, publication or backup was repeated.\n' : '')
      + (receipt.migrationReconciliation ? `- Requested migration recovery for original failed release: [${receipt.migrationReconciliation.runId}](https://github.com/${REPOSITORY}/actions/runs/${receipt.migrationReconciliation.runId}); its failure is retained.\n` : '')
      + (receipt.phases.find(phase => phase.name === 'preflight')?.migrationRecovery?.status === 'abandoned_after_readback'
        ? '- Migration recovery confirmed: COMMIT read back and original release settled; no SQL was repeated.\n' : '')
      + (receipt.operatorProgress?.at(-1)?.failureCode ? `- Failed phase: \`${receipt.operatorProgress.at(-1).failureCode}\`\n` : '')
      + (receipt.error ? `- Stopped: \`${receipt.error}\`\n` : '')
      + (receipt.flagChanges ? `- Flag comparison: ${receipt.flagChangesObservation} (plan null means unobserved)\n`
        + receipt.flagChanges.map(change => `- ${change.name}: ${change.from ?? 'null'} → ${change.to}; ${change.record}\n`).join('') : '')
      + (receipt.environmentReadiness === 'not_checked' ? '- Plan only: environment/operator readiness has not been checked.\n' : '')
      + (receipt.environmentCheck ? '\n' + receipt.environmentCheck.checks.map(item => `- ${item.name}: ${item.status}`
        + (item.error ? ` (${item.error}${item.httpStatus ? ', HTTP ' + item.httpStatus : ''})` : '')).join('\n')
        + '\n\nRead-only credential checks do not prove write permissions, database access, backup/restore or deployment readiness.\n' : '')
      + '\nThe JSON receipt records the exact source, controller, CI runs and completed phases.\n');
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
