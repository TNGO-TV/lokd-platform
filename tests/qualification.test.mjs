import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { exerciseDelegation, exerciseRetention } from './fixtures/qualification.mjs';

function isolated(){
  const sql=new DatabaseSync(':memory:');
  return {
    sql,
    withSession(mode){assert.equal(mode,'first-primary');return this;},
    prepare(query){
      const stmt=sql.prepare(query);
      return {run:()=>stmt.run(),first:()=>stmt.get(),bind(...args){
        return {
          async first(){return stmt.get(...args)??null;},
          async run(){return {meta:{changes:stmt.run(...args).changes}};}
        };
      }};
    }
  };
}

for(const [name,exercise] of Object.entries({delegation:exerciseDelegation,retention:exerciseRetention})){
  test('isolated organization '+name+' enforces lifecycle boundaries',async()=>{
    const db=isolated();
    try {assert.equal(await exercise(db),'verified');}
    finally {db.sql.close();}
  });
}
