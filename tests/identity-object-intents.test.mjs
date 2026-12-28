import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
test('both capture and evidence writes first persist a unique intent',()=>{
 const source=readFileSync('app/lib/applicant-identity.ts','utf8');
 assert.match(source,/await recordIdentityIntent\(db,'evidence',reference\);\s*await bucket\.put/);
 assert.match(source,/await recordIdentityIntent\(db,'capture',reference\);\s*await runtime\.BUCKET!\.put/);
});

import {DatabaseSync} from 'node:sqlite';
import {recordIdentityIntent,commitIdentityEvidence} from '../app/lib/identity-object-intents.ts';

test('an ambiguous acknowledgement requires an exact persisted match and retains the intent',async()=>{
 const sql=new DatabaseSync(':memory:');
 try{
  sql.exec(`CREATE TABLE audit_events(id PRIMARY KEY,actor_type,actor_id,event_type,entity_type,entity_id,detail,created_at);
   CREATE TABLE officer_identity_evidence(reference PRIMARY KEY,case_id,object_key,sha256,recorded_at);`);
  let unavailable=false;
  const db={prepare:query=>({bind:(...args)=>({
   run:async()=>{const meta=sql.prepare(query).run(...args);if(query.includes('officer_identity_evidence'))throw Error('lost acknowledgement');return {meta};},
   first:async()=>{if(unavailable)throw Error('unavailable');return sql.prepare(query).get(...args);}
  })})};
  await recordIdentityIntent(db,'evidence','fixture');
  await assert.rejects(recordIdentityIntent(db,'evidence','fixture'));
  await commitIdentityEvidence(db,'fixture','case','object','digest');
  for(const args of [['other','object','digest'],['case','other','digest'],['case','object','other']])
   await assert.rejects(commitIdentityEvidence(db,'fixture',...args));
  unavailable=true;
  await assert.rejects(commitIdentityEvidence(db,'fixture','case','object','digest'),/unavailable/);
  assert.equal(sql.prepare('SELECT count(*) n FROM audit_events').get().n,1);
  assert.equal(sql.prepare('SELECT count(*) n FROM officer_identity_evidence').get().n,1);
 }finally{sql.close();}
});
