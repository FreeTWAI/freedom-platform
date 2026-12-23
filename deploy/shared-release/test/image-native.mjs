// Run inside the actual operator image as UID 1001, read-only root, no network,
// no Docker socket. Uses synthetic data and the image's own native PG18/workerd.
import assert from 'node:assert/strict';
import { mkdir, stat } from 'node:fs/promises';
import { join, basename } from 'node:path';
import { execFileSync } from 'node:child_process';
import { Pool } from 'pg';
import { openIsolatedPostgres, runPostgresProcess } from '../portable/postgres.mjs';
import { deriveCandidateContract } from '../portable/candidate-contract.mjs';
import { sourceMigrationProfile } from '../portable/migration.mjs';
import { readMigrationSources } from '../../../packages/db/migration-files.mjs';
import { resolveMigrationPlan } from '../../../packages/db/migration-plan.mjs';
import { verifyBackup } from './backup-integration.mjs';
import { verifyMigration } from './migration-integration.mjs';
import { verifySmoke } from './smoke-integration.mjs';

assert.equal(process.getuid(), 1001);
await import('../portable/entry.mjs'); // Validate the actual entry's full static closure.
const root = '/release/work', binDirectory = '/usr/lib/postgresql/18/bin', clusters = [];
const execute = (program, args, options) => runPostgresProcess(join(binDirectory, basename(program)), args, options);
const openCluster = async label => {
  const workRoot = join(root, label); await mkdir(workRoot, { mode: 0o700 });
  const cluster = await openIsolatedPostgres({ workRoot, binDirectory, Pool }); clusters.push(cluster); return cluster;
};
try {
  // A server on PostgreSQL 18.7 or newer stamps new columns with the pg_attver option. An 18.6 pg_dump copies
  // it into the archive and 18.6 rejects it on restore (22023), which leaves a backup unsettled at its restore
  // stage. The image's own tools must be 18.7 or newer and accept the statement such an archive carries.
  const postgresMinor = ['postgres', 'pg_dump', 'pg_restore'].map(tool => Number(/ \(PostgreSQL\) 18\.(\d+)\b/
    .exec(execFileSync(join(binDirectory, tool), ['--version'], { encoding: 'utf8' }))?.[1]));
  assert(postgresMinor.every(minor => minor >= 7), 'release_operator_postgres_older_than_18_7');
  const columnVersion = await openCluster('column-version');
  await columnVersion.pool.query('CREATE SCHEMA release_probe');
  await columnVersion.pool.query('CREATE TABLE release_probe.item (value integer)');
  await columnVersion.pool.query('ALTER TABLE ONLY release_probe.item ALTER COLUMN value SET (pg_attver=206999416504)');
  await columnVersion.dispose();
  const smokeRoot = join(root, 'smoke'); await mkdir(smokeRoot, { mode: 0o700 });
  const smoke = await verifySmoke({ root: smokeRoot, sourceRoot: '/opt/freedom' });
  const backup = await verifyBackup({ root, openCluster, execute });
  await clusters.at(-1).dispose();
  const migration = await verifyMigration({ root, openCluster });
  const sourceRoot = join(root, 'migration-source-tree');
  const git = args => execFileSync('/usr/bin/git', args, { cwd: sourceRoot, encoding: 'utf8' }).trim();
  const workRoot = join(root, 'contract'); await mkdir(workRoot, { mode: 0o700 });
  const profile = sourceMigrationProfile(sourceRoot, { format: 'freedom.migrations/legacy-v1', first: 1, last: 189, known_gaps: [22] });
  assert.deepEqual(profile.known_gaps, [22]);
  assert.equal(profile.last, 220); // Current frontier 219 plus the synthetic pending migration.
  const contract = await deriveCandidateContract({ sourceRoot, sourceSha: git(['rev-parse', 'HEAD']),
    sourceTree: git(['rev-parse', 'HEAD^{tree}']), workRoot, binDirectory, materialPolicySha256: 'a'.repeat(64),
    profile, beforeLedger: resolveMigrationPlan(readMigrationSources(join(sourceRoot, 'migrations')), profile).ledger,
    signal: new AbortController().signal });
  assert(contract.rlsTables.includes('shared_release_fixture'));
  assert.equal(contract.tablePrivileges.find(row => row.table === 'shared_release_fixture' && row.roleSuffix === '_app').privileges.u, true);
  assert(contract.tablePrivileges.length > 600);
  assert.deepEqual(contract.materialPolicyAdditions, []);
  for (const cluster of clusters) await assert.rejects(stat(cluster.root), { code: 'ENOENT' });
  console.log(JSON.stringify({ status: 'passed', imageNativePostgres18: true, postgresMinor, columnVersionOption: 'accepted', imageNativeR2: true, uid: 1001,
    network: 'none', readonlyRoot: true, backup, migration, smoke, candidateContractFromIsolatedDatabase: true,
    remoteDeployment: 'not_run' }));
} finally { for (const cluster of clusters) await cluster.dispose(); }
