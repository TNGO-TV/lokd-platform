import {build} from 'esbuild';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { checkAdditive } from '../scripts/check-additive-schema.mjs';
import { operationsDatabase } from './fixtures/operations-db.mjs';


test('canonical SQLite replay and isolated D1 preserve every application definition', async () => {
  const { sqlite } = operationsDatabase();
  let mf;
  try {
    const files = readdirSync('drizzle').filter(name=>name.endsWith('.sql')).sort();
    const hash = createHash('sha256');
    for (const name of files) hash.update(name).update('\0').update(readFileSync('drizzle/'+name)).update('\0');
    const schema = checkAdditive(sqlite,'');
    const inventory = "SELECT type,name,sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT GLOB 'sqlite_*' AND name NOT GLOB '_cf_*' ORDER BY type,name";
    const expected = sqlite.prepare(inventory).all().map(row=>({...row}));
    assert.equal(schema.length,expected.length);
    assert.ok(expected.some(row=>row.type==='trigger'));
    const statements=['table','index','view','trigger'].flatMap(type=>expected.filter(row=>row.type===type).map(row=>row.sql));
    const script = `
      import {exerciseDelegation,exerciseRetention} from './tests/fixtures/qualification.mjs';
      import {checkSchemaReadiness} from './app/lib/schema-readiness';
      const ddl=${JSON.stringify(statements)};
      export default {async fetch(request,env) {
        const url=new URL(request.url);
        const index=Number(url.searchParams.get('index'));
        if(url.pathname==='/delegation')return Response.json(await exerciseDelegation(env.DB));
        if(url.pathname==='/retention')return Response.json(await exerciseRetention(env.DB));
        if(url.pathname==='/ready')return Response.json(await checkSchemaReadiness(env.DB));
        if(url.pathname==='/apply')return Response.json((await env.DB.batch(ddl.slice(index,index+16).map(s=>env.DB.prepare(s)))).map(r=>r.success));
        if(url.pathname==='/inventory')return Response.json((await env.DB.prepare(${JSON.stringify(inventory+' LIMIT 16 OFFSET ?')}).bind(index).all()).results);
        return new Response(null,{status:404});
      }};
    `;
    const out=await build({stdin:{contents:script,resolveDir:process.cwd()},bundle:true,format:'esm',write:false});
    mf = new Miniflare(convertV4MiniflareOptions({modules:true,script:out.outputFiles[0].text,compatibilityDate:'2026-05-22',d1Databases:['DB'],d1Persist:false}));
    const invoke=async(path,index)=>{
      const response=await mf.dispatchFetch('https://fixture.invalid/'+path+'?index='+index);
      assert.equal(response.status,200);
      return response.json();
    };
    for(let offset=0;offset<statements.length;offset+=16) {
      assert.deepEqual(await invoke('apply',offset),statements.slice(offset,offset+16).map(()=>true));
    }
    const actual=[];
    for(let offset=0;offset<=expected.length;offset+=16)actual.push(...await invoke('inventory',offset));
    assert.deepEqual(actual,expected);
    assert.equal((await invoke('ready',0)).schemaComplete,true);

    assert.deepEqual(checkAdditive(sqlite,'CREATE TABLE qualification_extra(id INTEGER PRIMARY KEY)'),schema);
    assert.equal(await invoke('delegation',0),'verified');
    assert.equal(await invoke('retention',0),'verified');
    console.log('Isolated D1 delegation and retention verified');
    console.log(JSON.stringify({migrations:files.length,sqlSha256:hash.digest('hex'),definitions:expected.length}));
  } finally {
    sqlite.close();
    await mf?.dispose();
  }
});
