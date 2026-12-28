import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { Miniflare } from 'miniflare';
import { checkAdditive } from '../scripts/check-additive-schema.mjs';
import { operationsDatabase } from './fixtures/operations-db.mjs';
import { checkSchemaReadiness } from '../app/lib/schema-readiness.ts';

test('canonical SQLite replay and isolated D1 preserve every application definition', async () => {
  const { sqlite } = operationsDatabase();
  const mf = new Miniflare({ modules:true, script:'export default { fetch(){ return new Response(null,{status:404}) } }',
    compatibilityDate:'2026-05-22', d1Databases:['DB'], d1Persist:false });
  try {
    const files = readdirSync('drizzle').filter(name=>name.endsWith('.sql')).sort();
    const hash = createHash('sha256');
    for (const name of files) hash.update(name).update('\0').update(readFileSync('drizzle/'+name)).update('\0');
    const schema = checkAdditive(sqlite,'');
    const inventory = "SELECT type,name,sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT GLOB 'sqlite_*' AND name NOT GLOB '_cf_*' ORDER BY type,name";
    const expected = sqlite.prepare(inventory).all().map(row=>({...row}));
    assert.equal(schema.length,expected.length);
    assert.ok(expected.some(row=>row.type==='trigger'));
    const db = await mf.getD1Database('DB');
    // Replay complete stored definitions, including compound triggers, as
    // individual statements. No migration seed rows cross into the D1 fixture.
    for (const type of ['table','index','view','trigger']) {
      const group = expected.filter(row=>row.type===type);
      for(let i=0;i<group.length;i+=16) {
        const results=await db.batch(group.slice(i,i+16).map(row=>db.prepare(row.sql)));
        assert.ok(results.every(result=>result.success));
      }
    }
    const actual=[];
    for(let offset=0;offset<=expected.length;offset+=16) {
      actual.push(...(await db.prepare(inventory+' LIMIT 16 OFFSET ?').bind(offset).all()).results);
    }
    assert.deepEqual(actual,expected);
    assert.equal((await checkSchemaReadiness(db)).schemaComplete,true);
    assert.deepEqual(checkAdditive(sqlite,'CREATE TABLE qualification_extra(id INTEGER PRIMARY KEY)'),schema);
    console.log(JSON.stringify({migrations:files.length,sqlSha256:hash.digest('hex'),definitions:expected.length}));
  } finally {
    sqlite.close();
    await mf.dispose();
  }
});
