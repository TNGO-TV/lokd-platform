import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readClientRoute} from '../app/lib/zone-location.ts';

test('two clients cannot see each other’s sites and lost grants or cancelled shifts hide the entire route',async()=>{
 const sql=new DatabaseSync(':memory:');
 try{
  sql.exec(`CREATE TABLE shifts(id,booking_id,officer_id,environment,integrity_state,status);
   CREATE TABLE bookings(id,client_id,environment,site_name);
   CREATE TABLE production_entity_links(kind,entity_id,owner_user_id);
   CREATE TABLE roster_assignments(shift_id,status,active_key,roster_slot_id);
   CREATE TABLE roster_slots(id,site_id);
   CREATE TABLE operational_sites(id,latitude_e6,longitude_e6);
   CREATE TABLE officer_dispatch_locations(owner_user_id,session_id,revision,latitude,longitude,accuracy_meters,captured_at,expires_at);
   CREATE TABLE officer_dispatch_consents(owner_user_id,session_id,revision,officer_id,mode,active,expires_at,shift_id);
   CREATE TABLE officers(id,full_name,approval_status);
   CREATE TABLE current_production_officer_approvals(officer_id,source_json,expires_at);`);
  for(const id of ['A','B']){
   sql.prepare("INSERT INTO shifts VALUES(?,?,?,'production','production_verified','confirmed')").run(id,id,id);
   sql.prepare("INSERT INTO bookings VALUES(?,?,'production',?)").run(id,id,'site-'+id);
   sql.prepare("INSERT INTO production_entity_links VALUES('client',?,?)").run(id,id);
   sql.prepare("INSERT INTO roster_assignments VALUES(?,'confirmed',?,?)").run(id,id,id);
   sql.prepare("INSERT INTO roster_slots VALUES(?,?)").run(id,id);
   sql.prepare("INSERT INTO operational_sites VALUES(?,0,0)").run(id);
  }
  const db={prepare:q=>({bind:(...args)=>({first:()=>sql.prepare(q).get(...args),all:()=>({results:sql.prepare(q).all(...args)})})})};
  const read=(userId,shiftId)=>readClientRoute(db,{userId,operations:false},shiftId);
  assert.equal((await read('A','A')).site.name,'site-A');
  await assert.rejects(read('A','B'),{status:404});
  await assert.rejects(read('B','A'),{status:404});
  sql.exec("DELETE FROM production_entity_links WHERE owner_user_id='A'; UPDATE shifts SET status='cancelled' WHERE id='B'");
  await assert.rejects(read('A','A'),{status:404});
  await assert.rejects(read('B','B'),{status:404});
 }finally{sql.close();}
});
