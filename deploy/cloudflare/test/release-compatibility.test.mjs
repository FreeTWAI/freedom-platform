import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, symlinkSync, mkdirSync, readdirSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, after } from 'node:test';
import { checkMigrations } from '../lib/migrations.mjs';
import { loadManifest } from '../lib/manifest.mjs';
import { evaluateReleaseCompatibility, compatibilityLedgerDigest, migrationShapeSatisfied, INTERNAL_V2_SHAPE } from '../lib/release-compatibility.mjs';
import { run } from '../preflight.mjs';
import { DAG_MIGRATIONS, LEGACY_MIGRATIONS, MIGRATION_V2_GUARD } from '../../../packages/db/migration-plan.mjs';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const NOW = 1790899200000;
const CAPABILITIES = ['identity.passwordless-null-safe.v1', 'commerce.checkout-contact-retention.v1', 'commerce.hosted-checkout.v1','commerce.hosted-inventory-reservation.v1','commerce.hosted-payment.v1','commerce.hosted-supply-catalog.v1', 'community.guest-invitation-credit.v1', 'opensource.sharing-visibility.v1', 'platform.legacy.v1', 'work.explicit-wire.v1', 'avatar.asset-bridge.v1', 'work.personal-owner-acl.v1', 'work.private-human-result.v1', 'work.server-policy.v1'];
function fixture() {
  const scan = checkMigrations(join(ROOT, 'migrations'), loadManifest().database_defaults.migrations);
  const candidate = { source_sha: 'a'.repeat(40), artifact_sha256: 'b'.repeat(64) };
  const target = { environment: 'next', database_identity: 'synthetic-db', recovery_generation: '2' };
  const input = { schema: 'freedom.release-compatibility-request/v1', environment: 'next', candidate, enable_shapes: [] };
  const host = {
    schema: 'freedom.release-compatibility-host/v2', target, now_ms: NOW, max_age_ms: 30000,
    rollback_floor: { evidence_id: 'synthetic-retained-075', target: { ...target },
      schema_ledger: prefix(scan, 75).ledger, schema_ledger_digest: prefix(scan, 75).ledger_digest, capabilities: [] },
    rollback_floor_shapes: [], observation: {
      evidence_id: 'synthetic-observation', observed_at_ms: NOW - 1000, target: { ...target },
      schema_ledger: structuredClone(scan.ledger), schema_ledger_digest: scan.ledger_digest,
      enabled_shapes: [], written_shapes: [], active_releases: [{ ...candidate }], complete: true,
    },
    release_records: [{ ...candidate, evidence_id: 'synthetic-approval', status: 'approved', environments: ['next'],
      schema_ledger_digests: [scan.ledger_digest], capabilities: [...CAPABILITIES], approved_at_ms: NOW - 60000, expires_at_ms: NOW + 60000 }],
  };
  return { input, host, scan };
}
const evaluate = ({ input, host, scan }) => evaluateReleaseCompatibility(input, { host, scan });
const codes = (result) => result.issues.map((i) => i.code);
function prefix(value, last) {
  const rows = value.ledger.filter((r) => Number(r.name.slice(0, 3)) <= last);
  return { ...value, ledger: rows, ledger_digest: compatibilityLedgerDigest(rows) };
}

test('schema174 recognizes offer-photo history without reusing schema173 approvals',()=>{
  const f=fixtureAt(174),old=prefix(f.scan,173);
  assert.equal(f.scan.ledger.at(-1).name,'174_supply_offer_photos.sql');
  assert.equal(evaluate(f).status,'compatible');
  f.host.release_records[0].schema_ledger_digests=[old.ledger_digest];
  assert(codes(evaluate(f)).includes('release_schema_unsupported'));
  const changed=fixtureAt(174);changed.scan.ledger.at(-1).sha256='d'.repeat(64);changed.scan.ledger_digest=compatibilityLedgerDigest(changed.scan.ledger);
  assert(codes(evaluate(changed)).includes('schema_ledger_mismatch'));
  const renamed=fixtureAt(174);renamed.scan.ledger.at(-1).name='174_unreviewed.sql';renamed.scan.ledger_digest=compatibilityLedgerDigest(renamed.scan.ledger);
  assert.deepEqual(codes(evaluate(renamed)),['schema_unknown']);
  const future=fixtureAt(179);future.scan.ledger.push({name:'180_unreviewed.sql',sha256:'e'.repeat(64)});
  future.scan.ledger_digest=compatibilityLedgerDigest(future.scan.ledger);
  assert.deepEqual(codes(evaluate(future)),['schema_unknown']);
});
// Replacing slot 174 with 175 leaves a ledger gap; sequence validation rejects
// that gap before evaluating whether the migration identity is known.
test('schema174 rejects a gap before the unknown future migration',()=>{
  const f=fixtureAt(174);f.scan.ledger.at(-1).name='175_unreviewed.sql';
  f.scan.ledger_digest=compatibilityLedgerDigest(f.scan.ledger);
  assert.deepEqual(codes(evaluate(f)),['schema_ledger_invalid']);
});
test('retained offer-photo history preserves schema174 and its reader floor after the flag is off',()=>{
  const f=fixtureAt(174),shape='media.supply-offer-photo.asset.v1';
  f.host.observation.written_shapes=[shape];
  assert(evaluate(f).issues.some(i=>i.code==='release_capability_missing'&&i.capability===shape));
  f.host.release_records[0].capabilities.push(shape,'media.server-policy.v1');
  assert.equal(evaluate(f).status,'compatible');
  f.host.rollback_floor.schema_ledger=structuredClone(f.scan.ledger);f.host.rollback_floor.schema_ledger_digest=f.scan.ledger_digest;
  const old=prefix(f.scan,173);f.host.observation.schema_ledger=old.ledger;f.host.observation.schema_ledger_digest=old.ledger_digest;
  f.host.release_records[0].schema_ledger_digests.push(old.ledger_digest);
  assert(codes(evaluate(f)).includes('historical_schema_floor_mismatch'));
});

test('persisted historical avatar representation fences every old reader even after the feature is disabled',()=>{
 const f=fixture(),old={source_sha:'c'.repeat(40),artifact_sha256:'d'.repeat(64)};
 f.host.observation.written_shapes=['avatar.legacy-bytes.v1'];
 f.host.release_records[0].capabilities.push('avatar.legacy-bytes.v1');
 assert.equal(evaluate(f).status,'compatible');
 f.host.observation.active_releases.push(old);
 f.host.release_records.push({...structuredClone(f.host.release_records[0]),...old,evidence_id:'old-avatar-reader',capabilities:[...CAPABILITIES]});
 const result=evaluate(f);assert.equal(result.status,'incompatible');
 assert(result.issues.some(i=>i.code==='release_capability_missing'&&i.source_sha===old.source_sha&&i.capability==='avatar.legacy-bytes.v1'));
 assert.equal(result.deployment_authority,false);assert.equal(result.execution_authority,false);assert.equal(result.restore_proof,false);
});

test('retained avatar legacy capability preserves bridge dependency and schema111 without claiming written data',()=>{
 const f=fixture(),old=prefix(f.scan,110);
 f.host.rollback_floor.capabilities=['avatar.legacy-bytes.v1'];
 f.host.release_records[0].capabilities.push('avatar.legacy-bytes.v1');
 assert.equal(evaluate(f).status,'compatible');
 f.host.release_records[0].capabilities=f.host.release_records[0].capabilities.filter(c=>c!=='avatar.asset-bridge.v1');
 assert(evaluate(f).issues.some(i=>i.code==='release_capability_missing'&&i.capability==='avatar.asset-bridge.v1'));
 f.host.release_records[0].capabilities.push('avatar.asset-bridge.v1');
 f.host.observation.schema_ledger=old.ledger;f.host.observation.schema_ledger_digest=old.ledger_digest;
 f.host.release_records[0].schema_ledger_digests.push(old.ledger_digest);
 const result=evaluate(f);assert.equal(result.status,'incompatible');
 assert(result.issues.some(i=>i.code==='historical_shape_schema_missing'&&i.shape==='avatar.legacy-bytes.v1'));
});

test('ordinary avatar bridge does not acquire historical-byte reader capability from schema111 alone',()=>{
 const f=fixture();f.input.enable_shapes=['avatar.asset.v1'];
 const result=evaluate(f);assert.equal(result.status,'compatible');assert(!result.required_capabilities.includes('avatar.legacy-bytes.v1'));
});

test('exact current source/artifact, full ledger and synthetic host produce ONLY local compatibility', () => {
  const f = fixture();
  f.input.enable_shapes = ['avatar.asset.v1', 'work.private.v1', 'work.private-human-result.v1'];
  const result = evaluate(f);
  assert.equal(result.status, 'compatible');
  assert.deepEqual(result.issues, []);
  assert.equal(result.checked_releases, 1);
  assert.deepEqual(result.required_capabilities, CAPABILITIES.filter((c) => c !== 'work.server-policy.v1' || Number(f.scan.ledger.at(-1).name.slice(0, 3)) >= 85).sort());
  for (const flag of ['deployment_authority', 'execution_authority', 'restore_proof']) assert.equal(result[flag], false);
  assert.equal(f.host.release_records[0].capabilities.length, CAPABILITIES.length, 'caller data unchanged');
});

test('hosted offer schema recognition still requires exact ledger and independent release approval', () => {
  const filename='144_hosted_distribution_offers.sql', f=fixture();
  assert.equal(evaluate(f).status,'compatible');
  assert.equal(evaluate(f).deployment_authority,false);
  f.host.release_records[0].schema_ledger_digests=[prefix(f.scan,143).ledger_digest];
  assert(codes(evaluate(f)).includes('release_schema_unsupported'));
  const changed=fixture(); changed.scan.ledger.find(row=>row.name===filename).sha256='d'.repeat(64);
  changed.scan.ledger_digest=compatibilityLedgerDigest(changed.scan.ledger);
  assert(codes(evaluate(changed)).includes('schema_ledger_mismatch'));
  const renamed=fixture(); renamed.scan.ledger.find(row=>row.name===filename).name='144_unreviewed.sql';
  renamed.scan.ledger_digest=compatibilityLedgerDigest(renamed.scan.ledger);
  assert.deepEqual(codes(evaluate(renamed)),['schema_unknown']);
});

// Pin every evidence input to the schema under test, rather than the newest
// repository row. Retained floors remain explicit in each rollback assertion.
function fixtureAt(last) {
  const f=fixture(); f.scan=prefix(f.scan,last);
  f.host.observation.schema_ledger=structuredClone(f.scan.ledger);
  f.host.observation.schema_ledger_digest=f.scan.ledger_digest;
  f.host.release_records[0].schema_ledger_digests=[f.scan.ledger_digest];
  const floor=prefix(f.scan,75);
  f.host.rollback_floor.schema_ledger=structuredClone(floor.ledger);
  f.host.rollback_floor.schema_ledger_digest=floor.ledger_digest;
  return f;
}

test('schema167 recognition keeps schema166 approvals separate and rejects unknown AR ledger bytes', () => {
  const f = fixtureAt(167), old = prefix(f.scan, 166);
  assert.equal(f.scan.ledger.at(-1).name, '167_community_ar.sql');
  const current = evaluate(f);
  assert.equal(current.status, 'compatible');
  assert.deepEqual(current.required_shapes, []);
  for (const flag of ['deployment_authority', 'execution_authority', 'restore_proof']) assert.equal(current[flag], false);
  f.host.release_records[0].schema_ledger_digests = [old.ledger_digest];
  assert(codes(evaluate(f)).includes('release_schema_unsupported'));
  f.scan = old; f.host.observation.schema_ledger = old.ledger; f.host.observation.schema_ledger_digest = old.ledger_digest;
  assert.equal(evaluate(f).status, 'compatible', 'the exact schema166 release remains independently compatible');
  const changed = fixtureAt(167); changed.scan.ledger.at(-1).sha256 = 'd'.repeat(64);
  changed.scan.ledger_digest = compatibilityLedgerDigest(changed.scan.ledger);
  assert(codes(evaluate(changed)).includes('schema_ledger_mismatch'));
  const renamed = fixtureAt(167); renamed.scan.ledger.at(-1).name = '167_unreviewed.sql';
  renamed.scan.ledger_digest = compatibilityLedgerDigest(renamed.scan.ledger);
  assert.deepEqual(codes(evaluate(renamed)), ['schema_unknown']);
  const future = fixtureAt(167); future.scan.ledger.push({name: '168_unreviewed.sql', sha256: 'e'.repeat(64)});
  future.scan.ledger_digest = compatibilityLedgerDigest(future.scan.ledger);
  assert.deepEqual(codes(evaluate(future)), ['schema_unknown']);
});

test('retained schema167 cannot be erased by a schema166 restore or rollback plan', () => {
  const f = fixtureAt(167), old = prefix(f.scan, 166);
  f.host.rollback_floor.schema_ledger = structuredClone(f.scan.ledger);
  f.host.rollback_floor.schema_ledger_digest = f.scan.ledger_digest;
  f.host.observation.schema_ledger = old.ledger; f.host.observation.schema_ledger_digest = old.ledger_digest;
  f.host.release_records[0].schema_ledger_digests.push(old.ledger_digest);
  for (const scan of [f.scan, old]) {
    f.scan = scan;
    const result = evaluate(f);
    assert.equal(result.status, 'incompatible');
    assert(codes(result).includes('historical_schema_floor_mismatch'));
    for (const flag of ['deployment_authority', 'execution_authority', 'restore_proof']) assert.equal(result[flag], false);
  }
});

test('schema168 recognition keeps schema167 approvals separate and rejects unknown checkout ledger bytes', () => {
  const f = fixtureAt(168), old = prefix(f.scan, 167);
  assert.equal(f.scan.ledger.at(-1).name, '168_hosted_checkout_core.sql');
  const current = evaluate(f);
  assert.equal(current.status, 'compatible');
  assert.deepEqual(current.required_shapes, []);
  for (const flag of ['deployment_authority', 'execution_authority', 'restore_proof']) assert.equal(current[flag], false);
  f.host.release_records[0].schema_ledger_digests = [old.ledger_digest];
  assert(codes(evaluate(f)).includes('release_schema_unsupported'));
  f.scan = old; f.host.observation.schema_ledger = old.ledger; f.host.observation.schema_ledger_digest = old.ledger_digest;
  assert.equal(evaluate(f).status, 'compatible', 'the exact schema167 release remains independently compatible');
  const changed = fixtureAt(168); changed.scan.ledger.at(-1).sha256 = 'd'.repeat(64);
  changed.scan.ledger_digest = compatibilityLedgerDigest(changed.scan.ledger);
  assert(codes(evaluate(changed)).includes('schema_ledger_mismatch'));
  const renamed = fixtureAt(168); renamed.scan.ledger.at(-1).name = '168_unreviewed.sql';
  renamed.scan.ledger_digest = compatibilityLedgerDigest(renamed.scan.ledger);
  assert.deepEqual(codes(evaluate(renamed)), ['schema_unknown']);
  const future = fixtureAt(168); future.scan.ledger.push({name: '169_unreviewed.sql', sha256: 'e'.repeat(64)});
  future.scan.ledger_digest = compatibilityLedgerDigest(future.scan.ledger);
  assert.deepEqual(codes(evaluate(future)), ['schema_unknown']);
});

test('retained schema168 cannot be erased by a schema167 restore or rollback plan', () => {
  const f = fixtureAt(168), old = prefix(f.scan, 167);
  f.host.rollback_floor.schema_ledger = structuredClone(f.scan.ledger);
  f.host.rollback_floor.schema_ledger_digest = f.scan.ledger_digest;
  f.host.observation.schema_ledger = old.ledger; f.host.observation.schema_ledger_digest = old.ledger_digest;
  f.host.release_records[0].schema_ledger_digests.push(old.ledger_digest);
  for (const scan of [f.scan, old]) {
    f.scan = scan;
    const result = evaluate(f);
    assert.equal(result.status, 'incompatible');
    assert(codes(result).includes('historical_schema_floor_mismatch'));
    for (const flag of ['deployment_authority', 'execution_authority', 'restore_proof']) assert.equal(result[flag], false);
  }
});

test('schema169 recognition keeps schema168 approvals separate and rejects unknown provider setup ledger bytes', () => {
  const f = fixtureAt(169), old = prefix(f.scan, 168);
  assert.equal(f.scan.ledger.at(-1).name, '169_hosted_payment_core.sql');
  const current = evaluate(f);
  assert.equal(current.status, 'compatible');
  assert.deepEqual(current.required_shapes, []);
  for (const flag of ['deployment_authority', 'execution_authority', 'restore_proof']) assert.equal(current[flag], false);
  f.host.release_records[0].schema_ledger_digests = [old.ledger_digest];
  assert(codes(evaluate(f)).includes('release_schema_unsupported'));
  f.scan = old; f.host.observation.schema_ledger = old.ledger; f.host.observation.schema_ledger_digest = old.ledger_digest;
  assert.equal(evaluate(f).status, 'compatible', 'the exact schema168 release remains independently compatible');
  const changed = fixtureAt(169); changed.scan.ledger.at(-1).sha256 = 'd'.repeat(64);
  changed.scan.ledger_digest = compatibilityLedgerDigest(changed.scan.ledger);
  assert(codes(evaluate(changed)).includes('schema_ledger_mismatch'));
  const renamed = fixtureAt(169); renamed.scan.ledger.at(-1).name = '169_unreviewed.sql';
  renamed.scan.ledger_digest = compatibilityLedgerDigest(renamed.scan.ledger);
  assert.deepEqual(codes(evaluate(renamed)), ['schema_unknown']);
  const future = fixtureAt(169); future.scan.ledger.push({name: '170_unreviewed.sql', sha256: 'e'.repeat(64)});
  future.scan.ledger_digest = compatibilityLedgerDigest(future.scan.ledger);
  assert.deepEqual(codes(evaluate(future)), ['schema_unknown']);
});

test('schema170 adds settings without opening the fulfilment capability', () => {
  const f=fixtureAt(170), old=prefix(f.scan,169);
  assert.equal(f.scan.ledger.at(-1).name,'170_hosted_fulfilment.sql');
  const current=evaluate(f);
  assert.equal(current.status,'compatible');
  assert(!current.required_capabilities.includes('commerce.hosted-fulfilment.v1'));
  assert.deepEqual(current.required_shapes,[]);
  f.host.release_records[0].schema_ledger_digests=[old.ledger_digest];
  assert(codes(evaluate(f)).includes('release_schema_unsupported'));
  const renamed=fixtureAt(170);renamed.scan.ledger.at(-1).name='170_unreviewed.sql';
  renamed.scan.ledger_digest=compatibilityLedgerDigest(renamed.scan.ledger);
  assert.deepEqual(codes(evaluate(renamed)),['schema_unknown']);
  const changed=fixtureAt(170);changed.scan.ledger.at(-1).sha256='d'.repeat(64);
  changed.scan.ledger_digest=compatibilityLedgerDigest(changed.scan.ledger);
  assert(codes(evaluate(changed)).includes('schema_ledger_mismatch'));
});

test('retained schema169 cannot be erased by a schema168 restore or rollback plan', () => {
  const f = fixtureAt(169), old = prefix(f.scan, 168);
  f.host.rollback_floor.schema_ledger = structuredClone(f.scan.ledger);
  f.host.rollback_floor.schema_ledger_digest = f.scan.ledger_digest;
  f.host.observation.schema_ledger = old.ledger; f.host.observation.schema_ledger_digest = old.ledger_digest;
  f.host.release_records[0].schema_ledger_digests.push(old.ledger_digest);
  for (const scan of [f.scan, old]) {
    f.scan = scan;
    const result = evaluate(f);
    assert.equal(result.status, 'incompatible');
    assert(codes(result).includes('historical_schema_floor_mismatch'));
    for (const flag of ['deployment_authority', 'execution_authority', 'restore_proof']) assert.equal(result[flag], false);
  }
});

test('077 floor rejects old Work row-spread binary before any private writes', () => {
  const f = fixture();
  f.host.release_records[0].capabilities = ['platform.legacy.v1'];
  assert.equal(evaluate(f).status, 'incompatible');
  assert.ok(evaluate(f).issues.some((i) => i.capability === 'work.explicit-wire.v1'));
  const old = prefix(f.scan, 75);
  f.scan = old; f.host.observation.schema_ledger = old.ledger; f.host.observation.schema_ledger_digest = old.ledger_digest;
  f.host.release_records[0].schema_ledger_digests = [old.ledger_digest];
  assert.equal(evaluate(f).status, 'compatible', '075 is not given a fabricated 077 floor');
});

test('every mixed-version active binary, not only candidate, must meet the floor', () => {
  const f = fixture();
  const old = { source_sha: 'c'.repeat(40), artifact_sha256: 'd'.repeat(64) };
  f.host.observation.active_releases.push(old);
  f.host.release_records.push({ ...f.host.release_records[0], ...old, capabilities: ['platform.legacy.v1'] });
  const result = evaluate(f);
  assert.equal(result.status, 'incompatible');
  assert.equal(result.checked_releases, 2);
  assert.ok(result.issues.some((i) => i.source_sha === old.source_sha && i.capability === 'work.explicit-wire.v1'));
});

for (const source of ['enable_shapes', 'enabled_shapes', 'written_shapes', 'rollback_floor_shapes']) {
  test(`${source} adds requirements; disabling writes never subtracts persisted rollback floors`, () => {
    const f = fixture();
    const container = source === 'enable_shapes' ? f.input : source === 'rollback_floor_shapes' ? f.host : f.host.observation;
    container[source] = ['avatar.asset.v1', 'work.private-human-result.v1'];
    f.host.release_records[0].capabilities = ['identity.passwordless-null-safe.v1', 'commerce.checkout-contact-retention.v1', 'commerce.hosted-checkout.v1','commerce.hosted-inventory-reservation.v1','commerce.hosted-payment.v1','commerce.hosted-supply-catalog.v1', 'community.guest-invitation-credit.v1', 'opensource.sharing-visibility.v1', 'platform.legacy.v1', 'work.explicit-wire.v1'];
    const result = evaluate(f);
    assert.equal(result.status, 'incompatible');
    for (const capability of ['avatar.asset-bridge.v1', 'work.personal-owner-acl.v1', 'work.private-human-result.v1']) {
      assert.ok(result.issues.some((i) => i.capability === capability), capability);
    }
  });
}

for (const [name, mutate, code] of [
  ['missing host', (f) => { f.host = undefined; }, 'trusted_host_required'],
  ['candidate approvals rejected', (f) => { f.input.capabilities = CAPABILITIES; }, 'request_invalid'],
  ['candidate clock rejected', (f) => { f.input.now_ms = NOW; }, 'request_invalid'],
  ['wrong source', (f) => { f.input.candidate.source_sha = 'e'.repeat(40); }, 'release_approval_missing'],
  ['wrong artifact', (f) => { f.input.candidate.artifact_sha256 = 'e'.repeat(64); }, 'release_approval_missing'],
  ['withdrawn', (f) => { f.host.release_records[0].status = 'withdrawn'; }, 'release_withdrawn'],
  ['expired approval', (f) => { f.host.release_records[0].expires_at_ms = NOW; }, 'release_approval_stale'],
  ['future approval', (f) => { f.host.release_records[0].approved_at_ms = NOW + 1; }, 'release_approval_stale'],
  ['stale observation', (f) => { f.host.observation.observed_at_ms = NOW - 30001; }, 'observation_stale'],
  ['future observation', (f) => { f.host.observation.observed_at_ms = NOW + 1; }, 'observation_stale'],
  ['wrong environment', (f) => { f.host.observation.target.environment = 'staging-next'; }, 'target_mismatch'],
  ['wrong database', (f) => { f.host.observation.target.database_identity = 'other-db'; }, 'target_mismatch'],
  ['old recovery generation', (f) => { f.host.observation.target.recovery_generation = '1'; }, 'target_mismatch'],
  ['incomplete observation', (f) => { f.host.observation.complete = false; }, 'observation_incomplete'],
  ['empty active list', (f) => { f.host.observation.active_releases = []; }, 'observation_incomplete'],
  ['duplicate approval', (f) => { f.host.release_records.push(f.host.release_records[0]); }, 'release_evidence_invalid'],
  ['wrong approval environment', (f) => { f.host.release_records[0].environments = ['staging-next']; }, 'release_environment_mismatch'],
  ['unknown execution shape', (f) => { f.input.enable_shapes = ['execution.run.v1']; }, 'request_invalid'],
  ['unknown stored shape', (f) => { f.host.observation.written_shapes = ['future.media.v1']; }, 'host_evidence_invalid'],
  ['unknown execution capability', (f) => { f.host.release_records[0].capabilities.push('execution.authorized.v1'); }, 'host_evidence_invalid'],
  ['full ledger approval missing', (f) => { f.host.release_records[0].schema_ledger_digests = ['f'.repeat(64)]; }, 'release_schema_unsupported'],
  ['host provenance absent', (f) => { delete f.host.observation.evidence_id; }, 'host_evidence_invalid'],
]) {
  test(`fail closed: ${name}`, () => {
    const f = fixture(); mutate(f);
    const result = evaluate(f);
    assert.notEqual(result.status, 'compatible'); assert.ok(codes(result).includes(code), JSON.stringify(result));
  });
}

test('schema ledger compares exact SQL digests, names, order and known gap22', () => {
  for (const mutation of [
    (rows) => { rows[0].sha256 = 'f'.repeat(64); },
    (rows) => { rows[0].name = '001_fake.sql'; },
    (rows) => { rows.splice(1, 1); },
    (rows) => { [rows[0], rows[1]] = [rows[1], rows[0]]; },
    (rows) => { rows.splice(21, 0, { name: '022_invented.sql', sha256: 'e'.repeat(64) }); },
  ]) {
    const f = fixture(); mutation(f.host.observation.schema_ledger);
    f.host.observation.schema_ledger_digest = compatibilityLedgerDigest(f.host.observation.schema_ledger);
    assert.notEqual(evaluate(f).status, 'compatible');
  }
});

test('migrating prefix checks BOTH current and planned schema for every consumer', () => {
  const f = fixture(); const old = prefix(f.scan, 75);
  f.host.observation.schema_ledger = old.ledger; f.host.observation.schema_ledger_digest = old.ledger_digest;
  assert.ok(codes(evaluate(f)).includes('release_schema_unsupported'));
  f.host.release_records[0].schema_ledger_digests.push(old.ledger_digest);
  assert.equal(evaluate(f).status, 'compatible');
});

test('editorial and scoped-chat migrations preserve host approval and authority boundaries', () => {
  const f = fixture();
  assert.deepEqual(f.scan.ledger.filter(row => /^(112|113)_/.test(row.name)).map(row => row.name), ['112_member_card_editorial.sql', '113_chat_stickers_replies.sql']);
  const result = evaluate(f);
  assert.equal(result.status, 'compatible');
  assert.deepEqual(result.required_capabilities, ['commerce.checkout-contact-retention.v1', 'commerce.hosted-checkout.v1','commerce.hosted-inventory-reservation.v1','commerce.hosted-payment.v1','commerce.hosted-supply-catalog.v1', 'community.guest-invitation-credit.v1', 'identity.passwordless-null-safe.v1', 'opensource.sharing-visibility.v1', 'platform.legacy.v1', 'work.explicit-wire.v1']);
  for (const field of ['deployment_authority', 'execution_authority', 'restore_proof']) assert.equal(result[field], false);
  for (const filename of ['112_member_card_editorial.sql', '113_chat_stickers_replies.sql']) {
    const renamed = fixture();
    renamed.scan.ledger.find(row => row.name === filename).name = filename.replace('.sql', '_unreviewed.sql');
    renamed.scan.ledger_digest = compatibilityLedgerDigest(renamed.scan.ledger);
    assert.deepEqual(codes(evaluate(renamed)), ['schema_unknown']);
    const changed = fixture();
    changed.scan.ledger.find(row => row.name === filename).sha256 = 'd'.repeat(64);
    changed.scan.ledger_digest = compatibilityLedgerDigest(changed.scan.ledger);
    assert.notEqual(evaluate(changed).status, 'compatible');
    assert(codes(evaluate(changed)).includes('schema_ledger_mismatch'));
  }
});

test('preparation and OpenRouter migrations require exact ledger bytes and independent host approval', () => {
  const f = fixture();
  assert.deepEqual(f.scan.ledger.filter(row => /^(114|115)_/.test(row.name)).map(row => row.name), ['114_credential_ingest_preparations.sql', '115_openrouter_byok.sql']);
  const result = evaluate(f);
  assert.equal(result.status, 'compatible');
  for (const field of ['deployment_authority', 'execution_authority', 'restore_proof']) assert.equal(result[field], false);
  for (const filename of ['114_credential_ingest_preparations.sql', '115_openrouter_byok.sql']) {
    const renamed = fixture();
    renamed.scan.ledger.find(row => row.name === filename).name = filename.replace('.sql', '_unreviewed.sql');
    renamed.scan.ledger_digest = compatibilityLedgerDigest(renamed.scan.ledger);
    assert.deepEqual(codes(evaluate(renamed)), ['schema_unknown']);
    const changed = fixture();
    changed.scan.ledger.find(row => row.name === filename).sha256 = 'd'.repeat(64);
    changed.scan.ledger_digest = compatibilityLedgerDigest(changed.scan.ledger);
    assert(codes(evaluate(changed)).includes('schema_ledger_mismatch'));
  }
  f.host.release_records[0].schema_ledger_digests = [prefix(f.scan, 113).ledger_digest];
  assert(codes(evaluate(f)).includes('release_schema_unsupported'));
});

test('social writer floor recognition does not grant schema or deployment approval', () => {
  const filename = '116_social_thumbnail_writer_floor.sql', f = fixture();
  assert.equal(f.scan.ledger.filter(row => row.name === filename).length, 1);
  const result = evaluate(f);
  assert.equal(result.status, 'compatible');
  for (const field of ['deployment_authority', 'execution_authority', 'restore_proof']) assert.equal(result[field], false);
  f.host.release_records[0].schema_ledger_digests = [prefix(f.scan, 115).ledger_digest];
  assert(codes(evaluate(f)).includes('release_schema_unsupported'));
  const changed = fixture();
  changed.scan.ledger.find(row => row.name === filename).sha256 = 'd'.repeat(64);
  changed.scan.ledger_digest = compatibilityLedgerDigest(changed.scan.ledger);
  assert(codes(evaluate(changed)).includes('schema_ledger_mismatch'));
  const renamed = fixture();
  renamed.scan.ledger.find(row => row.name === filename).name = '116_unreviewed.sql';
  renamed.scan.ledger_digest = compatibilityLedgerDigest(renamed.scan.ledger);
  assert.deepEqual(codes(evaluate(renamed)), ['schema_unknown']);
});

test('machine admission schema still requires independently approved release and ledger', () => {
  const filename = '117_machine_text_execution.sql', f = fixture();
  assert.equal(f.scan.ledger.filter(row => row.name === filename).length, 1);
  const result = evaluate(f);
  assert.equal(result.status, 'compatible');
  for (const field of ['deployment_authority', 'execution_authority', 'restore_proof']) assert.equal(result[field], false);
  f.host.release_records[0].schema_ledger_digests = [prefix(f.scan, 116).ledger_digest];
  assert(codes(evaluate(f)).includes('release_schema_unsupported'));
  const changed = fixture();
  changed.scan.ledger.find(row => row.name === filename).sha256 = 'd'.repeat(64);
  changed.scan.ledger_digest = compatibilityLedgerDigest(changed.scan.ledger);
  assert(codes(evaluate(changed)).includes('schema_ledger_mismatch'));
  const renamed = fixture();
  renamed.scan.ledger.find(row => row.name === filename).name = '117_unreviewed.sql';
  renamed.scan.ledger_digest = compatibilityLedgerDigest(renamed.scan.ledger);
  assert.deepEqual(codes(evaluate(renamed)), ['schema_unknown']);
});

test('site authority persistence fences old readers after creation is disabled', () => {
  const shape = 'commerce.shop-service-authority.v1';
  for (const source of ['enable_shapes', 'enabled_shapes', 'written_shapes', 'rollback_floor_shapes']) {
    const f = fixture();
    if (source === 'enable_shapes') f.input[source] = [shape];
    else if (source === 'rollback_floor_shapes') f.host[source] = [shape];
    else f.host.observation[source] = [shape];
    assert(evaluate(f).issues.some(i => i.code === 'release_capability_missing' && i.capability === shape), source);
    f.host.release_records[0].capabilities.push(shape);
    const result = evaluate(f); assert.equal(result.status, 'compatible', JSON.stringify(result));
    assert.equal(result.execution_authority, false); assert.equal(result.deployment_authority, false);
    const old = {source_sha:'c'.repeat(40),artifact_sha256:'d'.repeat(64)};
    f.host.observation.active_releases.push(old);
    f.host.release_records.push({...structuredClone(f.host.release_records[0]),...old,capabilities:[...CAPABILITIES]});
    assert(evaluate(f).issues.some(i => i.code === 'release_capability_missing' && i.source_sha === old.source_sha && i.capability === shape), source);
  }
});
test('site authority shape requires schema118 and exact independently approved ledger', () => {
  const f = fixture(), shape = 'commerce.shop-service-authority.v1', filename = '118_shop_service_identity.sql';
  assert.equal(f.scan.ledger.filter(row => row.name === filename).length, 1);
  f.host.release_records[0].schema_ledger_digests = [prefix(f.scan, 117).ledger_digest];
  assert(codes(evaluate(f)).includes('release_schema_unsupported'));
  const changed = fixture(); changed.scan.ledger.find(row => row.name === filename).sha256 = 'd'.repeat(64);
  changed.scan.ledger_digest = compatibilityLedgerDigest(changed.scan.ledger);
  assert(codes(evaluate(changed)).includes('schema_ledger_mismatch'));
  const old = fixture(); old.scan = prefix(old.scan, 117); old.input.enable_shapes = [shape];
  old.host.observation.schema_ledger = old.scan.ledger; old.host.observation.schema_ledger_digest = old.scan.ledger_digest;
  old.host.release_records[0].schema_ledger_digests = [old.scan.ledger_digest]; old.host.release_records[0].capabilities.push(shape);
  assert(codes(evaluate(old)).includes('shape_schema_missing'));
});

test('schema extension is unavailable until its exact known migration rule is reviewed', () => {
  const f = fixture();
  const next = Number(f.scan.ledger.at(-1).name.slice(0, 3)) + 1;
  f.scan.ledger.push({ name: `${String(next).padStart(3, '0')}_unknown.sql`, sha256: 'd'.repeat(64) });
  f.scan.ledger_digest = compatibilityLedgerDigest(f.scan.ledger);
  assert.deepEqual(codes(evaluate(f)), ['schema_unknown']);
});

test('085 requires current server-policy support for private shapes, but never activates private writes', () => {
  for (const source of ['enable_shapes', 'enabled_shapes', 'written_shapes', 'rollback_floor_shapes']) {
    const f = fixture();
    f.scan = prefix(f.scan, 85); // Keep this historical085 vector stable as later migrations arrive.
    f.scan.ledger_digest = compatibilityLedgerDigest(f.scan.ledger);
    f.host.observation.schema_ledger = structuredClone(f.scan.ledger); f.host.observation.schema_ledger_digest = f.scan.ledger_digest;
    f.host.release_records[0].schema_ledger_digests = [f.scan.ledger_digest];
    f.host.release_records[0].capabilities = CAPABILITIES.filter((c) => c !== 'work.server-policy.v1');
    assert.equal(evaluate(f).status, 'compatible', 'schema alone does not activate private persistence');
    const container = source === 'enable_shapes' ? f.input : source === 'rollback_floor_shapes' ? f.host : f.host.observation;
    container[source] = ['work.private-human-result.v1'];
    assert.ok(evaluate(f).issues.some((i) => i.capability === 'work.server-policy.v1'), source);
    f.host.release_records[0].capabilities.push('work.server-policy.v1');
    assert.equal(evaluate(f).status, 'compatible');
  }
});

test('new shape cannot be enabled or observed before its migration', () => {
  const f = fixture(); const old = prefix(f.scan, 75);
  f.scan = old; f.host.observation.schema_ledger = old.ledger; f.host.observation.schema_ledger_digest = old.ledger_digest;
  f.host.release_records[0].schema_ledger_digests = [old.ledger_digest];
  f.input.enable_shapes = ['avatar.asset.v1']; f.host.observation.written_shapes = ['work.private-human-result.v1'];
  const result = evaluate(f);
  assert.ok(codes(result).includes('shape_schema_missing'));
  assert.ok(codes(result).includes('observed_shape_schema_missing'));
});

test('retained085 ledger and policy floor reject restored084 even with matching local approvals', () => {
  const f = fixture();
  f.host.rollback_floor.schema_ledger = structuredClone(f.scan.ledger);
  f.host.rollback_floor.schema_ledger_digest = f.scan.ledger_digest;
  f.host.rollback_floor.capabilities = ['work.server-policy.v1'];
  f.scan = prefix(f.scan, 84);
  f.host.observation.schema_ledger = structuredClone(f.scan.ledger);
  f.host.observation.schema_ledger_digest = f.scan.ledger_digest;
  f.host.release_records[0].schema_ledger_digests = [f.scan.ledger_digest];
  f.host.release_records[0].capabilities = CAPABILITIES.filter((c) => c !== 'work.server-policy.v1');
  f.host.rollback_floor_shapes = ['work.private-human-result.v1'];
  const result = evaluate(f);
  assert.equal(result.status, 'incompatible');
  assert.ok(codes(result).includes('historical_schema_floor_mismatch'));
  assert.ok(result.issues.some(i => i.capability === 'work.server-policy.v1'));
  assert.equal(result.restore_proof, false, 'a separate historical schema/policy-aware restore gate remains mandatory');
  assert.equal(result.deployment_authority, false);
  assert.ok(result.required_capabilities.includes('work.private-human-result.v1'), 'shape history is still required');
});

test('host-v1, absent/null/empty retained floor never receive an empty-history default', () => {
  for (const mutate of [f => { f.host.schema = 'freedom.release-compatibility-host/v1'; },
    f => { delete f.host.rollback_floor; }, f => { f.host.rollback_floor = null; }, f => { f.host.rollback_floor = {}; }]) {
    const f = fixture(); mutate(f); const result = evaluate(f);
    assert.equal(result.status, 'unavailable'); assert.equal(result.restore_proof, false);
  }
});

test('retained full ledger requires exact SQL bytes, names, order and digest even when current ledgers agree', () => {
  for (const mutate of [rows => { rows[0].sha256 = 'f'.repeat(64); }, rows => { rows[0].name = '001_changed.sql'; },
    rows => { rows.splice(1, 1); }, rows => { [rows[0], rows[1]] = [rows[1], rows[0]]; }]) {
    const f = fixture(); mutate(f.host.rollback_floor.schema_ledger);
    f.host.rollback_floor.schema_ledger_digest = compatibilityLedgerDigest(f.host.rollback_floor.schema_ledger);
    assert.notEqual(evaluate(f).status, 'compatible');
  }
  const f = fixture(); f.host.rollback_floor.schema_ledger_digest = 'f'.repeat(64);
  assert.deepEqual(codes(evaluate(f)), ['schema_ledger_invalid']);
});

test('current schema below retained floor is incompatible even if planned migrations would repair it', () => {
  const f = fixture(); f.host.rollback_floor.schema_ledger = structuredClone(f.scan.ledger);
  f.host.rollback_floor.schema_ledger_digest = f.scan.ledger_digest;
  const old = prefix(f.scan, 84); f.host.observation.schema_ledger = old.ledger; f.host.observation.schema_ledger_digest = old.ledger_digest;
  f.host.release_records[0].schema_ledger_digests.push(old.ledger_digest);
  assert.deepEqual(codes(evaluate(f)), ['historical_schema_floor_mismatch']);
});

test('retained shape independently constrains current schema even when the separate ledger floor is lower', () => {
  for (const shape of ['avatar.asset.v1','work.private.v1','work.private-human-result.v1']) {
    const f = fixture(), old = prefix(f.scan,75);
    f.host.rollback_floor_shapes = [shape]; // Explicit retained075 ledger remains unchanged.
    f.host.observation.schema_ledger = old.ledger; f.host.observation.schema_ledger_digest = old.ledger_digest;
    f.host.release_records[0].schema_ledger_digests.push(old.ledger_digest);
    const bad = evaluate(f);
    assert.equal(bad.status,'incompatible');
    assert.ok(bad.issues.some(issue => issue.code === 'historical_shape_schema_missing' && issue.shape === shape));
    // Independent lower ledger and higher shape components are not inherently
    // contradictory: their conservative union is satisfiable by current085.
    f.host.observation.schema_ledger = structuredClone(f.scan.ledger);
    f.host.observation.schema_ledger_digest = f.scan.ledger_digest;
    assert.equal(evaluate(f).status,'compatible');
    assert.equal(evaluate(f).restore_proof,false);
  }
});

test('historical capability floor survives disabled/empty shapes for every mixed active and candidate binary', () => {
  for (const missing of ['active', 'candidate']) {
    const f = fixture(), other = { source_sha: 'c'.repeat(40), artifact_sha256: 'd'.repeat(64) };
    f.host.observation.active_releases = [other];
    f.host.release_records.push({ ...structuredClone(f.host.release_records[0]), ...other });
    f.host.rollback_floor.capabilities = ['work.server-policy.v1'];
    f.host.release_records[missing === 'candidate' ? 0 : 1].capabilities = ['identity.passwordless-null-safe.v1', 'commerce.checkout-contact-retention.v1', 'commerce.hosted-checkout.v1','commerce.hosted-inventory-reservation.v1','commerce.hosted-payment.v1','commerce.hosted-supply-catalog.v1', 'community.guest-invitation-credit.v1', 'opensource.sharing-visibility.v1', 'platform.legacy.v1','work.explicit-wire.v1'];
    const result = evaluate(f); assert.equal(result.status, 'incompatible'); assert.equal(result.checked_releases, 2);
    assert.ok(result.issues.some(i => i.capability === 'work.server-policy.v1'));
  }
});

test('retained target lineage cannot be silently moved across databases or environments', () => {
  for (const [field, value] of [['environment','staging-next'],['database_identity','synthetic-restored-db']]) {
    const f = fixture(); f.host.rollback_floor.target[field] = value;
    assert.deepEqual(codes(evaluate(f)), ['historical_target_mismatch']);
  }
});

test('recovery comparison is exact beyond safe integers and increasing generation never removes retained capabilities', () => {
  const f = fixture(); f.host.rollback_floor.target.recovery_generation = '9007199254740993';
  f.host.target.recovery_generation = f.host.observation.target.recovery_generation = '9007199254740992';
  assert.deepEqual(codes(evaluate(f)), ['historical_recovery_regression']);
  f.host.target.recovery_generation = f.host.observation.target.recovery_generation = '9007199254740994';
  f.host.rollback_floor.capabilities = ['work.server-policy.v1'];
  f.host.release_records[0].capabilities = ['identity.passwordless-null-safe.v1', 'commerce.checkout-contact-retention.v1', 'commerce.hosted-checkout.v1','commerce.hosted-inventory-reservation.v1','commerce.hosted-payment.v1','commerce.hosted-supply-catalog.v1', 'community.guest-invitation-credit.v1', 'opensource.sharing-visibility.v1', 'platform.legacy.v1','work.explicit-wire.v1'];
  assert.ok(evaluate(f).issues.some(i => i.capability === 'work.server-policy.v1'));
  f.host.release_records[0].capabilities.push('work.server-policy.v1');
  assert.equal(evaluate(f).status, 'compatible'); assert.equal(evaluate(f).restore_proof, false);
});

test('floor source remains external: candidate override, unknown capabilities and malformed floor data fail closed', () => {
  for (const mutate of [f => { f.input.rollback_floor = f.host.rollback_floor; },
    f => { f.host.rollback_floor.capabilities = ['execution.authorized.v1']; },
    f => { f.host.rollback_floor.capabilities = ['work.server-policy.v1','work.server-policy.v1']; },
    f => { f.host.rollback_floor.target.recovery_generation += '\n'; },
    f => { f.host.rollback_floor.evidence_id = 'x'.repeat(161); },
    f => { f.host.rollback_floor.schema_ledger = []; }]) {
    const f = fixture(); mutate(f); assert.equal(evaluate(f).status, 'unavailable');
  }
});

test('data boundary rejects accessors, functions, sparse arrays, cycles, oversized data and trailing delimiters', () => {
  let invoked = 0;
  const cases = [
    (f) => { Object.defineProperty(f.input, 'candidate', { enumerable: true, get() { invoked++; return {}; } }); },
    (f) => { f.input.toJSON = () => { invoked++; return {}; }; },
    (f) => { f.input.enable_shapes = [, 'avatar.asset.v1']; },
    (f) => { f.input.enable_shapes = f.input; },
    (f) => { f.input.extra = 'x'.repeat(16385); },
    (f) => { f.input.candidate.source_sha += '\n'; },
    (f) => { f.host.target.recovery_generation += '\r'; },
  ];
  for (const mutate of cases) { const f = fixture(); mutate(f); assert.notEqual(evaluate(f).status, 'compatible'); }
  assert.equal(invoked, 0);
});

test('CLI concretely uses scanner and host port; no host fails, all propagates requested failure', async (t) => {
  const f = fixture();
  const dir = mkdtempSync(join(tmpdir(), 'fp-release-compatibility-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'request.json'); writeFileSync(path, JSON.stringify(f.input));
  const flags = ['--compatibility-input', path];
  let result = await run(['compatibility', ...flags]);
  assert.equal(result.code, 1); assert.equal(JSON.parse(result.output).compatibility.status, 'unavailable');
  result = await run(['compatibility', ...flags], { compatibilityHost: f.host });
  assert.equal(result.code, 0); assert.equal(JSON.parse(result.output).compatibility.status, 'compatible');
  result = await run(['all', ...flags]); assert.equal(result.code, 1);
  result = await run(['all']); assert.equal(result.code, 0); assert.equal(JSON.parse(result.output).compatibility, undefined);
  assert.equal((await run(['compatibility', ...flags, '--execute'], { compatibilityHost: f.host })).code, 3);
  await assert.rejects(run(['compatibility', ...flags, '--trust-host', path]), /Unknown option/);
  await assert.rejects(run(['manifest', ...flags]), /only valid/);
});

test('CLI never executes candidate JSON and rejects duplicates, nonregular input and unbounded bytes', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'fp-release-input-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'request.json');
  for (const body of ['{"schema":"x","schema":"y"}', 'x'.repeat(16385), 'export default (()=>{throw Error("private-marker")})()']) {
    writeFileSync(path, body);
    const result = await run(['compatibility', '--compatibility-input', path]);
    assert.equal(result.code, 2); assert.doesNotMatch(result.output, /private-marker|export default/);
  }
  symlinkSync(path, join(dir, 'link.json'));
  assert.equal((await run(['compatibility', '--compatibility-input', join(dir, 'link.json')])).code, 2);
  assert.equal((await run(['compatibility', '--compatibility-input', resolve(dir, 'missing.json')])).code, 2);
});

test('096 broker bridge compatibility requires exact lineage and retained dependencies without granting execution', () => {
  const f=fixture();assert.equal(f.scan.ok,true);
  // Keep the original096 lineage vector stable as later reviewed migrations arrive.
  f.scan={...prefix(f.scan,96),last:'096_model_broker_authorizations.sql'};
  f.host.observation.schema_ledger=f.scan.ledger;f.host.observation.schema_ledger_digest=f.scan.ledger_digest;
  f.host.release_records[0].schema_ledger_digests=[f.scan.ledger_digest];
  assert.equal(f.scan.ledger.at(-1).name,'096_model_broker_authorizations.sql');
  const bridgeCapabilities=['execution.model-broker-bridge.v1','execution.model-credential-custody.v1','execution.model-text-step.v1',
    'work.private-model-result.v1','work.private-human-result.v1','execution.member-prerequisites.v1','execution.member-run-record.v1',
    'execution.runtime-enrollment.v1','execution.agent-connection-record.v1','execution.bootstrap-status.v1','execution.bootstrap-session.v1'];
  f.host.release_records[0].capabilities=[...CAPABILITIES,...bridgeCapabilities.filter(c=>!CAPABILITIES.includes(c))];
  f.input.enable_shapes=['execution.model-broker-bridge.v1'];
  let result=evaluate(f);assert.equal(result.status,'compatible');assert(result.required_capabilities.includes('execution.model-broker-bridge.v1'));
  for(const key of ['deployment_authority','execution_authority','restore_proof'])assert.equal(result[key],false);
  f.host.release_records[0].capabilities=f.host.release_records[0].capabilities.filter(c=>c!=='execution.model-broker-bridge.v1');
  assert(evaluate(f).issues.some(i=>i.capability==='execution.model-broker-bridge.v1'));
  f.input.enable_shapes=[];f.host.rollback_floor.capabilities=['execution.model-broker-bridge.v1'];
  assert(evaluate(f).issues.some(i=>i.capability==='execution.model-broker-bridge.v1'));
  const old=prefix(f.scan,95);f.scan=old;f.host.observation.schema_ledger=old.ledger;f.host.observation.schema_ledger_digest=old.ledger_digest;
  f.host.release_records[0].schema_ledger_digests=[old.ledger_digest];f.host.rollback_floor.capabilities=[];f.input.enable_shapes=['execution.model-broker-bridge.v1'];
  assert(evaluate(f).issues.some(i=>i.code==='shape_schema_missing'));
});

const preparationCapability = 'execution.model-credential-preparation.v1';
const openRouterCapability = 'execution.openrouter-selection.v1';
const persistedProfileCapabilities = [preparationCapability, openRouterCapability,
  'execution.model-credential-ingest.v1', 'execution.model-credential-custody.v1',
  'execution.member-prerequisites.v1', 'execution.member-run-record.v1',
  'execution.runtime-enrollment.v1', 'execution.agent-connection-record.v1',
  'execution.bootstrap-status.v1', 'execution.bootstrap-session.v1'];
function persistedFixture() {
  const f = fixture();
  f.host.release_records[0].capabilities = [...new Set([...CAPABILITIES, ...persistedProfileCapabilities])];
  return f;
}
for (const [shape, migration, dependency] of [
  [preparationCapability, 114, 'execution.model-credential-ingest.v1'],
  [openRouterCapability, 115, 'execution.member-prerequisites.v1'],
]) {
  for (const source of ['enable_shapes', 'enabled_shapes', 'written_shapes', 'rollback_floor_shapes', 'capabilities']) {
    test(`${shape}: ${source} fences both candidate and mixed old consumer`, () => {
      const f = persistedFixture();
      const container = source === 'enable_shapes' ? f.input : source === 'rollback_floor_shapes' ? f.host
        : source === 'capabilities' ? f.host.rollback_floor : f.host.observation;
      container[source] = [shape];
      assert.equal(evaluate(f).status, 'compatible');
      const old = {source_sha: 'c'.repeat(40), artifact_sha256: 'd'.repeat(64)};
      f.host.observation.active_releases.push(old);
      f.host.release_records.push({...structuredClone(f.host.release_records[0]), ...old, evidence_id: 'old-reader'});
      for (const index of [0, 1]) {
        for (const missing of [shape, dependency]) {
          const record = f.host.release_records[index], saved = record.capabilities;
          record.capabilities = saved.filter(c => c !== missing);
          const result = evaluate(f);
          assert(result.issues.some(i => i.code === 'release_capability_missing' && i.capability === missing && i.source_sha === record.source_sha));
          for (const key of ['deployment_authority', 'execution_authority', 'restore_proof']) assert.equal(result[key], false);
          record.capabilities = saved;
        }
      }
    });
  }
  test(`${shape}: retained history rejects a restored pre-profile schema`, () => {
    for (const source of ['written_shapes', 'rollback_floor_shapes', 'capabilities']) {
      const f = persistedFixture(), old = prefix(f.scan, migration - 1);
      f.scan = old;
      f.host.observation.schema_ledger = old.ledger;
      f.host.observation.schema_ledger_digest = old.ledger_digest;
      f.host.release_records[0].schema_ledger_digests = [old.ledger_digest];
      const container = source === 'capabilities' ? f.host.rollback_floor : source === 'rollback_floor_shapes' ? f.host : f.host.observation;
      container[source] = [shape];
      const result = evaluate(f);
      assert(result.issues.some(i => i.code === 'shape_schema_missing' && i.shape === shape));
      assert(result.issues.some(i => i.code === (source === 'written_shapes' ? 'observed_shape_schema_missing' : 'historical_shape_schema_missing') && i.shape === shape));
    }
  });
}
test('114 fences generic ingest writers while schema alone does not assert OpenRouter state', () => {
  const f = persistedFixture();
  f.input.enable_shapes = ['execution.model-credential-ingest.v1'];
  f.host.release_records[0].capabilities = f.host.release_records[0].capabilities.filter(c => c !== preparationCapability);
  assert(evaluate(f).issues.some(i => i.capability === preparationCapability));
  f.input.enable_shapes = [];
  assert.equal(evaluate(f).status, 'compatible');
  assert(!evaluate(f).required_capabilities.includes(openRouterCapability));
  const old = prefix(f.scan, 113);
  f.scan = old; f.host.observation.schema_ledger = old.ledger;
  f.host.observation.schema_ledger_digest = old.ledger_digest;
  f.host.release_records[0].schema_ledger_digests = [old.ledger_digest];
  f.input.enable_shapes = ['execution.model-credential-ingest.v1'];
  assert.equal(evaluate(f).status, 'compatible', 'original pre-114 ingest contract remains representable');
});


const NODE_A = 'v2_20261005T000000001Z_0000000000000001_alpha.sql';
const NODE_B = 'v2_20261005T000000002Z_0000000000000002_beta.sql';
const NODE_C = 'v2_20261005T000000000Z_0000000000000003_child.sql';
const byFileName = (a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
function v2Sql(deps, body) {
  return '-- freedom-migration: ' + JSON.stringify({ format: DAG_MIGRATIONS, depends_on: deps }) + '\n' + MIGRATION_V2_GUARD + body;
}
function sortedLedger(rows) {
  const ledger = [...rows].sort(byFileName);
  return { ledger, ledger_digest: compatibilityLedgerDigest(ledger) };
}
let dagCatalogs;
function catalogs() {
  if (dagCatalogs) return dagCatalogs;
  const expected = loadManifest().database_defaults.migrations;
  const legacyScan = checkMigrations(join(ROOT, 'migrations'), expected);
  assert.equal(legacyScan.ok, true, 'DAG fixtures require the validated current legacy catalog');
  const frontierName = legacyScan.last;
  const root = mkdtempSync(join(tmpdir(), 'fp-c5c-floor-'));
  const profile = {
    format: DAG_MIGRATIONS,
    legacy: { format: LEGACY_MIGRATIONS, first: expected.first, last: expected.last, known_gaps: [...expected.known_gaps] },
    legacy_ledger: legacyScan.ledger.map(({ name, sha256 }) => ({ name, sha256 })),
  };
  const files = {
    [NODE_A]: v2Sql([frontierName], 'CREATE TABLE alpha_floor(id integer PRIMARY KEY);\n'),
    [NODE_B]: v2Sql([frontierName], 'CREATE TABLE beta_floor(id integer PRIMARY KEY);\n'),
    [NODE_C]: v2Sql([NODE_A], 'CREATE TABLE child_floor(id integer PRIMARY KEY);\n'),
    [INTERNAL_V2_SHAPE.migration_name]: v2Sql([frontierName], 'CREATE TABLE shape_floor(id integer PRIMARY KEY);\n'),
  };
  const fill = (dir, names) => {
    mkdirSync(dir, { recursive: true });
    for (const name of readdirSync(join(ROOT, 'migrations'))) if (name.endsWith('.sql')) copyFileSync(join(ROOT, 'migrations', name), join(dir, name));
    for (const name of names) writeFileSync(join(dir, name), files[name]);
  };
  const ab = join(root, 'ab'), ba = join(root, 'ba'), abc = join(root, 'abc'), shape = join(root, 'shape');
  fill(ab, [NODE_A, NODE_B]); fill(ba, [NODE_B, NODE_A]); fill(abc, [NODE_A, NODE_B, NODE_C]); fill(shape, [INTERNAL_V2_SHAPE.migration_name]);
  const scan = (dir) => checkMigrations(dir, expected, profile);
  dagCatalogs = { root, profile, legacyScan, ab: scan(ab), ba: scan(ba), abc: scan(abc), shape: scan(shape) };
  return dagCatalogs;
}
after(() => { if (dagCatalogs) rmSync(dagCatalogs.root, { recursive: true, force: true }); });
function v3Fixture(scan, observedRows, floorRows = scan.ledger.filter((row) => !row.name.startsWith('v2_'))) {
  const catalog = catalogs();
  const observed = sortedLedger(observedRows), floor = sortedLedger(floorRows), base = fixture();
  base.scan = scan;
  base.host.schema = 'freedom.release-compatibility-host/v3';
  base.host.migration_profile = structuredClone(catalog.profile);
  base.host.observation.schema_ledger = observed.ledger;
  base.host.observation.schema_ledger_digest = observed.ledger_digest;
  base.host.rollback_floor.schema_ledger = floor.ledger;
  base.host.rollback_floor.schema_ledger_digest = floor.ledger_digest;
  base.host.release_records[0].schema_ledger_digests = [...new Set([observed.ledger_digest, scan.ledger_digest])];
  return base;
}
const legacyOf = (scan) => scan.ledger.filter((row) => !row.name.startsWith('v2_'));
const rowNamed = (scan, name) => scan.ledger.find((row) => row.name === name);

test('v3 legacy-only catalog keeps the v2 floor and still refuses deployment authority', () => {
  const f = fixture();
  f.host.schema = 'freedom.release-compatibility-host/v3';
  f.host.migration_profile = structuredClone(catalogs().profile);
  const result = evaluate(f);
  assert.equal(result.status, 'compatible', JSON.stringify(result));
  for (const flag of ['deployment_authority', 'execution_authority', 'restore_proof']) assert.equal(result[flag], false);
});

test('v3 accepts A→B and B→A as one canonical digest, including B-before-A observation order', () => {
  const catalog = catalogs();
  assert.equal(catalog.ab.ok, true, JSON.stringify(catalog.ab.problems));
  assert.equal(catalog.ab.ledger_digest, catalog.ba.ledger_digest);
  assert.deepEqual(catalog.ab.dependencies, catalog.ba.dependencies);
  const legacy = legacyOf(catalog.ab), alpha = rowNamed(catalog.ab, NODE_A), beta = rowNamed(catalog.ab, NODE_B);
  const forward = v3Fixture(catalog.ab, [...legacy, alpha]);
  const reverse = v3Fixture(catalog.ba, [...legacy, alpha]);
  const first = evaluate(forward), second = evaluate(reverse);
  assert.equal(first.status, 'compatible', JSON.stringify(first));
  assert.deepEqual(first.issues, second.issues);
  assert.deepEqual(first.required_capabilities, second.required_capabilities);
  for (const flag of ['deployment_authority', 'execution_authority', 'restore_proof']) assert.equal(first[flag], false);
  const unordered = [beta, alpha, ...legacy];
  const applied = v3Fixture(catalog.ab, unordered, legacy);
  applied.host.observation.schema_ledger = unordered;
  applied.host.observation.schema_ledger_digest = catalog.ab.ledger_digest;
  assert.equal(applied.host.observation.schema_ledger_digest, sortedLedger(unordered).ledger_digest);
  assert.equal(evaluate(applied).status, 'compatible', JSON.stringify(evaluate(applied)));
  applied.host.release_records[0].schema_ledger_digests = [compatibilityLedgerDigest(unordered)];
  assert.notEqual(compatibilityLedgerDigest(unordered), catalog.ab.ledger_digest);
  assert(codes(evaluate(applied)).includes('release_schema_unsupported'));
});

test('an earlier-sorting v2 node merged later stays pending and is not implied by a later applied node', () => {
  const catalog = catalogs(), legacy = legacyOf(catalog.ab), beta = rowNamed(catalog.ab, NODE_B);
  assert(NODE_A < NODE_B);
  const f = v3Fixture(catalog.ab, [...legacy, beta]);
  assert.equal(f.host.observation.schema_ledger.some((row) => row.name === NODE_A), false);
  assert.equal(catalog.ab.ledger.some((row) => row.name === NODE_A), true);
  assert.notEqual(f.host.observation.schema_ledger_digest, catalog.ab.ledger_digest);
  const result = evaluate(f);
  assert.equal(result.status, 'compatible', JSON.stringify(result));
  f.host.release_records[0].schema_ledger_digests = [catalog.ab.ledger_digest];
  assert(codes(evaluate(f)).includes('release_schema_unsupported'));
});

test('v3 rejects a v2 node whose declared dependency is absent from observed or the retained floor', () => {
  const catalog = catalogs(), legacy = legacyOf(catalog.abc), child = rowNamed(catalog.abc, NODE_C);
  const observed = v3Fixture(catalog.abc, [...legacy, child]);
  let result = evaluate(observed);
  assert.equal(result.status, 'incompatible');
  assert.deepEqual(result.issues.map((issue) => issue.ledger), ['observed']);
  assert.equal(result.issues[0].code, 'schema_dependency_closure_invalid');
  const floor = v3Fixture(catalog.abc, catalog.abc.ledger, [...legacy, child]);
  result = evaluate(floor);
  assert(result.issues.some((issue) => issue.code === 'schema_dependency_closure_invalid' && issue.ledger === 'rollback_floor'));
  assert.equal(result.deployment_authority, false);
});

test('v3 rejects floor/observed set mismatches, unknown rows, digest changes and renamed identities', () => {
  const catalog = catalogs(), legacy = legacyOf(catalog.ab), alpha = rowNamed(catalog.ab, NODE_A);
  const floor = v3Fixture(catalog.ab, legacy, [...legacy, alpha]);
  assert(codes(evaluate(floor)).includes('historical_schema_floor_mismatch'));
  const unknown = { name: 'v2_20261005T000000003Z_0000000000000009_unknown.sql', sha256: 'ab'.repeat(32) };
  assert.deepEqual(codes(evaluate(v3Fixture(catalog.ab, [...legacy, unknown]))), ['schema_ledger_mismatch']);
  const changed = v3Fixture(catalog.ab, [...legacy, { ...alpha, sha256: 'cd'.repeat(32) }]);
  assert.deepEqual(codes(evaluate(changed)), ['schema_ledger_mismatch']);
  const renamed = v3Fixture(catalog.ab, [...legacy, { name: NODE_A.replace('alpha', 'renamed'), sha256: alpha.sha256 }]);
  assert.deepEqual(codes(evaluate(renamed)), ['schema_identity_mismatch']);
});

test('v3 rejects a legacy frontier mismatch and a partial legacy set beside a v2 row', () => {
  const catalog = catalogs(), legacy = legacyOf(catalog.ab), alpha = rowNamed(catalog.ab, NODE_A);
  const frontier = v3Fixture(catalog.ab, legacy);
  frontier.host.migration_profile.legacy_ledger[0].sha256 = 'ef'.repeat(32);
  assert.deepEqual(codes(evaluate(frontier)), ['schema_legacy_frontier_mismatch']);
  const partialLegacy = legacy.filter((row) => !row.name.startsWith('050_'));
  assert.equal(partialLegacy.length, legacy.length - 1);
  assert(codes(evaluate(v3Fixture(catalog.ab, [...partialLegacy, alpha]))).includes('schema_ledger_invalid'));
});

test('v3 rejects a malformed or unrequested host profile and candidate-supplied profile selection', () => {
  const catalog = catalogs(), legacy = legacyOf(catalog.ab);
  const unsupported = v3Fixture(catalog.ab, legacy);
  unsupported.host.migration_profile.format = 'freedom.migrations/dag-v9';
  assert.deepEqual(codes(evaluate(unsupported)), ['migration_profile_unsupported']);
  const malformed = v3Fixture(catalog.ab, legacy);
  malformed.host.migration_profile.legacy_ledger = [];
  assert.deepEqual(codes(evaluate(malformed)), ['migration_profile_invalid']);
  const unknownHost = fixture();
  unknownHost.host.schema = 'freedom.release-compatibility-host/v4';
  assert.deepEqual(codes(evaluate(unknownHost)), ['host_version_unsupported']);
  const supplied = v3Fixture(catalog.ab, legacy);
  supplied.input.migration_profile = supplied.host.migration_profile;
  assert.deepEqual(codes(evaluate(supplied)), ['request_invalid']);
  const v2Extra = fixture();
  v2Extra.host.migration_profile = structuredClone(catalog.profile);
  assert.deepEqual(codes(evaluate(v2Extra)), ['host_evidence_invalid']);
  const stripped = v3Fixture(catalog.ab, legacy);
  stripped.scan = { ...catalog.ab };
  delete stripped.scan.dependencies;
  assert.deepEqual(codes(evaluate(stripped)), ['schema_scan_failed']);
});

test('exact-name v2 shapes require the planned filename and digest; numeric shapes stay on the legacy number', () => {
  const catalog = catalogs();
  assert.equal(catalog.shape.ok, true, JSON.stringify(catalog.shape.problems));
  const shape = rowNamed(catalog.shape, INTERNAL_V2_SHAPE.migration_name);
  const digests = new Map(catalog.shape.ledger.map((row) => [row.name, row.sha256]));
  assert.equal(migrationShapeSatisfied(INTERNAL_V2_SHAPE, catalog.shape.ledger, 118, digests), true);
  assert.equal(migrationShapeSatisfied(INTERNAL_V2_SHAPE, catalog.shape.ledger.filter((row) => row.name !== shape.name), 118, digests), false);
  assert.equal(migrationShapeSatisfied(INTERNAL_V2_SHAPE, catalog.shape.ledger.map((row) => row.name === shape.name ? { ...row, sha256: 'aa'.repeat(32) } : row), 118, digests), false);
  assert.equal(migrationShapeSatisfied(INTERNAL_V2_SHAPE, catalog.shape.ledger.map((row) => row.name === shape.name ? { ...row, name: shape.name.replace('shape', 'other') } : row), 118, digests), false);
  assert.equal(migrationShapeSatisfied({ migration: 118 }, catalog.shape.ledger, 118, digests), true);
  assert.equal(migrationShapeSatisfied({ migration: 118 }, catalog.shape.ledger, 117, digests), false);
  const legacy = legacyOf(catalog.ab), alpha = rowNamed(catalog.ab, NODE_A);
  const enabled = v3Fixture(catalog.ab, [...legacy, alpha]);
  enabled.input.enable_shapes = ['commerce.shop-service-authority.v1'];
  enabled.host.release_records[0].capabilities.push('commerce.shop-service-authority.v1');
  assert.equal(evaluate(enabled).status, 'compatible', JSON.stringify(evaluate(enabled)));
  const older = v3Fixture(catalog.ab, prefix(catalog.ab, 117).ledger, prefix(catalog.legacyScan, 75).ledger);
  older.host.observation.written_shapes = ['commerce.shop-service-authority.v1'];
  older.host.release_records[0].capabilities.push('commerce.shop-service-authority.v1');
  const numeric = evaluate(older);
  assert(codes(numeric).includes('observed_shape_schema_missing'));
  assert(!codes(numeric).includes('shape_schema_missing'));
  enabled.input.enable_shapes = [INTERNAL_V2_SHAPE.shape];
  assert.deepEqual(codes(evaluate(enabled)), ['request_invalid']);
  const injected = v3Fixture(catalog.ab, [...legacy, alpha]);
  injected.host.observation.written_shapes = [INTERNAL_V2_SHAPE.shape];
  assert.deepEqual(codes(evaluate(injected)), ['host_evidence_invalid']);
});

for (const [name, mutate, code] of [
  ['withdrawn', (f) => { f.host.release_records[0].status = 'withdrawn'; }, 'release_withdrawn'],
  ['stale approval', (f) => { f.host.release_records[0].expires_at_ms = NOW; }, 'release_approval_stale'],
  ['wrong environment', (f) => { f.host.release_records[0].environments = ['staging-next']; }, 'release_environment_mismatch'],
  ['missing capability', (f) => { f.host.release_records[0].capabilities = f.host.release_records[0].capabilities.filter((item) => item !== 'work.explicit-wire.v1'); }, 'release_capability_missing'],
]) {
  test(`v3 release record still fails closed: ${name}`, () => {
    const catalog = catalogs(), legacy = legacyOf(catalog.ab);
    const f = v3Fixture(catalog.ab, [...legacy, rowNamed(catalog.ab, NODE_A)]);
    mutate(f);
    const result = evaluate(f);
    assert.notEqual(result.status, 'compatible');
    assert(codes(result).includes(code), JSON.stringify(result));
    for (const flag of ['deployment_authority', 'execution_authority', 'restore_proof']) assert.equal(result[flag], false);
  });
}

for (const target of ['planned', 'observation', 'floor']) {
  test(`v2 host rejects a v2_ ledger row in ${target}`, () => {
    const f = fixture();
    const row = { name: NODE_A, sha256: 'ab'.repeat(32) };
    if (target === 'planned') {
      f.scan.ledger = [...f.scan.ledger, row];
      f.scan.ledger_digest = compatibilityLedgerDigest(f.scan.ledger);
    } else if (target === 'observation') {
      f.host.observation.schema_ledger = [...f.host.observation.schema_ledger, row];
      f.host.observation.schema_ledger_digest = compatibilityLedgerDigest(f.host.observation.schema_ledger);
    } else {
      f.host.rollback_floor.schema_ledger = [...f.host.rollback_floor.schema_ledger, row];
      f.host.rollback_floor.schema_ledger_digest = compatibilityLedgerDigest(f.host.rollback_floor.schema_ledger);
    }
    const result = evaluate(f);
    assert.notEqual(result.status, 'compatible');
    assert.deepEqual(codes(result), [target === 'planned' ? 'request_invalid' : 'host_evidence_invalid']);
    for (const flag of ['deployment_authority', 'execution_authority', 'restore_proof']) assert.equal(result[flag], false);
  });
}

test('planned schema168 refuses a binary without hosted checkout write support',()=>{
  const f=fixture();f.host.release_records[0].capabilities=f.host.release_records[0].capabilities.filter(c=>c!=='commerce.hosted-checkout.v1');
  const result=evaluate(f);assert.equal(result.status,'incompatible');
  assert(result.issues.some(i=>i.code==='release_capability_missing'&&i.capability==='commerce.hosted-checkout.v1'));
});
test('restoring below168 cannot erase the historical hosted checkout write floor',()=>{
  const f=fixture(),retained=prefix(f.scan,168),older=prefix(f.scan,167);
  f.host.rollback_floor.schema_ledger=retained.ledger;f.host.rollback_floor.schema_ledger_digest=retained.ledger_digest;
  f.scan=older;f.host.observation.schema_ledger=older.ledger;f.host.observation.schema_ledger_digest=older.ledger_digest;
  f.host.release_records[0].schema_ledger_digests=[older.ledger_digest];
  f.host.release_records[0].capabilities=f.host.release_records[0].capabilities.filter(c=>c!=='commerce.hosted-checkout.v1');
  const result=evaluate(f);assert.equal(result.status,'incompatible');assert(result.required_capabilities.includes('commerce.hosted-checkout.v1'));
  assert(result.issues.some(i=>i.code==='release_capability_missing'&&i.capability==='commerce.hosted-checkout.v1'));
});
test('schema168 with hosted checkout support passes without granting operational authority',()=>{
  const result=evaluate(fixture());assert.equal(result.status,'compatible',JSON.stringify(result.issues));
  assert(result.required_capabilities.includes('commerce.hosted-checkout.v1'));
  assert.equal(result.deployment_authority,false);assert.equal(result.execution_authority,false);assert.equal(result.restore_proof,false);
});

test('planned schema167 does not require the later hosted checkout capability',()=>{
  const f=fixtureAt(167);f.host.release_records[0].capabilities=f.host.release_records[0].capabilities.filter(c=>c!=='commerce.hosted-checkout.v1');
  const result=evaluate(f);assert.equal(result.status,'compatible');assert.equal(result.required_capabilities.includes('commerce.hosted-checkout.v1'),false);
});

for (const missing of ['candidate', 'active']) {
  test(`planned schema169 requires hosted payment support from ${missing}`, () => {
    const f = fixture();
    const active = { source_sha: 'c'.repeat(40), artifact_sha256: 'd'.repeat(64) };
    f.host.observation.active_releases = [active];
    f.host.release_records.push({ ...structuredClone(f.host.release_records[0]), ...active });
    const record = f.host.release_records[missing === 'candidate' ? 0 : 1];
    record.capabilities = record.capabilities.filter(c => c !== 'commerce.hosted-payment.v1');
    const result = evaluate(f);
    assert.equal(result.status, 'incompatible');
    assert.equal(result.checked_releases, 2);
    assert(result.issues.some(i => i.code === 'release_capability_missing' && i.capability === 'commerce.hosted-payment.v1'));
  });
}
test('restore below169 retains the hosted payment callback floor', () => {
  const f = fixture(), retained = prefix(f.scan, 169), older = prefix(f.scan, 168);
  f.host.rollback_floor.schema_ledger = retained.ledger;
  f.host.rollback_floor.schema_ledger_digest = retained.ledger_digest;
  f.scan = older;
  f.host.observation.schema_ledger = older.ledger;
  f.host.observation.schema_ledger_digest = older.ledger_digest;
  f.host.release_records[0].schema_ledger_digests = [older.ledger_digest];
  f.host.release_records[0].capabilities = f.host.release_records[0].capabilities.filter(c => c !== 'commerce.hosted-payment.v1');
  const result = evaluate(f);
  assert.equal(result.status, 'incompatible');
  assert(result.required_capabilities.includes('commerce.hosted-payment.v1'));
  assert(result.issues.some(i => i.code === 'release_capability_missing' && i.capability === 'commerce.hosted-payment.v1'));
});
for (const source of ['enable_shapes', 'enabled_shapes', 'written_shapes', 'rollback_floor_shapes', 'capability_floor']) {
  test(`hosted payment ${source} cannot be acknowledged on schema168`, () => {
    const f = fixtureAt(168), shape = 'commerce.hosted-payment.v1';
    if (source === 'enable_shapes') f.input.enable_shapes = [shape];
    else if (source === 'rollback_floor_shapes') f.host.rollback_floor_shapes = [shape];
    else if (source === 'capability_floor') f.host.rollback_floor.capabilities = [shape];
    else f.host.observation[source] = [shape];
    const result = evaluate(f);
    assert.equal(result.status, 'incompatible');
    assert(result.issues.some(i => i.shape === shape && i.code.endsWith('shape_schema_missing')));
  });
}
test('schema169 hosted payment compatibility grants no operational authority', () => {
  const result = evaluate(fixture());
  assert.equal(result.status, 'compatible', JSON.stringify(result.issues));
  assert(result.required_capabilities.includes('commerce.hosted-payment.v1'));
  for (const flag of ['deployment_authority', 'execution_authority', 'restore_proof']) assert.equal(result[flag], false);
});
test('schema168 does not require hosted payment support before it is planned or retained', () => {
  const f = fixtureAt(168);
  f.host.release_records[0].capabilities = f.host.release_records[0].capabilities.filter(c => c !== 'commerce.hosted-payment.v1');
  const result = evaluate(f);
  assert.equal(result.status, 'compatible');
  assert.equal(result.required_capabilities.includes('commerce.hosted-payment.v1'), false);
});

test('schema171 recognition keeps schema170 approvals separate and rejects unknown material ledger bytes', () => {
  const f = fixtureAt(171), old = prefix(f.scan, 170);
  assert.equal(f.scan.ledger.at(-1).name, '171_supply_materials.sql');
  const current = evaluate(f);
  assert.equal(current.status, 'compatible');
  assert.deepEqual(current.required_shapes, []);
  for (const flag of ['deployment_authority', 'execution_authority', 'restore_proof']) assert.equal(current[flag], false);
  f.host.release_records[0].schema_ledger_digests = [old.ledger_digest];
  assert(codes(evaluate(f)).includes('release_schema_unsupported'));
  f.scan = old; f.host.observation.schema_ledger = old.ledger; f.host.observation.schema_ledger_digest = old.ledger_digest;
  assert.equal(evaluate(f).status, 'compatible', 'the exact schema170 release remains independently compatible');
  const changed = fixtureAt(171); changed.scan.ledger.at(-1).sha256 = 'd'.repeat(64);
  changed.scan.ledger_digest = compatibilityLedgerDigest(changed.scan.ledger);
  assert(codes(evaluate(changed)).includes('schema_ledger_mismatch'));
  const renamed = fixtureAt(171); renamed.scan.ledger.at(-1).name = '171_unreviewed.sql';
  renamed.scan.ledger_digest = compatibilityLedgerDigest(renamed.scan.ledger);
  assert.deepEqual(codes(evaluate(renamed)), ['schema_unknown']);
  const future = fixtureAt(171); future.scan.ledger.push({name: '172_unreviewed.sql', sha256: 'e'.repeat(64)});
  future.scan.ledger_digest = compatibilityLedgerDigest(future.scan.ledger);
  assert.deepEqual(codes(evaluate(future)), ['schema_unknown']);
});

test('retained schema171 cannot be erased by a schema170 restore or rollback plan', () => {
  const f = fixtureAt(171), old = prefix(f.scan, 170);
  f.host.rollback_floor.schema_ledger = structuredClone(f.scan.ledger);
  f.host.rollback_floor.schema_ledger_digest = f.scan.ledger_digest;
  f.host.observation.schema_ledger = old.ledger; f.host.observation.schema_ledger_digest = old.ledger_digest;
  f.host.release_records[0].schema_ledger_digests.push(old.ledger_digest);
  for (const scan of [f.scan, old]) {
    f.scan = scan;
    const result = evaluate(f);
    assert.equal(result.status, 'incompatible');
    assert(codes(result).includes('historical_schema_floor_mismatch'));
    for (const flag of ['deployment_authority', 'execution_authority', 'restore_proof']) assert.equal(result[flag], false);
  }
});

test('schema172 recognition keeps schema171 approvals separate and rejects unknown distribution ledger bytes', () => {
  const f = fixtureAt(172), old = prefix(f.scan, 171);
  assert.equal(f.scan.ledger.at(-1).name, '172_distribution_photos.sql');
  const current = evaluate(f);
  assert.equal(current.status, 'compatible');
  assert.deepEqual(current.required_shapes, []);
  for (const flag of ['deployment_authority', 'execution_authority', 'restore_proof']) assert.equal(current[flag], false);
  f.host.release_records[0].schema_ledger_digests = [old.ledger_digest];
  assert(codes(evaluate(f)).includes('release_schema_unsupported'));
  f.scan = old; f.host.observation.schema_ledger = old.ledger; f.host.observation.schema_ledger_digest = old.ledger_digest;
  assert.equal(evaluate(f).status, 'compatible', 'the exact schema171 release remains independently compatible');
  const changed = fixtureAt(172); changed.scan.ledger.at(-1).sha256 = 'd'.repeat(64);
  changed.scan.ledger_digest = compatibilityLedgerDigest(changed.scan.ledger);
  assert(codes(evaluate(changed)).includes('schema_ledger_mismatch'));
  const renamed = fixtureAt(172); renamed.scan.ledger.at(-1).name = '172_unreviewed.sql';
  renamed.scan.ledger_digest = compatibilityLedgerDigest(renamed.scan.ledger);
  assert.deepEqual(codes(evaluate(renamed)), ['schema_unknown']);
  const future = fixtureAt(172); future.scan.ledger.push({name: '173_unreviewed.sql', sha256: 'e'.repeat(64)});
  future.scan.ledger_digest = compatibilityLedgerDigest(future.scan.ledger);
  assert.deepEqual(codes(evaluate(future)), ['schema_unknown']);
});

test('retained schema172 cannot be erased by a schema171 restore or rollback plan', () => {
  const f = fixtureAt(172), old = prefix(f.scan, 171);
  f.host.rollback_floor.schema_ledger = structuredClone(f.scan.ledger);
  f.host.rollback_floor.schema_ledger_digest = f.scan.ledger_digest;
  f.host.observation.schema_ledger = old.ledger; f.host.observation.schema_ledger_digest = old.ledger_digest;
  f.host.release_records[0].schema_ledger_digests.push(old.ledger_digest);
  for (const scan of [f.scan, old]) {
    f.scan = scan;
    const result = evaluate(f);
    assert.equal(result.status, 'incompatible');
    assert(codes(result).includes('historical_schema_floor_mismatch'));
    for (const flag of ['deployment_authority', 'execution_authority', 'restore_proof']) assert.equal(result[flag], false);
  }
});


test('schema173 recognition keeps schema172 approvals separate and rejects unknown supply reference ledger bytes', () => {
  const f = fixtureAt(173), old = prefix(f.scan, 172);
  assert.equal(f.scan.ledger.at(-1).name, '173_supply_structured_terms.sql');
  const current = evaluate(f);
  assert.equal(current.status, 'compatible');
  assert.deepEqual(current.required_shapes, []);
  for (const flag of ['deployment_authority', 'execution_authority', 'restore_proof']) assert.equal(current[flag], false);
  f.host.release_records[0].schema_ledger_digests = [old.ledger_digest];
  assert(codes(evaluate(f)).includes('release_schema_unsupported'));
  f.scan = old; f.host.observation.schema_ledger = old.ledger; f.host.observation.schema_ledger_digest = old.ledger_digest;
  assert.equal(evaluate(f).status, 'compatible', 'the exact schema172 release remains independently compatible');
  const changed = fixtureAt(173); changed.scan.ledger.at(-1).sha256 = 'd'.repeat(64);
  changed.scan.ledger_digest = compatibilityLedgerDigest(changed.scan.ledger);
  assert(codes(evaluate(changed)).includes('schema_ledger_mismatch'));
  const renamed = fixtureAt(173); renamed.scan.ledger.at(-1).name = '173_unreviewed.sql';
  renamed.scan.ledger_digest = compatibilityLedgerDigest(renamed.scan.ledger);
  assert.deepEqual(codes(evaluate(renamed)), ['schema_unknown']);
  const future = fixtureAt(179); future.scan.ledger.push({name: '180_unreviewed.sql', sha256: 'e'.repeat(64)});
  future.scan.ledger_digest = compatibilityLedgerDigest(future.scan.ledger);
  assert.deepEqual(codes(evaluate(future)), ['schema_unknown']);
});

test('retained schema173 cannot be erased by a schema172 restore or rollback plan', () => {
  const f = fixtureAt(173), old = prefix(f.scan, 172);
  f.host.rollback_floor.schema_ledger = structuredClone(f.scan.ledger);
  f.host.rollback_floor.schema_ledger_digest = f.scan.ledger_digest;
  f.host.observation.schema_ledger = old.ledger; f.host.observation.schema_ledger_digest = old.ledger_digest;
  f.host.release_records[0].schema_ledger_digests.push(old.ledger_digest);
  for (const scan of [f.scan, old]) {
    f.scan = scan;
    const result = evaluate(f);
    assert.equal(result.status, 'incompatible');
    assert(codes(result).includes('historical_schema_floor_mismatch'));
    for (const flag of ['deployment_authority', 'execution_authority', 'restore_proof']) assert.equal(result[flag], false);
  }
});


test('distribution copies retain a schema172 reader capability after the flag is off',()=>{
 const f=fixtureAt(172);f.host.observation.written_shapes=['media.distribution-photo.asset.v1'];
 assert(evaluate(f).issues.some(i=>i.code==='release_capability_missing'&&i.capability==='media.distribution-photo.asset.v1'));
 f.host.release_records[0].capabilities.push('media.distribution-photo.asset.v1','media.server-policy.v1');assert.equal(evaluate(f).status,'compatible');
 f.host.observation.schema_ledger=prefix(f.scan,171).ledger;f.host.observation.schema_ledger_digest=compatibilityLedgerDigest(f.host.observation.schema_ledger);
 assert(evaluate(f).issues.some(i=>i.code==='observed_shape_schema_missing'&&i.shape==='media.distribution-photo.asset.v1'));
});

test('schema179 catalog publications preserve schema178 approval boundaries and reject unknown ledger names',()=>{
  const f=fixtureAt(179),old=prefix(f.scan,178);
  assert.equal(f.scan.ledger.at(-1).name,'179_member_shared_skill_books.sql');
  const result=evaluate(f);assert.equal(result.status,'compatible');assert.deepEqual(result.required_shapes,[]);
  const previous=evaluate(fixtureAt(178));assert.equal(previous.status,'compatible');
  assert(previous.required_capabilities.includes('community.guest-invitation-credit.v1'));
  assert.deepEqual(result.required_capabilities,previous.required_capabilities);
  for(const flag of ['deployment_authority','execution_authority','restore_proof'])assert.equal(result[flag],false);
  f.host.release_records[0].schema_ledger_digests=[old.ledger_digest];
  assert(evaluate(f).issues.some(i=>i.code==='release_schema_unsupported'));
  const renamed=fixtureAt(179);renamed.scan.ledger.at(-1).name='179_unreviewed.sql';
  renamed.scan.ledger_digest=compatibilityLedgerDigest(renamed.scan.ledger);
  assert(evaluate(renamed).issues.some(i=>i.code==='schema_unknown'));
  const future=fixtureAt(179);future.scan.ledger.push({name:'180_unreviewed.sql',sha256:'e'.repeat(64)});
  future.scan.ledger_digest=compatibilityLedgerDigest(future.scan.ledger);
  assert.deepEqual(codes(evaluate(future)),['schema_unknown']);
});

test('schema175 additive appearance recognizes exact identity without a new reader floor',()=>{
  const f=fixtureAt(175),old=prefix(f.scan,174);
  assert.equal(f.scan.ledger.at(-1).name,'175_storefront_appearance.sql');
  assert.equal(evaluate(f).status,'compatible');
  assert.deepEqual(evaluate(f).required_capabilities,evaluate(fixtureAt(174)).required_capabilities);
  f.host.release_records[0].schema_ledger_digests=[old.ledger_digest];
  assert(codes(evaluate(f)).includes('release_schema_unsupported'));
  const changed=fixtureAt(175);changed.scan.ledger.at(-1).sha256='d'.repeat(64);changed.scan.ledger_digest=compatibilityLedgerDigest(changed.scan.ledger);
  assert(codes(evaluate(changed)).includes('schema_ledger_mismatch'));
  const renamed=fixtureAt(175);renamed.scan.ledger.at(-1).name='175_unreviewed.sql';renamed.scan.ledger_digest=compatibilityLedgerDigest(renamed.scan.ledger);
  assert.deepEqual(codes(evaluate(renamed)),['schema_unknown']);
  const future=fixtureAt(179);future.scan.ledger.push({name:'180_unreviewed.sql',sha256:'e'.repeat(64)});
  future.scan.ledger_digest=compatibilityLedgerDigest(future.scan.ledger);
  assert.deepEqual(codes(evaluate(future)),['schema_unknown']);
});

test('schema178 recognition requires independently approved exact guest credit ledger bytes', () => {
  const f = fixtureAt(178), old = prefix(f.scan, 172);
  assert.equal(f.scan.ledger.at(-1).name, '178_guest_invitation_credit.sql');
  const result = evaluate(f);
  assert.equal(result.status, 'compatible');
  assert.deepEqual(result.required_shapes, []);
  assert(result.required_capabilities.includes('community.guest-invitation-credit.v1'));
  for (const flag of ['deployment_authority', 'execution_authority', 'restore_proof']) assert.equal(result[flag], false);
  f.host.release_records[0].schema_ledger_digests = [old.ledger_digest];
  assert(codes(evaluate(f)).includes('release_schema_unsupported'));
  f.scan = old;
  f.host.observation.schema_ledger = old.ledger;
  f.host.observation.schema_ledger_digest = old.ledger_digest;
  assert.equal(evaluate(f).status, 'compatible');
  const changed = fixtureAt(178); changed.scan.ledger.at(-1).sha256 = 'd'.repeat(64);
  changed.scan.ledger_digest = compatibilityLedgerDigest(changed.scan.ledger);
  assert(codes(evaluate(changed)).includes('schema_ledger_mismatch'));
  const renamed = fixtureAt(178); renamed.scan.ledger.at(-1).name = '178_unreviewed.sql';
  renamed.scan.ledger_digest = compatibilityLedgerDigest(renamed.scan.ledger);
  assert.deepEqual(codes(evaluate(renamed)), ['schema_unknown']);
  const future = fixtureAt(179); future.scan.ledger.push({ name: '180_unreviewed.sql', sha256: 'e'.repeat(64) });
  future.scan.ledger_digest = compatibilityLedgerDigest(future.scan.ledger);
  assert.deepEqual(codes(evaluate(future)), ['schema_unknown']);
});

for (const schema of [178, 179]) for (const version of ['v2', 'v3']) for (const missing of ['candidate', 'active']) {
  test(`schema${schema} ${version} fences the ${missing} guest writer even with admission off`, () => {
    const f = fixtureAt(schema), capability = 'community.guest-invitation-credit.v1';
    if (version === 'v3') {
      f.host.schema = 'freedom.release-compatibility-host/v3';
      f.host.migration_profile = { format: DAG_MIGRATIONS,
        legacy: { format: LEGACY_MIGRATIONS, first: 1, last: schema, known_gaps: [22] },
        legacy_ledger: structuredClone(f.scan.ledger) };
    }
    const active = { source_sha: 'c'.repeat(40), artifact_sha256: 'd'.repeat(64) };
    f.host.observation.active_releases = [active];
    f.host.release_records.push({ ...structuredClone(f.host.release_records[0]), ...active });
    assert.equal(evaluate(f).status, 'compatible');
    f.host.release_records[missing === 'candidate' ? 0 : 1].capabilities =
      f.host.release_records[missing === 'candidate' ? 0 : 1].capabilities.filter(c => c !== capability);
    const result = evaluate(f);
    assert.equal(result.status, 'incompatible');
    assert.equal(result.checked_releases, 2);
    assert.deepEqual(result.required_shapes, []);
    assert(result.issues.some(i => i.code === 'release_capability_missing' && i.capability === capability));
  });
}

test('a schema172 restore and rollback plan cannot erase retained schema178 guest credit', () => {
  const f = fixtureAt(178), older = prefix(f.scan, 172), capability = 'community.guest-invitation-credit.v1';
  f.host.rollback_floor.schema_ledger = structuredClone(f.scan.ledger);
  f.host.rollback_floor.schema_ledger_digest = f.scan.ledger_digest;
  f.scan = older;
  f.host.observation.schema_ledger = older.ledger;
  f.host.observation.schema_ledger_digest = older.ledger_digest;
  f.host.release_records[0].schema_ledger_digests = [older.ledger_digest];
  f.host.release_records[0].capabilities = f.host.release_records[0].capabilities.filter(c => c !== capability);
  const result = evaluate(f);
  assert.equal(result.status, 'incompatible');
  assert(codes(result).includes('historical_schema_floor_mismatch'));
  assert(result.required_capabilities.includes(capability));
  assert(result.issues.some(i => i.code === 'release_capability_missing' && i.capability === capability));
});

for (const source of ['enable_shapes', 'enabled_shapes', 'written_shapes', 'rollback_floor_shapes', 'capability_floor']) {
  test(`guest invitation credit ${source} cannot be acknowledged on schema172`, () => {
    const f = fixtureAt(172), shape = 'community.guest-invitation-credit.v1';
    if (source === 'enable_shapes') f.input.enable_shapes = [shape];
    else if (source === 'rollback_floor_shapes') f.host.rollback_floor_shapes = [shape];
    else if (source === 'capability_floor') f.host.rollback_floor.capabilities = [shape];
    else f.host.observation[source] = [shape];
    const result = evaluate(f);
    assert.equal(result.status, 'incompatible');
    assert(result.issues.some(i => i.shape === shape && i.code.endsWith('shape_schema_missing')));
  });
}

test('schema172 alone does not require the schema178 guest credit writer capability', () => {
  const f = fixtureAt(172), capability = 'community.guest-invitation-credit.v1';
  f.host.release_records[0].capabilities = f.host.release_records[0].capabilities.filter(c => c !== capability);
  const result = evaluate(f);
  assert.equal(result.status, 'compatible');
  assert.equal(result.required_capabilities.includes(capability), false);
});

test('schema175 rejects a gap before the unknown future migration',()=>{
  const f=fixtureAt(175);f.scan.ledger.at(-1).name='176_unreviewed.sql';
  f.scan.ledger_digest=compatibilityLedgerDigest(f.scan.ledger);
  assert.deepEqual(codes(evaluate(f)),['schema_ledger_invalid']);
});
test('retained appearance schema175 floor refuses a schema174 observation without adding a written shape',()=>{
  const f=fixtureAt(175);
  f.host.rollback_floor.schema_ledger=structuredClone(f.scan.ledger);
  f.host.rollback_floor.schema_ledger_digest=f.scan.ledger_digest;
  assert.equal(evaluate(f).status,'compatible');
  const old=prefix(f.scan,174);
  f.host.observation.schema_ledger=old.ledger;
  f.host.observation.schema_ledger_digest=old.ledger_digest;
  f.host.release_records[0].schema_ledger_digests.push(old.ledger_digest);
  assert.deepEqual(f.host.observation.written_shapes,[]);
  assert(codes(evaluate(f)).includes('historical_schema_floor_mismatch'));
});


test('schema176 additive seller policies recognizes exact identity without a new reader floor',()=>{
  const f=fixtureAt(176),old=prefix(f.scan,175);
  assert.equal(f.scan.ledger.at(-1).name,'176_storefront_seller_policies.sql');
  assert.equal(evaluate(f).status,'compatible');
  assert.deepEqual(evaluate(f).required_capabilities,evaluate(fixtureAt(175)).required_capabilities);
  f.host.release_records[0].schema_ledger_digests=[old.ledger_digest];
  assert(codes(evaluate(f)).includes('release_schema_unsupported'));
  const changed=fixtureAt(176);changed.scan.ledger.at(-1).sha256='d'.repeat(64);changed.scan.ledger_digest=compatibilityLedgerDigest(changed.scan.ledger);
  assert(codes(evaluate(changed)).includes('schema_ledger_mismatch'));
  const renamed=fixtureAt(176);renamed.scan.ledger.at(-1).name='176_unreviewed.sql';renamed.scan.ledger_digest=compatibilityLedgerDigest(renamed.scan.ledger);
  assert.deepEqual(codes(evaluate(renamed)),['schema_unknown']);
  const future=fixtureAt(179);future.scan.ledger.push({name:'180_unreviewed.sql',sha256:'e'.repeat(64)});
  future.scan.ledger_digest=compatibilityLedgerDigest(future.scan.ledger);
  assert.deepEqual(codes(evaluate(future)),['schema_unknown']);
});
test('schema176 rejects a gap before the unknown future migration',()=>{
  const f=fixtureAt(176);f.scan.ledger.at(-1).name='177_unreviewed.sql';
  f.scan.ledger_digest=compatibilityLedgerDigest(f.scan.ledger);
  assert.deepEqual(codes(evaluate(f)),['schema_ledger_invalid']);
});
test('retained seller policies schema176 floor refuses a schema175 observation without adding a written shape',()=>{
  const f=fixtureAt(176);
  f.host.rollback_floor.schema_ledger=structuredClone(f.scan.ledger);
  f.host.rollback_floor.schema_ledger_digest=f.scan.ledger_digest;
  assert.equal(evaluate(f).status,'compatible');
  const old=prefix(f.scan,175);
  f.host.observation.schema_ledger=old.ledger;
  f.host.observation.schema_ledger_digest=old.ledger_digest;
  f.host.release_records[0].schema_ledger_digests.push(old.ledger_digest);
  assert.deepEqual(f.host.observation.written_shapes,[]);
  assert(codes(evaluate(f)).includes('historical_schema_floor_mismatch'));
});

test('schema177 additive product gallery recognizes exact identity without a new reader floor',()=>{
  const f=fixtureAt(177),old=prefix(f.scan,176);
  assert.equal(f.scan.ledger.at(-1).name,'177_storefront_product_gallery.sql');
  assert.equal(evaluate(f).status,'compatible');
  assert.deepEqual(evaluate(f).required_capabilities,evaluate(fixtureAt(176)).required_capabilities);
  f.host.release_records[0].schema_ledger_digests=[old.ledger_digest];
  assert(codes(evaluate(f)).includes('release_schema_unsupported'));
  const changed=fixtureAt(177);changed.scan.ledger.at(-1).sha256='d'.repeat(64);changed.scan.ledger_digest=compatibilityLedgerDigest(changed.scan.ledger);
  assert(codes(evaluate(changed)).includes('schema_ledger_mismatch'));
  const renamed=fixtureAt(177);renamed.scan.ledger.at(-1).name='177_unreviewed.sql';renamed.scan.ledger_digest=compatibilityLedgerDigest(renamed.scan.ledger);
  assert.deepEqual(codes(evaluate(renamed)),['schema_unknown']);
  const future=fixtureAt(179);future.scan.ledger.push({name:'180_unreviewed.sql',sha256:'e'.repeat(64)});
  future.scan.ledger_digest=compatibilityLedgerDigest(future.scan.ledger);
  assert.deepEqual(codes(evaluate(future)),['schema_unknown']);
});
test('schema177 rejects a gap before the unknown future migration',()=>{
  const f=fixtureAt(177);f.scan.ledger.at(-1).name='178_unreviewed.sql';
  f.scan.ledger_digest=compatibilityLedgerDigest(f.scan.ledger);
  assert.deepEqual(codes(evaluate(f)),['schema_ledger_invalid']);
});
test('retained product gallery schema177 floor refuses a schema176 observation without adding a written shape',()=>{
  const f=fixtureAt(177);
  f.host.rollback_floor.schema_ledger=structuredClone(f.scan.ledger);
  f.host.rollback_floor.schema_ledger_digest=f.scan.ledger_digest;
  assert.equal(evaluate(f).status,'compatible');
  const old=prefix(f.scan,176);
  f.host.observation.schema_ledger=old.ledger;
  f.host.observation.schema_ledger_digest=old.ledger_digest;
  f.host.release_records[0].schema_ledger_digests.push(old.ledger_digest);
  assert.deepEqual(f.host.observation.written_shapes,[]);
  assert(codes(evaluate(f)).includes('historical_schema_floor_mismatch'));
});

test('schema180 additive member checkout order index recognizes exact identity without a new reader floor',()=>{
  const f=fixtureAt(180),old=prefix(f.scan,179);
  assert.deepEqual(f.scan.ledger.slice(-3).map(row=>row.name),[
    '178_guest_invitation_credit.sql','179_member_shared_skill_books.sql','180_member_checkout_order_index.sql',
  ]);
  assert.equal(f.scan.ledger.at(-1).name,'180_member_checkout_order_index.sql');
  assert.equal(evaluate(f).status,'compatible');
  assert.deepEqual(evaluate(f).required_capabilities,evaluate(fixtureAt(179)).required_capabilities);
  f.host.release_records[0].schema_ledger_digests=[old.ledger_digest];
  assert(codes(evaluate(f)).includes('release_schema_unsupported'));
  const changed=fixtureAt(180);changed.scan.ledger.at(-1).sha256='d'.repeat(64);changed.scan.ledger_digest=compatibilityLedgerDigest(changed.scan.ledger);
  assert(codes(evaluate(changed)).includes('schema_ledger_mismatch'));
  const renamed=fixtureAt(180);renamed.scan.ledger.at(-1).name='180_unreviewed.sql';renamed.scan.ledger_digest=compatibilityLedgerDigest(renamed.scan.ledger);
  assert.deepEqual(codes(evaluate(renamed)),['schema_unknown']);
  const future=fixtureAt(180);future.scan.ledger.push({name:'181_unreviewed.sql',sha256:'e'.repeat(64)});
  future.scan.ledger_digest=compatibilityLedgerDigest(future.scan.ledger);
  assert.deepEqual(codes(evaluate(future)),['schema_unknown']);
});
test('schema180 rejects a gap before the unknown future migration',()=>{
  const f=fixtureAt(180);f.scan.ledger.at(-1).name='181_unreviewed.sql';
  f.scan.ledger_digest=compatibilityLedgerDigest(f.scan.ledger);
  assert.deepEqual(codes(evaluate(f)),['schema_ledger_invalid']);
});
test('retained member checkout order index schema180 floor refuses a schema179 observation without adding a written shape',()=>{
  const f=fixtureAt(180);
  f.host.rollback_floor.schema_ledger=structuredClone(f.scan.ledger);
  f.host.rollback_floor.schema_ledger_digest=f.scan.ledger_digest;
  assert.equal(evaluate(f).status,'compatible');
  const old=prefix(f.scan,179);
  f.host.observation.schema_ledger=old.ledger;
  f.host.observation.schema_ledger_digest=old.ledger_digest;
  f.host.release_records[0].schema_ledger_digests.push(old.ledger_digest);
  assert.deepEqual(f.host.observation.written_shapes,[]);
  assert(codes(evaluate(f)).includes('historical_schema_floor_mismatch'));
});

test('schema180 order index requires the preceding schema179 skill-book ledger entry',()=>{
  const f=fixtureAt(180);
  f.scan.ledger=f.scan.ledger.filter(row=>row.name!=='179_member_shared_skill_books.sql');
  f.scan.ledger_digest=compatibilityLedgerDigest(f.scan.ledger);
  assert.deepEqual(codes(evaluate(f)),['schema_ledger_invalid']);
});
test('schema179 rejects a gap before the first commerce migration',()=>{
  const f=fixtureAt(180);f.scan.ledger.at(-1).name='181_member_checkout_order_index.sql';
  f.scan.ledger_digest=compatibilityLedgerDigest(f.scan.ledger);
  assert.deepEqual(codes(evaluate(f)),['schema_ledger_invalid']);
});
test('retained schema179 skill-book history stays recognized alongside a schema180 plan',()=>{
  const f=fixtureAt(180),retained=prefix(f.scan,179);
  assert.equal(retained.ledger.at(-1).name,'179_member_shared_skill_books.sql');
  f.host.rollback_floor.schema_ledger=structuredClone(retained.ledger);
  f.host.rollback_floor.schema_ledger_digest=retained.ledger_digest;
  f.host.observation.schema_ledger=retained.ledger;
  f.host.observation.schema_ledger_digest=retained.ledger_digest;
  f.host.release_records[0].schema_ledger_digests.push(retained.ledger_digest);
  const result=evaluate(f);
  assert.equal(result.status,'compatible');
  assert.deepEqual(result.required_shapes,[]);
  assert(result.required_capabilities.includes('community.guest-invitation-credit.v1'));
  for(const flag of ['deployment_authority','execution_authority','restore_proof'])assert.equal(result[flag],false);
  const older=prefix(f.scan,178);
  f.host.observation.schema_ledger=older.ledger;
  f.host.observation.schema_ledger_digest=older.ledger_digest;
  f.host.release_records[0].schema_ledger_digests.push(older.ledger_digest);
  assert(codes(evaluate(f)).includes('historical_schema_floor_mismatch'));
});

test('schema181 additive product variants recognizes exact identity without a new reader floor',()=>{
  const f=fixtureAt(181),old=prefix(f.scan,180);
  assert.equal(f.scan.ledger.at(-1).name,'181_storefront_product_variants.sql');
  assert.equal(evaluate(f).status,'compatible');
  assert.deepEqual(evaluate(f).required_capabilities,evaluate(fixtureAt(180)).required_capabilities);
  f.host.release_records[0].schema_ledger_digests=[old.ledger_digest];
  assert(codes(evaluate(f)).includes('release_schema_unsupported'));
  const changed=fixtureAt(181);changed.scan.ledger.at(-1).sha256='d'.repeat(64);changed.scan.ledger_digest=compatibilityLedgerDigest(changed.scan.ledger);
  assert(codes(evaluate(changed)).includes('schema_ledger_mismatch'));
  const renamed=fixtureAt(181);renamed.scan.ledger.at(-1).name='181_unreviewed.sql';renamed.scan.ledger_digest=compatibilityLedgerDigest(renamed.scan.ledger);
  assert.deepEqual(codes(evaluate(renamed)),['schema_unknown']);
  const future=fixtureAt(181);future.scan.ledger.push({name:'182_unreviewed.sql',sha256:'e'.repeat(64)});
  future.scan.ledger_digest=compatibilityLedgerDigest(future.scan.ledger);
  assert.deepEqual(codes(evaluate(future)),['schema_unknown']);
});
test('schema181 rejects a gap before the unknown future migration',()=>{
  const f=fixtureAt(181);f.scan.ledger.at(-1).name='182_unreviewed.sql';
  f.scan.ledger_digest=compatibilityLedgerDigest(f.scan.ledger);
  assert.deepEqual(codes(evaluate(f)),['schema_ledger_invalid']);
});
test('retained product variants schema181 floor refuses a schema180 observation without adding a written shape',()=>{
  const f=fixtureAt(181);
  f.host.rollback_floor.schema_ledger=structuredClone(f.scan.ledger);
  f.host.rollback_floor.schema_ledger_digest=f.scan.ledger_digest;
  assert.equal(evaluate(f).status,'compatible');
  const old=prefix(f.scan,180);
  f.host.observation.schema_ledger=old.ledger;
  f.host.observation.schema_ledger_digest=old.ledger_digest;
  f.host.release_records[0].schema_ledger_digests.push(old.ledger_digest);
  assert.deepEqual(f.host.observation.written_shapes,[]);
  assert(codes(evaluate(f)).includes('historical_schema_floor_mismatch'));
});

test('schema182 order notification check extension recognizes exact identity without a new reader floor',()=>{
  const f=fixtureAt(182),old=prefix(f.scan,181);
  assert.equal(f.scan.ledger.at(-1).name,'182_commerce_order_notifications.sql');
  assert.equal(evaluate(f).status,'compatible');
  assert.deepEqual(evaluate(f).required_capabilities,evaluate(fixtureAt(181)).required_capabilities);
  f.host.release_records[0].schema_ledger_digests=[old.ledger_digest];
  assert(codes(evaluate(f)).includes('release_schema_unsupported'));
  const changed=fixtureAt(182);changed.scan.ledger.at(-1).sha256='d'.repeat(64);changed.scan.ledger_digest=compatibilityLedgerDigest(changed.scan.ledger);
  assert(codes(evaluate(changed)).includes('schema_ledger_mismatch'));
  const renamed=fixtureAt(182);renamed.scan.ledger.at(-1).name='182_unreviewed.sql';renamed.scan.ledger_digest=compatibilityLedgerDigest(renamed.scan.ledger);
  assert.deepEqual(codes(evaluate(renamed)),['schema_unknown']);
  const future=fixtureAt(182);future.scan.ledger.push({name:'183_unreviewed.sql',sha256:'e'.repeat(64)});
  future.scan.ledger_digest=compatibilityLedgerDigest(future.scan.ledger);
  assert.deepEqual(codes(evaluate(future)),['schema_unknown']);
});
test('schema182 rejects a gap before the unknown future migration',()=>{
  const f=fixtureAt(182);f.scan.ledger.at(-1).name='183_unreviewed.sql';
  f.scan.ledger_digest=compatibilityLedgerDigest(f.scan.ledger);
  assert.deepEqual(codes(evaluate(f)),['schema_ledger_invalid']);
});
test('retained order notifications schema182 floor refuses a schema181 observation without adding a written shape',()=>{
  const f=fixtureAt(182);
  f.host.rollback_floor.schema_ledger=structuredClone(f.scan.ledger);
  f.host.rollback_floor.schema_ledger_digest=f.scan.ledger_digest;
  assert.equal(evaluate(f).status,'compatible');
  const old=prefix(f.scan,181);
  f.host.observation.schema_ledger=old.ledger;
  f.host.observation.schema_ledger_digest=old.ledger_digest;
  f.host.release_records[0].schema_ledger_digests.push(old.ledger_digest);
  assert.deepEqual(f.host.observation.written_shapes,[]);
  assert(codes(evaluate(f)).includes('historical_schema_floor_mismatch'));
});

test('schema183 additive store categories recognizes exact identity without a new reader floor',()=>{
  const f=fixtureAt(183),old=prefix(f.scan,182);
  assert.equal(f.scan.ledger.at(-1).name,'183_storefront_categories.sql');
  assert.equal(evaluate(f).status,'compatible');
  assert.deepEqual(evaluate(f).required_capabilities,evaluate(fixtureAt(182)).required_capabilities);
  f.host.release_records[0].schema_ledger_digests=[old.ledger_digest];
  assert(codes(evaluate(f)).includes('release_schema_unsupported'));
  const changed=fixtureAt(183);changed.scan.ledger.at(-1).sha256='d'.repeat(64);changed.scan.ledger_digest=compatibilityLedgerDigest(changed.scan.ledger);
  assert(codes(evaluate(changed)).includes('schema_ledger_mismatch'));
  const renamed=fixtureAt(183);renamed.scan.ledger.at(-1).name='183_unreviewed.sql';renamed.scan.ledger_digest=compatibilityLedgerDigest(renamed.scan.ledger);
  assert.deepEqual(codes(evaluate(renamed)),['schema_unknown']);
  const future=fixtureAt(183);future.scan.ledger.push({name:'184_unreviewed.sql',sha256:'e'.repeat(64)});
  future.scan.ledger_digest=compatibilityLedgerDigest(future.scan.ledger);
  assert.deepEqual(codes(evaluate(future)),['schema_unknown']);
});
test('schema183 rejects a gap before the unknown future migration',()=>{
  const f=fixtureAt(183);f.scan.ledger.at(-1).name='184_unreviewed.sql';
  f.scan.ledger_digest=compatibilityLedgerDigest(f.scan.ledger);
  assert.deepEqual(codes(evaluate(f)),['schema_ledger_invalid']);
});
test('retained store categories schema183 floor refuses a schema182 observation without adding a written shape',()=>{
  const f=fixtureAt(183);
  f.host.rollback_floor.schema_ledger=structuredClone(f.scan.ledger);
  f.host.rollback_floor.schema_ledger_digest=f.scan.ledger_digest;
  assert.equal(evaluate(f).status,'compatible');
  const old=prefix(f.scan,182);
  f.host.observation.schema_ledger=old.ledger;
  f.host.observation.schema_ledger_digest=old.ledger_digest;
  f.host.release_records[0].schema_ledger_digests.push(old.ledger_digest);
  assert.deepEqual(f.host.observation.written_shapes,[]);
  assert(codes(evaluate(f)).includes('historical_schema_floor_mismatch'));
});


test('schema184 author opt-in records recognize exact identity without a new reader floor',()=>{
  const f=fixtureAt(184),old=prefix(f.scan,183);
  assert.equal(f.scan.ledger.at(-1).name,'184_public_social_posts.sql');
  const result=evaluate(f);
  assert.equal(result.status,'compatible');
  assert.deepEqual(result.required_capabilities,evaluate(fixtureAt(183)).required_capabilities);
  for(const flag of ['deployment_authority','execution_authority','restore_proof']) assert.equal(result[flag],false);
  f.host.release_records[0].schema_ledger_digests=[old.ledger_digest];
  assert(codes(evaluate(f)).includes('release_schema_unsupported'));
  const changed=fixtureAt(184);changed.scan.ledger.at(-1).sha256='d'.repeat(64);changed.scan.ledger_digest=compatibilityLedgerDigest(changed.scan.ledger);
  assert(codes(evaluate(changed)).includes('schema_ledger_mismatch'));
  const renamed=fixtureAt(184);renamed.scan.ledger.at(-1).name='184_unreviewed.sql';renamed.scan.ledger_digest=compatibilityLedgerDigest(renamed.scan.ledger);
  assert.deepEqual(codes(evaluate(renamed)),['schema_unknown']);
  const future=fixtureAt(184);future.scan.ledger.push({name:'185_unreviewed.sql',sha256:'e'.repeat(64)});
  future.scan.ledger_digest=compatibilityLedgerDigest(future.scan.ledger);
  assert.deepEqual(codes(evaluate(future)),['schema_unknown']);
});
test('schema184 rejects a gap before the unknown future migration',()=>{
  const f=fixtureAt(184);f.scan.ledger.at(-1).name='185_unreviewed.sql';
  f.scan.ledger_digest=compatibilityLedgerDigest(f.scan.ledger);
  assert.deepEqual(codes(evaluate(f)),['schema_ledger_invalid']);
});
test('retained public sharing schema184 floor refuses a schema183 observation without adding a written shape',()=>{
  const f=fixtureAt(184);
  f.host.rollback_floor.schema_ledger=structuredClone(f.scan.ledger);
  f.host.rollback_floor.schema_ledger_digest=f.scan.ledger_digest;
  assert.equal(evaluate(f).status,'compatible');
  const old=prefix(f.scan,183);
  f.host.observation.schema_ledger=old.ledger;
  f.host.observation.schema_ledger_digest=old.ledger_digest;
  f.host.release_records[0].schema_ledger_digests.push(old.ledger_digest);
  assert.deepEqual(f.host.observation.written_shapes,[]);
  assert(codes(evaluate(f)).includes('historical_schema_floor_mismatch'));
});


test('schema185 hosted self-ship records recognize exact identity without a new reader floor',()=>{
  const f=fixtureAt(185),old=prefix(f.scan,184);
  assert.equal(f.scan.ledger.at(-1).name,'185_hosted_self_ship.sql');
  const result=evaluate(f);
  assert.equal(result.status,'compatible');
  assert.deepEqual(result.required_capabilities,evaluate(fixtureAt(184)).required_capabilities);
  for(const flag of ['deployment_authority','execution_authority','restore_proof']) assert.equal(result[flag],false);
  f.host.release_records[0].schema_ledger_digests=[old.ledger_digest];
  assert(codes(evaluate(f)).includes('release_schema_unsupported'));
  const changed=fixtureAt(185);changed.scan.ledger.at(-1).sha256='d'.repeat(64);changed.scan.ledger_digest=compatibilityLedgerDigest(changed.scan.ledger);
  assert(codes(evaluate(changed)).includes('schema_ledger_mismatch'));
  const renamed=fixtureAt(185);renamed.scan.ledger.at(-1).name='185_unreviewed.sql';renamed.scan.ledger_digest=compatibilityLedgerDigest(renamed.scan.ledger);
  assert.deepEqual(codes(evaluate(renamed)),['schema_unknown']);
  const future=fixtureAt(185);future.scan.ledger.push({name:'186_unreviewed.sql',sha256:'e'.repeat(64)});
  future.scan.ledger_digest=compatibilityLedgerDigest(future.scan.ledger);
  assert.deepEqual(codes(evaluate(future)),['schema_unknown']);
});
test('schema185 rejects a gap before the unknown future migration',()=>{
  const f=fixtureAt(185);f.scan.ledger.at(-1).name='186_unreviewed.sql';
  f.scan.ledger_digest=compatibilityLedgerDigest(f.scan.ledger);
  assert.deepEqual(codes(evaluate(f)),['schema_ledger_invalid']);
});
test('retained hosted self-ship schema185 floor refuses a schema184 observation without adding a written shape',()=>{
  const f=fixtureAt(185);
  f.host.rollback_floor.schema_ledger=structuredClone(f.scan.ledger);
  f.host.rollback_floor.schema_ledger_digest=f.scan.ledger_digest;
  assert.equal(evaluate(f).status,'compatible');
  const old=prefix(f.scan,184);
  f.host.observation.schema_ledger=old.ledger;
  f.host.observation.schema_ledger_digest=old.ledger_digest;
  f.host.release_records[0].schema_ledger_digests.push(old.ledger_digest);
  assert.deepEqual(f.host.observation.written_shapes,[]);
  assert(codes(evaluate(f)).includes('historical_schema_floor_mismatch'));
});

test('self-ship shape requires an explicitly approved reader and survives intake off',()=>{
  const f=fixtureAt(185);f.input.enable_shapes=['commerce.hosted-self-ship.v1'];
  assert(codes(evaluate(f)).includes('release_capability_missing'));
  f.host.release_records[0].capabilities.push('commerce.hosted-self-ship.v1');
  assert.equal(evaluate(f).status,'compatible');
  f.input.enable_shapes=[];f.host.observation.written_shapes=['commerce.hosted-self-ship.v1'];
  assert(evaluate(f).required_capabilities.includes('commerce.hosted-self-ship.v1'));
  f.host.release_records[0].capabilities=f.host.release_records[0].capabilities.filter(x=>x!=='commerce.hosted-self-ship.v1');
  assert(codes(evaluate(f)).includes('release_capability_missing'));
  const renamed=fixtureAt(185);renamed.scan.ledger.at(-1).name='185_unreviewed.sql';renamed.scan.ledger_digest=compatibilityLedgerDigest(renamed.scan.ledger);
  assert(codes(evaluate(renamed)).includes('schema_unknown'));
});

test('schema186 journal tables recognize exact identity without a new reader floor',()=>{
  const f=fixtureAt(186),old=prefix(f.scan,185);
  assert.equal(f.scan.ledger.at(-1).name,'186_community_journal.sql');
  const result=evaluate(f);
  assert.equal(result.status,'compatible');
  assert.deepEqual(result.required_capabilities,evaluate(fixtureAt(185)).required_capabilities);
  for(const flag of ['deployment_authority','execution_authority','restore_proof']) assert.equal(result[flag],false);
  f.host.release_records[0].schema_ledger_digests=[old.ledger_digest];
  assert(codes(evaluate(f)).includes('release_schema_unsupported'));
  const changed=fixtureAt(186);changed.scan.ledger.at(-1).sha256='d'.repeat(64);changed.scan.ledger_digest=compatibilityLedgerDigest(changed.scan.ledger);
  assert(codes(evaluate(changed)).includes('schema_ledger_mismatch'));
  const renamed=fixtureAt(186);renamed.scan.ledger.at(-1).name='186_unreviewed.sql';renamed.scan.ledger_digest=compatibilityLedgerDigest(renamed.scan.ledger);
  assert.deepEqual(codes(evaluate(renamed)),['schema_unknown']);
  const future=fixtureAt(186);future.scan.ledger.push({name:'187_unreviewed.sql',sha256:'e'.repeat(64)});
  future.scan.ledger_digest=compatibilityLedgerDigest(future.scan.ledger);
  assert.deepEqual(codes(evaluate(future)),['schema_unknown']);
});
test('schema186 rejects a gap before the unknown future migration',()=>{
  const f=fixtureAt(186);f.scan.ledger.at(-1).name='187_unreviewed.sql';
  f.scan.ledger_digest=compatibilityLedgerDigest(f.scan.ledger);
  assert.deepEqual(codes(evaluate(f)),['schema_ledger_invalid']);
});
test('retained journal schema186 floor refuses a schema185 observation without adding a written shape',()=>{
  const f=fixtureAt(186);
  f.host.rollback_floor.schema_ledger=structuredClone(f.scan.ledger);
  f.host.rollback_floor.schema_ledger_digest=f.scan.ledger_digest;
  assert.equal(evaluate(f).status,'compatible');
  const old=prefix(f.scan,185);
  f.host.observation.schema_ledger=old.ledger;
  f.host.observation.schema_ledger_digest=old.ledger_digest;
  f.host.release_records[0].schema_ledger_digests.push(old.ledger_digest);
  assert.deepEqual(f.host.observation.written_shapes,[]);
  assert(codes(evaluate(f)).includes('historical_schema_floor_mismatch'));
});

test('schema187 recognition requires independently approved exact contact retention ledger bytes', () => {
  const f = fixtureAt(187), old = prefix(f.scan, 186);
  assert.equal(f.scan.ledger.at(-1).name, '187_checkout_contact_retention.sql');
  const result = evaluate(f);
  assert.equal(result.status, 'compatible');
  assert.deepEqual(result.required_shapes, []);
  assert(result.required_capabilities.includes('commerce.checkout-contact-retention.v1'));
  for (const flag of ['deployment_authority', 'execution_authority', 'restore_proof']) assert.equal(result[flag], false);
  f.host.release_records[0].schema_ledger_digests = [old.ledger_digest];
  assert(codes(evaluate(f)).includes('release_schema_unsupported'));
  f.scan = old;
  f.host.observation.schema_ledger = old.ledger;
  f.host.observation.schema_ledger_digest = old.ledger_digest;
  assert.equal(evaluate(f).status, 'compatible');
  const changed = fixtureAt(187); changed.scan.ledger.at(-1).sha256 = 'd'.repeat(64);
  changed.scan.ledger_digest = compatibilityLedgerDigest(changed.scan.ledger);
  assert(codes(evaluate(changed)).includes('schema_ledger_mismatch'));
  const renamed = fixtureAt(187); renamed.scan.ledger.at(-1).name = '187_unreviewed.sql';
  renamed.scan.ledger_digest = compatibilityLedgerDigest(renamed.scan.ledger);
  assert.deepEqual(codes(evaluate(renamed)), ['schema_unknown']);
  const future = fixtureAt(187); future.scan.ledger.push({ name: '188_unreviewed.sql', sha256: 'e'.repeat(64) });
  future.scan.ledger_digest = compatibilityLedgerDigest(future.scan.ledger);
  assert.deepEqual(codes(evaluate(future)), ['schema_unknown']);
});

for (const version of ['v2', 'v3']) for (const missing of ['candidate', 'active']) {
  test(`schema187 ${version} fences the ${missing} retention scheduler even with checkout off`, () => {
    const f = fixtureAt(187), capability = 'commerce.checkout-contact-retention.v1';
    if (version === 'v3') {
      f.host.schema = 'freedom.release-compatibility-host/v3';
      f.host.migration_profile = { format: DAG_MIGRATIONS,
        legacy: { format: LEGACY_MIGRATIONS, first: 1, last: 187, known_gaps: [22] },
        legacy_ledger: structuredClone(f.scan.ledger) };
    }
    const active = { source_sha: 'c'.repeat(40), artifact_sha256: 'd'.repeat(64) };
    f.host.observation.active_releases = [active];
    f.host.release_records.push({ ...structuredClone(f.host.release_records[0]), ...active });
    assert.equal(evaluate(f).status, 'compatible');
    f.host.release_records[missing === 'candidate' ? 0 : 1].capabilities =
      f.host.release_records[missing === 'candidate' ? 0 : 1].capabilities.filter(c => c !== capability);
    const result = evaluate(f);
    assert.equal(result.status, 'incompatible');
    assert.equal(result.checked_releases, 2);
    assert.deepEqual(result.required_shapes, []);
    assert(result.issues.some(i => i.code === 'release_capability_missing' && i.capability === capability &&
      i.source_sha === (missing === 'candidate' ? f.input.candidate.source_sha : active.source_sha)));
  });
}

test('a schema186 restore and rollback plan cannot erase retained schema187 contact retention', () => {
  const f = fixtureAt(187), older = prefix(f.scan, 186), capability = 'commerce.checkout-contact-retention.v1';
  f.host.rollback_floor.schema_ledger = structuredClone(f.scan.ledger);
  f.host.rollback_floor.schema_ledger_digest = f.scan.ledger_digest;
  f.scan = older;
  f.host.observation.schema_ledger = older.ledger;
  f.host.observation.schema_ledger_digest = older.ledger_digest;
  f.host.release_records[0].schema_ledger_digests = [older.ledger_digest];
  f.host.release_records[0].capabilities = f.host.release_records[0].capabilities.filter(c => c !== capability);
  const result = evaluate(f);
  assert.equal(result.status, 'incompatible');
  assert(codes(result).includes('historical_schema_floor_mismatch'));
  assert(result.required_capabilities.includes(capability));
  assert(result.issues.some(i => i.code === 'release_capability_missing' && i.capability === capability));
});

for (const source of ['enable_shapes', 'enabled_shapes', 'written_shapes', 'rollback_floor_shapes', 'capability_floor']) {
  test(`contact retention ${source} cannot be acknowledged on schema186`, () => {
    const f = fixtureAt(186), shape = 'commerce.checkout-contact-retention.v1';
    if (source === 'enable_shapes') f.input.enable_shapes = [shape];
    else if (source === 'rollback_floor_shapes') f.host.rollback_floor_shapes = [shape];
    else if (source === 'capability_floor') f.host.rollback_floor.capabilities = [shape];
    else f.host.observation[source] = [shape];
    const result = evaluate(f);
    assert.equal(result.status, 'incompatible');
    assert(result.issues.some(i => i.shape === shape && i.code.endsWith('shape_schema_missing')));
  });
}

test('schema186 alone does not require the schema187 contact retention capability', () => {
  const f = fixtureAt(186), capability = 'commerce.checkout-contact-retention.v1';
  f.host.release_records[0].capabilities = f.host.release_records[0].capabilities.filter(c => c !== capability);
  const result = evaluate(f);
  assert.equal(result.status, 'compatible');
  assert.equal(result.required_capabilities.includes(capability), false);
});

test('schema187 rejects a gap before the unknown future migration', () => {
  const f = fixtureAt(187); f.scan.ledger.at(-1).name = '188_unreviewed.sql';
  f.scan.ledger_digest = compatibilityLedgerDigest(f.scan.ledger);
  assert.deepEqual(codes(evaluate(f)), ['schema_ledger_invalid']);
});

test('schema188 paid cancellation records recognize exact identity without a new reader floor',()=>{
  const f=fixtureAt(188),old=prefix(f.scan,187);
  assert.equal(f.scan.ledger.at(-1).name,'188_paid_order_cancellation.sql');
  const result=evaluate(f);
  assert.equal(result.status,'compatible');
  assert.deepEqual(result.required_capabilities,evaluate(fixtureAt(187)).required_capabilities);
  for(const flag of ['deployment_authority','execution_authority','restore_proof']) assert.equal(result[flag],false);
  f.host.release_records[0].schema_ledger_digests=[old.ledger_digest];
  assert(codes(evaluate(f)).includes('release_schema_unsupported'));
  const changed=fixtureAt(188);changed.scan.ledger.at(-1).sha256='d'.repeat(64);changed.scan.ledger_digest=compatibilityLedgerDigest(changed.scan.ledger);
  assert(codes(evaluate(changed)).includes('schema_ledger_mismatch'));
  const renamed=fixtureAt(188);renamed.scan.ledger.at(-1).name='188_unreviewed.sql';renamed.scan.ledger_digest=compatibilityLedgerDigest(renamed.scan.ledger);
  assert.deepEqual(codes(evaluate(renamed)),['schema_unknown']);
  const future=fixtureAt(188);future.scan.ledger.push({name:'189_unreviewed.sql',sha256:'e'.repeat(64)});
  future.scan.ledger_digest=compatibilityLedgerDigest(future.scan.ledger);
  assert.deepEqual(codes(evaluate(future)),['schema_unknown']);
});
test('schema188 rejects a gap before the unknown future migration',()=>{
  const f=fixtureAt(188);f.scan.ledger.at(-1).name='189_unreviewed.sql';
  f.scan.ledger_digest=compatibilityLedgerDigest(f.scan.ledger);
  assert.deepEqual(codes(evaluate(f)),['schema_ledger_invalid']);
});
test('retained paid cancellation schema188 floor refuses a schema187 observation without adding a written shape',()=>{
  const f=fixtureAt(188);
  f.host.rollback_floor.schema_ledger=structuredClone(f.scan.ledger);
  f.host.rollback_floor.schema_ledger_digest=f.scan.ledger_digest;
  assert.equal(evaluate(f).status,'compatible');
  const old=prefix(f.scan,187);
  f.host.observation.schema_ledger=old.ledger;
  f.host.observation.schema_ledger_digest=old.ledger_digest;
  f.host.release_records[0].schema_ledger_digests.push(old.ledger_digest);
  assert.deepEqual(f.host.observation.written_shapes,[]);
  assert(codes(evaluate(f)).includes('historical_schema_floor_mismatch'));
});

test('paid-cancellation shape requires an explicitly approved reader and survives retained records',()=>{
  const f=fixtureAt(188);f.input.enable_shapes=['commerce.paid-cancellation.v1'];
  assert(codes(evaluate(f)).includes('release_capability_missing'));
  f.host.release_records[0].capabilities.push('commerce.paid-cancellation.v1');
  assert.equal(evaluate(f).status,'compatible');
  f.input.enable_shapes=[];f.host.observation.written_shapes=['commerce.paid-cancellation.v1'];
  assert(evaluate(f).required_capabilities.includes('commerce.paid-cancellation.v1'));
  f.host.release_records[0].capabilities=f.host.release_records[0].capabilities.filter(x=>x!=='commerce.paid-cancellation.v1');
  assert(codes(evaluate(f)).includes('release_capability_missing'));
  const renamed=fixtureAt(188);renamed.scan.ledger.at(-1).name='188_unreviewed.sql';renamed.scan.ledger_digest=compatibilityLedgerDigest(renamed.scan.ledger);
  assert(codes(evaluate(renamed)).includes('schema_unknown'));
});

test('schema189 recognizes exact drop-ship terms without claiming intake or authority',()=>{
 const f=fixtureAt(189);assert.equal(f.scan.ledger.at(-1).name,'189_hosted_drop_ship.sql');
 const result=evaluate(f);assert.equal(result.status,'compatible');assert.deepEqual(result.required_capabilities,evaluate(fixtureAt(188)).required_capabilities);
 for(const flag of ['deployment_authority','execution_authority','restore_proof'])assert.equal(result[flag],false);
 const renamed=fixtureAt(189);renamed.scan.ledger.at(-1).name='189_unreviewed.sql';renamed.scan.ledger_digest=compatibilityLedgerDigest(renamed.scan.ledger);assert.deepEqual(codes(evaluate(renamed)),['schema_unknown']);
 const changed=fixtureAt(189);changed.scan.ledger.at(-1).sha256='d'.repeat(64);changed.scan.ledger_digest=compatibilityLedgerDigest(changed.scan.ledger);assert(codes(evaluate(changed)).includes('schema_ledger_mismatch'));
});
for(const history of ['enable_shapes','enabled_shapes','written_shapes','rollback_floor_shapes'])test(`drop-ship ${history} retains supplier, self-ship and checkout readers with intake off`,()=>{
 const f=fixtureAt(189);if(history==='enable_shapes')f.input.enable_shapes=['commerce.hosted-drop-ship.v1'];else if(history==='rollback_floor_shapes')f.host.rollback_floor_shapes=['commerce.hosted-drop-ship.v1'];else f.host.observation[history]=['commerce.hosted-drop-ship.v1'];
 assert(codes(evaluate(f)).includes('release_capability_missing'));
 f.host.release_records[0].capabilities.push('commerce.hosted-drop-ship.v1','commerce.hosted-self-ship.v1');assert.equal(evaluate(f).status,'compatible');
 for(const cap of ['commerce.hosted-drop-ship.v1','commerce.hosted-self-ship.v1','commerce.hosted-checkout.v1']){const missing=structuredClone(f);missing.host.release_records[0].capabilities=missing.host.release_records[0].capabilities.filter(c=>c!==cap);assert(codes(evaluate(missing)).includes('release_capability_missing'));}
 f.host.rollback_floor.capabilities.push('commerce.hosted-drop-ship.v1');
 const prior=prefix(f.scan,188);f.host.observation.schema_ledger=prior.ledger;f.host.observation.schema_ledger_digest=prior.ledger_digest;f.host.release_records[0].schema_ledger_digests.push(prior.ledger_digest);
 assert.notEqual(evaluate(f).status,'compatible','retained consent cannot be served by a schema188 observation');
});

const NULL_SAFE_PASSWORD = 'identity.passwordless-null-safe.v1';
function googleHostVersion(f, version) {
  if (version === 'v3') {
    f.host.schema = 'freedom.release-compatibility-host/v3';
    f.host.migration_profile = { format: DAG_MIGRATIONS,
      legacy: { format: LEGACY_MIGRATIONS, first: 1, last: Number(f.scan.ledger.at(-1).name.slice(0, 3)), known_gaps: f.scan.known_gaps.filter(n => n <= Number(f.scan.ledger.at(-1).name.slice(0, 3))) },
      legacy_ledger: structuredClone(f.scan.ledger) };
  }
  return f;
}
for (const version of ['v2', 'v3']) {
  test(`schema190 ${version} exact approved NULL-safe source is compatible without enabling Google`, () => {
    const f = googleHostVersion(fixtureAt(190), version), result = evaluate(f);
    assert.equal(f.scan.ledger.at(-1).name, '190_google_identity.sql');
    assert.equal(result.status, 'compatible'); assert.deepEqual(result.issues, []);
    assert.deepEqual(result.required_shapes, []);
    assert(result.required_capabilities.includes(NULL_SAFE_PASSWORD));
    for (const field of ['deployment_authority','execution_authority','restore_proof']) assert.equal(result[field], false);
  });
  for (const missing of ['candidate', 'active']) test(`schema190 ${version} rejects ${missing} without NULL-safe capability with Google off`, () => {
    const f = googleHostVersion(fixtureAt(190), version);
    const active = { source_sha: 'c'.repeat(40), artifact_sha256: 'd'.repeat(64) };
    f.host.observation.active_releases = [active];
    f.host.release_records.push({ ...structuredClone(f.host.release_records[0]), ...active, evidence_id: 'synthetic-old-active' });
    assert.equal(evaluate(f).status, 'compatible');
    const record = f.host.release_records[missing === 'candidate' ? 0 : 1];
    record.capabilities = record.capabilities.filter(c => c !== NULL_SAFE_PASSWORD);
    const result = evaluate(f); assert.equal(result.status, 'incompatible'); assert.equal(result.checked_releases, 2);
    assert.deepEqual(result.required_shapes, []);
    assert(result.issues.some(i => i.code === 'release_capability_missing' && i.capability === NULL_SAFE_PASSWORD && i.source_sha === record.source_sha));
  });
  test(`schema190 ${version} retained ledger cannot be erased by a schema189 restore and plan`, () => {
    const f = fixtureAt(190), older = prefix(f.scan, 189);
    f.host.rollback_floor.schema_ledger = structuredClone(f.scan.ledger);
    f.host.rollback_floor.schema_ledger_digest = f.scan.ledger_digest;
    f.scan = older; f.host.observation.schema_ledger = structuredClone(older.ledger);
    f.host.observation.schema_ledger_digest = older.ledger_digest;
    f.host.release_records[0].schema_ledger_digests = [older.ledger_digest];
    f.host.release_records[0].capabilities = f.host.release_records[0].capabilities.filter(c => c !== NULL_SAFE_PASSWORD);
    googleHostVersion(f, version);
    const result = evaluate(f); assert.equal(result.status, 'incompatible');
    assert(codes(result).includes('historical_schema_floor_mismatch'));
    assert(result.required_capabilities.includes(NULL_SAFE_PASSWORD));
    assert(result.issues.some(i => i.code === 'release_capability_missing' && i.capability === NULL_SAFE_PASSWORD));
  });
}
test('schema189 alone does not require NULL-safe password capability', () => {
  const f = fixtureAt(189);
  f.host.release_records[0].capabilities = f.host.release_records[0].capabilities.filter(c => c !== NULL_SAFE_PASSWORD);
  const result = evaluate(f); assert.equal(result.status, 'compatible');
  assert(!result.required_capabilities.includes(NULL_SAFE_PASSWORD));
});
test('retained NULL-safe capability cannot be acknowledged with schema189 history', () => {
  const f = fixtureAt(189); f.host.rollback_floor.capabilities = [NULL_SAFE_PASSWORD];
  const result = evaluate(f); assert.equal(result.status, 'incompatible');
  assert(result.issues.some(i => i.code === 'shape_schema_missing' && i.shape === NULL_SAFE_PASSWORD));
  assert(result.issues.some(i => i.code === 'historical_shape_schema_missing' && i.shape === NULL_SAFE_PASSWORD));
});
test('planned190 cannot erase retained NULL-safe capability schema floor on observed189', () => {
  const f = fixtureAt(190), older = prefix(f.scan, 189);
  f.host.rollback_floor.capabilities = [NULL_SAFE_PASSWORD];
  f.host.observation.schema_ledger = older.ledger; f.host.observation.schema_ledger_digest = older.ledger_digest;
  f.host.release_records[0].schema_ledger_digests.push(older.ledger_digest);
  const result = evaluate(f); assert.equal(result.status, 'incompatible');
  assert(result.issues.some(i => i.code === 'historical_shape_schema_missing' && i.shape === NULL_SAFE_PASSWORD));
});
test('schema190 exact names and SQL/approval digests remain mandatory', () => {
  const f = fixtureAt(190); f.host.release_records[0].schema_ledger_digests = [prefix(f.scan, 189).ledger_digest];
  assert(codes(evaluate(f)).includes('release_schema_unsupported'));
  const changed = fixtureAt(190); changed.scan.ledger.at(-1).sha256 = 'd'.repeat(64);
  changed.scan.ledger_digest = compatibilityLedgerDigest(changed.scan.ledger);
  assert(codes(evaluate(changed)).includes('schema_ledger_mismatch'));
  const renamed = fixtureAt(190); renamed.scan.ledger.at(-1).name = '190_unreviewed.sql';
  renamed.scan.ledger_digest = compatibilityLedgerDigest(renamed.scan.ledger);
  assert.deepEqual(codes(evaluate(renamed)), ['schema_unknown']);
  const future = fixtureAt(190); future.scan.ledger.push({name: '191_unreviewed.sql', sha256: 'e'.repeat(64)});
  future.scan.ledger_digest = compatibilityLedgerDigest(future.scan.ledger);
  assert.deepEqual(codes(evaluate(future)), ['schema_unknown']);
});

for (const missing of ['active', 'candidate']) test(`schema190 v3 mixed DAG refuses NULL-unsafe ${missing} without borrowing later node support`, () => {
  const catalog = catalogs(), f = v3Fixture(catalog.ab, catalog.ab.ledger);
  assert(legacyOf(f.scan).some(row => row.name === '190_google_identity.sql'));
  assert(f.scan.ledger.some(row => row.name.startsWith('v2_')));
  const active = { source_sha: 'e'.repeat(40), artifact_sha256: 'f'.repeat(64) };
  f.host.observation.active_releases = [active];
  f.host.release_records.push({ ...structuredClone(f.host.release_records[0]), ...active, evidence_id: 'synthetic-mixed-dag-active' });
  assert.equal(evaluate(f).status, 'compatible');
  const record = f.host.release_records[missing === 'candidate' ? 0 : 1];
  record.capabilities = record.capabilities.filter(value => value !== NULL_SAFE_PASSWORD);
  const result = evaluate(f);
  assert.equal(result.status, 'incompatible'); assert.equal(result.checked_releases, 2);
  assert.deepEqual(result.required_shapes, []);
  assert(result.required_capabilities.includes(NULL_SAFE_PASSWORD));
  assert(result.issues.some(issue => issue.code === 'release_capability_missing' && issue.capability === NULL_SAFE_PASSWORD && issue.source_sha === record.source_sha));
  for (const flag of ['deployment_authority', 'execution_authority', 'restore_proof']) assert.equal(result[flag], false);
});

test('schema198 catalog publications and guild book binding preserve schema197 approval boundaries and reject unknown ledger names',()=>{
  const f=fixtureAt(198),old=prefix(f.scan,197);
  assert.equal(f.scan.ledger.at(-1).name,'198_member_shared_skill_books_language_guild.sql');
  const result=evaluate(f);assert.equal(result.status,'compatible');assert.deepEqual(result.required_shapes,[]);
  assert.deepEqual(result.required_capabilities,evaluate(fixtureAt(197)).required_capabilities);
  for(const flag of ['deployment_authority','execution_authority','restore_proof'])assert.equal(result[flag],false);
  f.host.release_records[0].schema_ledger_digests=[old.ledger_digest];
  assert(evaluate(f).issues.some(i=>i.code==='release_schema_unsupported'));
  const renamed=fixtureAt(198);renamed.scan.ledger.at(-1).name='198_unreviewed.sql';
  renamed.scan.ledger_digest=compatibilityLedgerDigest(renamed.scan.ledger);
  assert(evaluate(renamed).issues.some(i=>i.code==='schema_unknown'));
  const future=fixtureAt(198);future.scan.ledger.push({name:'199_unreviewed.sql',sha256:'e'.repeat(64)});
  future.scan.ledger_digest=compatibilityLedgerDigest(future.scan.ledger);
  assert.deepEqual(codes(evaluate(future)),['schema_unknown']);
});


test('schema199 descriptive prizes require exact schema approval without claiming award or release authority',()=>{
 const f=fixtureAt(199),old=prefix(f.scan,198);
 assert.equal(f.scan.ledger.at(-1).name,'199_event_prize_details.sql');
 const result=evaluate(f);assert.equal(result.status,'compatible');assert.deepEqual(result.required_shapes,[]);
 assert.deepEqual(result.required_capabilities,evaluate(fixtureAt(198)).required_capabilities);
 for(const flag of ['deployment_authority','execution_authority','restore_proof'])assert.equal(result[flag],false);
 f.host.release_records[0].schema_ledger_digests=[old.ledger_digest];assert(evaluate(f).issues.some(i=>i.code==='release_schema_unsupported'));
 const renamed=fixtureAt(199);renamed.scan.ledger.at(-1).name='199_unreviewed.sql';renamed.scan.ledger_digest=compatibilityLedgerDigest(renamed.scan.ledger);assert.deepEqual(codes(evaluate(renamed)),['schema_unknown']);
 const changed=fixtureAt(199);changed.scan.ledger.at(-1).sha256='d'.repeat(64);changed.scan.ledger_digest=compatibilityLedgerDigest(changed.scan.ledger);assert(codes(evaluate(changed)).includes('schema_ledger_mismatch'));
 const future=fixtureAt(199);future.scan.ledger.push({name:'200_unreviewed.sql',sha256:'e'.repeat(64)});future.scan.ledger_digest=compatibilityLedgerDigest(future.scan.ledger);assert.deepEqual(codes(evaluate(future)),['schema_unknown']);
 const restored=fixtureAt(199);restored.host.rollback_floor.schema_ledger=structuredClone(restored.scan.ledger);restored.host.rollback_floor.schema_ledger_digest=restored.scan.ledger_digest;restored.host.observation.schema_ledger=old.ledger;restored.host.observation.schema_ledger_digest=old.ledger_digest;restored.host.release_records[0].schema_ledger_digests.push(old.ledger_digest);assert(codes(evaluate(restored)).includes('historical_schema_floor_mismatch'));
});

test('schema200 manual attendance requires exact ledger approval without widening completion or award capabilities',()=>{
 const f=fixtureAt(200),old=prefix(f.scan,199);
 assert.equal(f.scan.ledger.at(-1).name,'200_event_member_attendance.sql');
 const result=evaluate(f);assert.equal(result.status,'compatible');assert.deepEqual(result.required_shapes,[]);
 assert.deepEqual(result.required_capabilities,evaluate(fixtureAt(199)).required_capabilities);
 for(const flag of ['deployment_authority','execution_authority','restore_proof'])assert.equal(result[flag],false);
 f.host.release_records[0].schema_ledger_digests=[old.ledger_digest];assert(codes(evaluate(f)).includes('release_schema_unsupported'));
 const renamed=fixtureAt(200);renamed.scan.ledger.at(-1).name='200_unreviewed.sql';renamed.scan.ledger_digest=compatibilityLedgerDigest(renamed.scan.ledger);assert.deepEqual(codes(evaluate(renamed)),['schema_unknown']);
 const changed=fixtureAt(200);changed.scan.ledger.at(-1).sha256='d'.repeat(64);changed.scan.ledger_digest=compatibilityLedgerDigest(changed.scan.ledger);assert(codes(evaluate(changed)).includes('schema_ledger_mismatch'));
 const future=fixtureAt(200);future.scan.ledger.push({name:'201_unreviewed.sql',sha256:'e'.repeat(64)});future.scan.ledger_digest=compatibilityLedgerDigest(future.scan.ledger);assert.deepEqual(codes(evaluate(future)),['schema_unknown']);
 const restored=fixtureAt(200);restored.host.rollback_floor.schema_ledger=structuredClone(restored.scan.ledger);restored.host.rollback_floor.schema_ledger_digest=restored.scan.ledger_digest;restored.host.observation.schema_ledger=old.ledger;restored.host.observation.schema_ledger_digest=old.ledger_digest;restored.host.release_records[0].schema_ledger_digests.push(old.ledger_digest);assert(codes(evaluate(restored)).includes('historical_schema_floor_mismatch'));
});


test('schema201 prize photos require exact ledger approval without enabling persistence, GC or new capabilities',()=>{
 const f=fixtureAt(201),old=prefix(f.scan,200);
 assert.equal(f.scan.ledger.at(-1).name,'201_event_prize_photos.sql');
 const result=evaluate(f);assert.equal(result.status,'compatible');assert.deepEqual(result.required_shapes,[]);
 assert.deepEqual(result.required_capabilities,evaluate(fixtureAt(200)).required_capabilities);
 for(const flag of ['deployment_authority','execution_authority','restore_proof'])assert.equal(result[flag],false);
 f.host.release_records[0].schema_ledger_digests=[old.ledger_digest];assert(codes(evaluate(f)).includes('release_schema_unsupported'));
 const renamed=fixtureAt(201);renamed.scan.ledger.at(-1).name='201_unreviewed.sql';renamed.scan.ledger_digest=compatibilityLedgerDigest(renamed.scan.ledger);assert.deepEqual(codes(evaluate(renamed)),['schema_unknown']);
 const changed=fixtureAt(201);changed.scan.ledger.at(-1).sha256='d'.repeat(64);changed.scan.ledger_digest=compatibilityLedgerDigest(changed.scan.ledger);assert(codes(evaluate(changed)).includes('schema_ledger_mismatch'));
 const future=fixtureAt(201);future.scan.ledger.push({name:'202_unreviewed.sql',sha256:'e'.repeat(64)});future.scan.ledger_digest=compatibilityLedgerDigest(future.scan.ledger);assert.deepEqual(codes(evaluate(future)),['schema_unknown']);
 const restored=fixtureAt(201);restored.host.rollback_floor.schema_ledger=structuredClone(restored.scan.ledger);restored.host.rollback_floor.schema_ledger_digest=restored.scan.ledger_digest;restored.host.observation.schema_ledger=old.ledger;restored.host.observation.schema_ledger_digest=old.ledger_digest;restored.host.release_records[0].schema_ledger_digests.push(old.ledger_digest);assert(codes(evaluate(restored)).includes('historical_schema_floor_mismatch'));
});

for (const version of [2,3]) test(`pass-3 v${version} accepts only registered identities and a contiguous frontier through 232`, () => {
  const fresh = () => version === 2 ? fixture() : v3Fixture(catalogs().ab, catalogs().ab.ledger);
  const result = evaluate(fresh());
  assert.equal(result.status, 'compatible');
  for (const authority of ['deployment_authority','execution_authority','restore_proof']) assert.equal(result[authority], false);
  for (const name of ['204_shares.sql','205_agent_tokens.sql','206_creative_tool_guilds.sql','207_guild_tools.sql','208_event_publication.sql','209_event_management.sql','210_work_public_sharing.sql','211_original_shares.sql','212_click_credit_kinds.sql','213_share_preview_facts.sql','214_guild_tool_drafts.sql','215_agent_change_pings.sql','216_community_journal_member_submissions.sql','217_share_object_community.sql','218_share_link_types.sql','219_line_identities.sql','220_training_system_skill_book.sql','221_comfyui_skill_book.sql','222_member_card_cases.sql','223_share_public_listing.sql','224_email_login_codes.sql','225_share_forum_notifications.sql','226_control_ai_chat_skill_book.sql','227_slides_helper_skill_book.sql','228_pdf_helper_skill_book.sql','229_helpdesk_helper_skill_book.sql','230_ai_intune_skill_book.sql','231_hulansiao_skill_book.sql','232_my_network_skill_book.sql']) {
    const renamed = fresh(); renamed.scan = structuredClone(renamed.scan);
    renamed.scan.ledger.find(row => row.name === name).name = name.slice(0, 3) + '_unreviewed.sql';
    renamed.scan.ledger_digest = compatibilityLedgerDigest(renamed.scan.ledger);
    assert.deepEqual(codes(evaluate(renamed)), ['schema_unknown']);
    const changed = fresh(); changed.scan = structuredClone(changed.scan);
    changed.scan.ledger.find(row => row.name === name).sha256 = 'e'.repeat(64);
    changed.scan.ledger_digest = compatibilityLedgerDigest(changed.scan.ledger);
    assert.notEqual(evaluate(changed).status, 'compatible');
    const missing = fresh(); missing.scan = structuredClone(missing.scan);
    missing.scan.ledger = missing.scan.ledger.filter(row => row.name !== name);
    missing.scan.ledger_digest = compatibilityLedgerDigest(missing.scan.ledger);
    assert.notEqual(evaluate(missing).status, 'compatible');
    if (['207_guild_tools.sql','209_event_management.sql','210_work_public_sharing.sql','211_original_shares.sql','212_click_credit_kinds.sql','213_share_preview_facts.sql','214_guild_tool_drafts.sql','215_agent_change_pings.sql','216_community_journal_member_submissions.sql','217_share_object_community.sql','218_share_link_types.sql','219_line_identities.sql','220_training_system_skill_book.sql','221_comfyui_skill_book.sql','222_member_card_cases.sql','223_share_public_listing.sql','224_email_login_codes.sql','225_share_forum_notifications.sql','226_control_ai_chat_skill_book.sql','227_slides_helper_skill_book.sql','228_pdf_helper_skill_book.sql','229_helpdesk_helper_skill_book.sql','230_ai_intune_skill_book.sql','231_hulansiao_skill_book.sql'].includes(name)) assert.deepEqual(codes(evaluate(missing)), ['schema_ledger_invalid'], name);
  }
  // The unreviewed 210 identity sorts before the registered work-sharing row,
  // so identity validation rejects it before the duplicate number is reached.
  // The unreviewed 213..232 identities sort after their registered rows, so
  // they repeat a number (invalid); 233 is the next number with an unknown name.
  for (const [name,expected] of [['022_unreviewed.sql','schema_ledger_invalid'],['207_unreviewed.sql','schema_ledger_invalid'],['209_unreviewed.sql','schema_ledger_invalid'],['210_unreviewed.sql','schema_unknown'],['213_unreviewed.sql','schema_ledger_invalid'],['214_unreviewed.sql','schema_ledger_invalid'],['215_unreviewed.sql','schema_ledger_invalid'],['216_unreviewed.sql','schema_ledger_invalid'],['217_unreviewed.sql','schema_ledger_invalid'],['218_unreviewed.sql','schema_ledger_invalid'],['219_unreviewed.sql','schema_ledger_invalid'],['220_unreviewed.sql','schema_ledger_invalid'],['221_unreviewed.sql','schema_ledger_invalid'],['222_unreviewed.sql','schema_ledger_invalid'],['223_unreviewed.sql','schema_ledger_invalid'],['224_unreviewed.sql','schema_ledger_invalid'],['225_unreviewed.sql','schema_ledger_invalid'],['226_unreviewed.sql','schema_ledger_invalid'],['227_unreviewed.sql','schema_ledger_invalid'],['228_unreviewed.sql','schema_ledger_invalid'],['229_unreviewed.sql','schema_ledger_invalid'],['230_unreviewed.sql','schema_ledger_invalid'],['231_unreviewed.sql','schema_ledger_invalid'],['232_unreviewed.sql','schema_ledger_invalid'],['233_unreviewed.sql','schema_unknown']]) {
    const unknown = fresh(); unknown.scan = structuredClone(unknown.scan);
    unknown.scan.ledger.push({ name, sha256: 'f'.repeat(64) });
    unknown.scan.ledger.sort((a,b) => a.name.localeCompare(b.name));
    unknown.scan.ledger_digest = compatibilityLedgerDigest(unknown.scan.ledger);
    assert.deepEqual(codes(evaluate(unknown)), [expected], name);
  }
});

for (const version of [2,3]) test(`pass-3 v${version} rejects a legacy ledger truncated at231 as a mismatch`, () => {
  const truncated = version === 2 ? fixture() : v3Fixture(catalogs().ab, catalogs().ab.ledger);
  truncated.scan = structuredClone(truncated.scan);
  truncated.scan.ledger = truncated.scan.ledger.filter(row => row.name !== '232_my_network_skill_book.sql');
  truncated.scan.ledger_digest = compatibilityLedgerDigest(truncated.scan.ledger);
  assert.deepEqual(codes(evaluate(truncated)), ['schema_ledger_mismatch']);
});
