import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('model generation is isolated from authoritative SQL history',()=>{
  const config = fs.readFileSync('drizzle.config.ts','utf8');
  assert.doesNotMatch(config,/out:\s*["']\.\/drizzle["']/);
});

import { DatabaseSync } from 'node:sqlite';
import { checkAdditive } from '../scripts/check-additive-schema.mjs';

test('no-op and additions preserve guards and data, including same-name replacement checks',()=>{
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(`PRAGMA foreign_keys=ON;
      CREATE TABLE sample(id INTEGER PRIMARY KEY);
      INSERT INTO sample VALUES(1);
      CREATE TRIGGER retain BEFORE DELETE ON sample BEGIN SELECT raise(ABORT,'retain'); END;`);
    const snapshot = checkAdditive(db,'');
    assert.deepEqual(checkAdditive(db,'CREATE TABLE extra(id INTEGER PRIMARY KEY)'),snapshot);
    assert.throws(()=>db.exec('DELETE FROM sample'),/retain/);
    assert.throws(()=>checkAdditive(db,'UPDATE sample SET id=2'),/mutation/);
    assert.throws(()=>checkAdditive(db,'DROP TRIGGER retain; CREATE TRIGGER retain BEFORE DELETE ON sample BEGIN SELECT 1; END;'),/trigger:retain/);
  } finally { db.close(); }
});
