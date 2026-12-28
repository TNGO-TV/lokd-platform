import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {runDataRetention} from '../app/lib/platform-jobs.ts';

test('review deadlines only report backlog while transient expiry still runs',async()=>{
 const sql=new DatabaseSync(':memory:');
 try{
  sql.exec(`CREATE TABLE client_enquiries(id,retention_review_at);
    CREATE TABLE officer_applications(id,retention_review_at);
    CREATE TABLE officer_application_receipts(application_id);
    CREATE TABLE signup_cases(source_id);
    CREATE TABLE operational_delivery_jobs(source_id,state);
    CREATE TABLE api_idempotency_keys(id,expires_at);
    CREATE TABLE public_officer_presence(id,expires_at);
    INSERT INTO client_enquiries VALUES('held','2001-01-01'),('future','2099-01-01');
    INSERT INTO officer_applications VALUES('review','2001-01-01');
    INSERT INTO officer_application_receipts VALUES('review');
    INSERT INTO api_idempotency_keys VALUES('expired','2001-01-01');`);
  const db={prepare:q=>sql.prepare(q),batch:async statements=>statements.map(s=>s.columns().length?{results:s.all(),meta:{changes:0}}:{meta:s.run()})};
  const result=await runDataRetention(db);
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM client_enquiries').get().n,2);
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM officer_application_receipts').get().n,1);
  assert.equal(result.requestReceipts,1);
  assert.equal(result.enquiriesDue,1);
  assert.equal(result.applicationsDue,1);
  assert.equal((await runDataRetention(db)).requestReceipts,0);
 }finally{sql.close();}
});
