import { requireApiRole } from '../app/lib/platform-runtime.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { env } from 'cloudflare:workers';
import { quoteActor } from '../app/lib/quote-access.ts';
import { officerApiActor } from '../app/lib/officer-api-access.ts';

test('listed email cannot bypass live roles, freshness or workspace even on reads', async () => {
  const sql = new DatabaseSync(':memory:');
  sql.exec(`CREATE TABLE operator_accounts(id,email,environment,integrity_state,status,approval_limit_cents);
    CREATE TABLE operator_role_assignments(operator_id,role,environment,integrity_state,status,revoked_at);
    INSERT INTO operator_accounts VALUES('op','user@example.invalid','production','production_verified','active',0);
    INSERT INTO operator_role_assignments VALUES('op','operations_controller','production','production_verified','active',NULL);`);
  const saved = {...env};
  env.DB = {prepare(query) {return {bind(...args) {return {
    first:async () => sql.prepare(query).get(...args), all:async () => ({results:sql.prepare(query).all(...args)})
  };}};}};
  env.LOKD_OWNER_ACCESS_JSON = '["user@example.invalid"]';
  env.LOKD_OPERATIONS_MFA_REQUIRED = 'false';
  const request = (host='operations', age=0) => new Request('https://'+host+'.lokd.co.za/api/example?scope=operations',{headers:{
    'x-lokd-verified-email':'user@example.invalid','x-lokd-verified-user-id':'user',
    'x-lokd-verified-mfa-enrolled':'true','x-lokd-verified-second-factor-at':new Date(Date.now()-age).toISOString()
  }});
  try {
    const readers = [r=>requireApiRole(r,"operations"),r=>quoteActor(r,env),r=>officerApiActor(r,true)];
    for (const read of readers) {
      await assert.rejects(async()=>read(request('operations',301000)), {status:403});
      await assert.rejects(async()=>read(request('portal')), {status:403});
      const actor = await read(request());
      assert.equal(actor.owner,false);
    }
    sql.exec("UPDATE operator_role_assignments SET revoked_at='revoked'");
    for (const read of readers) await assert.rejects(async()=>read(request()), {status:403});
  } finally {
    for (const key of ['DB','LOKD_OWNER_ACCESS_JSON','LOKD_OPERATIONS_MFA_REQUIRED']) delete env[key];
    Object.assign(env,saved);
    sql.close();
  }
});
