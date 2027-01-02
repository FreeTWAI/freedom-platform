import assert from 'node:assert/strict';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {checkMigrations} from '../lib/migrations.mjs';
import {compatibilityLedgerDigest,evaluateReleaseCompatibility} from '../lib/release-compatibility.mjs';
const root=fileURLToPath(new URL('../../../migrations',import.meta.url));
function fixture(){
 const scan=checkMigrations(root,{first:1,last:232,known_gaps:[22]});
 const candidate={source_sha:'a'.repeat(40),artifact_sha256:'b'.repeat(64)},target={environment:'next',database_identity:'synthetic-certification',recovery_generation:'1'};
 const input={schema:'freedom.release-compatibility-request/v1',environment:'next',candidate,enable_shapes:[]};
 const floor=structuredClone(scan.ledger.filter(row=>Number(row.name.slice(0,3))<=194)),now=1790899200000;
 const host={schema:'freedom.release-compatibility-host/v2',target,now_ms:now,max_age_ms:30000,rollback_floor_shapes:[],
  rollback_floor:{evidence_id:'synthetic-floor',target:{...target},schema_ledger:floor,schema_ledger_digest:compatibilityLedgerDigest(floor),capabilities:[]},
  observation:{evidence_id:'synthetic-observation',observed_at_ms:now-1000,target:{...target},schema_ledger:structuredClone(scan.ledger),schema_ledger_digest:scan.ledger_digest,enabled_shapes:[],written_shapes:[],active_releases:[candidate],complete:true},
  release_records:[{...candidate,evidence_id:'synthetic-approval',status:'approved',environments:['next'],schema_ledger_digests:[scan.ledger_digest],capabilities:['identity.passwordless-null-safe.v1','platform.legacy.v1','work.explicit-wire.v1','community.guest-invitation-credit.v1','commerce.hosted-payment.v1','commerce.checkout-contact-retention.v1','commerce.hosted-checkout.v1','opensource.sharing-visibility.v1','commerce.hosted-supply-catalog.v1','commerce.hosted-inventory-reservation.v1'],approved_at_ms:now-1000,expires_at_ms:now+30000}]};
 return {scan,input,host};
}
const evaluate=f=>evaluateReleaseCompatibility(f.input,{scan:f.scan,host:f.host});
const codes=result=>result.issues.map(issue=>issue.code);
test('integrated schema232 certification records recognize exact identity without granting publication or release authority',()=>{
 const f=fixture();assert.equal(f.scan.ok,true);assert.equal(f.scan.ledger.at(-1).name,'232_my_network_skill_book.sql');assert(f.scan.ledger.some(row=>row.name==='193_member_community_certifications.sql'));
 assert(f.scan.ledger.some(row=>row.name==='194_social_achievements.sql'));
 assert(f.scan.ledger.some(row=>row.name==='195_event_helpers.sql'));
 assert(f.scan.ledger.some(row=>row.name==='196_event_missions.sql'));
 assert(f.scan.ledger.some(row=>row.name==='197_event_registration_policy.sql'));
 assert(f.scan.ledger.some(row=>row.name==='198_member_shared_skill_books_language_guild.sql'));
 assert(f.scan.ledger.some(row=>row.name==='199_event_prize_details.sql'));
 assert(f.scan.ledger.some(row=>row.name==='200_event_member_attendance.sql'));
 const result=evaluate(f);assert.equal(result.status,'compatible');assert.deepEqual(result.required_shapes,[]);
 for(const flag of ['deployment_authority','execution_authority','restore_proof'])assert.equal(result[flag],false);
 assert.equal(result.required_capabilities.some(value=>value.includes('certification')),false);
});
test('integrated schema232 does not reuse schema194..231 approvals and still requires independent host evidence',()=>{
 for(const through of [193,194,195,196,197,198,199,200,201,202,203,204,205,206,207,208,209,210,211,212,213,214,215,216,217,218,219,220,221,222,223,224,225,226,227,228,229,230,231]){
  const f=fixture(),old=f.scan.ledger.filter(row=>Number(row.name.slice(0,3))<=through);
  f.host.release_records[0].schema_ledger_digests=[compatibilityLedgerDigest(old)];assert(codes(evaluate(f)).includes('release_schema_unsupported'));
 }
 const f=fixture();
 assert.deepEqual(codes(evaluateReleaseCompatibility(f.input,{scan:f.scan})),['trusted_host_required']);
});
test('integrated schema232 rejects renamed, changed, future and gapped catalogs',()=>{
 for(const [name,expected] of [['232_unreviewed.sql','schema_unknown'],['233_member_community_certifications.sql','schema_ledger_invalid']]){
  const f=fixture();f.scan.ledger.at(-1).name=name;f.scan.ledger_digest=compatibilityLedgerDigest(f.scan.ledger);assert.deepEqual(codes(evaluate(f)),[expected]);
 }
 for(let index=-39;index<0;index++){
  const changed=fixture();changed.scan.ledger.at(index).sha256='d'.repeat(64);changed.scan.ledger_digest=compatibilityLedgerDigest(changed.scan.ledger);assert(codes(evaluate(changed)).includes('schema_ledger_mismatch'),JSON.stringify(evaluate(changed)));
 }
 const historical=fixture();historical.scan.ledger.find(row=>row.name==='194_social_achievements.sql').name='194_unreviewed.sql';historical.scan.ledger_digest=compatibilityLedgerDigest(historical.scan.ledger);assert.deepEqual(codes(evaluate(historical)),['schema_unknown']);
 for(const name of ['207_guild_tools.sql','209_event_management.sql','210_work_public_sharing.sql','211_original_shares.sql','212_click_credit_kinds.sql','213_share_preview_facts.sql','214_guild_tool_drafts.sql','215_agent_change_pings.sql','216_community_journal_member_submissions.sql','217_share_object_community.sql','218_share_link_types.sql','219_line_identities.sql','220_training_system_skill_book.sql','221_comfyui_skill_book.sql','222_member_card_cases.sql','223_share_public_listing.sql','224_email_login_codes.sql','225_share_forum_notifications.sql','226_control_ai_chat_skill_book.sql','227_slides_helper_skill_book.sql','228_pdf_helper_skill_book.sql','229_helpdesk_helper_skill_book.sql','230_ai_intune_skill_book.sql','231_hulansiao_skill_book.sql']){
  const gap=fixture();gap.scan.ledger=gap.scan.ledger.filter(row=>row.name!==name);gap.scan.ledger_digest=compatibilityLedgerDigest(gap.scan.ledger);assert.deepEqual(codes(evaluate(gap)),['schema_ledger_invalid']);
 }
 const future=fixture();future.scan.ledger.push({name:'233_unreviewed.sql',sha256:'e'.repeat(64)});future.scan.ledger_digest=compatibilityLedgerDigest(future.scan.ledger);assert.deepEqual(codes(evaluate(future)),['schema_unknown']);
});

test('integrated schema232 rejects a ledger truncated at231 as a mismatch',()=>{
 const truncated=fixture();truncated.scan.ledger=truncated.scan.ledger.filter(row=>row.name!=='232_my_network_skill_book.sql');truncated.scan.ledger_digest=compatibilityLedgerDigest(truncated.scan.ledger);assert.deepEqual(codes(evaluate(truncated)),['schema_ledger_mismatch']);
});

test('integrated schema232 retains the main Google NULL-safe password capability requirement',()=>{
 const f=fixture();f.host.release_records[0].capabilities=f.host.release_records[0].capabilities.filter(value=>value!=='identity.passwordless-null-safe.v1');
 const result=evaluate(f);assert.equal(result.status,'incompatible');assert(result.issues.some(issue=>issue.code==='release_capability_missing'&&issue.capability==='identity.passwordless-null-safe.v1'));
});
