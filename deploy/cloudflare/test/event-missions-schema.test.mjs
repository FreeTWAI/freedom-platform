import assert from 'node:assert/strict';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {readMigrationSources} from '../../../packages/db/migration-files.mjs';
import {LEGACY_MIGRATIONS,resolveMigrationPlan} from '../../../packages/db/migration-plan.mjs';
import {checkMigrations} from '../lib/migrations.mjs';

const root=fileURLToPath(new URL('../../../migrations',import.meta.url));
const profile=last=>({format:LEGACY_MIGRATIONS,first:1,last,known_gaps:[22]});
const sources=()=>readMigrationSources(root);
const historical=()=>resolveMigrationPlan(sources().filter(row=>Number(row.name.slice(0,3))<=195),profile(195));

test('mission candidate preserves exact PR1170 schema195 ledger without treating it as approval for196',()=>{
 const old=historical();
 assert.equal(old.ledger.at(-1).name,'195_event_helpers.sql');
 assert.equal(old.ledger_digest,'63ce756c3265756c4bad892137a189f1a47b9a43c982c6ad49ebcfff840e3503');
 const next=resolveMigrationPlan(sources().filter(row=>Number(row.name.slice(0,3))<=196),profile(196),old.ledger);
 assert.deepEqual(next.pending,['196_event_missions.sql']);
 assert.deepEqual(next.ledger.slice(0,-1),old.ledger);
 assert.notEqual(next.ledger_digest,old.ledger_digest);
});

test('explicit232 scan accepts only complete catalog; historical231/230/229/228/227/226/225/224/223/222/221/220/219/218/217/216/215/214/213/212/211/210/209/208/207/206/205/204/203/202/201/200/199/198/197/196/195/194 profiles are not silently advanced',()=>{
 assert.equal(checkMigrations(root,profile(232)).ok,true);
 assert.equal(checkMigrations(root,profile(231)).ok,false);
 assert.equal(checkMigrations(root,profile(230)).ok,false);
 assert.equal(checkMigrations(root,profile(229)).ok,false);
 assert.equal(checkMigrations(root,profile(228)).ok,false);
 assert.equal(checkMigrations(root,profile(227)).ok,false);
 assert.equal(checkMigrations(root,profile(226)).ok,false);
 assert.equal(checkMigrations(root,profile(225)).ok,false);
 assert.equal(checkMigrations(root,profile(224)).ok,false);
 assert.equal(checkMigrations(root,profile(223)).ok,false);
 assert.equal(checkMigrations(root,profile(222)).ok,false);
 assert.equal(checkMigrations(root,profile(221)).ok,false);
 assert.equal(checkMigrations(root,profile(220)).ok,false);
 assert.equal(checkMigrations(root,profile(219)).ok,false);
 assert.equal(checkMigrations(root,profile(218)).ok,false);
 assert.equal(checkMigrations(root,profile(217)).ok,false);
 assert.equal(checkMigrations(root,profile(216)).ok,false);
 assert.equal(checkMigrations(root,profile(215)).ok,false);
 assert.equal(checkMigrations(root,profile(214)).ok,false);
 assert.equal(checkMigrations(root,profile(213)).ok,false);
 assert.equal(checkMigrations(root,profile(212)).ok,false);
 assert.equal(checkMigrations(root,profile(211)).ok,false);
 assert.equal(checkMigrations(root,profile(210)).ok,false);
 assert.equal(checkMigrations(root,profile(209)).ok,false);
 assert.equal(checkMigrations(root,profile(208)).ok,false);
 assert.equal(checkMigrations(root,profile(207)).ok,false);
 assert.equal(checkMigrations(root,profile(206)).ok,false);
 assert.equal(checkMigrations(root,profile(205)).ok,false);
 assert.equal(checkMigrations(root,profile(204)).ok,false);
 assert.equal(checkMigrations(root,profile(203)).ok,false);
 assert.equal(checkMigrations(root,profile(202)).ok,false);
 assert.equal(checkMigrations(root,profile(201)).ok,false);
 assert.equal(checkMigrations(root,profile(200)).ok,false);
 assert.equal(checkMigrations(root,profile(199)).ok,false);
 assert.equal(checkMigrations(root,profile(198)).ok,false);
 assert.equal(checkMigrations(root,profile(197)).ok,false);
 assert.equal(checkMigrations(root,profile(196)).ok,false);
 assert.equal(checkMigrations(root,profile(195)).ok,false);
 assert.equal(checkMigrations(root,profile(194)).ok,false);
 assert.throws(()=>resolveMigrationPlan(sources().filter(row=>row.name!=='195_event_helpers.sql'),profile(232)));
});

test('mission schema has no attendee, friend or Contribution write and clearing is not a hard-erasure claim',()=>{
 const sql=sources().find(row=>row.name==='196_event_missions.sql').sql;
 assert.match(sql,/CREATE TABLE event_mission_progress/);
 assert.match(sql,/UNIQUE\(event_id,member_ref\)/);
 assert.match(sql,/NOT enabled AND slots='\[\]'::jsonb/);
 assert.doesNotMatch(sql,/\b(?:INSERT INTO|UPDATE|ALTER TABLE)\s+(?:contributions|community_event_rsvps|community_event_helpers|friendships|social_achievement)/i);
});

test('mission identity binds both referenced rows to the same community, including retained tombstones',()=>{
 const sql=sources().find(row=>row.name==='196_event_missions.sql').sql;
 assert.match(sql,/CONSTRAINT event_mission_event_community_fk\s+FOREIGN KEY\(event_id,community_id\) REFERENCES community_events\(event_id,community_id\) ON DELETE CASCADE/);
 assert.match(sql,/CONSTRAINT event_mission_member_community_fk\s+FOREIGN KEY\(member_ref,community_id\) REFERENCES users\(user_id,community_id\) ON DELETE CASCADE/);
 assert.match(sql,/community_id uuid NOT NULL REFERENCES communities/);
 assert.match(sql,/event_id uuid NOT NULL,/);assert.match(sql,/member_ref uuid NOT NULL,/);
});

test('registration policy197 appends to exact mission196 history and preserves the guest-compatible default',()=>{
 const mission=resolveMigrationPlan(sources().filter(row=>Number(row.name.slice(0,3))<=196),profile(196));
 const next=resolveMigrationPlan(sources().filter(row=>Number(row.name.slice(0,3))<=197),profile(197),mission.ledger);
 assert.deepEqual(next.pending,['197_event_registration_policy.sql']);
 assert.deepEqual(next.ledger.slice(0,-1),mission.ledger);
 assert.notEqual(next.ledger_digest,mission.ledger_digest);
 const sql=sources().find(row=>row.name==='197_event_registration_policy.sql').sql;
 assert.match(sql,/ADD COLUMN registration_policy text NOT NULL DEFAULT 'guest_allowed'/);
 assert.match(sql,/CHECK \(registration_policy IN \('guest_allowed','community_member'\)\)/);
});


test('tester accounts202 appends to exact prize-photo201 history with private self-reported progress and feedback',()=>{
 const registration=resolveMigrationPlan(sources().filter(row=>Number(row.name.slice(0,3))<=201),profile(201));
 const next=resolveMigrationPlan(sources().filter(row=>Number(row.name.slice(0,3))<=202),profile(202),registration.ledger);
 assert.deepEqual(next.pending,['202_tester_map_accounts.sql']);
 assert.deepEqual(next.ledger.slice(0,-1),registration.ledger);
 assert.notEqual(next.ledger_digest,registration.ledger_digest);
 const sql=sources().find(row=>row.name==='202_tester_map_accounts.sql').sql;
 assert.match(sql,/CREATE TABLE tester_map_accounts/);
 assert.match(sql,/CREATE TABLE tester_map_feedback/);
 assert.match(sql,/user_id uuid PRIMARY KEY REFERENCES users\(user_id\) ON DELETE CASCADE/);
 assert.match(sql,/PRIMARY KEY\(user_id,step_id\)/);
 assert.doesNotMatch(sql,/\b(?:INSERT INTO|UPDATE|ALTER TABLE)\s+(?:contributions|community_event_rsvps|community_event_helpers|friendships|social_achievement)/i);
});
