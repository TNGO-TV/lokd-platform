import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { reconcile } from '../../scripts/qualification/policy.mjs';

// Only run from qualified-recovery.py inside its private extraction directory.
const db=new DatabaseSync('restored.sqlite');
try {
  const key=JSON.stringify(['A','x','v1']);
  const journal=new Map([[key,Object.freeze({action:'dispose',approver:'reviewer',approved:12,purpose:'evidence',revision:2})]]);
  const bucket=new Map([[key,readFileSync(0,'utf8')]]);
  const objects={
    async remove(k){
      assert.equal(k,key);
      assert.equal(bucket.get(k),'synthetic-object');
      bucket.delete(k);
    },
    async absent(k){return k===key && !bucket.has(k);}
  };
  const session={
    withSession(mode){assert.equal(mode,'first-primary');return this;},
    prepare(sql){
      const stmt=db.prepare(sql);
      return {bind(...args){
        return {first:()=>stmt.get(...args),run:()=>({meta:{changes:stmt.run(...args).changes}})};
      }};
    }
  };
  const row=()=>db.prepare('SELECT body,state FROM q_private').get();
  assert.equal(row().body,'synthetic');
  assert.equal(await reconcile(session,journal,objects,'A','x',15),'disposed');
  assert.equal(row().body,null);
  assert.equal(row().state,'disposed');
  assert.equal(bucket.has(key),false);
  assert.equal(await reconcile(session,journal,objects,'A','x',15),'refused');
} finally {db.close();}
